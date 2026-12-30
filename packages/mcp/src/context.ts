/**
 * The contract between the MCP tools and their host. `apps/server` (Streamable HTTP) and
 * `apps/cli` (stdio) implement `McpContext`; the tools never do IO, auth or HTTP themselves.
 */

import type {
  CompareMode,
  CompareResponse,
  DictionarySearchResponse,
  DictionaryTableResponse,
  DocumentSearchPiece,
  FileChanges,
  KnowledgeLayer,
  KnowledgePage,
  KnowledgeSearchResponse,
  KnowledgeSource,
  KnowledgeTreeResponse,
  ProposalComment,
  ProposalDetail,
  ProposalListItem,
  ProposalStatus,
  ValueStreamReport,
} from "@c4visual/api-contract";
import type { CompileResult } from "@c4visual/engine";
import type { Locale } from "@c4visual/i18n";
import type {
  Diagnostic,
  DocumentKey,
  DocumentProblem,
  DocumentTargetChange,
  ElementKey,
  FileSet,
  ModelDocument,
} from "@c4visual/model";
import type { McpErrorCode, McpMessage } from "./errors";

/**
 * What a tool asks the host to allow. Every read tool (the tools, `list_files` and
 * `get_file`) asks for `read` (viewer and up may read the whole model and every file of every
 * ref, architecture overview §6). `propose_change` asks for `propose` (keyuser and up within
 * their department scope, with every path it would change). `comment_on_proposal` asks
 * for `comment` with the proposal: ADR-0023 lets every role that reads a proposal comment on it,
 * with a token's `propose` scope (ADR-0024); the host checks the proposal itself when it adds
 * the comment.
 */
export type McpPermission = "read" | "propose" | "comment";

/**
 * Why a host denies a call, for the answer only (#760): the token of the connection lacks the scope `propose` (`token`), the
 * caller's role may not propose (`role`), files of the call lie outside the caller's departments (`department`).
 */
export type McpDenialReason = "token" | "role" | "department";

/** A "no" that says why. A tool takes nothing but `true` as a "yes", so this denies like `false`. */
export interface McpDenial {
  /** Every reason that applies, in the order they are named: `token` first, since nothing else matters without the scope. */
  readonly reasons: readonly McpDenialReason[];
  /** With `department`: the paths outside, as the caller sent them, and no others. */
  readonly outside?: readonly string[];
}

/** One permission check, made before a tool touches any model data. */
export interface McpAccessRequest {
  readonly permission: McpPermission;
  /** The tool being called (`search_elements`, …). */
  readonly tool: string;
  /**
   * The ref the tool reads: the caller's `ref` argument, or `McpContext.defaultRef` when it gave
   * none. Absent for `list_refs`, the proposal reads and `compare_refs` (it reads both of
   * its refs, which every reader may).
   */
  readonly ref?: string;
  /**
   * Workspace paths the call compiles or would change, as given (POSIX, relative to the workspace
   * root). Set by `validate_dsl` (the overlay files) and `propose_change` (every path of its
   * `changes`, in order, also the deleted ones). Absent for `list_files` and `get_file`: reading
   * a file is reading the ref, like the model.
   */
  readonly paths?: readonly string[];
  /**
   * The open proposal `propose_change` adds a commit to (its `proposal` argument), or the
   * one `comment_on_proposal` comments on. `ref` is then absent: the change goes onto the
   * proposal's head, and the host checks the proposal's own target, its author and its scope when
   * it appends (`ProposalService.append`), or its state when it adds the comment
   * (`ProposalService.addComment`).
   */
  readonly proposal?: number;
}

/**
 * Kind of a ref: the managed git refs of ADR-0004, the read-only demo refs `demo/*` beside real
 * data (ADR-0035, server only), or a plain folder (CLI without git).
 */
export type McpRefKind = "main" | "scenario" | "proposal" | "snapshot" | "demo" | "folder";

/** A ref the caller may pass as `ref`. */
export interface McpRef {
  /** Short name (`main`, `scenario/erp-2027`, `proposal/42`, `snapshot/2026-q4`). */
  readonly name: string;
  readonly kind: McpRefKind;
  /** The commit the ref points to (tags: the tagged commit). Absent for a folder. */
  readonly commit?: string;
  /** Committer date of `commit`, ISO 8601. */
  readonly committedAt?: string;
  /**
   * Snapshot refs only: when, by whom and why the snapshot was taken, read from its
   * annotated tag, by the server and by the CLI's `mcp --ref`. Absent for a lightweight
   * tag and for a folder.
   * `list_refs` passes it on for a `snapshot` ref and drops it for every other kind.
   */
  readonly snapshot?: McpSnapshotInfo;
}

/** A snapshot's annotated tag (`RefInfo.snapshot` of the REST API). */
export interface McpSnapshotInfo {
  /** The tagger's date, ISO 8601: when the snapshot was taken. */
  readonly createdAt: string;
  /** The tagger's name: who took it. */
  readonly createdBy: string;
  /** The note given when it was taken; absent without one. */
  readonly note?: string;
}

/** A compile result together with what it was compiled from. */
export interface McpCompiled {
  /** The ref name as the host resolved it (for a commit id: the id). */
  readonly ref: string;
  /** The commit that was compiled. Absent for a folder. */
  readonly commit?: string;
  readonly result: CompileResult;
}

/**
 * `compileOverlay`'s refusal: `path`, one of its `deleted` paths, is not in the ref (any
 * more: the ref moved on between the tool's `readFile` and the compile). `propose_change` answers
 * `not_found` with the path, as for a delete of a file the ref never had.
 */
export interface McpOverlayRefused {
  readonly refused: "not_found";
  /** The deleted path the ref does not have. */
  readonly path: string;
}

/** One workspace file of a ref, as `list_files` lists it. */
export interface McpFileInfo {
  /** Workspace-relative POSIX path (`departments/einkauf/einkauf.c4v`). */
  readonly path: string;
  /**
   * Size in bytes. For a commit: the stored blob's (`ls-tree -l`, no blob read), which
   * equals the UTF-8 bytes of the LF text `readFile` returns for the files the app and
   * `.gitattributes` keep LF without a BOM; a blob pushed with CRLF or a BOM counts those bytes.
   * For a folder: the UTF-8 bytes of the LF text, for the text of a document the file's own bytes.
   */
  readonly size: number;
}

/** The workspace files of a ref. */
export interface McpFileListing {
  /** The ref name as the host resolved it (for a commit id: the id). */
  readonly ref: string;
  /** The commit whose tree was listed. Absent for a folder. */
  readonly commit?: string;
  /**
   * Every workspace file (`c4visual.json`, `*.c4v`, `*.bpmn`) and every text of a document
   * (`isDocumentPath` of `@c4visual/model`), an unreadable one too, sorted by path.
   */
  readonly files: readonly McpFileInfo[];
}

/** One file of a ref, read for `get_file`. */
export interface McpFile {
  /** The ref name as the host resolved it (for a commit id: the id). */
  readonly ref: string;
  /** The commit whose tree was read. Absent for a folder. */
  readonly commit?: string;
  /**
   * The exact text of the file (UTF-8, LF line endings), as the model is compiled from it, or
   * `null` if the ref has no workspace file at the path or its text cannot be read (`unreadable`).
   */
  readonly content: string | null;
  /**
   * Set only with `content: null`: the ref has the text of a document at the path, but it is not
   * UTF-8 (`encoding`) or larger than `MAX_DOCUMENT_BYTES` (`size`). Without it the file is missing.
   */
  readonly unreadable?: Exclude<DocumentProblem, "name">;
}

/**
 * A change `propose_change` hands to the host, after it checked it: the paths (safe workspace
 * files, each once), the limits, the edits, and the "no new errors" gate against `baseCommit`.
 */
export interface McpProposeRequest {
  /**
   * The ref the proposal targets: the call's `ref` or `McpContext.defaultRef`. The host refuses
   * anything but a branch a proposal can target (server: `main`, `scenario/<slug>`).
   */
  readonly ref: string;
  /**
   * The commit the change was read and compiled on (`McpCompiled.commit`); the host lays the
   * change set over it. Absent for a folder.
   */
  readonly baseCommit?: string;
  /**
   * The commit the client read the files at (the call's `base`), when it gave one. The tool
   * has already refused a change to a file that differs between `base` and `baseCommit`
   * (`ref_changed`), so a created proposal still goes onto `baseCommit`. With `proposal` the tool
   * requires `base` to be the proposal head, and the host's compare-and-swap expects `base`
   * (falling back to `baseCommit`): a head that moved since the client read it is `ref_changed`.
   */
  readonly base?: string;
  /** One line of 1-120 characters, trimmed (`ProposalTitle` of `@c4visual/api-contract`). */
  readonly title: string;
  /** Plain text of at most 4000 characters; absent when the caller gave none. */
  readonly description?: string;
  /**
   * What changes (ADR-0021): only files whose text differs from the base and deletes of files the
   * base has, in the call's order. Edits are already applied: `upsert` holds full contents.
   */
  readonly changes: FileChanges;
  /**
   * Add the change as one commit to this open proposal instead of creating one. `ref` is
   * then the proposal's target and `baseCommit` the proposal head the change was read and
   * compiled on (compare-and-swap: the host refuses with `ref_changed` when the head moved);
   * `title` (and `description`) become the commit message, the proposal keeps its own.
   */
  readonly proposal?: number;
}

/** The proposal `propose_change` created or added to. */
export interface McpProposalRef {
  /** Its number (`#<n>` in the UI). */
  readonly number: number;
  /** Its branch, e.g. `proposal/42`; readable as `ref` by every read tool. */
  readonly ref: string;
  /** Where a person reviews it in the web app, when the host knows its public URL. */
  readonly url?: string;
}

/** `McpContext.propose` created a proposal. */
export interface McpProposeCreated {
  readonly status: "created";
  /** The ref the proposal merges into (the request's `ref`). */
  readonly ref: string;
  /** The proposal branch's commit holding the change. */
  readonly commit: string;
  readonly proposal: McpProposalRef;
}

/** Why a host refuses a proposal: the tool answers with this code and `text`. */
export type McpProposeRefusalCode = Extract<
  McpErrorCode,
  | "forbidden"
  | "unknown_ref"
  | "invalid_path"
  | "invalid_content"
  | "not_found"
  | "too_large"
  | "no_changes"
  | "compile_errors"
  | "ref_changed"
  | "proposal_closed"
>;

/**
 * `McpContext.propose` refused the change and created nothing (server: the checks of the one
 * write path, ADR-0021, e.g. a target that is no branch, a scope the caller lacks, or the gate
 * on a base that moved). `text` is the client's message, a key of `ui:mcp.errors` that the tool
 * renders in the `ctx` locale, never a stack or a secret; `introduced` the blocking
 * findings of `compile_errors`.
 */
export interface McpProposeRefused {
  readonly status: "refused";
  readonly code: McpProposeRefusalCode;
  readonly text: McpMessage;
  readonly introduced?: readonly Diagnostic[];
}

/** `McpContext.propose` added the change as one commit to the request's open `proposal`. */
export interface McpProposeAppended {
  readonly status: "appended";
  /** The ref the proposal merges into (its target). */
  readonly ref: string;
  /** The proposal's new head: the commit holding the change. */
  readonly commit: string;
  readonly proposal: McpProposalRef;
}

export type McpProposeResult = McpProposeCreated | McpProposeAppended | McpProposeRefused;

/** The filters and the page `list_proposals` asks the host for. */
export interface McpProposalsQuery {
  /** The statuses to list (any of them), at least one. */
  readonly status: readonly ProposalStatus[];
  /** Only proposals into this target (`main`, `scenario/<slug>`). */
  readonly target?: string;
  /**
   * Only proposals of this department (its files, or a catalog `maintainedBy` it names), as
   * an org key (`org:einkauf`).
   */
  readonly department?: string;
  /** Only proposals this user created (`McpContext.userId`, for `mine`). */
  readonly createdBy?: string;
  /** Only proposals with an open 'Rückfrage' (review state `changes_requested`). */
  readonly changesRequested?: boolean;
  /** Page size, 1-100. */
  readonly limit: number;
  /** The `nextCursor` of the previous page, with the same filters. */
  readonly cursor?: string;
}

/** One page of proposals, newest number first. */
export interface McpProposalPage {
  /** The proposals the caller may read (ADR-0023), with the caller's unread markers. */
  readonly proposals: readonly ProposalListItem[];
  /** Opaque cursor of the next page; absent on the last page. */
  readonly nextCursor?: string;
}

/** How a proposal changes a file, as `propose_change` reports it too. */
export type McpFileChange = "created" | "updated" | "deleted";

/** One file a proposal changes. */
export interface McpProposalFile {
  /** POSIX path relative to the workspace root, as stored in git. */
  readonly path: string;
  readonly change: McpFileChange;
}

/** One proposal as `get_proposal` reads it. */
export interface McpProposal {
  /** The summary, the description and the timeline (oldest first). */
  readonly proposal: ProposalDetail;
  /** The one comment thread, oldest first; deleted comments in place (`deletedAt` set). */
  readonly comments: readonly ProposalComment[];
  /**
   * The files the proposal changes, sorted by path (server:
   * `ProposalService.changedFiles`, `changedPaths(mergeBase(target, head), head)`, a merged
   * proposal's from its stored base). Empty when it changes nothing (any more).
   */
  readonly files: readonly McpProposalFile[];
}

/** The comment `comment_on_proposal` adds, already checked by the tool's input schema. */
export interface McpCommentRequest {
  /** The open proposal to comment on. */
  readonly proposal: number;
  /** Plain text, 1-4000 characters, not only whitespace (`CommentBody`), kept as written. */
  readonly body: string;
  /** An element key the proposal changes, to anchor the comment to. */
  readonly element?: string;
}

/** `McpContext.commentOnProposal` added the comment. */
export interface McpCommented {
  readonly status: "commented";
  readonly comment: ProposalComment;
}

/** Why a host refuses a comment: the tool answers with this code and `text`. */
export type McpCommentRefusalCode = Extract<
  McpErrorCode,
  "forbidden" | "not_found" | "proposal_closed" | "ref_changed"
>;

/**
 * `McpContext.commentOnProposal` refused the comment and added nothing (server: the checks of
 * `ProposalService.addComment`: a proposal the caller may not read or comment on, a closed one,
 * an anchor it does not change). `text` is a key of `ui:mcp.errors`, as for
 * {@link McpProposeRefused}.
 */
export interface McpCommentRefused {
  readonly status: "refused";
  readonly code: McpCommentRefusalCode;
  readonly text: McpMessage;
}

export type McpCommentResult = McpCommented | McpCommentRefused;

/** What `compare_refs` compares: `GET /api/v1/compare`'s query, `base` defaulted. */
export interface McpCompareQuery {
  /** A ref name or a commit id, as given (trimmed). */
  readonly base: string;
  /** A ref name or a commit id, as given (trimmed). */
  readonly head: string;
  /** `fork`: from the merge base of both to `head`; `direct`: from `base` to `head`. */
  readonly mode: CompareMode;
}

/**
 * `McpContext.compareRefs` compared nothing: `unknown_ref` names the side (`base` or `head`, as
 * given) that is no ref or commit of the workspace; `unrelated_histories`, in `fork` mode only:
 * the two share no history, so there is no branch point (compare them `direct`).
 */
/**
 * One comment on a process of the default ref (ADR-0044, `list_process_comments`): app data the
 * host keeps outside the model. `author` is the author's display name (`null` without one).
 */
export interface McpProcessComment {
  readonly id: string;
  readonly process: string;
  /** The step's BPMN element id or DSL step id; absent for the process as a whole. */
  readonly step?: string;
  readonly kind: "change_request" | "question" | "note" | "problem";
  readonly state: "open" | "done" | "rejected";
  readonly body: string;
  readonly author: string | null;
  /** The author's user id, for `mine`. */
  readonly authorId: string;
  /** ISO date-time. */
  readonly createdAt: string;
  /** The process changed on the host's default-ref head since the comment was written. */
  readonly changedSince: boolean;
  /** Number of replies. */
  readonly replies: number;
}

/** The comments `listProcessComments` answers, with the head they compare with. */
export interface McpProcessComments {
  /** The default ref's head the comments' `changedSince` compares with; `null` without one. */
  readonly commit: string | null;
  readonly comments: readonly McpProcessComment[];
}

/**
 * How the text of a document stands in a version (ADR-0049 §7): `approved` by the department that owns it, `taken-over`
 * without that, `proposed` by a proposal and let in by nobody.
 */
export type McpDocumentState = "approved" | "taken-over" | "proposed";

/** Why the host gives nothing: there is none, it is not open to AI clients, or the source has the page no more (`since`). */
export interface McpKnowledgeRefused {
  readonly refused: "not_found" | "not_for_ai" | "gone";
  readonly since?: string;
}

/** What `search_knowledge` asks its host. */
export interface McpKnowledgeQuery {
  /** Searches whose hits become one list for each layer. */
  readonly queries: readonly string[];
  /** A system with its modules, or a module with its system. */
  readonly element?: ElementKey;
  readonly layers: readonly KnowledgeLayer[];
  /** Hits of each layer. */
  readonly limit: number;
}

/** A document that was found; what it is called and how it stands say the model and `documentRecord`. */
export interface McpDocumentHit {
  readonly document: DocumentKey;
  /** The place in the text; only of `main`. */
  readonly path?: readonly string[];
  readonly heading?: number;
  readonly passage: readonly DocumentSearchPiece[] | null;
  /** Found by meaning alone, and not near. */
  readonly weak?: boolean;
}

export type McpKnowledgeFound = Pick<
  KnowledgeSearchResponse,
  "tables" | "pages" | "systems" | "complete" | "by"
> & {
  readonly documents: { readonly hits: readonly McpDocumentHit[]; readonly more: boolean };
  /** What was looked up in the dictionaries: only of these can be said that a list lacks them. */
  readonly names: readonly string[];
};

/**
 * What stands in the install about systems beside the model (ADR-0053). **Every method answers as for an AI client,** however it signed in: a source with a
 * "no" to excerpts for an AI gives its name in `sources` and nothing anywhere else.
 */
export interface McpKnowledge {
  /** The sources that hang on one of `elements`, by name; none for a version whose systems are not the install's own (the demo). */
  sources(ref: string, elements: readonly ElementKey[]): Promise<readonly KnowledgeSource[]>;
  /** One level of a source's pages: those below `parent`, without it the top; `after` is the `next` of the answer before. */
  pages(
    source: string,
    level: { readonly parent?: string; readonly after?: string },
  ): Promise<KnowledgeTreeResponse | McpKnowledgeRefused>;
  /** A page; `content` changes with its text. */
  page(
    source: string,
    page: string,
  ): Promise<(KnowledgePage & { readonly content: string }) | McpKnowledgeRefused>;
  tables(source: string, text: string): Promise<DictionarySearchResponse | McpKnowledgeRefused>;
  /** A table, and the tables of the model of `ref` it can be (`described`). */
  table(
    source: string,
    table: string,
    ref: string,
  ): Promise<DictionaryTableResponse | McpKnowledgeRefused>;
  /**
   * Documents of the version, and tables and pages about its systems, the best first; none of a source with a "no", and nothing that tells of it. The passages of
   * documents are those of `compiled.commit`, also when the ref has moved since: the tool names this commit and says how each document stands there.
   */
  search(compiled: McpCompiled, query: McpKnowledgeQuery): Promise<McpKnowledgeFound | "busy">;
  /** The address of a source in the app, or of what is `below` it: `<page>` or `tables/<table>`. */
  address(ref: string, source: string, below?: string): string;
}

/** One text of a version in short, for the lists of documents. */
export interface McpDocumentStanding {
  readonly state: McpDocumentState;
  /** Something the document describes has changed since. */
  readonly changed: boolean;
  /** The approval came with the demo company: no person gave it. */
  readonly demo?: true;
}

/**
 * What the host's records say about one document in a version, for `get_document`. **Never the name of a person and never the
 * text of a report** (ADR-0013 update 2026-12-28, ADR-0052): this type has no field for either.
 */
export interface McpDocumentRecord {
  /** Absent for a document without a text here (a `url`, a file that is missing or cannot be read). */
  readonly state?: McpDocumentState;
  /** When the text was approved or taken over, ISO 8601. */
  readonly at?: string;
  /** As in {@link McpDocumentStanding}. */
  readonly demo?: true;
  /** When somebody said last that the text still holds, after that. */
  readonly confirmedAt?: string;
  /** The commit the text came with, and its date. */
  readonly version?: { readonly commit: string; readonly at: string };
  /** What the text describes that is different since; empty: nothing. */
  readonly changes: readonly DocumentTargetChange[];
  /** The open reports of readers about the document; absent for a version that takes none. */
  readonly reports?: { readonly count: number; readonly latest?: string };
}

export type McpCompareRefused =
  | { readonly refused: "unknown_ref"; readonly ref: string }
  | { readonly refused: "unrelated_histories" };

/**
 * Everything the tools need from their host. Create one per caller (session, API token or stdio
 * process): `authorize` and `locale` describe that caller.
 *
 * - **Permissions:** every tool calls `authorize` before it reads anything, with the ref it is
 *   about to read. Return `false` or an {@link McpDenial} to deny: the tool answers `forbidden` and reads nothing. The
 *   server maps `read` to the viewer role and checks department scope for `propose`, exactly
 *   like the REST API; the CLI (a local folder) may allow everything.
 * - **Refs:** `compiled` and `compileOverlay` answer `undefined` for a ref that does not exist;
 *   the tool then answers `unknown_ref`. They may also accept commit ids.
 * - **Errors:** a method that throws makes the tool answer `internal_error`, with the error passed
 *   to `onError` (log it there; its message is not sent to the client).
 * - Methods may be called concurrently; results must not be mutated by the host afterwards.
 */
export interface McpContext {
  /** Language of diagnostic messages and kind labels in tool outputs. */
  readonly locale: Locale;
  /** The ref a tool reads when the caller passes no `ref` (usually `main`). */
  readonly defaultRef: string;
  /**
   * The caller's user id (`ProposalSummary.createdBy.id`), for `list_proposals`' `mine` and the
   * `mine` flags of proposals and comments. Optional: a host without proposals has none.
   */
  readonly userId?: string;
  /**
   * May the caller do this? Called once per tool call, before any other method. Only `true` allows it;
   * a {@link McpDenial} denies and says why.
   */
  authorize(request: McpAccessRequest): boolean | McpDenial | Promise<boolean | McpDenial>;
  /** The refs the caller can read, in display order (main, scenarios, proposals, snapshots). */
  listRefs(): Promise<readonly McpRef[]>;
  /** The compiled model of `ref` (from the host's compile cache), or `undefined` if unknown. */
  compiled(ref: string): Promise<McpCompiled | undefined>;
  /**
   * Compiles the files of `ref` with `files` laid over them (added or replaced by path) and the
   * `deleted` paths removed, without writing anything. The text of a document goes into the
   * compile's list of documents, by its content id. `undefined` if `ref` is unknown. `files`
   * holds only the overlay; paths are checked by the tool (relative POSIX, no `..`). Only
   * `propose_change` passes `deleted`; a host that implements `propose` must honor it, and answers
   * a deleted path that `ref` does not have with an {@link McpOverlayRefused}, not a throw.
   */
  compileOverlay(
    ref: string,
    files: FileSet,
    deleted?: readonly string[],
  ): Promise<McpCompiled | McpOverlayRefused | undefined>;
  /**
   * The workspace files of `ref` (`c4visual.json`, `*.c4v`, `*.bpmn`: the files the model is
   * compiled from) and the texts of its documents, sorted by path, or `undefined` if `ref` is
   * unknown. Server: the commit's tree (`ls-tree`); CLI: the folder.
   */
  listFiles(ref: string): Promise<McpFileListing | undefined>;
  /**
   * One workspace file or text of a document of `ref` (`content: null` if there is none at `path`,
   * with `unreadable` if there is one that cannot be read), or `undefined` if
   * `ref` is unknown. `path` is checked by the tool first (`isSafeWorkspacePath` of
   * `@c4visual/model`); files outside the workspace layout count as absent.
   */
  readFile(ref: string, path: string): Promise<McpFile | undefined>;
  /**
   * Creates a change proposal from a change `propose_change` checked (ADR-0023): a new proposal
   * branch with one commit, never a write to the target (invariant 10). Optional: the
   * `propose_change` tool is registered only when the host implements it (the CLI does not).
   * A refusal is a result, not a throw; a throw is an `internal_error`.
   */
  propose?(request: McpProposeRequest): Promise<McpProposeResult>;
  /**
   * One page of the proposals the caller may read, as `query` filters them, or `undefined`
   * when `query.cursor` is not one this host returned. Optional, together with `getProposal`:
   * `list_proposals` and `get_proposal` are registered only when the host implements both (the
   * server, through `ProposalService`; the CLI does not).
   */
  listProposals?(query: McpProposalsQuery): Promise<McpProposalPage | undefined>;
  /**
   * Proposal `number` with its comment thread, or `undefined` when there is none the caller may
   * read (an unknown number and one outside a grant look the same). Marks it read for the caller,
   * as opening it in the web app does (ADR-0023's unread markers). Also used by `propose_change`
   * with `proposal`, to find the proposal's branch, target and status.
   */
  getProposal?(number: number): Promise<McpProposal | undefined>;
  /**
   * Adds the caller's comment to an open proposal (ADR-0023: every role that reads it; the
   * author's comment answers an open 'Rückfrage' and resets the review state). Optional: the
   * `comment_on_proposal` tool is registered only when the host implements it (the server,
   * through `ProposalService.addComment`; the CLI does not). A refusal is a result, not a throw.
   */
  commentOnProposal?(request: McpCommentRequest): Promise<McpCommentResult>;
  /**
   * The semantic diff of two refs: exactly `GET /api/v1/compare`'s answer for `query`
   * (`CompareResponse` of `@c4visual/api-contract`: the `ModelDiff`, the findings delta, the
   * compared commits and the names), or a refusal as a result. Read-only: it creates no ref
   * (ADR-0013). Optional: `compare_refs` is registered only when the host implements it (the
   * server, through `compareRefModels`; the CLI does not).
   */
  compareRefs?(query: McpCompareQuery): Promise<CompareResponse | McpCompareRefused>;
  /**
   * Every live comment on a process of the default ref (ADR-0044), oldest first, deleted ones left
   * out. Read-only. Optional: `list_process_comments` is registered only when the host
   * implements it (the server, through its comment service; the CLI does not).
   */
  listProcessComments?(): Promise<McpProcessComments>;
  /**
   * A value stream's AI review report (ADR-0045): the newest of `valueStream`, or the report
   * `report` by id; `undefined` when there is none. Reports are app data of the server, read by
   * every role that reads the model. Optional: `get_value_stream_report` is registered only when
   * the host implements it (the server; the CLI has no reports).
   */
  valueStreamReport?(
    query: { readonly valueStream: string } | { readonly report: string },
  ): Promise<ValueStreamReport | undefined>;
  /**
   * How every document with a text stands in the version `ref`, compiled at `commit`, by key. Optional, together with
   * `documentRecord`: a host without records (the CLI) has neither, and the tools answer the state `unknown`.
   */
  documentStates?(
    ref: string,
    commit: string,
  ): Promise<ReadonlyMap<DocumentKey, McpDocumentStanding>>;
  /** What the host's records say about `document`, an element of the version `ref` at `commit`. */
  documentRecord?(ref: string, commit: string, document: ModelDocument): Promise<McpDocumentRecord>;
  /**
   * The address of the app's page of a document, a system, a module or a process (at `step`) in the version `ref`: where a person reads it and reports a
   * mistake. Optional: a host without an app (the CLI) has none, and the answers leave it out.
   */
  appPage?(ref: string, key: ElementKey, step?: string): string;
  /**
   * Documentation from outside and data dictionaries (ADR-0053). Optional: the knowledge tools are registered only when the host has it (the server; the
   * CLI does not).
   */
  readonly knowledge?: McpKnowledge;
  /** Receives unexpected errors of a tool call, for logging. Optional. */
  onError?(error: unknown, tool: string): void;
}
