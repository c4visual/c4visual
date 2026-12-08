// A ref whose tree holds a workspace file the server cannot read (a control character in its
// name, a name that is not valid UTF-8): a read still answers 500 `internal_error`, and its
// `details` name the file (#354). Such a file gets in past the server only: a restore, an adopted
// repository, git on the volume.

import { execFile } from "node:child_process";
import { WorkspaceError } from "@c4visual/workspace";
import { describe, expect, test } from "vitest";
import { unreadableFileDetails } from "../src/errors.ts";
import { addRoute } from "../src/routes/descriptors.ts";
import { useSeededRepository } from "./git-seed.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

const startServer = useTestServer({ warm: true, compiles: true, compileInProcess: true });

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
};
const seeded = useSeededRepository([{ ref: "main", parent: null, files: BASE }]);

const GIT_ENV = {
  ...process.env,
  GIT_TEST_FSYNC: "false",
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
};

/** One git process in the bare repository `gitDir`, `input` as its stdin; its trimmed stdout. */
function git(gitDir: string, args: readonly string[], input?: Buffer): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const child = execFile(
      "git",
      ["--git-dir", gitDir, ...args],
      { env: GIT_ENV },
      (error, stdout) => (error ? reject(error) : resolve(stdout.trim())),
    );
    // A git that reads no stdin may have exited before the write (`EPIPE`): its exit code tells.
    child.stdin?.on("error", () => {});
    if (input === undefined) child.stdin?.end();
    else child.stdin?.end(input);
  });
}

/**
 * Sets the branch `branch` of `gitDir` to a commit on `main` whose `catalog/` also holds a file
 * named `name` (bytes: no argument and no Windows file name holds a control character or a byte
 * that is no UTF-8), with the content `content`: `mktree -z` takes any name.
 */
async function branchWithFile(
  gitDir: string,
  branch: string,
  name: Buffer,
  content: Buffer,
): Promise<void> {
  const config = await git(gitDir, ["rev-parse", "main:c4visual.json"]);
  const organization = await git(gitDir, ["rev-parse", "main:catalog/organization.c4v"]);
  const blob = await git(gitDir, ["hash-object", "-w", "--stdin"], content);
  const catalog = await git(
    gitDir,
    ["mktree", "-z"],
    Buffer.concat([
      Buffer.from(`100644 blob ${organization}\torganization.c4v\x00100644 blob ${blob}\t`),
      name,
      Buffer.from("\0"),
    ]),
  );
  const root = await git(
    gitDir,
    ["mktree", "-z"],
    Buffer.from(`100644 blob ${config}\tc4visual.json\x00040000 tree ${catalog}\tcatalog\0`),
  );
  const commit = await git(gitDir, ["commit-tree", root, "-p", "main", "-m", "Altbestand"]);
  await git(gitDir, ["update-ref", `refs/heads/${branch}`, commit]);
}

const SYSTEMS = Buffer.from('system erp "ERP" {\n}\n');

describe("a ref with a workspace file the server cannot read", () => {
  test(
    "model and diagnostics answer 500 internal_error with the file's reason and path; a ref without one is unchanged",
    async () => {
      const { repoPath, workspace } = await seeded().copy();
      await branchWithFile(repoPath, "scenario/control", Buffer.from("b\x01ad.c4v"), SYSTEMS);
      await branchWithFile(
        repoPath,
        "scenario/latin1",
        Buffer.concat([Buffer.from("sch"), Buffer.from([0xfc]), Buffer.from("ler.c4v")]),
        SYSTEMS,
      );
      await branchWithFile(
        repoPath,
        "scenario/content",
        Buffer.from("systems.c4v"),
        Buffer.from([0x73, 0xfc, 0x0a]),
      );
      const server = await startServer({ config: { repoPath }, deps: { workspace } });
      const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
      const read = (ref: string, view: string) =>
        server.app.inject({
          method: "GET",
          url: `/api/v1/refs/${encodeURIComponent(ref)}/${view}`,
          headers: { cookie },
        });

      for (const view of ["model", "diagnostics"]) {
        const control = await read("scenario/control", view);
        expect(control.statusCode).toBe(500);
        expect(control.json()).toEqual({
          code: "internal_error",
          message: "Internal server error",
          details: { reason: "unsupported-name", path: "catalog/b\u0001ad.c4v" },
        });
        // The control character never reaches the answer as it is: JSON escapes it.
        expect(control.body).toContain("catalog/b\\u0001ad.c4v");
        expect(control.body).not.toContain("\u0001");

        // The name as its lossy text, U+FFFD for the byte that is no UTF-8: never bytes.
        const latin1 = await read("scenario/latin1", view);
        expect(latin1.statusCode).toBe(500);
        expect(latin1.json()).toEqual({
          code: "internal_error",
          message: "Internal server error",
          details: { reason: "unsupported-name", path: "catalog/sch�ler.c4v" },
        });

        const content = await read("scenario/content", view);
        expect(content.statusCode).toBe(500);
        expect(content.json()).toEqual({
          code: "internal_error",
          message: "Internal server error",
          details: { reason: "invalid-encoding", path: "catalog/systems.c4v" },
        });

        expect((await read("main", view)).statusCode).toBe(200);
      }

      // The log is as before: one `request failed` per read, with the workspace error.
      const failures = server.logs
        .map((line) => JSON.parse(line) as { level: number; msg: string; err?: { code?: string } })
        .filter((entry) => entry.msg === "request failed");
      expect(failures).toHaveLength(6);
      expect(failures.every((entry) => entry.level === 50)).toBe(true);
      expect(failures.map((entry) => entry.err?.code)).toContain("invalid-path");
    },
    UPLOAD_TIMEOUT,
  );
});

describe("other 500s", () => {
  const unsupported = () =>
    new WorkspaceError("invalid-path", "Unsupported file name: catalog/b\u0001ad.c4v", {
      path: "catalog/b\u0001ad.c4v",
      reason: "unsupported-name",
    });

  test("carry no details: another error, another invalid path, and a route without a role check", async () => {
    const server = await startServer({
      routes: (app) => {
        const route = { method: "GET", tokenScope: "none" } as const;
        addRoute(app, { ...route, url: "/test/plain", role: "viewer" }, async () => {
          throw new Error("catalog/secret.c4v");
        });
        addRoute(app, { ...route, url: "/test/outside", role: "viewer" }, async () => {
          throw new WorkspaceError("invalid-path", "Not inside the object directory", {
            path: "/srv/c4visual/elsewhere",
            reason: "outside-objects",
          });
        });
        addRoute(app, { ...route, url: "/test/named", role: "viewer" }, async () => {
          throw unsupported();
        });
        addRoute(app, { ...route, url: "/test/public", role: "public" }, async () => {
          throw unsupported();
        });
      },
    });
    const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
    const plain = { code: "internal_error", message: "Internal server error" };
    for (const url of ["/test/plain", "/test/outside"]) {
      const answer = await server.app.inject({ method: "GET", url, headers: { cookie } });
      expect(answer.statusCode).toBe(500);
      expect(answer.json()).toEqual(plain);
    }
    const named = await server.app.inject({
      method: "GET",
      url: "/test/named",
      headers: { cookie },
    });
    expect(named.json()).toEqual({
      ...plain,
      details: { reason: "unsupported-name", path: "catalog/b\u0001ad.c4v" },
    });
    // A public route passes no role check: its answer names no file, with a session or without.
    for (const headers of [{ cookie }, {}]) {
      const open = await server.app.inject({ method: "GET", url: "/test/public", headers });
      expect(open.statusCode).toBe(500);
      expect(open.json()).toEqual(plain);
    }
  });

  test("unreadableFileDetails names a file only for an unsupported name or content that is not UTF-8", () => {
    expect(unreadableFileDetails(unsupported())).toEqual({
      reason: "unsupported-name",
      path: "catalog/b\u0001ad.c4v",
    });
    expect(
      unreadableFileDetails(
        new WorkspaceError("invalid-encoding", "catalog/a.c4v is not valid UTF-8", {
          path: "catalog/a.c4v",
        }),
      ),
    ).toEqual({ reason: "invalid-encoding", path: "catalog/a.c4v" });
    expect(
      unreadableFileDetails(
        new WorkspaceError("invalid-path", "Folder not normalized: a//b", {
          path: "a//b",
          reason: "not-normalized",
        }),
      ),
    ).toBeNull();
    expect(unreadableFileDetails(new WorkspaceError("git-failed", "git failed"))).toBeNull();
    expect(unreadableFileDetails(new Error("catalog/a.c4v"))).toBeNull();
  });
});
