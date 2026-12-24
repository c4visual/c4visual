// Repository maintenance: `maintain` packs what the app's writes leave loose, a lock file
// in the way of a ref update is retried once and then a `git-failed` (never a "the ref moved"
// conflict), and `removeStaleLocks` deletes what a killed git left.

import { createHash } from "node:crypto";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type GitRunner, GitWorkspace, WorkspaceError } from "@c4visual/workspace";
import { describe, expect, test, vi } from "vitest";
import { GitCommandError } from "../src/errors";
import { processGitRunner } from "../src/git/run-git";
import { emptyRepo, files, importHistory, mustCommit, rawGit, tempDir } from "./helpers";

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

/** `count-objects -v` as numbers: `count` loose objects, `in-pack` packed ones, `packs`. */
async function objectCounts(gitDir: string): Promise<Record<string, number>> {
  const text = await rawGit(gitDir, ["count-objects", "-v"]);
  return Object.fromEntries(
    text
      .trim()
      .split("\n")
      .map((line) => line.split(": "))
      .map(([key, value]) => [key, Number(value)]),
  );
}

/** A repository with `main` at one commit, and that commit. */
async function repoWithMain(): Promise<{ workspace: GitWorkspace; main: string }> {
  const workspace = await emptyRepo();
  const { main } = await importHistory(workspace, {
    main: { branch: "main", parent: null, upsert: { "c4visual.json": "{}\n" } },
  });
  return { workspace, main };
}

describe("maintain", () => {
  test("below git's thresholds it packs nothing and says so", async () => {
    const workspace = await emptyRepo();
    await mustCommit(workspace, "refs/heads/main", null, {
      upsert: files({ "c4visual.json": "{}\n" }),
    });
    const before = await objectCounts(workspace.gitDir);
    expect(before.count).toBeGreaterThan(0);

    expect(await workspace.maintain()).toEqual({ packed: false });
    expect(await objectCounts(workspace.gitDir)).toEqual(before);
  });

  test("past git's default threshold it packs the loose objects and refs, in the foreground; reads and writes go on", async () => {
    const workspace = await emptyRepo();
    // git estimates the loose objects from `objects/17`: more than 27 files there mean more than
    // `gc.auto` (6700) overall. 28 file contents whose blob ids start with `17` reach that with
    // one commit instead of thousands.
    const contents: string[] = [];
    for (let n = 0; contents.length < 28; n++) {
      const content = `// ${n}\n`;
      const id = createHash("sha1").update(`blob ${content.length}\0${content}`).digest("hex");
      if (id.startsWith("17")) contents.push(content);
    }
    const upsert = files(
      Object.fromEntries(contents.map((content, index) => [`catalog/file-${index}.c4v`, content])),
    );
    const head = await mustCommit(workspace, "refs/heads/main", null, { upsert });
    const before = await objectCounts(workspace.gitDir);
    expect(before.packs).toBe(0);
    expect(before.count).toBeGreaterThanOrEqual(30);

    expect(await workspace.maintain()).toEqual({ packed: true });

    // The run ended with the call (not detached): everything reachable is in one pack.
    const after = await objectCounts(workspace.gitDir);
    expect(after).toMatchObject({ count: 0, packs: 1, "in-pack": before.count });
    // Nothing left to do for a second run.
    expect(await workspace.maintain()).toEqual({ packed: false });
    // The app reads and writes as before.
    expect(await workspace.resolve("main")).toBe(head);
    expect((await workspace.readFiles("main")).get("catalog/file-3.c4v")).toBe(contents[3]);
    const next = await mustCommit(workspace, "refs/heads/main", head, {
      upsert: files({ "catalog/after.c4v": "// after\n" }),
    });
    expect(await workspace.resolve("main")).toBe(next);
  });
});

describe("a lock file in the way of a ref update", () => {
  test("a leftover refs/heads/main.lock: the commit is no conflict but git-failed (locked), after one retry", async () => {
    const calls: string[][] = [];
    const counting: GitRunner = {
      run: (binary, gitDir, args, options) => {
        calls.push([...args]);
        return processGitRunner.run(binary, gitDir, args, options);
      },
      start: (binary, gitDir, args, options) =>
        processGitRunner.start(binary, gitDir, args, options),
    };
    const { workspace: seeded, main } = await repoWithMain();
    const workspace = await GitWorkspace.open(seeded.gitDir, { runner: counting });
    await writeFile(join(workspace.gitDir, "refs", "heads", "main.lock"), "");

    const error = await errorOf(
      workspace.commit({
        ref: "refs/heads/main",
        expectedParent: main,
        changes: { upsert: files({ "catalog/a.c4v": "// a\n" }) },
        author: { name: "Jörg Müller", email: "joerg.mueller@example.com" },
        message: "Änderung",
      }),
    );
    expect(error.code).toBe("git-failed");
    expect(error.details).toEqual({
      command: "update-ref",
      ref: "refs/heads/main",
      reason: "locked",
    });
    expect(error.message).toContain("main.lock");
    // Tried twice, each after git's own lock timeout.
    expect(calls.filter((args) => args[0] === "update-ref")).toHaveLength(2);
    expect(await workspace.resolve("main")).toBe(main);

    // Without the lock the same commit goes through: nothing was half written.
    await rm(join(workspace.gitDir, "refs", "heads", "main.lock"));
    const head = await mustCommit(workspace, "refs/heads/main", main, {
      upsert: files({ "catalog/a.c4v": "// a\n" }),
    });
    expect(await workspace.resolve("main")).toBe(head);
  });

  test("a lock that goes away before the retry: the update succeeds", async () => {
    const { workspace: seeded, main } = await repoWithMain();
    const lock = join(seeded.gitDir, "refs", "heads", "main.lock");
    let updates = 0;
    const releasing: GitRunner = {
      run: async (binary, gitDir, args, options) => {
        const result = await processGitRunner.run(binary, gitDir, args, options);
        // The other writer ends right after the first attempt failed for its lock.
        if (args[0] === "update-ref" && ++updates === 1) await rm(lock);
        return result;
      },
      start: (binary, gitDir, args, options) =>
        processGitRunner.start(binary, gitDir, args, options),
    };
    const workspace = await GitWorkspace.open(seeded.gitDir, { runner: releasing });
    await writeFile(lock, "");

    const head = await mustCommit(workspace, "refs/heads/main", main, {
      upsert: files({ "catalog/a.c4v": "// a\n" }),
    });
    // The first attempt failed for the lock, the second moved the ref.
    expect(updates).toBe(2);
    expect(await workspace.resolve("main")).toBe(head);
  });

  // Windows, when another git process replaces the file: git gives up at once, nothing changed.
  test.each([
    "fatal: couldn't read /repo.git/packed-refs: Permission denied",
    "fatal: Unable to create '/repo.git/packed-refs.lock': Permission denied",
    "fatal: cannot lock ref 'refs/heads/proposal/1': Unable to create '/repo.git/refs/heads/proposal/1.lock': Permission denied",
  ])("a file another git process is replacing is tried once more: %s", async (stderr) => {
    const { workspace: seeded, main } = await repoWithMain();
    await seeded.createBranch("proposal/1", main);
    const refused = new Set<string>();
    let always = false;
    const busy: GitRunner = {
      run: (binary, gitDir, args, options) => {
        const command = args[0] ?? "";
        if (command === "update-ref" || command === "for-each-ref") {
          if (always || !refused.has(command)) {
            refused.add(command);
            if (options?.allowFailure) {
              return Promise.resolve({ stdout: Buffer.alloc(0), stderr, exitCode: 128 });
            }
            return Promise.reject(new GitCommandError(args, 128, stderr));
          }
        }
        return processGitRunner.run(binary, gitDir, args, options);
      },
      start: (binary, gitDir, args, options) =>
        processGitRunner.start(binary, gitDir, args, options),
    };
    const workspace = await GitWorkspace.open(seeded.gitDir, { runner: busy });
    expect(await workspace.resolve("proposal/1")).toBe(main);
    expect(
      await workspace.archiveBranch("proposal/1", "refs/archive/proposal/1", main),
    ).toMatchObject({ status: "archived" });
    expect([...refused].sort()).toEqual(["for-each-ref", "update-ref"]);

    // One that stays (no write permission) is still git's error, never a conflict.
    always = true;
    expect((await errorOf(workspace.createBranch("proposal/2", main))).code).toBe("git-failed");
  });

  test("a ref that really moved stays a conflict, lock or not", async () => {
    const { workspace, main } = await repoWithMain();
    const head = await mustCommit(workspace, "refs/heads/main", main, {
      upsert: files({ "catalog/a.c4v": "// a\n" }),
    });
    await writeFile(join(workspace.gitDir, "refs", "heads", "main.lock"), "");
    const result = await workspace.commit({
      ref: "refs/heads/main",
      expectedParent: main,
      changes: { upsert: files({ "catalog/b.c4v": "// b\n" }) },
      author: { name: "Jörg Müller", email: "joerg.mueller@example.com" },
      message: "Änderung",
    });
    expect(result).toEqual({
      status: "conflict",
      ref: "refs/heads/main",
      expected: main,
      actual: head,
    });
  });

  test("a leftover packed-refs.lock: deleting and archiving a branch are git-failed (locked), the refs untouched", async () => {
    const { workspace, main } = await repoWithMain();
    await workspace.createBranch("proposal/1", main);
    await workspace.createBranch("scenario/alt", main);
    // Deleting a ref rewrites `packed-refs` once refs are packed.
    await rawGit(workspace.gitDir, ["pack-refs", "--all"]);
    await writeFile(join(workspace.gitDir, "packed-refs.lock"), "");

    const deleted = await errorOf(workspace.deleteBranch("proposal/1", main));
    expect(deleted.code).toBe("git-failed");
    expect(deleted.details.reason).toBe("locked");
    const archived = await errorOf(
      workspace.archiveBranch("scenario/alt", "refs/archive/scenario/alt", main),
    );
    expect(archived.code).toBe("git-failed");
    expect(archived.details.reason).toBe("locked");
    expect(await workspace.resolve("proposal/1")).toBe(main);
    expect(await workspace.resolve("scenario/alt")).toBe(main);
    expect(await workspace.resolve("refs/archive/scenario/alt")).toBeNull();
  });
});

describe("removeStaleLocks", () => {
  test("deletes packed-refs.lock and every *.lock below refs/, nothing else, and names them", async () => {
    const { workspace, main } = await repoWithMain();
    await workspace.createBranch("proposal/7", main);
    const gitDir = workspace.gitDir;
    await mkdir(join(gitDir, "refs", "archive", "proposal"), { recursive: true });
    await writeFile(join(gitDir, "packed-refs.lock"), "");
    await writeFile(join(gitDir, "refs", "heads", "main.lock"), "");
    await writeFile(join(gitDir, "refs", "heads", "proposal", "7.lock"), "");
    await writeFile(join(gitDir, "refs", "archive", "proposal", "3.lock"), "");
    // Not a ref lock: other files of the repository stay.
    await writeFile(join(gitDir, "objects", "keep.lock"), "");

    expect(await workspace.removeStaleLocks()).toEqual([
      "packed-refs.lock",
      "refs/archive/proposal/3.lock",
      "refs/heads/main.lock",
      "refs/heads/proposal/7.lock",
    ]);
    expect(await readdir(join(gitDir, "objects"))).toContain("keep.lock");
    expect(await workspace.resolve("main")).toBe(main);
    expect(await workspace.resolve("proposal/7")).toBe(main);
    // The refs can be written again.
    const head = await mustCommit(workspace, "refs/heads/main", main, {
      upsert: files({ "catalog/a.c4v": "// a\n" }),
    });
    expect((await workspace.deleteBranch("proposal/7", main)).status).toBe("deleted");
    expect(await workspace.resolve("main")).toBe(head);
    // Nothing left: nothing named.
    expect(await workspace.removeStaleLocks()).toEqual([]);
  });

  test("a repository without locks, also a new one without refs: nothing happens", async () => {
    const workspace = await GitWorkspace.init(join(await tempDir(), "workspace.git"));
    expect(await workspace.removeStaleLocks()).toEqual([]);
  });
});
