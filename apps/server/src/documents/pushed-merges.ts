import type { Database } from "../db/client.ts";
import { pushedMerges } from "../db/schema.ts";
import type { ModelService } from "../model/model-service.ts";
import type { RefUpdateEvent } from "../write/audit.ts";
import { ORIGIN_TRAILER } from "../write/trailers.ts";
import type { RefMove } from "./history.ts";
import { isApprovingRef } from "./whose-word.ts";

// Where a ref stood before a merge somebody made with a git client reached it (#650). Git does not say which side of such a merge was
// `main`, and the audit log forgets it with its retention; a document's history must not change with that. The migration
// `0065_pushed_merges` filled the table from the audit log for the time before.

/**
 * Notes an update of `main` or a scenario that brought merges made outside the app: with a push, or with a proposal whose branch was
 * pushed. The app's own merges have their ref as the first parent and need no note.
 */
export async function recordPushedMerges(
  db: Pick<Database, "insert">,
  models: Pick<ModelService, "commitParents" | "trailersBetween">,
  { ref, origin, proposal, old, new: head }: RefUpdateEvent,
): Promise<void> {
  if (head === null || !isApprovingRef(ref)) return;
  if (origin !== "git" && proposal === undefined) return;
  const brought = await models.commitParents(head, old);
  const merges = [...brought].filter(([, parents]) => parents.length > 1);
  if (merges.length === 0) return;
  const origins = await models.trailersBetween(old, head, ORIGIN_TRAILER);
  const own = new Set(origins.map(({ commit }) => commit));
  if (merges.every(([commit]) => own.has(commit))) return;
  await db.insert(pushedMerges).values({ head, stoodOn: old }).onConflictDoNothing();
}

/** The updates that brought merges made outside the app, in their order. */
export async function pushedMergeUpdates(db: Pick<Database, "select">): Promise<RefMove[]> {
  return db
    .select({ from: pushedMerges.stoodOn, to: pushedMerges.head })
    .from(pushedMerges)
    .orderBy(pushedMerges.id);
}
