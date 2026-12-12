import {
  type ProcessReviewHistory,
  REVIEW_HISTORY_MAX,
  type ReviewHistoryEntry,
} from "@c4visual/api-contract";
import type { ProcessKey } from "@c4visual/model";
import { reviewStatusLog } from "../audit/store.ts";
import type { Database } from "../db/client.ts";
import { ApiProblem } from "../errors.ts";
import { statusOn } from "../write/review-status-log.ts";
import type { ModelService } from "./model-service.ts";

// The „Statusverlauf“ of a process (#402, ADR-0046): the commits of the ref's first-parent
// history that changed a `review_status` line in the process's file, each compared on the
// process itself (another process's status in the same file is no change of this one), named by
// the audit log's `process-review-status` event when there is one, else by the commit's author.

/** Candidate commits read from git: a few more than shown, as some change another process. */
const CANDIDATES = REVIEW_HISTORY_MAX * 2;

/** The line a status change adds or removes (`git log -G`, extended regular expression). */
const STATUS_LINE = "review_status";

/**
 * The review status history of `process` at `ref` (a ref name or commit id), newest first, at
 * most `REVIEW_HISTORY_MAX`. `ref_not_found` without a commit, `not_found` when the ref holds no
 * such process. Compares each candidate commit's compile with its first parent's (the compile
 * cache holds the app's own commits and their parents). The caller checks the reader's rights.
 */
export async function reviewHistory(
  deps: { readonly models: ModelService; readonly db: Database },
  ref: string,
  process: ProcessKey,
): Promise<ProcessReviewHistory> {
  const head = await deps.models.resolve(ref);
  if (head === null) throw new ApiProblem("ref_not_found", `No ref ${ref}`);
  const { result } = await deps.models.readCompiled(head);
  const element = result.model.elements[process];
  if (element?.kind !== "process") throw new ApiProblem("not_found", `No process ${process}`);
  const commits = await deps.models.commitsChanging(
    head,
    [element.provenance.file],
    STATUS_LINE,
    CANDIDATES,
  );
  const changes: Omit<ReviewHistoryEntry, "person" | "channel" | "source">[] = [];
  const authors = new Map<string, string>();
  for (const commit of commits) {
    if (changes.length >= REVIEW_HISTORY_MAX) break;
    const after = statusOn((await deps.models.readCompiled(commit.commit)).result.model, process);
    const before =
      commit.parent === null
        ? null
        : statusOn((await deps.models.readCompiled(commit.parent)).result.model, process);
    if (before === after) continue;
    changes.push({ commit: commit.commit, at: isoDate(commit.date), old: before, new: after });
    authors.set(commit.commit, commit.author.name);
  }
  const logged = await reviewStatusLog(
    deps.db,
    process,
    changes.map((change) => change.commit),
  );
  const entries: ReviewHistoryEntry[] = changes.map((change) => {
    const entry = logged.get(change.commit);
    return entry === undefined
      ? { ...change, person: authors.get(change.commit) || null, channel: null, source: "git" }
      : {
          ...change,
          at: entry.at.toISOString(),
          person: entry.person,
          channel: entry.transport,
          source: "log",
        };
  });
  return {
    process,
    entries,
    complete: commits.length < CANDIDATES && changes.length < REVIEW_HISTORY_MAX,
  };
}

/** A git author date (`%aI`, with an offset) as the contract's UTC timestamp. */
function isoDate(text: string): string {
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? new Date(0).toISOString() : date.toISOString();
}
