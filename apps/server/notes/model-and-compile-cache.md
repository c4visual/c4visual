# ModelService, compile cache and compile pool

How a ref's compiled model is built, cached and served.

## ModelService

**The compiled model of a ref is `ModelService`** (`model/model-service.ts`, also
`app.models`). Every caller (REST, uploads, the MCP endpoint) goes through it, so all
share the compile cache and the ref rules. It does no authorization: check roles and department
scope first (invariant 8). A `ref` is a managed ref name (`main`, `scenario/<slug>`,
`proposal/<id>` → `refs/heads/…`; `snapshot/<slug>` → `refs/tags/…`) or a full commit id;
other names resolve to `null`.
- `getCompiled(ref) → { commit, result } | null` (`null`: no such ref). `result` is the
  engine's whole `CompileResult` (model, diagnostics, stepSequences, bpmnCoverage, stats),
  usable as the views `ViewContext`. Shared between callers: read-only.
  `compiledCommit(commit) → CompileResult` is the same for a full commit id the caller knows
  to exist (a proposal row's base and head): no `resolve`, so no git process on a
  cache hit; a commit that is gone throws.
- `resolve(ref) → commit | null`; `readFiles(commit) → FileSet` (every workspace file of the
  commit's tree, sorted, as `GitWorkspace.readFiles`); `listFiles(commit) → { path, size }[]`
  (its paths and blob sizes, `GitWorkspace.listFiles`: one `ls-tree -l`, no blob read);
  `readFile(commit, path) → string | null` (one file of it, `GitWorkspace.readFile`: that one
  blob); `readDocuments(commit) → DocumentList` (the Markdown files with their content ids, the second
  input of every compile, ADR-0049; never fails for one of them) and `paths(commit)` (the paths of both);
  `listRefs() → RefInfo[]` (managed refs, `compareRefs`);
  `engineVersion`; `cacheStats` (`{ memoryHits, databaseHits, compiles }`).
- **File cache**: `readFiles` and `readFile` of a full commit id answer from an
  in-memory LRU bounded by bytes (`ByteLruCache`, `model/lru.ts`): `fileCacheBytes`, default
  `DEFAULT_FILE_CACHE_BYTES` 64 MiB, counted as the UTF-8 bytes of the key, the paths and the
  texts. A commit's `FileSet` is kept under its id (`readCompiled`, `compileOverlay` and the
  compile on a cache miss read through it too), one file read on its own under
  `<commit>:<path>`; `readFile` answers from the commit's `FileSet` when it is kept. A second
  read starts no git process, concurrent `readFiles` of one commit share one, a failed read and
  an entry larger than the bound are not kept, and a ref name (`main`) is never kept: it may
  move. Shared between callers: read-only. `listFiles` is not cached (its sizes are the stored
  blobs', not the decoded texts').
- `readCompiled(commit) → { files, result }`: the commit's workspace files (read once) and their
  compile from the compile cache.
- `compileTree(merge: { ours, theirs, tree }) → { files, result }` (a `MergeTreeResult` fits):
  the workspace files of a merged tree (`readTree`) and their compile, kept in an in-memory LRU
  (`mergeCacheSize`, default `DEFAULT_MERGE_CACHE_SIZE` 16) by `<ours>.<theirs>.<engine
  version>`, single flight per key, a failed compile not kept; never in `compiled_models` (a
  tree is no commit: a merge stores the result for its merge commit). `mergeCacheStats` =
  `{ hits, compiles }`. Compile only clean merges (conflicted trees hold markers).
- `compileOverlay(base, changes: FileChanges, { renamedKeys?, movedPaths? }) → { baseCommit,
  base, files, changes, stored, movedPaths, gate, result } | null`: lays the change set
  (upserts and deletions) over the tree of `base` (ref, commit id, or `null` for the empty
  tree), compiles and runs the write gate; every upsert is taken as git stores it and reads
  return it (`toStoredText` of `@c4visual/workspace`: no leading BOM, LF), so an upsert that
  differs from the base's file in those alone is `unchanged`, moves (`movedPathsOf`) pair
  those texts, and the compile is the one of the commit's files; `stored` is that change set,
  which the callers commit (`commitChanges`,
  `ProposalService.create` and `append` without a staged compile), so blob, reads, compare and
  cached compile agree; nothing is written or cached; `null` if `base` does not exist; a
  deleted path the base lacks is 422 `invalid_changes` (`missing-delete`), an entry of a
  client's `movedPaths` that is no move of the set `invalid-moved-path`; `movedPaths` of
  the result is `movedPathsOf` merged with the client's (`withMovedPaths`). Callers check the
  `FileChanges` first (`checkFileChanges`).
- `commitFiles({ ref, expectedParent, changes: FileChanges, author, message, compiled? },
  { origin, renamedKeys?, actor }) → CommitResult`: compare-and-swap commit through
  `GitWorkspace.commit` with the trailers; `compiled` (the staged compile) becomes the new
  commit's cached result; then the audit port. Every commit the app writes passes here (editor,
  forms, import, interview, uploads, proposals), so it refuses a **case twin** first (`write/case-twins.ts`: `caseTwinOf(changes, base paths)` is `findCaseTwin` of
  `@c4visual/model` on the tree the change results in): an upserted path that differs only in
  letter case from another path of that tree, in its file name or a folder, is 422
  `invalid_changes` `unsafe-path` with the path (Windows and macOS would check out one of the
  two). The base's paths come from `paths(expectedParent)`, which the caller has read
  already (no git process); a document the base holds counts only when the change writes a document. A rename that changes only the letter case passes (the old path is
  deleted), and twins the repository already has are refused only when one of them is written.
  Where a commit comes after other writes, the same check runs before them:
  `ProposalService.create` and `append` (`requireNoCaseTwin`, before a number, a row or a branch
  exists) and `stageUpload` (as `invalid_upload`).
  Merges also refuse a case collision new against both parents: `commitMerge` checks
  the exact final workspace paths, including conflict resolutions. `requireNoMergeCaseTwin`
  reconstructs the other parent's names from the already cached base-to-head deltas and the
  first parent's files, so it adds no Git process or compile. The proposal merge checks before
  its close intent too. `findMergeCaseTwin` of model compares canonical prefix spellings in
  each parent separately; unchanged legacy pairs pass, but cannot conceal a new pair or third
  spelling. A refusal has `InvalidChangesDetails { reason: "unsafe-path", path, twin }` and
  changes no refs/rows/events/audit. Names Windows cannot
  check out (device names, `< > " | ? *`, a trailing dot or space) need no tree:
  `checkFileChanges` refuses them in every caller.
- `commitMerge({ ref, merge, mergeParentRef, resolutions?, author, message, compiled, paths },
  { origin, proposal?, actor }) → CommitResult`: the merge commit of a `MergeTreeResult`, clean
  or conflicted with one `MergeResolution` per conflicted path (a refresh an Expert resolved;
  the caller checks them), parents `[merge.ours, merge.theirs]`, through
  `GitWorkspace.commitMerge`, CAS on `ref` at `merge.ours` and on `mergeParentRef` at
  `merge.theirs` in one ref transaction (a `RefConflict` names the ref that moved); the trailer
  `C4visual-Origin`, plus `C4visual-Proposal: <proposal>` for a merge into the target (a
  refresh names none: the trailer marks merges, and the reconcile and the number check look for
  it); `compiled` (the merged tree's compile) cached for the merge commit; then the audit port
  (`old`: `merge.ours`, `paths` sorted, `proposal` when given). `mergedPaths` is the full
  final file-list from the caller's compiled/resolved files, not the changed-path audit list.
- `compileResolved(merge, resolved: FileChanges) → { files, result }`: the workspace files of a
  conflicted merged tree with the resolved files laid over it, compiled; not cached (the merge
  commit stores it).

## Compile cache

**Compile cache** (`model/compile-cache.ts`): by commit SHA + engine version, an in-memory LRU
(16 results) over `compiled_models`. The column is `json`: `jsonb` would reorder object keys and
break determinism. A SHA either level holds is never compiled again; concurrent requests for one
SHA share one load or compile; a failed compile is not cached; table errors only log a warning.
The engine version (`model/engine-version.ts`) hashes the sources and `package.json` of `bpmn`,
`dsl`, `engine` and `model` (in a bundle: `compile-worker.mjs`, where every compile runs). It
reads the files all at once and hashes them in a fixed order (package, `package.json`, sorted
paths): one awaited read after another took seconds and broke `useTestServer`'s 10 s hook
under load.

## Cache prune

**Cache prune**: `CompileCache.prune(policy, refCommits, now?)` deletes the rows of other
engine versions, then the rows of this version that are neither among the newest
`keepNewest` (`created_at`, ties by commit), nor used within `maxAgeDays` (`last_used_at`,
0 = no age rule), nor a commit of `refCommits()`; it asks for the refs only when some row is outside the
policy (no git call for a small table). `ModelService.pruneCache(policy)` passes every branch
and tag commit (`main`, scenarios, open proposals' heads, snapshots). `scheduleCachePrune`
(`model/cache-prune.ts`) runs it in `onReady` (awaited) and every
`COMPILE_CACHE_PRUNE_INTERVAL_MS` (1 h, `AppDependencies.compileCachePruneIntervalMs`;
`unref`'d timer, stopped on close); prunes never overlap, a failure logs `compile cache:
prune failed` (warn) and the server starts anyway. Policy from `C4V_COMPILE_CACHE_KEEP`
(default 100) and `C4V_COMPILE_CACHE_MAX_AGE_DAYS` (default 7) → `config.compileCache`.

## Last use

**Last use** (migration `0029_compiled_models_last_used`): `compiled_models.last_used_at`
is set on insert and marked by a read from memory or the table at most once a day per row
(the memory entry keeps the last mark; the `UPDATE` only matches a mark older than a day, also
across processes); a failed mark logs `compile cache: use mark failed` (warn). The migration set
it to `created_at` for older rows. Indexes on `(engine_version, created_at)` (`keepNewest`) and
`(engine_version, last_used_at)` (the age rule). `CompileCacheOptions.now` is the clock of the
marks (the app passes none: the prune also runs on the system clock).

## Compile pool

**Compile pool** (`model/compile-pool.ts`): existing `compile` and
`applyOperations` calls are interactive and remain compatible with `ModelService`. Worker
messages contain engine inputs only; scheduling metadata never enters `ApplyOptions` or the
isomorphic packages. `serveCompiles(compile, applyOperations)` compiles/plans off the event
loop; only `model/compile-worker.ts` imports the engine runtime. The main thread uses the
lightweight `engine/classify` entry for paths.
- Interactive tasks precede queued interview tasks, FIFO within each class. A running task is
  not preempted for priority. One worker runs at most one interview before a queued user read
  or save; with multiple workers, at most `size - 1` interviews run, reserving one slot for
  interactive work. The existing `C4V_COMPILE_WORKERS` (1–32) and CPU-based default stay.
  Up to eight interactive requests may wait (`maxQueuedInteractive`). A further request
  that must wait receives a retryable 503 with reason `overloaded`. A request that can
  immediately use a reserved worker still runs. This bound counts jobs, independent of the
  interview cap and the queue deadline.
- Trusted server-only `applyInterviewOperations(sessionId, files, operations, options?, signal?,
  admission?)` and `compileInterview(sessionId, files, signal?, admission?)` share one session
  lock and a global cap of 8 queued/running interview tasks (`maxInterviewTasks` constructor
  option). With the default `SessionAdmission` `"refuse"` a second job for a session gets
  `session_busy`; capacity gets `overloaded`, both resumable refusals. The
  writer's tasks (turn tools, turn-start preview, corrections, replan, confirmation/submit
  replay) use the interview id; the read-only participant preview GET uses its own key
  `interviewPreviewPoolKey(id)` (`${id}:preview`, `ai/interview-drafts.ts`), still counted
  against the global cap, so a preview and the writer's turn never refuse each other.
  The preview admits with `"wait"` (the planner's `admission` option): a second preview of a
  session (another tab, or a refetch right after a cancelled one) waits FIFO until the key's
  task has settled, or for a cancelled task until its worker has exited, instead of being
  refused. Overlapping participant previews of one unchanged session (same revision,
  generation, accepted base commit and login) share one in-flight pre-draft plan instead
  (`InterviewDraftService.previewFlights`): one pool task, the same answer; a caller's
  abort ends only its own wait (`cancelled`), and the shared task is aborted when every caller
  has aborted. A waiting task counts as queued, against the global cap and its queue
  deadline; abort, `cancelInterviewSession` and close remove it. At most
  `MAX_WAITING_PER_SESSION` (2) tasks wait per key; a further `"wait"` arrival gets the
  retryable `session_busy`, so one session's previews never fill the global cap and refuse the
  writer's turn or another session with `overloaded`. These
  methods grant no access: the interview draft integration must verify the live
  principal/grant/generation before enqueue and application. Ordinary REST/MCP clients cannot
  select task class. Shared cached compiles stay interactive and caller-independent.
- Every task has a queue deadline (30 s from admission) and execution deadline (60 s from
  dispatch, worker startup included), configurable as positive integer milliseconds via
  `queueWaitMs`/`executionMs` when constructing the pool. Cancellation through `AbortSignal`
  or `cancelInterviewSession` removes queued work; running abort/timeout **terminates the
  worker**. Its physical slot, interview class quota, global admission and session lock stay
  occupied until actual exit. Late replies are ignored. Never recycle a still-running worker
  just because its promise rejected. Revocation/expiry must trigger cancellation; durable
  session fencing is independent.
- **One caller's share**: a caller's interactive tasks hold at most
  `maxRunningPerCaller` workers (default `defaultRunningPerCaller(size)`: all but one, at least
  one, the interview class's reservation). A further one stays queued within its queue
  deadline while the dispatcher takes the first interactive task whose caller is below the
  limit, else an interview task; nothing is refused for it. A cancelled or timed-out task
  counts until its worker has exited. So one user's slow compiles (hostile uploads, each up to
  `executionMs`) leave a worker to everyone else. The pool reads the caller once, at
  admission, from `CompilePoolOptions.caller`: the app passes `CompileCallers.current`
  (`model/compile-callers.ts`), the user id of the request the call runs in, carried in an
  `AsyncLocalStorage` (hooks `onRequest` and `preValidation`, as the load monitor's; read
  late, since the access-control hook sets `request.auth` after it). No service between a
  route and the pool passes a user along. Work outside a request, routes of role `public` and
  a pool a test injects have no caller and are never held back. The public demo's visitors
  (ADR-0037) share one user id, so together they are one caller: anonymous traffic never
  takes the last worker from the signed-in users. The caller is an opaque key: never logged,
  never in `stats`. A cached compile that several requests wait for (single flight) counts
  for the request that started it. Tests: `test/compile-pool-callers.test.ts` (the pool, and
  `CompileCallers` beside a stand-in for the access hook) and
  `test/compile-callers-app.test.ts` (the real app: the caller its own pool reads during a
  request with a session and with an API token; it records the pools' options through a
  `vi.mock` of `compile-pool.ts`, since a pool never tells its caller).
- `CompilePoolError` reasons `overloaded`, `session_busy`, `queue_timeout`, `execution_timeout`,
  `cancelled`, `closed` map to HTTP 503 `service_unavailable` with content-free details
  `{ dependency: "compile_pool", reason, retryable }`. Cancellation, close and `execution_timeout`
  are not retryable, and the last has its own message (the content is too complex); other refusals leave the caller able to resume. Compiler-thrown errors retain the original
  name/message/primitive properties; worker errors/exits fail only that task and replace the
  worker. Clone failures release live workers. Close stops queued, active and retiring work.
- `stats` / optional health `compilePool` expose process-lifetime aggregate class counts,
  physical workers/terminating count, admission limit, completions/failures/overloads,
  cancellations/timeouts and queue/execution latency totals/maxima/sample counts. Latencies
  measure admission→dispatch and dispatch→promise settlement; terminating physical work may
  outlive settlement. No paths, session/user ids, model inputs or error text are exposed.
  `crashes` counts workers that stopped on their own (exit, uncaught error, out of memory),
  not the ones the pool terminated (cancel, timeouts, an uncopyable message) or closed.
  Custom injected compile/plan functions without a pool omit the optional stats.
- Crash log: the pool takes the app's logger (`log`, `CompilePoolLog`). Each crash
  logs at warn, content-free: `{ exitCode, errorCode, task, memoryLimitMb }` with
  `compile worker ran out of memory` (`ERR_WORKER_OUT_OF_MEMORY`) or
  `compile worker stopped unexpectedly`; the request that ran the task logs its error.
- Memory limit: `memoryLimitMb` (`C4V_COMPILE_WORKER_MEMORY_MB`, config
  `compileWorkerMemoryMb`, 64-65536, default none) becomes each worker's
  `resourceLimits.maxOldGenerationSizeMb`. A compile past it ends its worker with
  `ERR_WORKER_OUT_OF_MEMORY`: that task fails, the next one gets a new worker, the server's
  heap is untouched. The floor is 64 MB, since a lower limit fails every compile.
- Workers start on demand and idle workers are unref'd. `compileWorkerUrl()` selects the
  bundled `compile-worker.mjs`, else source entry `compile-worker-source.ts`; the pool imports
  only Node built-ins and types, so native test workers need no resolution hooks.

## Read routes

**Read routes** (`routes/model.ts`): every role reads every ref. `GET /api/v1/refs` gives each
proposal ref of an open proposal `proposal: { number, title }` from the table
(`ProposalService.refLabels`, no git call once the half-done merges are finished, first
the labels, then the branch listing, so a merge finished there is neither listed nor labelled);
a proposal branch without a row (an unregistered push) and closed proposals (their branch is
gone) carry none. Every ref carries its head commit's committer date and author name
(`committedAt`, `author`; from the ref listing itself, `GitWorkspace.listRefHeads`). Order: `compareRefs`. The model route sends the
compile result without diagnostics and stats (`model`, `stepSequences`, `bpmnCoverage`); the
file route sends one workspace file of the ref's tree (`ModelService.readFile(commit, path)`,
`file_not_found` if the tree has none); the workspace route sends every workspace file of it
(`ModelService.readFiles(commit)`, sorted by path, `[]` for a tree without any; a missing `main`
is the empty tree, `{ commit: null, files: [] }` without ETag, saved onto with
`expectedParent: null` as uploads do) for the editors. Per-ref answers carry
`ETag: "<commit>.<engineVersion>"` (the workspace route: `"<commit>"`, since it compiles
nothing; its 304 is answered before the tree is read) and `Cache-Control: private, no-cache`; a
matching `If-None-Match` gets 304. The diagnostics `department` filter is model's `departmentFindingFilter`
(the rule of Mein Bereich and `list_diagnostics`): findings located in `departments/<id>/`,
or about an element declared there, owned by it (`owner`) or Stammdaten it maintains.

## Texts of documents (ADR-0049)

- `model/documents.ts`: `workspacePaths` (files and documents) and `comparableFiles` (each document's mark in
  place of its text) for every comparison of two workspaces: overlay, review, moves. Use them wherever
  `files.keys()` alone would miss a document. `CompiledFiles` and `OverlayCompile` carry `documents`.
- A text is loaded only by `readFile` (when one is opened), a push (the ones it changes) and a
  counter-change (the ones it writes back).
- `model/document-updates.ts`: `documentUpdates(workspace, { scenario, source })` lists the documents that
  had changed on both sides each time a scenario was updated, from the merge commits alone: it asks
  `mergeTree` for the same merge again, so moves are followed and it agrees with the dialog.
  „Betroffene Dokumente“ (#574) asks for it.
- `compiledAside` (`CompileCache.getAside`) reads and stores in the table as `compiledCommit` does and keeps nothing in memory: for a
  look at many versions at once.
- Every compile gets them, the interview's too (`DraftPlanOptions.baseDocuments`): a compile that
  forgets them would be cached for its commit. `sentOptions` of the pool names each `ApplyOptions` field
  it forwards, so a new option is added there.
