import type { FileChanges, ReviewConflict, ReviewFile } from "@c4visual/api-contract";
import {
  caseSpellings,
  contentIdOf,
  isDocumentPath,
  isPortableWorkspacePath,
  isSafeWorkspacePath,
} from "@c4visual/model";
import {
  comparePaths,
  type FileSet,
  type GitWorkspace,
  type WorkspaceDocument,
} from "@c4visual/workspace";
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
  /**
   * The texts of documents the merge changed and this cannot bring back, sorted: not UTF-8 or too
   * large (from before spec 1.6), or with a name the app never writes. The rest is taken back.
   */
  readonly omitted: readonly string[];
}

/**
 * The counter-change of the merge commit `mergeCommit` (first parent `mergeParent`) on
 * `targetHead`, which must contain `mergeCommit`. Moves no ref: the revert commit and the merged
 * tree are objects without a ref (git's maintenance prunes them). Workspace files only, as every
 * change set; a text of a document that no change set can hold is left out and named (`omitted`); the merge's other files (a README) are left as they are.
 */
export async function planCounterChange(
  workspace: GitWorkspace,
  heads: {
    readonly mergeCommit: string;
    readonly mergeParent: string;
    readonly targetHead: string;
  },
): Promise<CounterChangePlan> {
  const [before, merged, documentsBefore, documentsMerged, parent] = await Promise.all([
    workspace.readFiles(heads.mergeParent),
    workspace.readFiles(heads.mergeCommit),
    workspace.readDocuments(heads.mergeParent, contentIdOf),
    workspace.readDocuments(heads.mergeCommit, contentIdOf),
    workspace.readCommit(heads.mergeParent),
  ]);
  if (parent === null) throw new Error(`commit ${heads.mergeParent} is missing`);
  const texts = await documentDifferences(workspace, documentsMerged, documentsBefore, parent.tree);
  const omitted = [...texts.omitted].sort(comparePaths);
  const revert = withDocuments(differences(merged, before), texts);
  if (revert.upsert.size === 0 && revert.delete.length === 0) {
    return { files: [], conflicts: [], changes: { upsert: [], delete: [] }, omitted };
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
      omitted,
    };
  }
  const [current, result, documentsNow, documentsThen] = await Promise.all([
    workspace.readFiles(heads.targetHead),
    workspace.readTree(merge.tree),
    workspace.readDocuments(heads.targetHead, contentIdOf),
    workspace.readTreeDocuments(merge.tree, contentIdOf),
  ]);
  const change = withDocuments(
    differences(current, result),
    await documentDifferences(workspace, documentsNow, documentsThen, merge.tree),
  );
  // A text whose name now differs from another one in letter case only cannot come back either.
  const known = new Set([...current.keys(), ...documentsNow.map(({ path }) => path)]);
  const kept = new Set(known);
  for (const path of change.delete) kept.delete(path);
  const spellings = caseSpellings(kept);
  for (const path of [...change.upsert.keys()].filter(isDocumentPath)) {
    if (spellings.hasTwin(path)) {
      change.upsert.delete(path);
      omitted.push(path);
    } else spellings.add(path);
  }
  const files: ReviewFile[] = [
    ...[...change.upsert.keys()].map((path) => ({
      path,
      change: known.has(path) ? ("modified" as const) : ("added" as const),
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
    omitted: omitted.sort(comparePaths),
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
  /** The changed ones no change set can hold: a text that cannot be read, a name nobody may write. */
  readonly omitted: readonly string[];
}

/**
 * {@link differences} of the documents, by content id. Only the texts to write are read, with one
 * `cat-file --batch`, from `tree`, whose documents `after` are.
 */
async function documentDifferences(
  workspace: GitWorkspace,
  before: readonly WorkspaceDocument[],
  after: readonly WorkspaceDocument[],
  tree: string,
): Promise<DocumentDifferences> {
  const marks = (files: readonly WorkspaceDocument[]) =>
    new Map(files.map((file) => [file.path, documentMark(file)]));
  const changed = differences(marks(before), marks(after));
  const writable = [...changed.upsert.keys()].filter(
    (path) =>
      isSafeWorkspacePath(path) && isPortableWorkspacePath(path) && !path.includes("\ufffd"),
  );
  const entries = await workspace.readTreeEntries(tree, writable);
  const texts = await workspace.readBlobs([...entries.values()].map(({ oid }) => oid));
  const readable = new Set(after.filter(({ id }) => id !== null).map(({ path }) => path));
  const upsert = new Map<string, string>();
  for (const path of writable) {
    const text = readable.has(path) ? texts.get(entries.get(path)?.oid ?? "") : undefined;
    if (text != null) upsert.set(path, text);
  }
  return {
    upsert,
    delete: changed.delete.filter(isSafeWorkspacePath),
    omitted: [
      ...[...changed.upsert.keys()].filter((path) => !upsert.has(path)),
      ...changed.delete.filter((path) => !isSafeWorkspacePath(path)),
    ],
  };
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
