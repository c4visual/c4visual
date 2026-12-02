import type { FileChanges, ReviewConflict, ReviewFile } from "@c4visual/api-contract";
import { comparePaths, type FileSet, type GitWorkspace } from "@c4visual/workspace";
import { isWholeFile } from "./review.ts";

// The counter-change of a merged proposal ("Gegenänderung vorschlagen", ADR-0023 update
// 2026-11-15): the revert of the merge commit's first-parent diff, laid onto the target's current
// head as `git revert -m 1` would, without a working tree. An unreachable commit on top of the
// merge commit holds the workspace files of its first parent; `git merge-tree` merges it with the
// target head (merge base: the merge commit), `.bpmn` files whole (ADR-0025). The files that then
// differ from the target head are the change set the create sends through the one write path.

/** Who the unreachable revert commit names: no ref ever points to it, so no person does. */
const REVERT_SIGNATURE = { name: "C4visual", email: "c4visual@localhost" } as const;

/** What a counter-change would change on `targetHead` now. */
export interface CounterChangePlan {
  /** The workspace files it adds, modifies or deletes on the target head, sorted by path. */
  readonly files: readonly ReviewFile[];
  /** The paths later changes on the target touched as well, sorted by path; `[]` when clean. */
  readonly conflicts: readonly ReviewConflict[];
  /** The change set on `targetHead`: empty while it conflicts or when nothing is left to undo. */
  readonly changes: FileChanges;
}

/**
 * The counter-change of the merge commit `mergeCommit` (first parent `mergeParent`) on
 * `targetHead`, which must contain `mergeCommit`. Moves no ref: the revert commit and the merged
 * tree are objects without a ref (git's maintenance prunes them). Workspace files only, as every
 * change set; the merge's other files (a README) are left as they are.
 */
export async function planCounterChange(
  workspace: GitWorkspace,
  heads: {
    readonly mergeCommit: string;
    readonly mergeParent: string;
    readonly targetHead: string;
  },
): Promise<CounterChangePlan> {
  const [before, merged] = await Promise.all([
    workspace.readFiles(heads.mergeParent),
    workspace.readFiles(heads.mergeCommit),
  ]);
  const revert = differences(merged, before);
  if (revert.upsert.size === 0 && revert.delete.length === 0) {
    return { files: [], conflicts: [], changes: { upsert: [], delete: [] } };
  }
  const { commit } = await workspace.writeCommit({
    parent: heads.mergeCommit,
    changes: revert,
    author: { ...REVERT_SIGNATURE, date: new Date(0) },
    message: `Revert ${heads.mergeCommit}`,
  });
  const merge = await workspace.mergeTree(heads.targetHead, commit, { wholeFile: isWholeFile });
  if (merge.status === "conflicted") {
    return {
      files: [],
      conflicts: merge.conflicts.map(({ path, kind }) => ({ path, kind })),
      changes: { upsert: [], delete: [] },
    };
  }
  const [current, result] = await Promise.all([
    workspace.readFiles(heads.targetHead),
    workspace.readTree(merge.tree),
  ]);
  const change = differences(current, result);
  const files: ReviewFile[] = [
    ...[...change.upsert.keys()].map((path) => ({
      path,
      change: current.has(path) ? ("modified" as const) : ("added" as const),
    })),
    ...change.delete.map((path) => ({ path, change: "deleted" as const })),
  ].sort((a, b) => comparePaths(a.path, b.path));
  return {
    files,
    conflicts: [],
    changes: {
      upsert: [...change.upsert].map(([path, content]) => ({ path, content })),
      delete: change.delete,
    },
  };
}

/** What turns `from` into `to`: the files to write and the paths to remove, sorted by path. */
function differences(
  from: FileSet,
  to: FileSet,
): { readonly upsert: Map<string, string>; readonly delete: string[] } {
  const upsert = new Map<string, string>();
  for (const [path, content] of to) {
    if (from.get(path) !== content) upsert.set(path, content);
  }
  const removed = [...from.keys()].filter((path) => !to.has(path)).sort(comparePaths);
  return { upsert, delete: removed };
}
