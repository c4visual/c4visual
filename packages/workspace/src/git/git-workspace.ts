import { lstat, mkdtemp, readdir, realpath, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve as resolvePath, sep } from "node:path";
import { mapLimit } from "../concurrency";
import { GitCommandError, WorkspaceError } from "../errors";
import {
  type ContentId,
  comparePaths,
  type DocumentDescription,
  decodeText,
  describeDocument,
  type FileSet,
  isDocumentFile,
  isLargeDocument,
  isWorkspaceFile,
  LARGE_DOCUMENT,
  MAX_DOCUMENT_FILE_BYTES,
  toFileSet,
  toLf,
  type WorkspaceDocument,
} from "../file-set";
import { isNormalizedWorkspacePath, normalizeWorkspacePath } from "../paths";
import {
  mayMoveWholeFile,
  parseMergeTree,
  parseRenames,
  pathsBelow,
  type RenamedPath,
  withUnstagedConflicts,
  withWholeFileConflicts,
} from "./merge-tree";
import {
  checkMirrorUrl,
  DEFAULT_MIRROR_USERNAME,
  limitMirrorMessage,
  MIRROR_PUSH_TIMEOUT_MS,
  MIRROR_REF_PATTERNS,
  MIRROR_REFSPECS,
  type MirroredRef,
  type MirrorPushRequest,
  type MirrorPushResult,
  mirrorEnvironment,
  mirrorPushArgs,
  mirrorSecrets,
  sanitizeMirrorText,
} from "./mirror";
import { DEFAULT_OBJECT_CACHE_BYTES, ObjectCache } from "./object-cache";
import {
  type DiffTreeEntry,
  formatIdent,
  type GitObject,
  identEnv,
  type ListedEntry,
  parseCatFileBatch,
  parseCommit,
  parseDiffTree,
  parseDiffTreeEntries,
  parseRefHeads,
  parseRefs,
  parseSizedTreeListing,
  parseTag,
  parseTreeListing,
  REF_FORMAT,
  REF_HEAD_FORMAT,
  type RefRecord,
  toGitIdent,
  toGitMessage,
} from "./objects";
import { checkQuarantine, type QuarantineLocation, type QuarantineReader } from "./quarantine";
import {
  archiveRef,
  assertObjectId,
  checkRefName,
  DEMO,
  demoRef,
  emptyTreeId,
  HEADS,
  isObjectId,
  qualifyRef,
  REMOTES,
  TAGS,
  zeroId,
} from "./refs";
import {
  type GitProcess,
  type GitRunner,
  type GitRunOptions,
  type GitRunResult,
  type GitStartOptions,
  type GitStream,
  processGitRunner,
  runGitWithDeadline,
  streamGit,
} from "./run-git";
import { type GitServiceRequest, serviceArgs, serviceEnvironment } from "./service";
import { editTree, type TreeEdit, type WriteTree } from "./tree-edit";
import type {
  ArchiveBranchResult,
  ArchiveRefInfo,
  BranchInfo,
  ChangedEntry,
  ChangedPath,
  CommitInfo,
  CommitMergeRequest,
  CommitRequest,
  CommitResult,
  CreateBranchResult,
  CreateDemoRefsResult,
  CreateRefResult,
  CreateTagRequest,
  CreateTagResult,
  DeleteBranchResult,
  DemoRefInfo,
  FastForwardBranchResult,
  FileChanges,
  GitVersion,
  MergeConflict,
  MergeResolution,
  MergeStage,
  MergeTreeOptions,
  MergeTreeResult,
  PathCommit,
  RefConflict,
  RefHead,
  RefTarget,
  RemoteBranchInfo,
  TagInfo,
  TrailerCommit,
  WorkspaceFileInfo,
  WriteCommitRequest,
  WrittenCommit,
} from "./types";
import { parseGitVersion, supportsMergeTree } from "./version";

export interface GitWorkspaceOptions {
  /** git executable; default `git` from `PATH`. Needs git ≥ 2.38 (`mergeTree` checks it). */
  readonly gitBinary?: string;
  /** Starts the git processes; default `processGitRunner`. Wrap it to observe them (tests). */
  readonly runner?: GitRunner;
  /**
   * The bound, in bytes, of the workspace's memory of reads by full object id: objects
   * (`cat-file --batch`), tree listings (`ls-tree`), diffs (`diff-tree`) and merge bases of
   * objects named by their full ids, which never change. Default
   * {@link DEFAULT_OBJECT_CACHE_BYTES} (16 MiB); `0` keeps nothing.
   */
  readonly objectCacheBytes?: number;
}

/** The `objectCacheBytes` of `options`, or the default. */
function cacheBytesOf(options: GitWorkspaceOptions): number {
  return options.objectCacheBytes ?? DEFAULT_OBJECT_CACHE_BYTES;
}

/**
 * What a workspace knows of an object without its content: a commit (a ref listing named
 * it, `merge-base` answered it, or the workspace wrote it) or a tree (`merge-tree` wrote it).
 */
const KNOWN = { known: true } as const;

/**
 * What a workspace remembers of a read by full object id: an object, a git answer, or that an
 * object is a commit or a tree ({@link KNOWN}).
 */
type Remembered = GitObject | GitRunResult | DocumentDescription | typeof KNOWN;

/**
 * `prefix` if it is a full ref name with a trailing `/` (`refs/heads/`), else `invalid-ref`: a
 * valid ref name without its slash, so no glob character reaches `for-each-ref`.
 */
function checkRefPrefix(prefix: string): string {
  if (!prefix.endsWith("/") || !prefix.startsWith("refs/")) {
    throw new WorkspaceError("invalid-ref", `Invalid ref prefix ${JSON.stringify(prefix)}`, {
      ref: prefix,
      reason: "prefix",
    });
  }
  checkRefName(prefix.slice(0, -1));
  return prefix;
}

/** Keeps a git answer of exit status 0. */
const SUCCEEDED = (result: GitRunResult): boolean => result.exitCode === 0;

/** An input line of `cat-file --batch-check`: a full object id, or `<id>:<path>`. */
const OBJECT_LINE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})(?::.*)?$/;

/**
 * Whether `git <args>` with `input` names every object by its full id, so its answer
 * cannot change: after the options and the command, each argument before `--` is an option or a
 * full id (paths after `--` lie in those objects), and each input line starts with one. A second
 * line of defence: `readById`'s callers pass ids they checked or got from git.
 */
function namesObjectsOnly(args: readonly string[], input: string): boolean {
  const command = args.findIndex((arg) => !arg.startsWith("-"));
  if (command === -1) return false;
  for (const arg of args.slice(command + 1)) {
    if (arg === "--") break;
    if (!arg.startsWith("-") && !isObjectId(arg)) return false;
  }
  return input.split("\n").every((line) => line === "" || OBJECT_LINE.test(line));
}

export interface OpenOptions extends GitWorkspaceOptions {
  /**
   * Also open a non-bare repository (a clone): `gitDir` may then be its git directory
   * (`.git`) or the top level of its working tree. Only the git directory is used: reads work as
   * on a bare repository, and the working tree and index are never read or updated (a commit to
   * the checked-out branch would leave them behind; the CLI's `--ref` only reads).
   */
  readonly nonBare?: boolean;
}

/** The repository a folder belongs to: `GitWorkspace.openFolder`. */
export interface OpenedFolder {
  /** The repository, as `open` with `nonBare` opens it. */
  readonly workspace: GitWorkspace;
  /**
   * The folder's path in the repository's trees (POSIX, normalized, in the file system's letter
   * case), `""` for a bare repository, a git directory or the top level of a working tree. Pass
   * it to `readFiles` and `listFiles` as `folder`.
   */
  readonly folder: string;
  /** The top level of the working tree the folder lies in; absent when `folder` is `""`. */
  readonly topLevel?: string;
}

/** The part of a commit's tree `readFiles` and `listFiles` read. */
export interface FolderOptions {
  /**
   * A folder of the tree (a normalized workspace path, `examples/muster-fertigung`): only its
   * files are read, by their paths in it. Absent or `""`: the whole tree. A tree without
   * a folder there (none, or a file) throws `not-found` with `details.path`.
   */
  readonly folder?: string;
}

export interface InitOptions extends GitWorkspaceOptions {
  /** Branch `HEAD` points to; default `main`. */
  readonly initialBranch?: string;
}

/** Temp files written in parallel before `git hash-object` reads them. */
const TEMP_FILE_CONCURRENCY = 16;

/** A git trailer token as the app writes them (`C4visual-Proposal`). */
const TRAILER_KEY = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

// biome-ignore lint/suspicious/noControlCharactersInRegex: a revision never holds one
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;

/** The value of a settled promise, or its rejection thrown. */
function settledValue<T>(result: PromiseSettledResult<T>): T {
  if (result.status === "rejected") throw result.reason;
  return result.value;
}

/** `text` as a literal in a POSIX extended regular expression (`git log -E --grep`). */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** A path `readFile` answers: a normalized one of a workspace file or of a document's text. */
function isReadableFile(path: string): boolean {
  return (isWorkspaceFile(path) || isDocumentFile(path)) && isNormalizedWorkspacePath(path);
}

/**
 * The workspace files of an `ls-tree` listing (`c4visual.json`, `*.c4v`, `*.bpmn`; blobs, no
 * symlinks): what `readFiles` reads. Throws `invalid-path` for one with an unsupported name, a
 * path that is not valid UTF-8 included (`rawPath`: its text names no file, and two such paths
 * may share one).
 */
function workspaceEntries<T extends ListedEntry>(listing: readonly T[]): T[] {
  const files = listing.filter(
    (entry) => entry.type === "blob" && entry.mode !== "120000" && isWorkspaceFile(entry.path),
  );
  for (const file of files) {
    if (file.rawPath !== undefined || !isNormalizedWorkspacePath(file.path)) {
      throw new WorkspaceError("invalid-path", `Unsupported file name: ${file.path}`, {
        path: file.path,
        reason: "unsupported-name",
      });
    }
  }
  return files;
}

/**
 * The texts of documents in an `ls-tree` listing (`isDocumentFile`; blobs, no symlinks), each path
 * once: what `readDocuments` lists. Never throws: whatever a file is called, the model is read
 * without it (ADR-0049). A name that is not valid UTF-8 keeps its lossy text (U+FFFD).
 */
function documentEntries<T extends ListedEntry>(listing: readonly T[]): T[] {
  const byPath = new Map<string, T>();
  for (const entry of listing) {
    if (entry.type !== "blob" || entry.mode === "120000" || !isDocumentFile(entry.path)) continue;
    if (!byPath.has(entry.path)) byPath.set(entry.path, entry);
  }
  return [...byPath.values()].sort((a, b) => comparePaths(a.path, b.path));
}

/** `items` in their order, in batches of at most `DOCUMENT_BATCH_BYTES`; a larger one stands alone. */
function* batchesBySize<T>(items: Iterable<T>, sizeOf: (item: T) => number): Generator<T[]> {
  let batch: T[] = [];
  let bytes = 0;
  for (const item of items) {
    const size = sizeOf(item);
    if (batch.length > 0 && bytes + size > DOCUMENT_BATCH_BYTES) {
      yield batch;
      batch = [];
      bytes = 0;
    }
    batch.push(item);
    bytes += size;
  }
  if (batch.length > 0) yield batch;
}

function textOrNull(content: Buffer, path: string): string | null {
  try {
    return decodeText(content, path);
  } catch (error) {
    if (error instanceof WorkspaceError && error.code === "invalid-encoding") return null;
    throw error;
  }
}

const PATH_COMMIT_FORMAT = "--format=%H%x1f%P%x1f%an%x1f%ae%x1f%aI";

function literalPaths(paths: readonly string[]): string[] {
  return paths.map((path) => {
    if (path.startsWith("-") || path.includes("\0")) throw new RangeError(`Not a path: ${path}`);
    return `:(literal)${path}`;
  });
}

/** The commits git printed in {@link PATH_COMMIT_FORMAT}. */
function pathCommits(output: Buffer, separator: string): PathCommit[] {
  const commits: PathCommit[] = [];
  for (const record of output.toString("utf8").split(separator)) {
    const [commit, parents, name, email, date] = record.trim().split("\x1f");
    if (commit === undefined || !isObjectId(commit)) continue;
    const all = (parents ?? "").split(" ").filter(isObjectId);
    commits.push({
      commit,
      parent: all[0] ?? null,
      parents: all,
      author: { name: name ?? "", email: email ?? "" },
      date: date ?? "",
    });
  }
  return commits;
}

/** The bytes of document blobs one `cat-file --batch` reads at most, one blob aside. */
const DOCUMENT_BATCH_BYTES = 8 * 1024 * 1024;

/**
 * The company workspace in a bare git repository (ADR-0004). Never uses a working tree or an
 * index: reads with `ls-tree`/`cat-file`, writes with `hash-object`, `mktree`, `commit-tree` and
 * `update-ref <ref> <new> <old>` as compare-and-swap.
 *
 * A `rev` is a full commit id, a full ref name (`refs/heads/main`, `refs/archive/proposal/7`), or
 * a short name, which is looked up as a branch first and then as a tag. Abbreviated ids and
 * revision syntax (`main~1`) are not accepted, except by `resolveRevision`.
 */
export class GitWorkspace {
  /** Absolute path of the git directory: the bare repository, or a clone's `.git` (`nonBare`). */
  readonly gitDir: string;
  private readonly binary: string;
  private readonly runner: GitRunner;
  /** The version check of `mergeTree`, run once per workspace (again after a failure). */
  private mergeTreeSupport: Promise<void> | null = null;
  private readonly cacheBytes: number;
  /**
   * Reads by full object id, answered once: `object\0<id>` holds an object of
   * `cat-file --batch`, `git\0<args and input>` a git answer. Refs move, so nothing read by a ref
   * name is kept, and neither is a missing object (a later write may add it).
   */
  private readonly remembered: ObjectCache<Remembered>;
  /**
   * The objects one `cat-file --batch` is reading now, by id: a concurrent read of the
   * same object waits for that process instead of starting another.
   */
  private readonly readingObjects = new Map<string, Promise<GitObject | undefined>>();
  /** The reads by full object id running now, by the key of {@link remembered}. */
  private readonly asking = new Map<string, Promise<GitRunResult>>();

  private constructor(gitDir: string, binary: string, runner: GitRunner, cacheBytes: number) {
    this.gitDir = gitDir;
    this.binary = binary;
    this.runner = runner;
    this.cacheBytes = cacheBytes;
    this.remembered = new ObjectCache(cacheBytes);
  }

  /**
   * Opens an existing bare repository; with `nonBare`, also a clone's git directory or the top
   * level of its working tree (`locate`). Anything else throws `not-a-repository`; a folder inside
   * a working tree with `details.topLevel` and `details.folder` (`openFolder` opens it).
   */
  static async open(gitDir: string, options: OpenOptions = {}): Promise<GitWorkspace> {
    const dir = resolvePath(gitDir);
    const binary = options.gitBinary ?? "git";
    const runner = options.runner ?? processGitRunner;
    if (options.nonBare === true) {
      const located = await GitWorkspace.locate(dir, binary, runner, cacheBytesOf(options));
      if (located.topLevel !== undefined) {
        throw new WorkspaceError("not-a-repository", `Not a git repository: ${dir}`, {
          path: dir,
          topLevel: located.topLevel,
          folder: located.folder,
        });
      }
      return located.workspace;
    }
    const result = await runner.run(binary, dir, ["rev-parse", "--is-bare-repository"], {
      allowFailure: true,
    });
    if (result.exitCode !== 0 || result.stdout.toString("utf8").trim() !== "true") {
      throw new WorkspaceError("not-a-repository", `Not a bare git repository: ${dir}`, {
        path: dir,
      });
    }
    return new GitWorkspace(dir, binary, runner, cacheBytesOf(options));
  }

  /**
   * Opens the repository the folder `dir` belongs to (the CLI's `--ref`): what `open`
   * with `nonBare` opens (`folder` `""`), or the clone whose working tree `dir` lies in, with
   * `dir`'s path in its trees as `folder`; read it with `readFiles(rev, { folder })`. The working
   * tree and index are never read. Throws `not-found` for a missing directory and
   * `not-a-repository` for anything else.
   */
  static async openFolder(dir: string, options: GitWorkspaceOptions = {}): Promise<OpenedFolder> {
    const binary = options.gitBinary ?? "git";
    const runner = options.runner ?? processGitRunner;
    return GitWorkspace.locate(resolvePath(dir), binary, runner, cacheBytesOf(options));
  }

  /**
   * `open` with `nonBare` and `openFolder`: `rev-parse --absolute-git-dir` with `--git-dir=<dir>`
   * (a bare repository or a clone's `.git`), then with `--git-dir=<dir>/.git` (the top level of a
   * clone; git follows the `.git` file of a linked worktree there). For a folder inside a working
   * tree, then the same with `--git-dir=<ancestor>/.git` for each ancestor of `dir`'s real path
   * that has a `.git` entry, nearest first: the first that is a git directory is the top level,
   * and the way down from it is `folder` (in the file system's letter case, which the real path
   * has). An explicit `--git-dir` skips git's repository discovery and with it the ownership
   * check, which would ignore `safe.directory` here (`gitEnvironment` reads no global config): a
   * CI container user who does not own the checkout can open it, as every later read with
   * `--git-dir` can. A folder inside a git directory (a `.git` segment) is no folder of a tree.
   * Throws `not-found` for a missing directory, `not-a-repository` otherwise.
   */
  private static async locate(
    dir: string,
    binary: string,
    runner: GitRunner,
    cacheBytes: number,
  ): Promise<OpenedFolder> {
    const info = await stat(dir).catch(() => null);
    if (info === null) throw new WorkspaceError("not-found", `No directory ${dir}`, { path: dir });
    const notRepository = () =>
      new WorkspaceError("not-a-repository", `Not a git repository: ${dir}`, { path: dir });
    if (!info.isDirectory()) throw notRepository();
    const gitDirOf = async (candidate: string): Promise<string | null> => {
      const result = await runner.run(binary, candidate, ["rev-parse", "--absolute-git-dir"], {
        allowFailure: true,
      });
      const gitDir = result.stdout.toString("utf8").trim();
      return result.exitCode === 0 && gitDir !== "" ? resolvePath(gitDir) : null;
    };
    for (const candidate of [dir, join(dir, ".git")]) {
      const gitDir = await gitDirOf(candidate);
      if (gitDir !== null) {
        return { workspace: new GitWorkspace(gitDir, binary, runner, cacheBytes), folder: "" };
      }
    }
    const real = await realpath(dir);
    for (let child = real, parent = dirname(real); parent !== child; ) {
      const dotGit = join(parent, ".git");
      if ((await lstat(dotGit).catch(() => null)) !== null) {
        const gitDir = await gitDirOf(dotGit);
        if (gitDir !== null) {
          const folder = relative(parent, real).split(sep).join("/");
          if (!isNormalizedWorkspacePath(folder)) throw notRepository();
          const workspace = new GitWorkspace(gitDir, binary, runner, cacheBytes);
          return { workspace, folder, topLevel: parent };
        }
      }
      child = parent;
      parent = dirname(parent);
    }
    throw notRepository();
  }

  /**
   * Creates a bare repository (`git init --bare`) whose `HEAD` names `initialBranch` and returns
   * it. One git process: `open`'s check (`rev-parse --is-bare-repository`) would only start a
   * second one for the repository `git init --bare` just made. `init` expects a missing or
   * empty directory (as `openRepository` guarantees); unlike `open`, it does not verify the result.
   */
  static async init(gitDir: string, options: InitOptions = {}): Promise<GitWorkspace> {
    const dir = resolvePath(gitDir);
    const binary = options.gitBinary ?? "git";
    const runner = options.runner ?? processGitRunner;
    const branch = qualifyRef(options.initialBranch ?? "main", HEADS).slice(HEADS.length);
    await runner.run(binary, undefined, [
      "init",
      "--bare",
      "--quiet",
      `--initial-branch=${branch}`,
      "--",
      dir,
    ]);
    return new GitWorkspace(dir, binary, runner, cacheBytesOf(options));
  }

  // ---------------------------------------------------------------- reading

  /** Commit id that `rev` points to (annotated tags are peeled), or `null` if there is none. */
  async resolve(rev: string): Promise<string | null> {
    const [commit] = await this.resolveAll([rev]);
    return commit ?? null;
  }

  /**
   * The commit each of `revs` points to, in order, as {@link resolve} finds it, or `null`:
   * one `for-each-ref` for all ref names, one `cat-file --batch` for the object ids it does not
   * know yet. An id it knows as a commit (one a ref listing named, a merge base, a commit it wrote,
   * or one it read before) starts no git process.
   */
  async resolveAll(revs: readonly string[]): Promise<Array<string | null>> {
    const candidates = revs.map((rev) =>
      isObjectId(rev)
        ? []
        : rev.startsWith("refs/")
          ? [checkRefName(rev)]
          : [checkRefName(qualifyRef(rev, HEADS)), qualifyRef(rev, TAGS)],
    );
    const ids = revs.filter((rev) => isObjectId(rev) && !this.knows("commit", rev));
    const names = [...new Set(candidates.flat())];
    const [objects, records] = await Promise.all([
      ids.length === 0 ? new Map<string, GitObject>() : this.readObjects(ids),
      names.length === 0 ? new Map<string, RefRecord>() : this.readRefs(names),
    ]);
    return revs.map((rev, index) => {
      if (isObjectId(rev)) {
        return this.knows("commit", rev) || objects.get(rev)?.type === "commit" ? rev : null;
      }
      for (const candidate of candidates[index] ?? []) {
        const commit = records.get(candidate)?.commit;
        if (commit) return commit;
      }
      return null;
    });
  }

  /**
   * The commit of any revision git understands (`HEAD`, `origin/main`, `v1.2~3`, an abbreviated
   * id, …), annotated tags peeled, or `null` if there is none: one `rev-parse --verify --quiet
   * --end-of-options <rev>^{commit}`. For local tools that take a revision from a person (the
   * CLI's `--ref`); the server names refs with `resolve`, which takes only full ids and
   * full or short ref names. An empty `rev`, or one with a control character, is `null`.
   */
  async resolveRevision(rev: string): Promise<string | null> {
    if (rev === "" || CONTROL_CHARACTER.test(rev)) return null;
    const result = await this.git(
      ["rev-parse", "--verify", "--quiet", "--end-of-options", `${rev}^{commit}`],
      { allowFailure: true },
    );
    if (result.exitCode !== 0) return null;
    const commit = result.stdout.toString("utf8").trim();
    if (!isObjectId(commit)) throw this.corrupt(`rev-parse answered ${JSON.stringify(commit)}`);
    return commit;
  }

  /** Metadata of the commit `rev` points to, or `null` if there is none. */
  async readCommit(rev: string): Promise<CommitInfo | null> {
    const id = await this.resolve(rev);
    if (id === null) return null;
    const object = (await this.readObjects([id])).get(id);
    return object ? parseCommit(id, object.content) : null;
  }

  /**
   * Workspace files (`c4visual.json`, `*.c4v`, `*.bpmn`) in the tree of `rev`, sorted by path,
   * with LF line endings; with `folder`, those in that folder of the tree, by their paths in it
   * (one more git process, `folderTree`). Throws `not-found` if `rev` doesn't point to a commit,
   * and `not-found` with `details.path` if its tree has no such folder.
   */
  async readFiles(rev: string, options: FolderOptions = {}): Promise<FileSet> {
    const commit = await this.resolve(rev);
    if (commit === null) {
      throw new WorkspaceError("not-found", `No commit for ${rev}`, { rev });
    }
    const tree = await this.folderTree(commit, rev, options.folder);
    return this.readWorkspaceFiles(await this.listTreeOf(tree));
  }

  /**
   * The texts of documents in the tree of `rev` (`isDocumentFile`), sorted by path, each with its
   * content id or why it cannot be read ({@link describeBlobs}); the texts themselves are not
   * returned. Pass `contentIdOf` of `@c4visual/model`. Never throws for a document, whatever its
   * bytes, size or name. `folder` and the errors for `rev` as for `readFiles`.
   */
  async readDocuments(
    rev: string,
    contentId: ContentId,
    options: FolderOptions = {},
  ): Promise<WorkspaceDocument[]> {
    const commit = await this.resolveOrThrow(rev);
    const tree = await this.folderTree(commit, rev, options.folder);
    return this.describeDocuments(await this.listTreeOf(tree), contentId);
  }

  /** The texts of documents in the tree `tree` (a full tree id), as {@link readDocuments} lists them. */
  async readTreeDocuments(tree: string, contentId: ContentId): Promise<WorkspaceDocument[]> {
    return this.describeDocuments(await this.listTree(tree), contentId);
  }

  /** The paths of the documents' texts in the tree of `rev`, sorted; no blob is read. */
  async documentPaths(rev: string): Promise<string[]> {
    const commit = await this.resolveOrThrow(rev);
    return documentEntries(parseTreeListing(await this.listTreeOf(commit))).map(({ path }) => path);
  }

  /**
   * The texts of the documents in the tree of `rev` (`isDocumentFile`), sorted by path, one after the
   * other: decoded as `readFiles` decodes a file, `null` for one that is not UTF-8 or too large.
   * Read in batches and kept nowhere, so a workspace with many documents needs little memory.
   */
  async *documentTexts(rev: string): AsyncGenerator<{ path: string; text: string | null }> {
    const commit = await this.resolveOrThrow(rev);
    const entries = documentEntries(parseTreeListing(await this.listTreeOf(commit)));
    const sizes = await this.blobSizes(entries.map(({ oid }) => oid));
    const isReadable = (oid: string) => (sizes.get(oid) ?? 0) <= MAX_DOCUMENT_FILE_BYTES;
    // A file that is too large is not read, so it takes no room in its batch.
    const sizeOf = ({ oid }: ListedEntry) => (isReadable(oid) ? (sizes.get(oid) ?? 0) : 0);
    for (const batch of batchesBySize(entries, sizeOf)) {
      const wanted = new Set(batch.map(({ oid }) => oid).filter(isReadable));
      const objects = await this.readDocumentBlobs(wanted);
      for (const { path, oid } of batch) {
        const object = objects.get(oid);
        if (object === undefined && wanted.has(oid))
          throw this.corrupt(`missing blob ${oid} for ${path}`);
        const text = object === undefined ? null : textOrNull(object.content, path);
        yield { path, text: text === null || isLargeDocument(text) ? null : text };
      }
    }
  }

  /** The blobs `oids`, from one `cat-file --batch`, without a place in the memory of objects. */
  private async readDocumentBlobs(oids: ReadonlySet<string>): Promise<Map<string, GitObject>> {
    if (oids.size === 0) return new Map();
    const input = `${[...oids].join("\n")}\n`;
    return parseCatFileBatch((await this.git(["cat-file", "--batch"], { input })).stdout);
  }

  /**
   * Where the `.md` files of `commits` (full ids) match `pattern` (a POSIX extended regular
   * expression, in any letter case), from `git grep`: each path with each text matched, once. Any
   * `.md` file and any bytes, also a document that cannot be read as one.
   */
  async searchMarkdown(
    commits: Iterable<string>,
    pattern: string,
  ): Promise<{ readonly path: string; readonly match: string }[]> {
    const ids = [...new Set(commits)].map((id) => assertObjectId(id, "commit"));
    const found = new Map<string, { path: string; match: string }>();
    // In parts: a command line holds a limited number of ids.
    for (let at = 0; at < ids.length; at += 200) {
      const result = await this.git(
        [
          "grep",
          "--text",
          "-z",
          "-o",
          "-i",
          "-E",
          "-e",
          pattern,
          ...ids.slice(at, at + 200),
          "--",
          "*.md",
        ],
        { allowFailure: true },
      );
      // 1: no match.
      if (result.exitCode > 1 || result.exitCode < 0)
        throw this.corrupt(`git grep failed: ${result.stderr.trim()}`);
      const output = result.stdout.toString("utf8");
      for (let start = 0; start < output.length; ) {
        const name = output.indexOf("\0", start);
        const end = output.indexOf("\n", name);
        if (name === -1 || end === -1) throw this.corrupt("git grep wrote an unknown answer");
        const path = output.slice(output.indexOf(":", start) + 1, name);
        const match = output.slice(name + 1, end);
        found.set(`${path}\0${match}`, { path, match });
        start = end + 1;
      }
    }
    return [...found.values()];
  }

  private async describeDocuments(
    lsTree: Buffer,
    contentId: ContentId,
  ): Promise<WorkspaceDocument[]> {
    const entries = documentEntries(parseTreeListing(lsTree));
    const known = await this.describeBlobs(
      entries.map((entry) => entry.oid),
      contentId,
    );
    return entries.map(({ path, oid }) => {
      const description = known.get(oid);
      if (description === undefined) throw this.corrupt(`missing blob ${oid} for ${path}`);
      return { path, ...description };
    });
  }

  /**
   * The content id of the text in each blob of `oids` (full ids), or why it is no readable document:
   * by id, an id without a blob is absent. A blob's id is its content id when its bytes are the
   * stored text; one with CRLF or a BOM (a push keeps both) gets the id of the stored text. Each
   * blob is read once, in batches, and only the answer is kept, so many documents never push the
   * `.c4v` files out of the memory of objects.
   */
  async describeBlobs(
    oids: Iterable<string>,
    contentId: ContentId,
  ): Promise<Map<string, DocumentDescription>> {
    const described = new Map<string, DocumentDescription>();
    const unknown: string[] = [];
    for (const id of new Set(oids)) {
      const known = this.remembered.get(`document\0${assertObjectId(id, "blob")}`);
      if (known === undefined) unknown.push(id);
      else described.set(id, known as DocumentDescription);
    }
    if (unknown.length === 0) return described;
    const keep = (id: string, description: DocumentDescription) => {
      described.set(id, description);
      this.remembered.set(`document\0${id}`, description, id.length);
    };
    const sizes = await this.blobSizes(unknown);
    const readable: string[] = [];
    for (const id of unknown) {
      const size = sizes.get(id);
      if (size === undefined) continue;
      if (size > MAX_DOCUMENT_FILE_BYTES) keep(id, LARGE_DOCUMENT);
      else readable.push(id);
    }
    for (const batch of batchesBySize(readable, (id) => sizes.get(id) ?? 0)) {
      for (const [id, object] of await this.readDocumentBlobs(new Set(batch)))
        keep(id, describeDocument(object.content, contentId, id));
    }
    return described;
  }

  /**
   * The paths and blob sizes of the workspace files in the tree of `rev`, the files `readFiles`
   * returns, and of the texts of documents (`readDocuments`), sorted by path, from one
   * `ls-tree -r -l -z`: no blob is read. `size` is the
   * stored blob's ({@link WorkspaceFileInfo}). `folder` and the errors as for `readFiles`, and
   * `invalid-path` for a workspace file with an unsupported name, as `readFiles` throws it.
   */
  async listFiles(rev: string, options: FolderOptions = {}): Promise<WorkspaceFileInfo[]> {
    const commit = await this.resolveOrThrow(rev);
    const tree = await this.folderTree(commit, rev, options.folder);
    const listing = (await this.readById(["ls-tree", "-r", "-l", "-z", tree])).stdout;
    const entries = parseSizedTreeListing(listing);
    return [...workspaceEntries(entries), ...documentEntries(entries)]
      .map((entry) => {
        if (entry.size === null) throw this.corrupt(`ls-tree gave no size for ${entry.path}`);
        return { path: entry.path, size: entry.size };
      })
      .sort((a, b) => comparePaths(a.path, b.path));
  }

  /**
   * The text of the workspace file at `path` in the tree of `rev` (UTF-8 without a BOM, LF line
   * endings, as `readFiles` decodes it), or `null` if the tree has none there: no such file, a
   * directory, a symlink, a submodule, or a path that is no normalized workspace file path
   * (`README.md`, `catalog\x.c4v`). Also the text of a document. Reads that one blob: one `ls-tree` of the path (literal
   * pathspec) and one `cat-file`. `folder` as for `readFiles`: `path` is then relative to it. Throws
   * `not-found` if `rev` doesn't point to a commit and `invalid-encoding` if the blob is not valid
   * UTF-8.
   */
  async readFile(rev: string, path: string, options: FolderOptions = {}): Promise<string | null> {
    const commit = await this.resolveOrThrow(rev);
    if (!isReadableFile(path)) return null;
    const tree = await this.folderTree(commit, rev, options.folder);
    const listing = await this.readById([
      "--literal-pathspecs",
      "ls-tree",
      "-z",
      "--full-tree",
      tree,
      "--",
      path,
    ]);
    const entries = parseTreeListing(listing.stdout);
    const entry = [...workspaceEntries(entries), ...documentEntries(entries)].find(
      (candidate) => candidate.path === path,
    );
    if (entry === undefined) return null;
    const blob = (await this.readObjects([entry.oid])).get(entry.oid);
    if (!blob) throw this.corrupt(`missing blob ${entry.oid} for ${path}`);
    return decodeText(blob.content, path);
  }

  /**
   * The texts of the workspace files at `paths` in the trees of many `commits` (full ids), by
   * `<commit>:<path>`, decoded as {@link readFile} decodes one: a file's versions along a history
   * with two git processes however many commits there are, one `cat-file --batch-check` of every
   * `<commit>:<path>` and one `cat-file --batch` of the distinct blobs. A version this read does
   * not answer is absent, and `readFile` says why (no such file, no such commit, not valid
   * UTF-8): so is a blob past `maxBytes`, the bytes of the distinct blobs read. A symlink's text is
   * the path it names (`cat-file` gives no mode). `absent` is filled with the names git knows no
   * object for: no such file, or no such commit. Throws `invalid-commit-id` for an id that is not a full one.
   */
  async readFileVersions(
    commits: Iterable<string>,
    paths: Iterable<string>,
    maxBytes: number,
    absent?: Set<string>,
  ): Promise<Map<string, string>> {
    const ids = [...new Set(commits)].map((commit) => assertObjectId(commit, "commit"));
    const files = [...new Set(paths)].filter(isReadableFile);
    const names = ids.flatMap((commit) => files.map((path) => `${commit}:${path}`));
    const versions = new Map<string, string>();
    if (names.length === 0) return versions;
    // One answer line per name, in order. Kept only when git found every one: a missing commit,
    // which a later write may add, is asked again.
    const check = await this.readById(
      ["cat-file", "--batch-check=%(objecttype) %(objectname) %(objectsize)"],
      { input: `${names.join("\n")}\n` },
      (result) => result.exitCode === 0 && !/ missing$/m.test(result.stdout.toString("utf8")),
    );
    const blobOf = new Map<string, string>();
    const wanted = new Set<string>();
    let bytes = 0;
    check.stdout
      .toString("utf8")
      .split("\n")
      .forEach((line, index) => {
        const name = names[index];
        if (name !== undefined && line === `${name} missing`) absent?.add(name);
        const [type, oid, size] = line.split(" ");
        if (name === undefined || type !== "blob" || oid === undefined) return;
        if (!wanted.has(oid)) {
          if (bytes + Number(size) > maxBytes) return;
          bytes += Number(size);
          wanted.add(oid);
        }
        blobOf.set(name, oid);
      });
    const texts = await this.readBlobs(wanted);
    for (const [name, oid] of blobOf) {
      const text = texts.get(oid);
      if (text !== undefined && text !== null) versions.set(name, text);
    }
    return versions;
  }

  /**
   * Workspace files in the tree `tree` (a full tree id, e.g. `MergeTreeResult.tree`), like
   * `readFiles`. A conflicted merge tree holds git's conflict markers. Throws `not-found` if there
   * is no such tree.
   */
  async readTree(tree: string): Promise<FileSet> {
    return this.readWorkspaceFiles(await this.listTree(tree));
  }

  /**
   * The files at `paths` in the tree `tree` (a full tree id, e.g. `MergeTreeResult.tree`), by
   * path, with their mode and blob id: any file, also outside the workspace layout (a README),
   * symlinks (mode `120000`) too. A path the tree has no file at (none, a directory, a submodule)
   * is absent. Read the texts with {@link readBlobs}. Throws `not-found` if there is no such tree.
   */
  async readTreeEntries(tree: string, paths: Iterable<string>): Promise<Map<string, MergeStage>> {
    const wanted = new Set(paths);
    const entries = new Map<string, MergeStage>();
    for (const entry of parseTreeListing(await this.listTree(tree))) {
      if (entry.type === "blob" && entry.rawPath === undefined && wanted.has(entry.path)) {
        entries.set(entry.path, { mode: entry.mode, oid: entry.oid });
      }
    }
    return entries;
  }

  /**
   * The texts of the blobs `oids` (full ids: a `MergeStage.oid`, one of
   * {@link readTreeEntries}), by id, with one `cat-file --batch`: decoded as `readFiles` decodes
   * a workspace file (UTF-8 without a BOM, LF line endings), whatever path the blob has. `null`
   * for a blob that is not valid UTF-8 (a binary file); an id without a blob (missing, a tree, a
   * submodule's commit) is absent. Throws `invalid-commit-id` for an id that is not a full one.
   */
  async readBlobs(oids: Iterable<string>): Promise<Map<string, string | null>> {
    const ids = [...new Set(oids)].map((oid) => assertObjectId(oid, "blob"));
    const texts = new Map<string, string | null>();
    for (const [oid, object] of await this.readObjects(ids)) {
      if (object.type === "blob") texts.set(oid, textOrNull(object.content, oid));
    }
    return texts;
  }

  /**
   * The sizes in bytes of the blobs `oids` (full ids, as {@link readBlobs} takes them), by id,
   * without reading their content: an object this workspace read before from memory, the rest
   * from one `cat-file --batch-check`. An id without a blob (missing, a tree, a submodule's
   * commit) is absent. Throws `invalid-commit-id` for an id that is not a full one. The server
   * checks conflict texts against a limit with it before reading them.
   */
  async blobSizes(oids: Iterable<string>): Promise<Map<string, number>> {
    const ids = [...new Set(oids)].map((oid) => assertObjectId(oid, "blob"));
    const sizes = new Map<string, number>();
    const unknown: string[] = [];
    for (const id of ids) {
      const known = this.remembered.get(`object\0${id}`) as GitObject | undefined;
      if (known === undefined) unknown.push(id);
      else if (known.type === "blob") sizes.set(id, known.content.length);
    }
    if (unknown.length === 0) return sizes;
    // Kept only when git found every object: a missing one, which a later write may add, is
    // asked again.
    const check = await this.readById(
      ["cat-file", "--batch-check=%(objectname) %(objecttype) %(objectsize)"],
      { input: `${unknown.join("\n")}\n` },
      (result) => result.exitCode === 0 && !/ missing$/m.test(result.stdout.toString("utf8")),
    );
    for (const line of check.stdout.toString("utf8").split("\n")) {
      const [id, type, size] = line.split(" ");
      if (id !== undefined && type === "blob" && size !== undefined) sizes.set(id, Number(size));
    }
    return sizes;
  }

  /**
   * What `readFiles` and `listFiles` list for `folder` of `commit`: the commit itself without a
   * folder, else the id of the folder's tree, from one `cat-file --batch-check` of
   * `<commit>:<folder>`. Throws `invalid-path` for a folder that is no normalized workspace path,
   * and `not-found` with `details.path` (and `rev` as given) if the tree has no folder there.
   */
  private async folderTree(
    commit: string,
    rev: string,
    folder: string | undefined,
  ): Promise<string> {
    if (folder === undefined || folder === "") return commit;
    if (normalizeWorkspacePath(folder) !== folder) {
      throw new WorkspaceError("invalid-path", `Folder not normalized: ${folder}`, {
        path: folder,
        reason: "not-normalized",
      });
    }
    // Kept only when it names a tree: a commit a later write adds is asked again.
    const check = await this.readById(
      ["cat-file", "--batch-check=%(objecttype) %(objectname)"],
      { input: `${commit}:${folder}\n` },
      (result) => result.exitCode === 0 && result.stdout.toString("utf8").startsWith("tree "),
    );
    const [type, id] = check.stdout.toString("utf8").trim().split(" ");
    if (type !== "tree" || id === undefined || !isObjectId(id)) {
      throw new WorkspaceError("not-found", `No folder ${folder} in ${rev}`, { rev, path: folder });
    }
    return id;
  }

  /**
   * The recursive `ls-tree -r -t -z` listing of the tree `tree`; `not-found` if there is none. A
   * tree `merge-tree` wrote needs no type check ({@link remember}).
   */
  private async listTree(tree: string): Promise<Buffer> {
    const id = assertObjectId(tree, "tree");
    if (this.knows("tree", id)) return this.listTreeOf(id);
    const check = await this.readById(
      ["cat-file", "--batch-check=%(objecttype)"],
      { input: `${id}\n` },
      (result) => result.exitCode === 0 && result.stdout.toString("utf8") === "tree\n",
    );
    if (check.stdout.toString("utf8").trim() !== "tree") {
      throw new WorkspaceError("not-found", `No tree ${id}`, { rev: id });
    }
    return this.listTreeOf(id);
  }

  /**
   * `ls-tree -r -t -z` of a commit or tree id: every file and, with `-t`, every tree on the way,
   * the listing a commit's tree edit needs (`readBase`, a merge's resolutions). The file reads list
   * the same way (they skip the trees), so a commit onto a head just read starts no `ls-tree` of
   * its own.
   */
  private async listTreeOf(id: string): Promise<Buffer> {
    return (await this.readById(["ls-tree", "-r", "-t", "-z", id])).stdout;
  }

  /** The workspace files of a recursive `ls-tree -r -z` listing, read with one `cat-file --batch`. */
  private async readWorkspaceFiles(lsTree: Buffer): Promise<FileSet> {
    const files = workspaceEntries(parseTreeListing(lsTree));
    const blobs = await this.readObjects(files.map((file) => file.oid));
    return toFileSet(
      files.map((file) => {
        const blob = blobs.get(file.oid);
        if (!blob) throw this.corrupt(`missing blob ${file.oid} for ${file.path}`);
        return [file.path, decodeText(blob.content, file.path)];
      }),
    );
  }

  /**
   * Every commit `rev` reaches, itself included, with its parents in order (one `git rev-list`); with `from` (a full
   * commit id) only those `from` does not reach. For a caller that follows a branch through its merges. Throws `not-found` if
   * `rev` is no commit.
   */
  async commitParents(
    rev: string,
    from: string | null = null,
  ): Promise<Map<string, readonly string[]>> {
    const commit = await this.resolveOrThrow(rev);
    const range = from === null ? [commit] : [commit, `^${assertObjectId(from, "from")}`];
    // By ancestry, not by date: a computer whose clock is ahead must not put a commit before what contains it.
    const listing = await this.readById(["rev-list", "--parents", "--topo-order", ...range, "--"]);
    const parents = new Map<string, readonly string[]>();
    for (const line of listing.stdout.toString("utf8").split("\n")) {
      const [id, ...rest] = line.split(" ");
      if (id !== undefined && id !== "") parents.set(id, rest);
    }
    return parents;
  }

  /**
   * Whether the repository holds the commit `id` (a full commit id) at this moment, asked of git each time: a commit no ref reaches any more goes
   * with git's own clean-up, while the other reads still remember it.
   */
  async holdsCommit(id: string): Promise<boolean> {
    const commit = assertObjectId(id, "commit");
    const { stdout } = await this.git(["cat-file", "--batch-check"], { input: `${commit}\n` });
    return stdout.toString("utf8").startsWith(`${commit} commit `);
  }

  /** All branches, sorted by name. */
  async listBranches(): Promise<BranchInfo[]> {
    const records = await this.readRefs(["refs/heads"]);
    const branches: BranchInfo[] = [];
    for (const record of records.values()) {
      if (record.commit === null) continue;
      branches.push({
        name: record.ref.slice(HEADS.length),
        ref: record.ref,
        commit: record.commit,
      });
    }
    return branches.sort((a, b) => comparePaths(a.name, b.name));
  }

  /**
   * A clone's remote-tracking branches (`refs/remotes/<remote>/<branch>`) that point to a commit,
   * sorted by remote, then branch name: one `for-each-ref`. The remote is the first path segment
   * after `refs/remotes/` (a remote whose name has a `/` reads as a shorter remote with a longer
   * branch name). A remote's `HEAD` (the symbolic `refs/remotes/origin/HEAD` of `git clone`) is
   * no branch and is left out. A bare repository usually has none.
   */
  async listRemoteBranches(): Promise<RemoteBranchInfo[]> {
    const records = await this.readRefs(["refs/remotes"]);
    const branches: RemoteBranchInfo[] = [];
    for (const record of records.values()) {
      if (record.commit === null) continue;
      const short = record.ref.slice(REMOTES.length);
      const slash = short.indexOf("/");
      if (slash <= 0 || slash === short.length - 1) continue;
      const name = short.slice(slash + 1);
      if (name === "HEAD") continue;
      branches.push({
        remote: short.slice(0, slash),
        name,
        ref: record.ref,
        commit: record.commit,
      });
    }
    return branches.sort(
      (a, b) => comparePaths(a.remote, b.remote) || comparePaths(a.name, b.name),
    );
  }

  /**
   * All tags that point to a commit (directly or through one annotated tag), sorted by name, with
   * each annotated tag's tagger and message: one `for-each-ref` and, if there is an annotated tag,
   * one `cat-file --batch` for all of them.
   */
  async listTags(): Promise<TagInfo[]> {
    const records = [...(await this.readRefs(["refs/tags"])).values()].filter(
      (record) => record.commit !== null,
    );
    const objects = await this.readObjects(
      records.filter((record) => record.type === "tag").map((record) => record.object),
    );
    const tags: TagInfo[] = [];
    for (const record of records) {
      const object = record.type === "tag" ? objects.get(record.object) : undefined;
      const parsed = object?.type === "tag" ? parseTag(object.content) : undefined;
      tags.push({
        name: record.ref.slice(TAGS.length),
        ref: record.ref,
        commit: record.commit as string,
        tag: record.type === "tag" ? record.object : null,
        tagger: parsed?.tagger ?? null,
        message: parsed === undefined ? null : parsed.message,
      });
    }
    return tags.sort((a, b) => comparePaths(a.name, b.name));
  }

  /**
   * Whether the repository has any ref at all: a branch, a tag, an archive ref or any other ref
   * below `refs/` (`HEAD` does not count). One `for-each-ref --count=1`. The server's demo loader
   * runs only on a repository without one.
   */
  async hasRefs(): Promise<boolean> {
    const result = await this.forEachRef(["for-each-ref", "--count=1", "--format=%(refname)"]);
    return result.stdout.length > 0;
  }

  /**
   * The archive refs below `prefix` (a ref name below `refs/archive/` with a trailing `/`, e.g.
   * `refs/archive/proposal/`) that point to a commit, sorted by name: one `for-each-ref`, however
   * many there are. `invalid-ref` for any other prefix (also `refs/archive/` itself).
   */
  async listArchiveRefs(prefix: string): Promise<ArchiveRefInfo[]> {
    if (!prefix.endsWith("/")) {
      throw new WorkspaceError("invalid-ref", `Invalid archive prefix ${JSON.stringify(prefix)}`, {
        ref: prefix,
        reason: "prefix",
      });
    }
    // A valid ref name without its slash, so no glob character reaches `for-each-ref`.
    checkRefName(archiveRef(prefix.slice(0, -1)));
    const records = await this.readRefs([prefix]);
    const refs: ArchiveRefInfo[] = [];
    for (const record of records.values()) {
      if (record.commit !== null) refs.push({ ref: record.ref, commit: record.commit });
    }
    return refs.sort((a, b) => comparePaths(a.ref, b.ref));
  }

  /**
   * The read-only demo refs (`refs/demo/<name>`, ADR-0035) that point to a commit, sorted by name:
   * one `for-each-ref`. Each is named by its path below `refs/` (`demo/main`), the app's short
   * name; a ref with a deeper path (`refs/demo/a/b`, never written by the app) is left out.
   */
  async listDemoRefs(): Promise<DemoRefInfo[]> {
    const records = await this.readRefs([DEMO]);
    const refs: DemoRefInfo[] = [];
    for (const record of records.values()) {
      if (record.commit === null || record.ref.slice(DEMO.length).includes("/")) continue;
      refs.push({ name: record.ref.slice("refs/".length), ref: record.ref, commit: record.commit });
    }
    return refs.sort((a, b) => comparePaths(a.name, b.name));
  }

  /**
   * The refs below `prefixes` (full ref names with a trailing `/`, e.g. `refs/heads/` and
   * `refs/archive/proposal/`) that lead to a commit, sorted by name: one `for-each-ref` for all of
   * them. `invalid-ref` for a prefix that is not one.
   */
  async listRefs(prefixes: readonly string[]): Promise<RefTarget[]> {
    const records = await this.readRefs(prefixes.map(checkRefPrefix));
    const refs: RefTarget[] = [];
    for (const record of records.values()) {
      if (record.commit !== null) refs.push({ ref: record.ref, commit: record.commit });
    }
    return refs.sort((a, b) => comparePaths(a.ref, b.ref));
  }

  /**
   * Every ref below `refs/`, whatever its namespace (branches, tags, archive and demo refs, and
   * any other a push or a tool left), sorted by name: one `for-each-ref` without a pattern.
   * `commit` is `null` for a ref that leads to no commit (a tag of a blob or a tree). The
   * server's public demo reads it (ADR-0037): it starts only when no ref is beside the demo's.
   */
  async listAllRefs(): Promise<Array<{ readonly ref: string; readonly commit: string | null }>> {
    const records = await this.readRefs([]);
    return [...records.values()]
      .map((record) => ({ ref: record.ref, commit: record.commit }))
      .sort((x, y) => comparePaths(x.ref, y.ref));
  }

  /**
   * Like {@link listRefs}, with each commit's committer date and author name read by the same
   * `for-each-ref` (`%(committerdate)`, `%(authorname)`, peeled for an annotated tag), and
   * each annotated tag's tagger and message from one `cat-file --batch` for all of them (none
   * without one): the ref list of the server without a `cat-file` per ref.
   */
  async listRefHeads(prefixes: readonly string[]): Promise<RefHead[]> {
    const checked = prefixes.map(checkRefPrefix);
    const result = await this.forEachRef(["for-each-ref", REF_HEAD_FORMAT, ...checked]);
    const records = parseRefHeads(result.stdout).filter((record) => record.commit !== null);
    for (const record of records) this.remember("commit", record.commit as string);
    const tags = await this.readObjects(
      records.filter((record) => record.type === "tag").map((record) => record.object),
    );
    const refs: RefHead[] = records.map((record) => {
      const object = record.type === "tag" ? tags.get(record.object) : undefined;
      const parsed = object?.type === "tag" ? parseTag(object.content) : undefined;
      return {
        ref: record.ref,
        commit: record.commit as string,
        committedAt: record.committedAt as string,
        author: record.author as string,
        tag: record.type === "tag" ? record.object : null,
        tagger: parsed?.tagger ?? null,
        message: parsed === undefined ? null : parsed.message,
      };
    });
    return refs.sort((a, b) => comparePaths(a.ref, b.ref));
  }

  /** The version of the git executable this workspace runs. */
  async gitVersion(): Promise<GitVersion> {
    return parseGitVersion((await this.git(["version"])).stdout.toString("utf8"));
  }

  // ---------------------------------------------------------------- maintenance

  /**
   * `git gc --auto` in the foreground: packs the loose objects and refs once git's own
   * thresholds are passed (`gc.auto`, 6700 loose objects; `gc.autoPackLimit`, 50 packs), else
   * does nothing. The app's writes (`hash-object`, `mktree`, `commit-tree`, `merge-tree`) leave
   * loose objects, and only a push's `receive-pack` ever ran `gc --auto`, so a repository used
   * through the web app alone was never packed. Unreachable objects are kept for git's default
   * two weeks (`gc.pruneExpire`), so a write that runs meanwhile loses nothing; while another
   * `gc` runs (a push's), this one does nothing (`gc.pid`). `packed` says whether git packed
   * (its "Auto packing the repository" line). A failure throws `GitCommandError`.
   */
  async maintain(): Promise<{ readonly packed: boolean }> {
    const result = await this.git(["-c", "gc.autoDetach=false", "gc", "--auto"]);
    return { packed: /Auto packing the repository/.test(result.stderr) };
  }

  /**
   * Deletes the lock files a killed git process left in the way of ref updates:
   * `packed-refs.lock` and every `*.lock` file below `refs/`. git writes a ref through
   * `<ref>.lock` and removes it when it ends; one that is killed inside `update-ref` or
   * `pack-refs` (power loss, an out-of-memory kill, a container torn down during a `gc`) leaves
   * the file, and every later update of that ref fails. Returns the deleted files, relative to
   * the git directory with `/`, sorted. **Only for a process that knows no git process writes the
   * repository now**: the server at startup (one server per install, ADR-0001); the lock of a
   * running writer must stay.
   */
  async removeStaleLocks(): Promise<string[]> {
    const removed: string[] = [];
    const remove = async (path: string): Promise<void> => {
      await rm(join(this.gitDir, path), { force: true });
      removed.push(path);
    };
    const packed = await lstat(join(this.gitDir, "packed-refs.lock")).catch(() => null);
    if (packed?.isFile()) await remove("packed-refs.lock");
    const entries = await readdir(join(this.gitDir, "refs"), {
      recursive: true,
      withFileTypes: true,
    }).catch((error: unknown) => {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
      throw error;
    });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".lock")) continue;
      const path = relative(this.gitDir, join(entry.parentPath, entry.name));
      await remove(path.split(sep).join("/"));
    }
    return removed.sort(comparePaths);
  }

  // ---------------------------------------------------------------- ancestry and diffs

  /**
   * The best common ancestor of `a` and `b` (`git merge-base`), or `null` if their histories are
   * unrelated. Throws `not-found` if either doesn't point to a commit.
   */
  async mergeBase(a: string, b: string): Promise<string | null> {
    const [left, right] = (await this.resolveAllOrThrow([a, b])) as [string, string];
    return this.mergeBaseOf(left, right);
  }

  /** `git merge-base` of two resolved commit ids, or `null` for unrelated histories. */
  private async mergeBaseOf(left: string, right: string): Promise<string | null> {
    const result = await this.readById(
      ["merge-base", left, right],
      { allowFailure: true },
      (answer) => answer.exitCode === 0 || (answer.exitCode === 1 && answer.stdout.length === 0),
    );
    if (result.exitCode === 1 && result.stdout.length === 0) return null;
    if (result.exitCode !== 0) throw this.failed("merge-base", result);
    const base = result.stdout.toString("utf8").trim();
    if (!isObjectId(base)) throw this.corrupt(`merge-base returned ${JSON.stringify(base)}`);
    this.remember("commit", base);
    return base;
  }

  /**
   * True if `a` is an ancestor of `b` or the same commit (`git merge-base --is-ancestor`, where
   * exit 1 means no). Throws `not-found` if either doesn't point to a commit.
   */
  async isAncestor(a: string, b: string): Promise<boolean> {
    const [left, right] = (await this.resolveAllOrThrow([a, b])) as [string, string];
    const result = await this.readById(
      ["merge-base", "--is-ancestor", left, right],
      { allowFailure: true },
      (answer) => answer.exitCode === 0 || answer.exitCode === 1,
    );
    if (result.exitCode === 0) return true;
    if (result.exitCode === 1) return false;
    throw this.failed("merge-base", result);
  }

  /**
   * Files that differ between the trees of `from` and `to` (`git diff-tree -r -z --no-renames`),
   * sorted by path: a rename is a delete plus an add. `from: null` compares with the empty tree,
   * so every file of `to` is added. All files count, not only workspace files. Throws `not-found`
   * if a rev doesn't point to a commit.
   */
  async changedPaths(from: string | null, to: string): Promise<ChangedPath[]> {
    return parseDiffTree(await this.diffTree(from, to));
  }

  /**
   * Like `changedPaths`, with each side's mode and blob id (`from` absent for an added file, `to`
   * for a deleted one), e.g. to refuse a push that adds a symlink (`120000`) or a submodule
   * (`160000`). A type change (a file replaced by a symlink) is `M`.
   */
  async changedEntries(from: string | null, to: string): Promise<ChangedEntry[]> {
    return parseDiffTreeEntries(await this.diffTree(from, to));
  }

  /**
   * {@link changedEntries} of the commit `from` and a tree that no commit has yet (a full tree id, `MergeTreeResult.tree`):
   * every file that merging would change on `from`, also one git moved along with a renamed folder.
   */
  async changedTreeEntries(from: string, tree: string): Promise<ChangedEntry[]> {
    const base = await this.resolveOrThrow(from);
    const args = ["diff-tree", "-r", "-z", "--no-renames", base, assertObjectId(tree, "tree")];
    return parseDiffTreeEntries((await this.readById(args)).stdout);
  }

  /** `git diff-tree -r -z --no-renames` of two revs (`from: null`: the empty tree). */
  private async diffTree(from: string | null, to: string): Promise<Buffer> {
    const commits = await this.resolveAllOrThrow(from === null ? [to] : [from, to]);
    const right = commits.at(-1) as string;
    const base = from === null ? emptyTreeId(right) : (commits[0] as string);
    return (await this.readById(["diff-tree", "-r", "-z", "--no-renames", base, right])).stdout;
  }

  /**
   * The newest commit reachable from `heads` (full commit ids) whose message carries the trailer
   * `<key>: <value>`, or `null` (also for no heads). One `git log` filtered by `--grep`, then
   * git's own trailer parsing (`%(trailers)`), so a matching line outside the last paragraph is
   * no trailer. The value matches exactly: `C4visual-Proposal: 7` is not `…: 70` (ADR-0023 finds
   * merged proposal numbers this way). `key` is a trailer token (letters, digits, `-`) and
   * `value` one line without leading or trailing spaces.
   */
  async findTrailer(heads: readonly string[], key: string, value: string): Promise<string | null> {
    if (!TRAILER_KEY.test(key)) throw new RangeError(`Not a trailer key: ${JSON.stringify(key)}`);
    if (value === "" || /[\r\n]/.test(value) || value.trim() !== value) {
      throw new RangeError(`Not a trailer value: ${JSON.stringify(value)}`);
    }
    const ids = [...new Set(heads.map((head) => assertObjectId(head, "head")))];
    if (ids.length === 0) return null;
    const pattern = `^${escapeRegExp(key)}: ${escapeRegExp(value)}$`;
    const result = await this.git([
      "log",
      "-z",
      "--extended-regexp",
      `--grep=${pattern}`,
      `--format=%H%n%(trailers:key=${key},valueonly,unfold)`,
      ...ids,
      "--",
    ]);
    for (const record of result.stdout.toString("utf8").split("\0")) {
      const [commit, ...values] = record.split("\n");
      if (commit === undefined || !isObjectId(commit)) continue;
      if (values.some((line) => line.trim() === value)) return commit;
    }
    return null;
  }

  /**
   * The values of the trailer `key` on each commit of `from..to` (full commit ids; `from: null`:
   * the whole history of `to`) that carries it, oldest first (parents before children:
   * `git log --topo-order --reverse`), with one `git log` filtered by `--grep` and git's own
   * trailer parsing, as in {@link findTrailer}: a matching line outside the last paragraph is no
   * trailer. Each commit lists its values in message order; a commit without one is left out.
   * The server reads two trailers with it, one call per key: `C4visual-Renamed-Key` (the keys the
   * app's commits renamed, e.g. a proposal's of `mergeBase..head`; ADR-0021) and
   * `C4visual-Moved-Path` (the file moves a save recorded). A malformed key is a
   * `RangeError`.
   */
  async trailersBetween(from: string | null, to: string, key: string): Promise<TrailerCommit[]> {
    if (!TRAILER_KEY.test(key)) throw new RangeError(`Not a trailer key: ${JSON.stringify(key)}`);
    const head = assertObjectId(to, "to");
    const range = from === null ? [head] : [`${assertObjectId(from, "from")}..${head}`];
    const result = await this.git([
      "log",
      "-z",
      "--topo-order",
      "--reverse",
      "--extended-regexp",
      `--grep=^${escapeRegExp(key)}:`,
      `--format=%H%n%(trailers:key=${key},valueonly,unfold)`,
      ...range,
      "--",
    ]);
    const commits: TrailerCommit[] = [];
    for (const record of result.stdout.toString("utf8").split("\0")) {
      const [commit, ...lines] = record.split("\n");
      if (commit === undefined || !isObjectId(commit)) continue;
      const values = lines.map((line) => line.trim()).filter((line) => line !== "");
      if (values.length > 0) commits.push({ commit, values });
    }
    return commits;
  }

  /**
   * The newest commits of `head`'s first-parent history (a full commit id; the branch's own line,
   * as `main` moved) that add or remove a line matching `pattern` (an extended regular
   * expression, `git log -G`) in one of `paths` (workspace paths) against their first parent,
   * newest first, at most `limit` (1–1000): a merged proposal is its merge commit, never the
   * proposal's own commits. `pattern` `null`: every commit that changed one of the paths. Each with its author and first parent. The server finds the commits
   * that changed a process's review status with it (#402).
   */
  async commitsChanging(
    head: string,
    paths: readonly string[],
    pattern: string | null,
    limit: number,
  ): Promise<PathCommit[]> {
    const tip = assertObjectId(head, "head");
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
      throw new RangeError(`Not a commit limit: ${limit}`);
    }
    if (paths.length === 0) return [];
    const result = await this.git([
      "log",
      "-z",
      "--first-parent",
      "--diff-merges=first-parent",
      "--no-patch",
      `--max-count=${limit}`,
      "--extended-regexp",
      ...(pattern === null ? [] : [`-G${pattern}`]),
      PATH_COMMIT_FORMAT,
      tip,
      "--",
      ...literalPaths(paths),
    ]);
    return pathCommits(result.stdout, "\0");
  }

  /**
   * As {@link commitsChanging}, along a line the caller chose: each commit of `line` (full ids) against the one after
   * it, and the last one against nothing when it is a root commit. For a history that goes on at another parent than the first one, which
   * `git log --first-parent` cannot follow. One git process.
   */
  async commitsChangingAlong(
    line: readonly string[],
    paths: readonly string[],
    pattern: string | null,
  ): Promise<PathCommit[]> {
    const ids = line.map((commit) => assertObjectId(commit, "commit"));
    if (paths.length === 0 || ids.length === 0) return [];
    const pairs = ids.map((id, index) => [id, ...ids.slice(index + 1, index + 2)].join(" "));
    const result = await this.git(
      [
        "diff-tree",
        // Without it a change beside the path, in the same folder, counts as well.
        "-r",
        "--stdin",
        "--root",
        "--no-patch",
        "--extended-regexp",
        ...(pattern === null ? [] : [`-G${pattern}`]),
        PATH_COMMIT_FORMAT,
        "--",
        ...literalPaths(paths),
      ],
      { input: `${pairs.join("\n")}\n` },
    );
    return pathCommits(result.stdout, "\n");
  }

  /**
   * The number of commits of `from..to` (`git rev-list --count`; `from: null`: the whole history
   * of `to`): the commits reachable from `to` but not from `from`, merges included. The server
   * counts the commits `main` gained since a scenario's fork point with it. Both are full
   * commit ids (`invalid-commit-id` otherwise); a missing commit is `git-failed`.
   */
  async commitCount(from: string | null, to: string): Promise<number> {
    const head = assertObjectId(to, "to");
    const range = from === null ? [head] : [`${assertObjectId(from, "from")}..${head}`];
    const result = await this.git(["rev-list", "--count", ...range, "--"]);
    const text = result.stdout.toString("utf8").trim();
    if (!/^[0-9]+$/.test(text)) {
      throw this.corrupt(`rev-list --count returned ${JSON.stringify(text)}`);
    }
    return Number(text);
  }

  // ---------------------------------------------------------------- merging

  /**
   * Merges the commits `ours` and `theirs` without a working tree or index (`git merge-tree
   * --write-tree -z`; git ≥ 2.38, else `git-too-old`). The merged tree is written to the object
   * store either way, and conflicts come back as data, sorted by path. The whole tree is merged,
   * not only workspace files, and the same two commits always give the same tree id.
   *
   * `ours` becomes the first parent in `commitMerge`: the target head for a merge, the proposal
   * head for a refresh. Throws `not-found` for a rev without a commit, and `git-failed` for any
   * other git failure, also for unrelated histories (`details.reason: "unrelated-histories"`).
   * A conflict git reports without conflicted files (a directory rename it could not apply) is a
   * `rename` conflict on each file it concerns (`withUnstagedConflicts`), never `git-failed`.
   *
   * `options.wholeFile` names paths that are never merged line by line (ADR-0025: `.bpmn`): each
   * matching path that both sides changed since the merge base, to different versions, is a
   * conflict even when git merged it cleanly, and the result is then `conflicted`. Its stages
   * come from the three commits, and the merged tree keeps git's merge of it, which a resolution
   * replaces. A file one side moved and changed while the other changed it in place is such a
   * conflict at the new path (`withWholeFileConflicts`).
   */
  async mergeTree(
    ours: string,
    theirs: string,
    options: MergeTreeOptions = {},
  ): Promise<MergeTreeResult> {
    await this.assertMergeTreeSupported();
    const [left, right] = (await this.resolveAllOrThrow([ours, theirs])) as [string, string];
    const { wholeFile } = options;
    const [mergeBase, result] = await Promise.all([
      this.mergeBaseOf(left, right),
      this.git(["merge-tree", "--write-tree", "-z", left, right], { allowFailure: true }),
    ]);
    if (mergeBase === null) {
      throw new WorkspaceError("git-failed", `${left} and ${right} have unrelated histories`, {
        command: "merge-tree",
        reason: "unrelated-histories",
      });
    }
    // Exit 0: clean, 1: conflicts; anything else is a failure (e.g. a missing object).
    if (result.exitCode !== 0 && result.exitCode !== 1) throw this.failed("merge-tree", result);
    const parsed = parseMergeTree(result.stdout);
    this.remember("tree", parsed.tree);
    let conflicts: MergeConflict[] = parsed.conflicts;
    const { unstaged } = parsed;
    const [oursChanges, theirsChanges] =
      wholeFile !== undefined || unstaged.length > 0
        ? await Promise.all([
            this.changesSince(mergeBase, left),
            this.changesSince(mergeBase, right),
          ])
        : [[], []];
    if (unstaged.length > 0) {
      // A conflict without conflicted files (a directory rename git could not apply): the files
      // it concerns, as the merged tree holds them.
      const changed = [...oursChanges, ...theirsChanges].map((change) => change.path);
      const merged = await this.readTreeEntries(parsed.tree, pathsBelow(unstaged, changed));
      conflicts = withUnstagedConflicts(conflicts, unstaged, oursChanges, theirsChanges, merged);
    }
    if (result.exitCode === 1 && conflicts.length === 0) {
      throw this.corrupt("merge-tree exit 1 without conflicts");
    }
    if (wholeFile !== undefined) {
      // Moves are asked for only where a side may have moved a file the other changed in place.
      const renamesOf = (own: DiffTreeEntry[], other: DiffTreeEntry[], to: string) =>
        mayMoveWholeFile(own, other, conflicts, wholeFile)
          ? this.renamesSince(mergeBase, to)
          : Promise.resolve([]);
      const [ours, theirs] = await Promise.all([
        renamesOf(oursChanges, theirsChanges, left),
        renamesOf(theirsChanges, oursChanges, right),
      ]);
      conflicts = withWholeFileConflicts(conflicts, oursChanges, theirsChanges, wholeFile, {
        ours,
        theirs,
      });
    }
    const outcome = { ours: left, theirs: right, mergeBase, tree: parsed.tree };
    if (conflicts.length === 0) return { status: "clean", ...outcome };
    return { status: "conflicted", ...outcome, conflicts };
  }

  /**
   * The files that differ between the commits `from` and `to`, with both versions
   * (`diff-tree --no-renames`, so a rename is a delete plus an add).
   */
  private async changesSince(from: string, to: string): Promise<DiffTreeEntry[]> {
    const result = await this.readById(["diff-tree", "-r", "-z", "--no-renames", from, to]);
    return parseDiffTreeEntries(result.stdout);
  }

  /**
   * The files moved between the commits `from` and `to` (`diff-tree -M`, git's default rename
   * detection as `merge-tree` uses it).
   */
  private async renamesSince(from: string, to: string): Promise<RenamedPath[]> {
    const args = ["diff-tree", "-r", "-z", "--find-renames", "--diff-filter=R", from, to];
    return parseRenames((await this.readById(args)).stdout);
  }

  // ---------------------------------------------------------------- writing

  /**
   * Commits `changes` on top of `expectedParent` and moves the branch with compare-and-swap. If
   * the branch no longer points to `expectedParent` (or exists although `null` was expected), no
   * ref changes and the result is a `RefConflict`: re-read, re-apply and retry. Every call creates
   * a commit, even when the tree is unchanged.
   */
  async commit(request: CommitRequest): Promise<CommitResult> {
    // Checked in-process before any git process starts, as every input check here.
    const ref = checkRefName(qualifyRef(request.ref, HEADS));
    const parent =
      request.expectedParent === null
        ? null
        : assertObjectId(request.expectedParent, "expectedParent");
    const receipt =
      request.receiptId === undefined ? undefined : this.commitReceiptRef(request.receiptId);
    const written = await this.writeCommitObject({ ...request, parent });
    await request.beforeRefUpdate?.(written.commit);
    const conflict = await this.compareAndSwap(ref, written.commit, parent, receipt);
    return conflict ?? { status: "committed", ref, ...written };
  }

  /**
   * Writes the commit of `changes` on top of `parent` (`null`: a root commit) as `commit` does,
   * with the same processes, but moves no ref: the commit stays unreachable until a ref points to
   * it. The demo load beside real data (ADR-0035) writes its commits so and then creates every
   * demo ref at once (`createDemoRefs`); a failed load leaves at most unreachable objects.
   */
  async writeCommit(request: WriteCommitRequest): Promise<WrittenCommit> {
    const parent = request.parent === null ? null : assertObjectId(request.parent, "parent");
    return this.writeCommitObject({ ...request, parent });
  }

  /** The commit object of {@link commit} and {@link writeCommit}: blobs, trees, `commit-tree`. */
  private async writeCommitObject(
    request: Omit<WriteCommitRequest, "parent"> & { readonly parent: string | null },
  ): Promise<WrittenCommit> {
    const { parent } = request;
    const author = toGitIdent(request.author, "author");
    // Without an explicit committer, reuse the author so both carry the same timestamp.
    const committer = request.committer ? toGitIdent(request.committer, "committer") : author;
    const message = toGitMessage(request.message);
    const { upserts, deletes } = normalizeChanges(request.changes);

    // A fixed number of git processes however many files change: one for all blobs, one for all
    // trees. Every process that needs no other one's output starts at once: reading
    // the parent, writing the blobs, and `mktree`, which waits for its input. Only `commit-tree`
    // and the compare-and-swap's `update-ref` (a plain run, which `GitRunner` wrappers follow)
    // start after another process answered, so a commit waits for three process starts in a row
    // instead of up to six.
    const based = parent === null ? Promise.resolve(null) : this.readBase(parent);
    const paths = [...upserts.keys()];
    const blobs = this.writeBlobs([...upserts.values()]);
    // Only a change that writes a blob or the first commit is sure to write a tree.
    const mktree =
      parent === null || upserts.size > 0 ? this.startGit(["mktree", "-z", "--batch"]) : null;
    try {
      // Waits for both, then fails with the first failure in this order: a missing parent before
      // a failed blob write, as when they ran one after another.
      const [baseResult, blobResult] = await Promise.allSettled([based, blobs]);
      const base = settledValue(baseResult);
      const blobIds = settledValue(blobResult);
      const tree = await this.writeTrees(
        base,
        { deletes, upserts: new Map(paths.map((path, index) => [path, blobIds[index] as string])) },
        mktree,
      );

      const commitArgs = ["commit-tree", "--no-gpg-sign", tree, ...(parent ? ["-p", parent] : [])];
      const commit = (
        await this.git(commitArgs, {
          input: message,
          env: { ...identEnv("AUTHOR", author), ...identEnv("COMMITTER", committer) },
        })
      ).stdout
        .toString("utf8")
        .trim();
      this.remember("commit", commit);
      return { commit, tree };
    } finally {
      // An unused or failed `mktree` is ended and waited for: no process outlives the commit.
      await mktree?.close().catch(() => {});
    }
  }

  /**
   * The tree and the recursive listing of the commit `parent`: `cat-file` checks that it is a
   * commit while `ls-tree` lists the tree of `parent` beside it (named by the commit id, a full
   * object id, so the workspace's memory answers both for a parent it read before). A missing
   * object, a tree or a tag is `not-found`, whatever `ls-tree` said.
   */
  private async readBase(parent: string): Promise<{ tree: string; entries: ListedEntry[] }> {
    const [objectResult, listingResult] = await Promise.allSettled([
      this.readObjects([parent]),
      this.listTreeOf(parent),
    ]);
    const object = settledValue(objectResult).get(parent);
    if (object?.type !== "commit") {
      throw new WorkspaceError("not-found", `expectedParent is not a commit: ${parent}`, {
        rev: parent,
      });
    }
    const tree = parseCommit(parent, object.content).tree;
    return { tree, entries: parseTreeListing(settledValue(listingResult)) };
  }

  /**
   * Writes the merge commit of `merge` (the result of `mergeTree(expectedParent, mergeParent)`)
   * with the parents `[expectedParent, mergeParent]` and moves the branch with compare-and-swap.
   * With `mergeParentRef`, the same ref transaction (`update-ref --stdin`) verifies that this
   * branch still points to `mergeParent`, so neither head can move in between. Either mismatch is
   * a `RefConflict` naming the ref that moved, and no ref changes.
   *
   * The tree is the merged tree with `resolutions` applied. Every conflicted path needs exactly one
   * resolution (`unresolved-conflict` otherwise); a resolution for any other path is
   * `invalid-changes`. Resolved texts are stored as given: refusing conflict markers is the
   * caller's rule. `edits` write texts over files the merge did not conflict on: each a
   * regular file of the merged tree (`invalid-changes` with `reason` `conflicted` for a conflicted
   * path, `not-in-merge` for one the merged tree holds no regular file at, `duplicate-path` for a
   * path given twice).
   */
  async commitMerge(request: CommitMergeRequest): Promise<CommitResult> {
    const ref = checkRefName(qualifyRef(request.ref, HEADS));
    const verifyRef =
      request.mergeParentRef === undefined
        ? null
        : checkRefName(qualifyRef(request.mergeParentRef, HEADS));
    const parent = assertObjectId(request.expectedParent, "expectedParent");
    const mergeParent = assertObjectId(request.mergeParent, "mergeParent");
    const { merge } = request;
    if (merge.ours !== parent || merge.theirs !== mergeParent) {
      throw new WorkspaceError(
        "invalid-changes",
        "The merge was not computed from expectedParent and mergeParent",
        { reason: "merge-mismatch", ours: merge.ours, theirs: merge.theirs },
      );
    }
    const author = toGitIdent(request.author, "author");
    const committer = request.committer ? toGitIdent(request.committer, "committer") : author;
    const message = toGitMessage(request.message);
    const edit = resolveConflicts(merge, request.resolutions ?? new Map());
    const edits = normalizeEdits(merge, request.edits ?? new Map());

    let tree = merge.tree;
    if (merge.status === "conflicted" || edits.size > 0) {
      const listing = await this.listTreeOf(merge.tree);
      const entries = parseTreeListing(listing);
      requireRegularFiles(entries, edits.keys());
      for (const [path, content] of edits) edit.contents.set(path, content);
      const paths = [...edit.contents.keys()];
      const blobIds = await this.writeBlobs([...edit.contents.values()]);
      const upserts = new Map(paths.map((path, index) => [path, blobIds[index] as string]));
      const modes = new Map<string, string>();
      for (const [path, stage] of edit.taken) {
        upserts.set(path, stage.oid);
        modes.set(path, stage.mode);
      }
      tree = await this.writeTrees(
        { tree: merge.tree, entries },
        { deletes: edit.deletes, upserts, modes },
      );
    }

    const commitArgs = ["commit-tree", "--no-gpg-sign", tree, "-p", parent, "-p", mergeParent];
    const commit = (
      await this.git(commitArgs, {
        input: message,
        env: { ...identEnv("AUTHOR", author), ...identEnv("COMMITTER", committer) },
      })
    ).stdout
      .toString("utf8")
      .trim();
    this.remember("commit", commit);
    await request.beforeRefUpdate?.(commit);

    const conflict =
      verifyRef === null
        ? await this.compareAndSwap(ref, commit, parent)
        : await this.compareAndSwapVerified(ref, commit, parent, verifyRef, mergeParent);
    return conflict ?? { status: "committed", ref, commit, tree };
  }

  /** Creates a branch at `target`; a `RefConflict` if the branch already exists. */
  async createBranch(name: string, target: string): Promise<CreateBranchResult> {
    const ref = checkRefName(qualifyRef(name, HEADS));
    const commit = await this.resolveOrThrow(target);
    const conflict = await this.compareAndSwap(ref, commit, null);
    return conflict ?? { status: "created", ref, commit };
  }

  /**
   * Moves a branch from `expected` to `target` when that is a fast-forward (`expected` is an
   * ancestor of `target`), with compare-and-swap on `expected` (`update-ref <ref> <target>
   * <expected>`): a `RefConflict` if the branch points elsewhere or is gone (`actual: null`),
   * `not-fast-forward` if `target` does not contain `expected` (no ref moves). `target` must be a
   * commit (`not-found` otherwise). The server's "Vorschlag nachziehen" moves a proposal to its
   * scenario's head with it.
   */
  async fastForwardBranch(
    name: string,
    expected: string,
    target: string,
  ): Promise<FastForwardBranchResult> {
    const ref = checkRefName(qualifyRef(name, HEADS));
    const old = assertObjectId(expected, "expected");
    if (old === zeroId(old)) {
      throw new WorkspaceError("invalid-commit-id", "expected is the all-zero id", { value: old });
    }
    const commit = await this.resolveOrThrow(target);
    if (!(await this.isAncestor(old, commit))) {
      return { status: "not-fast-forward", ref, expected: old, target: commit };
    }
    const conflict = await this.compareAndSwap(ref, commit, old);
    return conflict ?? { status: "moved", ref, commit };
  }

  /**
   * Deletes a branch if it still points to `expected` (`git update-ref -d <ref> <expected>`); a
   * `RefConflict` if it points elsewhere or no longer exists (`actual: null`), so of two concurrent
   * deletes exactly one succeeds. The branch `HEAD` names (`main`) is never deleted: that throws
   * `protected-branch` before any ref moves, so a bug in a caller can't remove the default branch.
   */
  async deleteBranch(name: string, expected: string): Promise<DeleteBranchResult> {
    const ref = checkRefName(qualifyRef(name, HEADS));
    const commit = assertObjectId(expected, "expected");
    if (commit === zeroId(commit)) {
      // update-ref would read the all-zero id as "must not exist".
      throw new WorkspaceError("invalid-commit-id", "expected is the all-zero id", {
        value: commit,
      });
    }
    if (ref === (await this.headBranch())) {
      throw new WorkspaceError("protected-branch", `Refusing to delete ${ref}: HEAD names it`, {
        ref,
      });
    }
    const result = await this.updateRef(["update-ref", "-d", ref, commit]);
    if (result.exitCode === 0) return { status: "deleted", ref, commit };
    return this.refConflict(ref, commit, result);
  }

  /**
   * Creates the ref `fullName` at the commit `target`, which must be below `refs/archive/` (e.g.
   * `refs/archive/proposal/7` keeps the head of a closed proposal). Create-only: a `RefConflict`
   * if the ref already exists. Archive refs are never listed as branches or tags; `resolve` and
   * `readFiles` accept them by full name.
   */
  async createRef(fullName: string, target: string): Promise<CreateRefResult> {
    const ref = checkRefName(archiveRef(fullName));
    const commit = await this.resolveOrThrow(target);
    const conflict = await this.compareAndSwap(ref, commit, null);
    return conflict ?? { status: "created", ref, commit };
  }

  /**
   * Creates the demo refs `refs` (full name below `refs/demo/`, one name each, → commit) in one
   * `git update-ref --stdin` transaction, create-only: either every ref is created or none. A
   * `RefConflict` names the first ref (by name) that exists already (`expected: null`); a lock
   * file that stays in the way throws `git-failed` ({@link updateRef}). Every
   * target must be a commit (`not-found` otherwise, before any ref moves). ADR-0035: nothing but
   * the demo load writes below `refs/demo/`, and no method moves or deletes a demo ref.
   */
  async createDemoRefs(refs: ReadonlyMap<string, string>): Promise<CreateDemoRefsResult> {
    const names = [...refs.keys()].map((name) => checkRefName(demoRef(name))).sort(comparePaths);
    if (names.length === 0) {
      throw new WorkspaceError("invalid-ref", "No demo ref to create", {
        ref: DEMO,
        reason: "empty",
      });
    }
    const targets = new Map(
      names.map((name) => [name, assertObjectId(refs.get(name) as string, "target")]),
    );
    const objects = await this.readObjects([...targets.values()]);
    for (const [name, target] of targets) {
      if (objects.get(target)?.type !== "commit") {
        throw new WorkspaceError("not-found", `No commit ${target} for ${name}`, { rev: target });
      }
    }
    const input = names.map((name) => `create ${name} ${targets.get(name)}\n`).join("");
    const result = await this.updateRef(["update-ref", "--stdin"], input);
    if (result.exitCode === 0) return { status: "created", refs: targets };
    const records = await this.readRefs(names);
    for (const name of names) {
      const actual = records.get(name)?.object ?? null;
      if (actual !== null) return { status: "conflict", ref: name, expected: null, actual };
    }
    if (LOCK_FILE_EXISTS.test(result.stderr)) throw lockedRef(names[0] as string, result);
    throw new WorkspaceError(
      "git-failed",
      `git update-ref --stdin failed (exit ${result.exitCode}): ${result.stderr.trim()}`,
      { command: "update-ref", ref: names[0] as string },
    );
  }

  /**
   * Archives the branch `name` (e.g. `scenario/erp-2027`) under `archive`, a full ref name below
   * `refs/archive/` (e.g. `refs/archive/scenario/erp-2027`): one `git update-ref --stdin`
   * transaction creates `archive` at `expected` (create-only, as `createRef`) and deletes the
   * branch if it still points to `expected` (as `deleteBranch`), so either both happen or neither.
   * A `RefConflict` names the ref that did not match: the branch first (it moved, or is gone:
   * `actual: null`), else the archive ref (it exists: `expected: null`); a lock file that stays
   * in the way throws `git-failed` ({@link updateRef}). The branch `HEAD` names
   * (`main`) is never archived: `protected-branch`, before any ref moves.
   */
  async archiveBranch(
    name: string,
    archive: string,
    expected: string,
    annotation?: Pick<CreateTagRequest, "tagger" | "message">,
  ): Promise<ArchiveBranchResult> {
    const ref = checkRefName(qualifyRef(name, HEADS));
    const target = checkRefName(archiveRef(archive));
    const commit = assertObjectId(expected, "expected");
    if (commit === zeroId(commit)) {
      throw new WorkspaceError("invalid-commit-id", "expected is the all-zero id", {
        value: commit,
      });
    }
    if (ref === (await this.headBranch())) {
      throw new WorkspaceError("protected-branch", `Refusing to archive ${ref}: HEAD names it`, {
        ref,
      });
    }
    // The namespace and atomic transaction stay the same; only scenario callers opt into a
    // durable annotated object. Proposal archives and legacy callers remain direct commits.
    const object =
      annotation === undefined
        ? commit
        : await this.writeAnnotatedTag(
            commit,
            target.slice("refs/".length),
            toGitIdent(annotation.tagger, "tagger"),
            toGitMessage(annotation.message),
          );
    const input = `create ${target} ${object}\ndelete ${ref} ${commit}\n`;
    const result = await this.updateRef(["update-ref", "--stdin"], input);
    if (result.exitCode === 0) return { status: "archived", ref, archive: target, commit };
    const records = await this.readRefs([ref, target]);
    const actual = records.get(ref)?.object ?? null;
    if (actual !== commit) return { status: "conflict", ref, expected: commit, actual };
    const archived = records.get(target)?.object ?? null;
    if (archived !== null) {
      return { status: "conflict", ref: target, expected: null, actual: archived };
    }
    if (LOCK_FILE_EXISTS.test(result.stderr)) throw lockedRef(ref, result);
    throw new WorkspaceError(
      "git-failed",
      `git update-ref --stdin failed (exit ${result.exitCode}): ${result.stderr.trim()}`,
      { command: "update-ref", ref },
    );
  }

  /**
   * Restore an archived commit into an absent branch, retaining the archive. Verify the raw
   * source object (an annotation or a legacy commit) and create the branch in one transaction;
   * neither a changed source nor a concurrent name winner can partially restore anything.
   */
  async restoreBranch(
    name: string,
    archive: string,
    expected: string,
  ): Promise<CreateBranchResult> {
    const ref = checkRefName(qualifyRef(name, HEADS));
    const source = checkRefName(archiveRef(archive));
    const commit = assertObjectId(expected, "expected");
    const record = (await this.readRefs([source])).get(source);
    if (record?.commit !== commit)
      return { status: "conflict", ref: source, expected: commit, actual: record?.commit ?? null };
    const object = record.object;
    const result = await this.updateRef(
      ["update-ref", "--stdin"],
      `verify ${source} ${object}\ncreate ${ref} ${commit}\n`,
    );
    if (result.exitCode === 0) return { status: "created", ref, commit };
    const records = await this.readRefs([source, ref]);
    const actual = records.get(ref)?.object ?? null;
    if (actual !== null) return { status: "conflict", ref, expected: null, actual };
    const current = records.get(source)?.object ?? null;
    if (current !== object)
      return { status: "conflict", ref: source, expected: object, actual: current };
    if (LOCK_FILE_EXISTS.test(result.stderr)) throw lockedRef(ref, result);
    throw new WorkspaceError(
      "git-failed",
      `git update-ref --stdin failed (exit ${result.exitCode}): ${result.stderr.trim()}`,
      { command: "update-ref", ref },
    );
  }

  private async writeAnnotatedTag(
    commit: string,
    name: string,
    tagger: ReturnType<typeof toGitIdent>,
    message: string,
  ): Promise<string> {
    const object = [
      `object ${commit}`,
      "type commit",
      `tag ${name}`,
      `tagger ${formatIdent(tagger)}`,
      "",
      message,
    ].join("\n");
    return (await this.git(["mktag"], { input: object })).stdout.toString("utf8").trim();
  }

  /**
   * Creates an annotated tag (e.g. `snapshot/ist-2026-q4`) with `git mktag`. Tags are never moved:
   * a `RefConflict` if the tag already exists.
   */
  async createTag(request: CreateTagRequest): Promise<CreateTagResult> {
    const ref = checkRefName(qualifyRef(request.name, TAGS));
    const tagger = toGitIdent(request.tagger, "tagger");
    const message = toGitMessage(request.message);
    const commit = await this.resolveOrThrow(request.target);
    const tag = await this.writeAnnotatedTag(commit, ref.slice(TAGS.length), tagger, message);
    const conflict = await this.compareAndSwap(ref, tag, null);
    return conflict ?? { status: "created", ref, tag, commit };
  }

  // ---------------------------------------------------------------- transport

  /**
   * Starts `git <service> --stateless-rpc` on this repository for git's smart HTTP (ADR-0024):
   * `upload-pack` for clone and fetch, `receive-pack` for push. The caller pipes the request body
   * into `stdin` and `stdout` into the response, unbuffered; framing (the `# service=` line of
   * `info/refs` in v0), media types, gzip and authentication are the caller's.
   *
   * `config` keys come from `GIT_SERVICE_CONFIG_KEYS`, `env` names match `C4V_GIT_*`; anything
   * else throws `invalid-option` before a process starts. The process and its hooks get a minimal
   * environment (`PATH`, temp dirs, what Windows needs), never the server's own variables.
   * Service processes don't go through the `GitRunner`: they stream. They are also the only
   * processes that cannot take `--git-dir`, so `serviceArgs` names this repository safe for them
   * (`safe.directory`): a repository directory of another owner is served like any other.
   */
  service(request: GitServiceRequest): GitStream {
    const args = serviceArgs(this.gitDir, request);
    return streamGit(this.binary, args, serviceEnvironment(request));
  }

  /**
   * Pushes `main`, `scenario/*` and `snapshot/*` to the push mirror (ADR-0031): one `git push
   * --force --prune --no-verify` with exactly {@link MIRROR_REFSPECS}, so the remote equals this
   * repository within those namespaces and its other refs stay. Never `proposal/*`, never
   * `refs/archive/*`, never `--mirror`. A repository without `main` (a new install) pushes
   * nothing (`status: "empty"`), so it never prunes an existing mirror.
   *
   * The URL must be `https://` with a host and without user info (`invalid-option` before any
   * process starts). The token reaches git only through the child's environment, as
   * `http.extraHeader` in `GIT_CONFIG_*` (never an argument, the URL or a file), with
   * `protocol.allow=never` + `protocol.https.allow=always`, `http.followRedirects=false`, no
   * credential helper and `http.sslVerify` on; the rest of the environment is the service
   * processes' minimal one (no `HTTPS_PROXY`). With `proxy` (`checkMirrorProxy`), git tunnels
   * through it: `http.proxy`, also in `GIT_CONFIG_*`. A push longer than `timeoutMs` is killed. A failed push is a result
   * whose message is sanitised; this method rejects only for invalid options or when git cannot
   * start or read the refs.
   */
  async pushMirror(request: MirrorPushRequest): Promise<MirrorPushResult> {
    checkMirrorUrl(request.url);
    const username = request.username ?? DEFAULT_MIRROR_USERNAME;
    const proxy = request.proxy ?? null;
    const env = mirrorEnvironment({
      username,
      token: request.token,
      caFile: request.caFile,
      proxy,
    });
    const records = await this.readRefs(MIRROR_REF_PATTERNS);
    const refs: MirroredRef[] = [];
    for (const record of [...records.values()].sort((a, b) => comparePaths(a.ref, b.ref))) {
      if (record.commit === null) continue;
      const prefix = record.ref.startsWith(TAGS) ? TAGS : HEADS;
      refs.push({ name: record.ref.slice(prefix.length), ref: record.ref, commit: record.commit });
    }
    // A new install's repository: pushing its (missing) refs would prune the mirror's scenarios
    // and snapshots, and scenarios never exist without main.
    if (!refs.some((ref) => ref.ref === `${HEADS}main`)) return { status: "empty" };
    const exit = await runGitWithDeadline(
      this.binary,
      mirrorPushArgs(this.gitDir, request.url, MIRROR_REFSPECS),
      env,
      { timeoutMs: request.timeoutMs ?? MIRROR_PUSH_TIMEOUT_MS, signal: request.signal },
    );
    if (exit.stopped === null && exit.exitCode === 0) return { status: "pushed", refs };
    return {
      status: "failed",
      reason: exit.stopped ?? "exit",
      exitCode: exit.exitCode,
      message: limitMirrorMessage(
        sanitizeMirrorText(exit.stderr, mirrorSecrets(username, request.token, proxy)),
      ),
    };
  }

  /**
   * A read-only view of this repository that also sees the objects of a push in quarantine, for
   * `pre-receive`: pass the hook's `GIT_OBJECT_DIRECTORY` and `GIT_ALTERNATE_OBJECT_DIRECTORIES`.
   * Every directory must lie inside `<gitDir>/objects/` after resolving symlinks (`invalid-path`
   * with `reason: "outside-objects"` otherwise; `not-found` if it doesn't exist).
   */
  async quarantined(location: QuarantineLocation): Promise<QuarantineReader> {
    const quarantine = await checkQuarantine(this.gitDir, location);
    const withEnv = <T extends { readonly env?: Readonly<Record<string, string>> }>(
      options: T | undefined,
    ) => ({ ...options, env: { ...options?.env, ...quarantine.env } });
    const runner: GitRunner = {
      run: (binary, gitDir, args, options) =>
        this.runner.run(binary, gitDir, args, withEnv(options)),
      start: (binary, gitDir, args, options) =>
        this.runner.start(binary, gitDir, args, withEnv(options)),
    };
    // A memory of its own: the pushed objects are gone again if the hook refuses the push.
    const reader = new GitWorkspace(this.gitDir, this.binary, runner, this.cacheBytes);
    return {
      objectDirectory: quarantine.objectDirectory,
      resolve: (rev) => reader.resolve(rev),
      readCommit: (rev) => reader.readCommit(rev),
      readFiles: (rev) => reader.readFiles(rev),
      documentPaths: (rev) => reader.documentPaths(rev),
      readBlobs: (oids) => reader.readBlobs(oids),
      blobSizes: (oids) => reader.blobSizes(oids),
      changedPaths: (from, to) => reader.changedPaths(from, to),
      changedEntries: (from, to) => reader.changedEntries(from, to),
      mergeBase: (a, b) => reader.mergeBase(a, b),
      isAncestor: (a, b) => reader.isAncestor(a, b),
    };
  }

  // ---------------------------------------------------------------- internals

  private git(args: readonly string[], options?: GitRunOptions): Promise<GitRunResult> {
    return this.runner.run(this.binary, this.gitDir, args, options);
  }

  /** One `git for-each-ref`, run once more when `packed-refs` was busy ({@link REFS_BUSY}). */
  private async forEachRef(args: readonly string[]): Promise<GitRunResult> {
    try {
      return await this.git(args);
    } catch (error) {
      if (!(error instanceof GitCommandError && REFS_BUSY.test(error.stderr))) throw error;
      return this.git(args);
    }
  }

  private startGit(args: readonly string[], options?: GitStartOptions): GitProcess {
    return this.runner.start(this.binary, this.gitDir, args, options);
  }

  private corrupt(detail: string): WorkspaceError {
    return new WorkspaceError(
      "git-failed",
      `Repository ${this.gitDir} is inconsistent: ${detail}`,
      {
        path: this.gitDir,
      },
    );
  }

  private async resolveOrThrow(rev: string): Promise<string> {
    return (await this.resolveAllOrThrow([rev]))[0] as string;
  }

  /** The commits of `revs` ({@link resolveAll}); `not-found` for the first without one. */
  private async resolveAllOrThrow(revs: readonly string[]): Promise<string[]> {
    const commits = await this.resolveAll(revs);
    return commits.map((commit, index) => {
      if (commit !== null) return commit;
      const rev = revs[index] as string;
      throw new WorkspaceError("not-found", `No commit for ${rev}`, { rev });
    });
  }

  /**
   * Notes that the object `id` is a `kind`, which never changes: a commit a ref listing
   * named, `merge-base` answered or this workspace wrote, a tree `merge-tree` wrote. Kept in the
   * memory of reads by object id, so `objectCacheBytes: 0` keeps nothing of it either.
   */
  private remember(kind: "commit" | "tree", id: string): void {
    if (isObjectId(id)) this.remembered.set(`${kind}\0${id}`, KNOWN, 0);
  }

  /** Whether {@link remember} noted the object `id` as a `kind`. */
  private knows(kind: "commit" | "tree", id: string): boolean {
    return this.remembered.get(`${kind}\0${id}`) !== undefined;
  }

  /**
   * Refs matching `patterns` (full names or prefixes ending at a `/`), keyed by full name. What
   * each leads to is a commit ({@link remember}).
   */
  private async readRefs(patterns: readonly string[]): Promise<Map<string, RefRecord>> {
    const result = await this.forEachRef(["for-each-ref", REF_FORMAT, ...patterns]);
    const records = parseRefs(result.stdout);
    for (const record of records) {
      if (record.commit !== null) this.remember("commit", record.commit);
    }
    return new Map(records.map((record) => [record.ref, record]));
  }

  /**
   * Objects by full id; missing ids are absent. What this workspace read before comes from memory,
   * what a `cat-file --batch` reads now from that one, and the rest from one
   * `git cat-file --batch`, which is not started when nothing is left.
   */
  private async readObjects(ids: readonly string[]): Promise<Map<string, GitObject>> {
    const objects = new Map<string, GitObject>();
    const unknown: string[] = [];
    const waiting: Array<Promise<void>> = [];
    for (const id of new Set(ids)) {
      const known = this.remembered.get(`object\0${id}`) as GitObject | undefined;
      if (known !== undefined) {
        objects.set(id, known);
        continue;
      }
      const reading = this.readingObjects.get(id);
      if (reading === undefined) unknown.push(id);
      else {
        waiting.push(
          reading.then((object) => {
            if (object !== undefined) objects.set(id, object);
          }),
        );
      }
    }
    if (unknown.length > 0) {
      const batch = this.readBatch(unknown);
      const readings = unknown.map((id) => {
        const reading = batch.then((read) => read.get(id));
        // Awaited only by reads that come while it runs; this one awaits `batch` itself.
        reading.catch(() => {});
        this.readingObjects.set(id, reading);
        return [id, reading] as const;
      });
      const done = () => {
        for (const [id, reading] of readings) {
          if (this.readingObjects.get(id) === reading) this.readingObjects.delete(id);
        }
      };
      batch.then(done, done);
      waiting.push(
        batch.then((read) => {
          for (const [id, object] of read) objects.set(id, object);
        }),
      );
    }
    await Promise.all(waiting);
    return objects;
  }

  /** One `git cat-file --batch` of `ids`; each object found is kept in memory. */
  private async readBatch(ids: readonly string[]): Promise<Map<string, GitObject>> {
    const result = await this.git(["cat-file", "--batch"], { input: `${ids.join("\n")}\n` });
    const objects = new Map<string, GitObject>();
    for (const [id, object] of parseCatFileBatch(result.stdout)) {
      // A copy of its own: a slice would keep the whole batch's output alive.
      const kept: GitObject = { type: object.type, content: Buffer.from(object.content) };
      objects.set(id, kept);
      if (isObjectId(id)) this.remembered.set(`object\0${id}`, kept, kept.content.length);
    }
    return objects;
  }

  /**
   * `git <args>` (with `options.input`) for a read whose every object is named by its full id, so
   * that git's answer cannot change: answered from memory when this workspace ran it
   * before. An answer is kept only when `keep` says so (default: exit status 0), so a missing
   * object, which a later write may add, is asked again.
   */
  private async readById(
    args: readonly string[],
    options: GitRunOptions = {},
    keep: (result: GitRunResult) => boolean = SUCCEEDED,
  ): Promise<GitRunResult> {
    const input =
      options.input === undefined || typeof options.input === "string"
        ? (options.input ?? "")
        : Buffer.from(options.input).toString("latin1");
    if (!namesObjectsOnly(args, input)) return this.git(args, options);
    const key = `git\0${JSON.stringify([args, input])}`;
    const known = this.remembered.get(key) as GitRunResult | undefined;
    if (known !== undefined) return known;
    // The same read running now answers this one too.
    const asked = this.asking.get(key);
    if (asked !== undefined) return asked;
    const asking = this.git(args, options).then((result) => {
      if (keep(result)) {
        this.remembered.set(key, result, result.stdout.length + result.stderr.length);
      }
      return result;
    });
    this.asking.set(key, asking);
    const done = () => {
      if (this.asking.get(key) === asking) this.asking.delete(key);
    };
    asking.then(done, done);
    return asking;
  }

  /**
   * Writes `contents` as blobs with one `git hash-object -w --stdin-paths` and returns their ids in
   * the same order. The texts go through files named `0`, `1`, … in a private temp dir (git's
   * working directory), which is removed afterwards, also on failure. `--no-filters` stores the
   * bytes as given, whatever the repository's attributes or `core.autocrlf` say. git starts as
   * soon as the temp dir exists and gets the names once the files are written.
   */
  private async writeBlobs(contents: readonly string[]): Promise<string[]> {
    if (contents.length === 0) return [];
    const dir = await mkdtemp(join(tmpdir(), "c4visual-blobs-"));
    const hashObject = this.startGit(["hash-object", "-w", "--no-filters", "--stdin-paths"], {
      cwd: dir,
    });
    try {
      const names = contents.map((_, index) => String(index));
      await mapLimit(names, TEMP_FILE_CONCURRENCY, (name) =>
        writeFile(join(dir, name), contents[Number(name)] as string, "utf8"),
      );
      hashObject.write(`${names.join("\n")}\n`);
      // Nothing was read line by line, so the result's stdout holds every id.
      const result = await hashObject.close();
      const ids = result.stdout.toString("utf8").trimEnd().split("\n");
      if (ids.length !== contents.length || !ids.every(isObjectId)) {
        throw this.corrupt(`hash-object returned ${ids.length} ids for ${contents.length} files`);
      }
      return ids;
    } finally {
      // git's working directory is the temp dir, which Windows can't remove while git runs.
      await hashObject.close().catch(() => {});
      // Best effort: a leftover temp dir must not fail a commit whose objects are written.
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(
        () => {},
      );
    }
  }

  /**
   * Applies `edit` to `base` (`editTree`) and writes every new tree with one `git mktree -z
   * --batch`, started on the first tree unless `started` is one started before (closed here
   * either way): each tree goes in as one batch (ended by an empty record), and its id comes back
   * as a line before the parent tree that needs it is written.
   */
  private async writeTrees(
    base: { readonly tree: string; readonly entries: readonly ListedEntry[] } | null,
    edit: TreeEdit,
    started: GitProcess | null = null,
  ): Promise<string> {
    const mktree: { process: GitProcess | null } = { process: started };
    const writeTree: WriteTree = async (entries) => {
      mktree.process ??= this.startGit(["mktree", "-z", "--batch"]);
      const input: (string | Buffer)[] = [];
      for (const [name, entry] of entries) {
        // A name that is not UTF-8 goes back as the bytes the listing gave.
        input.push(`${entry.mode} ${entry.type} ${entry.oid}\t`, entry.rawName ?? name, "\0");
      }
      input.push("\0");
      mktree.process.write(
        Buffer.concat(input.map((part) => (typeof part === "string" ? Buffer.from(part) : part))),
      );
      const id = await mktree.process.readLine();
      if (!isObjectId(id)) throw this.corrupt(`mktree returned ${JSON.stringify(id)}`);
      return id;
    };
    try {
      const tree = await editTree(base, edit, writeTree);
      await mktree.process?.close();
      return tree;
    } catch (error) {
      // Ends the process if it is still waiting for input; its own failure is already `error`.
      await mktree.process?.close().catch(() => {});
      throw error;
    }
  }

  /** Throws `git-too-old` unless the git executable has `merge-tree --write-tree` (2.38). */
  private assertMergeTreeSupported(): Promise<void> {
    if (this.mergeTreeSupport === null) {
      const check = this.gitVersion().then((version) => {
        if (!supportsMergeTree(version)) {
          throw new WorkspaceError(
            "git-too-old",
            `git merge-tree --write-tree needs git >= 2.38, found ${version.text}`,
            { version: version.text, required: "2.38" },
          );
        }
      });
      // A failed check is not kept: the next call checks again (e.g. after a git upgrade).
      check.catch(() => {
        if (this.mergeTreeSupport === check) this.mergeTreeSupport = null;
      });
      this.mergeTreeSupport = check;
    }
    return this.mergeTreeSupport;
  }

  /**
   * One `git update-ref` (`args`, `input` on stdin), never throwing for its exit status. When a
   * lock file is in the way (`refs/heads/main.lock`, `packed-refs.lock`: another git process is
   * writing, e.g. the `pack-refs` of a `gc`) git waits its lock timeout (100 ms for a ref, 1 s
   * for `packed-refs`) and fails; the update then runs once more, as it does when Windows refused
   * such a file for a moment ({@link REFS_BUSY}). A second failure for a lock
   * means nobody released it: the callers throw `git-failed` (`details.reason` `locked`) once
   * they saw the refs hold what was expected, instead of a `RefConflict` that would read as
   * "the ref moved" for ever (the lock a killed git left is removed at startup,
   * {@link removeStaleLocks}). An update that failed for a lock changed nothing, so repeating it
   * is safe.
   */
  private async updateRef(args: readonly string[], input?: string): Promise<GitRunResult> {
    const options = { allowFailure: true, ...(input === undefined ? {} : { input }) };
    const first = await this.git(args, options);
    if (
      first.exitCode === 0 ||
      !(LOCK_FILE_EXISTS.test(first.stderr) || REFS_BUSY.test(first.stderr))
    ) {
      return first;
    }
    return this.git(args, options);
  }

  /**
   * Moves `ref` from `expected` to `value` and verifies that `verifyRef` holds `verifyValue`, in
   * one `git update-ref --stdin` transaction: both or nothing. Returns `null` on success, else the
   * `RefConflict` of the ref that moved (`ref` first). Other failures throw, also a lock file
   * that stays in the way ({@link updateRef}): both refs then hold what was expected, so nothing
   * moved.
   */
  private async compareAndSwapVerified(
    ref: string,
    value: string,
    expected: string,
    verifyRef: string,
    verifyValue: string,
  ): Promise<RefConflict | null> {
    const input = `update ${ref} ${value} ${expected}\nverify ${verifyRef} ${verifyValue}\n`;
    const result = await this.updateRef(["update-ref", "--stdin"], input);
    if (result.exitCode === 0) return null;
    const records = await this.readRefs([ref, verifyRef]);
    const actual = records.get(ref)?.object ?? null;
    if (actual !== expected) return { status: "conflict", ref, expected, actual };
    const verified = records.get(verifyRef)?.object ?? null;
    if (verified !== verifyValue) {
      return { status: "conflict", ref: verifyRef, expected: verifyValue, actual: verified };
    }
    if (LOCK_FILE_EXISTS.test(result.stderr)) throw lockedRef(ref, result);
    throw new WorkspaceError(
      "git-failed",
      `git update-ref --stdin failed (exit ${result.exitCode}): ${result.stderr.trim()}`,
      { command: "update-ref", ref },
    );
  }

  /**
   * `git update-ref <ref> <new> <expected|zero>`. Returns `null` on success, a `RefConflict` if the
   * ref doesn't hold the expected value. Other failures (permissions, disk, a lock file that
   * stays in the way: {@link updateRef}) throw.
   */
  private async compareAndSwap(
    ref: string,
    value: string,
    expected: string | null,
    receipt?: string,
  ): Promise<RefConflict | null> {
    const old = expected ?? zeroId(value);
    const result =
      receipt === undefined
        ? await this.updateRef(["update-ref", ref, value, old])
        : await this.updateRef(
            ["update-ref", "--stdin"],
            `update ${ref} ${value} ${old}\ncreate ${receipt} ${value}\n`,
          );
    if (result.exitCode === 0) return null;
    return this.refConflict(ref, expected, result);
  }

  /** Receipts are private refs, separate from every branch and tag a push can update. */
  commitReceiptRef(id: string): string {
    if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)) {
      throw new WorkspaceError("invalid-ref", "Expected a UUID for the commit receipt");
    }
    return checkRefName(`refs/c4visual/write/${id}`);
  }

  async removeCommitReceipt(id: string, commit: string): Promise<void> {
    const ref = this.commitReceiptRef(id);
    const result = await this.updateRef([
      "update-ref",
      "-d",
      ref,
      assertObjectId(commit, "commit"),
    ]);
    if (result.exitCode !== 0)
      throw new WorkspaceError("git-failed", "Could not remove the commit receipt", { ref });
  }

  /**
   * After a failed `update-ref`: a `RefConflict` if the ref doesn't hold `expected`; otherwise
   * throws `git-failed`, with `details.reason` `locked` when a lock file was in the way.
   */
  private async refConflict(
    ref: string,
    expected: string | null,
    result: GitRunResult,
  ): Promise<RefConflict> {
    const actual = (await this.readRefs([ref])).get(ref)?.object ?? null;
    if (actual !== expected) return { status: "conflict", ref, expected, actual };
    if (LOCK_FILE_EXISTS.test(result.stderr)) throw lockedRef(ref, result);
    throw new WorkspaceError(
      "git-failed",
      `git update-ref ${ref} failed (exit ${result.exitCode}): ${result.stderr.trim()}`,
      { command: "update-ref", ref },
    );
  }

  /**
   * The full name of the branch `HEAD` names (`refs/heads/main`), also when that branch has no
   * commit yet; `null` for a detached `HEAD` (`git symbolic-ref -q` exits 1).
   */
  private async headBranch(): Promise<string | null> {
    const result = await this.git(["symbolic-ref", "-q", "HEAD"], { allowFailure: true });
    if (result.exitCode === 1) return null;
    if (result.exitCode !== 0) throw this.failed("symbolic-ref", result);
    return result.stdout.toString("utf8").trim();
  }

  private failed(command: string, result: GitRunResult): WorkspaceError {
    return new WorkspaceError(
      "git-failed",
      `git ${command} failed (exit ${result.exitCode}): ${result.stderr.trim()}`,
      { command, exitCode: String(result.exitCode) },
    );
  }
}

/** git's message when a lock file is in the way of a ref update (`LC_ALL=C`, run-git.ts). */
const LOCK_FILE_EXISTS = /\.lock'?: File exists/;

/**
 * git's message when Windows refuses `packed-refs` or a lock file while another git process
 * replaces or removes it, e.g. when several proposals close at once (each deletes its branch, which
 * rewrites `packed-refs`). git does not wait for this as it does for a lock that exists, and it has
 * changed nothing; a moment later the file can be opened again.
 */
const REFS_BUSY = /(?:packed-refs|\.lock)'?: Permission denied/;

/** The `git-failed` of a ref update that a lock file blocked twice (`GitWorkspace.updateRef`). */
function lockedRef(ref: string, result: GitRunResult): WorkspaceError {
  return new WorkspaceError(
    "git-failed",
    `git update-ref ${ref} failed: a lock file stays in the way (exit ${result.exitCode}): ${result.stderr.trim()}`,
    { command: "update-ref", ref, reason: "locked" },
  );
}

function normalizeChanges(changes: FileChanges): {
  upserts: Map<string, string>;
  deletes: string[];
} {
  const upserts = new Map<string, string>();
  for (const [raw, content] of changes.upsert ?? []) {
    const path = normalizeWorkspacePath(raw);
    if (upserts.has(path)) {
      throw new WorkspaceError("invalid-changes", `Path upserted twice: ${path}`, { path });
    }
    upserts.set(path, toLf(content));
  }
  const deletes = new Set<string>();
  for (const raw of changes.delete ?? []) {
    const path = normalizeWorkspacePath(raw);
    if (upserts.has(path)) {
      throw new WorkspaceError("invalid-changes", `Path both upserted and deleted: ${path}`, {
        path,
      });
    }
    deletes.add(path);
  }
  const sortedUpserts = new Map([...upserts].sort(([a], [b]) => comparePaths(a, b)));
  return { upserts: sortedUpserts, deletes: [...deletes].sort(comparePaths) };
}

/**
 * The edited texts of non-conflicted paths of a merge (`CommitMergeRequest.edits`), by
 * normalized path with LF line endings. Refuses a path given twice (`duplicate-path`) and a
 * conflicted one (`conflicted`): a conflict takes a resolution. That each path holds a regular
 * file of the merged tree is {@link requireRegularFiles}'s check.
 */
function normalizeEdits(
  merge: MergeTreeResult,
  edits: ReadonlyMap<string, string>,
): Map<string, string> {
  const conflicted = new Set(
    merge.status === "conflicted" ? merge.conflicts.map((conflict) => conflict.path) : [],
  );
  const byPath = new Map<string, string>();
  for (const [raw, content] of edits) {
    const path = normalizeWorkspacePath(raw);
    if (byPath.has(path)) {
      throw new WorkspaceError("invalid-changes", `Path edited twice: ${path}`, {
        path,
        reason: "duplicate-path",
      });
    }
    if (conflicted.has(path)) {
      throw new WorkspaceError("invalid-changes", `Path is conflicted: ${path}`, {
        path,
        reason: "conflicted",
      });
    }
    byPath.set(path, toLf(content));
  }
  return byPath;
}

/** File modes of a regular file in a git tree: an edit keeps one of them. */
const REGULAR_FILE_MODES = new Set(["100644", "100755"]);

/**
 * Refuses an edit of a path the merged tree (`entries`, its recursive listing) holds no regular
 * file at: missing, a directory, a symlink or a submodule (`invalid-changes`, `not-in-merge`).
 */
function requireRegularFiles(entries: readonly ListedEntry[], paths: Iterable<string>): void {
  const files = new Set(
    entries
      .filter(
        (entry) =>
          entry.type === "blob" &&
          entry.rawPath === undefined &&
          REGULAR_FILE_MODES.has(entry.mode),
      )
      .map((entry) => entry.path),
  );
  for (const path of paths) {
    if (!files.has(path)) {
      throw new WorkspaceError("invalid-changes", `No file to edit in the merge: ${path}`, {
        path,
        reason: "not-in-merge",
      });
    }
  }
}

/**
 * The tree edits that resolve a merge's conflicts on the merged tree: edited texts, sides taken
 * (that stage's blob and mode) and deletes. Refuses a conflicted path without a resolution and a
 * resolution for a path that is not conflicted.
 */
function resolveConflicts(
  merge: MergeTreeResult,
  resolutions: ReadonlyMap<string, MergeResolution>,
): { contents: Map<string, string>; taken: Map<string, MergeStage>; deletes: string[] } {
  const conflicts = merge.status === "conflicted" ? merge.conflicts : [];
  const conflicted = new Set(conflicts.map((conflict) => conflict.path));
  const byPath = new Map<string, MergeResolution>();
  for (const [raw, resolution] of resolutions) {
    const path = normalizeWorkspacePath(raw);
    if (byPath.has(path)) {
      throw new WorkspaceError("invalid-changes", `Path resolved twice: ${path}`, { path });
    }
    if (!conflicted.has(path)) {
      throw new WorkspaceError("invalid-changes", `Path is not conflicted: ${path}`, {
        path,
        reason: "not-conflicted",
      });
    }
    byPath.set(path, resolution);
  }

  const contents = new Map<string, string>();
  const taken = new Map<string, MergeStage>();
  const deletes: string[] = [];
  for (const conflict of conflicts) {
    const resolution = byPath.get(conflict.path);
    if (resolution === undefined) {
      throw new WorkspaceError("unresolved-conflict", `No resolution for ${conflict.path}`, {
        path: conflict.path,
        kind: conflict.kind,
      });
    }
    if ("content" in resolution) {
      contents.set(conflict.path, toLf(resolution.content));
    } else if ("take" in resolution) {
      const stage = conflict.stages[resolution.take];
      if (stage) taken.set(conflict.path, stage);
      else deletes.push(conflict.path);
    } else {
      deletes.push(conflict.path);
    }
  }
  return { contents, taken, deletes };
}
