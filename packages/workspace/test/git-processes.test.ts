// A commit takes a fixed number of git processes, however many files it holds. Process
// start-up is the main cost of a commit, above all on Windows.

import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type GitRunner,
  type GitRunOptions,
  GitWorkspace,
  processGitRunner,
  WorkspaceError,
} from "@c4visual/workspace";
import { describe, expect, test, vi } from "vitest";
import { emptyRepo, files, joerg, mustCommit, rawGit, tempDir } from "./helpers";

// Every test spawns several git processes; process start-up is slow on Windows.
vi.setConfig({ testTimeout: 30_000 });

interface Spawned {
  readonly command: string;
  readonly cwd: string | undefined;
}

/**
 * Wraps the default runner and records every git process it starts. `breaks` names a command
 * that gets an unknown option, so the real git process fails (exit 129).
 */
function recordingRunner(breaks?: string): { runner: GitRunner; spawned: Spawned[] } {
  const spawned: Spawned[] = [];
  const argsOf = (args: readonly string[], options?: GitRunOptions): readonly string[] => {
    spawned.push({ command: args[0] ?? "", cwd: options?.cwd });
    return args[0] === breaks ? [...args, "--no-such-option"] : args;
  };
  const runner: GitRunner = {
    run: (binary, gitDir, args, options) =>
      processGitRunner.run(binary, gitDir, argsOf(args, options), options),
    start: (binary, gitDir, args, options) =>
      processGitRunner.start(binary, gitDir, argsOf(args, options), options),
  };
  return { runner, spawned };
}

/** A repository opened through a recording runner; `init`/`open` are not recorded. */
async function recordedRepo(breaks?: string, options?: { objectCacheBytes?: number }) {
  const { gitDir } = await emptyRepo();
  const { runner, spawned } = recordingRunner(breaks);
  const workspace = await GitWorkspace.open(gitDir, { runner, ...options });
  spawned.length = 0;
  const commands = (): string[] => spawned.splice(0).map((process) => process.command);
  return { workspace, spawned, commands };
}

/** `c4visual.json` plus `count` files, each in its own folder: one blob and one tree per file. */
function departments(count: number, version: string): ReadonlyMap<string, string> {
  const entries: Record<string, string> = { "c4visual.json": `{ "version": "${version}" }\n` };
  for (let index = 0; index < count; index++) {
    const id = `abteilung_${String(index).padStart(3, "0")}`;
    entries[`departments/${id}/${id}.c4v`] =
      `department ${id} "Abteilung ${index}" {} // ${version}\n`;
  }
  return files(entries);
}

const REMOVED = "departments/abteilung_000/abteilung_000.c4v";

// In the order they start: all but `commit-tree` and `update-ref` at once, `hash-object`
// once its temp dir exists, `mktree` waiting for its input. The ref name is checked without a
// process.
const FIRST_COMMIT = ["mktree", "hash-object", "commit-tree", "update-ref"];
const NEXT_COMMIT = ["cat-file", "ls-tree", "mktree", "hash-object", "commit-tree", "update-ref"];

/**
 * A runner that, after `hold()`, records the processes it starts and lets them answer (`run`,
 * and `close` of a started one) only after `release()`: what starts before that waits for no
 * other process's output.
 */
function gatedRunner(): {
  runner: GitRunner;
  started: string[];
  hold: () => void;
  release: () => void;
} {
  const started: string[] = [];
  let release = (): void => {};
  let gate: Promise<void> = Promise.resolve();
  const runner: GitRunner = {
    run: (binary, gitDir, args, options) => {
      started.push(args[0] ?? "");
      const result = processGitRunner.run(binary, gitDir, args, options);
      result.catch(() => {});
      return gate.then(() => result);
    },
    start: (binary, gitDir, args, options) => {
      started.push(args[0] ?? "");
      const process = processGitRunner.start(binary, gitDir, args, options);
      return { ...process, close: () => gate.then(() => process.close()) };
    },
  };
  const hold = (): void => {
    started.length = 0;
    gate = new Promise((resolve) => {
      release = resolve;
    });
  };
  return { runner, started, hold, release: () => release() };
}

describe("git processes of init", () => {
  test("init starts one git process and hands its runner on to the workspace", async () => {
    const { runner, spawned } = recordingRunner();
    const dir = join(await tempDir(), "init.git");

    const workspace = await GitWorkspace.init(dir, { runner, initialBranch: "trunk" });

    // No `rev-parse --is-bare-repository` after `git init --bare`: every `beforeAll` fixture and
    // every server start on an empty directory saves a process.
    expect(spawned.splice(0).map((process) => process.command)).toEqual(["init"]);
    expect(workspace.gitDir).toBe(dir);
    expect(await rawGit(dir, ["rev-parse", "--is-bare-repository"])).toBe("true\n");
    expect(await rawGit(dir, ["symbolic-ref", "HEAD"])).toBe("refs/heads/trunk\n");
    expect(await workspace.listBranches()).toEqual([]);
    expect(spawned.length).toBeGreaterThan(0);
  });
});

describe("git processes per commit", () => {
  test("do not grow with the number of files and folders", async () => {
    const { workspace, commands } = await recordedRepo();
    let changed: ReadonlyMap<string, string> = new Map();
    for (const count of [1, 40]) {
      const branch = `upload-${count}`;

      const first = await mustCommit(workspace, branch, null, { upsert: departments(count, "1") });
      expect(commands(), `first commit of ${count + 1} files`).toEqual(FIRST_COMMIT);

      // Every file changes, the first one is deleted (and its folder with it).
      const next = new Map(departments(count, "2"));
      next.delete(REMOVED);
      await mustCommit(workspace, branch, first, { upsert: next, delete: [REMOVED] });
      expect(commands(), `next commit of ${count + 1} files`).toEqual(NEXT_COMMIT);
      changed = next;
    }

    expect(await workspace.readFiles("upload-40")).toEqual(changed);
  });

  test("start at once, except commit-tree and update-ref, which need the tree", async () => {
    const { runner, started, hold, release } = gatedRunner();
    const workspace = await GitWorkspace.init(join(await tempDir(), "gated.git"), { runner });
    const parent = await mustCommit(workspace, "main", null, { upsert: departments(2, "1") });
    hold();

    const committing = mustCommit(workspace, "main", parent, { upsert: departments(2, "2") });
    // Sequential starts would stop at the first process, whose answer is held back.
    await vi.waitFor(() => expect(started).toHaveLength(NEXT_COMMIT.length - 2), {
      timeout: 3_000,
    });
    expect(started).toEqual(NEXT_COMMIT.slice(0, -2));
    release();
    await committing;

    expect(started).toEqual(NEXT_COMMIT);
    expect(await workspace.readFiles("main")).toEqual(departments(2, "2"));
  });

  test("start no hash-object without upserts and no mktree for an unchanged tree", async () => {
    const { workspace, commands } = await recordedRepo();
    const first = await mustCommit(workspace, "main", null, { upsert: departments(2, "1") });
    commands();

    const second = await mustCommit(workspace, "main", first, {
      delete: ["departments/abteilung_001/abteilung_001.c4v"],
    });
    expect(commands()).toEqual(NEXT_COMMIT.filter((command) => command !== "hash-object"));

    await mustCommit(workspace, "main", second, { delete: ["catalog/missing.c4v"] });
    expect(commands()).toEqual(
      NEXT_COMMIT.filter((command) => command !== "hash-object" && command !== "mktree"),
    );
  });
});

describe("git processes of ref reads and writes", () => {
  test("check no ref name with a git process of its own", async () => {
    const { workspace, commands } = await recordedRepo();
    const main = await mustCommit(workspace, "main", null, { upsert: departments(1, "1") });
    commands();

    expect(await workspace.resolve("main")).toBe(main);
    expect(await workspace.resolve("refs/heads/main")).toBe(main);
    expect(commands(), "resolve").toEqual(["for-each-ref", "for-each-ref"]);

    // The ref listing of `resolve` named main's commit, which is then known as one.
    await workspace.createBranch("proposal/1", main);
    expect(commands(), "createBranch").toEqual(["update-ref"]);
    await workspace.createRef("refs/archive/proposal/1", main);
    expect(commands(), "createRef").toEqual(["update-ref"]);
    await workspace.listArchiveRefs("refs/archive/proposal/");
    expect(commands(), "listArchiveRefs").toEqual(["for-each-ref"]);
    await workspace.archiveBranch("proposal/1", "refs/archive/proposal/2", main);
    expect(commands(), "archiveBranch").toEqual(["symbolic-ref", "update-ref"]);
    await workspace.createBranch("proposal/3", main);
    commands();
    await workspace.deleteBranch("proposal/3", main);
    expect(commands(), "deleteBranch").toEqual(["symbolic-ref", "update-ref"]);
    await workspace.createTag({ name: "snapshot/one", target: main, tagger: joerg, message: "x" });
    expect(commands(), "createTag").toEqual(["mktag", "update-ref"]);
  });
});

describe("git processes of several refs at once", () => {
  test("resolveAll, listRefs and listRefHeads take one for-each-ref; known commits no cat-file", async () => {
    const { gitDir } = await emptyRepo();
    const writer = await GitWorkspace.open(gitDir);
    const main = await mustCommit(writer, "main", null, { upsert: departments(1, "1") });
    await writer.createBranch("proposal/1", main);
    const proposal = await mustCommit(writer, "proposal/1", main, {
      upsert: departments(1, "2"),
    });
    await writer.createRef("refs/archive/proposal/2", main);
    await writer.createTag({ name: "snapshot/one", target: main, tagger: joerg, message: "Q4\n" });
    // A workspace of its own: it knows none of these commits yet.
    const { runner, spawned } = recordingRunner();
    const workspace = await GitWorkspace.open(gitDir, { runner });
    const commands = (): string[] => spawned.splice(0).map((process) => process.command);
    commands();

    expect(
      await workspace.resolveAll(["main", "refs/heads/proposal/1", "proposal/9", "snapshot/one"]),
    ).toEqual([main, proposal, null, main]);
    expect(commands(), "resolveAll").toEqual(["for-each-ref"]);
    // The listing named both commits: no type check of either, and no git for the pair.
    expect(await workspace.resolveAll([main, proposal])).toEqual([main, proposal]);
    expect(await workspace.mergeBase(proposal, main)).toBe(main);
    expect(commands(), "known commits").toEqual(["merge-base"]);
    // Ids it does not know: one cat-file for all of them.
    const tree = (await writer.readCommit(main))?.tree as string;
    expect(await workspace.resolveAll([tree, "0".repeat(40)])).toEqual([null, null]);
    expect(commands(), "unknown ids").toEqual(["cat-file"]);

    expect(await workspace.listRefs(["refs/heads/", "refs/archive/proposal/"])).toEqual([
      { ref: "refs/archive/proposal/2", commit: main },
      { ref: "refs/heads/main", commit: main },
      { ref: "refs/heads/proposal/1", commit: proposal },
    ]);
    expect(commands(), "listRefs").toEqual(["for-each-ref"]);
    await expect(workspace.listRefs(["refs/heads"])).rejects.toMatchObject({ code: "invalid-ref" });
    await expect(workspace.listRefs(["refs/*/"])).rejects.toMatchObject({ code: "invalid-ref" });
    expect(commands(), "refused prefixes").toEqual([]);

    const heads = await workspace.listRefHeads(["refs/heads/", "refs/tags/"]);
    expect(commands(), "listRefHeads").toEqual(["for-each-ref", "cat-file"]);
    const [mainCommit, proposalCommit] = await Promise.all([
      writer.readCommit(main),
      writer.readCommit(proposal),
    ]);
    const tags = await writer.listTags();
    expect(heads).toEqual([
      {
        ref: "refs/heads/main",
        commit: main,
        committedAt: mainCommit?.committer.date,
        author: mainCommit?.author.name,
        tag: null,
        tagger: null,
        message: null,
      },
      {
        ref: "refs/heads/proposal/1",
        commit: proposal,
        committedAt: proposalCommit?.committer.date,
        author: proposalCommit?.author.name,
        tag: null,
        tagger: null,
        message: null,
      },
      {
        ref: "refs/tags/snapshot/one",
        commit: main,
        committedAt: mainCommit?.committer.date,
        author: mainCommit?.author.name,
        tag: tags[0]?.tag,
        tagger: tags[0]?.tagger,
        message: "Q4\n",
      },
    ]);
  });

  test("concurrent reads of the same object start one cat-file", async () => {
    const { workspace, commands } = await recordedRepo();
    const main = await mustCommit(workspace, "main", null, { upsert: departments(1, "1") });
    const tree = (await workspace.readCommit(main))?.tree as string;
    commands();
    const listings = await Promise.all([workspace.readTree(tree), workspace.readTree(tree)]);
    expect(listings[0]).toEqual(listings[1]);
    expect(commands()).toEqual(["cat-file", "ls-tree", "cat-file"]);
  });
});

describe("git processes of reads by object id", () => {
  const FOLDER = "departments/abteilung_000";
  const FILE = `${FOLDER}/abteilung_000.c4v`;

  /** Two commits on `main`, every file changed by the second; nothing of them read yet. */
  async function twoCommits(options?: { objectCacheBytes?: number }) {
    const repo = await recordedRepo(undefined, options);
    const first = await mustCommit(repo.workspace, "main", null, { upsert: departments(2, "1") });
    const second = await mustCommit(repo.workspace, "main", first, {
      upsert: departments(2, "2"),
    });
    repo.commands();
    return { ...repo, first, second };
  }

  test("are answered once per workspace; reads by ref name ask git every time", async () => {
    const { workspace, commands, first, second } = await twoCommits();
    const read = async (label: string, run: () => Promise<unknown>, once: string[]) => {
      const answer = await run();
      expect(commands(), label).toEqual(once);
      expect(await run(), `${label} again`).toEqual(answer);
      expect(commands(), `${label} again`).toEqual([]);
    };

    // The second commit read the first, its parent, by its id: the commit and its listing
    // (`ls-tree -r -t`, the listing of the file reads too).
    await read("readFiles(id)", () => workspace.readFiles(first), ["cat-file"]);
    await read("readCommit(id)", () => workspace.readCommit(second), ["cat-file"]);
    await read("listFiles(id)", () => workspace.listFiles(first), ["ls-tree"]);
    // `--literal-pathspecs ls-tree`; the blob was read with the tree.
    await read("readFile(id)", () => workspace.readFile(first, FILE), ["--literal-pathspecs"]);
    await read("readFiles(id, folder)", () => workspace.readFiles(first, { folder: FOLDER }), [
      "cat-file",
      "ls-tree",
    ]);
    await read("changedPaths", () => workspace.changedPaths(first, second), ["diff-tree"]);
    // The same diff as changedPaths.
    await read("changedEntries", () => workspace.changedEntries(first, second), []);
    await read("changedPaths(null)", () => workspace.changedPaths(null, first), ["diff-tree"]);
    await read("mergeBase", () => workspace.mergeBase(first, second), ["merge-base"]);
    await read("isAncestor", () => workspace.isAncestor(second, first), ["merge-base"]);
    const tree = (await workspace.readCommit(first))?.tree as string;
    commands();
    await read("changedTreeEntries", () => workspace.changedTreeEntries(second, tree), [
      "diff-tree",
    ]);
    await read("readTree", () => workspace.readTree(tree), ["cat-file", "ls-tree"]);
    await read("readTreeEntries", () => workspace.readTreeEntries(tree, [FILE]), []);
    const blob = (await workspace.readTreeEntries(tree, [FILE])).get(FILE)?.oid as string;
    await read("readBlobs", () => workspace.readBlobs([blob]), []);
    // A blob read before has its size in memory; one never read, one `cat-file --batch-check`.
    await read("blobSizes", () => workspace.blobSizes([blob]), []);
    const unread = (
      await rawGit(workspace.gitDir, ["hash-object", "-w", "--stdin"], "neu\n")
    ).trim();
    await read("blobSizes(unread)", () => workspace.blobSizes([unread]), ["cat-file"]);

    // Refs move: each read by a ref name lists them again, the objects come from memory.
    expect(await workspace.readFiles("main")).toEqual(departments(2, "2"));
    expect(commands(), "readFiles(main)").toEqual(["for-each-ref", "ls-tree", "cat-file"]);
    expect(await workspace.readFiles("main")).toEqual(departments(2, "2"));
    expect(await workspace.resolve("main")).toBe(second);
    expect(commands(), "by ref name").toEqual(["for-each-ref", "for-each-ref"]);

    // A commit on a parent read before: its object and its listing (the one `readFiles` read) come
    // from memory.
    await mustCommit(workspace, "main", second, { upsert: departments(2, "3") });
    expect(commands(), "commit").toEqual(
      NEXT_COMMIT.filter((command) => command !== "cat-file" && command !== "ls-tree"),
    );
  });

  test("readFileVersions reads a file at many commits with two processes", async () => {
    const { workspace, commands, first, second } = await twoCommits();
    const third = await mustCommit(workspace, "main", second, {
      upsert: files({ "catalog/neu.c4v": 'system neu "Neu" {}\n' }),
    });
    commands();
    const paths = [FILE, "c4visual.json"];
    const all = Number.MAX_SAFE_INTEGER;
    const read = () => workspace.readFileVersions([third, second, first, second], paths, all);
    const versions = await read();
    expect(commands()).toEqual(["cat-file", "cat-file"]);
    expect(versions.size).toBe(6);
    for (const commit of [first, second, third]) {
      for (const path of paths) {
        const text = await workspace.readFile(commit, path);
        expect(text).not.toBeNull();
        expect(versions.get(`${commit}:${path}`), `${commit}:${path}`).toBe(text);
      }
    }
    commands();
    expect(await read()).toEqual(versions);
    expect(commands(), "again").toEqual([]);
    expect(await workspace.readFileVersions([], paths, all)).toEqual(new Map());
    expect(await workspace.readFileVersions([first], ["README.md", "../x.c4v"], all)).toEqual(
      new Map(),
    );
    expect(commands(), "nothing to read").toEqual([]);
    await expect(workspace.readFileVersions(["main"], paths, all)).rejects.toMatchObject({
      code: "invalid-commit-id",
    });
  });

  test("readFileVersions leaves out what it cannot answer: no file, no UTF-8, past the bytes", async () => {
    const { workspace, commands, first, second } = await twoCommits();
    const other = "departments/abteilung_001/abteilung_001.c4v";
    const size = Buffer.byteLength((await workspace.readFile(first, FILE)) as string);
    commands();
    // Two files of the same size: the bytes allow one.
    const absent = new Set<string>();
    const versions = await workspace.readFileVersions(
      [first],
      [FILE, "catalog/fehlt.c4v", other],
      size,
      absent,
    );
    expect([...versions.keys()]).toEqual([`${first}:${FILE}`]);
    // Only the file that does not exist is known to be absent; the other was not read.
    expect([...absent]).toEqual([`${first}:catalog/fehlt.c4v`]);
    const nothing = await workspace.readFileVersions(["0".repeat(40)], [FILE], size);
    expect(nothing).toEqual(new Map());

    const blob = (
      await rawGit(workspace.gitDir, ["hash-object", "-w", "--stdin"], Buffer.from([0xff, 0x0a]))
    ).trim();
    const tree = (
      await rawGit(workspace.gitDir, ["mktree"], `100644 blob ${blob}\tkaputt.c4v\n`)
    ).trim();
    const broken = (
      await rawGit(
        workspace.gitDir,
        ["hash-object", "-w", "-t", "commit", "--stdin"],
        `tree ${tree}\nparent ${second}\nauthor A <a@example.invalid> 0 +0000\ncommitter A <a@example.invalid> 0 +0000\n\nKaputt\n`,
      )
    ).trim();
    expect(await workspace.readFileVersions([broken], ["kaputt.c4v"], 100)).toEqual(new Map());
    await expect(workspace.readFile(broken, "kaputt.c4v")).rejects.toMatchObject({
      code: "invalid-encoding",
    });
  });

  test("keep no missing object: one written later is found", async () => {
    const { workspace, commands, second } = await twoCommits();
    const tree = (await workspace.readCommit(second))?.tree as string;
    const object = `tree ${tree}\nparent ${second}\nauthor A <a@example.invalid> 0 +0000\ncommitter A <a@example.invalid> 0 +0000\n\nLater\n`;
    const later = (
      await rawGit(workspace.gitDir, ["hash-object", "-t", "commit", "--stdin"], object)
    ).trim();
    commands();

    expect(await workspace.resolve(later)).toBeNull();
    expect(await workspace.isAncestor(second, second)).toBe(true);
    await expect(workspace.mergeBase(second, later)).rejects.toMatchObject({ code: "not-found" });
    expect(commands()).toEqual(["cat-file", "merge-base", "cat-file"]);

    await rawGit(workspace.gitDir, ["hash-object", "-w", "-t", "commit", "--stdin"], object);
    expect(await workspace.resolve(later)).toBe(later);
    expect(await workspace.mergeBase(second, later)).toBe(second);
    expect(commands()).toEqual(["cat-file", "merge-base"]);
  });

  test("objectCacheBytes 0 keeps nothing", async () => {
    const { workspace, commands, first, second } = await twoCommits({ objectCacheBytes: 0 });
    for (const round of [1, 2]) {
      await workspace.readFiles(first);
      await workspace.changedPaths(first, second);
      // The two commits of the diff in one `cat-file`.
      expect(commands(), `round ${round}`).toEqual([
        "cat-file",
        "ls-tree",
        "cat-file",
        "cat-file",
        "diff-tree",
      ]);
    }
  });
});

describe("writing blobs through temp files", () => {
  test("stores the bytes as given, whatever the repository's attributes say", async () => {
    const { workspace } = await recordedRepo();
    // With filters, `ident` would collapse the keyword and `working-tree-encoding` would read the
    // UTF-8 text as Latin-1 and store it encoded twice.
    await mkdir(join(workspace.gitDir, "info"), { recursive: true });
    await writeFile(
      join(workspace.gitDir, "info", "attributes"),
      "* ident working-tree-encoding=ISO-8859-1\n",
    );
    await rawGit(workspace.gitDir, ["config", "core.autocrlf", "true"]);
    const content = 'system erp "ERP" {\n  description "$Id: 1234 $ Größe"\n}\n';

    await mustCommit(workspace, "main", null, {
      upsert: files({ "catalog/systems.c4v": content }),
    });

    expect(await rawGit(workspace.gitDir, ["cat-file", "blob", "main:catalog/systems.c4v"])).toBe(
      content,
    );
  });

  test("removes the temp dir after a commit and after a failed hash-object", async () => {
    const ok = await recordedRepo();
    await mustCommit(ok.workspace, "main", null, { upsert: departments(3, "1") });
    const written = ok.spawned.find((process) => process.command === "hash-object")?.cwd;
    expect(written).toBeTypeOf("string");
    expect(existsSync(written as string)).toBe(false);

    const broken = await recordedRepo("hash-object");
    const error = await broken.workspace
      .commit({
        ref: "main",
        expectedParent: null,
        changes: { upsert: departments(3, "1") },
        author: joerg,
        message: "Upload",
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(WorkspaceError);
    expect(error).toMatchObject({ code: "git-failed", details: { command: "hash-object" } });
    const failed = broken.spawned.find((process) => process.command === "hash-object")?.cwd;
    expect(failed).toBeTypeOf("string");
    expect(existsSync(failed as string)).toBe(false);
    expect(await broken.workspace.resolve("main")).toBeNull();
  });

  test("a failing mktree fails the commit and moves no ref", async () => {
    const { workspace, commands } = await recordedRepo("mktree");

    const error = await workspace
      .commit({
        ref: "main",
        expectedParent: null,
        changes: { upsert: departments(3, "1") },
        author: joerg,
        message: "Upload",
      })
      .catch((e: unknown) => e);

    expect(error).toMatchObject({ code: "git-failed", details: { command: "mktree" } });
    expect(commands()).toEqual(["mktree", "hash-object"]);
    expect(await workspace.resolve("main")).toBeNull();
  });
});
