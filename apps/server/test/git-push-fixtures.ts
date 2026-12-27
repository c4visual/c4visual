import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { GitWorkspace } from "@c4visual/workspace";
import { expect } from "vitest";
import type { TokenScope } from "../src/auth/permissions.ts";
import type { Role } from "../src/auth/roles.ts";
import { GIT_REPOSITORY_PATH } from "../src/routes/git.ts";
import type { AuditEvent } from "../src/write/audit.ts";
import {
  client,
  clientDir,
  clientEnvironment,
  repositoryUrl,
  runClient,
  tokenFor,
} from "./git-client.ts";
import {
  type SeededRepository,
  type SeededRepositoryOptions,
  unflushed,
  useSeededRepository,
  withoutFsync,
  writeCommits,
} from "./git-seed.ts";
import type { TestServer, TestServerOptions, useTestServer } from "./helpers.ts";
import { WORKSPACE_CONFIG } from "./model-fixtures.ts";

// What the push tests share (test/git-push.test.ts, test/git-push-rules.test.ts): a seeded
// server with a token and a clone to push from, and the checks of a refused push.

// A push starts the git client, its remote helper, pack-objects, receive-pack, two hooks (each a
// Node process) and a compile; process start-up is slow on Windows, more so beside other jobs.
export const PUSH_TIMEOUT = 30_000;

export const SYSTEMS =
  'system erp "ERP" {\n  category erp\n}\nsystem plm "PLM" {\n  category plm\n}\n';
/** `material.dispo` has two leading systems: C4V-MD-002, an inherited error of every base. */
export const MASTERDATA =
  'masterData material "Material" {\n  group dispo "Dispo" {\n    leading erp\n    leading plm\n  }\n}\n';
/** One more group with two leading systems: an error the push introduces. */
export const BROKEN_MASTERDATA = MASTERDATA.replace(
  "}\n}\n",
  '}\n  group einkauf "Einkauf" {\n    leading erp\n    leading plm\n  }\n}\n',
);
export const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": SYSTEMS,
  "catalog/masterdata.c4v": MASTERDATA,
};
export const CRM = 'system crm "CRM" {\n  category crm\n}\n';
export const AUTHOR = { name: "Seed", email: "seed@example.invalid" };
export const ENGLISH = { LANGUAGE: "en" };

/**
 * A repository whose `main` holds BASE, seeded once per file for {@link pushing}'s `seeded`
 * (`useSeededRepository`): call it at the top of a test file.
 */
export function useSeededBase(options: SeededRepositoryOptions = {}): () => SeededRepository {
  return useSeededRepository(
    [{ ref: "main", parent: null, files: BASE, author: AUTHOR, message: "Seed" }],
    options,
  );
}

export interface Pushing {
  readonly server: TestServer;
  readonly repository: GitWorkspace;
  /** `main` as seeded: one commit with BASE. */
  readonly main: string;
  /** A clone of the repository (made locally); its `origin` is the server's git URL. */
  readonly work: string;
  readonly userId: string;
  readonly tokenId: string;
  readonly events: AuditEvent[];
  /** Pushes from `work` (`git push origin …`), English messages unless `env` says otherwise. */
  push(args: readonly string[], env?: Record<string, string>): ReturnType<typeof runClient>;
  /** Commits `files` in `work` (written, `git add`ed) and returns the new commit. */
  commit(files: Readonly<Record<string, string>>, message?: string): Promise<string>;
  cleanup(): Promise<void>;
}

/**
 * A server whose `main` holds BASE, an API token of `role` with `scopes`, the server listening,
 * and a clone to push from. The clone comes from the repository's folder (no HTTP), so each test
 * spends its HTTP round trips on the push alone. With `seeded` ({@link useSeededBase}) the server
 * runs on a copy of the repository seeded once per file, and the scenarios are set with one git
 * process; without it, each test initializes and seeds its own.
 */
export async function pushing(
  startServer: ReturnType<typeof useTestServer>,
  options: {
    readonly role?: Role;
    readonly scopes?: readonly TokenScope[];
    readonly server?: TestServerOptions;
    readonly scenarios?: readonly string[];
    readonly seeded?: () => SeededRepository;
  } = {},
): Promise<Pushing> {
  const events: AuditEvent[] = [];
  const recordAudit = async (event: AuditEvent) => void events.push(event);
  let server: TestServer;
  let repository: GitWorkspace;
  let main: string;
  if (options.seeded) {
    const { commits, copy } = options.seeded();
    const { repoPath, workspace } = await copy();
    server = await startServer({
      ...options.server,
      config: { ...options.server?.config, repoPath },
      deps: { recordAudit, ...options.server?.deps, workspace },
    });
    repository = workspace;
    main = commits[0] as string;
    await writeCommits(
      repoPath,
      (options.scenarios ?? []).map((ref) => ({ ref, at: main })),
    );
  } else {
    server = await startServer({
      ...options.server,
      deps: { recordAudit, ...options.server?.deps },
    });
    // The file's own repository: no flushes to disk, for the seed or for the pushes.
    repository = await GitWorkspace.init(server.repoPath, { runner: unflushed() });
    await withoutFsync(server.repoPath);
    const seeded = await repository.commit({
      ref: "refs/heads/main",
      expectedParent: null,
      changes: { upsert: new Map(Object.entries(BASE)) },
      author: AUTHOR,
      message: "Seed",
    });
    if (seeded.status !== "committed") throw new Error(seeded.status);
    main = seeded.commit;
    for (const scenario of options.scenarios ?? []) {
      await repository.createBranch(scenario, main);
    }
  }
  const { token, tokenId, userId } = await tokenFor(
    server,
    options.role ?? "expert",
    options.scopes ?? ["read", "propose", "commit"],
  );
  const base = await server.app.listen({ host: "127.0.0.1", port: 0 });
  const { dir, cleanup } = await clientDir();
  const work = join(dir, "work");
  await client(dir, ["clone", "--quiet", server.repoPath, "work"]);
  await client(work, [
    "remote",
    "set-url",
    "origin",
    repositoryUrl(base, GIT_REPOSITORY_PATH, token),
  ]);
  return {
    server,
    repository,
    main,
    work,
    userId,
    tokenId,
    events,
    push: (args, env = ENGLISH) => runClient(work, ["push", "origin", ...args], env),
    commit: async (files, message = "Change") => {
      for (const [path, content] of Object.entries(files)) {
        await mkdir(join(work, path, ".."), { recursive: true });
        await writeFile(join(work, path), content);
      }
      await client(work, ["add", "--all"]);
      await client(work, ["commit", "--quiet", "--allow-empty", "-m", message]);
      return client(work, ["rev-parse", "HEAD"]);
    },
    cleanup,
  };
}

/** The `remote:` lines of a push, without the prefix. */
export function remoteLines(stderr: string): string[] {
  return stderr
    .split(/\r?\n/)
    .filter((line) => line.startsWith("remote: "))
    .map((line) => line.slice("remote: ".length).trimEnd());
}

/**
 * Pushes `args`, expects a refusal of `ref` by `rule` (English), and that nothing landed: no ref
 * moved and no audit event. Returns the `remote:` lines.
 */
export async function expectRefused(
  p: Pushing,
  args: readonly string[],
  rule: string,
  ref: string,
): Promise<string[]> {
  const refs = await p.repository.listBranches();
  const tags = await p.repository.listTags();
  const run = await p.push(args);
  expect(run.code, run.stderr).not.toBe(0);
  const lines = remoteLines(run.stderr);
  expect(lines[0]).toBe("C4visual refused the push. Nothing was written.");
  expect(lines.some((line) => line.startsWith(`${ref}: `) && line.endsWith(`(rule ${rule})`))).toBe(
    true,
  );
  expect(run.stderr).toContain("pre-receive hook declined");
  expect(await p.repository.listBranches()).toEqual(refs);
  expect(await p.repository.listTags()).toEqual(tags);
  expect(p.events).toEqual([]);
  return lines;
}

/** Writes a loose commit object without git's checks (`--literally`) in `cwd`; returns its id. */
export function hashObject(cwd: string, content: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "git",
      ["hash-object", "-t", "commit", "--literally", "-w", "--stdin"],
      { cwd, env: clientEnvironment() },
      (error, stdout) => (error ? reject(error) : resolve(stdout.trim())),
    );
    child.stdin?.end(content);
  });
}

/** Writes `update-index --index-info` records (`<mode> <blob>\t<path>\0`) into the index of `work`, whatever bytes a path holds. */
export function indexInfo(work: string, entries: Uint8Array): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const child = execFile(
      "git",
      ["-c", "core.ignoreCase=false", "update-index", "--add", "-z", "--index-info"],
      { cwd: work, env: clientEnvironment() },
      (error) => (error ? reject(error) : resolve()),
    );
    child.stdin?.end(entries);
  });
}
