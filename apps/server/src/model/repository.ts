import { mkdir, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { type GitRunner, GitWorkspace, supportsMergeTree } from "@c4visual/workspace";
import type { Database } from "../db/client.ts";
import { appCommits, proposals } from "../db/schema.ts";

/**
 * Opens the company repository (ADR-0004): a bare git repository at `path`. A missing or empty
 * directory gets a new repository whose `HEAD` names `main`, so a fresh install starts empty and
 * the first upload creates `main`. Anything else that is not a bare repository is an error
 * (`WorkspaceError` `not-a-repository`): the server never initializes over existing files.
 * `runner` starts its git processes (default: `processGitRunner`).
 */
export async function openRepository(path: string, runner?: GitRunner): Promise<GitWorkspace> {
  const dir = resolve(path);
  const options = runner === undefined ? {} : { runner };
  if (await isMissingOrEmpty(dir)) {
    await mkdir(dir, { recursive: true });
    return GitWorkspace.init(dir, { initialBranch: "main", ...options });
  }
  return GitWorkspace.open(dir, options);
}

async function isMissingOrEmpty(dir: string): Promise<boolean> {
  try {
    return (await readdir(dir)).length === 0;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return true;
    throw error;
  }
}

/** Before recovery can close a proposal or move any refs, catch a missing Git volume. */
export async function requireRepositoryHistory(
  db: Database,
  workspace: () => Promise<GitWorkspace>,
): Promise<void> {
  const [history] = await db
    .select({ commit: proposals.baseCommit })
    .from(proposals)
    .unionAll(db.select({ commit: appCommits.commit }).from(appCommits))
    .limit(1);
  if (!history) return;
  const refs = await (await workspace()).listAllRefs();
  if (!refs.some((ref) => ref.commit !== null)) {
    throw new Error(
      "The database records workspace history, but the Git repository has no commit refs. " +
        "Check the repository volume or restore the matching Git bundle and database dump before restarting.",
    );
  }
}

/**
 * Deletes the ref lock files a killed git process left (`GitWorkspace.removeStaleLocks`)
 * and logs each at warn: with one, every save to that branch (or, for `packed-refs.lock`, every
 * close of a proposal) failed until someone deleted the file by hand. Run once at startup, before
 * the server listens: one server per install (ADR-0001), so no git process writes the repository
 * then. Returns the deleted files.
 */
export async function removeStaleRepositoryLocks(
  workspace: GitWorkspace,
  log: { warn(object: object, message: string): void },
): Promise<string[]> {
  const removed = await workspace.removeStaleLocks();
  for (const file of removed) {
    log.warn(
      { file },
      "removed a git lock file a stopped git process left behind; ref updates work again",
    );
  }
  return removed;
}

/** Thrown by {@link requireSupportedGit}: the server does not start. */
export class GitTooOldError extends Error {
  constructor(version: string) {
    super(`git 2.38 or newer is required (git merge-tree --write-tree), found ${version}`);
    this.name = "GitTooOldError";
  }
}

/**
 * Refuses a git older than 2.38: proposal merges and refreshes need `git merge-tree
 * --write-tree` (ADR-0023). Checked once at startup, before the server listens.
 *
 * @throws GitTooOldError
 */
export async function requireSupportedGit(workspace: GitWorkspace): Promise<void> {
  const version = await workspace.gitVersion();
  if (!supportsMergeTree(version)) throw new GitTooOldError(version.text);
}
