# Public API

Exported from `src/index.ts`; `test/index.test.ts` pins the runtime exports.

- **`createMcpServer(ctx, options?) → McpServer`**: registers the read tools, then the
  proposal tools when `ctx.listProposals` and `ctx.getProposal` are functions, then
  `compare_refs` when `ctx.compareRefs` is one, then each write
  tool whose host method is a function (`propose_change`: `ctx.propose`, `comment_on_proposal`:
  `ctx.commentOnProposal`); the host calls
  `await server.connect(transport)`. One server per `ctx`, i.e. per caller (a stateless HTTP host
  creates one per request). `McpServerOptions { name? = "c4visual", version? = "0.0.0" }`.
- **`READ_TOOL_NAMES`**, `ReadToolName`: the tool names, in registration order (the eight
  first tools, then `list_files`, `get_file`, then the KPI and data-model tools `explain_measure`,
  `get_data_object`, `get_fact`, then `get_context_pack`, then the physical
  tools `get_join_path` and `find_source`, then `get_document`).
- **`PROPOSAL_TOOL_NAMES`**, `ProposalToolName`: `["list_proposals", "get_proposal"]`,
  read tools registered after `READ_TOOL_NAMES` for a host with proposals.
- **`COMPARE_TOOL_NAMES`**, `CompareToolName`: `["compare_refs"]`, a read tool
  registered after `PROPOSAL_TOOL_NAMES` for a host with `compareRefs`.
- **`REPORT_TOOL_NAMES`**, `ReportToolName`: `["get_value_stream_report"]`, a read tool
  registered after `COMMENT_TOOL_NAMES` for a host with `valueStreamReport` (ADR-0045).
- **`KNOWLEDGE_TOOL_NAMES`**, `KnowledgeToolName`: `["list_knowledge_sources", "search_knowledge",
  "get_knowledge_page", "search_tables", "get_table"]`, read tools registered after `REPORT_TOOL_NAMES` for a host with
  `knowledge` (ADR-0053).
- **`WRITE_TOOL_NAMES`**, `WriteToolName`: `["propose_change", "comment_on_proposal"]`,
  registered last.
  `ToolName` is any of the seven.
- `scripts/docs.test.mjs` requires [docs/model/expert-tools.md](../../../docs/model/expert-tools.md)
  to list every tool of the seven lists and every client-facing `MCP_ERROR_CODES` entry (all but
  `invalid_edit`): change them together.
- **Read-result schemas and types:** each read tool exports `<PascalCaseTool>OutputSchema`
  and the inferred `<PascalCaseTool>Output` type (for example `GetProcessJourneyOutputSchema` and
  `GetProcessJourneyOutput`). This covers all `READ_TOOL_NAMES`, the two proposal reads and
  `compare_refs`: `ListRefs`, `SearchElements`, `GetElement`, `ListDiagnostics`,
  `GetProcessJourney`, `GetMasterDataLineage`, `GetCapabilityCoverage`, `ValidateDsl`, `ListFiles`,
  `GetFile`, `ExplainMeasure`, `GetDataObject`, `GetFact`, `GetContextPack`,
  `GetJoinPath`, `FindSource`, `GetDocument`,
  `ListProposals`, `GetProposal`
  and `CompareRefs`. These are the same strict zod
  objects registered with the SDK, not copied shapes. Use
  `OutputSchema.parse(result.structuredContent)` (or the equivalent parsed text for older clients)
  to validate and infer a successful result; errors have their separate protocol envelope. Exporting
  a schema registers no tool.
- **`renderMcpMessage(message, locale)`**, `McpMessage`, `McpMessageParams`: the text of a tool
  error (a `ui:mcp.errors` key with its params, or a `_one`/`_other` pair with `count`) in a
  locale; `apps/server` renders its interview fallback envelope with it.
- **`changeProblemText(problem)`**: the `McpMessage` of a refused change set, from the `details`
  of a `checkFileChanges` problem or a server `invalid_changes` / `payload_too_large`
  `ApiProblem` (`undefined` for an `invalid_changes` reason without a text); the server's
  `proposeRefusal` uses it.
- **`SERVER_INSTRUCTIONS`**: the `initialize` instructions (keys, namespaces, workflow, the
  compact-JSON conventions).
- **`MCP_ERROR_CODES`**, `McpErrorCode`: `forbidden`, `unknown_ref`, `not_found`,
  `ambiguous_key`, `wrong_kind`, `invalid_cursor`, `invalid_path`, `too_large`, `internal_error`,
  then for `propose_change` `edit_failed`, `compile_errors`, `no_changes`, `ref_changed`,
  then `proposal_closed` (`propose_change` with `proposal` on a merged, declined or
  withdrawn proposal), then `base_required` (a `content` replacement or a delete of an
  existing file without `base`), then `invalid_edit` (below), then `invalid_content`
  (a `propose_change` text that is not valid Unicode, `checkFileChanges` reason
  `not-unicode`), then `unrelated_histories` (`compare_refs` in mode `fork` on refs
  without a common history). Stable; add new codes at the end.
- **The context** (`src/context.ts`), implemented by the hosts:

  ```ts
  interface McpContext {
    readonly locale: Locale;                 // "de" | "en" (@c4visual/i18n)
    readonly defaultRef: string;             // read when a call passes no `ref` (usually "main")
    readonly userId?: string;                // the caller, for `mine`
    authorize(request: McpAccessRequest): boolean | Promise<boolean>;
    listRefs: Promise<readonly McpRef[]>;  // display order: main, scenarios, proposals, snapshots
    compiled(ref: string): Promise<McpCompiled | undefined>;            // undefined = unknown ref
    compileOverlay(ref: string, files: FileSet, deleted?: readonly string[]):
      Promise<McpCompiled | McpOverlayRefused | undefined>;  // { refused: "not_found", path }
    listFiles(ref: string): Promise<McpFileListing | undefined>;        // undefined = unknown ref
    readFile(ref: string, path: string): Promise<McpFile | undefined>;  // undefined = unknown ref
    propose?(request: McpProposeRequest): Promise<McpProposeResult>;   // write hosts only
    listProposals?(query: McpProposalsQuery): Promise<McpProposalPage | undefined>;
    getProposal?(number: number): Promise<McpProposal | undefined>;
    commentOnProposal?(request: McpCommentRequest): Promise<McpCommentResult>;
    compareRefs?(query: McpCompareQuery): Promise<CompareResponse | McpCompareRefused>;
    onError?(error: unknown, tool: string): void;                       // log unexpected errors
  }
  interface McpAccessRequest {
    permission: McpPermission; tool: string; ref?: string; paths?: readonly string[];
    proposal?: number;     // propose_change with `proposal`, comment_on_proposal; no `ref`
  }
  type McpPermission = "read" | "propose" | "comment";
  interface McpRef {
    name: string; kind: McpRefKind; commit?: string; committedAt?: string;
    snapshot?: McpSnapshotInfo;              // snapshot refs only (server and `mcp --ref`); list_refs drops it elsewhere
  }
  interface McpSnapshotInfo { createdAt: string; createdBy: string; note?: string } // the annotated tag
  type McpRefKind = "main" | "scenario" | "proposal" | "snapshot" | "demo" | "folder";
  interface McpCompiled { ref: string; commit?: string; result: CompileResult }
  interface McpFileListing { ref: string; commit?: string; files: readonly McpFileInfo[] }
  interface McpFileInfo { path: string; size: number }   // size: blob bytes, see below
  interface McpFile { ref: string; commit?: string; content: string | null } // null = no such file
  interface McpProposeRequest {
    ref: string; baseCommit?: string; base?: string; title: string; description?: string;
    changes: FileChanges;                    // @c4visual/api-contract (ADR-0021), edits applied
    proposal?: number;                       // append to this open proposal
  }
  type McpProposeResult =
    | { status: "created" | "appended"; ref: string; commit: string; proposal: McpProposalRef }
    | { status: "refused"; code: McpProposeRefusalCode; text: McpMessage;  // ui:mcp.errors key
        introduced?: readonly Diagnostic[] };
  interface McpProposalRef { number: number; ref: string; url?: string }
  type McpProposeRefusalCode = "forbidden" | "unknown_ref" | "invalid_path" | "invalid_content"
    | "not_found" | "too_large" | "no_changes" | "compile_errors" | "ref_changed"
    | "proposal_closed";                                                // part of McpErrorCode
  interface McpProposalsQuery {
    status: readonly ProposalStatus[];       // at least one, in lifecycle order
    target?: string; department?: string;    // department: an org key
    createdBy?: string; changesRequested?: boolean; limit: number; cursor?: string;
  }
  interface McpProposalPage { proposals: readonly ProposalListItem[]; nextCursor?: string }
  interface McpProposal {
    proposal: ProposalDetail; comments: readonly ProposalComment[];
    files: readonly McpProposalFile[];       // sorted by path
  }
  interface McpProposalFile { path: string; change: McpFileChange }
  type McpFileChange = "created" | "updated" | "deleted";
  interface McpCommentRequest { proposal: number; body: string; element?: string }
  type McpCommentResult =
    | { status: "commented"; comment: ProposalComment }
    | { status: "refused"; code: McpCommentRefusalCode; text: McpMessage };
  type McpCommentRefusalCode = "forbidden" | "not_found" | "proposal_closed" | "ref_changed";
  interface McpCompareQuery { base: string; head: string; mode: CompareMode }
  type McpCompareRefused =
    | { refused: "unknown_ref"; ref: string }   // the side that is no ref or commit, as given
    | { refused: "unrelated_histories" };       // mode fork without a merge base
  ```

  - `authorize` is called exactly once per tool call, first. `ref` is the call's `ref` argument or
    `defaultRef` (absent for `list_refs`, the proposal reads and `compare_refs`); `paths` are the
    `validate_dsl` overlay paths (absent for `list_files` and `get_file`: reading a file is reading
    the ref, so a grant that sees the whole model sees every file), or every path of
    `propose_change`'s `changes` in the given order, deletes included. Every read tool asks for
    `read`, which the server maps to the viewer role (all refs readable, overview §6).
    `propose_change` asks for `propose` (`authorizeChange` over the `mcp` transport: keyuser and up
    within their department paths, with a token that has the `propose` scope, ADR-0024).
    `comment_on_proposal` asks for `comment` with `proposal`, no `ref` and no `paths` (server: every
    role that reads, with the `propose` scope, as ADR-0023's permission table lets viewers comment).
    Returning anything but `true` denies (`forbidden`); throwing denies too, as `internal_error`
    with the error sent to `onError`. A host may deny with `McpDenial { reasons, outside? }` (#760): the answer then names each
    reason in the host's order after its first sentence (`token`, `role`, `department` with the paths in `outside`), never how to
    get around it. The explanation is text only and never makes a call allowed.
  - `compiled(ref)` comes from the host's compile cache (server: keyed by commit SHA; CLI: the
    folder or a git ref). It may accept commit ids; `undefined` → `unknown_ref`.
  - `compileOverlay(ref, files)` compiles the ref's files with `files` added or replaced by path,
    writing nothing. `files` holds only the overlay, already checked by `validate_dsl`
    (`isSafeWorkspacePath` of `@c4visual/model`: relative POSIX path of at most 512 characters
    without `..`, `.` or empty segments, without `.git` and its NTFS/HFS+ aliases such as
    `.git.` or `git~1` in any letter case, no `\`, `:` or control characters; unique; at
    most 50 files of 1 MB each and 5 MB in total). The host may add its own limits. The text of a
    document (`isDocumentPath`) goes into the compile's list of documents, by the content id of the
    text as it is stored. `deleted`
    (only from `propose_change`) are paths to remove as well; a host with `propose` must honor it
    and answers a deleted path the ref does not have (any more: the ref moved on after the tool's
    `readFile`) with `McpOverlayRefused` `{ refused: "not_found", path }`, not a throw (server: `ApiProblem` `invalid_changes` `missing-delete` of `ModelService.compileOverlay`).
  - `listFiles(ref)` lists the workspace files (`c4visual.json`, `*.c4v`, `*.bpmn`: what the
    model is compiled from) and the `.md` texts of documents (ADR-0049) with their sizes;
    `readFile(ref, path)` returns one with its exact LF text, `content: null` when the ref has none
    at `path` (files outside the layout count as absent). The text of a document that is there but
    cannot be read also has `content: null`, with `unreadable`: `encoding` (not UTF-8) or `size`
    (above `MAX_DOCUMENT_BYTES`). A host that never sets it is still valid: such a text then reads as
    missing. A document whose name alone is refused is read as usual. Server: the commit's tree
    (`ModelService`, `ls-tree`); CLI: the folder's `FileSet`. `get_file` checks `path` (`isSafeWorkspacePath`) before `readFile` sees it.
    For a commit, `listFiles` is one `ls-tree -r -l` that reads no blob
    (`GitWorkspace.listFiles`, server and CLI `--ref`). The server's `readFile` reads one
    blob (`GitWorkspace.readFile`); the CLI's `--ref` `readFile` answers from the commit's kept
    `readFiles` (its `CommitCache`), for a document by reading its one blob.
  - **`size`:** for a commit, `listFiles` reports the `ls-tree` blob size, which equals
    the UTF-8 bytes of the LF text for the files the app and `.gitattributes` keep LF (the app's
    commits store LF); a blob pushed with CRLF or a BOM counts those bytes, so its listed size
    can exceed `get_file`'s. `get_file` keeps measuring the content it returns (`textBytes` of `model`,
    also for `too_large`); a folder's sizes are the UTF-8 bytes of the LF text, for a
    document the file's own bytes (it is not read).
    Measuring would read every blob, which this avoids.
  - `propose(request)` (optional) creates a proposal from a change the tool already checked
    against `baseCommit` (the one commit the reads and the overlay compile saw; absent for a
    folder) and answers `created` with the target `ref`, the proposal's `commit` and
    `{ number, ref, url? }`. `changes` holds only what changes: no upsert equal to the base,
    deletes of existing files, in the call's order. A refusal is a result, not a throw:
    `{ status: "refused", code, message, introduced? }` (server: the checks of
    `ProposalService.create`, e.g. a target that is no branch, the department scope, a token
    without `propose`, the gate on a moved base). The tool answers that code with that English
    message, and `introduced` as `diagnostics`. `base` is the call's `base`, the commit
    the client read, when it gave one: the tool has already compared the changed paths at `base`
    and on the head, so a created proposal still goes onto `baseCommit`. With `proposal`
    the host adds the change as one commit to that open proposal instead (server:
    `ProposalService.append`, the caller must be its author or a reviewer, in scope; an interview
    proposal: a reviewer only): `ref` is
    then the proposal's target, `baseCommit` the proposal head the tool checked, and the
    compare-and-swap expects `base ?? baseCommit` (`ref_changed` when the head moved since),
    `title` and `description` the commit message; it answers `appended`, or refuses with
    `proposal_closed` or `not_found` (no such proposal, or its branch and head commit are gone
    after a partial restore).
  - `listProposals(query)` and `getProposal(number)` (optional, together) read the
    proposals the caller may read (ADR-0023; shapes of `@c4visual/api-contract`).
    `listProposals` answers one page newest number first, `undefined` for a cursor it did not
    hand out (`invalid_cursor`); `getProposal` the detail with its timeline and the comment
    thread, `undefined` when there is none the caller may read (`not_found`), and marks it read
    for the caller like the web app's detail does, with the `files` it changes (server
    `ProposalService.changedFiles`, `changedPaths(mergeBase(target, head), head)`, a merged one
    from its stored base; none when its head commit is gone). `propose_change` with `proposal`
    calls `getProposal` too, for the proposal's branch, target and status.
  - `commentOnProposal(request)` (optional) adds the caller's comment to an open proposal:
    `body` (`CommentBody`: 1-4000 characters, not only whitespace, kept as written) and an
    optional `element` anchor (an element key; the host checks that the proposal changes it).
    It answers the new `ProposalComment`, or a refusal as a result (`McpCommentRefused`, a key of
    `ui:mcp.errors`; server: `commentRefusal` of `ProposalService.addComment`'s problems).
  - `compareRefs(query)` (optional) answers `GET /api/v1/compare`'s `CompareResponse`
    for `query` (api-contract), or a refusal as a result (`McpCompareRefused`; server:
    `compareMcpRefs`: a side that fails `RefOrCommit` or is `ref_not_found` → `unknown_ref`,
    `unrelated_histories` as it is).
  - A throwing method makes the tool answer `internal_error`; the error goes to `onError`, its
    message never to the client. Methods may run concurrently (`validate_dsl` calls `compiled`
    and `compileOverlay` together).
