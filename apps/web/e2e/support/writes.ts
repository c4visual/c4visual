/**
 * Helpers of the `writes` project (`e2e/writes/`): specs that save, propose, push and merge
 * change the repository and the database that every later spec sees, so they run one at a time
 * after the read-only `chromium` specs, and everything they create is named after a `runId()`
 * (files, DSL ids, branches, token names). They check what they created by that id, never a global
 * count: a kept stack runs them again, and an earlier write spec has already changed `main`.
 *
 * Signing a user in is `signIn` of `./oidc`.
 */
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  CreatedApiToken,
  type Origin,
  type TokenScope,
  WorkspaceResponse,
} from "@c4visual/api-contract";
import type { APIRequestContext, Page, PlaywrightWorkerArgs } from "@playwright/test";
import { ADMIN_STATE, BASE_URL } from "./env";
import { expect } from "./test";
import { LOCALE, t } from "./texts";

/**
 * "Übernehmen" on a proposal's review page: the header's button once the review's merge
 * check is ready, then the one confirmation ("Vorschlag #n in <Ziel> übernehmen?"), whose focus
 * starts on "Abbrechen" (Enter on the header's button never merges), and its "Übernehmen". The
 * caller checks the closed note.
 */
export async function confirmMerge(page: Page): Promise<void> {
  const merge = page.getByRole("button", {
    name: t("proposals.actions.merge.button"),
    exact: true,
  });
  await expect(merge).toBeEnabled();
  await merge.click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("button", { name: t("proposals.actions.cancel"), exact: true }),
  ).toBeFocused();
  await dialog
    .getByRole("button", { name: t("proposals.actions.merge.confirm"), exact: true })
    .click();
}

/**
 * A fresh id for what one spec creates: ASCII `lower_snake_case`, so it is a DSL identifier, a
 * department folder, a file name and a branch name alike (`e2e_3f9a0c1d2b`). Unique per call;
 * keep it in a constant and derive every name from it.
 */
export function runId(prefix = "e2e"): string {
  if (!/^[a-z][a-z0-9_]*$/.test(prefix)) {
    throw new Error(`runId prefix "${prefix}" is not lower_snake_case`);
  }
  return `${prefix}_${randomBytes(5).toString("hex")}`;
}

/**
 * Creates an API token for the user whose session `request` carries (`page.request` after
 * `signIn`, or the `request` fixture with the local admin's state), named `e2e <runId>` and
 * valid for one day. Pass the spec's own `runId` so the token (and its audit event) carries it;
 * without one it gets a fresh id. Fails the test unless the server answers 201 with exactly these
 * scopes, in any order (the server lists them in its own order). The answer is parsed with the
 * contract's `CreatedApiToken`, so a token without the `c4v_` secret or a field fails here;
 * the plain `token` is shown only in this answer.
 */
export async function createToken(
  request: APIRequestContext,
  scopes: readonly TokenScope[],
  options: { readonly runId?: string } = {},
): Promise<CreatedApiToken> {
  const name = `e2e ${options.runId ?? runId()}`;
  const response = await request.post("/api/v1/api-tokens", {
    data: { name, scopes, expiresInDays: 1 },
  });
  expect(response.status(), await response.text()).toBe(201);
  const created = CreatedApiToken.parse(await response.json());
  expect(created).toMatchObject({ name });
  expect([...created.scopes].sort()).toEqual([...new Set(scopes)].sort());
  return created;
}

/**
 * A request context that authenticates with `token` alone (`Authorization: Bearer`, ADR-0024):
 * no cookies, also in a project whose specs start signed in (the defaults of `use` reach every
 * request context). Dispose it at the end of the test.
 */
export function tokenRequest(
  playwright: PlaywrightWorkerArgs["playwright"],
  token: string,
): Promise<APIRequestContext> {
  return playwright.request.newContext({
    baseURL: BASE_URL,
    storageState: { cookies: [], origins: [] },
    extraHTTPHeaders: { authorization: `Bearer ${token}` },
  });
}

/** What `workspace` reads of a ref: its commit and its files. */
export interface RefWorkspace {
  /** The ref's commit (`WorkspaceResponse.commit`; never `null` here, see `workspace`). */
  readonly commit: string;
  /** Every workspace file of the commit, by path. */
  readonly files: ReadonlyMap<string, string>;
  /** The text of `path`; throws when the ref has no such file. */
  readonly file: (path: string) => string;
}

/**
 * The commit and the files of `ref` (`GET /api/v1/refs/:ref/workspace`), with the session
 * or token of `source`: a page or browser context (its `request`) or a request context. Fails
 * the test unless the server answers 200 with a `WorkspaceResponse` of the contract and a commit
 * (the suite's `main` always has one, and so has every branch and tag).
 */
export async function workspace(
  source: { readonly request: APIRequestContext } | APIRequestContext,
  ref: string,
): Promise<RefWorkspace> {
  // A request context has `get`; a page and a browser context have none, but a `request`.
  const request = "get" in source ? source : source.request;
  const response = await request.get(`/api/v1/refs/${encodeURIComponent(ref)}/workspace`);
  expect(response.status(), await response.text()).toBe(200);
  const body = WorkspaceResponse.parse(await response.json());
  if (body.commit === null) throw new Error(`${ref} has no commit`);
  const files = new Map(body.files.map((file) => [file.path, file.content]));
  return {
    commit: body.commit,
    files,
    file: (path) => {
      const content = files.get(path);
      if (content === undefined) throw new Error(`${ref} has no file ${path}`);
      return content;
    },
  };
}

/** The company repository over git's smart HTTP (ADR-0024): clone, fetch and push here. */
export const GIT_URL = `${BASE_URL}/git/c4visual.git`;

export interface GitOptions {
  /** The working directory: the clone, or its parent for `clone` (e.g. `testInfo.outputPath()`). */
  readonly cwd: string;
  /** An API token: sent as HTTP Basic with the token as the password (ADR-0024). */
  readonly token?: string;
  /** Resolve with the exit code instead of failing on a non-zero exit (a refused push). */
  readonly allowFailure?: boolean;
}

export interface GitResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Config that `git` reads from the environment (`GIT_CONFIG_COUNT`), never from the command line. */
function configEnv(entries: readonly (readonly [string, string])[]): Record<string, string> {
  const env: Record<string, string> = { GIT_CONFIG_COUNT: String(entries.length) };
  entries.forEach(([key, value], index) => {
    env[`GIT_CONFIG_KEY_${index}`] = key;
    env[`GIT_CONFIG_VALUE_${index}`] = value;
  });
  return env;
}

/**
 * Runs `git <args>` in `cwd` without a shell (arguments reach git verbatim, on Windows too) and
 * with a config of its own: no system or global config (no credential manager, no `autocrlf`, no
 * signing), a fixed author, `main` as the initial branch, never a prompt, and `LANGUAGE` set to
 * the suite's locale: git sends it as `Accept-Language`, so what the server's hooks print comes in
 * the language of `t()`, whatever the machine's locale. The token travels in an
 * `Authorization: Basic` header set through the environment, so it appears neither in the
 * arguments nor in a remote URL. Fails on a non-zero exit with git's output, unless
 * `allowFailure`.
 */
export function git(args: readonly string[], options: GitOptions): Promise<GitResult> {
  const config: [string, string][] = [
    ["user.name", "C4visual E2E"],
    ["user.email", "e2e@example.com"],
    ["init.defaultBranch", "main"],
    ["core.autocrlf", "false"],
    ["commit.gpgSign", "false"],
    ["credential.helper", ""],
  ];
  if (options.token !== undefined) {
    const basic = Buffer.from(`e2e:${options.token}`).toString("base64");
    config.push(["http.extraHeader", `Authorization: Basic ${basic}`]);
  }
  const env = {
    ...process.env,
    GIT_CONFIG_NOSYSTEM: "1",
    // Git for Windows reads "/dev/null" as its null device, too.
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_TERMINAL_PROMPT: "0",
    LANGUAGE: LOCALE,
    GIT_ASKPASS: "",
    SSH_ASKPASS: "",
    ...configEnv(config),
  };
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      [...args],
      { cwd: options.cwd, env, shell: false, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error && typeof error.code !== "number") {
          reject(error);
          return;
        }
        const code = error ? Number(error.code) : 0;
        if (code !== 0 && options.allowFailure !== true) {
          reject(new Error(`git ${args.join(" ")} exited with ${code}:\n${stderr}${stdout}`));
          return;
        }
        resolve({ code, stdout, stderr });
      },
    );
  });
}

/**
 * Runs `use` with a request context of the local admin (the setup's state, a login session): for
 * a spec's setup and clean-up, and for `auditFor`, whose route is admins only and session only.
 * Disposes the context afterwards.
 */
export async function asAdmin<T>(
  playwright: PlaywrightWorkerArgs["playwright"],
  use: (admin: APIRequestContext) => Promise<T>,
): Promise<T> {
  const admin = await playwright.request.newContext({
    baseURL: BASE_URL,
    storageState: ADMIN_STATE,
  });
  try {
    return await use(admin);
  } finally {
    await admin.dispose();
  }
}

/** An entry of the admin audit log (`GET /api/v1/admin/audit`), as far as specs need it. */
export interface AuditEntry {
  readonly origin: Origin;
  readonly type: string;
  readonly ref?: string | null;
  readonly [field: string]: unknown;
}

/** One page of the audit log, newest first; `nextCursor` is `null` on the last page. */
interface AuditPage {
  readonly events: readonly AuditEntry[];
  readonly nextCursor: string | null;
}

/**
 * The audit events of one spec's run: every event of `origin` that names `runId` anywhere (its
 * ref, paths or details), newest first. `request` carries an admin's session (the `writes`
 * project's default `request`; the route is session only). Pages through the whole log with
 * `cursor`; filters by origin on the server and again here, so it never counts other runs.
 */
export async function auditFor(
  request: APIRequestContext,
  filter: { readonly runId: string; readonly origin: Origin },
): Promise<AuditEntry[]> {
  const found: AuditEntry[] = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  do {
    const params: Record<string, string> = { origin: filter.origin };
    if (cursor !== null) params.cursor = cursor;
    const response = await request.get("/api/v1/admin/audit", { params });
    expect(response.status(), await response.text()).toBe(200);
    const page = (await response.json()) as AuditPage;
    for (const event of page.events) {
      if (event.origin === filter.origin && JSON.stringify(event).includes(filter.runId)) {
        found.push(event);
      }
    }
    cursor = page.nextCursor;
    if (cursor !== null) {
      if (seen.has(cursor)) throw new Error(`the audit log repeated the cursor ${cursor}`);
      seen.add(cursor);
    }
  } while (cursor !== null);
  return found;
}
