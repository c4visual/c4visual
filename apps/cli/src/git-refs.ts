import { type RefKind, refKind, snapshotNoteOf } from "@c4visual/api-contract";
import type { GitWorkspace, RemoteBranchInfo, TagInfo } from "@c4visual/workspace";

/** A managed ref of ADR-0004 in a local repository, by its short name. */
export interface ManagedRef {
  readonly name: string;
  readonly kind: RefKind;
  readonly commit: string;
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

/**
 * The managed refs of a local repository, unsorted:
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
 * Other branches and tags are not listed.
 */
export async function listManagedRefs(workspace: GitWorkspace): Promise<ManagedRef[]> {
  const [branches, tags, remote] = await Promise.all([
    workspace.listBranches(),
    workspace.listTags(),
    workspace.listRemoteBranches(),
  ]);
  const refs = new Map<string, ManagedRef>();
  for (const { name, commit } of branches) {
    const kind = branchKind(name);
    if (kind !== undefined) refs.set(name, { name, kind, commit });
  }
  for (const [name, commit] of trackingBranches(remote)) {
    const kind = branchKind(name);
    if (kind !== undefined && !refs.has(name)) refs.set(name, { name, kind, commit });
  }
  const managed = [...refs.values()];
  for (const tag of tags) {
    if (refKind(tag.name) !== "snapshot") continue;
    const snapshot = snapshotTag(tag);
    const ref = { name: tag.name, kind: "snapshot", commit: tag.commit } as const;
    managed.push(snapshot === undefined ? ref : { ...ref, snapshot });
  }
  return managed;
}

/**
 * The details of the snapshot tag `tag`, as the server's ref list gives them (`snapshotInfo` in
 * `apps/server`): none for a lightweight tag and for a tag object without a tagger; the note is
 * the tag message without the app's subject line and without a signature, left out when empty.
 */
function snapshotTag(tag: TagInfo): SnapshotTag | undefined {
  if (tag.tagger === null || tag.message === null) return undefined;
  const note = snapshotNoteOf(tag.name, tag.message);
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
  return trackingBranches(await workspace.listRemoteBranches()).get(rev) ?? null;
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
 * The commit of each remote-tracking branch name, one remote per name: `origin` first, then the
 * other remotes by name (`listRemoteBranches` sorts by remote).
 */
function trackingBranches(branches: readonly RemoteBranchInfo[]): Map<string, string> {
  const ordered = [
    ...branches.filter((branch) => branch.remote === PREFERRED_REMOTE),
    ...branches.filter((branch) => branch.remote !== PREFERRED_REMOTE),
  ];
  const commits = new Map<string, string>();
  for (const { name, commit } of ordered) {
    if (!commits.has(name)) commits.set(name, commit);
  }
  return commits;
}
