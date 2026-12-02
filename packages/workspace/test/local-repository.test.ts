import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type GitRunner,
  GitWorkspace,
  processGitRunner,
  WorkspaceError,
} from "@c4visual/workspace";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { importHistory, joerg, rawGit } from "./helpers";

// Every test spawns git processes; process start-up is slow on Windows.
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
 * One fixture for the whole file: a bare repository with `main` (base → advanced), a
 * branch `scenario/erp-2027` and an annotated tag, and a clone of it (`git clone`), whose `main`
 * is checked out and whose `origin/main` is a remote-tracking ref.
 */
let fixtureDir: string;
let bare: GitWorkspace;
let cloneDir: string;
let base: string;
let advanced: string;
let scenario: string;

beforeAll(async () => {
  fixtureDir = await mkdtemp(join(tmpdir(), "c4v-workspace-"));
  bare = await GitWorkspace.init(join(fixtureDir, "workspace.git"));
  ({ base, advanced, scenario } = await importHistory(bare, {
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
    scenario: {
      branch: "scenario/erp-2027",
      parent: "base",
      upsert: { "catalog/systems.c4v": "system erp2\n" },
    },
  }));
  await bare.createTag({
    name: "snapshot/ist-2026",
    target: base,
    tagger: joerg,
    message: "Ist 2026",
  });
  cloneDir = join(fixtureDir, "clone");
  await rawGit(undefined, ["clone", "--quiet", "--", bare.gitDir, cloneDir]);
});

afterAll(async () => {
  // git writes read-only object files; `rm` with `force` handles them on Windows too.
  await rm(fixtureDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe("open with nonBare", () => {
  test("opens a bare repository, a clone's .git directory and a clone's top level", async () => {
    const cloneGitDir = await realpath(join(cloneDir, ".git"));

    const fromBare = await GitWorkspace.open(bare.gitDir, { nonBare: true });
    const fromGitDir = await GitWorkspace.open(join(cloneDir, ".git"), { nonBare: true });
    const fromTopLevel = await GitWorkspace.open(cloneDir, { nonBare: true });

    expect(await realpath(fromBare.gitDir)).toBe(await realpath(bare.gitDir));
    expect(await realpath(fromGitDir.gitDir)).toBe(cloneGitDir);
    expect(await realpath(fromTopLevel.gitDir)).toBe(cloneGitDir);
    // Reads go to the git directory: the clone has main, the bare repository main and the scenario.
    expect((await fromTopLevel.readFiles("main")).get("catalog/systems.c4v")).toBe(
      "system erp\nsystem mes\n",
    );
    expect((await fromBare.listBranches()).map((branch) => branch.name)).toEqual([
      "main",
      "scenario/erp-2027",
    ]);
  });

  test("never reads the working tree: an edited, uncommitted file stays out", async () => {
    // A file of the clone's own, outside its git directory; removed again afterwards.
    const extra = join(cloneDir, "catalog", "uncommitted.c4v");
    await writeFile(extra, "system crm\n", "utf8");
    try {
      const workspace = await GitWorkspace.open(cloneDir, { nonBare: true });
      expect([...(await workspace.readFiles("main")).keys()]).toEqual([
        "c4visual.json",
        "catalog/systems.c4v",
      ]);
    } finally {
      await rm(extra, { force: true });
    }
  });

  test("refuses a folder inside a working tree and names the top level and the folder", async () => {
    const error = await errorOf(GitWorkspace.open(join(cloneDir, "catalog"), { nonBare: true }));

    expect(error.code).toBe("not-a-repository");
    expect(await realpath(error.details.topLevel ?? "")).toBe(await realpath(cloneDir));
    expect(error.details.folder).toBe("catalog");
  });

  test("refuses a folder inside a git directory, a plain folder, a file and a missing path", async () => {
    const plain = join(fixtureDir, "plain");
    await mkdir(plain, { recursive: true });
    const file = join(fixtureDir, "file.txt");
    await writeFile(file, "x\n", "utf8");

    const inGitDir = await errorOf(GitWorkspace.open(join(bare.gitDir, "refs"), { nonBare: true }));
    const plainError = await errorOf(GitWorkspace.open(plain, { nonBare: true }));
    const fileError = await errorOf(GitWorkspace.open(file, { nonBare: true }));
    const missing = await errorOf(
      GitWorkspace.open(join(fixtureDir, "missing"), { nonBare: true }),
    );

    expect(inGitDir.code).toBe("not-a-repository");
    expect(plainError.code).toBe("not-a-repository");
    expect(plainError.details.topLevel).toBeUndefined();
    expect(fileError.code).toBe("not-a-repository");
    expect(missing.code).toBe("not-found");
  });

  test("finds the repository with an explicit --git-dir, not by discovery", async () => {
    // Discovery runs git's ownership check, which ignores `safe.directory` without a global
    // config: a CI user who does not own the checkout would be refused. Only the subfolder hint
    // may discover (gitDir undefined).
    const calls: { gitDir: string | undefined; args: readonly string[] }[] = [];
    const runner: GitRunner = {
      run: (binary, gitDir, args, options) => {
        calls.push({ gitDir, args });
        return processGitRunner.run(binary, gitDir, args, options);
      },
      start: (binary, gitDir, args, options) =>
        processGitRunner.start(binary, gitDir, args, options),
    };

    for (const dir of [bare.gitDir, join(cloneDir, ".git"), cloneDir]) {
      await GitWorkspace.open(dir, { nonBare: true, runner });
    }
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.every((call) => call.gitDir !== undefined)).toBe(true);

    // A folder inside the working tree too: its ancestors' `.git`, never discovery.
    calls.length = 0;
    await errorOf(GitWorkspace.open(join(cloneDir, "catalog"), { nonBare: true, runner }));
    await GitWorkspace.openFolder(join(cloneDir, "catalog"), { runner });
    expect(calls.length).toBe(6);
    expect(calls.every((call) => call.gitDir !== undefined)).toBe(true);
  });

  test("without nonBare a clone stays refused", async () => {
    expect((await errorOf(GitWorkspace.open(cloneDir))).code).toBe("not-a-repository");
    expect((await errorOf(GitWorkspace.open(join(cloneDir, ".git")))).code).toBe(
      "not-a-repository",
    );
  });
});

describe("openFolder and reading a folder", () => {
  test("opens the repository of a folder inside a working tree and names the folder", async () => {
    await mkdir(join(cloneDir, "catalog", "nested"), { recursive: true });
    try {
      const top = await GitWorkspace.openFolder(cloneDir);
      const bareFolder = await GitWorkspace.openFolder(bare.gitDir);
      const catalog = await GitWorkspace.openFolder(join(cloneDir, "catalog"));
      // A folder the commits do not have yet: still the clone's, read as `catalog/nested`.
      const nested = await GitWorkspace.openFolder(join(cloneDir, "catalog", "nested"));

      expect(top.folder).toBe("");
      expect(top.topLevel).toBeUndefined();
      expect(bareFolder.folder).toBe("");
      expect(catalog.folder).toBe("catalog");
      expect(await realpath(catalog.topLevel ?? "")).toBe(await realpath(cloneDir));
      expect(await realpath(catalog.workspace.gitDir)).toBe(await realpath(join(cloneDir, ".git")));
      expect(nested.folder).toBe("catalog/nested");
    } finally {
      await rm(join(cloneDir, "catalog", "nested"), { recursive: true, force: true });
    }
  });

  test("refuses a folder inside a git directory, a plain folder and a missing path", async () => {
    const plain = join(fixtureDir, "plain-folder");
    await mkdir(plain, { recursive: true });

    expect((await errorOf(GitWorkspace.openFolder(join(cloneDir, ".git", "refs")))).code).toBe(
      "not-a-repository",
    );
    expect((await errorOf(GitWorkspace.openFolder(join(bare.gitDir, "refs")))).code).toBe(
      "not-a-repository",
    );
    expect((await errorOf(GitWorkspace.openFolder(plain))).code).toBe("not-a-repository");
    expect((await errorOf(GitWorkspace.openFolder(join(fixtureDir, "missing")))).code).toBe(
      "not-found",
    );
  });

  test("readFiles and listFiles read a folder of the tree by the paths in it", async () => {
    expect([...(await bare.readFiles("main", { folder: "catalog" }))]).toEqual([
      ["systems.c4v", "system erp\nsystem mes\n"],
    ]);
    expect(await bare.listFiles("main", { folder: "catalog" })).toEqual([
      { path: "systems.c4v", size: 22 },
    ]);
    expect([...(await bare.readFiles("scenario/erp-2027", { folder: "catalog" })).keys()]).toEqual([
      "systems.c4v",
    ]);
    // No folder or `""` is the whole tree.
    expect([...(await bare.readFiles(base, { folder: "" })).keys()]).toEqual([
      "c4visual.json",
      "catalog/systems.c4v",
    ]);
  });

  test("a tree without the folder is not-found with the path; a folder off the rules is invalid-path", async () => {
    for (const folder of ["nowhere", "c4visual.json", "catalog/systems.c4v"]) {
      const read = await errorOf(bare.readFiles("main", { folder }));
      const listed = await errorOf(bare.listFiles("main", { folder }));
      expect(read.code, folder).toBe("not-found");
      expect(read.details).toEqual({ rev: "main", path: folder });
      expect(listed.code, folder).toBe("not-found");
    }
    // A missing commit stays not-found without a path.
    expect((await errorOf(bare.readFiles("nope", { folder: "catalog" }))).details).toEqual({
      rev: "nope",
    });
    for (const folder of ["../catalog", "catalog/", "./catalog", ".git", "/catalog"]) {
      expect((await errorOf(bare.readFiles("main", { folder }))).code, folder).toBe("invalid-path");
    }
  });
});

describe("listRemoteBranches", () => {
  test("lists a clone's remote-tracking branches by remote and name, without the remote's HEAD", async () => {
    const clone = await GitWorkspace.open(cloneDir, { nonBare: true });
    // A second remote's tracking ref, written directly; removed again afterwards.
    await rawGit(clone.gitDir, ["update-ref", "refs/remotes/backup/main", base]);
    try {
      expect(await clone.listRemoteBranches()).toEqual([
        { remote: "backup", name: "main", ref: "refs/remotes/backup/main", commit: base },
        { remote: "origin", name: "main", ref: "refs/remotes/origin/main", commit: advanced },
        {
          remote: "origin",
          name: "scenario/erp-2027",
          ref: "refs/remotes/origin/scenario/erp-2027",
          commit: scenario,
        },
      ]);
    } finally {
      await rawGit(clone.gitDir, ["update-ref", "-d", "refs/remotes/backup/main"]);
    }
    expect(await bare.listRemoteBranches()).toEqual([]);
  });
});

describe("resolveRevision", () => {
  test("resolves branches, tags, HEAD, ancestry syntax and abbreviated ids to commits", async () => {
    expect(await bare.resolveRevision("main")).toBe(advanced);
    expect(await bare.resolveRevision("HEAD")).toBe(advanced);
    expect(await bare.resolveRevision("refs/heads/main")).toBe(advanced);
    expect(await bare.resolveRevision("main~1")).toBe(base);
    expect(await bare.resolveRevision("scenario/erp-2027")).toBe(scenario);
    // The annotated tag is peeled to its commit.
    expect(await bare.resolveRevision("snapshot/ist-2026")).toBe(base);
    expect(await bare.resolveRevision(advanced.slice(0, 12))).toBe(advanced);
    expect(await bare.resolveRevision(advanced)).toBe(advanced);
  });

  test("resolves a clone's remote-tracking refs", async () => {
    const clone = await GitWorkspace.open(cloneDir, { nonBare: true });

    expect(await clone.resolveRevision("origin/main")).toBe(advanced);
    expect(await clone.resolveRevision("origin/scenario/erp-2027")).toBe(scenario);
  });

  test("is null for unknown revisions, non-commits, options and control characters", async () => {
    expect(await bare.resolveRevision("nope")).toBeNull();
    expect(await bare.resolveRevision("main~5")).toBeNull();
    expect(await bare.resolveRevision("")).toBeNull();
    // A tree is no commit.
    expect(await bare.resolveRevision("main^{tree}")).toBeNull();
    // Never read as an option of git rev-parse.
    expect(await bare.resolveRevision("--all")).toBeNull();
    expect(await bare.resolveRevision("--git-dir=/elsewhere")).toBeNull();
    expect(await bare.resolveRevision("main\nHEAD")).toBeNull();
  });
});
