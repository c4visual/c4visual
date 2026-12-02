import { randomUUID } from "node:crypto";
import { appendFile, cp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { ProposalOrigin } from "@c4visual/api-contract";
import type { RenamedKeys } from "@c4visual/model";
import {
  type GitRunner,
  type GitRunResult,
  GitWorkspace,
  processGitRunner,
} from "@c4visual/workspace";
import { afterAll, beforeAll, onTestFinished } from "vitest";
import { proposalScope } from "../src/proposals/paths.ts";
import { archiveRefOf } from "../src/proposals/proposal-service.ts";
import {
  insertEvent,
  insertProposal,
  insertProposalOperations,
  type StoredOperations,
} from "../src/proposals/store.ts";
import { withTrailers } from "../src/write/trailers.ts";
import type { TestServer } from "./helpers.ts";

// Seeding git for the proposal tests with as few git processes as possible. On a loaded
// Windows machine every git process costs 150 ms to a second, and a seed through
// `GitWorkspace.commit` runs four to six of them (the parent's `cat-file` and `ls-tree`,
// `hash-object`, `mktree`, `commit-tree`, `update-ref`); `git init` and opening the repository
// two more each.

// Git's flushes to disk, which the test repositories go without (CLAUDE.md, "Git
// flushes"). They live in the temp folder for the tests of one file, and the flushes of all git
// processes wait for the same disk: with three runs of 16 test files side by side, the git
// processes that write stood still together, in all three runs at the same moment (a
// `fast-import` or `mktree` up to 7.7 s, where a read took 40 ms), and that was most of the
// slowest hooks and tests. Git flushes every pack it writes (`fast-import`: the pack and its
// index), and Git for Windows also every loose object (`hash-object -w`, `mktree`, `commit-tree`,
// `merge-tree --write-tree`, an unpacked push: one flush per process). The server's own
// repositories keep git's defaults.

/** Git's own switch for its tests: no git process that has it flushes anything. */
const NO_FSYNC_ENV = { GIT_TEST_FSYNC: "false" } as const;

/**
 * `runner` (default `processGitRunner`), but none of its git processes flushes to disk
 * ({@link NO_FSYNC_ENV}): for a repository of the tests. A runner under it sees the variable in
 * `options.env`.
 */
export function unflushed(runner: GitRunner = processGitRunner): GitRunner {
  const withEnv = <T extends { readonly env?: Readonly<Record<string, string>> }>(
    options: T | undefined,
  ) => ({ ...options, env: { ...options?.env, ...NO_FSYNC_ENV } });
  return {
    run: (binary, gitDir, args, options) => runner.run(binary, gitDir, args, withEnv(options)),
    start: (binary, gitDir, args, options) => runner.start(binary, gitDir, args, withEnv(options)),
  };
}

/**
 * The same for the git processes no runner starts, the service processes of a push
 * (`GitWorkspace.service`: `receive-pack` and the `unpack-objects` or `index-pack` it runs), as
 * config of the test repository at `gitDir` (appended to its `config` file, no git process), which
 * every copy of it keeps: `core.fsync=none` (git ≥ 2.36) for the packs, and on Windows
 * `core.fsyncObjectFiles=false` for the loose objects, which Git for Windows flushes whatever
 * `core.fsync` says (checked on 2.46.2). Git elsewhere answers that key with a deprecation
 * warning on stderr, so it is set on Windows only. `mktree` reads no config: only
 * {@link unflushed} reaches it.
 */
export async function withoutFsync(gitDir: string): Promise<void> {
  const windows = process.platform === "win32" ? "\tfsyncObjectFiles = false\n" : "";
  await appendFile(join(gitDir, "config"), `[core]\n\tfsync = none\n${windows}`);
}

/** One commit for {@link writeCommits}. */
export interface SeedCommit {
  /**
   * The branch it goes on (`main`, `proposal/1`) or a full ref name; the ref is set to it. `null`:
   * on no ref, as a commit whose branch was deleted (it stays in the repository).
   */
  readonly ref: string | null;
  /**
   * The parent: a commit id, the index of an earlier commit of the same call, or `null` (none) for
   * a root commit. The commit's tree is the parent's with `files` and `delete` applied.
   */
  readonly parent: string | number | null;
  /** A second parent, like `parent` (a merge commit; its tree is still the first parent's + files). */
  readonly merge?: string | number;
  readonly files?: Readonly<Record<string, string>>;
  /**
   * Entries no `files` text can hold: a file of raw bytes (mode `100644`, e.g. not UTF-8:
   * a binary file) or a symlink (mode `120000`, its content the link's target), written after
   * `files`.
   */
  readonly entries?: Readonly<Record<string, SeedTreeEntry>>;
  readonly delete?: readonly string[];
  readonly author?: { readonly name: string; readonly email: string };
  /** Default `Seed`. */
  readonly message?: string;
  /**
   * The author and commit time, in seconds since the epoch; default: the next second of the seed
   * clock. Two repositories seeded with the same commit and time hold the same commit id.
   */
  readonly time?: number;
}

/** One of {@link SeedCommit.entries}: its mode and its bytes (a string is written as UTF-8). */
export interface SeedTreeEntry {
  readonly mode: "100644" | "120000";
  readonly content: string | Uint8Array;
}

/** A ref set to a commit id or to an earlier commit of the same {@link writeCommits} call. */
export interface SeedRef {
  /** A branch name or a full ref name (`refs/archive/proposal/1`). */
  readonly ref: string;
  readonly at: string | number;
}

/**
 * An annotated tag `refs/tags/<tag>` on a commit id or on an earlier commit of the same
 * {@link writeCommits} call, as `GitWorkspace.createTag` writes a snapshot.
 */
export interface SeedTag {
  /** The tag name (`snapshot/ist-2026`). */
  readonly tag: string;
  readonly at: string | number;
  /** Default `Seed`. */
  readonly tagger?: { readonly name: string; readonly email: string };
  /** Default `Seed`. */
  readonly message?: string;
}

/** What {@link writeCommits} writes: commits, refs and annotated tags. */
export type SeedEntry = SeedCommit | SeedRef | SeedTag;

const isCommit = (entry: SeedEntry): entry is SeedCommit => !("at" in entry);

const SEED_AUTHOR = { name: "Seed", email: "seed@example.invalid" };
/** The ref a commit on no ref is written on, deleted again before the import ends. */
const DANGLING = "refs/seed/dangling-";

/**
 * Commit times, one second apart and increasing within the process: two seeds with the same tree,
 * parent and message still get different ids.
 */
let clock = 1_767_225_600; // 2026-01-01T00:00:00Z

/**
 * Writes `entries` (commits, refs set to commits and annotated tags) with one `git fast-import`,
 * refs included (no compare-and-swap: the tests seed what they then read; a ref only moves
 * forward). Returns the commit id of each entry, in order (of a ref and a tag: the commit it
 * points to). The objects go into one pack (`fastimport.unpackLimit=0`: unpacking a small import
 * starts `git unpack-objects` as well), which `git prune` never removes; with `loose`, git
 * unpacks them, for a test that prunes them. Nothing is flushed to disk ({@link unflushed}).
 */
export async function writeCommits(
  gitDir: string,
  entries: readonly SeedEntry[],
  options: { readonly loose?: boolean } = {},
): Promise<string[]> {
  if (entries.length === 0) return [];
  const lines: Buffer[] = [];
  const line = (value: string): void => {
    lines.push(Buffer.from(`${value}\n`, "utf8"));
  };
  const data = (value: string | Uint8Array): void => {
    const bytes = typeof value === "string" ? Buffer.from(value, "utf8") : Buffer.from(value);
    line(`data ${bytes.length}`);
    lines.push(bytes);
    line("");
  };
  /** A commit id, or the mark of an earlier commit entry. */
  const commitish = (value: string | number, index: number): string => {
    if (typeof value === "string") return value;
    const entry = entries[value];
    if (value < 0 || value >= index || entry === undefined || !isCommit(entry)) {
      throw new Error(`entry ${index}: ${value} is no earlier commit`);
    }
    return `:${value + 1}`;
  };
  line("feature done");
  line("feature get-mark");
  const commits: number[] = [];
  for (const [index, entry] of entries.entries()) {
    if ("tag" in entry) {
      const tagger = entry.tagger ?? SEED_AUTHOR;
      line(`tag ${entry.tag}`);
      line(`from ${commitish(entry.at, index)}`);
      line(`tagger ${tagger.name} <${tagger.email}> ${clock++} +0000`);
      data(entry.message ?? "Seed");
      continue;
    }
    if ("at" in entry) {
      line(`reset ${fullRef(entry.ref)}`);
      line(`from ${commitish(entry.at, index)}`);
      line("");
      continue;
    }
    commits.push(index);
    const author = entry.author ?? SEED_AUTHOR;
    const identity = `${author.name} <${author.email}> ${entry.time ?? clock++} +0000`;
    line(`commit ${entry.ref === null ? `${DANGLING}${index}` : fullRef(entry.ref)}`);
    line(`mark :${index + 1}`);
    line(`author ${identity}`);
    line(`committer ${identity}`);
    data(entry.message ?? "Seed");
    if (entry.parent !== null) line(`from ${commitish(entry.parent, index)}`);
    if (entry.merge !== undefined) line(`merge ${commitish(entry.merge, index)}`);
    for (const path of entry.delete ?? []) line(`D ${checkedPath(path)}`);
    for (const [path, content] of Object.entries(entry.files ?? {})) {
      line(`M 100644 inline ${checkedPath(path)}`);
      data(content);
    }
    for (const [path, { mode, content }] of Object.entries(entry.entries ?? {})) {
      line(`M ${mode} inline ${checkedPath(path)}`);
      data(content);
    }
    line("");
  }
  // A reset without `from` deletes the ref; the commit stays.
  for (const index of commits) {
    if ((entries[index] as SeedCommit).ref !== null) continue;
    line(`reset ${DANGLING}${index}`);
    line("");
  }
  for (const index of commits) line(`get-mark :${index + 1}`);
  line("done");
  const result = await unflushed().run(
    "git",
    gitDir,
    [...(options.loose ? [] : ["-c", "fastimport.unpackLimit=0"]), "fast-import", "--quiet"],
    { input: Buffer.concat(lines) },
  );
  // Its refs moved outside every runner of the repository: no listing kept of it stays valid.
  refsMovedOutside(gitDir);
  const marks = result.stdout.toString("utf8").split("\n").filter(Boolean);
  if (marks.length !== commits.length) throw new Error(`fast-import returned ${marks.length} ids`);
  const ids = new Map(commits.map((index, i) => [index, marks[i] as string]));
  return entries.map((entry, index) => {
    if (isCommit(entry)) return ids.get(index) as string;
    return typeof entry.at === "string" ? entry.at : (ids.get(entry.at) as string);
  });
}

/** Writes one commit (see {@link writeCommits}); returns its id. */
export async function writeCommit(
  gitDir: string,
  commit: SeedCommit,
  options: { readonly loose?: boolean } = {},
): Promise<string> {
  const [id] = await writeCommits(gitDir, [commit], options);
  return id as string;
}

export interface SeededProposal {
  readonly number: number;
  /** The target head it is created on. */
  readonly base: string;
  /** Its one commit's files over `base`. */
  readonly files: Readonly<Record<string, string>>;
  readonly createdBy: string;
  /** Default `main`. */
  readonly target?: string;
  /** Default `Vertrieb anpassen`. */
  readonly title?: string;
  /** The row's description (the service keeps it out of the commit message); default none. */
  readonly description?: string;
  /** Default `form`. */
  readonly origin?: ProposalOrigin;
  /** Written as `C4visual-Renamed-Key` trailers, as the service writes them; none by default. */
  readonly renamedKeys?: RenamedKeys;
  /**
   * The edit operations behind its one commit, stored with the head as an operation proposal's
   * create stores them (`proposeOperations`); its scope then counts the departments their
   * `setMaintainedBy` names (`proposalScope`). None by default: a proposal from files.
   */
  readonly operations?: StoredOperations;
  readonly author?: { readonly name: string; readonly email: string };
  /** Write the head as loose objects, for a test that prunes it (see {@link writeCommits}). */
  readonly loose?: boolean;
  /**
   * The head, when a file's seed already holds the branch ({@link proposalCommit} in
   * {@link useSeededRepository}): only the row and the event are written, no git process.
   */
  readonly head?: string;
  /**
   * Closed by its creator as a withdraw or decline leaves it: the head on
   * `refs/archive/proposal/<n>` and no branch, the row's status and close fields, and after
   * `created` the close intent (no token, transport `rest`) and the event of the close.
   */
  readonly closed?: { readonly status: "withdrawn" | "declined"; readonly reason?: string };
}

/**
 * Open proposal `number` as `ProposalService.create` leaves it, without the service (whose create
 * runs about twenty git processes and two compiles): the branch `proposal/<n>` with one commit
 * over `base` (message and trailer as the service writes them; with `head`, the one the file's seed
 * wrote), the row with the departments and catalog flag of its paths, its stored operations if any,
 * and the `created` event. Nothing is compiled, nothing planned: `files` is what the plan of
 * `operations` writes. Seed it after the
 * server is ready: the startup reconcile repairs rows it finds. Returns the head. The proposal
 * numbers the database hands out next do not skip the seeded number.
 */
export async function seedProposal(server: TestServer, proposal: SeededProposal): Promise<string> {
  const [head] = await seedProposals(server, [proposal]);
  return head as string;
}

/**
 * Several proposals as {@link seedProposal} writes one, their commits in one `git fast-import`;
 * returns their heads in order. Loose objects for all of them if one asks for it.
 */
export async function seedProposals(
  server: TestServer,
  seeds: readonly SeededProposal[],
): Promise<string[]> {
  // A seed with a `head` names a branch the file's seed already holds: no commit to write.
  const toWrite = seeds.filter((proposal) => proposal.head === undefined);
  const written =
    toWrite.length === 0
      ? []
      : await writeCommits(
          server.repoPath,
          toWrite.map((proposal) => ({
            ref: proposal.closed ? archiveRefOf(proposal.number) : `proposal/${proposal.number}`,
            parent: proposal.base,
            files: proposal.files,
            message: withTrailers(proposal.title ?? DEFAULT_TITLE, {
              origin: proposal.origin ?? "form",
              renamedKeys: proposal.renamedKeys,
            }),
            ...(proposal.author ? { author: proposal.author } : {}),
          })),
          { loose: toWrite.some((proposal) => proposal.loose === true) },
        );
  let next = 0;
  const heads = seeds.map((proposal) => proposal.head ?? (written[next++] as string));
  for (const [index, proposal] of seeds.entries()) {
    const head = heads[index] as string;
    const { number, createdBy, closed } = proposal;
    const scope = proposalScope(Object.keys(proposal.files), proposal.operations?.operations ?? []);
    const closedAt = new Date();
    await insertProposal(server.db, {
      number,
      title: proposal.title ?? DEFAULT_TITLE,
      ...(proposal.description === undefined ? {} : { description: proposal.description }),
      targetRef: proposal.target ?? "main",
      ref: `proposal/${number}`,
      baseCommit: proposal.base,
      headCommit: head,
      origin: proposal.origin ?? "form",
      departments: scope.departments,
      touchesCatalog: scope.touchesCatalog,
      createdBy,
      ...(closed
        ? {
            status: closed.status,
            closedAt,
            closedBy: createdBy,
            closeReason: closed.reason ?? null,
            updatedAt: closedAt,
          }
        : {}),
    });
    if (proposal.operations !== undefined) {
      await insertProposalOperations(server.db, number, head, proposal.operations);
    }
    await insertEvent(server.db, {
      number,
      type: "created",
      actor: createdBy,
      data: { commit: head },
    });
    if (closed) {
      // The close intent stays after a successful close (`ProposalService.close`), so it is seeded
      // too: `redact` rewrites its reason, and a timeline that keeps intents sees it.
      await insertEvent(server.db, {
        number,
        type: "close_intent",
        actor: createdBy,
        data: {
          status: closed.status,
          ...(closed.reason === undefined ? {} : { reason: closed.reason }),
          tokenId: null,
          transport: "rest",
        },
        at: closedAt,
      });
      await insertEvent(server.db, {
        number,
        type: closed.status,
        actor: createdBy,
        data: closed.status === "declined" ? { reason: closed.reason ?? "" } : {},
        at: closedAt,
      });
    }
  }
  return heads;
}

/**
 * The commit {@link seedProposal} writes for proposal `number` (branch, message and trailers as
 * the service's create writes them), as an entry of a file's {@link useSeededRepository} seed:
 * pass the id the seed returns as `head` to `seedProposal`.
 */
export function proposalCommit(
  proposal: Pick<
    SeededProposal,
    "number" | "files" | "title" | "origin" | "renamedKeys" | "author"
  > & {
    /** A commit id or the index of an earlier commit of the seed. */
    readonly parent: string | number;
  },
): SeedCommit {
  const title = proposal.title ?? "Vertrieb anpassen";
  const origin = proposal.origin ?? "form";
  return {
    ref: `proposal/${proposal.number}`,
    parent: proposal.parent,
    files: proposal.files,
    message: withTrailers(title, { origin, renamedKeys: proposal.renamedKeys }),
    ...(proposal.author ? { author: proposal.author } : {}),
  };
}

const DEFAULT_TITLE = "Vertrieb anpassen";

function fullRef(ref: string): string {
  return ref.startsWith("refs/") ? ref : `refs/heads/${ref}`;
}

/** fast-import takes a path unquoted up to the end of the line. */
function checkedPath(path: string): string {
  if (path.startsWith('"') || /[\n\r]/.test(path)) throw new Error(`unsupported path ${path}`);
  return path;
}

/**
 * Every ref of the repository and the commit (or tag) it points to, with one `git for-each-ref`:
 * for a test that checks several refs, where each `GitWorkspace.resolve` runs two git processes.
 */
export async function refsOf(gitDir: string): Promise<Map<string, string>> {
  const result = await processGitRunner.run("git", gitDir, [
    "for-each-ref",
    "--format=%(refname) %(objectname)",
  ]);
  const refs = new Map<string, string>();
  for (const line of result.stdout.toString("utf8").split("\n")) {
    const [ref, id] = line.split(" ");
    if (ref && id) refs.set(ref, id);
  }
  return refs;
}

export interface RepositoryCopy {
  /** The copy's path: pass it as `config.repoPath`. Removed when the test finishes. */
  readonly repoPath: string;
  /** The copy, opened: pass it as `deps.workspace` and seed or read through it. */
  readonly workspace: GitWorkspace;
}

export interface SeededRepository {
  /** The ids `writeCommits` returned for the seed. */
  readonly commits: readonly string[];
  /**
   * The seeded repository itself, opened (no git process), for the tests of a file that only
   * read it: pass `repoPath` as `config.repoPath` and `workspace` as `deps.workspace`, and write
   * nothing to it. Removed after the last test. Its runner keeps what `options` ask for, as a
   * copy's does, across the tests of the file.
   */
  readonly shared: RepositoryCopy;
  /**
   * A copy of the seeded repository for one test (call it inside the test): files copied, no git
   * process. `runner` starts the copy's git processes (default `processGitRunner`), without
   * git's flushes ({@link unflushed}).
   */
  copy(options?: CopyOptions): Promise<RepositoryCopy>;
}

export interface CopyOptions {
  readonly runner?: GitRunner;
  /**
   * Copy this repository instead of the seeded one: one that a `beforeAll` arranged in a
   * `forFile` copy, for the state every test of a file starts from.
   */
  readonly from?: string;
  /**
   * Keep the copy until the file's last test instead of removing it after the current one: for a
   * `beforeAll`, which arranges a state in it once for the tests to copy `from`.
   */
  readonly forFile?: boolean;
  /**
   * The copy's workspace's memory of reads by object id (`GitWorkspace`'s `objectCacheBytes`); `0`
   * for a test that removes objects while its server runs (a prune: a restore stops the server,
   * whose next start has no memory of what the restore dropped).
   */
  readonly objectCacheBytes?: number;
}

export interface SeededRepositoryOptions {
  /** Model Linux-origin legacy case twins even on Git for Windows (owned test repo only). */
  readonly caseSensitivePaths?: boolean;
  /**
   * Each copy answers a git call another copy or the shared repository already ran from memory
   * when the answer cannot have changed ({@link repeatsAnswered}), and the history
   * reads (`log`, `rev-list`) and `merge-tree` it ran itself; its own repeated object reads its
   * workspace answers. A test's own `runner` (`copy`) then sees only the calls the copy
   * does not answer itself.
   */
  readonly answerRepeats?: boolean;
  /**
   * Each copy also answers `GitWorkspace`'s ref listings from memory ({@link refsFollowed}): a
   * `for-each-ref` for every ref the service resolves. The copy's own workspace (the test's server)
   * and `writeCommits`, which forgets the listing, are its only writers.
   */
  readonly followRefs?: boolean;
}

/**
 * A new bare repository at `gitDir` (one `git init`): `HEAD` names `main`, as the server's
 * `openRepository` creates it, and no template (no sample hooks or other files). Its config turns
 * git's flushes off for the pushes into it and into every copy of it ({@link withoutFsync}).
 */
export async function createBareRepository(gitDir: string): Promise<void> {
  await processGitRunner.run("git", undefined, [
    "init",
    "--bare",
    "--quiet",
    "--template=",
    "--initial-branch=main",
    "--",
    gitDir,
  ]);
  await withoutFsync(gitDir);
}

/**
 * A bare repository seeded with `seed` once per file (`git init` and one `git fast-import` in
 * `beforeAll`), which each test copies, or reads as it is (`shared`): the tests of a file get the
 * same commits in a repository of their own, without a `git init`, a seed commit or an open check
 * of their own. `seed` may be a function, for entries read from files (the example).
 */
export function useSeededRepository(
  seed: readonly SeedEntry[] | (() => Promise<readonly SeedEntry[]>),
  options: SeededRepositoryOptions = {},
): () => SeededRepository {
  const template = join(tmpdir(), `c4v-test-template-${randomUUID()}`);
  /** What every copy and the shared repository read of objects, for `answerRepeats`. */
  const answers = new Map<string, GitRunResult>();
  /** `runner` with the memory `options` ask for: of each copy, and of the shared repository. */
  const answering = (runner: GitRunner): GitRunner => {
    const repeats = options.answerRepeats ? repeatsAnswered(runner, answers) : runner;
    return options.followRefs ? refsFollowed(repeats) : repeats;
  };
  let commits: string[] | undefined;
  let shared: RepositoryCopy | undefined;
  beforeAll(async () => {
    await createBareRepository(template);
    if (options.caseSensitivePaths) {
      await unflushed().run("git", template, ["config", "core.ignorecase", "false"]);
    }
    commits = await writeCommits(template, typeof seed === "function" ? await seed() : seed);
    shared = {
      repoPath: template,
      workspace: await GitWorkspace.open(template, {
        runner: knownBare(answering(unflushed())),
      }),
    };
  });
  const fileCopies: string[] = [];
  afterAll(() => Promise.all([template, ...fileCopies.splice(0)].map(removeRepository)));
  const copy: SeededRepository["copy"] = async (copyOptions = {}) => {
    const repoPath = join(tmpdir(), `c4v-test-repo-${randomUUID()}`);
    if (copyOptions.forFile) fileCopies.push(repoPath);
    else onTestFinished(() => removeRepository(repoPath));
    await cp(copyOptions.from ?? template, repoPath, { recursive: true });
    const workspace = await GitWorkspace.open(repoPath, {
      runner: knownBare(answering(unflushed(copyOptions.runner))),
      ...(copyOptions.objectCacheBytes === undefined
        ? {}
        : { objectCacheBytes: copyOptions.objectCacheBytes }),
    });
    return { repoPath, workspace };
  };
  return () => {
    if (!commits || !shared) throw new Error("useSeededRepository(): call inside a test");
    return { commits, shared, copy };
  };
}

/**
 * `runner`, but answering the check of `GitWorkspace.open` (`rev-parse --is-bare-repository`)
 * itself: a copy of the template is a bare repository.
 */
export function knownBare(runner: GitRunner): GitRunner {
  let opened = false;
  return {
    run: (binary, gitDir, args, options) => {
      if (!opened && args[0] === "rev-parse" && args[1] === "--is-bare-repository") {
        opened = true;
        return Promise.resolve({ stdout: Buffer.from("true\n"), stderr: "", exitCode: 0 });
      }
      return runner.run(binary, gitDir, args, options);
    },
    start: (binary, gitDir, args, options) => runner.start(binary, gitDir, args, options),
  };
}

/**
 * Commands that read objects, which never change, when every argument names one by its full id:
 * `log` and `rev-list` read the history of commits, which is part of each commit (its parents),
 * also of a range `<id>..<id>`.
 */
const OBJECT_READS = new Set([
  "cat-file",
  "diff-tree",
  "log",
  "ls-tree",
  "merge-base",
  "merge-tree",
  "rev-list",
]);
/**
 * The reads of objects that `GitWorkspace` answers itself, once per workspace: its objects
 * (`cat-file`), listings (`ls-tree`), diffs (`diff-tree`) and merge bases by full id. A repeat of
 * one of them reaches a runner only from another workspace, so {@link repeatsAnswered} keeps them
 * only across the repositories of an `across` map.
 */
const WORKSPACE_ANSWERS = new Set(["cat-file", "diff-tree", "ls-tree", "merge-base"]);
const OBJECT_ID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
/** A range of two full commit ids, as `log` and `rev-list` take it. */
const OBJECT_RANGE = /^[0-9a-f]{40}(?:[0-9a-f]{24})?\.\.[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

/**
 * The options of `log` and `rev-list` that read refs, whose answers change when a ref moves: the
 * ref selectors (`--all`, `--branches`, `--glob=`, the reflog, …) and the ref decorations
 * (`--decorate`, `--source`, and the placeholders `%d`, `%D` and `%(describe` of a format).
 */
const REF_SELECTORS =
  /^--(?:all|branches|tags|remotes|glob|exclude|exclude-hidden|reflog|walk-reflogs|alternate-refs|bisect|indexed-objects|decorate|decorate-refs|decorate-refs-exclude|simplify-by-decoration|source)(?:=.*)?$|^-g$/;
const REF_PLACEHOLDERS = /%d|%D|%\(describe/;

function readsRefs(arg: string): boolean {
  if (REF_SELECTORS.test(arg)) return true;
  return /^--(?:format|pretty)=/.test(arg) && REF_PLACEHOLDERS.test(arg);
}

/**
 * `runner`, but answering a git call it already ran with the same arguments and input from
 * memory, where git's answer cannot have changed: the reads of objects named by full ids,
 * as arguments or as the lines of the input (`cat-file`, `ls-tree`, `diff-tree`, `merge-base`,
 * `merge-tree`; an object never changes), `log` and `rev-list` of full ids or a range of them and
 * no option that reads refs ({@link REF_SELECTORS}, {@link REF_PLACEHOLDERS}; the history of a
 * commit never changes either: the renamed-key trailers of a range, the commits since a fork) and
 * `version` (every app's startup asks). The service repeats these within a request and
 * across the requests of a test: a refresh runs `merge-base` and `merge-tree` of the same heads
 * twice. Only answers with exit status 0 are kept, and no `cat-file` answer naming a missing
 * object (a later seed may write it); refs and everything else go to `runner`. `GitWorkspace`
 * checks ref names without a git process.
 *
 * `GitWorkspace` answers the repeats of its own `cat-file`, `ls-tree`, `diff-tree` and
 * `merge-base` itself, once per workspace: without `across`, those go to `runner` every
 * time, and only `log`, `rev-list`, `merge-tree` and `version` are kept.
 *
 * With `across`, the answers of the repositories of every runner given the same map, as for the
 * copies of one seeded repository (`useSeededRepository`): an object id names the same
 * content in every repository, and a copy only adds objects to what it was copied from, so a read
 * of an object another copy ran is git's answer in this one too. Every test's copy read its
 * template's tree again, a third of the git processes left in a submit test; each copy has a
 * workspace (and a memory) of its own. A copy asks for an object only once it holds it (it wrote
 * it, or read its id from one it holds), except for what `merge-tree --write-tree` writes: that
 * one stays an answer of its own repository.
 */
export function repeatsAnswered(runner: GitRunner, across?: Map<string, GitRunResult>): GitRunner {
  const own = new Map<string, GitRunResult>();
  return {
    run: async (binary, gitDir, args, options) => {
      if (across === undefined && WORKSPACE_ANSWERS.has(args[0] ?? "")) {
        return runner.run(binary, gitDir, args, options);
      }
      const shared = across !== undefined && args[0] !== "merge-tree";
      const answers = shared ? across : own;
      const key = answerKey(binary, shared ? undefined : gitDir, args, options?.input);
      const known = key === undefined ? undefined : answers.get(key);
      if (known !== undefined) return { ...known, stdout: Buffer.from(known.stdout) };
      const result = await runner.run(binary, gitDir, args, options);
      const missing = args[0] === "cat-file" && / missing$/m.test(result.stdout.toString("utf8"));
      if (key !== undefined && result.exitCode === 0 && !missing) {
        answers.set(key, { ...result, stdout: Buffer.from(result.stdout) });
      }
      return result;
    },
    start: (binary, gitDir, args, options) => runner.start(binary, gitDir, args, options),
  };
}

/**
 * Commands that never move a ref. Writing an object (`hash-object`, `commit-tree`, `mktree`)
 * leaves every ref where it is, so a listing of refs stays valid.
 */
const REF_KEEPING = new Set([
  "cat-file",
  "commit-tree",
  "diff-tree",
  "for-each-ref",
  "hash-object",
  "log",
  "ls-tree",
  "merge-base",
  "merge-tree",
  "mktree",
  "rev-list",
  "rev-parse",
  "version",
]);

/** The listing `GitWorkspace` reads refs with (its `REF_FORMAT`): name, object, type, peeled. */
const LISTING =
  "--format=%(refname)%00%(objectname)%00%(objecttype)%00%(*objectname)%00%(*objecttype)";
/** A `for-each-ref` pattern that matches by prefix, no glob. */
const LITERAL_PATTERN = /^[^*?[\\]+$/;

interface RefLine {
  readonly object: string;
  readonly type: string;
  readonly peeled: string;
  readonly peeledType: string;
}
/** What {@link refsFollowed} knows of one repository. */
interface FollowedRepository {
  /** Every ref of the repository, while it is known. */
  refs: Promise<Map<string, RefLine>> | undefined;
  /** Object ids known to be commits: listed as one, or written by `commit-tree`. */
  readonly commits: Set<string>;
  /**
   * Annotated tags known to point at a commit, by the tag object's id: listed as one, or written
   * by `mktag` (a snapshot, `GitWorkspace.createTag`).
   */
  readonly tags: Map<string, string>;
  /** The branch `HEAD` names (`symbolic-ref -q HEAD`), while it is known. */
  head: GitRunResult | undefined;
}
/**
 * What forgets the listings that each {@link refsFollowed} runner keeps of a repository, by the
 * repository's full path: {@link refsMovedOutside} calls them.
 */
const followers = new Map<string, Set<() => void>>();

/**
 * Forgets every ref listing that a {@link refsFollowed} runner keeps of `gitDir`: for a write that
 * did not go through that runner (`writeCommits` calls it), whose ref moves it cannot follow.
 */
export function refsMovedOutside(gitDir: string): void {
  for (const forget of followers.get(resolve(gitDir)) ?? []) forget();
}

/** One ref move of an `update-ref` git ran without failing: `object` null deletes the ref. */
type RefMove = { readonly ref: string; readonly object: string | null };

/**
 * `runner`, but answering `GitWorkspace`'s ref listings (`for-each-ref` of its format) from one
 * listing of every ref, which it keeps up to date across the ref moves of the `update-ref`s it
 * runs. Every ref name the service resolves runs one, and each submit moves refs:
 * 25 of the 71 git processes of a persona batch, where a listing was only kept until a ref moved.
 * For a repository that only `runner` writes, e.g. the private one of
 * `createPersonaRuntime({ gitRunner })`, or a test's copy (`useSeededRepository`'s `followRefs`)
 * whose other writes go through `writeCommits`: it calls {@link refsMovedOutside}. A ref moved by
 * any other process stays unseen.
 *
 * It follows `update-ref <ref> <new> <old>`, `update-ref -d <ref> <old>` and `update-ref --stdin`
 * (`update`, `create`, `delete`, `verify`) to an object it knows as a commit, or as an annotated
 * tag of one (listed, or written by `mktag`: a snapshot); any other command
 * that may move a ref ({@link REF_KEEPING} lists those that never do), a failed one or a move to
 * another object forgets the listing, and a listing that overlapped a move is not kept. A listing
 * with a glob pattern or another format, or one while a move runs, goes to `runner`. The branch
 * `HEAD` names (`symbolic-ref -q HEAD`, which `deleteBranch` asks) is kept as the listing is: until
 * a command that may move a ref forgets it. A `start`ed
 * process outside {@link REF_KEEPING} (`mktree --batch` is in it) turns the memory off for good.
 */
export function refsFollowed(runner: GitRunner): GitRunner {
  const repositories = new Map<string, FollowedRepository>();
  let generation = 0,
    moving = 0,
    started = 0,
    off = false;
  const repository = (binary: string, gitDir: string | undefined) => {
    const key = JSON.stringify([binary, gitDir]);
    let known = repositories.get(key);
    if (!known) {
      known = { refs: undefined, commits: new Set(), tags: new Map(), head: undefined };
      repositories.set(key, known);
      if (gitDir !== undefined) {
        const path = resolve(gitDir);
        const forgets = followers.get(path) ?? new Set();
        forgets.add(forget);
        followers.set(path, forgets);
      }
    }
    return known;
  };
  const forget = () => {
    generation++;
    for (const known of repositories.values()) {
      known.refs = undefined;
      known.head = undefined;
    }
  };
  /** Every ref, listed once (`for-each-ref` without a pattern) and kept unless a move overlapped. */
  const allRefs = (binary: string, gitDir: string | undefined, known: FollowedRepository) => {
    if (known.refs) return known.refs;
    const before = generation;
    const listed = runner.run(binary, gitDir, ["for-each-ref", LISTING]).then((result) => {
      if (result.exitCode !== 0) throw new Error(`git for-each-ref failed: ${result.stderr}`);
      const refs = new Map<string, RefLine>();
      for (const line of result.stdout.toString("utf8").split("\n")) {
        if (line === "") continue;
        const [ref = "", object = "", type = "", peeled = "", peeledType = ""] = line.split("\0");
        refs.set(ref, { object, type, peeled, peeledType });
        if (type === "commit") known.commits.add(object);
        else if (type === "tag" && peeledType === "commit") known.tags.set(object, peeled);
      }
      return refs;
    });
    known.refs = listed;
    const drop = () => {
      if (known.refs === listed) known.refs = undefined;
    };
    listed.then(() => {
      if (generation !== before) drop();
    }, drop);
    return listed;
  };
  const listing = (refs: Map<string, RefLine>, patterns: readonly string[]): GitRunResult => {
    const matches = (ref: string) =>
      patterns.length === 0 ||
      patterns.some(
        (pattern) =>
          ref === pattern ||
          (ref.startsWith(pattern) && (pattern.endsWith("/") || ref[pattern.length] === "/")),
      );
    const lines = [...refs]
      .filter(([ref]) => matches(ref))
      .sort(([a], [b]) => Buffer.compare(Buffer.from(a), Buffer.from(b)))
      .map(
        ([ref, line]) =>
          `${ref}\0${line.object}\0${line.type}\0${line.peeled}\0${line.peeledType}\n`,
      );
    return { stdout: Buffer.from(lines.join("")), stderr: "", exitCode: 0 };
  };
  /** The ref moves of an `update-ref`, or `undefined` for one this helper does not follow. */
  const movesOf = (
    args: readonly string[],
    input: string | Uint8Array | undefined,
  ): RefMove[] | undefined => {
    const [, first, second, third, ...more] = args;
    if (more.length > 0 || first === undefined) return undefined;
    if (first === "--stdin") {
      if (third !== undefined || second !== undefined || input === undefined) return undefined;
      const moves: RefMove[] = [];
      const text = typeof input === "string" ? input : Buffer.from(input).toString("utf8");
      for (const line of text.split("\n")) {
        if (line === "") continue;
        const [verb, ref, object] = line.split(" ");
        if (ref === undefined) return undefined;
        if (verb === "update" || verb === "create") {
          if (object === undefined || !OBJECT_ID.test(object)) return undefined;
          moves.push({ ref, object });
        } else if (verb === "delete") moves.push({ ref, object: null });
        else if (verb !== "verify") return undefined;
      }
      return moves;
    }
    if (first === "-d") return second === undefined ? undefined : [{ ref: second, object: null }];
    if (first.startsWith("-") || second === undefined || !OBJECT_ID.test(second)) return undefined;
    return [{ ref: first, object: second }];
  };
  const move = async (
    binary: string,
    gitDir: string | undefined,
    args: readonly string[],
    options: Parameters<GitRunner["run"]>[3],
  ): Promise<GitRunResult> => {
    const known = repository(binary, gitDir);
    const moves = args[0] === "update-ref" ? movesOf(args, options?.input) : undefined;
    const refs = known.refs,
      mine = ++started,
      alone = moving === 0;
    moving++;
    generation++;
    if (moves === undefined) forget();
    try {
      const result = await runner.run(binary, gitDir, args, options);
      const current =
        result.exitCode === 0 &&
        moves?.every(
          ({ object }) => object === null || known.commits.has(object) || known.tags.has(object),
        )
          ? await refs?.catch(() => undefined)
          : undefined;
      // Another command that may move a ref ran beside this one: its moves are not followed.
      if (current === undefined || moves === undefined || !alone || started !== mine) forget();
      else {
        // Moved in the listing in place: the next listing reads it, no git process.
        for (const { ref, object } of moves) {
          const tagged = object === null ? undefined : known.tags.get(object);
          if (object === null) current.delete(ref);
          else if (tagged !== undefined)
            current.set(ref, { object, type: "tag", peeled: tagged, peeledType: "commit" });
          else current.set(ref, { object, type: "commit", peeled: "", peeledType: "" });
        }
        known.refs = Promise.resolve(current);
      }
      return result;
    } finally {
      moving--;
    }
  };
  return {
    run: async (binary, gitDir, args, options) => {
      const command = args[0] ?? "";
      const extra = options !== undefined && Object.keys(options).some((k) => k !== "allowFailure");
      if (command === "commit-tree") {
        const result = await runner.run(binary, gitDir, args, options);
        const id = result.stdout.toString("utf8").trim();
        if (result.exitCode === 0 && OBJECT_ID.test(id)) repository(binary, gitDir).commits.add(id);
        return result;
      }
      if (command === "mktag") {
        // Writes a tag object and moves no ref; one on a commit is followed like a commit.
        const result = await runner.run(binary, gitDir, args, options);
        const id = result.stdout.toString("utf8").trim();
        const input = options?.input;
        const text = typeof input === "string" ? input : Buffer.from(input ?? "").toString("utf8");
        const target = /^object ([0-9a-f]{40}(?:[0-9a-f]{24})?)\ntype commit\n/.exec(text)?.[1];
        if (result.exitCode === 0 && OBJECT_ID.test(id) && target !== undefined)
          repository(binary, gitDir).tags.set(id, target);
        return result;
      }
      if (command !== "for-each-ref") {
        // `symbolic-ref -q HEAD` only reads the branch HEAD names (`deleteBranch` asks).
        const reading = command === "symbolic-ref" && args.length === 3 && args[1] === "-q";
        if (reading && args[2] === "HEAD" && !extra && !off && moving === 0) {
          // Only a `symbolic-ref` that writes moves HEAD, and it forgets this answer.
          const known = repository(binary, gitDir);
          const kept = known.head;
          if (kept !== undefined) return { ...kept, stdout: Buffer.from(kept.stdout) };
          const before = generation;
          const result = await runner.run(binary, gitDir, args, options);
          if (result.exitCode === 0 && generation === before) {
            known.head = { ...result, stdout: Buffer.from(result.stdout) };
          }
          return result;
        }
        if (REF_KEEPING.has(command) || reading) return runner.run(binary, gitDir, args, options);
        return move(binary, gitDir, args, options);
      }
      const patterns = args.slice(2);
      if (
        off ||
        moving > 0 ||
        options !== undefined ||
        args[1] !== LISTING ||
        !patterns.every((pattern) => LITERAL_PATTERN.test(pattern))
      )
        return runner.run(binary, gitDir, args, options);
      return listing(await allRefs(binary, gitDir, repository(binary, gitDir)), patterns);
    },
    start: (binary, gitDir, args, options) => {
      if (!REF_KEEPING.has(args[0] ?? "")) {
        off = true;
        forget();
      }
      return runner.start(binary, gitDir, args, options);
    },
  };
}

/** The key of a call whose answer {@link repeatsAnswered} may keep, else `undefined`. */
function answerKey(
  binary: string,
  gitDir: string | undefined,
  args: readonly string[],
  input: string | Uint8Array | undefined,
): string | undefined {
  const [command, ...rest] = args;
  // The binary's version, which every app's startup checks: the same in every repository.
  if (command === "version" && rest.length === 0 && input === undefined) {
    return JSON.stringify([binary, null, args]);
  }
  if (command === undefined || !OBJECT_READS.has(command)) return undefined;
  const named = (arg: string) =>
    OBJECT_ID.test(arg) ||
    ((command === "log" || command === "rev-list") && OBJECT_RANGE.test(arg));
  if (rest.some((arg) => !arg.startsWith("-") && !named(arg))) return undefined;
  if ((command === "log" || command === "rev-list") && rest.some(readsRefs)) return undefined;
  const text =
    input === undefined ? "" : typeof input === "string" ? input : Buffer.from(input).toString();
  if (!text.split("\n").every((line) => line === "" || OBJECT_ID.test(line))) return undefined;
  return JSON.stringify([binary, gitDir, args, text]);
}

function removeRepository(path: string): Promise<void> {
  return rm(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
