// Tree entries whose names are not valid UTF-8 (a Latin-1 `ü` from an old Linux checkout), in
// real temporary repositories built with `git mktree -z` from raw bytes: a commit and a merge
// commit carry them byte for byte, reads ignore one that is no workspace file and refuse one
// that is.

import { type GitWorkspace, WorkspaceError } from "@c4visual/workspace";
import { describe, expect, test, vi } from "vitest";
import { runGit } from "../src/git/run-git";
import { anna, emptyRepo, files, joerg, mustCommit } from "./helpers";

// Every test spawns several git processes; process start-up is slow on Windows.
vi.setConfig({ testTimeout: 30_000 });

const SYSTEMS = 'system erp "ERP" {}\n';
const IDENTITY = {
  GIT_AUTHOR_NAME: "Anna Weiß",
  GIT_AUTHOR_EMAIL: "anna.weiss@example.com",
  GIT_COMMITTER_NAME: "Anna Weiß",
  GIT_COMMITTER_EMAIL: "anna.weiss@example.com",
};

/** `text` with every `ä` and `ü` as its single Latin-1 byte: no valid UTF-8. */
function latin1(text: string): Buffer {
  return Buffer.from(text, "latin1");
}

async function git(gitDir: string, args: readonly string[], input?: string | Buffer) {
  const result = await runGit("git", gitDir, args, {
    env: IDENTITY,
    ...(input === undefined ? {} : { input }),
  });
  return result.stdout;
}

async function blob(gitDir: string, text: string): Promise<string> {
  return (await git(gitDir, ["hash-object", "-w", "--stdin"], text)).toString("utf8").trim();
}

/** One tree from `[mode, type, oid, name bytes]` records (`git mktree -z`). */
async function tree(
  gitDir: string,
  entries: readonly (readonly [mode: string, type: string, oid: string, name: Buffer])[],
): Promise<string> {
  const input = Buffer.concat(
    entries.flatMap(([mode, type, oid, name]) => [
      Buffer.from(`${mode} ${type} ${oid}\t`),
      name,
      Buffer.from([0]),
    ]),
  );
  return (await git(gitDir, ["mktree", "-z"], input)).toString("utf8").trim();
}

async function commitTree(gitDir: string, root: string, ref: string): Promise<string> {
  const commit = (await git(gitDir, ["commit-tree", root, "-m", "Altbestand"]))
    .toString("utf8")
    .trim();
  await git(gitDir, ["update-ref", `refs/heads/${ref}`, commit]);
  return commit;
}

/** The recursive listing of `rev` with the trees, one record per entry, each path as its bytes. */
async function listing(gitDir: string, rev: string): Promise<string[]> {
  const output = await git(gitDir, ["ls-tree", "-r", "-t", "-z", rev]);
  return output
    .toString("latin1")
    .split("\0")
    .filter((record) => record !== "");
}

/** The records of `list` that are files (no trees: their ids change with any file below). */
function blobs(list: readonly string[]): string[] {
  return list.filter((record) => record.split(" ")[1] === "blob");
}

/**
 * `main` with names that are not UTF-8 at the root, in `catalog/` and as a directory, the two in
 * each place differing only in the invalid byte (both decode to the same text): `named(…)` gives
 * each file's name, so the files are workspace files (`.c4v`) or not (`.txt`).
 */
async function legacyRepo(extension: string): Promise<{
  workspace: GitWorkspace;
  gitDir: string;
  head: string;
}> {
  const workspace = await emptyRepo();
  const { gitDir } = workspace;
  const a = await blob(gitDir, 'system a "A" {}\n');
  const u = await blob(gitDir, 'system u "U" {}\n');
  const systems = await blob(gitDir, SYSTEMS);
  const pair = [
    ["100644", "blob", a, latin1(`schäler.${extension}`)],
    ["100644", "blob", u, latin1(`schüler.${extension}`)],
  ] as const;
  const catalog = await tree(gitDir, [
    ...pair,
    ["100644", "blob", systems, Buffer.from("systems.c4v")],
  ]);
  const inner = await tree(gitDir, [["100644", "blob", a, Buffer.from(`inner.${extension}`)]]);
  const root = await tree(gitDir, [
    ...pair,
    ["040000", "tree", catalog, Buffer.from("catalog")],
    ["040000", "tree", inner, latin1("käse")],
    ["040000", "tree", inner, latin1("küse")],
  ]);
  return { workspace, gitDir, head: await commitTree(gitDir, root, "main") };
}

async function errorOf(promise: Promise<unknown>): Promise<WorkspaceError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof WorkspaceError) return error;
    throw error;
  }
  throw new Error("expected a WorkspaceError");
}

describe("names that are not valid UTF-8", () => {
  test("a commit to the same directory and to the root keeps every such entry byte for byte", async () => {
    // Workspace file names: `commit` reads no file, and these are the names of the defect.
    const { workspace, gitDir, head } = await legacyRepo("c4v");
    const before = await listing(gitDir, head);
    expect(blobs(before)).toHaveLength(7);

    const inCatalog = await mustCommit(workspace, "main", head, {
      upsert: files({ "catalog/new.c4v": 'system n "N" {}\n' }),
    });
    const afterCatalog = await listing(gitDir, inCatalog);
    expect(blobs(afterCatalog).filter((record) => !record.endsWith("catalog/new.c4v"))).toEqual(
      blobs(before),
    );
    expect(blobs(afterCatalog)).toHaveLength(8);

    const atRoot = await mustCommit(workspace, "main", inCatalog, {
      upsert: files({ "c4visual.json": "{}\n" }),
      delete: ["catalog/new.c4v", "catalog/systems.c4v"],
    });
    const afterRoot = await listing(gitDir, atRoot);
    expect(
      blobs(afterRoot)
        .filter((record) => !record.endsWith("\tc4visual.json"))
        .sort(),
    ).toEqual(
      blobs(before)
        .filter((record) => !record.endsWith("catalog/systems.c4v"))
        .sort(),
    );
    // The directories named so are the trees they were.
    const directories = (list: string[]) =>
      list.filter((record) => /\tk[\xe4\xfc]se$/.test(record));
    expect(directories(afterRoot)).toEqual(directories(before));
    expect(directories(before)).toHaveLength(2);
  });

  test("a merge commit with a resolution keeps them", async () => {
    const { workspace, gitDir, head } = await legacyRepo("txt");
    const before = blobs(await listing(gitDir, head)).filter(
      (record) => !record.endsWith("catalog/systems.c4v"),
    );
    const ours = await mustCommit(workspace, "main", head, {
      upsert: files({ "catalog/systems.c4v": 'system erp "ERP 1" {}\n' }),
    });
    await workspace.createBranch("merge/theirs", head);
    const theirs = await mustCommit(workspace, "merge/theirs", head, {
      upsert: files({ "catalog/systems.c4v": 'system erp "ERP 2" {}\n' }),
    });
    const merge = await workspace.mergeTree(ours, theirs);
    expect(merge.status).toBe("conflicted");
    const result = await workspace.commitMerge({
      ref: "main",
      expectedParent: ours,
      mergeParent: theirs,
      merge,
      resolutions: new Map([["catalog/systems.c4v", { content: 'system erp "ERP 3" {}\n' }]]),
      author: joerg,
      committer: anna,
      message: "Zusammenführung",
    });
    if (result.status !== "committed") throw new Error(result.status);
    const after = blobs(await listing(gitDir, result.commit));
    expect(after.filter((record) => !record.endsWith("catalog/systems.c4v"))).toEqual(before);
    expect((await workspace.readFiles("main")).get("catalog/systems.c4v")).toBe(
      'system erp "ERP 3" {}\n',
    );
  });

  test("reads ignore such a file that is no workspace file", async () => {
    const { workspace } = await legacyRepo("txt");
    expect([...(await workspace.readFiles("main")).keys()]).toEqual(["catalog/systems.c4v"]);
    expect((await workspace.listFiles("main")).map((file) => file.path)).toEqual([
      "catalog/systems.c4v",
    ]);
    expect(await workspace.readFile("main", "catalog/systems.c4v")).toBe(SYSTEMS);
  });

  test("reads refuse a workspace file with such a name", async () => {
    const { workspace, head } = await legacyRepo("c4v");
    // One read at a time: each is started only when the one before it was awaited.
    for (const read of [
      () => workspace.readFiles("main"),
      () => workspace.listFiles("main"),
      () => workspace.readFiles(head, { folder: "catalog" }),
    ]) {
      const error = await errorOf(read());
      expect(error.code).toBe("invalid-path");
      expect(error.details.reason).toBe("unsupported-name");
    }
    // One file, asked for by its own valid path, is still read.
    expect(await workspace.readFile("main", "catalog/systems.c4v")).toBe(SYSTEMS);
  });
});
