// The smoke spec of the `writes` project proves its helpers (e2e/support/writes.ts) before
// the write specs build on them. signIn, createToken and tokenRequest run against the
// deployment. git and auditFor run against small local HTTP servers, as a unit-level proof of
// what the helpers send and how they read the answer; writes/git-clone-push.spec.ts runs
// both against the deployment's git endpoint and audit log.
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { signIn } from "../support/oidc";
import { expect, test } from "../support/test";
import { LOCALE } from "../support/texts";
import {
  type AuditEntry,
  auditFor,
  createToken,
  git,
  runId,
  tokenRequest,
} from "../support/writes";

// Each test signs its own user in, or none.
test.use({ storageState: { cookies: [], origins: [] } });

interface LocalServer {
  readonly url: string;
  readonly requests: {
    readonly url: string;
    readonly authorization: string | undefined;
    readonly acceptLanguage: string | undefined;
  }[];
  close(): Promise<void>;
}

/** An HTTP server on 127.0.0.1 that records every request and answers it with `handle`. */
async function localServer(
  handle: (request: IncomingMessage, response: ServerResponse) => void,
): Promise<LocalServer> {
  const requests: LocalServer["requests"][number][] = [];
  const server = createServer((request, response) => {
    requests.push({
      url: request.url ?? "",
      authorization: request.headers.authorization,
      acceptLanguage: request.headers["accept-language"],
    });
    handle(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

test("runId() names run-unique lower_snake_case ids", () => {
  const first = runId();
  const second = runId();
  expect(first).toMatch(/^e2e_[0-9a-f]{10}$/);
  expect(second).not.toBe(first);
  expect(runId("dept")).toMatch(/^dept_[0-9a-f]{10}$/);
  expect(() => runId("Not-Snake")).toThrow(/lower_snake_case/);
});

test("signIn and createToken: a keyuser's token acts as that keyuser, without a cookie", async ({
  page,
  playwright,
}) => {
  await signIn(page, "keyuser-einkauf", "/r/main/my-area");
  const id = runId();
  // Out of the server's order (read, propose, commit): the scopes compare as a set.
  const created = await createToken(page.request, ["propose", "read"], { runId: id });
  expect(created.name).toBe(`e2e ${id}`);
  // Without a run id, the token gets a fresh one.
  const fresh = await createToken(page.request, ["read"]);
  expect(fresh.name).toMatch(/^e2e e2e_[0-9a-f]{10}$/);
  expect(fresh.name).not.toBe(created.name);

  const listed = await page.request.get("/api/v1/api-tokens");
  expect(listed.status()).toBe(200);
  const { tokens } = (await listed.json()) as { tokens: { id: string; name: string }[] };
  expect(tokens).toContainEqual(expect.objectContaining({ id: created.id, name: created.name }));

  const api = await tokenRequest(playwright, created.token);
  try {
    const session = await api.get("/api/v1/session");
    expect(session.status(), await session.text()).toBe(200);
    expect(await session.json()).toMatchObject({ role: "keyuser", departments: ["org:einkauf"] });
    // A token never manages tokens (ADR-0024): the request carries the token, not a session.
    const refused = await api.get("/api/v1/api-tokens");
    expect(refused.status()).toBe(403);
    expect(await refused.json()).toMatchObject({ code: "session_required" });
  } finally {
    await api.dispose();
  }
});

test("git runs without a shell, sends the token as HTTP Basic, never in the arguments, and the suite's language", async () => {
  const cwd = test.info().outputPath("repo");
  mkdirSync(cwd, { recursive: true });
  await git(["init", "--quiet"], { cwd });
  const file = `${runId()}.c4v`;
  writeFileSync(path.join(cwd, file), "// e2e\n");
  // Shell syntax of every platform stays literal text.
  const message = `e2e: "quoted" && echo $(whoami) | more; %PATH% 'single'`;
  await git(["add", file], { cwd });
  await git(["commit", "--quiet", "-m", message], { cwd });
  expect((await git(["log", "-1", "--format=%s|%an"], { cwd })).stdout).toBe(
    `${message}|C4visual E2E\n`,
  );
  expect((await git(["branch", "--show-current"], { cwd })).stdout).toBe("main\n");

  // A smart-HTTP server with an empty repository: the advertisement is a service line and flushes.
  const remote = await localServer((_request, response) => {
    response.writeHead(200, {
      "content-type": "application/x-git-upload-pack-advertisement",
      "cache-control": "no-cache",
    });
    response.end("001e# service=git-upload-pack\n00000000");
  });
  try {
    const token = `c4v_${runId()}`;
    const listed = await git(["ls-remote", `${remote.url}/git/c4visual.git`], { cwd, token });
    expect(listed.stdout).toBe("");
    expect(remote.requests).toEqual([
      {
        url: "/git/c4visual.git/info/refs?service=git-upload-pack",
        authorization: `Basic ${Buffer.from(`e2e:${token}`).toString("base64")}`,
        // LANGUAGE: the server's push lines come in the suite's locale.
        acceptLanguage: expect.stringMatching(new RegExp(`^${LOCALE}\\b`)),
      },
    ]);
  } finally {
    await remote.close();
  }

  // A non-zero exit fails with git's message, or resolves with its code on request.
  await expect(git(["rev-parse", "--verify", "--quiet", "no_such_ref"], { cwd })).rejects.toThrow(
    /exited with 1/,
  );
  const refused = await git(["rev-parse", "--verify", "--quiet", "no_such_ref"], {
    cwd,
    allowFailure: true,
  });
  expect(refused.code).toBe(1);
});

test("auditFor pages through the audit log and keeps the run's events of one origin", async ({
  playwright,
}) => {
  const id = runId();
  const other = runId();
  const event = (origin: string, ref: string, paths: string[]): AuditEntry =>
    ({ type: "ref-update", origin, ref, paths }) as AuditEntry;
  const pages: Record<string, { events: AuditEntry[]; nextCursor: string | null }> = {
    first: {
      events: [
        event("git", "main", [`departments/${id}/department.c4v`]),
        event("git", "main", [`departments/${other}/department.c4v`]),
        event("upload", "main", [`departments/${id}/tools.c4v`]),
      ],
      nextCursor: "page-2",
    },
    "page-2": { events: [event("git", `proposal/${id}`, [])], nextCursor: null },
  };
  const log = await localServer((request, response) => {
    const url = new URL(request.url ?? "", "http://localhost");
    const page = pages[url.searchParams.get("cursor") ?? "first"];
    response.writeHead(page ? 200 : 404, { "content-type": "application/json" });
    response.end(JSON.stringify(page ?? { code: "not_found" }));
  });
  const admin = await playwright.request.newContext({ baseURL: log.url });
  try {
    expect(await auditFor(admin, { runId: id, origin: "git" })).toEqual([
      pages.first?.events[0],
      pages["page-2"]?.events[0],
    ]);
    expect(log.requests.map((request) => request.url)).toEqual([
      "/api/v1/admin/audit?origin=git",
      "/api/v1/admin/audit?origin=git&cursor=page-2",
    ]);
  } finally {
    await admin.dispose();
    await log.close();
  }
});
