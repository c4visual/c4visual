import { RENAMED_KEY_TRAILER } from "@c4visual/model";
import type { Database } from "../db/client.ts";
import { arrowOf } from "../write/trailers.ts";
import { appWrittenCommits } from "./app-commits.ts";
import type { ModelService } from "./model-service.ts";

// Where an element key went since a commit: the `C4visual-Renamed-Key` trailers of the app's own
// commits between `from` and `to` (never a push's, ADR-0021), oldest first. App data that
// remembers the commit it was made on (a process comment, a value stream report being generated)
// follows a rename it missed with it (#425, #435).

/** The `<to>` of a trailer value `<key> -> <to>`, else `key` itself. */
function laterOf(values: readonly string[], key: string): string {
  for (const value of values) {
    const arrow = arrowOf(value);
    if (arrow?.[0] === key) return arrow[1];
  }
  return key;
}

/** `key` as the app's commits from `from` to `to` renamed it (itself when none did). */
export async function keyRenamedSince(
  deps: { readonly db: Pick<Database, "select">; readonly models: ModelService },
  key: string,
  from: string,
  to: string,
): Promise<string> {
  if (from === to) return key;
  const renames = await deps.models.trailersBetween(from, to, RENAMED_KEY_TRAILER);
  if (renames.length === 0) return key;
  const own = await appWrittenCommits(deps.db, [...new Set(renames.map((entry) => entry.commit))]);
  let current = key;
  for (const { commit, values } of renames) {
    if (own.has(commit)) current = laterOf(values, current);
  }
  return current;
}
