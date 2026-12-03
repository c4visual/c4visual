import { type RefKind, refKind, snapshotNoteOf } from "@c4visual/api-contract";
import {
  comparePaths,
  type GitWorkspace,
  type RefHead,
  type RemoteBranchInfo,
} from "@c4visual/workspace";

/** A managed ref of ADR-0004 in a local repository, by its short name. */
export interface ManagedRef {
  readonly name: string;
  readonly kind: RefKind;
  readonly commit: string;
  /** Committer date of `commit`, ISO 8601 in UTC (`RefHead.committedAt`). */
  readonly committedAt: string;
  /** Snapshot tags only: the annotated tag's details; absent for a lightweight tag. */
  readonly snapshot?: SnapshotTag;
}

/**
 * A snapshot's annotated tag as the server lists it (`RefInfo.snapshot`): the
 * tagger's date and name and the note of the tag message, left out when there is none.
 */
export interface SnapshotTag {
  /** The tagger's date, ISO 8601 in UTC: when the snapshot was taken. */
  readonly createdAt: string;
  /** The tagger's name: who took it. */
  readonly createdBy: string;
  /** The note given when it was taken (`snapshotNoteOf`); absent without one. */
  readonly note?: string;
}

/** The remote whose tracking branch wins when several remotes have the same branch. */
const PREFERRED_REMOTE = "origin";

const HEADS = "refs/heads/";
const REMOTES = "refs/remotes/";
const TAGS = "refs/tags/";

/**
 * The managed refs of a local repository, unsorted, each with its commit's committer date:
 *
 * - the local branches `main`, `scenario/<slug>` and `proposal/<id>` and the tags
 *   `snapshot/<slug>` (`refKind`; a branch named `snapshot/…` is no snapshot), an annotated
 *   tag with its date, author and note (`snapshotTag`);
 * - a clone's remote-tracking branches `refs/remotes/<remote>/{main,scenario/*,proposal/*}` under
 *   their short names (`scenario/erp-2027` for `origin/scenario/erp-2027`), so the scenarios and
 *   proposals a clone fetched from the server are listed although `git clone` checks out `main`
 *   only.
 *
 * Every name is listed once: a local branch wins over a remote-tracking branch of the same name,
 * and of several remotes `origin` wins, then the remote first by name (`trackingBranches`).
 * Other branches and tags are not listed. One `GitWorkspace.listRefHeads` reads it all, dates
 * included, as the server's ref list does: one `for-each-ref`, and one `cat-file --batch` for the
 * annotated tags, however many refs there are.
 */
export async function listManagedRefs(workspace: GitWorkspace): Promise<ManagedRef[]> {
  const heads = await workspace.listRefHeads([HEADS, REMOTES, TAGS]);
  const refs = new Map<string, ManagedRef>();
  const remote: RemoteBranchInfo[] = [];
  const dates = new Map<string, string>();
  for (const head of heads) {
    dates.set(head.ref, head.committedAt);
    if (head.ref.startsWith(HEADS)) {
      const name = head.ref.slice(HEADS.length);
      const kind = branchKind(name);
      if (kind !== undefined) {
        refs.set(name, { name, kind, commit: head.commit, committedAt: head.committedAt });
      }
    } else if (head.ref.startsWith(REMOTES)) {
      const branch = remoteBranch(head.ref, head.commit);
      if (branch !== undefined) remote.push(branch);
    }
  }
  for (const [name, branch] of trackingBranches(sortRemoteBranches(remote))) {
    const kind = branchKind(name);
    const committedAt = dates.get(branch.ref);
    if (kind !== undefined && committedAt !== undefined && !refs.has(name)) {
      refs.set(name, { name, kind, commit: branch.commit, committedAt });
    }
  }
  const managed = [...refs.values()];
  for (const head of heads) {
    if (!head.ref.startsWith(TAGS)) continue;
    const name = head.ref.slice(TAGS.length);
    if (refKind(name) !== "snapshot") continue;
    const snapshot = snapshotTag(name, head);
    const ref = {
      name,
      kind: "snapshot",
      commit: head.commit,
      committedAt: head.committedAt,
    } as const;
    managed.push(snapshot === undefined ? ref : { ...ref, snapshot });
  }
  return managed;
}

/**
 * A remote-tracking ref as `GitWorkspace.listRemoteBranches` reads it: the remote is the first
 * path segment after `refs/remotes/`, and a remote's `HEAD` (the symbolic
 * `refs/remotes/origin/HEAD` of `git clone`) is no branch.
 */
function remoteBranch(ref: string, commit: string): RemoteBranchInfo | undefined {
  const short = ref.slice(REMOTES.length);
  const slash = short.indexOf("/");
  if (slash <= 0 || slash === short.length - 1) return undefined;
  const name = short.slice(slash + 1);
  if (name === "HEAD") return undefined;
  return { remote: short.slice(0, slash), name, ref, commit };
}

/** By remote, then branch name, as `GitWorkspace.listRemoteBranches` sorts them. */
function sortRemoteBranches(branches: RemoteBranchInfo[]): RemoteBranchInfo[] {
  return branches.sort((a, b) => comparePaths(a.remote, b.remote) || comparePaths(a.name, b.name));
}

/**
 * The details of the snapshot tag `name` (its ref head `tag`), as the server's ref list gives
 * them (`snapshotInfo` in `apps/server`): none for a lightweight tag and for a tag object without
 * a tagger; the note is the tag message without the app's subject line and without a signature,
 * left out when empty.
 */
function snapshotTag(name: string, tag: RefHead): SnapshotTag | undefined {
  if (tag.tagger === null || tag.message === null) return undefined;
  const note = snapshotNoteOf(name, tag.message);
  return {
    createdAt: tag.tagger.date,
    createdBy: tag.tagger.name,
    ...(note === null ? {} : { note }),
  };
}

/**
 * The commit of `rev` (any revision git understands, `GitWorkspace.resolveRevision`), or `null`.
 * A managed branch name git does not know locally (`scenario/erp-2027` in a clone that only has
 * `origin/scenario/erp-2027`) resolves to the remote-tracking branch `listManagedRefs` lists under
 * that name, so every listed name can be read.
 */
export async function resolveRef(workspace: GitWorkspace, rev: string): Promise<string | null> {
  const commit = await workspace.resolveRevision(rev);
  if (commit !== null || branchKind(rev) === undefined) return commit;
  return trackingBranches(await workspace.listRemoteBranches()).get(rev)?.commit ?? null;
}

/**
 * The kind of a managed branch name; `undefined` for a snapshot name, a demo name (`demo/*` is
 * the server's `refs/demo/*`, never a branch, ADR-0035) or an unmanaged one.
 */
function branchKind(name: string): Exclude<RefKind, "snapshot" | "demo"> | undefined {
  const kind = refKind(name);
  return kind === "snapshot" || kind === "demo" ? undefined : kind;
}

/**
 * The remote-tracking branch of each branch name, one remote per name: `origin` first, then the
 * other remotes by name (`branches` sorted by remote, as `listRemoteBranches` sorts them).
 */
function trackingBranches(branches: readonly RemoteBranchInfo[]): Map<string, RemoteBranchInfo> {
  const ordered = [
    ...branches.filter((branch) => branch.remote === PREFERRED_REMOTE),
    ...branches.filter((branch) => branch.remote !== PREFERRED_REMOTE),
  ];
  const tracking = new Map<string, RemoteBranchInfo>();
  for (const branch of ordered) {
    if (!tracking.has(branch.name)) tracking.set(branch.name, branch);
  }
  return tracking;
}
