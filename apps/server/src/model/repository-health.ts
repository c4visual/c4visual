import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { join } from "node:path";
import { type GitRunner, GitWorkspace } from "@c4visual/workspace";

/**
 * How long a passed Git check of the repository stands: `/api/v1/health` is public, so
 * a check that forked Git on every call would let anyone make the server start processes in a
 * loop. The Docker healthcheck calls every 30 seconds, so each of its calls still runs Git.
 */
export const REPOSITORY_GIT_CHECK_TTL_MS = 15_000;

/**
 * A read-only readiness probe: a fresh Git process checks the bare repository, and the
 * service account must be able to write its root, objects and refs directories. No test file,
 * lock or ref is created. This checks access, not free space or every future write's success.
 * The access checks run on every call; the Git process at most once per
 * {@link REPOSITORY_GIT_CHECK_TTL_MS} after one passed (after a failed one, on the next call).
 * Share an outstanding probe across callers: even a stalled Git process cannot fan out.
 * The health route bounds its wait independently; a later probe starts only after this settles.
 */
export function repositoryHealth(
  workspace: () => Promise<GitWorkspace>,
  runner?: GitRunner,
  options: { readonly gitCheckTtlMs?: number; readonly now?: () => number } = {},
): () => Promise<void> {
  const ttl = options.gitCheckTtlMs ?? REPOSITORY_GIT_CHECK_TTL_MS;
  const now = options.now ?? Date.now;
  let pending: Promise<void> | undefined;
  /** When the last Git check passed; `undefined` before the first and after a failed one. */
  let gitPassedAt: number | undefined;
  return () => {
    pending ??= (async () => {
      const { gitDir } = await workspace();
      await Promise.all(
        [gitDir, join(gitDir, "objects"), join(gitDir, "refs")].map((path) =>
          access(path, constants.R_OK | constants.W_OK | constants.X_OK),
        ),
      );
      if (gitPassedAt !== undefined && now() - gitPassedAt < ttl) return;
      gitPassedAt = undefined;
      await GitWorkspace.open(gitDir, runner === undefined ? {} : { runner });
      gitPassedAt = now();
    })().finally(() => {
      pending = undefined;
    });
    return pending;
  };
}
