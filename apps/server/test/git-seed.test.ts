import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type GitRunner,
  type GitRunOptions,
  type GitRunResult,
  processGitRunner,
} from "@c4visual/workspace";
import { describe, expect, test } from "vitest";
import {
  refsFollowed,
  refsMovedOutside,
  refsOf,
  repeatsAnswered,
  unflushed,
  useSeededRepository,
  writeCommits,
} from "./git-seed.ts";

// The test helpers that run each git read of objects once and answer the ref reads from
// one listing they keep up to date: which calls reach git, which get a kept answer.

const A = "a".repeat(40);
const B = "b".repeat(40);

/** A runner that answers every call from `answer` and records its arguments. */
function fakeRunner(answer: (args: readonly string[], options?: GitRunOptions) => GitRunResult) {
  const calls: string[] = [];
  const runner: GitRunner = {
    run: async (_binary, _gitDir, args, options) => {
      calls.push(args.join(" "));
      return answer(args, options);
    },
    start: () => {
      throw new Error("not used");
    },
  };
  return { runner, calls };
}

const ok = (stdout = ""): GitRunResult => ({
  stdout: Buffer.from(stdout),
  stderr: "",
  exitCode: 0,
});

describe("repeatsAnswered", () => {
  // What GitWorkspace answers itself, once per workspace.
  const WORKSPACE_READS: [readonly string[], GitRunOptions?][] = [
    [["merge-base", A, B], { allowFailure: true }],
    [["ls-tree", "-r", "-z", A]],
    [["diff-tree", "-r", "-z", "--no-renames", A, B]],
    [["cat-file", "--batch"], { input: `${A}\n` }],
  ];
  const HISTORY_READS: [readonly string[], GitRunOptions?][] = [
    // The history of a commit or of a range of two.
    [["log", "-z", "--grep=^C4visual-Renamed-Key:", "--format=%H", `${A}..${B}`, "--"]],
    [["log", "-z", "--format=%H", A, B, "--"]],
    [["rev-list", "--count", `${A}..${B}`, "--"]],
    [["version"]],
  ];

  test("runs a read of object ids once across the repositories that share answers", async () => {
    const fake = fakeRunner(() => ok(`${A} commit 0\n\n`));
    const git = repeatsAnswered(fake.runner, new Map());
    const reads = [...WORKSPACE_READS, ...HISTORY_READS];
    for (const _ of [1, 2]) {
      for (const [args, options] of reads) {
        expect((await git.run("git", "/repo", args, options)).exitCode).toBe(0);
      }
    }
    expect(fake.calls).toEqual(reads.map(([args]) => args.join(" ")));
    // Another repository sharing the answers: the same object, no git process.
    await git.run("git", "/other", ["ls-tree", "-r", "-z", A]);
    await git.run("git", "/other", ["version"]);
    expect(fake.calls).toHaveLength(reads.length);
    // Other arguments or other input: git runs again.
    await git.run("git", "/repo", ["ls-tree", "-r", A]);
    await git.run("git", "/repo", ["cat-file", "--batch"], { input: `${B}\n` });
    expect(fake.calls).toHaveLength(reads.length + 2);
    // Each call gets its own buffer: a caller that changes it changes no other answer.
    const [first, second] = await Promise.all(
      [1, 2].map(() => git.run("git", "/repo", ["ls-tree", "-r", "-z", A])),
    );
    first?.stdout.fill(0);
    expect(second?.stdout.toString()).toBe(`${A} commit 0\n\n`);
  });

  test("without shared answers, leaves the reads GitWorkspace answers itself to git", async () => {
    const fake = fakeRunner(() => ok(`${A} commit 0\n\n`));
    const git = repeatsAnswered(fake.runner);
    for (const _ of [1, 2]) {
      for (const [args, options] of [...WORKSPACE_READS, ...HISTORY_READS]) {
        expect((await git.run("git", "/repo", args, options)).exitCode).toBe(0);
      }
    }
    const once = HISTORY_READS.map(([args]) => args.join(" "));
    const twice = WORKSPACE_READS.map(([args]) => args.join(" "));
    expect(fake.calls).toEqual([...twice, ...once, ...twice]);
    // The history of another repository: git runs again; the binary's version is the same.
    await git.run("git", "/other", ["rev-list", "--count", `${A}..${B}`, "--"]);
    await git.run("git", "/other", ["version"]);
    expect(fake.calls).toHaveLength(twice.length * 2 + once.length + 1);
  });

  test("always runs writes, reads of refs and reads of names that are no object ids", async () => {
    const fake = fakeRunner(() => ok());
    const git = repeatsAnswered(fake.runner, new Map());
    const runs: [readonly string[], GitRunOptions?][] = [
      [["for-each-ref", "--format=%(objectname)", "refs/heads/main"]],
      [["update-ref", "refs/heads/main", A, B]],
      [["ls-tree", "-r", "-z", "main"]],
      [["merge-base", "--is-ancestor", A, "main"]],
      [["log", "-z", "--format=%H", "main", "--"]],
      [["log", "-z", "--format=%H", `${A}..main`, "--"]],
      [["rev-list", "--count", "main..feature", "--"]],
      // Options of log and rev-list that read refs, also beside full ids.
      [["rev-list", "--all"]],
      [["rev-list", "--count", "--branches=scenario/*", A, "--"]],
      [["log", "-z", "--decorate", "--format=%H", A, "--"]],
      [["log", "-z", "--format=%H%x00%D", A, "--"]],
      [["log", "-z", "--pretty=format:%(describe)", A, "--"]],
      [["merge-base", `${A}..${B}`]],
      [["cat-file", "--batch"], { input: "main\n" }],
      [["hash-object", "-w", "--stdin-paths"], { input: "0\n" }],
    ];
    for (const _ of [1, 2]) {
      for (const [args, options] of runs) await git.run("git", "/repo", args, options);
    }
    expect(fake.calls).toHaveLength(runs.length * 2);
  });

  test("keeps no failed answer and no answer that names a missing object", async () => {
    const fake = fakeRunner((args) =>
      args[0] === "cat-file"
        ? ok(`${A} missing\n`)
        : { stdout: Buffer.from(""), stderr: "", exitCode: 1 },
    );
    const git = repeatsAnswered(fake.runner, new Map());
    for (const _ of [1, 2]) {
      await git.run("git", "/repo", ["cat-file", "--batch"], { input: `${A}\n` });
      await git.run("git", "/repo", ["merge-base", A, B], { allowFailure: true });
    }
    expect(fake.calls).toHaveLength(4);
  });
});

describe("refsFollowed", () => {
  const LISTING =
    "--format=%(refname)%00%(objectname)%00%(objecttype)%00%(*objectname)%00%(*objecttype)";
  const listings = (calls: readonly string[]) =>
    calls.filter((call) => call.startsWith("for-each-ref")).length;
  /** `processGitRunner`, recording the arguments of every git process it starts. */
  function counted() {
    const calls: string[] = [];
    const runner: GitRunner = {
      run: (binary, gitDir, args, options) => {
        calls.push(args.join(" "));
        return processGitRunner.run(binary, gitDir, args, options);
      },
      start: (binary, gitDir, args, options) => {
        calls.push(args.join(" "));
        return processGitRunner.start(binary, gitDir, args, options);
      },
    };
    return { runner, calls };
  }

  // The real repository of the three tests below, written once for the file (`git init` and one
  // `git fast-import` in `beforeAll`) and copied into each test without a git process. Each test
  // wrote its own before: two of the seven git processes of the `writeCommits` case, which took
  // its whole 5 s beside three other CI jobs.
  const seeded = useSeededRepository(
    [
      { ref: "main", parent: null, files: { "c4visual.json": '{"dslVersion":"0"}' } },
      { ref: "proposal/9", at: 0 },
    ],
    { followRefs: true },
  );

  /**
   * A copy of the real repository (`main` and `proposal/9` on one commit, `base`), opened through
   * a counted `refsFollowed`, and `same`: its ref reads against git's own listing (one process,
   * where a second workspace ran a dozen).
   */
  async function followedRepository() {
    const { runner, calls } = counted();
    const [base = ""] = seeded().commits;
    const { repoPath: dir, workspace: followed } = await seeded().copy({ runner });
    const same = async () => {
      const truth = await refsOf(dir);
      const under = (prefix: string) => [...truth].filter(([ref]) => ref.startsWith(prefix));
      const pairs = (refs: readonly { ref: string; commit: string }[]) =>
        refs.map(({ ref, commit }) => [ref, commit]);
      expect(pairs(await followed.listBranches())).toEqual(under("refs/heads/"));
      expect((await followed.listTags()).map((t) => t.ref)).toEqual(
        under("refs/tags/").map(([ref]) => ref),
      );
      expect(pairs(await followed.listArchiveRefs("refs/archive/proposal/"))).toEqual(
        under("refs/archive/proposal/"),
      );
      for (const ref of ["refs/heads/main", "refs/heads/proposal/1", "refs/heads/proposal/9"])
        expect(await followed.resolve(ref), ref).toBe(truth.get(ref) ?? null);
      expect(await followed.resolve("refs/archive/proposal/1")).toBe(
        truth.get("refs/archive/proposal/1") ?? null,
      );
    };
    return { base, calls, dir, followed, same };
  }
  const author = { name: "Test", email: "test@example.invalid" };

  // Two tests of the moves: together they ran 30 git processes, and took the whole 5 s on
  // a loaded Windows machine.
  test("answers the ref reads of a real repository like git across the moves it follows", async () => {
    const { base, calls, followed, same } = await followedRepository();
    await same();
    expect(await followed.createBranch("proposal/1", base)).toMatchObject({ status: "created" });
    await same();
    const committed = await followed.commit({
      ref: "proposal/1",
      expectedParent: base,
      changes: { upsert: new Map([["departments/a/a.c4v", 'department a "A" {}']]), delete: [] },
      author,
      message: "Change",
    });
    if (committed.status !== "committed") throw new Error(JSON.stringify(committed));
    await same();
    expect(await followed.createRef("refs/archive/proposal/1", committed.commit)).toMatchObject({
      status: "created",
    });
    expect(await followed.deleteBranch("proposal/1", committed.commit)).toMatchObject({
      status: "deleted",
    });
    await same();
    // A refused compare-and-swap moves nothing, and a later listing is git's again.
    expect(await followed.deleteBranch("proposal/9", committed.commit)).toMatchObject({
      status: "conflict",
    });
    await same();
    expect(listings(calls)).toBe(2);
  });

  test("follows a new annotated tag that mktag wrote on a commit, as a snapshot is", async () => {
    const { base, calls, followed, same } = await followedRepository();
    await same();
    const created = await followed.createTag({
      name: "snapshot/one",
      target: base,
      tagger: author,
      message: "S",
    });
    if (created.status !== "created") throw new Error(JSON.stringify(created));
    await same();
    expect(await followed.listTags()).toMatchObject([
      { ref: "refs/tags/snapshot/one", commit: base, tag: created.tag, message: "S\n" },
    ]);
    expect(listings(calls)).toBe(1);
  });

  // Three git processes (two listings and the `git fast-import` between them), where a
  // repository of its own and a second write made seven. The spellings of the path need
  // no git: the `refsMovedOutside` case below.
  test("forgets the listing of a repository that writeCommits moved a ref of", async () => {
    const { base, calls, dir, followed } = await followedRepository();
    expect(await followed.resolve("main")).toBe(base);
    expect(await followed.resolve("main")).toBe(base);
    expect(calls).toEqual([`for-each-ref ${LISTING}`]);
    // A colleague's commit on main, written outside the followed runner (one `git fast-import`),
    // which names the repository by another spelling of its path.
    const [moved = ""] = await writeCommits(`${dir}/.`, [
      { ref: "main", parent: base, files: { "c4visual.json": '{"dslVersion":"0"}\n' } },
    ]);
    expect(moved).not.toBe(base);
    expect(await followed.resolve("main")).toBe(moved);
    expect(calls).toEqual([`for-each-ref ${LISTING}`, `for-each-ref ${LISTING}`]);
  });

  /** A fake repository: `for-each-ref` lists `refs`, `update-ref` moves one, unless held. */
  function fakeRepository(refs: Map<string, string>) {
    const calls: string[] = [];
    let hold: Promise<void> | undefined;
    const runner: GitRunner = {
      run: async (_binary, _gitDir, args) => {
        calls.push(args.join(" "));
        if (args[0] === "update-ref") {
          await hold;
          if (args[1] === "--stdin") return { stdout: Buffer.from(""), stderr: "", exitCode: 1 };
          refs.set(args[1] ?? "", args[2] ?? "");
        }
        if (args[0] !== "for-each-ref") return ok(args[0] === "commit-tree" ? `${B}\n` : "");
        const lines = [...refs]
          .filter(([ref]) => args.length === 2 || args.slice(2).some((p) => ref.startsWith(p)))
          .map(([ref, object]) => `${ref}\0${object}\0commit\0\0\n`);
        return ok(lines.join(""));
      },
      start: () => ({}) as ReturnType<GitRunner["start"]>,
    };
    return {
      runner,
      calls,
      holding: () => {
        let release: () => void = () => {};
        hold = new Promise<void>((resolve) => {
          release = resolve;
        });
        return release;
      },
    };
  }

  test("forgets the listing after a move it cannot follow, or one beside another", async () => {
    const fake = fakeRepository(new Map([["refs/heads/main", A]]));
    const git = refsFollowed(fake.runner);
    const list = async (...patterns: string[]) =>
      (await git.run("git", "/repo", ["for-each-ref", LISTING, ...patterns])).stdout.toString();
    expect(await list("refs/heads/main")).toBe(`refs/heads/main\0${A}\0commit\0\0\n`);
    expect(await list("refs/heads/")).toBe(`refs/heads/main\0${A}\0commit\0\0\n`);
    expect(await list("refs/heads/ma")).toBe("");
    expect(listings(fake.calls)).toBe(1);
    // To an object it does not know as a commit: forgotten.
    await git.run("git", "/repo", ["update-ref", "refs/heads/main", B, A]);
    expect(await list("refs/heads/main")).toBe(`refs/heads/main\0${B}\0commit\0\0\n`);
    expect(listings(fake.calls)).toBe(2);
    // To one `commit-tree` wrote: followed.
    await git.run("git", "/repo", ["commit-tree", A]);
    await git.run("git", "/repo", ["update-ref", "refs/heads/next", B, "0".repeat(40)]);
    expect(await list("refs/heads")).toBe(
      `refs/heads/main\0${B}\0commit\0\0\nrefs/heads/next\0${B}\0commit\0\0\n`,
    );
    expect(listings(fake.calls)).toBe(2);
    // A failed one (the fake fails every `--stdin`): forgotten.
    await git.run("git", "/repo", ["update-ref", "--stdin"], {
      input: `update refs/heads/main ${B} ${B}\nverify refs/heads/next ${B}\n`,
      allowFailure: true,
    });
    await list();
    expect(listings(fake.calls)).toBe(3);
    // Two side by side: forgotten, and a listing while they run goes to git.
    const release = fake.holding();
    const moves = [
      git.run("git", "/repo", ["update-ref", "refs/heads/a", B, "0".repeat(40)]),
      git.run("git", "/repo", ["update-ref", "refs/heads/b", B, "0".repeat(40)]),
    ];
    await list();
    release();
    await Promise.all(moves);
    expect(await list("refs/heads/a", "refs/heads/b")).toBe(
      `refs/heads/a\0${B}\0commit\0\0\nrefs/heads/b\0${B}\0commit\0\0\n`,
    );
    expect(listings(fake.calls)).toBe(5);
    // Another command that may move a ref: forgotten.
    await git.run("git", "/repo", ["fetch", "/other"]);
    await list();
    expect(listings(fake.calls)).toBe(6);
  });

  test("refsMovedOutside forgets the listing of the repository it names, by any spelling of its path", async () => {
    const fake = fakeRepository(new Map([["refs/heads/main", A]]));
    const git = refsFollowed(fake.runner);
    const list = () => git.run("git", "/repo", ["for-each-ref", LISTING]);
    for (const _ of [1, 2]) await list();
    expect(listings(fake.calls)).toBe(1);
    // A write to another repository: kept.
    refsMovedOutside("/repository");
    await list();
    expect(listings(fake.calls)).toBe(1);
    for (const [index, spelling] of ["/repo", "/repo/.", "/repo/objects/.."].entries()) {
      refsMovedOutside(spelling);
      for (const _ of [1, 2]) await list();
      expect(listings(fake.calls), spelling).toBe(index + 2);
    }
  });

  test("leaves glob patterns and other formats to git, and stops after a service", async () => {
    const fake = fakeRepository(new Map([["refs/heads/main", A]]));
    const git = refsFollowed(fake.runner);
    await git.run("git", "/repo", ["for-each-ref", LISTING, "refs/heads/*"]);
    await git.run("git", "/repo", ["for-each-ref", "--format=%(refname)", "refs/heads"]);
    expect(listings(fake.calls)).toBe(2);
    // `mktree --batch` keeps every ref where it is; any other started process ends the memory.
    await git.run("git", "/repo", ["for-each-ref", LISTING]);
    git.start("git", "/repo", ["mktree", "-z", "--batch"]);
    await git.run("git", "/repo", ["for-each-ref", LISTING]);
    expect(listings(fake.calls)).toBe(3);
    git.start("git", "/repo", ["receive-pack", "/repo"]);
    for (const _ of [1, 2]) await git.run("git", "/repo", ["for-each-ref", LISTING]);
    expect(listings(fake.calls)).toBe(5);
  });

  test("keeps the branch HEAD names until a command that may move a ref", async () => {
    const fake = fakeRepository(new Map([["refs/heads/main", A]]));
    const git = refsFollowed(fake.runner);
    const heads = () => fake.calls.filter((call) => call.startsWith("symbolic-ref"));
    const head = () =>
      git.run("git", "/repo", ["symbolic-ref", "-q", "HEAD"], { allowFailure: true });
    await head();
    await head();
    expect(heads()).toEqual(["symbolic-ref -q HEAD"]);
    // A followed move of a branch leaves HEAD's name; a write of HEAD forgets it.
    await git.run("git", "/repo", ["for-each-ref", LISTING]);
    await git.run("git", "/repo", ["commit-tree", A]);
    await git.run("git", "/repo", ["update-ref", "refs/heads/main", B, A]);
    await head();
    expect(heads()).toHaveLength(1);
    await git.run("git", "/repo", ["symbolic-ref", "HEAD", "refs/heads/next"]);
    await head();
    expect(heads()).toEqual([
      "symbolic-ref -q HEAD",
      "symbolic-ref HEAD refs/heads/next",
      "symbolic-ref -q HEAD",
    ]);
  });
});

// Git's flushes to disk, which the test repositories go without: the variable
// `unflushed` adds, the config `withoutFsync` writes, and what real git then does. Git reports
// its flushes with `GIT_TRACE2_EVENT` on stderr, in the fsync category.
describe("unflushed and withoutFsync", () => {
  const seeded = useSeededRepository([
    { ref: "main", parent: null, files: { "c4visual.json": '{"dslVersion":"0"}' } },
  ]);

  test("unflushed adds git's switch to every process and keeps the caller's options", async () => {
    const seen: unknown[] = [];
    const quiet = unflushed({
      run: async (_binary, _gitDir, _args, options) => {
        seen.push(options);
        return ok();
      },
      start: (_binary, _gitDir, _args, options) => {
        seen.push(options);
        return { write: () => {}, readLine: async () => "", close: async () => ok() };
      },
    });
    await quiet.run("git", "/repo", ["for-each-ref"]);
    await quiet.run("git", "/repo", ["commit-tree", A], {
      input: "Seed",
      env: { GIT_AUTHOR_NAME: "Erika" },
    });
    quiet.start("git", "/repo", ["mktree", "--batch"], { cwd: "/tmp" });
    expect(seen).toEqual([
      { env: { GIT_TEST_FSYNC: "false" } },
      { input: "Seed", env: { GIT_AUTHOR_NAME: "Erika", GIT_TEST_FSYNC: "false" } },
      { cwd: "/tmp", env: { GIT_TEST_FSYNC: "false" } },
    ]);
  });

  test("a copy of a seeded repository keeps the config; real git then flushes no pack", async () => {
    const { repoPath } = await seeded().copy();
    const config = await readFile(join(repoPath, "config"), "utf8");
    expect(config).toContain("[core]\n\tfsync = none\n");
    // Only Git for Windows flushes loose objects, and only it takes the key without a warning.
    expect(config.includes("fsyncObjectFiles = false")).toBe(process.platform === "win32");

    /** The flushes git reports for writing one blob as a pack. */
    const flushes = async (runner: GitRunner, blob: string, config: readonly string[]) => {
      const result = await runner.run(
        "git",
        repoPath,
        [...config, "-c", "fastimport.unpackLimit=0", "fast-import", "--quiet"],
        { input: `blob\ndata ${blob.length}\n${blob}\n`, env: { GIT_TRACE2_EVENT: "1" } },
      );
      return result.stderr.split("\n").filter((line) => line.includes('"category":"fsync"'));
    };
    // The control: with git's default for packs, it flushes the pack and its index.
    const committed = ["-c", "core.fsync=committed"];
    const control = await flushes(processGitRunner, "one", committed);
    expect(
      control.some((line) => {
        const event = JSON.parse(line);
        return (
          (event.name === "hardware-flush" && event.count > 0) ||
          (event.key === "fsync/hardware-flush" && Number(event.value) > 0)
        );
      }),
    ).toBe(true);
    // The copy's config alone, as a service process reads it; then the variable against the config.
    expect(await flushes(processGitRunner, "two", [])).toEqual([]);
    expect(await flushes(unflushed(), "three", committed)).toEqual([]);
  });
});
