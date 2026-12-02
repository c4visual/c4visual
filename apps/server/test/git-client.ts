import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApiToken } from "../src/auth/api-tokens.ts";
import type { TokenScope } from "../src/auth/permissions.ts";
import type { Role } from "../src/auth/roles.ts";
import { type TestServer, userWith } from "./helpers.ts";

// The git client side of the git endpoint's tests (test/git-push.test.ts, test/git-hook.test.ts).

/** What a git client run printed, and its exit code. */
export interface ClientRun {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * The environment of the git client: the test process's, without its `GIT_*` variables, with no
 * system or global config (no credential manager), no prompts and the C locale; `extra` on top
 * (`LANGUAGE=en`: git then sends `Accept-Language: en`).
 */
export function clientEnvironment(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of Object.keys(env)) if (name.toUpperCase().startsWith("GIT_")) delete env[name];
  return {
    ...env,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_TERMINAL_PROMPT: "0",
    LANG: "C",
    LC_ALL: "C",
    NO_PROXY: "127.0.0.1",
    no_proxy: "127.0.0.1",
    ...extra,
  };
}

/** Runs the git client in `cwd` as Jörg Müller, never through a proxy; never rejects. */
export function runClient(
  cwd: string,
  args: readonly string[],
  env: Record<string, string> = {},
): Promise<ClientRun> {
  return new Promise((resolve) => {
    execFile(
      "git",
      [
        "-c",
        "credential.helper=",
        "-c",
        "user.name=Jörg Müller",
        "-c",
        "user.email=joerg.mueller@example.com",
        ...args,
      ],
      { cwd, env: clientEnvironment(env), maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === "number" ? error.code : 1;
        resolve({ code, stdout, stderr });
      },
    );
  });
}

/** Like `runClient`; rejects on a non-zero exit, resolves with the trimmed stdout. */
export async function client(
  cwd: string,
  args: readonly string[],
  env: Record<string, string> = {},
): Promise<string> {
  const run = await runClient(cwd, args, env);
  if (run.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${run.stderr}`);
  return run.stdout.trim();
}

/** A temporary directory for clones, removed by `cleanup`. */
export async function clientDir(): Promise<{ dir: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), "c4v-git-client-"));
  return {
    dir,
    cleanup: () => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
  };
}

/** An API token of a new user with `role` (keyusers get a department); its id and owner too. */
export async function tokenFor(
  server: TestServer,
  role: Role,
  scopes: readonly TokenScope[] = ["read"],
): Promise<{ token: string; tokenId: string; userId: string }> {
  await server.app.ready();
  const userId = await userWith(server, [
    role === "keyuser" ? { role, department: "einkauf" } : { role },
  ]);
  const created = await createApiToken(server.db, {
    userId,
    name: "git",
    expiresInDays: 1,
    scopes,
  });
  return { token: created.token, tokenId: created.info.id, userId };
}

/** The repository URL with the token as the Basic password (git answers the 401 with it). */
export function repositoryUrl(base: string, path: string, token: string): string {
  const url = new URL(path, base);
  url.username = "git";
  url.password = token;
  return url.href;
}
