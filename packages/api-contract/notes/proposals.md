# Proposals (`src/proposals.ts`, ADR-0023)

A proposal is a numbered `proposal/*` branch against `main` or `scenario/*`; the server's
`ProposalService` is its only writer. Metadata, events and comments are app data in PostgreSQL;
git holds the content and the heads.

- **Numbers:** `ProposalNumber` (positive integer, at most 15 digits). The `:number` path param
  (`ProposalParams`, `CommentParams`) takes the decimal text (no sign, no leading zero) or a
  number and parses to a number; `routeUrl` writes integer params as decimal text. `ProposalRef`:
  `proposal/<n>` or a git-pushed `proposal/<slug>`.
- **`ProposalSummary`** `{ number, ref, title, status, origin, target, departments,
  touchesCatalog, createdBy, createdAt, updatedAt, head, base, stale, commentCount, reviewState?,
  redacted? }`, the answer of every write route. `status` in `PROPOSAL_STATUSES` (`open` → `merged` |
  `declined` | `withdrawn`, final); `origin` in `PROPOSAL_ORIGINS`; `target` a `WritableRef`;
  `departments` org keys, sorted; `createdBy` a `SessionUser`; `head` the branch head (closed:
  the archived head); `base` the target head of the create or the last refresh; `stale` when the
  target head is not an ancestor of `head`; `reviewState` (`PROPOSAL_REVIEW_STATES`) is
  `changes_requested` while an Expert's 'Rückfrage' is open, else left out; `redacted` lists the
  texts an admin redacted (`PROPOSAL_REDACTABLE_FIELDS` order), left out while none is; `source`
  (`ProposalSource { ref, head }`: the `scenario/<slug>` it was made from and that scenario's
  head then, where the branch started, or the head "Vorschlag nachziehen" last moved it to) only on a proposal of origin `scenario`; `counters` (a `ProposalNumber`) only on a
  counter-change, the merged proposal it takes back (origin `review`), and
  `ProposalDetail.counterChanges` (at least one number, oldest first) only on a merged proposal
  that has counter-changes.
- **A counter-change** (ADR-0023 update 2026-11-15, `counter-change.ts`):
  `CounterChangePreview` (strict) `{ number, target, targetHead, mergeCommit, files, conflicts,
  open }`, the answer of `previewCounterChange`: the revert of the merge commit's first-parent
  diff on the target's current head as `ReviewFile`s, or the `ReviewConflict`s that block it, and
  an open counter-change (`null` without). `CreateCounterChangeRequest` (strict) `{ title,
  description?, expectedTargetHead }` with the proposal's title and description rules, the body
  of `createCounterChange`; `expectedTargetHead` is the preview's `targetHead` (`ref_changed`
  when it moved). `CounterChangeOpenDetails` (strict) `{ proposal }`: the 409 `proposal_open`.
- **A scenario as a proposal** (ADR-0023 update 2026-11-12):
  `ProposeScenarioRequest` (strict) `{ title, description?, expectedHead }` with the proposal's
  title and description rules, the body of `proposeScenario`; `expectedHead` is the scenario head
  the dialog showed (ADR-0021 "commit what you saw": `ref_changed` when it moved); no
  change set, base or origin (the server sets `scenario`). `ScenarioProposalResponse` (strict)
  `{ name, proposal: ScenarioProposal | null }`, `ScenarioProposal` `{ number, status, follow? }`:
  the answer of `scenarioProposal`, the newest proposal made from the current scenario (created
  after the newest creation of its branch), for the scenario note. `ScenarioProposalOpenDetails` (strict) `{ source, proposal }`: the 409
  `proposal_open` while a proposal made from the current scenario is open.
- **"Vorschlag nachziehen"**: `ScenarioProposal.follow` (`ScenarioProposalFollow`,
  strict, only while the proposal is open) `{ head, scenarioHead, state }`, `state` from
  `SCENARIO_FOLLOW_STATES` (`ScenarioFollowState`): `current` (the proposal contains the scenario
  head), `behind` (the proposal head is an ancestor of the scenario head: it fast-forwards),
  `diverged` (both moved). `FollowScenarioProposalRequest` (strict) `{ expectedHead,
  expectedProposalHead }`, the body of `followScenarioProposal`: both heads the note judged,
  compare-and-swap on each. `ProposalDivergedDetails` (strict) `{ proposal, head, scenarioHead }`:
  the 409 `proposal_diverged`.
- **`ProposalDetail`** adds `description` (`""` when none), `events` and optional `operations`,
 oldest batch first. `ProposalOperationBatch` contains only `commit`, translated-later
  `summaries` (the shared `OperationSummarySchema`) and `extraPaths`; raw operations and
  interview text are not returned. No stored batches means the field is omitted. Shared edit
  parameter/summary schemas live in the leaf `edit-summaries.ts` to avoid a cycle between
  `edits.ts` and `proposals.ts`; the existing public `OperationSummarySchema` export is preserved.
  `ProposalEvent` is discriminated by `type` (`PROPOSAL_EVENT_TYPES`): `created` (commit),
  `committed` (commit, origin), `refreshed` (commit, targetHead, resolved), `review_restarted`
  (from, to: a force push), `commented` (comment, requestsChanges), `merged` (commit),
  `declined` (reason), `withdrawn`, `reconciled` (status merged | declined; merged with the `commit` found on the target, optional). Each has `at` and
  `by` (`SessionUser`; `null` for the startup reconcile). The close intent the server records
  before a close stays internal.
- **List:** `ProposalsQuery` filters `status`, `target`, `department`, `origin` and
  `reviewState` (each repeatable), `createdBy` (a user id, for "Meine Vorschläge") and
  `orDepartment` (repeatable org keys that widen `createdBy`, which it needs: created by that user
  or changing one of them, the Key-User list's "Meine und <Abteilungen>"), orders by `sort`
  (`PROPOSAL_SORTS`: `number`, the default, newest number first; `updated`, the latest
  `updatedAt` first, ties newest number first), and pages with `cursor` (the same `sort`) and
  `limit` (1 to `PROPOSALS_PAGE_MAX` = 100, also the default).
  `ProposalsResponse { proposals, nextCursor, totals }`: `nextCursor` is opaque, or `null` on the
  last page; `totals` (`ProposalTotals`, one count per `PROPOSAL_STATUSES` entry) counts every
  filter but `status`, the same on every page. Its items are `ProposalListItem` =
  `ProposalSummary` + `unread` (the caller's marker: an event by someone else since they last
  opened the detail; ADR-0023's in-app notifications) and what a row shows (each optional):
  `changeSummary` (`ProposalChangeSummary`: 1 to `PROPOSAL_LIST_SUMMARIES_MAX` = 2 summaries and
  the `count` of all; each a `ProposalChangeLine`: an `OperationSummarySchema` `{ op, params }`
  for a proposal made of operations only, or a `DiffSummarySchema`, a line of the model diff,
  for a proposal with a commit of files, `{ change, key, kind, name, step?, from? }` of
  an element or `{ change, property }` of a value scale that differs (`scaleAdded`,
  `scaleRemoved`, `scaleChanged`; a union of two strict objects, so a line is one or the
  other); one sort per summary; left out when the files change no element and no value scale),
  `conflict` (open only: the
  merge would conflict), `changesRequest` (`ProposalChangesRequest { by, at }`, the open
  Rückfrage), `closedBy` (declined or withdrawn) and `closeReason` (declined). They live on the
  list item, not on `ProposalSummary`, which every write route answers too: only the list draws
  rows, and a per-row detail read is no option (it marks the proposal read). Client fixtures that
  build a summary add `unread` for a list page.
- **Activity:** `ProposalActivity { awaitingReview, mineWithNews }` (non-negative integers), the
  answer of `proposalActivity`: the open proposals without an open Rückfrage that others created
  (0 below `expert`), and the caller's own proposals, any status, that are `unread`.
- **Writes:** `CreateProposalRequest { source?: "changes", title, description?, target,
  baseCommit, changes, origin, message?, renamedKeys?, movedPaths? }` and
  `CommitToProposalRequest { expectedHead, changes, origin, message?, renamedKeys?, movedPaths?
  }`. `changes` is `FileChangesShape` (the
  handler runs `checkFileChanges`); `origin` is a `ClientOrigin`: the server sets `mcp`, `git`,
  `merge` and `interview`, and no client sends a transport. `renamedKeys` (`RenamedKeysSchema`)
  as on `CommitChangesRequest`: the editor's F2 rename, for the write gate and the
  `C4visual-Renamed-Key` trailers; genuine renames only (`invalid-renamed-key`).
  `movedPaths` (`MovedPathsSchema`) as on `CommitChangesRequest`. `ProposalTitle` is
  trimmed, one line, 1-120 characters; `ProposalDescription` at most 4000; `message` trimmed,
  1-4000 (`CommitMessage`: the one limit of every write that commits, also `commitUpload` and
  `commitEdits`). None of these texts, the decline reason and `CommentBody` holds a NUL
  character (PostgreSQL text and git messages hold none; refused as `bad_request` before a
  write, so a decline never archives the branch and then fails on `close_reason`). `expectedHead` is the CAS on the proposal head
  (`proposal_changed`). `createProposal`'s body is `CreateProposalBody`, a discriminated union
  on `source`: a change set (`source` left out or `"changes"`) or
  `CreateOperationsProposalRequest { source: "operations", title, target, base, operations,
  extraChanges?, note? }` (in `edits.ts`; ADR-0022): `base` the preview's `baseCommit`, 1-50
  `EditOperationSchema` operations, `extraChanges` a `FileChangesShape` of generated files (the
  interview's BPMN draft), `note` the "Nachricht an die IT" (a `ProposalDescription`). No `origin`
  and no `planHash`: the server sets the origin and re-plans on the target's head.
  `commitToProposal`'s body is `CommitToProposalBody`, the same union: `CommitToProposalRequest`
  (`source` left out or `"changes"`) or `CommitOperationsToProposalRequest { source:
  "operations", expectedHead, operations, extraChanges?, message? }` (in `edits.ts`, a
  form's "Zum Vorschlag hinzufügen"): `expectedHead` the preview's `baseCommit`, the proposal head
  the operations were planned on, where the server plans them again (no `planHash`: the same head
  gives the same plan); `extraChanges` the generated files that come with them (the template of
  "Neuer Prozess"), authorized and stored as `extraPaths` (ADR-0022); its errors add
  `invalid_edit`.
  Withdraw takes no body; `DeclineProposalRequest { reason }` (trimmed, 1-4000, no NUL).
- **Comments:** one thread per proposal. `CreateCommentRequest { body, elementKey?,
  requestsChanges? }` and `EditCommentRequest { body }` (text only). `CommentBody` is plain text,
  1-4000 characters and not only whitespace, kept as written and never rendered as HTML.
  `elementKey` anchors the comment to an element the proposal changes (else
  `element_not_found`; `proposal_changed` when its branch or a compared commit is gone, after a
  crash until the startup reconcile); `requestsChanges` marks an Expert's or admin's
  'Rückfrage' (others: `forbidden`). `ProposalComment { id, proposal, author, body, elementKey?,
  requestsChanges, createdAt, editedAt, deletedAt }`; a soft-deleted comment keeps its place with
  `deletedAt` and an empty body. `CommentId` is opaque (`[A-Za-z0-9_-]{1,64}`).
- **`RefInfo.proposal`** `{ number, title }`: on a proposal ref the server has registered, for
  the ref switcher (`#<n> · <title>`); never on other kinds.
- **`RefInfo.author`**: the head commit's author name on every ref (beside `committedAt`, the
  committer date), for "Stand geändert" ("Sabine Krüger hat main um 10:42 auf … gesetzt"):
  the signed-in user's `displayName` for a commit the app wrote, the client's name for a pushed
  one (ADR-0024).
- Closed proposals are read-only: commits, withdraw, decline, merge and comment writes answer
  `proposal_not_open`, and so do refreshes and the conflicts route. Two exceptions, both admin
  data-protection actions on a merged, declined or withdrawn proposal: `deleteComment` and
  `redactProposal`.
- **Editing the texts** (`editProposal`): `PROPOSAL_EDITABLE_FIELDS` = `title`,
  `description`, in this order everywhere (`ProposalEditableField`). `EditProposalRequest
  { title?, description? }` (strict) carries a `ProposalTitle`, a `ProposalDescription` (`""`
  empties it) or both, at least one; a text left out stays. Only an open proposal's texts change
  (`proposal_not_open` otherwise), so a redacted text never does. The answer is the
  `ProposalSummary`; `updatedAt` moves, the timeline gains no event. One `proposal-edit` audit
  event names the texts that changed, never a text.
- **Redaction**: `PROPOSAL_REDACTABLE_FIELDS` = `title`, `description`, `reason` (the
  decline reason), in this order everywhere (`ProposalRedactableField`). `RedactProposalRequest
  { fields }` names 1-3 of them, each once (strict). A named text becomes
  `PROPOSAL_REDACTED_TEXT` (`"[redacted]"`) in the database and in every answer, the timeline's
  `declined` event included, and is listed in `ProposalSummary.redacted`; an empty or already
  redacted text stays as it is. An open proposal answers `proposal_open`. Git commit messages
  are not rewritten.
- **Refresh** (`src/proposal-refresh.ts`, ADR-0023 "Refresh and scope"): `RefreshProposalRequest
  { expectedHead, expectedTargetHead, resolutions? }` merges the target head into the proposal
  (CAS on both heads; no message, no rebase). `resolutions` (at least one when sent; Experts and
  admins with the `commit` scope) are `ConflictResolution`s, one per conflicted path: `{ path,
  take }` with `take` in `RESOLUTION_SIDES` (`proposal`, `target`; a side without the file
  deletes it, a binary file or a symlink is kept as git holds it) or `{ path, content }`
  (the edited text, stored with LF). A `{ path, content }` may also name a path the merge does
  not conflict on (ADR-0023 update 2026-11-16): an edit of the merge result's text file
  there, a workspace file other than a `.bpmn`. Refusals: `merge_conflict` without resolutions on
  conflicts, `invalid_resolution` with `InvalidResolutionDetails { reason, path }`
  (`INVALID_RESOLUTION_REASONS`: `not-conflicted`, a side taken of a path that does not
  conflict, also for a clean merge; `unresolved`;
  `duplicate-path`; `whole-file`, an edited `.bpmn`, ADR-0025; `conflict-markers`, a line
  starting with `<<<<<<<`, `>>>>>>>` or `|||||||` and a space or the line end, the one rule
  `hasConflictMarkers` that the server and the web's refresh dialog share; `not-unicode`,
  an edited text with a lone surrogate; `not-text`, an edited text for a path where the
  proposal or the target has a binary file or a symlink; `not-in-merge`, an edited text
  for a non-conflicted path where the merge result has no workspace text file),
  `invalid_changes` `up-to-date`
  when the target brings nothing in. `RefreshProposalResponse { proposal, commit }`: the summary
  (its `base` is the target head) and the merge commit, the proposal's new head.
  `ProposalConflicts { number, head, targetHead, mergeBase, conflicts, proposalOnly, bothChanged,
  targetOnly }` (the conflicts route) lists `ProposalConflict { path, kind, wholeFile, base,
  proposal, target, files, marked }` sorted by path: the merge base's, the proposal's and the
  target's text (any file; `null`
  where a side has none or no text), what each side has there (`files: ConflictFiles { base,
  proposal, target }` of `ConflictFileType` = `CONFLICT_FILE_TYPES`: `none`, `text`, `binary`
  (not UTF-8, also a submodule), `symlink`, `large` (a regular file above
  `MAX_CONFLICT_TEXT_BYTES`, 1 MiB per blob, whose text the server does not read),
  so a `null` text that is kept is no deletion; `binary` and `symlink` come only from history
  written outside the app's channels, as ADR-0024 refuses both on every push) and git's merge
  with markers, the proposal's side first (`null` for a `.bpmn`, which only takes a side, and
  above that limit); `[]` when the refresh merges cleanly,
  brings nothing in, or the two share no history (`mergeBase` `null`). The other
  workspace files either side changed since the merge base, each list sorted by path and a path
  in at most one list: `proposalOnly` only the proposal changed (the dialog's "nur
  im Vorschlag geändert · bleibt"), `bothChanged` both changed and git merges ("auf beiden Seiten
  geändert · wird zusammengeführt"; a conflict is never in it), `targetOnly` only the target
  changed ("nur in main geändert · wird übernommen"); all `[]` without a common history, the
  last two also without anything to bring in.
  `RefreshPreview { number, head, targetHead, introduced, resolved, introducedErrors, names,
  parents, steps, canRefresh, editable? }` (the preview route, body `PreviewRefreshRequest`, the
  refresh's body): the gate's verdict before sending. Both are the subject-free
  `RefreshConflicts` and `RefreshVerdict` with the proposal's `number`; a scenario's
  refresh adds its `name` instead (`ScenarioConflicts`, `ScenarioRefreshPreview`). `introduced` and `resolved` are the delta
  against the proposal head, `introducedErrors` the errors new against both heads (what
  `compile_errors` would name; `canRefresh` when empty), the names those of the findings.
  `editable` (optional, so an older answer decodes) lists `RefreshEditableFile { path,
  merged, target }`: the non-conflicted workspace text files (no `.bpmn`, each up to
  `MAX_CONFLICT_TEXT_BYTES`) that `introducedErrors` point to, sorted by path, at most
  `MAX_EDITABLE_FILES` (20), with the merge result's and the target's text (`null` without the
  file there); `[]` when the refresh passes.
- **Merge** (ADR-0023 "Merge"): `MergeProposalRequest { expectedHead, expectedTargetHead,
  message? }` names the heads the Expert reviewed (CAS on both: `proposal_changed`, `ref_changed`,
  each with `{ expected, actual }`; nothing retries); `message` as for commits (the server's
  default is the title). `MergeProposalResponse { proposal, commit }`: the merged summary and the
  merge commit, the target's new head. `merge_conflict` carries `MergeConflictDetails { conflicts,
  reason? }` (`src/proposal-review.ts`: `ReviewConflict`s sorted by path; `reason:
  "unrelated-histories"` with no conflicts for a branch without common history).
- **Review** (`src/proposal-review.ts`, ADR-0023 "Merge"): `ProposalReview { number, status,
  head, targetHead, mergeBase, stale, mergeable, conflicts, compared, from, files, diff,
  diagnostics, names, parents, steps, canMerge }`. `compared` (`REVIEW_COMPARISONS`) says what
  `files`, `diff` and `diagnostics` compare, from `from` (`null`: the empty tree): `merge` = the
  target head → the merge result (open, clean), `head` = the merge base → the head (open with
  conflicts, no target or no common history; declined, withdrawn), `merged` = the merge commit's
  first parent → the merge commit. `targetHead` and `mergeBase` are nullable (target gone,
  unrelated histories). `stale` and `mergeable` only ever hold for open proposals; `conflicts`
  (`ReviewConflict { path, kind }`, `MERGE_CONFLICT_KINDS` = the workspace's `MergeConflictKind`)
  lists merge-tree's conflicts, a `.bpmn` changed on both sides included (ADR-0025). `files`
  (`ReviewFile`, `EditFileChange`) are workspace files, sorted by path; `diff` a `ModelDiff`;
  `diagnostics` (`ReviewDiagnostics { introduced, resolved }`) the `diagnosticsDelta`;
  `names`/`parents`/`steps` as in `UploadPreview`. `canMerge`: open, mergeable and the merge
  result introduces no error against the target head; it says nothing about the reader's rights.
  Optional `addedElements` (`src/review-additions.ts`) appends a review-only bounded carrier:
  `ReviewAddedElements { items: ReviewAddedElement[], truncated }`, each item
  `{ key, fields: ReviewAddedField[], truncated }`, each field `{ path, value: DiffValue }`.
  Values remain model-owned, checked as bounded JSON rather than a second element schema.
  Snapshots come from the compared "to" model and contain present fields except empty collections; header
  identity and all source provenance are omitted. Properties use a keyed path; process steps and
  lanes use the diff's ID paths. An authored property named `provenance` remains ordinary data.
  The optional carrier preserves older responses; `UploadPreview.addedElements` carries the same
  shape for a staged upload.
  Exported bounds: `MAX_REVIEW_ADDED_ELEMENTS` = 100, `MAX_REVIEW_ADDED_FIELDS` = 64 per item,
  `MAX_REVIEW_ADDED_FIELD_JSON` = 8192 and `MAX_REVIEW_ADDED_JSON` = 131072 serialized JSON UTF-16
  code units (not bytes; the latter bounds this carrier to at most 384 KiB UTF-8). Paths have at
  most eight non-empty segments of 256 code units; values have depth <= 8 and <= 256 JSON nodes.
  Fields that exceed a bound are omitted whole, never silently sliced, and set the item's flag;
  omitted element snapshots set the carrier flag. These limits apply to this new carrier, not
  the existing diff/name/diagnostic payloads. The route's existing authorization and file limits
  are unchanged (also for the stage route: it authorizes before it compiles, and the upload's
  file limits bound the staged model); snapshot reference names augment the existing context
  without interpreting
  arbitrary text as keys. `review.v4` ETags prevent an old cached shape hiding the appended data.
- **`approval`** (`ProposalApproval`, ADR-0051; detail and list item, open proposals only, never for an interview's participant):
  `by` `department` (with `department`), `experts` (with an `ExpertsOnlyReason`) or `checking`, and for the caller `allowed` with the
  `refusal` (`RefusalReason`) a merge would give. A right only: a conflict or a new error still refuses the merge. A client offers a
  KeyUser „Freigeben“ by `allowed`, never by the role of `mergeProposal` (`keyuser`): that only lets the request reach the server's decision. A refused merge,
  decline or Rückfrage carries `expertsOnly` in `ForbiddenDetails`.
- **`createAndMergeProposal`** („Speichern und freigeben“, #570): the body of `createProposal`, session only. What refuses the create is the
  request's error; what refuses the merge is `refused` in a 201 answer (`merged: false`). `internal_error` and `service_unavailable` there
  mean that nobody knows whether it is merged.
- **`contents`** (`ProposalContents`, list item and query): `documents` for a proposal about documents only. For showing and filtering,
  never for a right.
