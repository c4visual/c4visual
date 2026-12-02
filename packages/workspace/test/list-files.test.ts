// `listFiles` lists a commit's workspace files with their blob sizes without reading a
// blob, and `readFile` reads one blob; both against real temporary repositories.

import {
  type GitRunner,
  type GitRunOptions,
  GitWorkspace,
  processGitRunner,
  WorkspaceError,
} from "@c4visual/workspace";
import { describe, expect, test, vi } from "vitest";
import { runGit } from "../src/git/run-git";
import { emptyRepo, files, mustCommit, rawGit } from "./helpers";

// Every test spawns several git processes; process start-up is slow on Windows.
vi.setConfig({ testTimeout: 30_000 });

const CONFIG = '{ "dslVersion": "0", "defaultLocale": "de" }\n';
const SYSTEMS = 'system erp "ERP" {\n  description "Größe, Maße"\n}\n';
const EINKAUF = 'department einkauf "Einkauf" {}\n';

const IDENTITY = {
  GIT_AUTHOR_NAME: "Anna Weiß",
  GIT_AUTHOR_EMAIL: "anna.weiss@example.com",
  GIT_COMMITTER_NAME: "Anna Weiß",
  GIT_COMMITTER_EMAIL: "anna.weiss@example.com",
};

/** A repository opened through a runner that records each git command's arguments. */
async function recordedRepo(): Promise<{ workspace: GitWorkspace; commands: () => string[][] }> {
  const { gitDir } = await emptyRepo();
  const spawned: string[][] = [];
  const record = (args: readonly string[], _options?: GitRunOptions) => {
    spawned.push([...args]);
    return args;
  };
  const runner: GitRunner = {
    run: (binary, dir, args, options) =>
      processGitRunner.run(binary, dir, record(args, options), options),
    start: (binary, dir, args, options) =>
      processGitRunner.start(binary, dir, record(args, options), options),
  };
  const workspace = await GitWorkspace.open(gitDir, { runner });
  spawned.length = 0;
  return { workspace, commands: () => spawned.splice(0) };
}

/**
 * A commit on `main` built with raw git, as a push could bring it: a CRLF file, a file with a BOM,
 * a symlink and a submodule named like workspace files, a README and a nested file.
 */
async function pushedCommit(workspace: GitWorkspace): Promise<string> {
  const git = async (args: string[], input: string) =>
    (await runGit("git", workspace.gitDir, args, { input, env: IDENTITY })).stdout
      .toString("utf8")
      .trim();
  const blob = (content: string) => git(["hash-object", "-w", "--stdin"], content);
  const crlf = await blob("system erp {\r\n}\r\n");
  const bom = await blob(`﻿${CONFIG}`);
  const readme = await blob("# Muster\n");
  const einkauf = await blob(EINKAUF);
  const base = await mustCommit(workspace, "main", null, {
    upsert: files({ "catalog/old.c4v": SYSTEMS }),
  });
  const departments = await git(["mktree"], `100644 blob ${einkauf}\teinkauf.c4v\n`);
  const nested = await git(["mktree"], `040000 tree ${departments}\teinkauf\n`);
  const tree = await git(
    ["mktree"],
    [
      `100644 blob ${readme}\tREADME.md\n`,
      `100644 blob ${bom}\tc4visual.json\n`,
      `040000 tree ${nested}\tdepartments\n`,
      `120000 blob ${einkauf}\tlink.c4v\n`,
      `160000 commit ${base}\tmodul.c4v\n`,
      `100644 blob ${crlf}\tsystems.c4v\n`,
    ].join(""),
  );
  const commit = await git(["commit-tree", tree, "-p", base], "Push\n");
  await rawGit(workspace.gitDir, ["update-ref", "refs/heads/main", commit, base]);
  return commit;
}

async function errorOf(promise: Promise<unknown>): Promise<WorkspaceError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(WorkspaceError);
  return error as WorkspaceError;
}

describe("listFiles and readFile", () => {
  test("list the files readFiles returns with their sizes from one ls-tree, reading no blob", async () => {
    const { workspace, commands } = await recordedRepo();
    const commit = await mustCommit(workspace, "main", null, {
      upsert: files({
        "catalog/systems.c4v": SYSTEMS,
        "c4visual.json": CONFIG,
        "departments/einkauf/einkauf.c4v": EINKAUF,
        "README.md": "# Muster\n",
      }),
    });
    commands();

    const listed = await workspace.listFiles(commit);

    expect(listed).toEqual([
      { path: "c4visual.json", size: Buffer.byteLength(CONFIG) },
      { path: "catalog/systems.c4v", size: Buffer.byteLength(SYSTEMS) },
      { path: "departments/einkauf/einkauf.c4v", size: Buffer.byteLength(EINKAUF) },
    ]);
    // A commit the workspace wrote is known as one: one ls-tree, no `cat-file --batch` of
    // blobs.
    expect(commands().map((args) => args.slice(0, 2))).toEqual([["ls-tree", "-r"]]);
    // Same paths as readFiles, and for the app's LF text the size is its UTF-8 bytes.
    const read = await workspace.readFiles("main");
    expect(listed.map(({ path }) => path)).toEqual([...read.keys()]);
    for (const { path, size } of listed) expect(size).toBe(Buffer.byteLength(read.get(path) ?? ""));
  });

  test("readFile reads one blob with a literal pathspec", async () => {
    const { workspace, commands } = await recordedRepo();
    const commit = await mustCommit(workspace, "main", null, {
      upsert: files({
        "catalog/systems.c4v": SYSTEMS,
        "departments/einkauf/einkauf.c4v": EINKAUF,
        "departments/einkauf/*.c4v": "department stern {}\n",
      }),
    });
    commands();

    expect(await workspace.readFile(commit, "departments/einkauf/einkauf.c4v")).toBe(EINKAUF);
    // A commit the workspace wrote is known as one: no type check of its own.
    const [listing, read, ...rest] = commands();
    expect(listing?.slice(0, 2)).toEqual(["--literal-pathspecs", "ls-tree"]);
    expect(read).toEqual(["cat-file", "--batch"]);
    expect(rest).toEqual([]);
    // `*` is no glob: the literal pathspec names that one file.
    expect(await workspace.readFile("main", "departments/einkauf/*.c4v")).toBe(
      "department stern {}\n",
    );
    expect(await workspace.readFile("main", "catalog/*.c4v")).toBeNull();
  });

  test("a pushed commit: blob sizes count CRLF and a BOM, readFile returns the LF text", async () => {
    const workspace = await emptyRepo();
    const commit = await pushedCommit(workspace);

    expect(await workspace.listFiles("main")).toEqual([
      { path: "c4visual.json", size: Buffer.byteLength(CONFIG) + 3 },
      { path: "departments/einkauf/einkauf.c4v", size: Buffer.byteLength(EINKAUF) },
      { path: "systems.c4v", size: 17 },
    ]);
    expect([...(await workspace.readFiles(commit)).keys()]).toEqual([
      "c4visual.json",
      "departments/einkauf/einkauf.c4v",
      "systems.c4v",
    ]);
    expect(await workspace.readFile(commit, "systems.c4v")).toBe("system erp {\n}\n");
    expect(await workspace.readFile(commit, "c4visual.json")).toBe(CONFIG);
    expect(await workspace.readFile(commit, "departments/einkauf/einkauf.c4v")).toBe(EINKAUF);
  });

  test("readFile is null for no workspace file: missing, a directory, a symlink, a submodule, a README", async () => {
    const workspace = await emptyRepo();
    const commit = await pushedCommit(workspace);

    for (const path of [
      "missing.c4v",
      "departments/einkauf",
      "departments",
      "link.c4v",
      "modul.c4v",
      "README.md",
      "catalog/old.c4v",
      "departments\\einkauf\\einkauf.c4v",
      "./systems.c4v",
    ]) {
      expect(await workspace.readFile(commit, path), path).toBeNull();
    }
  });

  test("an unknown rev is not-found; a file with an unsupported name is invalid-path", async () => {
    const workspace = await emptyRepo();
    expect((await errorOf(workspace.listFiles("main"))).code).toBe("not-found");
    expect((await errorOf(workspace.readFile("main", "c4visual.json"))).code).toBe("not-found");

    const git = async (args: string[], input: string) =>
      (await runGit("git", workspace.gitDir, args, { input, env: IDENTITY })).stdout
        .toString("utf8")
        .trim();
    const blob = await git(["hash-object", "-w", "--stdin"], EINKAUF);
    const tree = await git(
      ["mktree"],
      `100644 blob ${blob}\tok.c4v\n100644 blob ${blob}\tspäce\u0007.c4v\n`,
    );
    const commit = await git(["commit-tree", tree], "Push\n");

    expect((await errorOf(workspace.listFiles(commit))).code).toBe("invalid-path");
    expect((await errorOf(workspace.readFiles(commit))).code).toBe("invalid-path");
    // One file is read on its own: the other file's name does not matter.
    expect(await workspace.readFile(commit, "ok.c4v")).toBe(EINKAUF);
  });
});
