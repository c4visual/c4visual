// Validated pushes over smart HTTP (ADR-0024, routes/git.ts, git/): real `git push`es against a
// listening server, through receive-pack with C4visual's hooks and the per-push socket. What
// lands and is audited, who may push, git's own limits and a race with an upload. The refusals
// of each push rule: test/git-push-rules.test.ts.
import { randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { compile } from "@c4visual/engine";
import { GitWorkspace } from "@c4visual/workspace";
import { describe, expect, test, vi } from "vitest";
import { defaultGitHooks, HOOK_SCRIPT_FILE } from "../src/git/receive.ts";
import type { CompileFunction } from "../src/model/model-service.ts";
import { GIT_REPOSITORY_PATH } from "../src/routes/git.ts";
import type { AuditEvent } from "../src/write/audit.ts";
import { client, clientDir, repositoryUrl, runClient, tokenFor } from "./git-client.ts";
import {
  AUTHOR,
  BASE,
  CRM,
  ENGLISH,
  expectRefused,
  hashObject,
  PUSH_TIMEOUT,
  pushing,
  remoteLines,
  SYSTEMS,
  useSeededBase,
} from "./git-push-fixtures.ts";
import { unflushed, withoutFsync } from "./git-seed.ts";
import { type TestServer, useTestServer } from "./helpers.ts";

const startServer = useTestServer({ warm: true, compiles: true });
/** `main` with BASE, seeded once for the file; every push test runs on a copy. */
const seeded = useSeededBase();

describe("accepted pushes", () => {
  test(
    "an Expert's fast-forward to main lands: inherited errors pass, post-receive audits and caches",
    async () => {
      // The hook runs with git's minimal environment: none of the server's variables.
      vi.stubEnv("DATABASE_URL", "postgres://c4v:geheim@db/c4v");
      vi.stubEnv("C4V_SESSION_SECRET", "nie-im-hook-0123456789abcdef0123456789");
      const p = await pushing(startServer, {
        seeded,
        server: {
          deps: {
            gitPush: {
              hooks: {
                ...defaultGitHooks(new URL("../src/git/receive.ts", import.meta.url).href),
                script: fileURLToPath(new URL("./fixtures/env-hook.mjs", import.meta.url)),
              },
            },
          },
        },
      });
      try {
        const pushed = await p.commit({
          "catalog/systems.c4v": `${SYSTEMS}${CRM}`,
          "departments/vertrieb/vertrieb.c4v": 'department vertrieb "Vertrieb" {\n}\n',
        });
        const run = await p.push(["main"]);
        expect(run.code, run.stderr).toBe(0);
        expect(await p.repository.resolve("refs/heads/main")).toBe(pushed);
        // The commit keeps the author the client wrote.
        expect((await p.repository.readCommit(pushed))?.author.name).toBe("Jörg Müller");

        expect(p.events).toEqual([
          {
            type: "ref-update",
            actor: { userId: p.userId, tokenId: p.tokenId, transport: "git" },
            origin: "git",
            ref: "main",
            old: p.main,
            new: pushed,
            paths: ["catalog/systems.c4v", "departments/vertrieb/vertrieb.c4v"],
          },
        ]);
        // The gate's compile of the tip went into the cache: reading main is a cache hit.
        const { compiles, memoryHits } = p.server.app.models.cacheStats;
        expect((await p.server.app.models.getCompiled("main"))?.commit).toBe(pushed);
        expect(p.server.app.models.cacheStats.compiles).toBe(compiles);
        expect(p.server.app.models.cacheStats.memoryHits).toBe(memoryHits + 1);

        // post-receive prints one summary line and the link per moved ref.
        const lines = remoteLines(run.stderr).filter((line) => !line.startsWith("env: "));
        expect(lines).toEqual([
          "C4visual accepted the push.",
          expect.stringMatching(
            /^main: changed files: 2; elements added: 2, changed: 0, removed: 0; errors resolved: 0; new warnings: \d+$/,
          ),
          "  Open in C4visual: http://localhost:3000/r/main",
        ]);

        // One line per hook (pre- and post-receive), the same variables in both.
        const envLines = remoteLines(run.stderr).filter((line) => line.startsWith("env: "));
        expect(envLines).toHaveLength(2);
        const env = (envLines[0] ?? "").slice("env: ".length).split(",");
        expect(env).toContain("C4V_GIT_HOOK_SOCKET");
        expect(env).toContain("GIT_QUARANTINE_PATH");
        expect(env).not.toContain("DATABASE_URL");
        expect(env).not.toContain("C4V_SESSION_SECRET");
        expect(env.filter((name) => /^(C4V_|DATABASE)/.test(name)).sort()).toEqual([
          "C4V_GIT_HOOK_REFUSED",
          "C4V_GIT_HOOK_SCRIPT",
          "C4V_GIT_HOOK_SECRET",
          "C4V_GIT_HOOK_SOCKET",
          "C4V_GIT_HOOK_TIMEOUT_MS",
          "C4V_GIT_HOOK_UNCONFIRMED",
          "C4V_GIT_NODE",
        ]);
      } finally {
        vi.unstubAllEnvs();
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "a new scenario from main lands; one from an unrelated history is refused",
    async () => {
      const p = await pushing(startServer, { seeded });
      try {
        const scenario = await p.commit({ "catalog/systems.c4v": `${SYSTEMS}${CRM}` });
        // No LANGUAGE: git sends no Accept-Language, and the summary comes in German. The new
        // system brings one new warning.
        const run = await p.push(["HEAD:refs/heads/scenario/erp-2027"], {});
        expect(run.code, run.stderr).toBe(0);
        expect(remoteLines(run.stderr)).toEqual([
          "C4visual hat den Push angenommen.",
          "scenario/erp-2027: geänderte Dateien: 1; Elemente neu: 1, geändert: 0, entfernt: 0; behobene Fehler: 0; neue Warnungen: 1",
          "  In C4visual öffnen: http://localhost:3000/r/scenario%2Ferp-2027",
        ]);
        expect(await p.repository.resolve("refs/heads/scenario/erp-2027")).toBe(scenario);
        expect(await p.repository.resolve("refs/heads/main")).toBe(p.main);
        expect(p.events).toEqual([
          expect.objectContaining({
            ref: "scenario/erp-2027",
            old: null,
            new: scenario,
            paths: ["catalog/systems.c4v"],
            origin: "git",
          }),
        ]);

        await client(p.work, ["checkout", "--quiet", "--orphan", "fremd"]);
        const orphan = await p.commit({ "catalog/systems.c4v": SYSTEMS }, "Fremd");
        const refused = await p.push(["HEAD:refs/heads/scenario/fremd"]);
        expect(refused.code).not.toBe(0);
        expect(remoteLines(refused.stderr)).toContain(
          "refs/heads/scenario/fremd: A new scenario must descend from main. (rule scenario-not-from-main)",
        );
        expect(await p.repository.resolve("refs/heads/scenario/fremd")).toBeNull();
        expect(await p.repository.resolve(orphan)).toBeNull();
        expect(p.events).toHaveLength(1);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );
});

describe("the first push of a new install", () => {
  /** `material.dispo` with one leading system: BASE without its inherited error. */
  const VALID_MASTERDATA =
    'masterData material "Material" {\n  group dispo "Dispo" {\n    leading erp\n  }\n}\n';

  /**
   * A listening server on an empty repository (no `main`), an Expert's commit token, and a new
   * local repository with `files` committed on `main`, its `origin` the server's git URL.
   */
  async function emptyInstall(files: Readonly<Record<string, string>>) {
    const events: AuditEvent[] = [];
    const server = await startServer({
      deps: { recordAudit: async (event) => void events.push(event) },
    });
    // No flushes to disk for the pushes into it.
    const repository = await GitWorkspace.init(server.repoPath, { runner: unflushed() });
    await withoutFsync(server.repoPath);
    const { token, tokenId, userId } = await tokenFor(server, "expert", [
      "read",
      "propose",
      "commit",
    ]);
    const base = await server.app.listen({ host: "127.0.0.1", port: 0 });
    const { dir, cleanup } = await clientDir();
    const work = join(dir, "work");
    await client(dir, ["init", "--quiet", "--initial-branch=main", "work"]);
    await client(work, [
      "remote",
      "add",
      "origin",
      repositoryUrl(base, GIT_REPOSITORY_PATH, token),
    ]);
    for (const [path, content] of Object.entries(files)) {
      await mkdir(join(work, path, ".."), { recursive: true });
      await writeFile(join(work, path), content);
    }
    await client(work, ["add", "--all"]);
    await client(work, ["commit", "--quiet", "-m", "Erster Stand"]);
    const pushed = await client(work, ["rev-parse", "HEAD"]);
    return { repository, events, tokenId, userId, work, pushed, cleanup };
  }

  test(
    "lands when the tip has no errors: gated against the empty tree, audited with old = null",
    async () => {
      const install = await emptyInstall({ ...BASE, "catalog/masterdata.c4v": VALID_MASTERDATA });
      try {
        expect(await install.repository.resolve("refs/heads/main")).toBeNull();
        const run = await runClient(
          install.work,
          ["push", "origin", "HEAD:refs/heads/main"],
          ENGLISH,
        );
        expect(run.code, run.stderr).toBe(0);
        expect(await install.repository.resolve("refs/heads/main")).toBe(install.pushed);
        expect(install.events).toEqual([
          {
            type: "ref-update",
            actor: { userId: install.userId, tokenId: install.tokenId, transport: "git" },
            origin: "git",
            ref: "main",
            old: null,
            new: install.pushed,
            paths: Object.keys(BASE).sort(),
          },
        ]);
      } finally {
        await install.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "is refused when the tip has an error: against the empty tree, every error is new",
    async () => {
      // BASE's C4V-MD-002 is inherited by every later push, but new to the empty tree.
      const install = await emptyInstall(BASE);
      try {
        const run = await runClient(
          install.work,
          ["push", "origin", "HEAD:refs/heads/main"],
          ENGLISH,
        );
        expect(run.code, run.stderr).not.toBe(0);
        const lines = remoteLines(run.stderr);
        expect(lines[0]).toBe("C4visual refused the push. Nothing was written.");
        expect(lines[1]).toBe(
          "refs/heads/main: The push introduces 1 new error: (rule compile-errors)",
        );
        expect(lines[2]).toMatch(/^ {2}catalog\/masterdata\.c4v:\d+:\d+ C4V-MD-002: /);
        expect(await install.repository.resolve("refs/heads/main")).toBeNull();
        expect(await install.repository.resolve(install.pushed)).toBeNull();
        expect(install.events).toEqual([]);
      } finally {
        await install.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );
});

describe("who may push, and git's own limits", () => {
  test(
    "an Expert's token without the commit scope",
    async () => {
      const p = await pushing(startServer, { seeded, scopes: ["read", "propose"] });
      try {
        await p.commit({ "catalog/systems.c4v": `${SYSTEMS}${CRM}` });
        const lines = await expectRefused(p, ["main"], "token-scope", "refs/heads/main");
        expect(lines[1]).toBe(
          "refs/heads/main: Your API token lacks the permission “Commit”. (rule token-scope)",
        );
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test.each([
    ["a keyuser's token", "keyuser", ["read", "propose"]],
    ["a read-only token", "expert", ["read"]],
  ] as const)(
    "%s never reaches receive-pack (403)",
    async (_name, role, scopes) => {
      const p = await pushing(startServer, { seeded, role, scopes });
      try {
        await p.commit({ "catalog/systems.c4v": `${SYSTEMS}${CRM}` });
        const run = await p.push(["main"]);
        expect(run.code).not.toBe(0);
        expect(run.stderr).toContain("403");
        expect(await p.repository.resolve("refs/heads/main")).toBe(p.main);
        expect(p.events).toEqual([]);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "a pack over C4V_GIT_MAX_PUSH_MB and an object fsck refuses: git stops before the hooks",
    async () => {
      const p = await pushing(startServer, {
        seeded,
        server: { config: { gitMaxPushBytes: 16 * 1024 } },
      });
      try {
        // Random data does not compress: the pack is larger than the limit.
        await p.commit({
          "departments/vertrieb/gross.c4v": `// ${randomBytes(48 * 1024).toString("base64")}\n`,
        });
        const large = await p.push(["main"]);
        expect(large.code).not.toBe(0);
        expect(large.stderr).toContain("pack exceeds maximum allowed size");
        expect(large.stderr).not.toContain("pre-receive");
        expect(await p.repository.resolve("refs/heads/main")).toBe(p.main);

        await client(p.work, ["reset", "--quiet", "--hard", p.main]);
        // A commit without an author email: fsck refuses it (receive.fsckObjects).
        const tree = await client(p.work, ["rev-parse", "HEAD^{tree}"]);
        const id = await hashObject(
          p.work,
          `tree ${tree}
parent ${p.main}
author Ohne Mail 1700000000 +0000
committer Ohne Mail 1700000000 +0000

Kaputt
`,
        );
        const bad = await runClient(p.work, ["push", "origin", `${id}:refs/heads/main`], ENGLISH);
        expect(bad.code).not.toBe(0);
        expect(bad.stderr).toContain("missingEmail");
        expect(bad.stderr).toContain("fsck error in packed object");
        expect(await p.repository.resolve("refs/heads/main")).toBe(p.main);
        expect(p.events).toEqual([]);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );
});

describe("races and failures", () => {
  test(
    "an upload that lands while the push is checked wins; the push fails, exactly one write",
    async () => {
      let server: TestServer | undefined;
      // The pushing Expert uploads too: a real user id, as the audit log records it.
      let uploader: string | undefined;
      let raced = false;
      // The gate compiles the pushed tip; just then an upload commits onto main.
      const racingCompile: CompileFunction = async (files) => {
        if (!raced && files.has("departments/vertrieb/race.c4v") && server && uploader) {
          raced = true;
          const upload = await server.app.models.commitFiles(
            {
              ref: "main",
              expectedParent: (await server.app.models.resolve("main")) ?? null,
              changes: {
                upsert: [{ path: "catalog/upload.c4v", content: CRM }],
                delete: [],
              },
              author: AUTHOR,
              message: "Upload",
            },
            { origin: "upload", actor: { userId: uploader, tokenId: null, transport: "rest" } },
          );
          if (upload.status !== "committed") throw new Error(upload.status);
        }
        return compile(files);
      };
      const p = await pushing(startServer, {
        seeded,
        server: { deps: { compile: racingCompile } },
      });
      server = p.server;
      uploader = p.userId;
      try {
        const pushed = await p.commit({
          "departments/vertrieb/race.c4v": 'department vertrieb "Vertrieb" {\n}\n',
        });
        const run = await p.push(["main"]);
        expect(raced).toBe(true);
        expect(run.code).not.toBe(0);
        expect(run.stderr).toMatch(/\[remote rejected\] main -> main/);
        const main = await p.repository.resolve("refs/heads/main");
        expect(main).not.toBe(pushed);
        expect(await p.repository.readCommit(main ?? "")).toMatchObject({ parents: [p.main] });
        // Only the upload's update is recorded; git never moved main for the push.
        expect(p.events).toEqual([
          expect.objectContaining({
            origin: "upload",
            actor: { userId: p.userId, tokenId: null, transport: "rest" },
            ref: "main",
            old: p.main,
            new: main,
          }),
        ]);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test(
    "a check that fails refuses the push; a failed audit record does not undo one",
    async () => {
      // The gate's compile of the pushed tip throws: the push cannot be checked.
      const failingCompile: CompileFunction = async (files) => {
        if (files.has("departments/vertrieb/kaputt.c4v")) throw new Error("compiler crashed");
        return compile(files);
      };
      const p = await pushing(startServer, {
        seeded,
        server: {
          deps: {
            compile: failingCompile,
            recordAudit: async () => {
              throw new Error("audit store down");
            },
          },
        },
      });
      try {
        const refused = await p.commit({
          "departments/vertrieb/kaputt.c4v": 'department vertrieb "Vertrieb" {\n}\n',
        });
        const run = await p.push(["main"]);
        expect(run.code).not.toBe(0);
        expect(remoteLines(run.stderr)).toEqual([
          "C4visual could not check the push. Nothing was written; try again later.",
        ]);
        expect(await p.repository.resolve(refused)).toBeNull();
        expect(p.server.logs.some((line) => line.includes("git push check failed"))).toBe(true);

        await client(p.work, ["reset", "--quiet", "--hard", p.main]);
        const pushed = await p.commit({ "catalog/systems.c4v": `${SYSTEMS}${CRM}` });
        const landed = await p.push(["main"]);
        expect(landed.code, landed.stderr).toBe(0);
        expect(await p.repository.resolve("refs/heads/main")).toBe(pushed);
        expect(p.server.logs.some((line) => line.includes("audit record failed"))).toBe(true);
      } finally {
        await p.cleanup();
      }
    },
    PUSH_TIMEOUT,
  );

  test("without C4visual's hooks, receive-pack is never started (503)", async () => {
    const hooks = defaultGitHooks(new URL("../src/git/receive.ts", import.meta.url).href);
    const server = await startServer({
      deps: {
        gitPush: {
          hooks: { ...hooks, script: join(hooks.hooksPath, `missing-${HOOK_SCRIPT_FILE}`) },
        },
      },
    });
    const { token } = await tokenFor(server, "expert", ["read", "propose", "commit"]);
    const authorization = `Basic ${Buffer.from(`git:${token}`).toString("base64")}`;
    for (const [method, url] of [
      ["GET", `${GIT_REPOSITORY_PATH}/info/refs?service=git-receive-pack`],
      ["POST", `${GIT_REPOSITORY_PATH}/git-receive-pack`],
    ] as const) {
      const response = await server.app.inject({
        method,
        url,
        headers: { authorization, "content-type": "application/x-git-receive-pack-request" },
        payload: method === "POST" ? "0000" : undefined,
      });
      expect(response.statusCode, url).toBe(503);
      expect(response.json()).toMatchObject({ code: "service_unavailable" });
    }
    expect(server.logs.some((line) => line.includes("git push: hooks missing"))).toBe(true);
  });
});
