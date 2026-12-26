import type { FileChanges, ReviewConflict, ReviewFile } from "@c4visual/api-contract";
import { contentIdOf } from "@c4visual/model";
import { comparePaths, type FileSet, type GitWorkspace } from "@c4visual/workspace";
import { documentMark } from "../model/documents.ts";
import { isWholeFile } from "./review.ts";

// The counter-change of a merged proposal ("Gegenänderung vorschlagen", ADR-0023 update
// 2026-11-15): the revert of the merge commit's first-parent diff, laid onto the target's current
// head as `git revert -m 1` would, without a working tree. An unreachable commit on top of the
// merge commit holds the workspace files of its first parent; `git merge-tree` merges it with the
// target head (merge base: the merge commit), `.bpmn` files (ADR-0025) and the texts of documents
// (ADR-0049) whole. The files that then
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
 * change set; a text of a document that cannot be read (not UTF-8, from before spec 1.6) cannot be
 * written back and is left out; the merge's other files (a README) are left as they are.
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
  const texts = await documentDifferences(
    () => workspace.readDocuments(heads.mergeCommit, contentIdOf),
    () => workspace.readDocuments(heads.mergeParent, contentIdOf),
    (path) => workspace.readFile(heads.mergeParent, path),
  );
  const revert = withDocuments(differences(merged, before), texts);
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
  const documents = await documentDifferences(
    () => workspace.readDocuments(heads.targetHead, contentIdOf),
    () => workspace.readTreeDocuments(merge.tree, contentIdOf),
    async (path) => {
      const entry = (await workspace.readTreeEntries(merge.tree, [path])).get(path);
      if (entry === undefined) return null;
      return (await workspace.readBlobs([entry.oid])).get(entry.oid) ?? null;
    },
  );
  const change = withDocuments(differences(current, result), documents);
  const files: ReviewFile[] = [
    ...[...change.upsert.keys()].map((path) => ({
      path,
      change:
        current.has(path) || documents.known.has(path) ? ("modified" as const) : ("added" as const),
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

/** What turns the documents of one tree into those of another. */
interface DocumentDifferences {
  readonly upsert: ReadonlyMap<string, string>;
  readonly delete: readonly string[];
  /** Every document path of the tree compared from. */
  readonly known: ReadonlySet<string>;
}

/** {@link differences} of the documents, by content id; only the texts to write are read. */
async function documentDifferences(
  from: () => ReturnType<GitWorkspace["readDocuments"]>,
  to: () => ReturnType<GitWorkspace["readDocuments"]>,
  textOf: (path: string) => Promise<string | null>,
): Promise<DocumentDifferences> {
  const [before, after] = await Promise.all([from(), to()]);
  const marks = (files: typeof before) =>
    new Map(files.map((file) => [file.path, documentMark(file)]));
  const { upsert, delete: removed } = differences(marks(before), marks(after));
  const readable = new Set(after.filter((file) => file.id !== null).map((file) => file.path));
  const texts = new Map<string, string>();
  for (const path of upsert.keys()) {
    const text = readable.has(path) ? await textOf(path) : null;
    if (text !== null) texts.set(path, text);
  }
  return { upsert: texts, delete: removed, known: new Set(before.map((file) => file.path)) };
}

function withDocuments(
  files: ReturnType<typeof differences>,
  documents: DocumentDifferences,
): ReturnType<typeof differences> {
  return {
    upsert: new Map([...files.upsert, ...documents.upsert]),
    delete: [...files.delete, ...documents.delete].sort(comparePaths),
  };
}
