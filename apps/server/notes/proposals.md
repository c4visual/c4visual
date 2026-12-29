# Proposals ([ADR-0023](../../../docs/adr/0023-change-proposal-workflow.md))

- **`ProposalService`** (`proposals/proposal-service.ts`, `app.proposals`) is the only writer of
  `proposal/*` branches and `refs/archive/proposal/<n>`. Every channel (routes, uploads, the
  editor, forms, MCP, git pushes, the interview) calls it with a `Principal` and the
  endpoint's `transport`, never a session. It reads and writes git through `GitWorkspace` and
  compiles and commits through `ModelService` (`compileOverlay`, `commitFiles`: trailers, the
  cached compile, the audit port). The writes of one proposal run one after another
  (`KeyedLock`, keyed by number; one process per install). Logs hold numbers and commit ids
  only.
- **Its parts** (all in `proposals/`; only the service calls them, and it keeps every public
  method): `recovery.ts` (`ProposalRecovery`: the write, close and push intents, what finishes a
  half-done write, merge or create, and the startup reconcile), `interview-submission.ts`
  (`InterviewSubmissions`: the create of an interview's proposal, its proof and its recovery) and
  `core.ts` (`ProposalCore`: the ports, the keys and the reads and records they share, e.g.
  `freeNumbers`, `storedScope`, `storeChangeSummary`). The parts import only types from
  `proposal-service.ts`, or the files would form a cycle (`scripts/architecture.test.mjs`).
- **`HeldProposal`** (`core.ts`) is the proof that nobody else changes the proposal meanwhile. A
  method that is only right under the proposal's key takes it first; three sources make one:
  `hold` (runs a task under the key), `heldByPush` (a push's `lockPush` holds the key across
  several calls) and `heldAtStartup` (the reconcile runs before the server listens, and takes no
  key). The key is not re-entrant: under it, never call what takes it itself (`finishMergeOnRead`,
  `finishMergesOnList`, `finishFailedRequest`), or the call waits for itself for ever. The type
  cannot catch that.
- **Tables** (`db/schema.ts`, migration `0004_proposals`): `proposals` (number from a
  by-default identity, taken with `nextval` before the insert; title, description, status,
  review state, target, ref, base and head commit, origin, `origin_ref`, department ids,
  `touches_catalog`, creator, timestamps, merge and close fields) and `proposal_events` (the
  timeline, `data` json per type, plus `close_intent`, which the API never shows). Department
  ids are stored, org keys go out. The stored scope is `proposalScope` (`proposals/paths.ts`): the departments of the changed `departments/<id>/` paths (`scopeOf`) plus, while a
  `catalog/` file changes, the departments the proposal's stored `setMaintainedBy` operations
  name (`proposal_operations`, ADR-0026), so a KeyUser's catalog-only `maintainedBy` proposal
  is listed under its department (the list's `department` filter, `arrayOverlaps`). Likewise the one
  department its stored key-user field operations count for (ADR-0041: the author's, or the one
  already listed; `fieldOperationLists` on the head's compile, `storedScope(row, paths, head)`).
  Migration `0005_proposal_comments`: `proposal_comments` (id from an identity, the API's
  `CommentId` is its decimal text; number, `element_key`, body, author, `requests_changes`,
  `created_at`, `edited_at`, `deleted_at`, `deleted_by`). Migration
  `0006_proposal_reads`: `proposal_reads` (read markers: number, `user_id`, `last_event_id`,
  `read_at`; primary key number + user, both cascade). Migration `0008_proposal_operations`:
  `proposal_operations` (ADR-0022 "Operation-sourced proposals": id from an identity, number
  (cascade), `commit` the proposal commit planned from them, `operations` and `summaries` as
  `json` (key order kept), `extra_paths` the `extraChanges` paths, `created_at`; one row per
  commit made from operations: the create, and `append` with `operations` from `commitEdits` on
  a proposal ref). `store.ts` `insertProposalOperations`, `loadProposalOperations` (oldest
  first). They explain a proposal; the branch stays the truth. Only the ADR-0026 replay re-plans
  them, and only their `setMaintainedBy` operations (the scope rule above). Migration
  `0009_proposal_redaction`: `proposals.redacted_fields` (`text[]`, default `{}`; the fields an
  admin redacted, `PROPOSAL_REDACTABLE_FIELDS` order) and `audit_events_type_check` widened by
  `proposal-redact`. Migration `0032_proposal_change_summaries`:
  `proposal_change_summaries` (number as primary key, cascade; `commit`, `summaries` json,
  `count`, `updated_at`), see the next item.
- **Change summary of files**: a proposal with a commit of files has no operations that
  say what it changes, so the service stores it: `storeChangeSummary(row)` computes the model
  diff from the row's base to its head (`diff`, both compiles from the cache by commit,
  `ModelService.compiledCommit`),
  turns it into lines (`summarizeDiff` of `@c4visual/model`: added, removed, changed elements,
  a changed process step by step; then the value scales that differ) and `storeProposalChangeSummary` upserts the first
  `PROPOSAL_LIST_SUMMARIES_MAX` lines and the count of all, only while `commit` is still the
  row's head. One row per proposal, of its whole change, replaced by the next write: two saves
  of one element are one line, and what a refresh brought in from the target is none (following the review, which shows base → head; not one summary per
  commit). Who calls it, right after the row holds the new head: `create` and `append` of a
  change set of files (upload, editor, process editor, review, MCP files; never the interview's
  or a form's operations), `recordPush` (register, commits, force push), `createFromScenario`
  and `followScenario`; and, once the proposal has a stored summary, an `append` of operations
  and a `refresh` (`hasProposalChangeSummary`), so the summary covers them. A proposal made of
  operations only never gets one and keeps reading `proposal_operations`. The gate of a create
  or append has compiled the head; a pushed head and a scenario's proposal are not gated, so
  their head is compiled here once (the review then reads it from the cache). A rename shows in
  a diff as a removal plus an addition: only then the proposal's renamed keys are read
  (`proposalRenamedKeys`, one `git log`, the review's rule) and the element becomes one changed
  line. A changed value scale (`ModelDiff.propertyScales`) is a line after the elements
  and counts (`{ change: scaleAdded | scaleRemoved | scaleChanged, property }`), so a
  proposal that changes only a scale has its line; a summary stored keeps what it
  says until the proposal's next write. A diff without lines (comments, a drawing's layout)
  stores count 0: the row has no line, and no operation summaries either. Derived data: a failure is logged (`proposal change
  summary not stored`, warn) and the write stands; a pushed head's compile runs in the compile
  pool inside `post-receive`, which refuses under load. The stored row is then of the previous
  head, so `loadListRowFacts` reads `commit` too and gives a summary only while it equals the
  row's `headCommit`: no line (and no operation summaries, the number stays in `fromFiles`)
  until a later write stores one, never the line of an older head. Proposals whose last commit
  of files is older than the migration have no row and no line until their next commit of
  files, push or scenario follow (a refresh or an append of operations stores none for them).
  `test/proposal-change-summary.test.ts` covers each path on real git, the stale row and the
  compile that fails on a push.
- **`create({ principal, transport, author, target, baseCommit, title, description?, origin,
  originRef?, changes, message?, renamedKeys?, staged?, operations?, maintainedBy? })`** →
  `ProposalSummary`. Checks in this order: title and description (`bad_request`),
  `checkFileChanges` with `C4V_UPLOAD_*` (`invalid_changes`, 413), `authorizeChange` `propose`
  onto the target on every named path, with `maintainedBy?` (ADR-0026, from
  `proposeOperations`' plan) (403 `forbidden`, `details.reason`), the target (`ref_not_found`), the base on the
  target's history (`invalid_changes` `base-not-on-target`), something changes (`no-changes`;
  upserts equal to the base are dropped), without `operations` the client's `renamedKeys`
  (`requireGenuineRenames`: `invalid_changes` `invalid-renamed-key`; a staged compile's
  base compile is read from the cache), the client's `movedPaths` (`compileOverlay`:
  `invalid-moved-path`) and the gate on the base (`compile_errors`, `introduced`).
  Write order: a number (skipped while its branch, its archive ref or a `C4visual-Proposal: <n>`
  trailer on a target's history exists, `GitWorkspace.findTrailer`), the row, the branch at the base
  with CAS (a conflict deletes the row and takes the next number), the commit (default message: the
  title), audited as **one** event `old: null` → the commit (the branch is new; `auditOld` of
  `commitFiles`); if git fails, the row is deleted and the branch removed, best effort
  (nothing is audited; a branch that stays is audited `old: null` → the base). Then the head and the
  `created` event. `staged?` (`StagedCompile`: the compile of exactly the change set that a caller
  already has, a staged upload's) is used instead of `compileOverlay` when its `baseCommit` is the
  base; every check still runs on it. `operations?` (`StoredOperations`: operations, summaries,
  `extraPaths`) is stored with the first commit, before the `created` event.
  **`targetHeadFor(target, base)`** reads only: the target's head, with `base` on its history
  (`ref_not_found`, `invalid_changes` `base-not-on-target`).
- **`append({ principal, transport, author, number, expectedHead, changes, origin, message?,
  renamedKeys?, staged?, operations?, maintainedBy? })`**: an open proposal (`proposal_not_found`, `proposal_not_open`), its creator
  or a reviewer (expert, admin; else `forbidden` `role`; an interview proposal: a reviewer only,
  `isAuthorOrReviewer`), the branch still at `expectedHead`
  (`proposal_changed`, also from the commit's CAS; 404 `proposal_head_missing` when the branch
  and the stored head commit are both gone, `branchHead`). The scope check is `authorizeChange`
  `propose` on `changedPaths(mergeBase(target, head), head)` plus the new change's paths: what a
  refresh brought in from the target never counts as the author's, an Expert's catalog change in
  a KeyUser's proposal does, and a creator whose role or departments ended is refused. The
  ADR-0026 exception: the proposal's own catalog change by the replay of its stored
  `setMaintainedBy` operations, the new change's by `maintainedBy?` (its plan; none for files),
  combined per path (the scope rule). Then the change set, the client's renamed keys and the gate
  on the head as on create;
  `operations?` are stored with the new commit; `departments` and `touchesCatalog` are
  recomputed from `changedPaths(mergeBase, newHead)` and the stored operations
  (`proposalScope`); the author's commit resets the review state. `staged?` as on create, used
  when its base is the head. The operations, the row and the `committed` event are one database
  transaction, after the commit, with its write intent recorded before (see "Write intents").
- **Write intents** (`proposal_write_intents`, migration `0040_proposal_write_intents`; ADR-0023
  update 2026-12-02): an append, a refresh and a follow record their intent before the branch
  moves, as a close records its `close_intent`: `recordWriteIntent` (kind, `parent` = the head it
  starts from, `commit` = the head it moves to, `actor`, and in `data` the origin, token id,
  transport, the review-state reset, an append's operations and `request` (what the caller asked for, stored in the
  `committed` event and left out of the API's timeline), a refresh's target head and
  `resolved`, a follow's base). An append and a refresh write it in `beforeRefUpdate` (the
  `GitWorkspace.commit`/`commitMerge` hook, passed through `ModelService.commitFiles` and
  `commitMerge`: the commit object exists, the branch has not moved, a throw leaves it), a follow
  before `fastForwardBranch`. After the ref moved, `storeWrite` stores the operations, the row
  (head, scope, the reset; a refresh's base, a follow's base and source head) and the event as
  the intent's actor, and deletes the intent, in one transaction. A lost compare-and-swap drops the
  intent. One left behind (that transaction failed, the process stopped) is finished from it by
  `finishWriteIntents` under the proposal's lock: every change of the proposal
  (`requireWritesFinished` in `requireOpen` and `requireCommenter`, so appends, refreshes,
  follows, closes, merges, texts, comments and Rückfragen, and `pushedStatus` for a push: while
  the repair fails the change is refused with its error and nothing of it is written, so no newer
  head or review state is ever recorded over a pending write), every read and listing that finds one (`finishMergeOnRead`, `finishMergesOnList`, one query
  each, and `finishMergeLocked`, which shares the listings' backoff), a push's `pre-receive`
  (`pushedStatus`) and the startup reconcile (before an open row's other cases). Its commit on
  the branch: the records exactly as the write would have stored them (actor, operations,
  review-state reset, the event at the intent's time), the ref update's audit as the actor's when
  `refUpdateRecorded` misses it, an append's or refresh's `app_commits` row in the same
  transaction (`commitFiles`/`commitMerge` write it after the ref moved, so a stop there left it
  out, and the review and the compare read renames only from app commits), the change summary
  as the write stores it. It never rewinds (rows an older version recorded): the head, scope and
  bases only while the branch is at the intent's commit and the row still names its parent or an
  older commit on its history (a push whose `recordPush` failed left the row behind; a newer
  head off the chain is never rewound), the
  review-state reset and `updatedAt` only while the row did not change after the intent (a later
  Rückfrage stays); else only the event, the operations and `app_commits`. Its commit not on the
  branch (never reached git): the intent is removed. The scope is computed again from the
  commits and the intent's operations. `test/proposal-recoverable-writes.test.ts`,
  `test/append-operations.test.ts` (a KeyUser's `setMaintainedBy` append finished by a read, and
  the replay lets the KeyUser go on), `test/scenario-proposal-follow.test.ts`.
- **`authorizeAppend({ principal, transport, number, paths })`** → `{ head, target }`: the rights
  checks of `append` alone (open, author or reviewer, the scope on what the proposal changes plus
  `paths`), for a channel that stages or plans a change before it appends it (uploads onto a
  proposal ref, with every token scope: the append checks the token; `appendOperations` before
  its plan). The head through `branchHead`, as
  `append` (`proposal_changed` without the branch, 404 `proposal_head_missing` without its head
  commit too). Writes nothing.
- **Git pushes** (git/push-policy.ts judges them): `pushedProposal(branch)` → the row of a
  branch, any status (`{ number, status, target, createdBy }`, `loadProposalByRef`), or `null`.
  **`lockPush(branches, newTarget?)`** → release (idempotent): per branch, sorted, the key
  `push:<branch>`, then the number's key when the branch has a row (`KeyedLock.acquire`, held
  across calls), so no close, commit or merge runs between a push's checks, git's ref update and
  its record (a close between its archive ref and its CAS delete would keep an archive ref with
  the old head). Last, when a branch has no row and `newTarget` (the `target=` push option) is a
  scenario, the key `target:<scenario>` (`holdTarget`), so the scenario is not archived
  until the push registered its proposals. **`recordPush({ principal, transport, plan })`** (`ProposalPushPlan`, under the
  lock, after git moved the branch): `create` takes a number as `create` does (skipping numbers
  git knows) and writes the row (origin `git`, the plan's target, base, title, description, the
  pusher as creator, scope of the plan's paths) and the `created` event in one transaction;
  `commit` updates head, base and scope (with the stored operations' departments) and writes
  `committed` (origin `git`; the creator's push resets a Rückfrage); `restart` (a force push) the
  same with `review_restarted` `{ from, to }` and the review state reset for everyone. The base
  becomes `mergeBase(target head, pushed head)`, so a head containing the target head is not
  stale. The push audits the ref update
  itself. After the row is written it stores the change summary (`storeChangeSummary`),
  which compiles the pushed head once; a failure is logged and the push stands recorded. Returns
  `{ number, target, kind }`.
- **Proposal detail summaries:** `detailWithEvents` projects stored batches oldest first as
  `operations: [{ commit, summaries, extraPaths }]`, omitted when none. It never returns raw
  operations/transcript text. Existing read authorization remains before that shared DTO builder;
  Git remains the architecture source of truth, the batches explain stored intent.
- **`get(number)`** → `ProposalDetail | null`; **`list(query: ProposalsQuery)`** →
  `ProposalsResponse` (newest number first, or `sort=updated` the latest `updated_at` first with
  ties newest number first; the filters of the contract, `orDepartment` widening `createdBy`;
  `nextCursor` = the last number, or for `updated` `<µs since the epoch>_<number>` of the last
  row, exact where a millisecond `Date` would skip rows of the same millisecond; `totals` per
  status of every filter but `status`, one `count(*) filter` query beside the page). The
  git head wins: an open proposal's branch (one `listBranches` per page), a closed one's archive
  ref (`get`) or the head stored at the close (`list`). `stale` = the target head
  is not the proposal's base: exact for every proposal the app writes (a refresh moves the base),
  no git call per row. `commentCount` (comments not deleted) is a correlated subquery of the
  record's select (`ProposalRecord.commentCount`), no query per row. A row's facts (`ProposalListItem`): `loadListRowFacts` reads, for the whole page in at most four queries,
  the `changeSummary` (of a proposal with a commit of files its stored diff lines, see "Change
  summary of files" below; else the first `PROPOSAL_LIST_SUMMARIES_MAX` = 2 stored operation
  summaries, oldest batch first, and their count), the `changesRequest` of each open row with
  `changes_requested` (the latest Rückfrage comment not deleted, `distinct on`) and the users in
  `closed_by` of declined and withdrawn rows (`closedBy`; `closeReason` is the row's, declined
  only). `conflict` (open rows with a target branch): `false` without git while not `stale`,
  else `ConflictCheck` (`proposals/conflict-check.ts`: `mergeOf`, the review's merge check,
  `.bpmn` whole; at most `CONFLICT_CHECKS_IN_FLIGHT` = 4 at once; outcomes cached in memory by
  both heads, `CONFLICT_CHECK_CACHE_MAX` = 1000, least recently used first out; a
  `WorkspaceError` leaves it out, and the next list tries again), so a polling list runs no git process for heads that
  did not move. A list waits `CONFLICT_CHECK_WAIT_MS` for them (#569): after a merge every open proposal has a new pair, so the
  rest runs on, those rows say `conflictPending` instead, and the web asks again until it is gone. A pair whose check failed
  `CONFLICT_CHECK_TRIES` = 3 times in a row is still tried by every list but no longer `pending`, or a client would ask for ever. The test servers wait for every check
  (`conflictWaitMs`, `test/helpers.ts`); the wait has its own tests (`conflict-check.test.ts`).
- **`withdraw`** (the creator, with a role and the `propose` scope; never an interview proposal,
  `forbidden` `role` for everyone) and **`decline`** (reason
  1-4000; the rights of a merge: `authorizeChange` `merge`, expert or admin, REST, `commit`
  scope) close a proposal: a `close_intent` event first (status, reason, the token id and
  transport for the audit of a reconcile that finishes it), then git (archive ref create-only and
  the branch deleted with CAS against the same head, in one `update-ref --stdin` transaction,
  `archiveBranch`: on failure the intent is removed, no archive ref stays and it stays open; an
  archive ref already at the head, left by a close of an older version that wrote the two refs
  one after the other, is kept and only the branch deleted), then status, close fields and the
  event in one transaction (a failure leaves the row open with its intent, for the reconcile's
  (b); a reason loses any U+0000), then the audit port (`origin: review`, `new: null`). An
  archive ref at another commit (such a leftover after the head moved) refuses the close
  before its intent (`requireArchiveFree`: 409 `conflict` with `ProposalArchiveConflictDetails`
  `{ reason: "archive-taken", ref, archived, head }`, the same in the log; both commits stay,
  for an admin to compare before removing anything). A close first finishes the proposal's
  write intents (`requireWritesFinished`, "Write intents") and is refused with the repair's
  error when that fails, so no proposal closes with a saved edit missing. A branch that is gone (a crash, before the startup reconcile) or moved meanwhile answers
  `proposal_changed`, which both routes declare; the proposal stays open. The head comes
  through `branchHead`: with the stored head commit gone too there is nothing to archive,
  and the answer is 404 `proposal_head_missing`, as for a merge, not a `proposal_changed`
  no reload repairs. That holds: a decline or withdraw never closes such a row without an
  archive ref (ADR-0023 "Closed proposals": a close keeps the head). The row stays open until the
  next startup's `reconcile()` declines it (unarchived, a `reconciled` event, one error logged);
  a restore always restarts the server, so only git changed outside the running app leaves it
  open. `proposal-head-missing.test.ts` pins both.
- **`merge({ principal, transport, author, number, expectedHead, expectedTargetHead, message? })`**
  → `{ proposal, commit }` (ADR-0023 "Merge"; no automatic retry). Checks, in order, under the
  proposal's lock: open (`proposal_not_found`, `proposal_not_open`), `authorizeChange` `merge`
  (as decline), the branch at `expectedHead` (`proposal_changed` `{ expected, actual }`; 404
  `proposal_head_missing` when the branch and the stored head commit are both gone, `branchHead`), the target (`ref_not_found`) at `expectedTargetHead` (`ref_changed` `{ expected, actual }`),
  `mergeTree(targetHead, head)` with `.bpmn` files whole (`merge_conflict` with
  `MergeConflictDetails { conflicts }`; unrelated histories: `conflicts: []`, `reason:
  "unrelated-histories"`), something to merge (the merge base is not the head, else
  `invalid_changes` `no-changes`), and the gate of `readCompiled(targetHead)` against
  `compileTree(merge)` (`compile_errors`): `changesBetween` of `proposals/review.ts` with the
  proposal's renamed keys of `mergeBase..head` (`proposalRenamedKeys`: the app's commits only,
  checked against both compiles), the review's own
  merge check, so `canMerge` and the merge decide alike, and the merge reuses the
  review's cached merge compile. Writes: a `close_intent` (`status: merged`, token id,
  transport), then `ModelService.commitMerge` onto the target (author the Expert, message
  default `<title>` + `Merges proposal #<n> (<ref>) into <target>.`, trailers `C4visual-Origin:
  merge` and `C4visual-Proposal: <n>`, CAS on both heads: a race is `ref_changed` or
  `proposal_changed`, the merged compile cached, the target's audit with `proposal: <n>`
  through `recordAuditSafely`); a refusal up to here removes the intent. Before the intent,
  `requireArchiveFree` refuses a proposal whose archive ref holds another commit (409 `conflict`
  as on a close), so the target
  never moves for a proposal whose close could not finish. Then the intent gains `commit` (the
  merge commit), the head is archived and the branch deleted with CAS in one ref transaction,
  the row merged (`mergedAt`, `mergedBy`, `mergeCommit`) with the `merged` event (`{ commit }`)
  in one transaction, and the branch deletion's audit (`origin: merge`). A failure
  after the target moved (archive ref, branch deletion, a database write) is logged at error and
  leaves the merged intent. The merge retries the close once (`retryMergedClose`: the row read
  again, `finishMergedClose`, which audits the branch deletion itself) and answers 200 merged when
  that finishes it; otherwise it answers its first error, logged at error, and the next read
  or write of the proposal finishes it, without a restart.
- **Finishing a half-done merge** (`requireOpen`, `requireCommenter`; under the proposal's lock
  only, since a merge in flight writes its intent before the target moves): when an open
  proposal's newest close intent is a merge's (`loadLatestCloseIntent`), `finishMergedClose` runs
  first. With the branch: the reconcile's `finishCrashedMerge` (the intent's `commit`, else the
  trailer, with the branch head as its second parent; an archive ref at the head is kept; an
  intent that never reached git is removed and the write goes on). Without the branch: the archive
  ref must be the merge commit's second parent, then the intent is applied. The write then sees
  a merged proposal: a decline, withdraw, second merge, append or comment answers 409
  `proposal_not_open` (`#<n> is merged`), never a close or `no-changes`. A merge on the target
  whose close cannot finish now (`finishCrashedMerge` answers `stuck`: archiving or deleting
  failed, or the branch moved; or the archive ref is not the merge's) refuses the write with
  `proposal_not_open` (`#<n> is merged; its close did not finish`), so it is never declined or
  withdrawn; the row stays open for a later write, the reconcile or an admin. A push does the
  same: `pushedProposal` (asked in `pre-receive`, which holds the proposal's key through
  `lockPush`, so it takes no lock) runs `closeMergedIntent` for an open row whose newest close
  intent is a merge's and reports the proposal `merged` when that finished it or the close cannot
  finish now (logged), so the push is refused (`proposal-closed`) and never moves a branch whose
  merge must still close. `authorizeAppend`
  runs outside the lock and finishes nothing (the append does). Reads finish it too:
  `read` (the detail route, MCP's proposal read) and `reviewHeads` (the review route) pass the
  readable record through `finishMergeOnRead`, which reads the newest close intent outside the lock
  (one query, only for an open proposal, so other reads never wait for a write) and only for a
  merged one takes the lock, reads the row again and runs `finishMergedClose`; a close that cannot
  finish now (`stuck`, a git or database error) is logged and the proposal read as stored, open
  (a run of failures logs a warn at its first and info after, until a try goes through).
  A read during a merge in flight waits for it and reads how it ended. `conflicts` and
  `previewRefresh` pass their record through `finishMergeOnRead` too, so a merged proposal
  answers 409 `proposal_not_open` there, never conflicts or a refresh plan. Listings finish them
  first: `list`, `activity` and `refLabels` (the refs route, and the proposal-ref
  checks of form edits and uploads, which then answer 404 `ref_not_found` as for any closed
  proposal; while the close cannot finish the branch keeps its label and a commit answers
  `proposal_not_open` from the append) call `finishMergesOnList`, one query
  (`openProposalsWithMergedIntent`: the open rows whose newest close intent is a merge's, a
  correlated subquery) and only for those rows the lock and `finishMergedClose`
  (`finishMergeLocked`, shared with `finishMergeOnRead`), so the list shows such a proposal
  merged, the activity never counts it as awaiting review and the ref switcher never labels its
  branch open; with none (the usual case) no lock and no git beyond the list's branch listing.
  Finished in the request, not in the background: the answer is the proposal as it ended (one
  whose close cannot finish stays listed open and its branch labelled, as `read` answers it),
  nothing runs on after the response, and a merge in flight is waited for. A close that stays
  stuck backs off on the listings: after `finishMergeLocked` fails for a proposal (from a
  listing or a read), `finishMergesOnList` skips it for `STUCK_CLOSE_LIST_BACKOFF_MS` (5 minutes,
  on the service's `now`) after that failure, so the polled listings (every client, every 60 s)
  do not take its lock, run git and log on each poll; it stays listed open meanwhile. A read or
  write of it, the startup reconcile and an admin's action still try at once. A failure is a
  thrown one or (the cheap safe default), a merged intent that stays
  without the branch and without the archive ref or the merge commit (`closeMergedIntent`
  answers `unfinished`, where `finishMergedClose` answers false): it backs off the same way and
  warns once (`… its branch is gone, and its archive ref or merge commit too; an admin must
  resolve it`), info after; the reconcile and the admin's paths are unchanged. The failures live
  in memory (`stuckCloses`: forgotten on success, or once the query no longer finds the proposal;
  a restart runs the reconcile anyway).
- **`refresh({ principal, transport, author, number, expectedHead, expectedTargetHead,
  resolutions? })`** → `{ proposal, commit }` (ADR-0023 "Refresh and scope"): the target
  head merged into the proposal branch, a merge commit with the parents [head, target head], no
  rebase. Checks, in order, under the proposal's lock: open; with resolutions the rights of a merge
  (`authorizeChange` `merge`: expert or admin, REST, `commit` scope; an author resolving is 403
  `role`); the creator or a reviewer (`forbidden` `role`); the branch at `expectedHead`
  (`proposal_changed`; 404 `proposal_head_missing` when the branch and the stored head commit are
  both gone, `branchHead`), the target (`ref_not_found`) at `expectedTargetHead` (`ref_changed`);
  `authorizeChange` `propose` on `changedPaths(mergeBase(target, head), head)` (as `append`, with
  the ADR-0026 replay: a creator whose scope ended cannot refresh); unrelated histories (`merge_conflict` `reason:
  "unrelated-histories"`); `invalid_changes` `up-to-date` when the merge base is the target head;
  `mergeTree(head, targetHead)` with `.bpmn` files whole (the proposal is `ours`): conflicts
  without resolutions are `merge_conflict` (`MergeConflictDetails`); resolutions go through
  `checkResolutions` before anything compiles (`invalid_resolution`: exactly the conflicts, no
  markers, no edited `.bpmn`, no lone surrogate in an edited text (`not-unicode`, as
  `checkFileChanges`); `payload_too_large` past `maxBytes` of edited text). An edited text
  of a path the merge does not conflict on is an edit of the merge result (ADR-0023
  update 2026-11-16): `checkResolutions` puts it in `edits` (a `take` there is `not-conflicted`,
  a path outside the workspace files `not-in-merge`), at most `maxFiles` of them; the core's
  `authorizeEdits` asks `authorizeChange` `merge` on their paths (a scenario: `commit`), and
  `checkEditedFiles` refuses one where the merged tree holds no text file (`not-in-merge`,
  `readTreeEntries` of the merged tree, its blobs in the same read). Then one
  `readBlobs` of the taken sides' stage blobs (`takenBlobs`) and both sides' of each edited path
  (`editedBlobs`), and `checkEditedSides` refuses an edited text where the proposal or the target
  has a binary file or a symlink (`invalid_resolution` `not-text`, the text would replace
  it); then the compile (`compileTree(merge)`, or `compileResolved` with `resolvedFiles`: edited
  texts, the edits and the taken sides' stage blobs, so a taken renamed path compiles with
  the text `commitMerge` writes) and `refreshGate`: an error blocks (`compile_errors`) only when it is
  introduced against the head **and** against the target head (the refresh brings the target's
  findings in; the target's compile is read only when the head's gate fails; the rule is
  [ADR-0021](../../../docs/adr/0021-one-write-path.md#the-no-new-errors-gate) "Proposal refresh"). The target side maps the proposal's renamed keys as the review and the merge do
  (`RefreshTarget`: `proposalRenamedKeys(workspace, { from: mergeBase, to: head }, target,
  result, appCommits)`, read with the target's compile; a client's trailer chain checked
  by `renamedKeysProblem` through `renamedKeysOf`, no check of its own), so an error main
  has on an element the proposal renames is main's. The head side maps none, because which
  commits on the target the app wrote was recorded only in the audit log (best effort, pruned)
  when this was decided, so their trailers could not be told from a push's (ADR-0021, ADR-0024;
  `app_commits` keeps them, older commits only while their audit event was kept). An
  error main has on an element main renamed is in the target's compile under its new key and
  never blocks; an error the head already carries (e.g. from a push, ADR-0021) on an element main
  renamed counts as new on both sides and blocks the refresh (the merge refuses it anyway), and the
  delta shows a finding on an element main renamed as resolved on the old key and introduced on the
  new one.
  This stays so by decision (option (c), the cheap safe default): no trusted record of the app's commits on the target (no commit table in
  PostgreSQL: app data about git history that a restore brings back only partly, invariant 1,
  ADR-0004); nothing unsafe lands, since the merge refuses the error. Writes:
  `commitMerge` onto `proposal/<n>` with `mergeParentRef` = the target and the `edits`
  (`GitWorkspace.commitMerge` writes them over the merged tree, the file's mode kept; CAS on both heads in one
  ref transaction: a race is `proposal_changed` or `ref_changed`), author the caller, message
  `Merge <target> into <ref>`, origin `merge`, no `C4visual-Proposal` trailer, the result's
  compile cached, the audit (`ref: proposal/<n>`, the paths the refresh changed on the branch);
  then the row (head, `base_commit` = the target head, `departments`/`touchesCatalog` from
  `changedPaths(targetHead, commit)` and the stored operations, the creator's refresh resets the
  review state) and the `refreshed` event (`{ commit, targetHead, resolved }`).
  The checks up to the gate live in `planRefresh`, shared with `previewRefresh`. From the merge
  base on (everything after the two heads' compare-and-swap) `planRefresh` calls the ref-level
  core `planRefreshMerge` of `refresh.ts`: two heads (`head` = `ours`,
  `targetHead` = `theirs`), the names its refusals use (`#<n>` and the target), the resolutions,
  an `AppCommits` provider (`appCommits(row)` here, read only for a gate the head alone fails) and
  `beforeMerge(mergeBase)`, the caller's check before the core refuses anything (here the scope's
  `authorizeChange` `propose`). It reads no proposal row, so a scenario's refresh from main
  reuses the conflict handling and the gate with its own heads, provider and rights;
  `refreshPreviewOf` and `refreshConflicts` are the same for the preview and the conflicts
  route (each answer without the proposal's `number`). `test/refresh-core.test.ts` drives the
  core on two scenario heads.
- **`previewRefresh({ principal, transport, number, expectedHead, expectedTargetHead,
  resolutions? })`** → `RefreshPreview`: the gate's verdict before the conflict dialog
  sends. The same checks in the same order as `refresh` (`planRefresh`) and its `refreshGate` on
  the same merge result, answered (`introducedErrors`, `canRefresh`, the delta against the head,
  `previewNames` of the findings, and `editableFiles`: the non-conflicted files the blocking
  errors point to with the result's and the target's text, from the compiles the gate read) instead of refused as `compile_errors`. The role rights are
  the refresh's (resolutions: Experts and admins); the token scope is not checked
  (`TOKEN_SCOPES`, as `previewEdits`: the route's scope is `read`). Writes nothing and takes no
  lock but for a half-done merge: the record goes through `finishMergeOnRead` first,
  so a merged proposal answers 409 `proposal_not_open`, as the refresh does, not a plan.
- **`conflictHeads(number, reader)`** → `ConflictHeads` (`number`, `head`, `targetHead`), then
  **`conflicts(heads)`** → `ProposalConflicts`, split as `reviewHeads` and `review` are.
  `conflictHeads`: `requireReadable`, a half-done merge
  finished (`finishMergeOnRead`), open (`proposal_not_open`, also for that merged one), the
  branch (`proposal_changed` when it is gone, 404 `proposal_head_missing` when the stored head
  commit is gone too: `branchAndTarget`), the target
  (`ref_not_found`): one `for-each-ref`. The route sets the ETag `conflictsEtag(heads)` =
  `"conflicts.v2.<head>.<targetHead>"` (`refresh.ts`; the answer is a pure function of both
  heads; raise `v1` when the same heads answer differently) with `Cache-Control: private,
  no-cache` and answers a matching `If-None-Match` with 304 (`notModified`) before anything
  merges or reads a file: a poll of an unchanged proposal costs that one `for-each-ref`. The
  scenario's conflicts route (`scenarioConflicts`) has no ETag.
  `conflicts(heads)`: `refreshConflicts(workspace, { head, targetHead })` of `refresh.ts`:
 `mergeOf(head, targetHead)` (the refresh's order, so markers show the
  proposal's side first); for a conflicted merge `conflictTexts` from the blobs by id:
  `readTreeEntries(merge.tree, markedPaths(merge))` for `marked` (`null` for a `.bpmn`), then one
  `blobSizes(conflictBlobs(merge, merged))` (`cat-file --batch-check`, no content) and one
  `readBlobs` of those at most `MAX_CONFLICT_TEXT_BYTES` (1 MiB per blob, `api-contract`,
  `largeBlobs`) for the stages and those, so a path outside the workspace layout (a
  README), a rename and a file/directory conflict have their texts too and the response stays
  bounded for a large file a push brought in (`null` only for a side without the file, a
  symlink, a binary file or a blob above the limit, whose `marked` is `null` too; a `marked`
  above the limit makes every text side `large` with a `null` text, so an edit never starts
  without markers (which would drop a side's change); `files` tells
  them apart, `fileType`: `none`, `text`, `binary`, `symlink`, `large`; taking a
  binary, symlink or large side writes its stage as it is, so the file is kept; the refresh
  itself reads the blobs it compiles or checks without that limit);
  `proposalOnly`, `bothChanged` and `targetOnly` (also for a clean merge) =
  `fileSides(changedPaths(mergeBase, head), changedPaths(mergeBase, targetHead), conflicted
  paths)` of `refresh.ts`: the workspace files (`isWorkspaceFile`) only the proposal, both sides
  (merged without a conflict) or only the target changed, a conflicted path in none; the target's
  side is empty when it brings nothing in (no second `changedPaths`), all three `[]` without a
  common history. Writes nothing but that half-done merge's close.
- **Routes** (`routes/proposals.ts`, contract `ROUTES`, transport `rest` from the descriptor):
  `listProposals`, `proposal`, `proposalComments`, `proposalReview`, `proposalActivity` (viewer,
  `read`, `grantAware`),
  `createProposal` (201) and `commitToProposal` (keyuser, `propose`, body limit twice the
  change-set limit plus 1 MiB, as uploads; `source: "operations"` goes to `appendOperations`),
  `withdrawProposal` and `editProposal` (keyuser, `propose`) and
  `declineProposal` and `mergeProposal` (keyuser, `commit`: an Expert `[read, propose]` token gets
  403 `details.scope`; the service asks more of a KeyUser, ADR-0051), `refreshProposal` (keyuser, `propose`, the body limit of append; with
  `resolutions` the handler calls `requireTokenScope(request, "commit")` first), `previewRefresh`
  (keyuser, `read`, the same body limit) and `proposalConflicts` (viewer, `read`, `grantAware`). Handlers only translate: the principal (`principalOf`), the route's
  transport (`transportOf`), the author `authorOf` the caller (also the merge's author), the
  body's origin (`ClientOrigin`: `CLIENT_ORIGINS` only; `mcp`, `git`, `merge`, `interview` are 400)
  and its `renamedKeys` (create and commit, for the gate and the trailers; genuine renames
  only). The service authorizes, gates and logs.
  `createComment` (201), `editComment` and `deleteComment` (204) are viewer, `propose`,
  `grantAware`: viewer tokens carry `read` only, so viewers comment through a session. No
  reopen.
- **Comments** (ADR-0023, one thread per proposal): `comments(number, reader)` (also closed
  ones; deleted comments in place with an empty body), `addComment`, `editComment` and
  `deleteComment` (`Acting` plus number, the API's comment id, body). Writes run under the
  proposal's lock and check, in order: `requireReadable` (404, 403; a token's scopes do not cap
  this read, `readingToWrite`, as the routes' scope is `propose` alone), open (`proposal_not_open`:
  a closed proposal is read-only, for admins too, except an admin's delete), the `propose` scope
  (`forbidden` `token-scope`), and for a grant-only principal a `propose` grant of the transport
  naming the proposal's `originRef` (`forbidden` `role`). Comments are app data, not workspace
  content, so beyond the read this is no `authorizeChange` question. Body: `CommentBody` (plain text
  1-4000, not only whitespace, kept as written; `bad_request`). `elementKey` must be an element the
  proposal changes: added, removed or changed in the semantic `diff` of the compiled merge base
  (target, head) and the head (cached compiles; `element_not_found`); a branch or compared commit
  that is gone (a crash, before the startup reconcile) answers `proposal_changed`, which the route
  declares, a gone branch whose stored head commit is gone too 404 `proposal_head_missing`;
 the column is generic.
  Edits: the comment's author only (an admin neither; `forbidden` `role`), sets `edited_at`.
  Deletes: the author or an admin; a soft delete that empties the text and sets `deleted_at` and
  `deleted_by`. Admins also delete any comment on a merged, declined or withdrawn proposal (a
  data-protection request; others: `proposal_not_open`); that changes neither the review state
  nor `updatedAt`, the log line adds the proposal's `status`, and one `comment-delete` audit event
  (proposal, comment id, status; never the text) is written in the delete's transaction: it
  commits only with the delete; a failed record is logged and the delete stands. A deleted or
  unknown comment is
  `comment_not_found`. Each new comment writes a `commented` event (`{ comment, requestsChanges }`)
  and `updatedAt` in one transaction; edits and deletes write no event. Logs hold numbers and
  comment ids, never text.
- **Redaction** (a data-protection request for a proposal's own texts; route
  `redactProposal`, `POST /api/v1/proposals/:number/redact`, admin, `tokenScope: none`):
  `redact({ principal, transport, number, fields })` → `ProposalSummary`, under the proposal's
  lock. `forbidden` `role` below admin, `proposal_not_found`, `proposal_open` for an open one.
  Each named field with text that is not redacted yet (`title` always; `description` when not
  `""`; `reason` when `close_reason` or an event's `data.reason` has text) becomes
  `PROPOSAL_REDACTED_TEXT` (`[redacted]`): `title`, `description`, `close_reason` and the
  `reason` of every stored event (`declined`, close intents), and joins `redacted_fields`, in one
  transaction. Then one `proposal-redact` audit event (`recordAuditSafely`) with the fields that
  changed, and the info line `proposal redacted` (number, fields, status). Nothing to change: no
  write, no event, the same summary. No timeline event and no `updatedAt` change. `summaryOf`
  adds `redacted` (left out while empty); the audit log joins a redacted title as `null`
  (`AuditProposal.title`). Git commit messages and a merge's subject are not rewritten.
- **Editing the texts** (route `editProposal`, `PATCH /api/v1/proposals/:number`,
  keyuser, `propose`): `editTexts({ principal, transport, number, title?, description? })` →
  `ProposalSummary`, under the proposal's lock. A title is `ProposalTitle`, a description
  `ProposalDescription` (`""` empties it), at least one (`bad_request`). `requireOpen`
  (`proposal_not_found`, `proposal_not_open`: a closed proposal keeps its texts, so a redacted
  text never changes), then the creator with a role or a reviewer (`isAuthorOrReviewer`: an
  interview proposal's texts a reviewer only; `forbidden` `role`), then `authorizeChange`
  `propose` onto the target with no paths, as a withdraw (the `propose` scope, the transport).
  The texts that differ are written with `updatedAt` in one transaction with one `proposal-edit`
  audit event (`recordAudit(event, tx)` through `recordAuditSafely`: the names of the texts,
  never a text, so a later redaction leaves nothing behind in the log), then the info line
  `proposal texts edited` (number, fields). Nothing differs: no write, no event, the same
  summary. No timeline event (so no unread marker) and no change of the review state; git stays
  as it is, the merge's default subject is the title at the merge. Pinned in
  `test/proposal-edit.test.ts`.
- **Rückfrage** (`requestsChanges`): Experts and admins, and a KeyUser who may merge the proposal (ADR-0051), never on their own
  proposal (`forbidden` `role`); it sets `review_state = changes_requested`. The creator's next comment
  or commit (`append`) resets it; a reviewer's comment or commit does not. Deleting a Rückfrage
  ends it unless another live one is newer than the creator's last `commented`, `committed`
  or `refreshed` event and than the last `review_restarted` event, whoever force-pushed
  (`reviewStateAfterDelete`). The creator's refresh resets it as `append` does (a reviewer's
  does not); a pushed commit (`recordPush` `commit`) resets it for the creator, a force push
  (`restart`) for everyone.
- **Review** (`proposals/review.ts`, ADR-0023 "Merge", contract `ProposalReview`):
  `reviewHeads(number, reader)` = `requireReadable`, then the head (branch while open, archive ref
  once closed, else the stored head) and the target head: refs only, so the route sets the ETag
  `reviewEtag(heads, engineVersion)` = `"review.v4.<status>.<targetHead|->.<head>[.<mergeCommit>].<engine
  version>"` and answers a matching `If-None-Match` with 304 (`notModified` of `routes/model.ts`)
  before anything merges or compiles. `review(heads)` → `reviewProposal`, kept by
  `ReviewCache` (`proposals/review-cache.ts`; 64 reviews, least recently used first,
  concurrent requests share one, a failed review is not kept) under `reviewCacheKey`: the number,
  the stored base, the `reviewEtag` and a digest of the app's commits (`appCommits`: two queries,
  and for a proposal from a scenario its `scenarioAppCommits`: the scenario's commits with
  trailers kept by base and source head, `app_commits` asked on every review). The app's commits
  are in the key because `append` moves the branch before it stores the `committed` event, and a
  scenario write moves its ref before it records the commit in `app_commits`: a review read in
  between must not stand for that head afterwards (`test/scenario-proposals.test.ts` holds the
  record back). So a
  review without a matching ETag (another reader, a cleared browser cache) of unchanged heads runs
  no git process but the heads' ref reads; `reviewCacheStats` counts hits and reviews:
  - open with a target: `mergeTree(targetHead, head, { wholeFile: isWholeFile })` (`.bpmn` files
    whole, ADR-0025: two edits of one `.bpmn` conflict even when git merges them). Clean → the
    target head (`readCompiled`) against the merge result (`compileTree`), `compared: merge`;
    conflicted → `conflicts`, the merge base against the head, `compared: head`. Unrelated
    histories (`unrelated-histories`) or no target: the merge base (else the stored base) against
    the head.
  - merged → the merge commit's first parent against the merge commit (`compared: merged`; without
    a stored merge commit the stored base against the head, since the merge base is then the head
    itself); declined, withdrawn → the merge base against the head.
  - `files` from the two `FileSet`s; `movedPathsOf` of that change; the proposal's renamed keys
    (`proposalRenamedKeys(workspace, { from, to }, fromSide, toSide, appCommits)`);
    `writeGate(from, to, { movedPaths, renamedKeys })` (`changesBetween(fromSide, toSide,
    renamedKeys)`) gives `diagnostics` (`introduced`, `resolved`) and the gate; `diff` of the
    models with the same renamed keys (a renamed element is one changed element with a `key`
    change); `previewNames` of the diff keys, the renamed keys' old keys and both finding
    lists. `stale` = open, a target, and
    the merge base is not the target head. `canMerge` = open, a clean merge and the gate passes.
  - `review-additions.ts` projects bounded `addedElements` snapshots from the same compared
    "to" model. It excludes header identity and provenance recursively, keeps authored property
    names safe with own-property checks, and omits oversized values whole with explicit flags.
    The contract owns carrier/field/count bounds; incremental JSON accounting caps serialized
    carrier size without repeatedly serializing the whole response. `addedElementReferences`
    takes the model's typed references (`elementReferences`, usage endpoints and formula operands
    included) of the fields the carrier kept, never authored prose or properties. `previewNames` accepts these optional explicit references; `stageUpload` builds
    the same carrier from the staged compile and its references. Existing read
    authorization still precedes review building. Versioned `review.v4` ETags invalidate the
    previous response shape, while compiler/cache keys stay intact.
  - Renamed keys (ADR-0021): the `C4visual-Renamed-Key` trailers of the comparison's commits
    (`GitWorkspace.trailersBetween`: `mergeBase..head` for `merge`, the first parent..the merge
    commit for `merged`, `from..head` for `head`), composed oldest first by `renamedKeysOf`
    (`write/trailers.ts`: `erp -> sap` then `sap -> s4` is `erp -> s4`; only keys of the `from`
    compile's model, a key renamed back left out, a malformed value skipped). The target's own
    commits are never in the range. So a rename, promoteLocal or mapLocal proposal shows the
    renamed element's inherited findings as unchanged, and an inherited error on it does not block
    `canMerge`. A trailer is no proof of a rename (a client names a save's `renamedKeys`), so
    three checks keep it from hiding a new error:
    - Only the app's commits count (`appCommitsOf` of the `created` and `committed` events,
      `loadCommitEvents`, and of the operation batches, `loadOperationCommits`): a proposal
      registered from a push (origin `git`), a push's `committed` tip and the scenario head a
      follow moved to (origin `scenario`, classified by `app_commits` only) are no app commits. A push carries no renamed keys (ADR-0021, ADR-0024),
      whatever its commit messages say; findings on an element renamed by a push count as
      introduced.
    - An app commit carries a client's `renamedKeys` only after `renamedKeysProblem` of
      `@c4visual/model` accepted them at the save (`requireGenuineRenames`), so its trailer
      names genuine renames from the start.
    - A composed `from -> to` maps only when the compared compiles agree, by the one rename rule
      of every save: `renamedKeysOf` runs `renamedKeysProblem(fromSide model, toSide model,
      pairs)` on the composed pairs of every chain with a client's commit (the old key gone, the
      new key new, one namespace and kind, injective, a part following its owner; the planned
      pairs are the owner context). A pair it refuses maps nothing, so the findings on it
      count as introduced; the other pairs still map (a `not-injective` refusal takes every pair
      onto that key). Each commit passed the checker at its save, but a chain composed over
      several commits can still change the kind or merge two keys into one. A chain of commits
      planned from operations only keeps its own exception, `from` gone and `to` declared after
      (the planner's keys: `mapLocal` maps onto an existing element, which rule 2 refuses; the
      operation batches name those commits). A forged trailer naming two elements that both
      stay declared (`data:old -> data:victim`: the proposal fixes MD-001 on `old` and
      introduces it on `victim`) maps nothing, so the victim's error is introduced; a swap maps
      nothing either.
    One `git log` and one events query per review. The ETag still holds: the commits are fixed by
    the heads, and an append records its event right after the branch moved (a review in between
    maps less, never more).
  - A `WorkspaceError` `not-found` while the head commit is not in the repository (branch or
    archive ref and the stored head gone: a partial restore) is 404 `proposal_head_missing`
    (`headMissing`, also for the conflicts, the refresh and an anchored comment, and for
    an append, a staged upload onto the proposal and a merge);
    `readCommit(head)` runs only on that failure. Any other missing object stays a 500. The
    detail, the list and MCP's `get_proposal` and `list_proposals` read no head commit (the
    stored head stands in; `get_proposal`'s names fall back to the default ref), so they answer
    as usual; `changedFiles` answers `proposal_head_missing`, which `get_proposal` lists as no
    files.
- **Reading** (ADR-0023 "Permissions"): `list(query, reader)`, `read(number, reader)` and
  `requireReadable(number, reader)` call `authorizeChange` `read` (onto the proposal's target)
  and then `readableOriginRefs(principal, transport)`: `null` (all) for a principal with a
  role; for a grant-only principal the `originRef`s its `read` grants of the request's transport
  name (`Grant.originRef`, the interview id; a grant without one, or bound to another
  transport, reveals no proposal). The list filters in SQL (`originRefs`);
  a detail or thread of another proposal is 403 `forbidden` (`reason: role`), a missing one 404
  first. The access hook admits grants of the route's transport only, so a grant reaches these
  REST routes only when it is bound to `rest`.
- **`changedFiles(number, reader)`** (MCP `get_proposal`): the files a proposal changes,
  for a reader as `read`: `changedPaths(mergeBase(target, head), head)` (`ChangedPath`, sorted,
  every file git lists), without a compile or the review's semantic diff; a merged proposal (its
  head an ancestor of the target) or one without a merge base compares from its stored
  `baseCommit`, as the review's head comparison does. Writes nothing and marks nothing read;
  `proposal_head_missing` when the head commit is gone (`readCommit(head)` only on a failure).
  Following the review's base rule (`review.ts`): the issue named only the
  open case.
- **Activity and unread markers** (ADR-0023 "notifications are in-app only"; clients poll, the
  server never connects out). A proposal is **unread** for a user while its timeline has an event
  (`proposal_events`, close intents excluded) by someone else, or by nobody (`reconciled`), with
  an id above the user's read marker (`proposal_reads.last_event_id`; none: 0). Event ids, not
  times: no clock between the server and the database. Only events count, so comment edits and
  deletes are no news; a never-opened proposal counts its `created` event, so a new proposal is
  news for everyone but its creator. `read(number, reader)` (the detail route) marks it read up
  to the newest event of its answer (`markProposalRead`: an upsert with `greatest`, so the marker
  only moves forward), for the reader's user whatever the channel (session or token). `list`
  gives each item `unread` (`ProposalListItem`; `unreadFor`, a correlated subquery like
  `commentCount`, no query per row; `false` without a reader). **`activity(reader)`**
  (`GET /api/v1/proposals/activity`) → `{ awaitingReview, mineWithNews }` in one query
  (`countActivity`), no git call once the half-done merges are finished (`finishMergesOnList`; usually none, one query): `awaitingReview` = open proposals without a review state
  (no open Rückfrage) that someone else created, for Experts and admins only (0 for everyone
  else); `mineWithNews` = the reader's own proposals, any status, that are unread for them. Both
  filtered by `readableOriginRefs` as the list is.
- **`reconcile()`** runs in `onReady` (a failure is logged, the server starts) for every open
  row, each on its own (`reconcileOpen`; a row whose repair throws is logged at error and left as
  it is, and the next row is still repaired; the closed rows of (g) likewise). Before the rows,
  every push intent (`proposal_push_intents`) whose branch is at the accepted commit is recorded,
  each on its own as well: one that throws is logged at error and kept (its push landed), see
  [mcp-and-git-http.md](mcp-and-git-http.md#git-pushes), "A pushed proposal's texts always fit the contract". One whose branch is
  at neither of its commits and whose pushed commit the repository lacks is removed (`recoverPush`,
  [mcp-and-git-http.md](mcp-and-git-http.md#git-pushes), "A push intent is kept until its push is settled"). Without a branch: no archive ref and no `created` event → the row is deleted; a close
  intent and the archive ref → the intent is applied (and the branch deletion audited once, as
  the intent's actor over its transport, else as the server, `actor: null`); otherwise
  merged if the target's history carries `C4visual-Proposal: <n>`, else declined, with a
  `reconciled` event by nobody (`timelineOf` adds the row's merge commit as `commit`), and without an archive ref the head is archived: after a
  partial restore (a dump newer than the bundle) the stored head may be
  missing, so it is the first the repository has of the merge's second parent, the stored head,
  and the timeline's commits (newest first), never the base (a commit of the target); with none
  the stored head stays, logged at error and unarchived (its review answers 404
  `proposal_head_missing`, as a merge, append, withdraw or decline of an open row without its
  branch and head commit does: `branchHead`). An applied intent's reason loses any U+0000
  (`finishClose`: an intent stored before the contract refused it stays finishable), and a merged
  intent is never applied without its merge commit (`applyCloseIntent` throws: an error for an
  admin). With a branch: the archive ref at the
  branch head and a `close_intent` (a close of an older version crashed between archive and
  delete; a close now writes both in one ref transaction) → a decline's or withdraw's branch is
  deleted with CAS and the intent applied, a merge's intent is finished as below (applied only
  when its merge commit is on the target, else removed); no archive ref and a `close_intent` (a close crashed
  before archiving) → a merge whose commit
  reached the target (the intent's `commit`, else the trailer) with the branch head as its second
  parent is finished (archive, CAS delete, intent applied), any other such intent is removed and
  the proposal stays open; no archive ref, no `created` event and the branch at the base (a
  create crashed before its first commit) → branch and row deleted, the deletion audited as the
  server's (`actor: null`, the row's origin, old head → none; none when the CAS
  conflicts); the same with the branch one commit ahead of the base (a create crashed after its
  first commit and before its database writes) → `finishCrashedCreate`: the row's head
  becomes the branch head and the timeline gets its `created` event (creator, commit, the row's
  creation time) in one transaction, the proposal stays open, and the commit's audit event is
  added as the server's (none → head, the changed paths) when the log misses it; stored
  operations, the change summary and an `app_commits` row are not restored (the review shows the
  files; the commit's rename trailers stay unread); any other head without a `created` event is
  an error for an admin, and an interview proposal is left to the submission recovery; an
  open row's write intents are finished before these cases ("Write intents"); an archive ref
  that matches
  neither is logged as an error and left for an admin. Every case takes the newest
  `close_intent`, as `loadLatestCloseIntent` does, also when later events follow it (a comment
  may follow a half-done close). That is enough: a merge that reached the target
  always holds the newest intent, because `merge` and `close` write theirs only under the lock and
  after `requireOpen` finished, refused or removed a merged one (a stale decline or withdraw whose
  removal failed is only followed by newer intents). A merged intent's `commit` beats the
  trailer lookup, so the `merged` event has its commit. Every applied merge intent
  (`applyCloseIntent`: the reconcile and the close finished on a read or write) also fills the
  audit gap of a crash right after the target moved: `ModelService.commitMerge` records
  the target's `ref-update` and the `app_commits` row after the ref transaction, so when the log
  has no `ref-update` of the target to the merge commit (`refUpdateRecorded`: `hasRefUpdate` on
  `audit_events` with the default audit port; "recorded" for a service or a test with a port of
  its own and no lookup), `ModelService.recordCrashedMerge` records both: `old` the merge's first
  parent, the paths `changedPaths(first parent, merge)`, the proposal's number, the intent's
  actor over its transport, else the server. The event's time is the repair's
  (`test/proposal-crash-gaps.test.ts`). Then every **closed** row without its
  archive ref (the reconcile's one `listRefs(["refs/heads/", "refs/archive/proposal/"])`
  finds them, no git call per row): a dump newer than the bundle closed it after the backup. Its archive ref is recreated from
  the commits the repository has, picked as above (`archiveSurvivingHead`: a merged row's stored
  merge commit's second parent first, never the base) with the head of the branch the bundle
  still had last; the row's `head_commit` becomes that commit (status, events and `updatedAt`
  stay: no report entry, a warning in the log), and that branch, when it is at the archived
  commit, is deleted with CAS as a close deletes it and audited as the server's (`actor: null`,
  origin `merge` for a merged row, else `review`, as a close audits; the archive ref unaudited; elsewhere: an error for an admin). With no
  commit of the proposal in the repository nothing changes; every startup logs one error for it
  (a test pins both), and its review answers 404 `proposal_head_missing` until a bundle with the
  commit is restored. ADR-0023's startup reconcile names this closed-row case and the
  open-row cases with a branch, lettered (a) to (g) as in `reconcile()`'s doc comment.

An operation proposal can reserve a request ID for its author before Git creates the proposal
branch. A matching retry returns its summary after the creation event is stored. A different
body returns a conflict. The reservation and body hash live on the proposal row. The
operations, head and creation event are stored in one transaction. Retries with the same author
and ID share one lock (`withProposalRequest`), so a reserved row without its `created` event is
a create that failed, never one in progress: the retry repairs it under the proposal's lock
(`finishFailedRequest`) with the startup reconcile's cases for such a row (`reconcileOpen` on the
row's branch, target and archive ref): one commit on the base finishes the create
(`finishCrashedCreate`, the stored operations and change summary not restored) and the retry
returns that proposal; a branch at the base or none removes the row (and the branch, audited as
the server's), and the retry creates the proposal anew. Any other state stays for an admin and
answers 409 `conflict` `proposal_request_pending`. `findProposalRequest` qualifies its
correlated `created` subquery by hand (Drizzle writes a bare `number` in a one-table select
list). `test/propose-operations.test.ts`.

**Several proposals of a Word import at once** (ADR-0023 update 2026-12-27, #564). `wordImportOf(row)` is the import's id
(`origin` `import` with an `originRef`; a spreadsheet's has none); summaries answer it as `import`, and `ProposalsQuery.import`
filters by it, beside the grant's `originRefs`, never in its place. `merge-import.ts` calls `ProposalService.merge` once per
proposal with `wordImport` set, reads the target's head anew each time, and answers a proposal that was merged although
the call failed as merged. With `wordImport` the merge takes only a proposal that holds nothing but documents:
`documentsOnlyAmong` (`store.ts`) needs a record for every commit, planned from document operations, with no extra file but
texts, and `onlyDocuments` (`review.ts`) looks at the change itself. What nothing is recorded about is refused: nobody
opened that proposal's review. A new kind of timeline event that changes the branch is refused until it is added there.

## A department approves its own documents

[ADR-0051](../../../docs/adr/0051-departments-approve-their-own-documents.md), #569.

- **The decision** (`document-approval.ts`): `documentApprovalOf` compares the target's head with the merge result and answers the one department
  whose documents, and nothing else, change, or an `ExpertsOnlyReason`. First the files (`changedTreeEntries`: every file git lists,
  with modes), which settles most proposals without a compile; then the model `diff`, the `.c4v` texts without the department's own
  `document` blocks (`withoutBlocks`, by `provenance.range`; a syntax error leaves them unknown), and who names each `.md`. Whatever it
  does not recognise needs an Expert: a new kind of file or model difference is refused until it is added here.
- **Writes decide anew.** `merge` asks it about the very merge it commits; `decline` and a Rückfrage (`requireApprover`) about the heads as they are,
  under the proposal's key. `mergesByRole` lets an Expert past without it, so nothing changes for them. `authorizeApproval` then asks
  `authorizeChange` with `documentsOf` and the changed paths.
- **Clients read the kept answer** (`approval-answers.ts`, table `proposal_document_checks`, one row per proposal for its pair of heads, the
  rule's and the compiler's version). `kept` is one query and never waits; a missing pair is worked out one at a time in the background, outside
  the request (`AsyncLocalStorage.snapshot`, or its compiles would count for the reader who asked). A failed one rests
  `FAILED_CHECK_RETRY_MS`. Raise `RULE_VERSION` when the rule changes. Tests wait with `approvalsSettled()`.
- **Save and approve** (#570, `create-and-merge.ts`, route `createAndMergeProposal`): the create of `createProposal`, then `ProposalService.merge`
  at the commit this request made and onto the version the person saw (`baseCommit`, `base`). After the create nothing is thrown: a
  client that saw an error would send the text again. An error that is no refusal answers `internal_error`, since the target may have moved; `mergedAlready`
  (`merge-import.ts`) asks the proposal first. A repeated request (`requestId`, of operations or of a
  change set) finds its proposal and never merges a commit somebody added since.
- **Which documents open proposals change** (`proposed-documents.ts`): `proposedDocuments` tells people, from the stored operations and, for a commit of files, from the
  stored change summary; `openDocuments` knows the operations only, and the Word import chooses its ids and file names by that one (ADR-0023, update 2026-12-27).
- **`contents: "documents"`** of a list entry, and its filter (`aboutDocumentsOnly` in `store.ts`): one SQL expression over the kept answer, the stored
  change summary (up to 50 lines when all are documents) and the stored operations. For showing only. It is made of scalar
  subqueries on purpose: as `exists`, PostgreSQL read every stored summary for each list.
- **`auth/department-keyusers.ts`** says whether a department has a KeyUser who is still here (ADR-0051 §4): use it wherever Experts step in.
- **`latest`** (#573) is what lists and numbers show: the last answer also for older heads, so nothing flickers after a merge; one that
  cannot be worked out keeps its older answer, else stands for the Experts (`failed`). `decided` gives the mails the same for the present heads. Only `kept`
  reaches clients. `refsMoved`, called through the audit port, asks for all open proposals two seconds after a branch moved; those without any answer go first.
- **`asksExperts`** in the approval clients are told: the author is the department's only KeyUser (`hasOtherKeyUser`), so nothing says that it waits for the department.
  The right (`allowed`) is another matter.
- **`conflict_department`**: with a conflict, the department that could approve otherwise. For the list, the numbers and the mails, never a right.
- `awaitingReview` leaves out what a KeyUser of the department other than the author approves, by the stored answer: no git call.
- Tests: `approval-answers.test.ts` (when a pair is worked out again and when not), `document-approval.test.ts` (what counts), `document-approval-routes.test.ts` (who may, what clients are told, 50 proposals).
