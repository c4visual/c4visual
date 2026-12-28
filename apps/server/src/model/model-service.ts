import {
  CommitId,
  compareRefs,
  type FileChange,
  type FileChanges,
  isWorkspaceFilePath,
  movedPathsProblem,
  type Origin,
  parseScenarioArchiveRef,
  type RefInfo,
  refKind,
  SCENARIO_ARCHIVE_PREFIX,
  snapshotNoteOf,
  snapshotTagMessage,
  withMovedPaths,
} from "@c4visual/api-contract";
import type { ApplyOptions, ApplyResult, CompileResult } from "@c4visual/engine";
import {
  contentIdOf,
  type DocumentFile,
  type DocumentList,
  documentFileOf,
  documentList,
  type EditOperation,
  findMergeCaseTwin,
  isDocumentPath,
  type MovedPaths,
  movedPathsOf,
  type RenamedKeys,
} from "@c4visual/model";
import {
  type CommitResult,
  DEMO_REFS_PREFIX,
  type FileSet,
  type GitWorkspace,
  type MergeResolution,
  type MergeTreeResult,
  type PathCommit,
  type RefConflict,
  type RefHead,
  type Signature,
  type TrailerCommit,
  toStoredText,
  type WorkspaceFileInfo,
} from "@c4visual/workspace";
import { ApiProblem } from "../errors.ts";
import { type AuditActor, noAudit, type RecordAudit, recordAuditSafely } from "../write/audit.ts";
import { caseTwinOf, caseTwinProblem } from "../write/case-twins.ts";
import { type WriteGate, writeGate } from "../write/gate.ts";
import { withTrailers } from "../write/trailers.ts";
import {
  type AppCommit,
  appCommitPlanned,
  noAppCommits,
  type RecordAppCommit,
} from "./app-commits.ts";
import type { CompareDiagramPair, CompareDiagramsFunction } from "./compare-diagrams.ts";
import type {
  CompileCache,
  CompileCachePrunePolicy,
  CompileCachePruneResult,
  CompileCacheStats,
} from "./compile-cache.ts";
import type { DiagramBranchesFunction, DiagramNodesFunction } from "./diagram-nodes.ts";
import type { DirectCommitIntents } from "./direct-commit-intents.ts";
import { comparableFiles, documentMark } from "./documents.ts";
import { ByteLruCache, LruCache } from "./lru.ts";

/**
 * The engine's `compile`; the app runs it in worker threads (`CompilePool.compile`,
 * model/compile-pool.ts). Injectable for tests.
 */
export type CompileFunction = (
  files: FileSet,
  /**
   * The Markdown files (spec 1.6), with their content ids, never their texts. Without a list the engine
   * takes them for unknown and calls none missing, so whoever gates or shows findings passes one.
   */
  documents?: DocumentList,
) => Promise<CompileResult>;

/**
 * The engine's `applyOperations`: it links the workspace and compiles the result, so the
 * app runs it in the compile pool's worker threads too (`CompilePool.applyOperations`).
 * Injectable for tests.
 */
export type ApplyOperationsFunction = (
  files: FileSet,
  operations: readonly EditOperation[],
  options?: ApplyOptions,
) => Promise<ApplyResult>;

/** The compiled workspace at a ref. */
export interface CompiledRef {
  /** The commit the ref pointed to (for a commit id: the id itself). */
  readonly commit: string;
  readonly result: CompileResult;
}

/** One file of a change set compared with the base tree. */
export interface OverlayFile {
  readonly path: string;
  /** `deleted`: a path of `FileChanges.delete` (it exists at the base). */
  readonly change: FileChange | "deleted";
}

/** A change set laid over a tree and compiled, not committed (preview, staging). */
export interface OverlayCompile {
  /** The commit the changes were laid over; `null` for the empty tree. */
  readonly baseCommit: string | null;
  /** The compiled base (from the cache); `null` for the empty tree. */
  readonly base: CompileResult | null;
  /** Every file of the overlaid workspace. */
  readonly files: FileSet;
  /** Its Markdown files, those of the change set included. */
  readonly documents: DocumentList;
  /** The change set's paths, sorted, against the base. */
  readonly changes: readonly OverlayFile[];
  /**
   * The change set as git stores it and its reads return it: every upsert's text without a
   * leading BOM and with LF line endings (`toStoredText`), in the change set's order. What was
   * compared with the base and compiled, so what a caller commits.
   */
  readonly stored: FileChanges;
  /**
   * The files the change set moves: `movedPathsOf` against the base, merged with the client's
   * recorded moves (`OverlayOptions.movedPaths`, `withMovedPaths`).
   */
  readonly movedPaths: MovedPaths;
  /** The "no new errors" gate of the change (write/gate.ts): base → result. */
  readonly gate: WriteGate;
  readonly result: CompileResult;
}

/**
 * A merge of two commits without a working tree (`GitWorkspace.mergeTree`; a `MergeTreeResult`
 * fits): `ours` the first parent (the target head of a proposal merge), `theirs` the second (the
 * proposal head), `tree` the merged root tree.
 */
export interface MergedTree {
  readonly ours: string;
  readonly theirs: string;
  readonly tree: string;
}

/** A compiled tree: its workspace files and their compile. Shared between callers: read-only. */
export interface CompiledFiles {
  /** Every workspace file of the tree, sorted, as `GitWorkspace.readFiles` returns them. */
  readonly files: FileSet;
  /** Its Markdown files ({@link ModelService.readDocuments}). */
  readonly documents: DocumentList;
  readonly result: CompileResult;
}

export interface OverlayOptions {
  /** Keys the change renames, so the gate maps inherited findings onto the new keys. */
  readonly renamedKeys?: RenamedKeys | undefined;
  /**
   * Files a client recorded as moved (the editor's moves, also of a file edited as well):
   * each must pair a deleted path with an upsert of a path the base lacks (`movedPathsProblem`),
   * and they are merged with `movedPathsOf` (`withMovedPaths`), so the gate maps the moved file's
   * inherited findings onto its new path.
   */
  readonly movedPaths?: MovedPaths | undefined;
}

export interface CommitFilesRequest {
  /** Branch short name (`main`, `scenario/erp-2027`). */
  readonly ref: string;
  /** Compare-and-swap expectation and parent; `null` = the branch must not exist yet. */
  readonly expectedParent: string | null;
  /** The change set (checked: normalized workspace paths, each once; LF text). */
  readonly changes: FileChanges;
  readonly author: Signature;
  /** The commit message; the app's trailers are appended. */
  readonly message: string;
  /**
   * The compile result of `expectedParent`'s tree with `changes` laid over it (the staged
   * compile), stored for the new commit so it is never compiled again.
   */
  readonly compiled?: CompileResult;
  /**
   * Called with the new commit before the branch moves (`GitWorkspace`'s `beforeRefUpdate`): a
   * proposal records its write intent there, so a failure after the ref moved can be finished.
   */
  readonly beforeRefUpdate?: ((commit: string) => Promise<void>) | undefined;
}

/** What a commit records besides its content (ADR-0021): trailers and the audit event. */
export interface CommitMeta {
  /** Interview lookup hints; never proof of recovery ownership. */
  readonly interview?: { readonly id: string; readonly attemptId: string };
  /** The `C4visual-Origin` trailer and the audit event's origin. */
  readonly origin: Origin;
  /** One `C4visual-Renamed-Key: <from> -> <to>` trailer per entry. */
  readonly renamedKeys?: RenamedKeys | undefined;
  /**
   * One `C4visual-Moved-Path: <from> -> <to>` trailer per entry: the moves a client recorded
   * for the save, as `compileOverlay` checked them.
   */
  readonly movedPaths?: MovedPaths | undefined;
  /** Who writes, for the audit. */
  readonly actor: AuditActor;
  /**
   * The audit event's `old`, when the action began before this commit: a proposal create made
   * the branch at the base just before, so its one event says `old: null` (created). Default:
   * `expectedParent`.
   */
  readonly auditOld?: string | null;
}

/** A merge commit onto a branch ({@link ModelService.commitMerge}). */
export interface CommitMergeFilesRequest {
  /**
   * Branch short name the merge moves (`main`, `scenario/erp-2027`; a refreshed `proposal/<n>`):
   * the first parent.
   */
  readonly ref: string;
  /**
   * `GitWorkspace.mergeTree(ref head, merged head)`: `ours` is the compare-and-swap expectation
   * of `ref`, `theirs` the second parent. Clean, or conflicted with `resolutions`.
   */
  readonly merge: MergeTreeResult;
  /**
   * Branch short name that must still point to `merge.theirs` (the proposal branch of a merge,
   * the target of a refresh).
   */
  readonly mergeParentRef: string;
  /**
   * One resolution per conflicted path of `merge` (a refresh an Expert resolved); none for a clean
   * merge. Callers check them first (exactly the conflicts, no markers).
   */
  readonly resolutions?: ReadonlyMap<string, MergeResolution> | undefined;
  /**
   * Edited texts of non-conflicted files of `merge` (ADR-0023 update 2026-11-16), written
   * over the merged tree (`GitWorkspace.commitMerge`'s `edits`). Callers check them first (a text
   * file of the merged tree, no markers).
   */
  readonly edits?: ReadonlyMap<string, string> | undefined;
  readonly author: Signature;
  /** The commit message; the app's trailers are appended. */
  readonly message: string;
  /**
   * The compile of the merged tree (`compileTree(merge)`, with resolutions
   * `compileResolved(merge, …)`), stored for the merge commit.
   */
  readonly compiled: CompileResult;
  /** The workspace paths the merge changes on `ref`, for the audit. */
  readonly paths: readonly string[];
  /** Exact final workspace paths, including applied conflict resolutions. */
  readonly mergedPaths: readonly string[];
  /**
   * The keys the merge renames on `ref` (a proposal's composed renames, `proposalRenamedKeys`):
   * no trailer, the merged commits carry theirs. Only for the {@link KeysRenamedListener}s, so
   * app data keyed by element (ADR-0044) follows a rename merged into `main`.
   */
  readonly renamedKeys?: RenamedKeys | undefined;
  /**
   * Called with the new commit before the branch moves (`GitWorkspace`'s `beforeRefUpdate`): a
   * proposal records its write intent there, so a failure after the ref moved can be finished.
   */
  readonly beforeRefUpdate?: ((commit: string) => Promise<void>) | undefined;
}

/** Keys the app renamed in a commit onto `ref`. */
export interface ScenarioRename {
  readonly ref: string;
  readonly commit: string;
  readonly renamedKeys: RenamedKeys;
}

/**
 * Told after a commit moved `main` with renamed keys (ADR-0044): an editor save or edit with
 * `renamedKeys`, or a proposal merge whose commits renamed keys. App data anchored by element key
 * (comments) moves to the new keys in the same write. A failure is logged at error and the
 * commit stands, as for the audit.
 */
export type KeysRenamedListener = (renamed: {
  readonly commit: string;
  readonly renamedKeys: RenamedKeys;
}) => Promise<void>;

/** Where a failed audit record is logged (Fastify's logger fits). */
export interface ErrorLog {
  error(object: object, message: string): void;
}

export interface ModelServiceOptions {
  /** Selected immutable diagram comparison; production always supplies the existing worker pool. */
  readonly compareDiagrams?: CompareDiagramsFunction;
  /** Reads a BPMN file's flow nodes; production always supplies the existing worker pool. */
  readonly diagramNodes?: DiagramNodesFunction;
  /** Reads the branches a BPMN file draws, in the same pool. */
  readonly diagramBranches?: DiagramBranchesFunction;
  /** The company repository; opened lazily, on first use. */
  readonly workspace: () => Promise<GitWorkspace>;
  readonly cache: CompileCache;
  readonly compile: CompileFunction;
  /** Plans edit operations ({@link ModelService.applyOperations}). */
  readonly applyOperations: ApplyOperationsFunction;
  /**
   * Compiled merge trees kept in memory ({@link ModelService.compileTree}). Default:
   * {@link DEFAULT_MERGE_CACHE_SIZE}.
   */
  readonly mergeCacheSize?: number;
  /**
   * The bound of the workspace files kept in memory by commit ({@link ModelService.readFiles},
   * {@link ModelService.readFile}), in bytes. Default: {@link DEFAULT_FILE_CACHE_BYTES}.
   */
  readonly fileCacheBytes?: number;
  /** The audit port, called after every ref update. Default: {@link noAudit}. */
  readonly recordAudit?: RecordAudit;
  /**
   * Records each commit the service wrote (`app_commits`), before and independent of the
   * audit event. Default: {@link noAppCommits}.
   */
  readonly recordAppCommit?: RecordAppCommit;
  readonly directCommits?: DirectCommitIntents;
  /** Logs a failed audit or app-commit record (the write stands). Default: `console.error`. */
  readonly log?: ErrorLog;
  /**
   * The public demo (ADR-0037): a full commit id resolves only when it is one of the commits its
   * content check verified commit by commit against the demo layer, or a commit a ref reaches
   * that descends from a verified root: what the app wrote on top of the demo since
   * ({@link ModelService.resolve}). Nothing else the object store keeps resolves. While
   * `verified()` is `null` (the repository held no demo at startup), a commit a ref reaches
   * resolves, so the demo load itself works. Default: none, any commit git has.
   */
  readonly verifiedCommits?: VerifiedCommits;
}

/** The commits a public demo serves by id (`PublicDemoCommits`); `null`: none verified yet. */
export interface VerifiedCommits {
  verified(): {
    readonly commits: ReadonlySet<string>;
    /** The verified roots: every verified commit descends from one. */
    readonly roots: readonly string[];
  } | null;
}

/**
 * The snapshot tag `name` (`snapshot/<slug>`) as the ref list shows it, from its listed head
 * (`GitWorkspace.listRefHeads`): the tagged commit with its date and author, and an annotated
 * tag's tagger and note.
 */
function snapshotInfo(name: string, head: RefHead): RefInfo {
  const { commit, committedAt, author } = head;
  const ref = { name, kind: "snapshot", commit, committedAt, author } as const;
  if (head.tagger === null || head.message === null) return ref;
  return {
    ...ref,
    snapshot: {
      createdAt: head.tagger.date,
      createdBy: head.tagger.name,
      note: snapshotNoteOf(name, head.message),
    },
  };
}

/**
 * The full name of a managed ref name (`refKind`), as `ModelService.resolve` reads it, or `null`
 * for a name that is not managed.
 */
export function fullRefName(ref: string): string | null {
  const kind = refKind(ref);
  if (kind === undefined) return null;
  return kind === "snapshot" ? `${TAGS}${ref}` : kind === "demo" ? `refs/${ref}` : `${HEADS}${ref}`;
}

const HEADS = "refs/heads/";
const TAGS = "refs/tags/";

function byPath(a: { readonly path: string }, b: { readonly path: string }): number {
  return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
}

/** Compiled merge trees kept in memory by default: a few reviews of open proposals at once. */
export const DEFAULT_MERGE_CACHE_SIZE = 16;

/**
 * The bytes of workspace files kept in memory by commit by default (64 MiB): a few dozen commits
 * of a workspace of a few megabytes, the heads the editors load and the bases of the reviews.
 */
export const DEFAULT_FILE_CACHE_BYTES = 64 * 1024 * 1024;

/** The most bytes {@link ModelService.readFileVersions} reads at once. */
const FILE_VERSIONS_BYTES = 32 * 1024 * 1024;

/** What {@link ModelService} keeps by commit: every workspace file, the documents, or one text. */
type FileRead =
  | { readonly files: FileSet }
  | { readonly documents: DocumentList }
  | { readonly text: string | null };

/** What a document entry takes in memory beside its path: its id and the object. */
const DOCUMENT_ENTRY_BYTES = 100;

/** The bytes a file read takes in the cache: its paths' and texts' UTF-8 bytes. */
function fileReadBytes(key: string, read: FileRead): number {
  let bytes = Buffer.byteLength(key);
  if ("text" in read) return bytes + (read.text === null ? 0 : Buffer.byteLength(read.text));
  if ("documents" in read) {
    for (const { path } of read.documents) bytes += Buffer.byteLength(path) + DOCUMENT_ENTRY_BYTES;
    return bytes;
  }
  for (const [path, content] of read.files) {
    bytes += Buffer.byteLength(path) + Buffer.byteLength(content);
  }
  return bytes;
}

/** A full commit id: its tree never changes, so what is read of it can be kept. */
function isCommitId(rev: string): boolean {
  return CommitId.safeParse(rev).success;
}

/**
 * The one way to the compiled company model of a ref (overview §4-§7): REST routes, the upload
 * flow and the MCP endpoint all go through it, so every caller shares the compile cache
 * (by commit SHA) and the same ref rules. Authorization is not its job: callers check roles and
 * department scope first (invariant 8).
 *
 * A `ref` is a managed ref name (`main`, `scenario/<slug>`, `proposal/<id>`: branches;
 * `snapshot/<slug>`: tags) or a full commit id.
 */
export class ModelService {
  private readonly workspace: () => Promise<GitWorkspace>;
  private readonly cache: CompileCache;
  /** With the documents always named here, so no compile of a tree forgets them. */
  private readonly compile: (files: FileSet, documents: DocumentList) => Promise<CompileResult>;
  private readonly plan: ApplyOperationsFunction;
  private readonly diagramComparison: CompareDiagramsFunction | undefined;
  private readonly readDiagramNodes: DiagramNodesFunction | undefined;
  private readonly readDiagramBranches: DiagramBranchesFunction | undefined;
  private readonly recordAudit: RecordAudit;
  private readonly recordAppCommit: RecordAppCommit;
  private readonly directCommits: DirectCommitIntents | undefined;
  private readonly log: ErrorLog;
  /** Compiled merge trees by `<ours>.<theirs>.<engine version>` (see {@link compileTree}). */
  private readonly merges: LruCache<string, CompiledFiles>;
  /** Merge compiles in flight, by the same key: concurrent reviews share one. */
  private readonly pendingMerges = new Map<string, Promise<CompiledFiles>>();
  private mergeCounts = { hits: 0, compiles: 0 };
  /**
   * Workspace files by commit (key: the commit id) and single files (key: `<commit>:<path>`),
   * bounded by bytes (see {@link readFiles}).
   */
  private readonly fileReads: ByteLruCache<string, FileRead>;
  /** The last answer of {@link pictureUses}, with the heads it was read at. */
  private pictures:
    | { readonly key: string; readonly uses: ReadonlyMap<string, readonly string[]> }
    | undefined;
  /** `readFiles` of a commit in flight: concurrent reads share one. */
  private readonly pendingFileReads = new Map<string, Promise<FileSet>>();
  /** `readDocuments` of a commit in flight, as {@link pendingFileReads}. */
  private readonly pendingDocumentReads = new Map<string, Promise<DocumentList>>();
  /** {@link ModelServiceOptions.verifiedCommits}. */
  private readonly verifiedCommits: VerifiedCommits | undefined;
  /** {@link onKeysRenamedOnMain}'s listeners, called in registration order. */
  private readonly renameListeners: KeysRenamedListener[] = [];
  private readonly scenarioRenames: ((renamed: ScenarioRename) => Promise<void> | void)[] = [];
  /**
   * The commits {@link onVerifiedDemo} found descending from the verified roots of `demo`, for
   * that answer of `verifiedCommits`; starts over with another.
   */
  private written: { readonly demo: object | null; readonly commits: Set<string> } = {
    demo: null,
    commits: new Set(),
  };
  /**
   * The commits found reachable from the ref heads `heads` (sorted, comma-joined): the heads
   * themselves and each commit {@link reachedByRef} found below one. Starts over when the heads
   * change.
   */
  private reachable: { readonly heads: string; readonly commits: Set<string> } = {
    heads: "",
    commits: new Set(),
  };

  constructor(options: ModelServiceOptions) {
    this.workspace = options.workspace;
    this.cache = options.cache;
    this.compile = options.compile;
    this.plan = options.applyOperations;
    this.diagramComparison = options.compareDiagrams;
    this.readDiagramNodes = options.diagramNodes;
    this.readDiagramBranches = options.diagramBranches;
    this.recordAudit = options.recordAudit ?? noAudit;
    this.recordAppCommit = options.recordAppCommit ?? noAppCommits;
    this.directCommits = options.directCommits;
    this.log = options.log ?? { error: (object, message) => console.error(message, object) };
    this.merges = new LruCache(options.mergeCacheSize ?? DEFAULT_MERGE_CACHE_SIZE);
    this.fileReads = new ByteLruCache(options.fileCacheBytes ?? DEFAULT_FILE_CACHE_BYTES);
    this.verifiedCommits = options.verifiedCommits;
  }

  /** Empty comparisons need no worker; all selected XML parsing runs through the injected pool. */
  compareDiagrams(pairs: readonly CompareDiagramPair[]): ReturnType<CompareDiagramsFunction> {
    if (pairs.length === 0) return Promise.resolve([]);
    if (this.diagramComparison === undefined)
      throw new Error("diagram comparison worker is not configured");
    return this.diagramComparison(pairs);
  }

  /** The flow nodes of a BPMN file's text, `null` if it does not parse; parsed by the pool. */
  diagramNodes(xml: string): ReturnType<DiagramNodesFunction> {
    if (this.readDiagramNodes === undefined)
      throw new Error("diagram reading worker is not configured");
    return this.readDiagramNodes(xml);
  }

  /** The branches a BPMN file's text draws, `null` if it does not parse; parsed by the pool. */
  diagramBranches(xml: string): ReturnType<DiagramBranchesFunction> {
    if (this.readDiagramBranches === undefined)
      throw new Error("diagram reading worker is not configured");
    return this.readDiagramBranches(xml);
  }

  /** The compiler's version (`engineVersion()`), part of every cache key. */
  get engineVersion(): string {
    return this.cache.engineVersion;
  }

  /** Where the compile cache answered from so far (memory, database, compile). */
  get cacheStats(): CompileCacheStats {
    return this.cache.stats;
  }

  /** How often {@link compileTree} answered from memory and how often it compiled. */
  get mergeCacheStats(): { readonly hits: number; readonly compiles: number } {
    return { ...this.mergeCounts };
  }

  /**
   * Managed branches and tags (`refKind`) and the read-only demo refs (`refs/demo/*`, ADR-0035),
   * sorted with `compareRefs`. A snapshot made by an annotated tag carries its tagger's date and
   * name and its note (`RefInfo.snapshot`). A branch or tag whose name reads as a demo ref
   * (`refs/heads/demo/x`) is not one and is left out: `demo/x` always names `refs/demo/x`, and a
   * deeper ref below `refs/demo/` is none. One `for-each-ref` lists them all with each head's
   * committer date and author (`GitWorkspace.listRefHeads`), and one `cat-file --batch`
   * reads the annotated tags, if there are any.
   */
  async listRefs(): Promise<RefInfo[]> {
    const workspace = await this.workspace();
    const refs: RefInfo[] = [];
    for (const head of await workspace.listRefHeads([HEADS, TAGS, DEMO_REFS_PREFIX])) {
      const { commit, committedAt, author } = head;
      if (head.ref.startsWith(HEADS)) {
        const name = head.ref.slice(HEADS.length);
        const kind = refKind(name);
        if (kind !== undefined && kind !== "snapshot" && kind !== "demo") {
          refs.push({ name, kind, commit, committedAt, author });
        }
      } else if (head.ref.startsWith(TAGS)) {
        const name = head.ref.slice(TAGS.length);
        if (refKind(name) === "snapshot") refs.push(snapshotInfo(name, head));
      } else if (!head.ref.slice(DEMO_REFS_PREFIX.length).includes("/")) {
        const name = head.ref.slice("refs/".length);
        if (refKind(name) === "demo")
          refs.push({ name, kind: "demo", commit, committedAt, author });
      }
    }
    return refs.sort(compareRefs);
  }

  /**
   * Takes the snapshot `request.name` (`snapshot/<slug>`): an annotated tag on the commit
   * `request.commit` with `request.tagger` and the note in its message (`GitWorkspace.createTag`,
   * create-only, never moved). On success the audit port records the ref creation with the origin
   * `ref` (old `null`, new the tagged commit, no paths) through `recordAuditSafely`, and the
   * answer is the snapshot as {@link listRefs} lists it, read the same way: the tags' listing
   * gives the tagged commit's date and author too (`GitWorkspace.listRefHeads`), so no
   * commit is read. An existing tag is a `RefConflict` and nothing changes. Callers authorize
   * first; there is no gate, no file content is written.
   */
  async createSnapshot(
    request: {
      readonly name: string;
      readonly commit: string;
      readonly tagger: Signature;
      readonly note?: string | undefined;
    },
    actor: AuditActor,
  ): Promise<RefInfo | RefConflict> {
    const workspace = await this.workspace();
    const result = await workspace.createTag({
      name: `refs/tags/${request.name}`,
      target: request.commit,
      tagger: request.tagger,
      message: snapshotTagMessage(request.name, request.note),
    });
    if (result.status !== "created") return result;
    await recordAuditSafely(
      this.recordAudit,
      {
        type: "ref-update",
        actor,
        origin: "ref",
        ref: request.name,
        old: null,
        new: result.commit,
        paths: [],
      },
      this.log,
      { ref: request.name, commit: result.commit },
    );
    const created = (await workspace.listRefHeads([TAGS])).find((tag) => tag.ref === result.ref);
    if (created === undefined) throw new Error(`the created tag ${result.ref} is not listed`);
    return snapshotInfo(created.ref.slice(TAGS.length), created);
  }

  /**
   * Prunes the compile cache's table by `policy` (`CompileCache.prune`), keeping the
   * results of every commit a branch or tag points to: `main`, scenarios, open proposals'
   * heads, snapshots.
   */
  async pruneCache(
    policy: CompileCachePrunePolicy,
    now: Date = new Date(),
  ): Promise<CompileCachePruneResult> {
    return this.cache.prune(policy, () => this.refCommits(), now);
  }

  /**
   * The commits of every branch and tag of the repository, managed or not, and of the demo refs
   * (ADR-0035).
   */
  private async refCommits(): Promise<string[]> {
    const workspace = await this.workspace();
    const [branches, tags, demos] = await Promise.all([
      workspace.listBranches(),
      workspace.listTags(),
      workspace.listDemoRefs(),
    ]);
    return [...branches, ...tags, ...demos].map(({ commit }) => commit);
  }

  /**
   * The commits of `head`'s first-parent history that changed a line matching `pattern` in one of
   * `paths`, newest first, at most `limit` (`GitWorkspace.commitsChanging`): the „Statusverlauf“
   * of a process (#402); `pattern` `null`: every commit that changed one of them, for the versions of a
   * document (#558). Reads git only; the caller checks the reader's rights.
   */
  async commitsChanging(
    head: string,
    paths: readonly string[],
    pattern: string | null,
    limit: number,
  ): Promise<PathCommit[]> {
    return (await this.workspace()).commitsChanging(head, paths, pattern, limit);
  }

  /** The commits of `line` that changed `paths` (`GitWorkspace.commitsChangingAlong`). */
  async commitsChangingAlong(
    line: readonly string[],
    paths: readonly string[],
    pattern: string | null,
  ): Promise<PathCommit[]> {
    return (await this.workspace()).commitsChangingAlong(line, paths, pattern);
  }

  /**
   * The texts of `paths` at many `commits` (full ids), by `<commit>:<path>`, with two git
   * processes for all of them (`GitWorkspace.readFileVersions`): the „Statusverlauf“ reads a page
   * of a file's history with it. Not kept in memory here; a version it does not answer is absent
   * and read with {@link readFile}, as one past {@link FILE_VERSIONS_BYTES}; `absent` is filled with the
   * names no file has.
   */
  async readFileVersions(
    commits: Iterable<string>,
    paths: Iterable<string>,
    absent?: Set<string>,
  ): Promise<ReadonlyMap<string, string>> {
    return (await this.workspace()).readFileVersions(commits, paths, FILE_VERSIONS_BYTES, absent);
  }

  /**
   * The `key` trailers of the commits of `from..to` (`GitWorkspace.trailersBetween`, oldest
   * first): the „Statusverlauf“ follows a process's renames and moves by them (#424). The caller
   * keeps only the app's own commits.
   */
  async trailersBetween(from: string | null, to: string, key: string): Promise<TrailerCommit[]> {
    return (await this.workspace()).trailersBetween(from, to, key);
  }

  /**
   * Every commit `commit` reaches, itself included, with its parents, without those `from` reaches
   * (`GitWorkspace.commitParents`).
   */
  async commitParents(
    commit: string,
    from: string | null = null,
  ): Promise<ReadonlyMap<string, readonly string[]>> {
    return (await this.workspace()).commitParents(commit, from);
  }

  /** Whether git has the commit at this moment (`GitWorkspace.holdsCommit`). */
  async holdsCommit(commit: string): Promise<boolean> {
    return (await this.workspace()).holdsCommit(commit);
  }

  /** The best common ancestor of two commits, or `null` for unrelated histories. */
  async mergeBase(a: string, b: string): Promise<string | null> {
    return (await this.workspace()).mergeBase(a, b);
  }

  /** The branches with their heads: one git process, no dates and authors as in {@link listRefs}. */
  async listBranchHeads(): Promise<{ readonly ref: string; readonly head: string }[]> {
    const branches = await (await this.workspace()).listBranches();
    return branches.map(({ name, commit }) => ({ ref: name, head: commit }));
  }

  /** The head of the newest archive of `scenario/<slug>`, or `null`. */
  async archivedScenarioHead(slug: string): Promise<string | null> {
    let newest: { readonly generation: number; readonly commit: string } | null = null;
    for (const { ref, commit } of await (await this.workspace()).listArchiveRefs(
      SCENARIO_ARCHIVE_PREFIX,
    )) {
      const parsed = parseScenarioArchiveRef(ref);
      if (parsed?.slug !== slug || parsed.generation < (newest?.generation ?? 0)) continue;
      newest = { generation: parsed.generation, commit };
    }
    return newest?.commit ?? null;
  }

  /** Whether commit `a` is an ancestor of (or is) `b` (`GitWorkspace.isAncestor`). */
  async isAncestor(a: string, b: string): Promise<boolean> {
    return (await this.workspace()).isAncestor(a, b);
  }

  /**
   * The compile of a file set that is no commit's, in the compile pool and never kept: the
   * „Statusverlauf“ compiles one department file at a time this way, so it never displaces the
   * models of the compile cache (#424). Without the documents: it reads statuses only.
   */
  compileUncached(files: FileSet): Promise<CompileResult> {
    return this.compile(files, []);
  }

  /**
   * The compile of an older version somebody looks for something in (#571), full commit id: from memory when it is
   * there, else read and compiled without being kept, neither its files nor its model, so a walk through the
   * history displaces nothing the open pages need.
   */
  async compileOld(commit: string): Promise<CompileResult> {
    if (this.cache.has(commit)) return this.compiledAt(commit);
    const workspace = await this.workspace();
    const [files, documents] = await Promise.all([
      workspace.readFiles(commit),
      workspace.readDocuments(commit, contentIdOf),
    ]);
    return this.compile(files, documentList(documents));
  }

  /**
   * The commit a ref name or commit id points to, or `null` if there is none. With
   * `verifiedCommits` (the public demo), a commit id is `null` as well, also when git or the
   * compile cache still has it, unless it is verified or a ref reaches it and it descends from a
   * verified root ({@link onVerifiedDemo}); before any are verified, unless a ref reaches it.
   */
  async resolve(ref: string): Promise<string | null> {
    if (CommitId.safeParse(ref).success) {
      if (this.verifiedCommits !== undefined) {
        const verified = this.verifiedCommits.verified();
        if (verified === null) return this.reachedByRef(ref);
        return this.onVerifiedDemo(ref, verified);
      }
      if (this.cache.has(ref)) return ref;
      return (await this.workspace()).resolve(ref);
    }
    const full = fullRefName(ref);
    if (full === null) return null;
    return (await this.workspace()).resolve(full);
  }

  /**
   * `commit` if the public demo's check verified it, or if a ref reaches it ({@link reachedByRef})
   * and it descends from a verified root: a commit the app wrote on top of the demo after the
   * check (a save of the local admin). A commit no ref reaches, or one on another root, is `null`.
   */
  private async onVerifiedDemo(
    commit: string,
    demo: NonNullable<ReturnType<VerifiedCommits["verified"]>>,
  ): Promise<string | null> {
    if (demo.commits.has(commit)) return commit;
    if (this.written.demo !== demo) this.written = { demo, commits: new Set() };
    const written = this.written;
    // Ancestry is immutable, but the refs reaching a runtime commit can change.
    if ((await this.reachedByRef(commit)) === null) return null;
    if (written.commits.has(commit)) return commit;
    const workspace = await this.workspace();
    for (const root of demo.roots) {
      if (await workspace.isAncestor(root, commit)) {
        written.commits.add(commit);
        return commit;
      }
    }
    return null;
  }

  /**
   * `commit` if a ref below `refs/` (any namespace: `GitWorkspace.listAllRefs`) points to it or
   * to a descendant of it, else `null`: one `for-each-ref`, and for a commit that is no head and
   * not found before under the same heads, `isAncestor` per head until one reaches it.
   */
  private async reachedByRef(commit: string): Promise<string | null> {
    const workspace = await this.workspace();
    const heads = [
      ...new Set(
        (await workspace.listAllRefs()).flatMap((ref) => (ref.commit === null ? [] : [ref.commit])),
      ),
    ].sort();
    const key = heads.join(",");
    if (this.reachable.heads !== key) this.reachable = { heads: key, commits: new Set(heads) };
    const found = this.reachable;
    if (found.commits.has(commit)) return commit;
    if ((await workspace.resolve(commit)) === null) return null;
    for (const head of heads) {
      if (await workspace.isAncestor(commit, head)) {
        found.commits.add(commit);
        return commit;
      }
    }
    return null;
  }

  /** The compiled workspace at a ref name or commit id, or `null` if the ref does not exist. */
  async getCompiled(ref: string): Promise<CompiledRef | null> {
    const commit = await this.resolve(ref);
    if (commit === null) return null;
    return { commit, result: await this.compiledAt(commit) };
  }

  /**
   * The compile of a commit the caller knows to exist (a full commit id, such as the base and
   * the head a proposal's row holds), from the compile cache by commit SHA: no git process on a
   * hit, where {@link getCompiled} resolves the id first and {@link readCompiled} reads the
   * files. On a miss the files are read and compiled, and a commit that is gone throws
   * (`WorkspaceError`).
   */
  compiledCommit(commit: string): Promise<CompileResult> {
    return this.compiledAt(commit);
  }

  /** {@link compiledCommit} without keeping files or model in memory (`CompileCache.getAside`). */
  compiledAside(commit: string): Promise<CompileResult> {
    return this.cache.getAside(commit, async () => {
      const workspace = await this.workspace();
      const [files, documents] = await Promise.all([
        workspace.readFiles(commit),
        workspace.readDocuments(commit, contentIdOf),
      ]);
      return this.compile(files, documentList(documents));
    });
  }

  /**
   * The workspace files of a commit (`resolve` it first) and their compile, from the compile cache
   * by commit SHA (compiled on a miss). The files are read once.
   */
  async readCompiled(commit: string): Promise<CompiledFiles> {
    const [files, documents] = await Promise.all([
      this.readFiles(commit),
      this.readDocuments(commit),
    ]);
    const result = await this.cache.get(commit, () => this.compile(files, documents));
    return { files, documents, result };
  }

  /**
   * Plans edit operations on a workspace: the engine's `applyOperations` through the injected
   * function, in the app the compile pool's (`CompilePool.applyOperations`), so a plan never
   * holds up other requests. Writes nothing; `planEdits` (write/edits.ts) is the caller.
   */
  applyOperations(
    files: FileSet,
    operations: readonly EditOperation[],
    options?: ApplyOptions,
  ): Promise<ApplyResult> {
    return this.plan(files, operations, options);
  }

  /**
   * The workspace files of a merged tree (`git merge-tree --write-tree`, which has no commit yet)
   * and their compile. Kept in memory by (`merge.ours`, `merge.theirs`, engine version), the
   * proposal review's target head and proposal head: two commits always merge to the same tree,
   * so a key it holds is never compiled again, and concurrent calls for one key share one
   * compile. Not in `compiled_models`: the tree is no commit; a merge stores the result for its
   * merge commit with `commitFiles`'s `compiled` or the cache's `put`. A failed compile is not
   * kept. Compile only a clean merge: a conflicted tree holds conflict markers.
   */
  compileTree(merge: MergedTree): Promise<CompiledFiles> {
    const key = `${merge.ours}.${merge.theirs}.${this.engineVersion}`;
    const cached = this.merges.get(key);
    if (cached !== undefined) {
      this.mergeCounts.hits++;
      return Promise.resolve(cached);
    }
    let compiling = this.pendingMerges.get(key);
    if (compiling === undefined) {
      compiling = (async () => {
        const workspace = await this.workspace();
        const files = await workspace.readTree(merge.tree);
        const documents = documentList(await workspace.readTreeDocuments(merge.tree, contentIdOf));
        this.mergeCounts.compiles++;
        const result = await this.compile(files, documents);
        const compiled: CompiledFiles = { files, documents, result };
        this.merges.set(key, compiled);
        return compiled;
      })().finally(() => this.pendingMerges.delete(key));
      this.pendingMerges.set(key, compiling);
    } else {
      this.mergeCounts.hits++;
    }
    return compiling;
  }

  /**
   * The workspace files of a conflicted merged tree with an Expert's resolutions laid over it
   * (`resolved`: the resolved workspace files' texts, LF, and the ones a resolution deletes) and
   * their compile. `documents` are the resolved texts of documents, each with the blob of the side
   * taken (`null`: that side has none), so a text that cannot be read is taken as it is. Not cached:
   * every resolution is new, and the merge commit stores the result (`commitMerge`'s `compiled`).
   */
  async compileResolved(
    merge: MergedTree,
    resolved: FileChanges,
    documents: ReadonlyMap<string, string | null> = new Map(),
  ): Promise<CompiledFiles> {
    const workspace = await this.workspace();
    const merged = new Map((await workspace.readTree(merge.tree)).entries());
    for (const { path, content } of resolved.upsert) merged.set(path, content);
    for (const path of resolved.delete) merged.delete(path);
    const files: FileSet = new Map([...merged].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    const texts = new Map<string, DocumentFile>(
      (await workspace.readTreeDocuments(merge.tree, contentIdOf)).map((file) => [file.path, file]),
    );
    const blobs = [...documents.values()].filter((oid) => oid !== null);
    const described = await workspace.describeBlobs(blobs, contentIdOf);
    for (const [path, oid] of documents) {
      const text = oid === null ? undefined : described.get(oid);
      if (text === undefined) texts.delete(path);
      else texts.set(path, { path, ...text });
    }
    const list = documentList(texts.values());
    return { files, documents: list, result: await this.compile(files, list) };
  }

  /**
   * The compile of workspace files that are no commit (sorted by path first, as a tree reads
   * them), through the injected compile function: the demo load checks its steps with it before
   * its first write (`checkDemoSteps`). Nothing is written or cached.
   */
  compileFiles(files: FileSet, documents: DocumentList): Promise<CompileResult> {
    const sorted = new Map([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    return this.compile(sorted, documents);
  }

  /**
   * Lays a change set over the tree of `base` (a ref name or commit id; `null` = the empty tree)
   * and compiles the result; computes the moved paths (`movedPathsOf` merged with the checked
   * `options.movedPaths`) and the write gate (base → result, mapped through `options.renamedKeys`
   * and the moves). Every upsert is taken as git stores it and reads return it (`toStoredText`:
   * no leading BOM, LF), so an upsert that differs from the base's file in those alone is
   * `unchanged`, a moved file sent with CRLF or a BOM is still a move, the compile is the one of
   * the commit's files, and callers commit `stored`. The text of a document is compared by its
   * content id and enters the compile as such; the texts of the others are not read.
   * Nothing is written or cached. `null` if `base` does not exist. Callers check `changes` first
   * (`checkFileChanges`).
   *
   * @throws ApiProblem `invalid_changes` (`missing-delete`) if a deleted path is not in the base,
   *   (`invalid-moved-path`) if an entry of `options.movedPaths` is no move of the change set
   */
  async compileOverlay(
    base: string | null,
    changes: FileChanges,
    options: OverlayOptions = {},
  ): Promise<OverlayCompile | null> {
    let baseCommit: string | null = null;
    let baseFiles: FileSet = new Map();
    let baseDocuments: DocumentList = [];
    let compiledBase: CompileResult | null = null;
    if (base !== null) {
      const commit = await this.resolve(base);
      if (commit === null) return null;
      const tree = await this.readCompiled(commit);
      compiledBase = tree.result;
      baseFiles = tree.files;
      baseDocuments = tree.documents;
      baseCommit = commit;
    }
    // Compared with each document's mark in place of its text.
    const before = comparableFiles({ files: baseFiles, documents: baseDocuments });
    const merged = new Map(baseFiles);
    const documents = new Map(baseDocuments.map((file) => [file.path, file]));
    const overlay: OverlayFile[] = [];
    const stored: FileChanges = {
      upsert: changes.upsert.map(({ path, content }) => ({ path, content: toStoredText(content) })),
      delete: changes.delete,
    };
    const comparable: { path: string; content: string }[] = [];
    for (const { path, content } of stored.upsert) {
      let compared = content;
      if (isDocumentPath(path)) {
        const file = documentFileOf(path, content);
        compared = documentMark(file);
        documents.set(path, file);
      } else merged.set(path, content);
      comparable.push({ path, content: compared });
      const known = before.get(path);
      overlay.push({
        path,
        change: known === undefined ? "added" : known === compared ? "unchanged" : "modified",
      });
    }
    for (const path of changes.delete) {
      if (!before.has(path)) {
        throw new ApiProblem("invalid_changes", `Deleted path does not exist: ${path}`, {
          reason: "missing-delete",
          path,
        });
      }
      overlay.push({ path, change: "deleted" });
      merged.delete(path);
      documents.delete(path);
    }
    const reported = options.movedPaths ?? {};
    const problem = movedPathsProblem(stored, reported, before);
    if (problem !== undefined) throw new ApiProblem(problem.code, problem.message, problem.details);
    overlay.sort(byPath);
    const sorted: FileSet = new Map([...merged].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    const list = documentList(documents.values());
    const result = await this.compile(sorted, list);
    // Moves pair a delete with a new file of the same stored text, CRLF or BOM aside.
    const moved = { upsert: comparable, delete: stored.delete };
    const movedPaths = withMovedPaths(reported, movedPathsOf(moved, before));
    return {
      baseCommit,
      base: compiledBase,
      files: sorted,
      documents: list,
      changes: overlay,
      stored,
      movedPaths,
      gate: writeGate(compiledBase, result, { renamedKeys: options.renamedKeys, movedPaths }),
      result,
    };
  }

  /**
   * Commits a change set onto a branch with compare-and-swap (`GitWorkspace.commit`). The message
   * gets the `C4visual-Origin` and `C4visual-Renamed-Key` trailers (ADR-0021). On success the
   * given `compiled` result becomes the cached result of the new commit, `app_commits` records it
   * as the app's (`recordAppCommit`) and the audit port records the ref update; a failed
   * record is logged as an error and the commit stands. Callers authorize (`authorizeChange`) and
   * gate (`writeGate`) first.
   *
   * Every commit the app writes passes here, so this is where a case twin is refused: an
   * upserted path that differs only in letter case from another path of the resulting tree, in
   * its file name or a folder (`caseTwinOf` on the files of `expectedParent`, which the caller
   * has read already: no git process). Windows and macOS would check out one file of the two.
   *
   * @throws ApiProblem `invalid_changes` (`unsafe-path`, the written path) for a case twin
   */
  async commitFiles(request: CommitFilesRequest, meta: CommitMeta): Promise<CommitResult> {
    const workspace = await this.workspace();
    const { changes } = request;
    const parent = request.expectedParent;
    const twin = caseTwinOf(changes, parent === null ? [] : await this.paths(parent));
    if (twin !== undefined) throw caseTwinProblem(twin);
    const write = {
      ref: `refs/heads/${request.ref}`,
      expectedParent: request.expectedParent,
      changes: {
        upsert: new Map(changes.upsert.map((file) => [file.path, file.content])),
        delete: changes.delete,
      },
      author: request.author,
      message: withTrailers(request.message, meta),
      ...(request.beforeRefUpdate === undefined
        ? {}
        : { beforeRefUpdate: request.beforeRefUpdate }),
    };
    const paths = [...changes.upsert.map((file) => file.path), ...changes.delete].sort();
    const metadata = { origin: meta.origin, ref: request.ref, pathCount: paths.length };
    const planned = appCommitPlanned(metadata);
    const kind = refKind(request.ref);
    const durable =
      this.directCommits && planned !== undefined && (kind === "main" || kind === "scenario");
    const result = durable
      ? await this.directCommits.commit(workspace, write, metadata, planned)
      : await workspace.commit(write);
    if (result.status !== "committed") return result;
    if (request.compiled !== undefined) await this.cache.put(result.commit, request.compiled);
    if (!durable) await this.appCommitWritten({ ...metadata, commit: result.commit });
    await this.keysRenamed(request.ref, result.commit, meta.renamedKeys);
    try {
      await this.recordAudit({
        type: "ref-update",
        actor: meta.actor,
        origin: meta.origin,
        ref: request.ref,
        old: meta.auditOld === undefined ? request.expectedParent : meta.auditOld,
        new: result.commit,
        paths,
      });
    } catch (error) {
      this.log.error(
        { err: error, ref: request.ref, commit: result.commit },
        "audit record failed",
      );
    }
    return result;
  }

  /**
   * Refuse only case collisions new against both merge parents, before any durable close intent.
   * The caller already read ours and mergeTree already read both base->head path deltas for its
   * whole-file rule. Reconstruct the other parent's names from that cached metadata: no full
   * workspace read, compile or additional Git process. Resolved final paths come from its compile.
   */
  async requireNoMergeCaseTwin(
    merge: MergeTreeResult,
    mergedPaths: Iterable<string>,
  ): Promise<void> {
    const workspace = await this.workspace();
    const [left, right] = await Promise.all([
      workspace.changedPaths(merge.mergeBase, merge.ours),
      workspace.changedPaths(merge.mergeBase, merge.theirs),
    ]);
    const ours = new Set(await this.paths(merge.ours));
    const theirs = new Set(ours);
    for (const { path, status } of left) {
      if (!isWorkspaceFilePath(path)) continue;
      if (status === "A") theirs.delete(path);
      else if (status === "D") theirs.add(path);
    }
    for (const { path, status } of right) {
      if (!isWorkspaceFilePath(path)) continue;
      if (status === "A") theirs.add(path);
      else if (status === "D") theirs.delete(path);
    }
    // The texts of documents are judged among themselves: an old README in a folder spelled otherwise
    // refuses no merge of `.c4v` files, whichever side it comes from.
    const files = (paths: Iterable<string>) => [...paths].filter((path) => !isDocumentPath(path));
    const documents = (paths: Iterable<string>) => [...paths].filter(isDocumentPath);
    const merged = [...mergedPaths];
    const twin =
      findMergeCaseTwin(files(merged), files(ours), files(theirs)) ??
      findMergeCaseTwin(documents(merged), documents(ours), documents(theirs));
    if (twin !== undefined) throw caseTwinProblem(twin);
  }

  /**
   * Writes the merge commit of `request.merge` (parents `[merge.ours, merge.theirs]`, the
   * resolutions applied) onto a branch, with compare-and-swap on both heads in one ref
   * transaction (`GitWorkspace.commitMerge` with `mergeParentRef`): a `RefConflict` names the ref
   * that moved, and nothing changes. The message gets the `C4visual-Origin` trailer and, for a
   * proposal merged into its target, `C4visual-Proposal` (`meta.proposal`; a refresh names none).
   * On success the merged tree's compile becomes the merge commit's cached result, `app_commits`
   * records it as the app's, and the audit port records the ref update (`old`:
   * `merge.ours`, `proposal`: the merged proposal) through `recordAuditSafely`. Callers authorize
   * and gate first.
   */
  async commitMerge(
    request: CommitMergeFilesRequest,
    meta: CommitMeta & { readonly proposal?: number | undefined },
  ): Promise<CommitResult> {
    const workspace = await this.workspace();
    const { merge } = request;
    await this.requireNoMergeCaseTwin(merge, request.mergedPaths);
    const result = await workspace.commitMerge({
      ref: `refs/heads/${request.ref}`,
      expectedParent: merge.ours,
      mergeParent: merge.theirs,
      mergeParentRef: `refs/heads/${request.mergeParentRef}`,
      merge,
      ...(request.resolutions === undefined ? {} : { resolutions: request.resolutions }),
      ...(request.edits === undefined || request.edits.size === 0 ? {} : { edits: request.edits }),
      author: request.author,
      message: withTrailers(request.message, meta),
      ...(request.beforeRefUpdate === undefined
        ? {}
        : { beforeRefUpdate: request.beforeRefUpdate }),
    });
    if (result.status !== "committed") return result;
    await this.cache.put(result.commit, request.compiled);
    await this.keysRenamed(request.ref, result.commit, request.renamedKeys);
    await this.recordMerge({
      ref: request.ref,
      commit: result.commit,
      old: merge.ours,
      paths: request.paths,
      origin: meta.origin,
      actor: meta.actor,
      proposal: meta.proposal,
    });
    return result;
  }

  /**
   * The records of a proposal's merge commit that reached `ref` while the process stopped before
   * it recorded them: the `app_commits` row and the audit's `ref-update` (`old` → the
   * merge commit, the proposal's number), as {@link commitMerge} writes them right after the ref
   * moved. `actor` is the merge's, from its close intent; `null` records the server itself, when
   * the intent names nobody. For the proposal service's repairs, which first ask whether the
   * audit log already has the event; the `app_commits` row may exist (recording it again changes
   * nothing).
   */
  async recordCrashedMerge(merge: {
    readonly ref: string;
    readonly commit: string;
    readonly old: string;
    readonly paths: readonly string[];
    readonly proposal: number;
    readonly actor: AuditActor | null;
  }): Promise<void> {
    await this.recordMerge({ ...merge, origin: "merge", recovered: true });
  }

  /** The `app_commits` row and the audit event of a merge commit on `ref`; failures are logged. */
  private async recordMerge(merge: {
    readonly ref: string;
    readonly commit: string;
    readonly old: string;
    readonly paths: readonly string[];
    readonly origin: Origin;
    readonly actor: AuditActor | null;
    readonly proposal?: number | undefined;
    readonly recovered?: true;
  }): Promise<void> {
    await this.appCommitWritten({
      commit: merge.commit,
      origin: merge.origin,
      ref: merge.ref,
      pathCount: merge.paths.length,
    });
    await recordAuditSafely(
      this.recordAudit,
      {
        type: "ref-update",
        actor: merge.actor,
        origin: merge.origin,
        ref: merge.ref,
        old: merge.old,
        new: merge.commit,
        paths: [...merge.paths].sort(),
        ...(merge.proposal === undefined ? {} : { proposal: merge.proposal }),
        ...(merge.recovered === undefined ? {} : { recovered: merge.recovered }),
      },
      this.log,
      { ref: merge.ref, commit: merge.commit },
    );
  }

  /**
   * Registers a listener for renames that reached `main` ({@link KeysRenamedListener}): called
   * after every commit or merge this service writes onto `main` with at least one renamed key.
   */
  onKeysRenamedOnMain(listener: KeysRenamedListener): void {
    this.renameListeners.push(listener);
  }

  /**
   * The same for a write onto a scenario: for app data that hangs on a key no other version has. The listener has to look at that itself.
   */
  onKeysRenamedInScenario(listener: (renamed: ScenarioRename) => Promise<void> | void): void {
    this.scenarioRenames.push(listener);
  }

  /** Tells the rename listeners about a write onto `main` or a scenario that renamed keys; failures are logged. */
  private async keysRenamed(
    ref: string,
    commit: string,
    renamedKeys: RenamedKeys | undefined,
  ): Promise<void> {
    if (renamedKeys === undefined || Object.keys(renamedKeys).length === 0) return;
    const kind = refKind(ref);
    const listeners: readonly ((renamed: ScenarioRename) => Promise<void> | void)[] =
      kind === "main" ? this.renameListeners : kind === "scenario" ? this.scenarioRenames : [];
    for (const listener of listeners) {
      try {
        await listener({ ref, commit, renamedKeys });
      } catch (error) {
        this.log.error({ err: error, ref, commit }, "renamed keys not followed");
      }
    }
  }

  /**
   * Records a commit the service just wrote as the app's (`app_commits`): a failed record
   * is logged at error (`app commit record failed`) and the commit stands, as for the audit.
   */
  private async appCommitWritten(commit: AppCommit): Promise<void> {
    try {
      await this.recordAppCommit(commit);
    } catch (error) {
      this.log.error(
        { err: error, ref: commit.ref, commit: commit.commit },
        "app commit record failed",
      );
    }
  }

  /**
   * Stores the compile result of a commit that reached the repository without `commitFiles` (a
   * git push, whose tip the gate compiled in `pre-receive`), so it is never compiled again.
   * `result` must be the compile of exactly that commit's workspace files.
   */
  async remember(commit: string, result: CompileResult): Promise<void> {
    await this.cache.put(commit, result);
  }

  /**
   * Every workspace file of a commit (`resolve` it first), sorted by path with LF line endings:
   * the `FileSet` its model is compiled from (`GitWorkspace.readFiles`). Empty for a tree without
   * workspace files. A pure function of the commit, so the files of a full commit id are kept in
   * memory, bounded by bytes (`fileCacheBytes`): a second read starts no git process, and
   * concurrent reads of one commit share one. A failed read is not kept. Shared between callers:
   * read-only.
   */
  async readFiles(commit: string): Promise<FileSet> {
    if (!isCommitId(commit)) return (await this.workspace()).readFiles(commit);
    const kept = this.fileReads.get(commit);
    if (kept !== undefined && "files" in kept) return kept.files;
    let reading = this.pendingFileReads.get(commit);
    if (reading === undefined) {
      reading = (async () => {
        const files = await (await this.workspace()).readFiles(commit);
        const read = { files };
        this.fileReads.set(commit, read, fileReadBytes(commit, read));
        return files;
      })().finally(() => this.pendingFileReads.delete(commit));
      this.pendingFileReads.set(commit, reading);
    }
    return reading;
  }

  /**
   * The Markdown files of a commit (`resolve` it first; ADR-0049), sorted, each with its content id or
   * why it cannot be read (`GitWorkspace.readDocuments`): the second input of its compile. Never fails
   * for one of them, and never holds a text. Kept in memory as {@link readFiles} keeps the files.
   */
  async readDocuments(commit: string): Promise<DocumentList> {
    const read = async () =>
      documentList(await (await this.workspace()).readDocuments(commit, contentIdOf));
    if (!isCommitId(commit)) return read();
    const key = `documents:${commit}`;
    const kept = this.fileReads.get(key);
    if (kept !== undefined && "documents" in kept) return kept.documents;
    let reading = this.pendingDocumentReads.get(key);
    if (reading === undefined) {
      reading = read()
        .then((documents) => {
          this.fileReads.set(key, { documents }, fileReadBytes(key, { documents }));
          return documents;
        })
        .finally(() => this.pendingDocumentReads.delete(key));
      this.pendingDocumentReads.set(key, reading);
    }
    return reading;
  }

  /** The texts of blobs by their ids (`GitWorkspace.readBlobs`): an id without a blob is absent. */
  async readBlobs(ids: Iterable<string>): Promise<ReadonlyMap<string, string | null>> {
    return (await this.workspace()).readBlobs(ids);
  }

  /** The sizes of blobs in bytes by their ids (`GitWorkspace.blobSizes`), without reading them. */
  async blobSizes(ids: Iterable<string>): Promise<ReadonlyMap<string, number>> {
    return (await this.workspace()).blobSizes(ids);
  }

  /** The texts of a commit's documents, one after the other (`GitWorkspace.documentTexts`). */
  async *documentTexts(commit: string): AsyncGenerator<{ path: string; text: string | null }> {
    yield* (await this.workspace()).documentTexts(commit);
  }

  /** When the commit was made (`resolve` it first). */
  async committedAt(commit: string): Promise<Date> {
    const info = await (await this.workspace()).readCommit(commit);
    if (info === null) throw new ApiProblem("ref_not_found", `No commit ${commit}`);
    return new Date(info.committer.date);
  }

  /**
   * The `.md` files that name each picture (ADR-0049 §6), by its hash, sorted: at the head of every
   * ref of {@link listRefs}, so on `main`, in the scenarios, the open proposals, the snapshots and the
   * demo company, and of every archived scenario, which can be restored. Older versions do not count. A file counts wherever it names one, also where
   * the text does not show it, so a picture is rather kept than lost. Kept until a ref moves.
   */
  async pictureUses(): Promise<ReadonlyMap<string, readonly string[]>> {
    const workspace = await this.workspace();
    // The archive after the refs: a scenario archived in between is in one of the two lists.
    const refs = [
      ...(await this.listRefs()),
      ...(await workspace.listArchiveRefs(SCENARIO_ARCHIVE_PREFIX)),
    ];
    const commits = [...new Set(refs.map(({ commit }) => commit))].sort();
    const key = commits.join(" ");
    if (this.pictures?.key === key) return this.pictures.uses;
    const named = await workspace.searchMarkdown(commits, "picture:[0-9a-f]{64}");
    const files = new Map<string, Set<string>>();
    for (const { path, match } of named) {
      const hash = match.slice("picture:".length).toLowerCase();
      files.set(hash, (files.get(hash) ?? new Set()).add(path));
    }
    const uses = new Map([...files].map(([hash, paths]) => [hash, [...paths].sort()]));
    this.pictures = { key, uses };
    return uses;
  }

  /** Every path of a commit's workspace (`resolve` it first): its files and its documents. */
  async paths(commit: string): Promise<string[]> {
    const [files, documents] = await Promise.all([
      this.readFiles(commit),
      this.readDocuments(commit),
    ]);
    return [...files.keys(), ...documents.map(({ path }) => path)];
  }

  /**
   * The paths and blob sizes of a commit's workspace files (`resolve` it first), the paths
   * `readFiles` returns and those of `readDocuments`, sorted (`GitWorkspace.listFiles`: one
   * `ls-tree -l`, no blob read). `size` is the stored blob's bytes. A pure function of the commit.
   */
  async listFiles(commit: string): Promise<WorkspaceFileInfo[]> {
    return (await this.workspace()).listFiles(commit);
  }

  /**
   * The text of one workspace file at a commit (`resolve` it first), or `null` if the commit's tree
   * has no such file (also for a path outside the workspace layout). A pure function of the
   * commit, kept in memory as {@link readFiles} keeps the files: from the commit's kept files if
   * there are any, otherwise by reading that one blob (`GitWorkspace.readFile`), which is
   * then kept by commit and path. This is also how the text of a document is loaded, when one is
   * opened; `null` for one that cannot be read (not UTF-8, too large).
   */
  async readFile(commit: string, path: string): Promise<string | null> {
    if (isDocumentPath(path)) {
      const document = (await this.readDocuments(commit)).find((file) => file.path === path);
      if (document === undefined || document.id === null) return null;
    }
    if (!isCommitId(commit)) return (await this.workspace()).readFile(commit, path);
    const whole = this.fileReads.get(commit);
    if (whole !== undefined && "files" in whole && !isDocumentPath(path)) {
      return whole.files.get(path) ?? null;
    }
    const key = `${commit}:${path}`;
    const kept = this.fileReads.get(key);
    if (kept !== undefined && "text" in kept) return kept.text;
    const text = await (await this.workspace()).readFile(commit, path);
    const read = { text };
    this.fileReads.set(key, read, fileReadBytes(key, read));
    return text;
  }

  private async compiledAt(commit: string): Promise<CompileResult> {
    return this.cache.get(commit, async () => {
      const [files, documents] = await Promise.all([
        this.readFiles(commit),
        this.readDocuments(commit),
      ]);
      return this.compile(files, documents);
    });
  }
}
