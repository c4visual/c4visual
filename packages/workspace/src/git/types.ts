import type { FileSet } from "../file-set";

/** Author, committer or tagger supplied by the caller (the authenticated user). */
export interface Signature {
  readonly name: string;
  readonly email: string;
  /** Defaults to now. Stored in UTC (`+0000`). */
  readonly date?: Date;
}

/** Author, committer or tagger as recorded in git. */
export interface RecordedSignature {
  readonly name: string;
  readonly email: string;
  /** ISO 8601 in UTC, e.g. `2026-11-04T18:40:53.000Z`. */
  readonly date: string;
  /** Offset recorded with the date, e.g. `+0000`. */
  readonly timezone: string;
}

/** File changes of one commit. Paths are normalized with `normalizeWorkspacePath`. */
export interface FileChanges {
  /** Files to add or replace: path → UTF-8 text (stored with LF line endings). */
  readonly upsert?: FileSet;
  /** Files to remove. Paths that don't exist are ignored, so a retry after a conflict is safe. */
  readonly delete?: readonly string[];
}

export interface CommitRequest {
  /** Optional receipt ID. Its private ref is created in the same transaction as the branch update. */
  readonly receiptId?: string;
  /** Branch to update: `main`, `scenario/erp-2027`, … or a full name `refs/heads/…`. */
  readonly ref: string;
  /**
   * The commit the branch must point to now, which becomes the parent of the new commit
   * (compare-and-swap). `null`: the branch must not exist yet; the commit has no parent.
   */
  readonly expectedParent: string | null;
  readonly changes: FileChanges;
  readonly author: Signature;
  /** Defaults to `author`. */
  readonly committer?: Signature;
  readonly message: string;
  /**
   * Called with the new commit once its object is written and before the branch moves; the
   * branch moves only after it resolves, and stays where it was if it throws (the error is the
   * call's). A caller records what it is about to write there (a proposal's write intent).
   */
  readonly beforeRefUpdate?: (commit: string) => Promise<void>;
}

/**
 * `GitWorkspace.writeCommit`: a commit object written without moving any ref (the demo refs of
 * ADR-0035 are created afterwards, all at once, with `createDemoRefs`).
 */
export interface WriteCommitRequest {
  /** The parent commit; `null` for a root commit. */
  readonly parent: string | null;
  readonly changes: FileChanges;
  readonly author: Signature;
  /** Defaults to `author`. */
  readonly committer?: Signature;
  readonly message: string;
}

/** The commit `writeCommit` wrote and its tree; no ref points to it yet. */
export interface WrittenCommit {
  readonly commit: string;
  readonly tree: string;
}

/** A read-only demo ref (ADR-0035), e.g. `refs/demo/main`. */
export interface DemoRefInfo {
  /** The name below `refs/` (`demo/main`), the app's short name of the ref. */
  readonly name: string;
  /** Full ref name, e.g. `refs/demo/main`. */
  readonly ref: string;
  readonly commit: string;
}

/** `GitWorkspace.createDemoRefs`: every ref created, in one transaction. */
export type CreateDemoRefsResult =
  | {
      readonly status: "created";
      /** Full ref name → commit, sorted by name. */
      readonly refs: ReadonlyMap<string, string>;
    }
  | RefConflict;

/** A ref did not have the expected value (compare-and-swap failed). Re-read and retry. */
export interface RefConflict {
  readonly status: "conflict";
  /** Full ref name. */
  readonly ref: string;
  /** Value the caller expected, `null` for "must not exist". */
  readonly expected: string | null;
  /** Value found after the failed update, `null` if the ref does not exist. */
  readonly actual: string | null;
}

export type CommitResult =
  | {
      readonly status: "committed";
      /** Full ref name. */
      readonly ref: string;
      readonly commit: string;
      readonly tree: string;
    }
  | RefConflict;

/** A workspace file of a commit as `GitWorkspace.listFiles` lists it: no blob read. */
export interface WorkspaceFileInfo {
  /** Workspace-relative POSIX path. */
  readonly path: string;
  /**
   * The blob's size in bytes (`ls-tree -l`): the stored bytes, so a blob with CRLF line endings
   * or a BOM counts them, unlike the LF text `readFiles` and `readFile` return. The app writes
   * LF without a BOM, so for those blobs it equals the UTF-8 bytes of the returned text.
   */
  readonly size: number;
}

export interface CommitInfo {
  readonly id: string;
  readonly tree: string;
  readonly parents: readonly string[];
  readonly author: RecordedSignature;
  readonly committer: RecordedSignature;
  readonly message: string;
}

export interface BranchInfo {
  /** Short name, e.g. `scenario/erp-2027`. */
  readonly name: string;
  /** Full ref name, e.g. `refs/heads/scenario/erp-2027`. */
  readonly ref: string;
  readonly commit: string;
}

/** A ref that leads to a commit, as `GitWorkspace.listRefs` lists it. */
export interface RefTarget {
  /** Full ref name, e.g. `refs/heads/main` or `refs/archive/proposal/7`. */
  readonly ref: string;
  /** The commit, after peeling one annotated tag. */
  readonly commit: string;
}

/**
 * A ref with what its commit says, as `GitWorkspace.listRefHeads` lists it: the commit's
 * committer date and author name from the ref listing itself, and an annotated tag's tagger and
 * message.
 */
export interface RefHead extends RefTarget {
  /** Committer date of `commit`, ISO 8601 in UTC (as `RecordedSignature.date`). */
  readonly committedAt: string;
  /** Author name of `commit`. */
  readonly author: string;
  /** Id of the annotated tag object; `null` for any other ref. */
  readonly tag: string | null;
  /** The annotated tag's tagger; `null` for any other ref (and a tag object without one). */
  readonly tagger: RecordedSignature | null;
  /** The annotated tag's message as written (LF); `null` for any other ref. */
  readonly message: string | null;
}

/** A clone's remote-tracking branch (`GitWorkspace.listRemoteBranches`). */
export interface RemoteBranchInfo {
  /** The remote, e.g. `origin`. */
  readonly remote: string;
  /** The branch's short name on the remote, e.g. `scenario/erp-2027`. */
  readonly name: string;
  /** Full ref name, e.g. `refs/remotes/origin/scenario/erp-2027`. */
  readonly ref: string;
  readonly commit: string;
}

/** A commit and the values of one trailer key on it (`GitWorkspace.trailersBetween`). */
export interface TrailerCommit {
  /** The full commit id. */
  readonly commit: string;
  /** The trailer values in message order, trimmed; never empty. */
  readonly values: readonly string[];
}

/** A commit of `GitWorkspace.commitsChanging`: its id, first parent, author and author date. */
export interface PathCommit {
  readonly commit: string;
  /** The first parent; `null` for a root commit. */
  readonly parent: string | null;
  /** Every parent, the first one first: more than one for a merge commit. */
  readonly parents: readonly string[];
  readonly author: { readonly name: string; readonly email: string };
  /** The author date, ISO 8601 with offset (`%aI`). */
  readonly date: string;
}

export interface TagInfo {
  /** Short name, e.g. `snapshot/ist-2026-q4`. */
  readonly name: string;
  /** Full ref name, e.g. `refs/tags/snapshot/ist-2026-q4`. */
  readonly ref: string;
  /** The tagged commit. */
  readonly commit: string;
  /** Id of the annotated tag object; `null` for a lightweight tag. */
  readonly tag: string | null;
  /** The annotated tag's tagger (name, email, date); `null` for a lightweight tag. */
  readonly tagger: RecordedSignature | null;
  /** The annotated tag's message as written (LF); `null` for a lightweight tag. */
  readonly message: string | null;
}

export interface CreateTagRequest {
  /** Tag name, e.g. `snapshot/ist-2026-q4`, or a full name `refs/tags/…`. */
  readonly name: string;
  /** Commit to tag: commit id, ref or short branch/tag name (see `GitWorkspace.resolve`). */
  readonly target: string;
  readonly tagger: Signature;
  readonly message: string;
}

export type CreateTagResult =
  | {
      readonly status: "created";
      readonly ref: string;
      /** Id of the annotated tag object. */
      readonly tag: string;
      readonly commit: string;
    }
  | RefConflict;

export type CreateBranchResult =
  | {
      readonly status: "created";
      readonly ref: string;
      readonly commit: string;
    }
  | RefConflict;

/**
 * What `fastForwardBranch` did: the branch moved to `commit`, a `RefConflict` (it no longer points
 * to the expected commit, or is gone), or `not-fast-forward` (`expected` is not an ancestor of
 * `target`; no ref moved).
 */
export type FastForwardBranchResult =
  | {
      readonly status: "moved";
      /** Full ref name. */
      readonly ref: string;
      /** The commit the branch points to now. */
      readonly commit: string;
    }
  | {
      readonly status: "not-fast-forward";
      readonly ref: string;
      readonly expected: string;
      readonly target: string;
    }
  | RefConflict;

export type DeleteBranchResult =
  | {
      readonly status: "deleted";
      /** Full ref name. */
      readonly ref: string;
      /** The commit the branch pointed to before it was deleted. */
      readonly commit: string;
    }
  | RefConflict;

/** A ref below `refs/archive/`, e.g. the kept head of a closed proposal. */
export interface ArchiveRefInfo {
  /** Full ref name, e.g. `refs/archive/proposal/7`. */
  readonly ref: string;
  readonly commit: string;
}

export type CreateRefResult =
  | {
      readonly status: "created";
      /** Full ref name, e.g. `refs/archive/proposal/7`. */
      readonly ref: string;
      readonly commit: string;
    }
  | RefConflict;

/** `GitWorkspace.archiveBranch`: the branch deleted and its head kept under `refs/archive/`. */
export type ArchiveBranchResult =
  | {
      readonly status: "archived";
      /** Full name of the deleted branch, e.g. `refs/heads/scenario/erp-2027`. */
      readonly ref: string;
      /** Full name of the new archive ref, e.g. `refs/archive/scenario/erp-2027`. */
      readonly archive: string;
      /** The commit the branch pointed to, which the archive ref now holds. */
      readonly commit: string;
    }
  | RefConflict;

/** How a file differs between two commits: added, modified (also a type change) or deleted. */
export type ChangeStatus = "A" | "M" | "D";

/** One file that differs between two commits (`GitWorkspace.changedPaths`). */
export interface ChangedPath {
  /** POSIX path relative to the repository root, as stored in git. */
  readonly path: string;
  readonly status: ChangeStatus;
}

/**
 * A changed file with its mode and blob on each side (`GitWorkspace.changedEntries`): the mode
 * tells regular files (`100644`, `100755`) from symlinks (`120000`) and submodules (`160000`).
 */
export interface ChangedEntry extends ChangedPath {
  /** The version in `from`; absent for an added file. */
  readonly from?: MergeStage;
  /** The version in `to`; absent for a deleted file. */
  readonly to?: MergeStage;
}

/** The version of the git executable (`GitWorkspace.gitVersion`). */
export interface GitVersion {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  /** The full output of `git version`, e.g. `git version 2.46.2.windows.1`. */
  readonly text: string;
}

/** One side of a conflicted path as `git merge-tree` lists it (an index stage). */
export interface MergeStage {
  /** File mode, e.g. `100644`. */
  readonly mode: string;
  /** Blob id of this side's content. */
  readonly oid: string;
}

/**
 * Why a path conflicts. `content`: both sides changed the same lines (or, for a `wholeFile` path,
 * the same file). `add-add`: both sides added the file with different content. `modify-delete`: one side changed the file, the other deleted
 * it (the changed version is left in the merged tree). `file-directory`: a file where the other
 * side has a directory (git moves the file aside, e.g. to `d~<ours>`). `rename`: a rename on one
 * side collides with a change on the other, also a directory rename git could not apply to a
 * file the other side added (left where that side put it) and, for a `wholeFile` path, a file
 * moved and changed on one side and changed in place on the other (at the new path). `other`: anything else (e.g. a file vs. a symlink).
 */
export type MergeConflictKind =
  | "content"
  | "add-add"
  | "modify-delete"
  | "file-directory"
  | "rename"
  | "other";

/** A path `git merge-tree` could not merge, with the sides it found. */
export interface MergeConflict {
  /** POSIX path relative to the repository root, as in the merged tree. */
  readonly path: string;
  readonly kind: MergeConflictKind;
  /** The merge base's, `ours`' and `theirs`' version (stages 1, 2, 3); absent where a side has none. */
  readonly stages: {
    readonly base?: MergeStage;
    readonly ours?: MergeStage;
    readonly theirs?: MergeStage;
  };
}

interface MergeTreeOutcome {
  /** Commit id of the first side (the future first parent). */
  readonly ours: string;
  /** Commit id of the second side (the future second parent). */
  readonly theirs: string;
  /** The best common ancestor of `ours` and `theirs` (`git merge-base`). */
  readonly mergeBase: string;
  /**
   * The merged root tree, already written to the object store. On conflicts, conflicted files hold
   * git's conflict markers (or the surviving side for `modify-delete`, or git's clean merge for a
   * `wholeFile` path).
   */
  readonly tree: string;
}

/** Options of `GitWorkspace.mergeTree`. */
export interface MergeTreeOptions {
  /**
   * Paths that are never merged line by line (ADR-0025: `(path) => path.endsWith(".bpmn")`). A
   * matching path that both sides changed since the merge base, to different versions, is a
   * conflict even when git merged it cleanly, also when one side moved it (a `rename` conflict at
   * the new path); resolve it with `{ take: "ours" | "theirs" }`.
   */
  readonly wholeFile?: (path: string) => boolean;
}

/** The result of `GitWorkspace.mergeTree`: a clean merge or one with conflicts, as data. */
export type MergeTreeResult =
  | (MergeTreeOutcome & { readonly status: "clean" })
  | (MergeTreeOutcome & {
      readonly status: "conflicted";
      /** Conflicted paths, sorted by path; never empty. */
      readonly conflicts: readonly MergeConflict[];
    });

/**
 * How one conflicted path is resolved: take one side's version (deleting the file if that side has
 * none), write an edited text (stored with LF line endings), or delete the file.
 */
export type MergeResolution =
  | { readonly take: "ours" | "theirs" }
  | { readonly content: string }
  | { readonly delete: true };

export interface CommitMergeRequest {
  /** Branch to move: `main`, `proposal/7`, … or a full name `refs/heads/…`. */
  readonly ref: string;
  /**
   * Called with the new commit once its object is written and before the branch moves; the
   * branch moves only after it resolves, and stays where it was if it throws (the error is the
   * call's). A caller records what it is about to write there (a proposal's write intent).
   */
  readonly beforeRefUpdate?: (commit: string) => Promise<void>;
  /** The commit the branch must point to now (compare-and-swap); the first parent, `merge.ours`. */
  readonly expectedParent: string;
  /** The second parent, `merge.theirs`. */
  readonly mergeParent: string;
  /**
   * A branch that must still point to `mergeParent`, checked in the same ref transaction that
   * moves `ref` (compare-and-swap on both heads). E.g. the proposal branch when merging it into
   * `main`, or `main` when refreshing a proposal.
   */
  readonly mergeParentRef?: string;
  /** The result of `mergeTree(expectedParent, mergeParent)`. */
  readonly merge: MergeTreeResult;
  /**
   * One resolution per conflicted path (keys normalized with `normalizeWorkspacePath`). Must cover
   * exactly `merge.conflicts`: an unresolved path is refused, and so is a path that is not
   * conflicted.
   */
  readonly resolutions?: ReadonlyMap<string, MergeResolution>;
  /**
   * Edited texts of paths the merge did not conflict on (ADR-0023 update 2026-11-16),
   * written over the merged tree (keys normalized with `normalizeWorkspacePath`, texts stored with
   * LF line endings, the file's mode kept). Each path must hold a regular file (`100644` or
   * `100755`) in `merge.tree`: a conflicted path, a missing one, a directory, a symlink or a
   * submodule is refused (`invalid-changes`). An edit never adds, deletes or moves a file.
   */
  readonly edits?: ReadonlyMap<string, string>;
  readonly author: Signature;
  /** Defaults to `author`. */
  readonly committer?: Signature;
  readonly message: string;
}
