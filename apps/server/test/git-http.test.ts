// Git over smart HTTP (ADR-0024, routes/git.ts): real clones and fetches with the git CLI against
// a listening server (protocol v0 and v2, the 401 challenge answered from the URL's credentials),
// and the access rules, media types and bodies through inject().
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { Agent, request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import { type GitStream, GitWorkspace } from "@c4visual/workspace";
import { describe, expect, onTestFinished, test, vi } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import type { TokenScope } from "../src/auth/permissions.ts";
import type { Role } from "../src/auth/roles.ts";
import {
  GIT_REPOSITORY_PATH,
  LINGER_MS,
  MAX_UPLOAD_PACK_REQUEST_BYTES,
} from "../src/routes/git.ts";
import { useSeededRepository } from "./git-seed.ts";
import { sessionFor, type TestServer, userWith, useTestServer } from "./helpers.ts";

const startServer = useTestServer({ warm: true });
const INFO_REFS = `${GIT_REPOSITORY_PATH}/info/refs?service=git-upload-pack`;
const UPLOAD_PACK = `${GIT_REPOSITORY_PATH}/git-upload-pack`;
const RECEIVE_PACK = `${GIT_REPOSITORY_PATH}/git-receive-pack`;
const CHALLENGE = 'Basic realm="C4visual"';
const AUTHOR = { name: "Test", email: "test@example.com" };
const SCENARIO_FILE = "masterData kunde {\n}\n";

/** An API token of a new user with `role` (keyusers get a department). */
async function tokenFor(
  server: TestServer,
  role: Role,
  scopes: readonly TokenScope[] = ["read"],
): Promise<string> {
  await server.app.ready();
  const userId = await userWith(server, [
    role === "keyuser" ? { role, department: "einkauf" } : { role },
  ]);
  const { token } = await createApiToken(server.db, {
    userId,
    name: "git",
    expiresInDays: 1,
    scopes,
  });
  return token;
}

const basic = (token: string, user = "git") =>
  `Basic ${Buffer.from(`${user}:${token}`).toString("base64")}`;

/** One pkt-line: four hex digits of length, then the payload. */
const pkt = (text: string) => (text.length + 4).toString(16).padStart(4, "0") + text;

/** A protocol v2 `ls-refs` request: what `git ls-remote` sends first. */
const LS_REFS = Buffer.from(`${pkt("command=ls-refs\n")}0001${pkt("peel\n")}0000`);

/**
 * The environment of the git client: the test process's, without its `GIT_*` variables, with no
 * system or global config (no credential manager) and no prompts.
 */
function clientEnvironment(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of Object.keys(env)) if (name.toUpperCase().startsWith("GIT_")) delete env[name];
  return {
    ...env,
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_TERMINAL_PROMPT: "0",
    LANG: "C",
    LC_ALL: "C",
    ...extra,
  };
}

/** Runs the git client; rejects with its stderr on a non-zero exit. */
function git(
  args: readonly string[],
  options: { readonly cwd?: string; readonly env?: Record<string, string> } = {},
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      "git",
      // No `git maintenance run --auto` after a fetch: one process less.
      ["-c", "credential.helper=", "-c", "maintenance.auto=false", ...args],
      { cwd: options.cwd, env: clientEnvironment(options.env), maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error) reject(new Error(`git ${args.join(" ")} failed: ${stderr}`));
        else resolve({ stdout, stderr });
      },
    );
  });
}

/** A temporary directory for clones, removed by `cleanup`. */
async function clientDir(): Promise<{ dir: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), "c4v-git-client-"));
  return {
    dir,
    cleanup: () => rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
  };
}

/** `main`'s one commit, at a fixed time: seeded alike, two repositories share its id. */
const MAIN_COMMIT = {
  ref: "main",
  parent: null,
  files: { "catalog/systems.c4v": "system erp {\n}\n" },
  author: AUTHOR,
  message: "initial",
  time: 1_767_225_600,
} as const;

/**
 * One repository for every test that only reads, seeded with one `git fast-import`:
 * `main`, a scenario one commit ahead, a proposal, a snapshot tag, and two refs a clone must not
 * see (an archived proposal, an unmanaged branch, a demo ref of ADR-0035).
 */
const seeded = useSeededRepository([
  MAIN_COMMIT,
  {
    ref: "scenario/erp-2027",
    parent: 0,
    files: { "catalog/data.c4v": SCENARIO_FILE },
    author: AUTHOR,
    message: "scenario",
  },
  { ref: "proposal/7", at: 0 },
  { ref: "intern", at: 0 },
  { ref: "refs/archive/proposal/3", at: 0 },
  // ADR-0035: the read-only demo is never cloned.
  { ref: "refs/demo/main", at: 0 },
  { tag: "snapshot/ist-2026", at: 0, tagger: AUTHOR, message: "Ist 2026" },
]);

/** `main`: the first commit; `scenario/erp-2027`: a child of `main` with a file `main` lacks. */
const seededCommits = () => {
  const [main, scenario] = seeded().commits as [string, string];
  return { main, scenario };
};

/**
 * What a single-branch clone of `main` holds, for the fetch test (no clone of its own): `main`
 * with its objects only, the same commit as the server's.
 */
const cloneOfMain = useSeededRepository([MAIN_COMMIT]);

/**
 * An empty repository, as a new install's `openRepository` creates it, seeded once per file: the
 * test that clones it runs no `git init` of its own.
 */
const empty = useSeededRepository([]);

/** A test server on the shared repository (it only reads it). */
const readOnlyServer = (config: Parameters<typeof startServer>[0] = {}) => {
  const { repoPath, workspace } = seeded().shared;
  return startServer({
    ...config,
    config: { ...config.config, repoPath },
    deps: { ...config.deps, workspace },
  });
};

/**
 * A listening server on the shared repository at log level `debug`, and the repository's URL
 * with an expert's read token as its credentials: git answers the 401 challenge with them (curl
 * sends none up front).
 */
async function cloneServer(): Promise<{ server: TestServer; token: string; url: URL }> {
  const server = await readOnlyServer({ config: { logLevel: "debug" } });
  const token = await tokenFor(server, "expert");
  const base = await server.app.listen({ host: "127.0.0.1", port: 0 });
  const url = new URL(GIT_REPOSITORY_PATH, base);
  url.username = "git";
  url.password = token;
  return { server, token, url };
}

/** The refs of a client repository: name, object and the peeled object of a tag. */
async function clientRefs(gitDir: string): Promise<string[]> {
  const refs = await git(["for-each-ref", "--format=%(refname) %(objectname) %(*objectname)"], {
    cwd: gitDir,
  });
  return refs.stdout.split("\n").filter(Boolean);
}

/** Request logs exist, but neither the token nor its Authorization header reach them. */
function expectNoCredentialsLogged(server: TestServer, token: string): void {
  const logs = server.logs.join("\n");
  expect(logs).toContain(GIT_REPOSITORY_PATH);
  expect(logs).not.toContain(token);
  expect(logs).not.toContain(Buffer.from(`git:${token}`).toString("base64"));
  expect(logs.toLowerCase()).not.toContain("basic ");
  expect(server.logs.some((line) => /"authorization":"(?!\[redacted\])/i.test(line))).toBe(false);
}

const PROTOCOLS = [
  ["0", "# service=git-upload-pack"],
  ["2", "version 2"],
] as const;

// A clone and a fetch each start about ten git processes (client and server), which take seconds
// on a loaded Windows machine: one per test.
describe("clone and fetch with git", () => {
  test.each(PROTOCOLS)(
    "protocol v%s: an expert's read token clones main",
    async (version, marker) => {
      const { server, token, url } = await cloneServer();
      const { main } = seededCommits();
      const { dir, cleanup } = await clientDir();
      try {
        const clone = await git(
          [
            "-c",
            `protocol.version=${version}`,
            "clone",
            "--bare",
            "--single-branch",
            "--branch",
            "main",
            url.href,
            "c.git",
          ],
          { cwd: dir, env: { GIT_TRACE_PACKET: "1" } },
        );
        expect(clone.stderr).toContain(marker);
        // main, and the snapshot tag on it (git follows tags of what it fetches).
        expect(await clientRefs(join(dir, "c.git"))).toEqual([
          `refs/heads/main ${main} `,
          expect.stringMatching(new RegExp(`^refs/tags/snapshot/ist-2026 [0-9a-f]{40} ${main}$`)),
        ]);
      } finally {
        await cleanup();
      }
      expectNoCredentialsLogged(server, token);
    },
  );

  test.each(PROTOCOLS)(
    "protocol v%s: a clone of main fetches the other managed refs",
    async (version, marker) => {
      const { server, token, url } = await cloneServer();
      const { main, scenario } = seededCommits();
      const { repoPath: cloned } = await cloneOfMain().copy();
      expect(cloneOfMain().commits).toEqual([main]);
      // The scenario's commit is new to the clone: the fetch negotiates and sends its objects.
      const fetch = await git(
        ["-c", `protocol.version=${version}`, "fetch", url.href, "+refs/*:refs/*"],
        { cwd: cloned, env: { GIT_TRACE_PACKET: "1" } },
      );
      expect(fetch.stderr).toContain(marker);
      // Every managed ref, the snapshot tag peeled to main; no archived or unmanaged ref.
      expect(await clientRefs(cloned)).toEqual([
        `refs/heads/main ${main} `,
        `refs/heads/proposal/7 ${main} `,
        `refs/heads/scenario/erp-2027 ${scenario} `,
        expect.stringMatching(new RegExp(`^refs/tags/snapshot/ist-2026 [0-9a-f]{40} ${main}$`)),
      ]);
      const file = await git(["cat-file", "-p", `${scenario}:catalog/data.c4v`], { cwd: cloned });
      expect(file.stdout).toBe(SCENARIO_FILE);
      expectNoCredentialsLogged(server, token);
    },
  );

  test("clones the empty repository of a new install", async () => {
    const { repoPath, workspace } = empty().shared;
    const server = await startServer({ config: { repoPath }, deps: { workspace } });
    const token = await tokenFor(server, "admin");
    const base = await server.app.listen({ host: "127.0.0.1", port: 0 });
    const url = new URL(GIT_REPOSITORY_PATH, base);
    url.username = "git";
    url.password = token;
    const { dir, cleanup } = await clientDir();
    try {
      const clone = await git(["clone", "--bare", url.href, "empty.git"], { cwd: dir });
      expect(clone.stderr).toContain("empty repository");
      const refs = await git(["for-each-ref"], { cwd: join(dir, "empty.git") });
      expect(refs.stdout).toBe("");
    } finally {
      await cleanup();
    }
  });
});

describe("authentication", () => {
  test("no credentials, a wrong token, a user name only and a bearer token get 401 with the Basic challenge", async () => {
    const server = await startServer();
    const token = await tokenFor(server, "expert");
    for (const authorization of [
      undefined,
      basic("c4v_not-a-real-token-0123456789012345678901234567"),
      basic(""),
      `Basic ${Buffer.from(token).toString("base64")}`,
      `Bearer ${token}`,
      "Basic not base64!",
    ]) {
      const response = await server.app.inject({
        method: "GET",
        url: INFO_REFS,
        headers: authorization === undefined ? {} : { authorization },
      });
      expect(response.statusCode, authorization).toBe(401);
      expect(response.headers["www-authenticate"]).toBe(CHALLENGE);
      expect(response.json()).toMatchObject({ code: "unauthenticated" });
    }
    const post = await server.app.inject({
      method: "POST",
      url: UPLOAD_PACK,
      headers: { "content-type": "application/x-git-upload-pack-request" },
      payload: LS_REFS,
    });
    expect(post.statusCode).toBe(401);
    expect(post.headers["www-authenticate"]).toBe(CHALLENGE);
  });

  test("a session cookie alone is ignored (401), and left alone", async () => {
    // `/api/v1/refs` reads the repository: the shared one, so the test runs no `git init`.
    const server = await readOnlyServer();
    const { cookie } = await sessionFor(server, [{ role: "admin" }]);
    // The cookie is valid for the API...
    const api = await server.app.inject({
      method: "GET",
      url: "/api/v1/refs",
      headers: { cookie },
    });
    expect(api.statusCode).toBe(200);
    // ...but /git never reads it.
    const response = await server.app.inject({
      method: "GET",
      url: INFO_REFS,
      headers: { cookie },
    });
    expect(response.statusCode).toBe(401);
    expect(response.headers["www-authenticate"]).toBe(CHALLENGE);
    expect(response.headers["set-cookie"]).toBeUndefined();
  });

  test("viewers and keyusers get 403, and so does a token without the read scope", async () => {
    const server = await startServer();
    for (const role of ["viewer", "keyuser"] as const) {
      const response = await server.app.inject({
        method: "GET",
        url: INFO_REFS,
        headers: { authorization: basic(await tokenFor(server, role, ["read"])) },
      });
      expect(response.statusCode, role).toBe(403);
      expect(response.json()).toEqual({ code: "forbidden", message: "Requires role expert" });
    }
    const noRead = await server.app.inject({
      method: "GET",
      url: INFO_REFS,
      headers: { authorization: basic(await tokenFor(server, "expert", ["propose", "commit"])) },
    });
    expect(noRead.statusCode).toBe(403);
    expect(noRead.json()).toMatchObject({ code: "forbidden", details: { scope: "read" } });
  });

  test("experts and admins with a read token get the v0 advertisement, any user name", async () => {
    const server = await readOnlyServer();
    for (const role of ["expert", "admin"] as const) {
      const response = await server.app.inject({
        method: "GET",
        url: INFO_REFS,
        headers: { authorization: basic(await tokenFor(server, role), "anything@example.com") },
      });
      expect(response.statusCode, role).toBe(200);
      expect(response.headers["content-type"]).toBe("application/x-git-upload-pack-advertisement");
      expect(response.headers["cache-control"]).toBe("no-cache, max-age=0, must-revalidate");
      // Streamed: no length up front.
      expect(response.headers["content-length"]).toBeUndefined();
      expect(response.body.startsWith("001e# service=git-upload-pack\n0000")).toBe(true);
      expect(response.body).toContain("refs/heads/main");
      expect(response.body).not.toContain("refs/archive");
      expect(response.body).not.toContain("refs/demo");
      expect(response.body).not.toContain("refs/heads/intern");
    }
  });
});

describe("protocol", () => {
  test("v2: the advertisement has no service line, and a gzip body is inflated", async () => {
    const server = await readOnlyServer();
    const { main } = seededCommits();
    const authorization = basic(await tokenFor(server, "expert"));
    // git accepts gzip answers, but /git is never compressed: git negotiates its own
    // encodings, and pack data is compressed already.
    const v2 = { authorization, "git-protocol": "version=2", "accept-encoding": "gzip, br" };
    const advertisement = await server.app.inject({ method: "GET", url: INFO_REFS, headers: v2 });
    expect(advertisement.statusCode).toBe(200);
    expect(advertisement.headers["content-encoding"]).toBeUndefined();
    expect(advertisement.body.startsWith("000eversion 2\n")).toBe(true);

    for (const [encoding, payload] of [
      [undefined, LS_REFS],
      ["gzip", gzipSync(LS_REFS)],
    ] as const) {
      const response = await server.app.inject({
        method: "POST",
        url: UPLOAD_PACK,
        headers: {
          ...v2,
          "content-type": "application/x-git-upload-pack-request",
          ...(encoding ? { "content-encoding": encoding } : {}),
        },
        payload,
      });
      expect(response.statusCode, encoding).toBe(200);
      expect(response.headers["content-type"]).toBe("application/x-git-upload-pack-result");
      expect(response.headers["content-encoding"], encoding).toBeUndefined();
      expect(response.body).toContain(`${main} refs/heads/main\n`);
      expect(response.body).toContain("refs/tags/snapshot/ist-2026 peeled:");
      expect(response.body).not.toContain("refs/archive");
      expect(response.body).not.toContain("refs/demo");
      expect(response.body.endsWith("0000")).toBe(true);
    }
  });

  test("other media types and encodings get 415", async () => {
    const server = await startServer();
    const authorization = basic(await tokenFor(server, "expert"));
    for (const headers of [
      { "content-type": "application/json" },
      { "content-type": "application/x-git-receive-pack-request" },
      { "content-type": "application/x-git-upload-pack-request", "content-encoding": "br" },
    ]) {
      const response = await server.app.inject({
        method: "POST",
        url: UPLOAD_PACK,
        headers: { authorization, "git-protocol": "version=2", ...headers },
        payload: headers["content-type"] === "application/json" ? "{}" : LS_REFS,
      });
      expect(response.statusCode, JSON.stringify(headers)).toBe(415);
      expect(response.json()).toMatchObject({ code: "unsupported_media_type" });
    }
  });
});

describe("the upload-pack body cap", () => {
  const CAP = 64 * 1024;
  const UPLOAD_PACK_REQUEST = {
    "content-type": "application/x-git-upload-pack-request",
    "git-protocol": "version=2",
  };
  /** An `ls-refs` argument: upload-pack reads such lines until the flush, which never comes. */
  const PREFIX_LINE = pkt("ref-prefix refs/heads/x\n");
  const LS_REFS_START = `${pkt("command=ls-refs\n")}0001`;

  /**
   * A streamed `ls-refs` request that never sends its flush: `LS_REFS_START`, then 4 KiB chunks of
   * arguments, `chunks` of them or without end.
   */
  function lsRefsWithoutEnd(chunks = Number.POSITIVE_INFINITY): Readable {
    const chunk = Buffer.from(PREFIX_LINE.repeat(Math.ceil(4096 / PREFIX_LINE.length)));
    let sent = 0;
    return new Readable({
      read() {
        if (sent >= chunks) this.push(null);
        else this.push(sent === 0 ? Buffer.concat([Buffer.from(LS_REFS_START), chunk]) : chunk);
        sent += 1;
      },
    });
  }

  /** Every git process the route starts in this test, to see how each one ended. */
  function watchGit(): GitStream[] {
    const started: GitStream[] = [];
    const service = GitWorkspace.prototype.service;
    const spy = vi.spyOn(GitWorkspace.prototype, "service").mockImplementation(function (
      this: GitWorkspace,
      request,
    ) {
      const stream = service.call(this, request);
      started.push(stream);
      return stream;
    });
    onTestFinished(() => spy.mockRestore());
    return started;
  }

  const cappedServer = () => readOnlyServer({ deps: { gitFetch: { maxRequestBytes: CAP } } });

  test("is generous by default", () => {
    expect(MAX_UPLOAD_PACK_REQUEST_BYTES).toBe(64 * 1024 * 1024);
  });

  test("a streamed body past the cap gets the 413, and git is stopped", async () => {
    const server = await cappedServer();
    const authorization = basic(await tokenFor(server, "expert"));
    const started = watchGit();
    // 1 MiB, 16 times the cap.
    const body = lsRefsWithoutEnd(256);
    try {
      const response = await server.app.inject({
        method: "POST",
        url: UPLOAD_PACK,
        headers: { authorization, ...UPLOAD_PACK_REQUEST },
        payload: body,
      });
      expect(response.statusCode).toBe(413);
      expect(response.headers["content-type"]).toMatch(/^application\/json/);
      expect(response.json()).toEqual({
        code: "payload_too_large",
        message: `The request body exceeds ${CAP} bytes`,
      });
      // git was still reading arguments: only the kill ended it.
      expect(started).toHaveLength(1);
      const exit = await started[0]?.exited;
      expect(exit?.signal).not.toBeNull();
      expect(server.logs.join("\n")).toContain("git request body too large");
    } finally {
      body.destroy();
    }
  });

  test("the cap counts the inflated bytes of a gzip body; a body under it is served", async () => {
    const server = await cappedServer();
    const { main } = seededCommits();
    const authorization = basic(await tokenFor(server, "expert"));
    const lines = PREFIX_LINE.repeat(Math.ceil((4 * CAP) / PREFIX_LINE.length));
    const bomb = gzipSync(`${LS_REFS_START}${lines}0000`);
    expect(bomb.length).toBeLessThan(CAP);
    const refused = await server.app.inject({
      method: "POST",
      url: UPLOAD_PACK,
      headers: { authorization, ...UPLOAD_PACK_REQUEST, "content-encoding": "gzip" },
      payload: bomb,
    });
    expect(refused.statusCode).toBe(413);
    expect(refused.json()).toMatchObject({ code: "payload_too_large" });

    const served = await server.app.inject({
      method: "POST",
      url: UPLOAD_PACK,
      headers: { authorization, ...UPLOAD_PACK_REQUEST },
      payload: LS_REFS,
    });
    expect(served.statusCode).toBe(200);
    expect(served.body).toContain(`${main} refs/heads/main\n`);
  });

  test("a gzip body that does not inflate stops git", async () => {
    const server = await cappedServer();
    const authorization = basic(await tokenFor(server, "expert"));
    const started = watchGit();
    // The request goes with the broken body, so any answer (or none) is fine; it must not hang.
    await server.app
      .inject({
        method: "POST",
        url: UPLOAD_PACK,
        headers: { authorization, ...UPLOAD_PACK_REQUEST, "content-encoding": "gzip" },
        payload: LS_REFS,
      })
      .catch(() => undefined);
    expect(started).toHaveLength(1);
    // git does not wait for more input. The pipeline closes its stdin before the kill, so git may
    // end on that EOF by itself (seen on Linux) or by the kill (Windows).
    const exit = await started[0]?.exited;
    expect(exit).toBeDefined();
    expect(server.logs.join("\n")).toContain("git request body failed");
  });

  test("over a socket, a client still sending its body reads the 413", async () => {
    const server = await cappedServer();
    const authorization = basic(await tokenFor(server, "expert"));
    const url = new URL(UPLOAD_PACK, await server.app.listen({ host: "127.0.0.1", port: 0 }));
    const body = lsRefsWithoutEnd();
    const request = httpRequest(url, {
      method: "POST",
      headers: { authorization, ...UPLOAD_PACK_REQUEST },
    });
    try {
      const answer = await new Promise<{ status: number; text: string }>((resolve, reject) => {
        request.on("error", reject);
        request.on("response", (response) => {
          // What curl does on an early error answer: stop sending.
          body.unpipe(request);
          let text = "";
          response.setEncoding("utf8");
          response.on("data", (part: string) => {
            text += part;
          });
          response.on("end", () => resolve({ status: response.statusCode ?? 0, text }));
          response.on("error", reject);
        });
        body.pipe(request);
      });
      expect(answer.status).toBe(413);
      expect(JSON.parse(answer.text)).toMatchObject({ code: "payload_too_large" });
    } finally {
      body.destroy();
      request.destroy();
    }
  });

  test("over a socket, a client that keeps sending after the 413 loses the connection", async () => {
    // A short linger: with the default 2 s the test would wait out most of its timeout.
    const lingerMs = 50;
    expect(lingerMs).toBeLessThan(LINGER_MS);
    const server = await readOnlyServer({
      deps: { gitFetch: { maxRequestBytes: CAP, lingerMs } },
    });
    const authorization = basic(await tokenFor(server, "expert"));
    const url = new URL(UPLOAD_PACK, await server.app.listen({ host: "127.0.0.1", port: 0 }));
    const body = lsRefsWithoutEnd();
    // A kept-alive connection of its own: without keep-alive the 413 says `connection: close`
    // and the client ends the connection itself.
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    const request = httpRequest(url, {
      method: "POST",
      headers: { authorization, ...UPLOAD_PACK_REQUEST },
      agent,
    });
    // Writes into the socket the server destroyed fail; its close is what this test waits for.
    request.on("error", () => {});
    let status: number | undefined;
    // Unlike curl, this client never stops sending, so the reset can reach it before it read the
    // 413 (which the test above covers).
    request.on("response", (response) => {
      status = response.statusCode;
      response.resume();
    });
    try {
      const closedAt = await new Promise<number>((resolve) => {
        request.once("socket", (socket) => socket.once("close", () => resolve(Date.now())));
        body.pipe(request);
      });
      // The 413 went out (the linger starts once it did), and the linger ended the connection,
      // long before the default would have.
      const refused = server.logs
        .map((line) => JSON.parse(line) as { msg?: string; time: number })
        .find((line) => line.msg === "git request body too large");
      expect(refused).toBeDefined();
      expect(closedAt - (refused?.time ?? 0)).toBeLessThan(LINGER_MS);
      expect([undefined, 413]).toContain(status);
    } finally {
      body.destroy();
      request.destroy();
      agent.destroy();
    }
  });
});

describe("pushes and other paths", () => {
  test("receive-pack: a push needs propose; its advertisement shows every ref", async () => {
    const server = await readOnlyServer();
    const advertise = (authorization: string) =>
      server.app.inject({
        method: "GET",
        url: `${GIT_REPOSITORY_PATH}/info/refs?service=git-receive-pack`,
        headers: { authorization },
      });
    // A read token clones and fetches; git stops at the push's advertisement.
    const read = await advertise(basic(await tokenFor(server, "expert", ["read"])));
    expect(read.statusCode).toBe(403);
    expect(read.json()).toMatchObject({ code: "forbidden", details: { scope: "propose" } });
    const post = await server.app.inject({
      method: "POST",
      url: RECEIVE_PACK,
      headers: {
        authorization: basic(await tokenFor(server, "expert", ["read"])),
        "content-type": "application/x-git-receive-pack-request",
      },
      payload: "0000",
    });
    expect(post.statusCode).toBe(403);
    expect(post.json()).toMatchObject({ code: "forbidden", details: { scope: "propose" } });

    // Pushes see every ref, so the hook can name the rule a refused one breaks (git/push-policy).
    const response = await advertise(
      basic(await tokenFor(server, "admin", ["read", "propose", "commit"])),
    );
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("application/x-git-receive-pack-advertisement");
    expect(response.body.startsWith("001f# service=git-receive-pack\n0000")).toBe(true);
    expect(response.body).toContain("refs/heads/main");
    expect(response.body).toContain("refs/heads/intern");
  });

  test("everything else under /git is a JSON 404", async () => {
    const server = await startServer();
    const authorization = basic(await tokenFor(server, "expert"));
    for (const url of [
      `${GIT_REPOSITORY_PATH}/info/refs`,
      `${GIT_REPOSITORY_PATH}/info/refs?service=git-upload-archive`,
      `${GIT_REPOSITORY_PATH}/HEAD`,
      `${GIT_REPOSITORY_PATH}/objects/info/packs`,
      "/git/other.git/info/refs?service=git-upload-pack",
      "/git",
    ]) {
      const response = await server.app.inject({ method: "GET", url, headers: { authorization } });
      expect(response.statusCode, url).toBe(404);
      expect(response.headers["content-type"]).toMatch(/^application\/json/);
      expect(response.json()).toMatchObject({ code: "not_found" });
    }
  });

  test("C4V_GIT_HTTP=false turns the endpoint off", async () => {
    const server = await startServer({ config: { gitHttp: false } });
    const authorization = basic(await tokenFor(server, "expert"));
    for (const [method, url] of [
      ["GET", INFO_REFS],
      ["POST", UPLOAD_PACK],
    ] as const) {
      const response = await server.app.inject({ method, url, headers: { authorization } });
      expect(response.statusCode, url).toBe(404);
      expect(response.json()).toEqual({ code: "not_found", message: "Not found" });
    }
  });
});
