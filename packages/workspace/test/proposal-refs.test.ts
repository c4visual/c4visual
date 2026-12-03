import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type DeleteBranchResult,
  GitWorkspace,
  parseGitVersion,
  supportsMergeTree,
  WorkspaceError,
} from "@c4visual/workspace";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { files, importHistory, mustCommit, rawGit, tempDir } from "./helpers";

// Every test spawns several git processes; process start-up is slow on Windows.
vi.setConfig({ testTimeout: 30_000 });

async function errorOf(promise: Promise<unknown>): Promise<WorkspaceError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(WorkspaceError);
  return error as WorkspaceError;
}

/**
 * One repository for the whole file, built once: main is base → advanced; proposal/1 branches off
 * base with one commit; `orphan` has a root of its own. Tests that delete or archive refs work on
 * branches and archive refs of their own, so they don't depend on each other.
 */
let workspace: GitWorkspace;
let base: string;
let advanced: string;
let proposal: string;
let orphan: string;
let fixtureDir: string;

beforeAll(async () => {
  fixtureDir = await mkdtemp(join(tmpdir(), "c4v-workspace-"));
  workspace = await GitWorkspace.init(join(fixtureDir, "workspace.git"));
  // One `git fast-import` for the whole history.
  ({ base, advanced, proposal, orphan } = await importHistory(workspace, {
    base: {
      branch: "main",
      parent: null,
      upsert: { "c4visual.json": "{}\n", "catalog/systems.c4v": "system erp\n" },
    },
    advanced: {
      branch: "main",
      parent: "base",
      upsert: { "catalog/systems.c4v": "system erp\nsystem mes\n" },
    },
    proposal: {
      branch: "proposal/1",
      parent: "base",
      upsert: { "departments/einkauf/einkauf.c4v": "department einkauf\n" },
    },
    orphan: { branch: "orphan", parent: null, upsert: { "c4visual.json": "{}\n" } },
  }));
});

afterAll(async () => {
  // git writes read-only object files; `rm` with `force` handles them on Windows too.
  await rm(fixtureDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** A new branch at `target`, for a test that deletes it. */
async function branch(name: string, target: string): Promise<string> {
  const result = await workspace.createBranch(name, target);
  if (result.status !== "created") throw new Error(`branch ${name} exists`);
  return result.ref;
}

describe("ancestry", () => {
  test("mergeBase and isAncestor on related and unrelated histories", async () => {
    expect(await workspace.mergeBase("main", "proposal/1")).toBe(base);
    expect(await workspace.mergeBase("refs/heads/proposal/1", advanced)).toBe(base);
    expect(await workspace.mergeBase(base, "main")).toBe(base);
    expect(await workspace.mergeBase("main", "orphan")).toBeNull();

    expect(await workspace.isAncestor(base, "main")).toBe(true);
    expect(await workspace.isAncestor("main", "main")).toBe(true);
    expect(await workspace.isAncestor("main", base)).toBe(false);
    expect(await workspace.isAncestor("main", "proposal/1")).toBe(false);
    expect(await workspace.isAncestor(proposal, "main")).toBe(false);
    expect(await workspace.isAncestor(orphan, "main")).toBe(false);
    expect(await workspace.isAncestor("main", orphan)).toBe(false);

    expect((await errorOf(workspace.mergeBase("main", "missing"))).code).toBe("not-found");
    expect((await errorOf(workspace.isAncestor("missing", "main"))).code).toBe("not-found");
  });
});

describe("changedPaths", () => {
  test("lists added, modified and deleted files sorted by path; a rename is delete + add", async () => {
    const first = await mustCommit(workspace, "paths", null, {
      upsert: files({
        "c4visual.json": "{}\n",
        "catalog/systems.c4v": "system erp\n",
        "departments/einkauf/einkauf.c4v": "department einkauf\n",
        "departments/vertrieb/processes/o2c.bpmn": "<definitions/>\n",
      }),
    });
    const second = await mustCommit(workspace, "paths", first, {
      upsert: files({
        "catalog/systems.c4v": "system erp\nsystem mes\n",
        "departments/einkauf/beschaffung.c4v": "department einkauf\n",
        "catalog/interfaces.c4v": "interface erp_mes\n",
      }),
      delete: ["departments/einkauf/einkauf.c4v", "departments/vertrieb/processes/o2c.bpmn"],
    });

    expect(await workspace.changedPaths(first, "paths")).toEqual([
      { path: "catalog/interfaces.c4v", status: "A" },
      { path: "catalog/systems.c4v", status: "M" },
      { path: "departments/einkauf/beschaffung.c4v", status: "A" },
      { path: "departments/einkauf/einkauf.c4v", status: "D" },
      { path: "departments/vertrieb/processes/o2c.bpmn", status: "D" },
    ]);
    expect(await workspace.changedPaths("paths", first)).toEqual([
      { path: "catalog/interfaces.c4v", status: "D" },
      { path: "catalog/systems.c4v", status: "M" },
      { path: "departments/einkauf/beschaffung.c4v", status: "D" },
      { path: "departments/einkauf/einkauf.c4v", status: "A" },
      { path: "departments/vertrieb/processes/o2c.bpmn", status: "A" },
    ]);
    expect(await workspace.changedPaths(second, second)).toEqual([]);
    expect(await workspace.changedPaths(null, first)).toEqual([
      { path: "c4visual.json", status: "A" },
      { path: "catalog/systems.c4v", status: "A" },
      { path: "departments/einkauf/einkauf.c4v", status: "A" },
      { path: "departments/vertrieb/processes/o2c.bpmn", status: "A" },
    ]);
    // The scope check of a proposal: changes since the merge base, not since the target head.
    expect(
      await workspace.changedPaths(await workspace.mergeBase("main", "proposal/1"), "proposal/1"),
    ).toEqual([{ path: "departments/einkauf/einkauf.c4v", status: "A" }]);
    expect((await errorOf(workspace.changedPaths("missing", "main"))).code).toBe("not-found");
  });

  test("from null compares with the empty tree in a SHA-256 repository too", async () => {
    const dir = join(await tempDir(), "sha256.git");
    await rawGit(undefined, ["init", "--bare", "--quiet", "--object-format=sha256", dir]);
    const sha256 = await GitWorkspace.open(dir);
    const commit = await mustCommit(sha256, "main", null, {
      upsert: files({ "c4visual.json": "{}\n" }),
    });

    expect(commit).toHaveLength(64);
    expect(await sha256.changedPaths(null, "main")).toEqual([
      { path: "c4visual.json", status: "A" },
    ]);
  });
});

describe("deleteBranch", () => {
  test("deletes with the expected value and conflicts on a stale or missing branch", async () => {
    const ref = await branch("closed/1", proposal);

    expect(await workspace.deleteBranch("closed/1", base)).toEqual({
      status: "conflict",
      ref,
      expected: base,
      actual: proposal,
    });
    expect(await workspace.resolve("closed/1")).toBe(proposal);

    expect(await workspace.deleteBranch(ref, proposal)).toEqual({
      status: "deleted",
      ref,
      commit: proposal,
    });
    expect(await workspace.resolve("closed/1")).toBeNull();
    expect((await workspace.listBranches()).map((info) => info.ref)).not.toContain(ref);

    expect(await workspace.deleteBranch("closed/1", proposal)).toEqual({
      status: "conflict",
      ref,
      expected: proposal,
      actual: null,
    });
  });

  test("rejects names outside refs/heads/ and malformed expected ids", async () => {
    for (const name of ["refs/archive/proposal/1", "refs/tags/proposal/1", "proposal/../1", ""]) {
      expect((await errorOf(workspace.deleteBranch(name, proposal))).code).toBe("invalid-ref");
    }
    expect((await errorOf(workspace.deleteBranch("proposal/1", "abc123"))).code).toBe(
      "invalid-commit-id",
    );
    expect((await errorOf(workspace.deleteBranch("proposal/1", "0".repeat(40)))).code).toBe(
      "invalid-commit-id",
    );
    expect(await workspace.resolve("proposal/1")).toBe(proposal);
  });

  test("refuses the branch HEAD names (main) and deletes a proposal branch", async () => {
    // HEAD of the bare repository names main; neither its short nor its full name is deleted,
    // even with the right expected value.
    for (const name of ["main", "refs/heads/main"]) {
      const error = await errorOf(workspace.deleteBranch(name, advanced));
      expect(error.code).toBe("protected-branch");
      expect(error.details).toEqual({ ref: "refs/heads/main" });
    }
    expect(await workspace.resolve("main")).toBe(advanced);

    const ref = await branch("proposal/405", proposal);
    expect(await workspace.deleteBranch("proposal/405", proposal)).toEqual({
      status: "deleted",
      ref,
      commit: proposal,
    });
    expect(await workspace.resolve("proposal/405")).toBeNull();
  });

  test("two concurrent deletes of the same branch: exactly one conflict", async () => {
    await branch("closed/2", proposal);
    // Two independent handles, as two concurrent server requests would have.
    const [one, two] = await Promise.all([
      GitWorkspace.open(workspace.gitDir),
      GitWorkspace.open(workspace.gitDir),
    ]);

    const results: DeleteBranchResult[] = await Promise.all([
      one.deleteBranch("closed/2", proposal),
      two.deleteBranch("closed/2", proposal),
    ]);

    const deleted = results.filter((result) => result.status === "deleted");
    const conflicts = results.filter((result) => result.status === "conflict");
    expect(deleted).toHaveLength(1);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({ expected: proposal, actual: null });
    expect(await workspace.resolve("closed/2")).toBeNull();
  });
});

describe("archive refs", () => {
  test("createRef keeps a closed head under refs/archive/, create-only", async () => {
    await branch("closed/3", proposal);

    expect(await workspace.createRef("refs/archive/closed/3", "closed/3")).toEqual({
      status: "created",
      ref: "refs/archive/closed/3",
      commit: proposal,
    });
    // A doubled archive ref is a conflict and leaves the first one in place.
    expect(await workspace.createRef("refs/archive/closed/3", base)).toEqual({
      status: "conflict",
      ref: "refs/archive/closed/3",
      expected: null,
      actual: proposal,
    });
    expect((await workspace.deleteBranch("closed/3", proposal)).status).toBe("deleted");

    expect(await workspace.resolve("refs/archive/closed/3")).toBe(proposal);
    expect(await workspace.readCommit("refs/archive/closed/3")).toMatchObject({ id: proposal });
    expect(
      (await workspace.readFiles("refs/archive/closed/3")).has("departments/einkauf/einkauf.c4v"),
    ).toBe(true);
    // Short names only look up branches and tags.
    expect(await workspace.resolve("archive/closed/3")).toBeNull();
    expect(await workspace.resolve("closed/3")).toBeNull();
    // Archive refs are never listed.
    const listed = [...(await workspace.listBranches()), ...(await workspace.listTags())];
    expect(listed.filter((info) => !info.ref.startsWith("refs/heads/"))).toEqual([]);
    expect(listed.map((info) => info.name)).not.toContain("closed/3");
  });

  test("two concurrent creates of the same archive ref: exactly one conflict", async () => {
    const [one, two] = await Promise.all([
      GitWorkspace.open(workspace.gitDir),
      GitWorkspace.open(workspace.gitDir),
    ]);

    const results = await Promise.all([
      one.createRef("refs/archive/closed/4", proposal),
      two.createRef("refs/archive/closed/4", base),
    ]);

    const created = results.filter((result) => result.status === "created");
    const conflicts = results.filter((result) => result.status === "conflict");
    expect(created).toHaveLength(1);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({ expected: null, actual: created[0]?.commit });
    expect(await workspace.resolve("refs/archive/closed/4")).toBe(created[0]?.commit);
  });

  test("createRef only writes below refs/archive/ and needs a commit", async () => {
    for (const name of [
      "closed/5",
      "archive/closed/5",
      "refs/heads/closed/5",
      "refs/tags/closed/5",
      "refs/archive/",
      "refs/archive/closed/a..b",
      "refs/archive/closed/5.lock",
    ]) {
      expect((await errorOf(workspace.createRef(name, "main"))).code).toBe("invalid-ref");
    }
    expect((await errorOf(workspace.createRef("refs/archive/closed/5", "missing"))).code).toBe(
      "not-found",
    );
    expect(await workspace.resolve("refs/archive/closed/5")).toBeNull();
    expect(await workspace.resolve("refs/heads/closed/5")).toBeNull();
  });

  test("createRef takes a scenario's archive name, refs/archive/scenario/<slug>", async () => {
    expect(await workspace.createRef("refs/archive/scenario/created", proposal)).toEqual({
      status: "created",
      ref: "refs/archive/scenario/created",
      commit: proposal,
    });
    expect(await workspace.listArchiveRefs("refs/archive/scenario/")).toContainEqual({
      ref: "refs/archive/scenario/created",
      commit: proposal,
    });
  });

  test("archiveBranch moves the head under refs/archive/ and deletes the branch in one step", async () => {
    const ref = await branch("scenario/archived", proposal);
    const archive = "refs/archive/scenario/archived";

    expect(await workspace.archiveBranch("scenario/archived", archive, proposal)).toEqual({
      status: "archived",
      ref,
      archive,
      commit: proposal,
    });
    expect(await workspace.resolve("scenario/archived")).toBeNull();
    expect(await workspace.resolve(archive)).toBe(proposal);
    expect((await workspace.listBranches()).map((info) => info.ref)).not.toContain(ref);

    // Gone: a conflict on the branch, and the archive stays as it was.
    expect(await workspace.archiveBranch(ref, archive, proposal)).toEqual({
      status: "conflict",
      ref,
      expected: proposal,
      actual: null,
    });
    expect(await workspace.resolve(archive)).toBe(proposal);
  });

  test("archiveBranch is both or nothing: a moved branch or a taken archive name changes no ref", async () => {
    const ref = await branch("scenario/moved", advanced);
    // The branch moved from `base` to `advanced`: neither ref is written.
    expect(
      await workspace.archiveBranch("scenario/moved", "refs/archive/scenario/moved", base),
    ).toEqual({ status: "conflict", ref, expected: base, actual: advanced });
    expect(await workspace.resolve("refs/archive/scenario/moved")).toBeNull();
    expect(await workspace.resolve("scenario/moved")).toBe(advanced);

    // The archive name holds another commit: the branch stays.
    await workspace.createRef("refs/archive/scenario/taken", base);
    expect(
      await workspace.archiveBranch("scenario/moved", "refs/archive/scenario/taken", advanced),
    ).toEqual({
      status: "conflict",
      ref: "refs/archive/scenario/taken",
      expected: null,
      actual: base,
    });
    expect(await workspace.resolve("scenario/moved")).toBe(advanced);
    expect(await workspace.resolve("refs/archive/scenario/taken")).toBe(base);
  });

  test("archiveBranch refuses main, names outside refs/heads/ and refs/archive/, and bad ids", async () => {
    for (const name of ["main", "refs/heads/main"]) {
      const error = await errorOf(
        workspace.archiveBranch(name, "refs/archive/scenario/main", advanced),
      );
      expect(error.code).toBe("protected-branch");
    }
    expect(await workspace.resolve("main")).toBe(advanced);
    await branch("scenario/refused", base);
    for (const [name, archive] of [
      ["refs/tags/scenario/refused", "refs/archive/scenario/refused"],
      ["scenario/refused", "refs/heads/scenario/refused-archive"],
      ["scenario/refused", "refs/archive/"],
      ["scenario/refused", "archive/scenario/refused"],
    ] as const) {
      expect((await errorOf(workspace.archiveBranch(name, archive, base))).code, archive).toBe(
        "invalid-ref",
      );
    }
    for (const expected of ["abc123", "0".repeat(40)]) {
      const error = await errorOf(
        workspace.archiveBranch("scenario/refused", "refs/archive/scenario/refused", expected),
      );
      expect(error.code, expected).toBe("invalid-commit-id");
    }
    expect(await workspace.resolve("scenario/refused")).toBe(base);
    expect(await workspace.resolve("refs/archive/scenario/refused")).toBeNull();
  });

  test("two concurrent archives of the same branch: exactly one conflict", async () => {
    await branch("scenario/twice", proposal);
    // Two independent handles, as two concurrent server requests would have.
    const [one, two] = await Promise.all([
      GitWorkspace.open(workspace.gitDir),
      GitWorkspace.open(workspace.gitDir),
    ]);
    const archive = "refs/archive/scenario/twice";

    const results = await Promise.all([
      one.archiveBranch("scenario/twice", archive, proposal),
      two.archiveBranch("scenario/twice", archive, proposal),
    ]);

    expect(results.filter((result) => result.status === "archived")).toHaveLength(1);
    expect(results.filter((result) => result.status === "conflict")).toHaveLength(1);
    expect(await workspace.resolve("scenario/twice")).toBeNull();
    expect(await workspace.resolve(archive)).toBe(proposal);
  });

  test("listArchiveRefs lists the archive refs below a prefix with one call, sorted", async () => {
    expect(await workspace.listArchiveRefs("refs/archive/listed/")).toEqual([]);
    await workspace.createRef("refs/archive/listed/10", proposal);
    await workspace.createRef("refs/archive/listed/9", base);
    await workspace.createRef("refs/archive/listed-not/1", base);

    expect(await workspace.listArchiveRefs("refs/archive/listed/")).toEqual([
      { ref: "refs/archive/listed/10", commit: proposal },
      { ref: "refs/archive/listed/9", commit: base },
    ]);
    for (const prefix of [
      "refs/archive/",
      "refs/archive/listed",
      "refs/heads/",
      "refs/archive/*/",
      "refs/archive/a..b/",
    ]) {
      expect((await errorOf(workspace.listArchiveRefs(prefix))).code).toBe("invalid-ref");
    }
  });
});

describe("beforeRefUpdate", () => {
  const author = { name: "Vera", email: "vera@example.invalid" };

  test("commit: called with the new commit before the branch moves; a throw leaves the branch", async () => {
    await branch("proposal/hook-commit", proposal);
    const seen: Array<[string, string | null]> = [];
    const committed = await workspace.commit({
      ref: "proposal/hook-commit",
      expectedParent: proposal,
      changes: { upsert: files({ "departments/einkauf/hook.c4v": "// hook\n" }) },
      author,
      message: "Hook",
      beforeRefUpdate: async (commit) => {
        seen.push([commit, await workspace.resolve("refs/heads/proposal/hook-commit")]);
      },
    });
    if (committed.status !== "committed") throw new Error("not committed");
    const head = committed.commit;
    expect(seen).toEqual([[head, proposal]]);
    expect(await workspace.resolve("refs/heads/proposal/hook-commit")).toBe(head);

    await expect(
      workspace.commit({
        ref: "proposal/hook-commit",
        expectedParent: head,
        changes: { upsert: files({ "departments/einkauf/hook.c4v": "// again\n" }) },
        author,
        message: "Refused",
        beforeRefUpdate: async () => {
          throw new Error("intent refused");
        },
      }),
    ).rejects.toThrow("intent refused");
    expect(await workspace.resolve("refs/heads/proposal/hook-commit")).toBe(head);
  });

  test("commitMerge: called with the merge commit before the branch moves", async (context) => {
    if (!supportsMergeTree(await workspace.gitVersion())) context.skip();
    await branch("proposal/hook-merge", proposal);
    const merge = await workspace.mergeTree(proposal, advanced);
    const seen: Array<[string, string | null]> = [];
    const committed = await workspace.commitMerge({
      ref: "proposal/hook-merge",
      expectedParent: proposal,
      mergeParent: advanced,
      merge,
      author,
      message: "Merge",
      beforeRefUpdate: async (commit) => {
        seen.push([commit, await workspace.resolve("refs/heads/proposal/hook-merge")]);
      },
    });
    if (committed.status !== "committed") throw new Error("not committed");
    const head = committed.commit;
    expect(seen).toEqual([[head, proposal]]);
    expect(await workspace.resolve("refs/heads/proposal/hook-merge")).toBe(head);
  });
});

describe("git version", () => {
  test("gitVersion reads the installed git, which this package needs at ≥ 2.38", async () => {
    const version = await workspace.gitVersion();

    expect(version.text).toMatch(/^git version /);
    expect(version.major > 2 || (version.major === 2 && version.minor >= 38)).toBe(true);
    expect(supportsMergeTree(version)).toBe(true);
  });

  test("parseGitVersion and supportsMergeTree (true from 2.38)", () => {
    expect(parseGitVersion("git version 2.46.2.windows.1\n")).toEqual({
      major: 2,
      minor: 46,
      patch: 2,
      text: "git version 2.46.2.windows.1",
    });
    expect(parseGitVersion("git version 2.39.3 (Apple Git-146)")).toMatchObject({
      major: 2,
      minor: 39,
      patch: 3,
    });
    expect(parseGitVersion("git version 3.0")).toMatchObject({ major: 3, minor: 0, patch: 0 });

    const supports = (text: string) => supportsMergeTree(parseGitVersion(text));
    expect(supports("git version 2.32.0")).toBe(false);
    expect(supports("git version 2.37.9")).toBe(false);
    expect(supports("git version 2.38.0")).toBe(true);
    expect(supports("git version 2.46.2.windows.1")).toBe(true);
    expect(supports("git version 3.0.0")).toBe(true);
    expect(supports("git version 1.99.0")).toBe(false);

    expect(() => parseGitVersion("hub version 2.14")).toThrow(WorkspaceError);
  });
});
