# Edits ([ADR-0022](../../../docs/adr/0022-semantic-edit-operations.md))

Guided forms and the review queue send edit operations (`EditOperationSchema`), never text
(`write/edits.ts`, `routes/edits.ts`, overview §7 "Guided edit"). Both functions take a
`Principal` and the endpoint's transport (`principalOf`, `transportOf`), never a session, so
`proposeOperations` and the interview can reuse them.

- **`planEdits(models, head, operations)`** → `EditPlan { head, files, base, applied, changes,
  paths, gate }`: the head's files and cached compile (`ModelService.readCompiled`, the base of
  the findings delta), the engine's `applyOperations` through `ModelService.applyOperations` (it
  links the workspace once and compiles once, in the compile pool), the planned
  `FileChanges` (sorted), every planned path (written, created, deleted) and `writeGate` with the
  plan's `renamedKeys` and moved paths. A planner's refusal is 422 `invalid_edit`
  (`InvalidEditDetails { index, reason, params }`). `editPreviewOf(plan)` is the `EditPreview`:
  `files` (added, modified, deleted), `changes` (`diff` head → plan, with the plan's
  `renamedKeys`: a renamed element is one changed element with a `key` change), `renamedKeys`,
  `introduced`/`resolved` (the gate's delta), `previewNames` of the diff keys, the renamed keys,
  the summaries' key params and the findings, `summaries`, `planHash`, `canSubmit` (the gate
  passes and a file changes).
- **`previewEdits`** (`POST /api/v1/refs/:ref/edits/preview`, keyuser, scope `read`): stateless,
  writes nothing. The head of `ref` (`main`, `scenario/*`: a missing branch, also an empty `main`,
  is 404 `ref_not_found`; `proposal/*` as `commitEdits` reads it, so a form edit's preview
  answers its commit's codes: `openProposalOf`, a closed proposal's missing branch `ref_not_found`,
  a branch without an open proposal 409 `proposal_not_open`, then `proposalHead`, which is
  `ProposalService.authorizeAppend` with the `extraChanges` paths before the plan, as
  `appendOperations` checks it: `forbidden` `role` for anyone but its creator or a reviewer (an
  interview proposal: a reviewer), `authorizeChange` on what the proposal already changes, an
  open proposal without its branch 409 `proposal_changed`, 404 `proposal_head_missing` with the
  stored head commit gone too; the principal there has every token scope, as below), the plan, then `authorizeChange` `propose` onto the ref (a
  proposal ref: no ref check) on the planned paths, without the token scope (a preview writes
  nothing, like staging an upload). Authorization is on the plan's paths, never on a department an
  operation names (ADR-0022), so `promoteLocal`'s catalog file is checked like any path. Refused:
  403 `forbidden` with `details { reason, paths }`, `paths` the planned paths refused on their own
  (all of them when only the whole set is refused; plus `scope` for a missing token scope), its
  message naming the reason (`auth/refusal-messages.ts`, `refusalMessage`, one English
  sentence per `RefusalReason` for the upload, the edits, the Expert editor's commit
  (`authorizeCommit`, a "change set") and the `ProposalService`'s `authorizeChange` refusals;
  `scenarioRefusalMessage` for creating, archiving and refreshing a scenario
  (`authorizeScenario`); each also names a missing `scope`, `refusalDetails`). A Vertrieb
  KeyUser's `addRole` on `org:einkauf` plans an edit of `departments/einkauf/einkauf.c4v` and is
  refused with that path.
- **`extraChanges` on every operation route:** `previewEdits`, `commitEdits`,
  `proposeOperations` and `appendOperations` take generated files with the operations (the
  template `.bpmn` of "Neuer Prozess" with "Diagramm zeichnen", the interview's BPMN draft):
  `checkedExtras` drops an empty set and checks the rest with `checkFileChanges` before anything
  is planned (`invalid_changes`, 413), then takes their texts as git stores them (`toStoredText`:
  no leading BOM, LF), so the plan compares, pairs moves, compiles and commits those;
  `planEdits` applies them after the operations, so they are
  in the plan's changes, compile, gate and `planHash` (a commit needs a preview with the same
  extras); `authorizedPaths` adds every path they name to the planned ones for `authorizeChange`
  (ADR-0022), also a path the plan leaves as it is (an upsert equal to the head's file), and
  `maintainedByOfPlan` never exempts one; they are stored as the operations' `extraPaths`, which
  `ProposalService.append` also asks `authorizeChange` about. `appendOperations` passes their
  paths to `authorizeAppend` before the plan, so a template outside the department costs no
  compile. The text of a document among them never takes the place of one that changed unseen (#568): the
  `planHash` covers what the replaced text held, and `proposeOperations` answers 409 `ref_changed` when it changed on
  the target since `base`. The edit routes take the change-set routes' body limit. Pinned in
  `test/edit-extra-changes.test.ts` and `test/edit-documents.test.ts`.
- **`commitEdits`** (`POST /api/v1/refs/:ref/edits`, expert, scope `commit`): `{ operations,
  extraChanges?, expectedHead, planHash, message? }`. Per attempt: re-plan on the **current** head; a different
  `planHash` (the head moved in a planned file, also when the plan makes the same file of it, or the operations are not the previewed ones; `commitHashOf`: the engine's hash and what the overwritten files held, #1047. Interviews and drafts store the engine's alone, which stays as it is) is
  409 `ref_changed` with `EditsChangedDetails { preview }`, the new preview to confirm; an equal
  hash commits on the current head, whatever `expectedHead` was (commits to other files meanwhile
  do not matter). Then `authorizeChange` `commit` onto `main` or the scenario on the planned
  paths, `checkFileChanges` with `C4V_UPLOAD_*` (`invalid_changes`, 413), `invalid_changes`
  `no-changes` when nothing changes, `requireGate` (422 `compile_errors`; inherited errors never
  block) and `commitFiles` with CAS on the re-planned head: author `authorOf` the user, the
  plan's compile cached for the new commit, the audit port. A lost CAS starts the next attempt,
  which again commits only a re-plan with the same hash (`EDIT_COMMIT_ATTEMPTS` 3, then
  `ref_changed` with the last preview). Answer 200 `{ ref, commit, parent }` (`parent`: the head
  it re-planned on).
- **Origin and trailers:** `editOrigin(operations)` is `review` when the batch holds a
  `promoteLocal` or `mapLocal` (the review queue's actions), else `form`; set by the server,
  never sent. One `C4visual-Renamed-Key` trailer per key of the plan's `renamedKeys` (a map:
  `element:einkauf.ablage -> element:dms`). Default message `Form edit to main: addRole`
  (`Review edit`; `<n> operations` for a batch), then one line per summary,
  `addRole department=org:vertrieb id=disponent name=Disponent` (params sorted, each value on one
  line, at most 80 characters).
- **`appendOperations(deps, { principal, transport, author, number, expectedHead, operations,
  extraChanges?, message? })`** → `ProposalSummary` (a form's "Zum Vorschlag hinzufügen" by the proposal's
  author, a KeyUser too). Over REST it is `commitToProposal` with `source: "operations"`
  (`CommitOperationsToProposalRequest`; origin `editOrigin(operations)`, author `authorOf` the
  user). In order: the open proposal (`ProposalService.get`: `proposal_not_found`,
  `proposal_not_open`), the rights before the plan (`authorizeAppend` with the `extraChanges` paths only, none
  without them, so a caller who may not add to the proposal costs no compile: `forbidden` `role`, the scope on what
  the proposal already changes, `proposal_head_missing` without branch and head commit) and its
  head from it, which must be `expectedHead` (409 `proposal_changed`, no retry: the client
  previews again); `planEdits` on that head (no hash: the same head gives the same plan); below
  `expert` the one-department rule over the plan's and the `extraChanges` paths, the `setMaintainedBy` departments and
  the proposal's own stored departments, which include those its stored `setMaintainedBy`
  operations name (`proposalScope`, a Vertrieb and Einkauf KeyUser's catalog-only
  `maintainedBy vertrieb` proposal refuses an appended Einkauf operation, `forbidden`
  `department`); the plan's limits, `no-changes`, the gate; then `ProposalService.append` with
  `staged`, `maintainedBy`, the operations and their `extraPaths`, which checks the creator or a
  reviewer and the scope (ADR-0026 exception included), asks `authorizeChange` about the stored
  `extraPaths` too, and resets a Rückfrage.
- **Proposal refs:** `commitEdits` on `proposal/<id>` appends through `ProposalService.append`
  (`expectedHead`: the re-planned head; its scope check and gate; its `proposal_changed` starts the
  next attempt, and after the last one it is the answer, 409 `proposal_changed`), with the
  operations, their summaries and the `extraChanges` paths stored with the new commit (one
  `proposal_operations` row; a lost attempt stores none). A branch without
  an open proposal (an unregistered push, or a close that races the commit) is 409
  `proposal_not_open`; a closed proposal has no branch (`ref_not_found`). An open proposal whose
  branch is gone answers its own codes (`proposalHead`, through `authorizeAppend` as
  `appendOperations`): 409 `proposal_changed`, 404 `proposal_head_missing` when the stored head
  commit is gone too, never `ref_not_found`. The append gets the plan's compile as `staged`
  (`stagedOf(plan)`: the plan's head, its files as `compileOverlay` lists them, its gate and
  result), so an edit save compiles once, in the plan.
- **`proposeOperations(deps, { principal, transport, author, target, base, title, note?,
  operations, extraChanges?, origin, originRef? })`** → `ProposalSummary` (KeyUsers' "Vorschlag
  senden", an Expert's "Als Vorschlag senden", the interview; ADR-0022 "An operation
  proposal"). Over REST it is `createProposal` with `source: "operations"`
  (`CreateOperationsProposalRequest`; origin `editOrigin(operations)`, author `authorOf` the
  user); the interview calls it with origin and transport `interview`. It never reads a session.
  In order: `extraChanges` (empty ones are left out) pass `checkFileChanges`; the target's current
  head with `base` on its history (`ProposalService.targetHeadFor`: `ref_not_found`,
  `invalid_changes` `base-not-on-target`); `planEdits` on that head **with** the extras and
  without the hash check (a target that moved since the preview is re-planned; an Expert reviews
  the result), an extra change of a planned path is `invalid_changes` `duplicate-path` with that
  path (the engine throws; the server plans once more without the extras to name it);
  `authorizeChange` `propose` onto the target on every planned **and** every `extraChanges`
  path (403 `forbidden`, `details { reason, paths }`); below `expert` (KeyUsers, grant-only
  principals) the paths lie in **one department** (two: 403 `forbidden`, `reason` `department`,
  every path), so one form submit or interview is one department's proposal; the plan's limits,
  `no-changes`, the gate (422 `compile_errors`). Then `ProposalService.create` on the planned
  head with the plan's compile as `staged` (`stagedOf`), its `renamedKeys`, the message (the title, a blank
  line, one summary line per operation as in `commitEdits`), `note` as the description and
  `operations` (stored in `proposal_operations`). `planEdits(models, head, operations,
  extraChanges?)` applies the extras after the operations (engine `extraChanges`), so they are
  in the plan's changes, compile and gate.
- The one-department rule (`requireOneDepartment` in `proposeOperations`) covers **operation
  proposals only**: the forms' "Vorschlag senden" and the interview. It comes
  approved criteria and ADR-0017 (one interview, one department): a form submit or an interview
  is one department's work, reviewed as one. Upload, editor (`createProposal` with `changes`), MCP
  `propose_change` and git push proposals keep the per-path department scope of `authorizeChange`
  alone, so a KeyUser with two departments may propose an upload, editor or MCP change spanning
  both (git push is Expert and admin only, ADR-0024). ADR-0021: "KeyUsers always propose, in
  every channel, within their departments' paths"; ADR-0023's permissions table: "Create: own
  departments". Pinned in `test/propose-operations.test.ts` ("only operation proposals keep to
  one department"). Do not move the rule into `authorizeChange` or `ProposalService.create`.
- The `setMaintainedBy` exception (ADR-0026) lives in `authorizeChange`
  (`ChangeRequest.maintainedBy`, see the scope rule): `previewEdits` and `proposeOperations`
  pass `maintainedByOfPlan` of their plan (`proposeOperations` also to `ProposalService.create`,
  `maintainedBy?`), and `commitEdits` on a proposal ref and `appendOperations` pass it and the
  operations to `ProposalService.append` (`maintainedBy?`, `operations?`), which stores them with
  the commit.
- The key-user field exception (ADR-0041) rides on the same entries:
  `maintainedByOfPlan(operations, applied, extraPaths, { model })` also counts a catalog file
  whose every edit comes from `setMaintainedBy` or a key-user field operation (`fieldOperation`:
  `addField` with only `id`, `name`, `description`, `values`, `aliases`, `caveats`;
  `setElementField` on a `field:` key with only `description`, `values`, `aliases`,
  `caveats`), each with the departments whose data its target is on `model`
  (`fieldDepartments`: a catalog group's `maintainedBy`, an object without groups at object
  level, catalog transaction data written by a step of the department's own process, directly or
  through its `partOf` header) as `MaintainedByChange.fields`. `model` is the compile of
  the target's files before the change (`plan.base.model` of `previewEdits` on `main` or a
  scenario and of `proposeOperations`, the interview's `baseCompiled`), never the batch's
  result, so a batch that adds the department to a group cannot open its fields. On a proposal
  (`previewEdits` on its ref, `commitEdits` there, `appendOperations`) it is the compile of the
  proposal's merge base with its target (`fieldContextAt`, the `mergeBase` of
  `authorizeAppend`), where the replay of its later saves reads it
  (`ProposalService.ownMaintainedBy`), never the proposal's head: a step that `writes` a record
  or a `setMaintainedBy` of an earlier save opens no field before an Expert merged it (ADR-0041
  "Once an Expert merged it"); compiled only for a batch with a field operation. A field that
  an earlier save of the proposal added is looked up on the head the batch is planned on
  (`FieldContext.declaredOn`; `fieldOperationDepartments`' `declaredOn`, in the replay
  `headModel`): only its group or object comes from there, the group's maintainers are read at
  the merge base, and a field the merge base declares keeps its group there. Without `model`
  no field operation counts. `authorizeChange` needs every `setMaintainedBy` department and one
  department of every field list in the scope checked (`exceptionAllows`). An attribute that
  stays with IT makes the
  operation an ordinary catalog edit: refused `department` below `expert` (no reason of its own:
  the forms offer no such control). `requireOneDepartment` takes the field lists: one
  department, the paths' and `setMaintainedBy`'s, else one of the principal's shared by every
  list. The proposal is listed under the one department the exception counted for it, never the
  group's other maintainers (`chosenFieldDepartment` on create, the proposal's stored departments
  on later saves: `proposalScope(paths, operations, fieldLists, preferred)`,
  `storedScope(row, paths, head)`), so the author's appends still name one department. The
  replay keeps only field operations on catalog data at the merge base: department-local ones
  need no exception and cannot fail it.
  The rules on a compiled model (`fieldOperation`, `holderDepartments`, `fieldDepartments`,
  `KEYUSER_ADD_FIELD`, `KEYUSER_SET_FIELD`) live in `@c4visual/model` (`key-user-fields.ts`)
  which shares them with the interview's draft tools; `maintained-by.ts`
  re-exports them under these names.
  Tests: `test/maintained-by.test.ts` (the rules on a compiled model),
  `test/maintained-by-fields.test.ts` (over `inject`: own group and record, add operations to
  the proposal, the relation at a proposal's merge base, a proposal ref's preview rights,
  a field an earlier save added (its group read on the proposal's head, the group's maintainers
  at the merge base: `FieldContext.declaredOn`, the replay's `headModel`), refusals, viewer,
  editor, MCP, interview, KPIs).
- The schema operations (`addSchema`, `addTable`, `addColumn`, `setSchemaField`,
  `setTableField`, `setColumnField`) are "IT only" (ADR-0042): they plan
  `catalog/` paths and no exception counts them, so the ordinary planned-path check refuses them
  `department` below `expert`; nothing in the server names them. Tests:
  `test/schema-operations-auth.test.ts` (each operation: a KeyUser's preview and proposal, a
  viewer, an interview grant's `proposeOperations` and the planned text over MCP get 403; an
  Expert's proposal and commit and an admin's preview pass), the interview's manual draft route
  in `test/interview-drafts.test.ts` and the provider payload in
  `test/interview-agent-schema.test.ts` (no `schema:` key, no physical name; drafted schema
  operations refused).
- The value stream operations (ADR-0043, ADR-0022 update 2026-12-05): `addValueStream` and
  `addStage` plan `catalog/` paths and are refused `department` below `expert` like the schema
  operations; `setProcessStage`, `addFollowUp`, `removeFollowUp` and `declineHandOff` plan only
  the process's department file, so a KeyUser's preview and proposal pass for the own
  department's processes (naming another department's process changes nothing there) and get
  403 for another department's. The interview's manual draft route accepts the four for the own
  department's processes since ADR-0017's update of 2026-12-06 (`scopedOperation`: `process` a
  target, `valueStream`, `stage` and `followUp` references, `followUp` also another department's
  existing process, read-only) and refuses them on another department's process.
  Tests: `test/value-stream-operations-auth.test.ts`, the refusals in
  `test/interview-drafts.test.ts`, `test/interview-agent-value-stream.test.ts`.
- `removeProcess` (ADR-0022 update 2026-12-06) plans the process's department file, with
  `removeReferences` the department's other files, and the deleted `.bpmn` path (the engine's
  `workspacePaths` hint), all checked like any planned path: a KeyUser's preview and proposal pass
  for the own department's processes and get 403 `department` for another department's; Experts
  commit it. Another department's `triggers` and `calls` left behind are C4V-REF-001, so the gate refuses
  (preview `canSubmit: false`, proposal 422 `compile_errors`). The interview's manual draft route
  refuses it (`interview-draft-plan.ts`: "Deleting a process belongs to the process page").
  Tests: `test/remove-process-auth.test.ts`, the refusal in
  `test/interview-draft-scope.test.ts`; a process that steps call: `test/step-calls-auth.test.ts`.
- The document operations (ADR-0022 update 2026-12-27, #562) plan the department's or the catalog's `.c4v` file and the
  deleted `.md`, checked like any planned path. A new text comes as `extraChanges`; without it C4V-DOC-001 stops the
  proposal. `removeStep` and `removeProcess` without an answer for a document that loses its last line are 422
  `invalid_edit` `documents_unanswered`, also when that document appeared after the preview. The interview refuses the document
  operations and a sent answer, drops a sent `keepDocuments`, stores the engine's own answer in the intent, and refuses
  free text that declares or changes a document (`documentStatements`). Tests: `test/edit-documents.test.ts`,
  `test/interview-documents.test.ts`, `test/value-stream-drafts.test.ts`.
- `linkStep`'s `calls` (ADR-0022 update 2026-12-23, #488) plans the calling process's department file
  only: a KeyUser links the own department's steps to any department's process and gets 403
  `department` for another department's step; the preview's `names` holds the called process. The
  interview refuses the field ([validated-interview-drafts.md](validated-interview-drafts.md)), an
  idea's draft too ([value-stream-reports.md](value-stream-reports.md)). Tests:
  `test/step-calls-auth.test.ts`; DSL text over `propose_change`: `test/mcp-propose.test.ts`.
- `archiveProcess` and `restoreProcess` (ADR-0022 update 2026-12-06, #272) plan the process's
  department file only: a KeyUser's preview and proposal pass for the own department's processes
  and get 403 `department` for another department's; Experts commit them. Archiving a process
  another one `triggers` introduces C4V-VS-009 (a warning, the gate lets it pass); restoring
  resolves it. A restore of a process that is not archived plans nothing. The interview's manual
  draft route refuses both ("Archiving a process belongs to the process page"). Tests:
  `test/archive-process-auth.test.ts`, the refusals in `test/interview-draft-scope.test.ts`.
- **The review status** (#402, [ADR-0046](../../../docs/adr/0046-keyusers-commit-process-review-status.md)):
  `setProcessReviewStatus` (`POST /api/v1/refs/:ref/elements/:key/review-status`, keyuser,
  scope `commit`, `main` or a scenario: `WritableRef`) is `write/review-status.ts`'s
  `setReviewStatus`: per attempt the head, the server's own plan of exactly one
  `setProcessReviewStatus` (`invalid_edit` `archived_process` on an archived process), then
  `authorizePlan` with `reviewStatus: true`, which `authorizeChange` reads as the ADR-0046
  exception (a KeyUser's `commit` over `rest` on paths of the own departments, from a session
  only: a KeyUser's token is `token-scope` whatever its scopes, #424; never set from a request),
  a workspace's own `propertyScale review_status` (`invalid_edit` `own_review_scale`), the limits, the
  gate and `commitFiles` (origin `form`, the author, the ref-update audit) with compare-and-swap;
  a lost one re-plans (`EDIT_COMMIT_ATTEMPTS`, then `ref_changed`). The same status answers
  `commit: null` and writes nothing. Every change is one audit event `process-review-status`
  (`write/review-status-log.ts`: process key, old and new status, the actor's role, ref, commit;
  kind `review-status`; migration 0056 adds the type to the check constraint): here, in
  `commitEdits` for a batch that holds the operation (an Expert's form commit), and in
  `ProposalService.merge` for every status the merge changes, whatever the proposal's channel
  (`modelReviewStatusChanges` over the target head and the merged model, under the keys after
  the proposal's renames; the merger as actor, the proposal's channel from its origin,
  `channelOfOrigin`; #424). A status text is cut to 200 characters (`statusText`). Operation proposals, the editor,
  uploads, MCP and git keep the planned-path rules: a KeyUser's batch with anything else stays a
  proposal. `processReviewHistory` (`GET …/elements/:key/review-history`, viewer, `read`;
  `model/review-history.ts`) lists the commits of the ref's first-parent history whose diff
  touches a `review_status` line of the process's file (`GitWorkspace.commitsChanging`,
  `ModelService.commitsChanging`), page by page (100 candidates, at most 10 pages), each compared
  on the process itself from a compile of that one file at the commit and its first parent
  (`ModelService.compileUncached`, never the compile cache; a page's versions of the file and of
  `c4visual.json` are read at once, `ModelService.readFileVersions`: two git processes per page,
  not some per commit), following the renames and moves the
  app's own commits recorded (`C4visual-Renamed-Key`, `C4visual-Moved-Path`,
  `appWrittenCommits`); a merge's change is told by the events of the commits it brought in.
  Each change carries the audit event's actor and channel where one exists (`reviewStatusLog`)
  and else the commit's author (`source: "git"`); `complete: false` when the history was cut or
  the process came from a key or file no trailer names (#424). The interview may
  draft the operation with `draft` or `in_review` only (`scopedOperation`), and no draft, free
  text included, leaves an own process with another status (#424), and the interview
  planner writes `reviewStatus: "draft"` into every `addProcess` it accepts
  (`asDraftProcesses` in `ai/interview-draft-plan.ts`, ADR-0017 update 2026-12-12). The intent
  carries it, the engine plans operations as given, so a stored submission replays to its
  confirmed plan, also one stored before the rule (#420). Tests: `test/review-status.test.ts`, the exception in `test/permissions.test.ts`,
  the interview's in `test/interview-draft-scope.test.ts`.
