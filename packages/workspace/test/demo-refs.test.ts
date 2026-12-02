import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEMO_REFS_PREFIX, GitWorkspace, WorkspaceError } from "@c4visual/workspace";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { files, joerg, mustCommit, rawGit } from "./helpers";

// The read-only demo beside real data (ADR-0035): commits written without moving a ref, then the
// refs below `refs/demo/` created all at once.

// Every test spawns several git processes; process start-up is slow on Windows.
vi.setConfig({ testTimeout: 30_000 });

let dir: string;
let workspace: GitWorkspace;
let main: string;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "c4v-workspace-"));
  workspace = await GitWorkspace.init(join(dir, "workspace.git"));
  main = await mustCommit(workspace, "main", null, { upsert: files({ "c4visual.json": "{}\n" }) });
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

async function errorOf(promise: Promise<unknown>): Promise<WorkspaceError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(WorkspaceError);
  return error as WorkspaceError;
}

describe("writeCommit", () => {
  test("writes a root commit and a child without moving any ref", async () => {
    const refsBefore = await rawGit(workspace.gitDir, ["for-each-ref"]);
    const root = await workspace.writeCommit({
      parent: null,
      changes: { upsert: files({ "c4visual.json": "{}\n", "catalog/a.c4v": "system a\n" }) },
      author: joerg,
      message: "Demo root",
    });
    const child = await workspace.writeCommit({
      parent: root.commit,
      changes: { upsert: files({ "catalog/b.c4v": "system b\n" }), delete: ["catalog/a.c4v"] },
      author: joerg,
      message: "Demo child",
    });
    expect(await rawGit(workspace.gitDir, ["for-each-ref"])).toBe(refsBefore);
    expect([...(await workspace.readFiles(child.commit)).keys()]).toEqual([
      "c4visual.json",
      "catalog/b.c4v",
    ]);
    expect((await workspace.readCommit(child.commit))?.parents).toEqual([root.commit]);
    expect(child.tree).toBe(
      (await rawGit(workspace.gitDir, ["rev-parse", `${child.commit}^{tree}`])).trim(),
    );
  });

  test("a parent that is not a commit is not-found", async () => {
    const tree = (await rawGit(workspace.gitDir, ["rev-parse", `${main}^{tree}`])).trim();
    const error = await errorOf(
      workspace.writeCommit({ parent: tree, changes: {}, author: joerg, message: "x" }),
    );
    expect(error.code).toBe("not-found");
  });
});

describe("createDemoRefs and listDemoRefs", () => {
  test("creates every ref in one transaction; listed apart from branches and tags", async () => {
    expect(DEMO_REFS_PREFIX).toBe("refs/demo/");
    const { commit } = await workspace.writeCommit({
      parent: main,
      changes: { upsert: files({ "catalog/demo.c4v": "system demo\n" }) },
      author: joerg,
      message: "Demo",
    });
    const result = await workspace.createDemoRefs(
      new Map([
        ["refs/demo/soll-2027", commit],
        ["refs/demo/main", commit],
        ["refs/demo/ist-2026-q3", main],
      ]),
    );
    expect(result).toEqual({
      status: "created",
      refs: new Map([
        ["refs/demo/ist-2026-q3", main],
        ["refs/demo/main", commit],
        ["refs/demo/soll-2027", commit],
      ]),
    });
    expect(await workspace.listDemoRefs()).toEqual([
      { name: "demo/ist-2026-q3", ref: "refs/demo/ist-2026-q3", commit: main },
      { name: "demo/main", ref: "refs/demo/main", commit },
      { name: "demo/soll-2027", ref: "refs/demo/soll-2027", commit },
    ]);
    expect((await workspace.listBranches()).map((branch) => branch.ref)).toEqual([
      "refs/heads/main",
    ]);
    expect(await workspace.listTags()).toEqual([]);
    expect(await workspace.resolve("refs/demo/main")).toBe(commit);
    expect((await workspace.readFiles("refs/demo/main")).get("catalog/demo.c4v")).toBe(
      "system demo\n",
    );

    // Create-only, all or nothing: one existing ref refuses the whole set.
    const again = await workspace.createDemoRefs(
      new Map([
        ["refs/demo/other", main],
        ["refs/demo/main", main],
      ]),
    );
    expect(again).toEqual({
      status: "conflict",
      ref: "refs/demo/main",
      expected: null,
      actual: commit,
    });
    expect(await workspace.resolve("refs/demo/other")).toBeNull();
    expect(await workspace.resolve("refs/demo/main")).toBe(commit);
  });

  test("writes below refs/demo/ only, one name each, onto commits only", async () => {
    for (const name of [
      "refs/heads/main",
      "refs/heads/demo/x",
      "refs/demo/",
      "refs/demo/a/b",
      "refs/archive/demo",
      "demo/x",
    ]) {
      const error = await errorOf(workspace.createDemoRefs(new Map([[name, main]])));
      expect(error.code, name).toBe("invalid-ref");
    }
    expect((await errorOf(workspace.createDemoRefs(new Map()))).code).toBe("invalid-ref");
    const tree = (await rawGit(workspace.gitDir, ["rev-parse", `${main}^{tree}`])).trim();
    const error = await errorOf(workspace.createDemoRefs(new Map([["refs/demo/tree", tree]])));
    expect(error.code).toBe("not-found");
    expect(await workspace.resolve("refs/demo/tree")).toBeNull();
  });

  test("a deeper ref below refs/demo/ (not written by the app) is not listed", async () => {
    await rawGit(workspace.gitDir, ["update-ref", "refs/demo/deep/er", main]);
    expect((await workspace.listDemoRefs()).map((ref) => ref.name)).not.toContain("demo/deep/er");
  });
});
