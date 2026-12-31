# ADR-0022: Semantic edit operations for forms, review actions, the BPMN panel and the interview

- **Status:** Accepted; amended for the interview's confirmed batch and the import routes'
  1–500 operations
- **Date:** 2026-11-05
- **Updated:** 2026-11-08: one confirmed interview submission of up to 200 operations.
- **Updated:** 2026-11-11: an interview proposal closes by merge or decline; withdrawal is legacy only, per ADR-0023.
- **Updated:** 2026-11-12: the spreadsheet import routes plan up to 500 operations as one change
  ([ADR-0032](0032-spreadsheet-import.md); see
  [Update 2026-11-12 (import routes)](#update-2026-11-12-import-routes)).
- **Updated:** 2026-11-13: `file_has_errors` and the syntax half of `invalid_text` cover every
  syntax error, C4V-SYN-001 and C4V-SYN-003 (see
  [Update 2026-11-13 (syntax errors)](#update-2026-11-13-syntax-errors)).
- **Updated:** 2026-11-14: `setElementField` and `setProperty` clear a value, and `setProperty`
  addresses capabilities, modules and the org structure (see
  [Update 2026-11-14 (clearing catalog values)](#update-2026-11-14-clearing-catalog-values)).
- **Updated:** 2026-11-14: a department's local-tools import (`previewLocalImport`,
  `proposeLocalImport`) is an import route with the same 1–500 limit (see
  [Update 2026-11-12 (import routes)](#update-2026-11-12-import-routes)).
- **Updated:** 2026-11-14: the variants `addSite`, `addCapability` and `supportCapability` for an
  inventory from zero (see
  [ADR-0032, Update 2026-11-14](0032-spreadsheet-import.md#update-2026-11-14-an-inventory-from-zero-organization-used-by-capabilities-an-empty-main)).
- **Updated:** 2026-11-17: the variant `renameProcess` (a process's display name; the interview's
  `rename_process`, see
  [ADR-0017, Update 2026-11-17](0017-interview-assistant.md#update-2026-11-17--one-draft-step-per-answer-consistent-diagrams-own-open-points)).
- **Updated:** 2026-11-28: the data-model operations (department `addMeasure`, `addReport`,
  `setMeasureField`, `setReportField`; catalog `addField`, `attributesToFields`,
  `setElementField` kind `field`, `setGrain`, `setPartOf`, `setSnapshot`; promote and map carry
  fields) and the ones [ADR-0041](0041-keyuser-fields-of-department-data.md)'s key-user field
  exception covers (see [Update 2026-11-28 (KPI and field operations)](#update-2026-11-28-kpi-and-field-operations)).
- **Updated:** 2026-11-29: the physical catalog operations `addSchema`, `addTable`, `addColumn`,
  `setSchemaField`, `setTableField`, `setColumnField`, Experts and admins only (see
  [Update 2026-11-29 (schema operations)](#update-2026-11-29-schema-operations)).
- **Updated:** 2026-12-05: the value stream operations of
  [ADR-0043](0043-value-streams-and-process-hand-offs.md): catalog `addValueStream`, `addStage`
  (Experts and admins only); department `setProcessStage`, `addFollowUp`, `removeFollowUp`,
  `declineHandOff` (see
  [Update 2026-12-05 (value stream operations)](#update-2026-12-05-value-stream-operations)).
- **Updated:** 2026-12-12: the department variant `setProcessReviewStatus` and `addProcess`'s
  optional `reviewStatus` (see
  [Update 2026-12-12 (the review status of a process)](#update-2026-12-12-the-review-status-of-a-process)).
- **Updated:** 2026-12-23: `linkStep`'s optional field `calls`, the process that describes the step
  ([ADR-0048](0048-a-step-calls-a-process.md)), which `removeProcess` with `removeReferences` clears
  as well and no AI draft writes (see
  [Update 2026-12-23 (a step's called process)](#update-2026-12-23-a-steps-called-process)).
- **Updated:** 2026-12-06: `removeProcess`, `archiveProcess` and `restoreProcess`; 2026-12-12: AI drafts
  from a report's idea; 2026-12-24: the section [Current decision](#current-decision).
- **Extends:** [ADR-0007](0007-editing-dsl-and-guided-forms.md) (forms express semantic
  operations).
  **Amends:** [ADR-0017](0017-interview-assistant.md) (the draft tools' inputs are these
  operations; the AI may write DSL text in its own department's files as a marked fallback).
  **Narrows:** [ADR-0013](0013-mcp-server-and-ai-assistance.md) (replaces "DSL fragments for new
  declarations" with the `add*` operations and the interview's free-text fallback).
  **Builds on:** [ADR-0021](0021-one-write-path.md) (write path: `FileChanges`,
  `authorizeChange`, the gate, origins and trailers) and
  [ADR-0023](0023-change-proposal-workflow.md) (proposals).
- **Updated:** 2026-12-27: the document operations `addDocument`, `renameDocument`, `setDocumentField` and
  `removeDocument`, the answer for documents that lose their place (`keepDocuments`, `removeDocuments`), and what a
  deleted file held in the `planHash` (see [Update 2026-12-27](#update-2026-12-27-documents)).
- **Updated:** 2026-12-28: `setProperty` sets who answers for a process (see
  [Update 2026-12-28](#update-2026-12-28-who-answers-for-a-process)).
- **Updated:** 2026-12-27: a setting in `c4visual.json` is no edit operation
  ([ADR-0050](0050-missing-instruction-warning-follows-the-department.md); see
  [Update 2026-12-27 (settings)](#update-2026-12-27-settings)).
- **Updated:** 2026-12-27: a change of nothing but a document's text stays a change set (see
  [Update 2026-12-27 (texts)](#update-2026-12-27-texts)).
- **Updated:** 2026-12-28: an interview that starts from documents may add `describes` lines to them, and nothing else about a
  document (see [Update 2026-12-28](#update-2026-12-28-documents-in-the-interview)).
- **Updated:** 2026-12-31: a direct commit also compares what the overwritten files held before (see
  [Update 2026-12-31](#update-2026-12-31-what-stood-there-before)).

## Current decision

What holds after the update of 2026-12-28, in short; the sections named are the detail and the record.
Rewrite it with every update ([the ADR rule](README.md)).

- **One closed, additive vocabulary** of edit operations (`op`) for forms, the review queue, the BPMN
  panel, the interview, the import and AI drafts. A variant is never renamed, removed or given another
  meaning. The planner in `packages/dsl` turns it into minimal text edits or fails as a whole. A setting in
  `c4visual.json` is none of them ([Update 2026-12-27 (settings)](#update-2026-12-27-settings)), nor is a change
  of a document's text alone ([Update 2026-12-27 (texts)](#update-2026-12-27-texts)).
- **Authorization is the planned path**, never the department an operation names. "By path" in the table:
  Experts and admins everywhere, a KeyUser in the own department's files. The exceptions are
  [ADR-0026](0026-keyuser-maintained-by.md) (`setMaintainedBy`) and
  [ADR-0041](0041-keyuser-fields-of-department-data.md) (fields of the department's data).
- **How many at once**, chosen by the server's route, never by a client: 1–50; the interview's confirmed
  submit 1–200; the import routes 1–500. All or nothing, through the "no new errors" gate.
- **A commit lands what was previewed** (the re-plan's `planHash`, else 409 `ref_changed`); a proposal is
  the re-plan on the current head; the interview's submit needs a new confirmation when it changed.

| Group | Variants | Who writes |
|---|---|---|
| First set | `setDescription`, `ensureDepartment`, `addRole`, `updateRole`, `addUsage`, `removeUsage`, `addLocalSystem`, `addLocalInterface`, `addProcess` (with `reviewStatus`), `removeDeclaration`, `linkStep` (with `calls`), `setLanePerformer`, `removeStep`, `setProcessBpmn` | by path |
| Department and process data | `setDepartmentPartOf`, `setDepartmentSites`, `setProcessCategory`, `setProcessCapabilities` (existing statements only, `null` or an empty list clears) | by path |
| Process | `renameProcess`, `removeProcess`, `archiveProcess`, `restoreProcess`, `setProcessReviewStatus` (alone it may be [committed directly](0046-keyusers-commit-process-review-status.md)) | by path; delete and archive never in the interview |
| Documents | `addDocument`, `renameDocument`, `setDocumentField`, `removeDocument` ([ADR-0049](0049-documents-belong-to-processes-and-steps.md)) | by path: a department's by its KeyUsers, the catalog's guides by Experts and admins; the interview only `setDocumentField` with `describes`, on the documents it starts from |
| Hand-offs | `setProcessStage`, `addFollowUp`, `removeFollowUp`, `declineHandOff` | by path (the file of the process) |
| KPIs and reports | `addMeasure`, `addReport`, `setMeasureField`, `setReportField` | by path |
| Review queue | `promoteLocal`, `mapLocal` (origin `review`, renamed keys as trailers) | Experts and admins |
| Catalog | `addSystem`, `addInterface`, `addMasterData`, `addMasterDataGroup`, `addTransactionData`, `setOrigin`, `setElementField`, `setProperty`, `addSite`, `addCapability`, `supportCapability`, `setMaintainedBy` | Experts and admins; KeyUsers `setMaintainedBy` per ADR-0026 and `setProperty` by path (their department's own block, and `business_owner` of its processes) |
| Fields and records | `addField`, `setElementField` kind `field`, `attributesToFields`, `setGrain`, `setPartOf`, `setSnapshot` | on a department's `local` data by path; in the catalog Experts and admins, KeyUsers only the first two per ADR-0041 |
| Physical | `addSchema`, `addTable`, `addColumn`, `setSchemaField`, `setTableField`, `setColumnField` | Experts and admins only |
| Value streams | `addValueStream`, `addStage` | Experts and admins only |
| Free text | `writeDepartmentText` | the interview only, own department, marked |

- **The interview and a report's draft never write a called process:** a `linkStep` with `calls` is refused
  there. MCP's `propose_change` takes files, not operations: `calls` in them passes the usual path check and
  gate. A draft from a report's idea uses `VALUE_STREAM_DRAFT_OPERATIONS` only.
- **Deleting breaks references visibly:** another department's reference stays and the gate refuses; the
  own department's go along only when asked (`removeReferences`).
- **A document never goes or loses its place unasked:** `removeStep` and `removeProcess` take the `describes` lines
  along; a document that would lose its last one needs the person's answer in the operation, else
  `documents_unanswered`. Where nobody can be asked, it stays for the department.

## Context

ADR-0007 says guided forms express semantic operations that `packages/dsl` turns into minimal text
edits. ADR-0013 and ADR-0017 say the AI drafter and the interview's draft tools use "the same
semantic edit operations the guided forms use". The operations also drive the review queue
(promote and map `local` elements, spec §14 steps 6-7) and the step-linking panel of the BPMN
modeler, and the interview.

The contract spans `model`, `dsl`, `engine`, `api-contract`, `apps/server`, `apps/web` and the draft
tools in `packages/mcp`. Without one recorded contract each feature would invent its own shape,
authorize on its own terms and keep its own copy of the schemas. Open points: where each part lives,
what is authorized (the operation's department or the files it touches), what happens when the head
moves between preview and submit, what a proposal keeps of the operations, how promote and map stay
traceable across a key change, and how `mcp` reaches the schemas.

## Decision

### One closed, additive vocabulary

- An **edit operation** is a plain JSON object discriminated by `op`. The vocabulary is
  **closed**: every change a form, a review action, the BPMN panel or a draft tool makes is one of
  the listed variants, except a setting in `c4visual.json`
  ([Update 2026-12-27 (settings)](#update-2026-12-27-settings)), and there is no plug-in registry. There
  is no "raw DSL" variant, with one
  exception: **`writeDepartmentText`**, the interview's free-text fallback (see below), accepted
  on the `interview` transport only.
- It is **additive**: variants and optional fields are added; an existing variant never changes
  its meaning, is never renamed and is never removed, so stored operations stay readable.
- The first set (story `contract-edit-operations`): `setDescription`, `ensureDepartment`,
  `addRole`, `updateRole`, `addUsage`, `removeUsage`, `addLocalSystem`, `addLocalInterface`,
  `addProcess`, `removeDeclaration`, `linkStep`, `setLanePerformer`, `removeStep`,
  `setProcessBpmn`, `mapLocal`, `promoteLocal`. [ADR-0026](0026-keyuser-maintained-by.md) adds
  `setMaintainedBy`; the interview adds `writeDepartmentText` and otherwise only further variants.
- **Field rules:** existing elements are named by their element key (invariant 3); a field that
  is present is set, a list replaces the old list, `null` removes the value. New declarations
  take an optional `id`; without one the planner suggests it (`suggestId`: transliterated
  `lower_snake_case`, `_2`, `_3` on collisions).
- A planner either succeeds completely or returns an **`EditFailure`** with a reason from a closed
  list (`not_found`, `wrong_kind`, `not_department_owned`, `id_taken`, `file_has_errors`,
  `depends_on_local`, `part_references`, `shadowed_reference`, `unsupported_operation`,
  `invalid_text`; appended like the operations). It never returns partial edits.

### Where the parts live

| Part | Package | Shape |
|---|---|---|
| Types | `model` | `EditOperation`, `InterviewOperation` (`EditOperation` or `writeDepartmentText`), `OperationSummary`, `EditFailure` (pure types) |
| Planner | `dsl` | `planOperation(linked, operation, hints?)` → `WorkspaceEdit { files, creates, deletes, renamedKeys }` \| `EditFailure`: minimal LSP-style `TextEdit`s per file (ADR-0007) |
| Orchestration | `engine` | `applyOperations(files, operations, { base?, extraChanges? })`: plan, apply and relink after each operation, then apply `extraChanges`, compile once, `diagnosticsDelta` with `renamedKeys` |
| Schemas | `api-contract` | `EditOperationSchema` (strict zod objects; a type test proves it equals the model type), `InterviewOperationSchema` (adds `writeDepartmentText`), `EditPreview`, the edit routes, `invalid_edit` (422) |

- `dsl` must not depend on `bpmn`; the BPMN step order reaches the planner as a hint, passed by
  `engine`.
- `apps/server` and `packages/mcp` reach `dsl` only through `engine`.
- `applyOperations` runs a batch of 1-50 operations in order, all or nothing (a failure names its
  index), and is deterministic regardless of `FileSet` order (invariant 2). Its `planHash` is a
  stable hash of the resulting `FileChanges` (ADR-0021).
- **`mcp` may depend on `api-contract`**, so the draft tools validate their inputs with
  `EditOperationSchema` instead of a second copy. `api-contract` depends only on `model`, so this
  adds no cycle.

### Authorization on the planned paths

- An operation is authorized on the **paths its plan touches** (edited, created and deleted files
  plus every `extraChanges` path) through `authorizeChange` (ADR-0021), never on a department named
  in the operation. Exceptions need their own ADR ([ADR-0026](0026-keyuser-maintained-by.md),
  `setMaintainedBy`, is the first; [ADR-0041](0041-keyuser-fields-of-department-data.md), the
  fields of a department's data, the second).
- Planners never edit a file that has a **C4V-SYN-001** syntax error: the operation fails with
  `file_has_errors`.
- The result passes the "no new errors" gate of ADR-0021 on its diagnostics delta.

### Preview, re-plan, submit

- `previewEdits` is stateless: it plans on the ref's head and answers the base commit, the
  `planHash`, the changed files and elements, the introduced and resolved findings and the
  summaries.
- At submit the server **re-plans the operations on the current head**; a client never sends text
  edits for these routes.
- **A direct commit** (`commitEdits`, Experts) lands only if the re-plan's hash equals the
  previewed one; it covers what the overwritten files become and what they held before
  ([Update 2026-12-31](#update-2026-12-31-what-stood-there-before)). Otherwise it answers `409 ref_changed` with the new preview, so an Expert commits
  only what they saw. A CAS retry re-runs the same plan.
- **An operation proposal** (`proposeOperations`, KeyUsers, "Als Vorschlag senden", the interview)
  is created from the re-plan on the target head without the hash check, because an Expert reviews
  its result.
- The re-plan and the `planHash` check apply to `previewEdits`, `commitEdits` and
  `proposeOperations` only. Process-editor saves (see Channels) are not re-planned by the server:
  they are a `FileChanges` with CAS (ADR-0021).

### Operation-sourced proposals

- A proposal created from operations stores, as app data next to its `proposal/<n>` branch
  (PostgreSQL, ADR-0023): the **operations**, their **summaries** and the **paths of the generated
  files** that came with them (`extraChanges`, e.g. the interview's BPMN draft); their content lives only
  in the commit.
- A **summary** is `{ op, params }` with keys and plain values, no prose. It is rendered through
  `packages/i18n` (`edit.summary.<op>`) in the reader's locale (invariant 9), in the preview, the
  review and the interview's confirmation.
- The branch content stays the truth (invariant 1): stored operations explain a proposal; they
  never override its files. Re-planning a stored proposal on a moved main is backlog.

### Review-queue operations

- `promoteLocal` and `mapLocal` are the review queue's actions (spec §14 steps 6-7). They commit
  with origin **`review`**; other form operations use origin `form` (ORIGINS, ADR-0021).
- Their plans return `renamedKeys` (`element:<dept>.x -> element:x` for a promote, parts included;
  `local -> target` for a map). Every commit from a plan with renamed keys writes one
  **`C4visual-Renamed-Key: <from> -> <to>`** trailer per key, and the gate maps the base findings
  through them, so a promote introduces nothing besides resolving C4V-LOC-001.
- On a proposal ref they are appended to the proposal through ProposalService (ADR-0023).

### Channels

- **Guided forms:** form state → operations → preview → a commit (Experts) or a proposal.
- **BPMN panel:** the step-linking panel produces `linkStep`, `setLanePerformer`, `removeStep`
  and `setProcessBpmn`; the browser applies them to its working copy with the same planners, with
  no server call per change. The process editor saves the planned `.c4v` and, when the drawing
  changed, the `.bpmn` as one `FileChanges` with origin `bpmn` ([ADR-0021](0021-one-write-path.md), [ADR-0025](0025-bpmn-modeler-saves.md)); on
  `ref_changed` it re-applies the operations to the new head.
- **Interview:** the draft is a list of operations applied to a working copy with
  `applyOperations` after every change. Submit is one operation proposal with origin and
  transport `interview`; a generated `.bpmn` travels as `extraChanges`. AI never commits
  (invariant 10). The model uses an operation wherever one fits and writes DSL text only through
  the free-text fallback below; together with the `add*` operations this replaces ADR-0013's
  "DSL fragments for new declarations".

### The interview's free-text fallback

Decided by the maintainer: what no operation covers, the interview may write as DSL text
instead of dropping it, within narrow bounds and visibly marked.

- **One operation:** `writeDepartmentText { path, mode, text }` with `mode` `create` (a whole-file
  write) or `append`. `create` is allowed only for a path that does not exist on the base (a new
  file, or one the same draft created earlier); an existing file only gets `append`, one text edit
  at its end, so the author's formatting and comments stay untouched (invariant 4).
- **Own department only:** `path` is a `.c4v` file under `departments/<id>/` of the interview's
  department: never the catalog, another department, `c4visual.json` or a `.bpmn` file (BPMN comes
  from the structured process description, ADR-0017). The interview checks the department, and
  `authorizeChange` checks the planned path on the `interview` transport like for every other
  operation; the fallback grants nothing beyond the interview's grant.
- **Interview transport only:** only `InterviewOperationSchema` accepts it, and only the
  interview's draft tools and its `proposeOperations` on transport `interview` use that schema.
  Forms, review actions, the BPMN panel, the REST edit routes and the MCP endpoint validate with
  `EditOperationSchema` and refuse it (`invalid_edit`, 422).
- **Same checks:** the planner fails with `file_has_errors` on a file with C4V-SYN-001 and with
  `invalid_text` if the resulting file does not parse; the working copy compiles after the
  operation, and submit passes the "no new errors" gate (ADR-0021).
- **Marked for review:** its summary `{ op: "writeDepartmentText", params: { path, mode, lines } }`
  renders as "Freitext" / "free text" (`edit.summary.writeDepartmentText`) in the person's
  confirmation, the preview and the review. The review lists the free-text parts with that marker
  and their text, so the Expert checks them closely; the stored operations keep the text.
- **Prompt:** the tool description and the instructions tell the model to prefer operations; the
  interview eval reports how much of each proposal is free text.

## Update 2026-11-08 — confirmed interview submission and durable recovery

A narrow amendment for the interview: a **trusted server interview-transport submit** may
plan **1–200 InterviewOperations** as one all-or-nothing batch and create **one proposal
commit**. Every other channel retains the existing 1–50 limit. The exception is selected by
trusted server context, never a client flag, origin string, supplied batch limit or Git trailer.
It does not enable free-text operations on the ordinary REST/MCP edit contracts. Existing
path/content/size limits, per-path authorization and the no-new-errors gate still apply.
This is an approved implementation contract, not a claim that the runtime limit has changed.

### Confirmation and re-planning

- Render confirmation deterministically from the actual operation summaries, generated BPMN,
  visible free-text parts and unresolved open points, not a fresh model-written summary.
- Persist a confirmed snapshot with session revision, ordered operations, generated files,
  base commit and result `planHash`. Confirmation and submit do not call the model.
- Re-plan on current main at submit. The same result hash may proceed; a changed valid result
  needs a new confirmation. A refusal becomes an open point and returns the session to an
  editable state. This narrows the ordinary operation-proposal "no hash check" rule above
  **only for the interview**, whose participant must consent to the exact proposed change.
- Authorize every planned and generated/extra path on the interview transport with the live
  principal/grant, including the narrowly scoped ADR-0026 maintenance exception. Validate the
  complete result through the existing write gate. No split create-plus-append submission,
  intermediate proposal commit or direct main/scenario write bypasses these checks.

### One durable attempt, reconciled across stores

Persist `confirmed → submitting { attemptId } → submitted { proposalNumber }` on the session.
The confirmed snapshot and a trusted submission attempt must be durable before proposal I/O.
Serialize submit/recovery per session: a concurrent request observes the live attempt/result;
it cannot create a second proposal. The enduring session/attempt/proposal association survives
merge and decline, so retrying a completed submission returns its original result. It survives
withdrawal too, which only a proposal withdrawn can have: nobody withdraws an
interview proposal ([ADR-0023](0023-change-proposal-workflow.md#permissions), note
"Nobody withdraws an interview proposal"). A clarification, no new decision. A uniqueness rule applying only to open proposals is not sufficient for this
invariant.

SQL and Git do not share a transaction. The existing `ProposalService.create` order is:
allocate a number, **insert the proposal row**, create `proposal/<n>` at the base with CAS,
write the content commit, insert operation metadata, update the cached head, then append the
`created` event. This matches ADR-0023; earlier draft descriptions saying Git precedes the
row are incorrect. Its ordinary error cleanup and generic startup reconciliation also run
between these boundaries, so interview recovery must coordinate with both rather than assume
that an intermediate row or branch will survive unchanged.

The commit may carry `C4visual-Interview: <sessionId>` and the row `originRef`, but these
are lookup hints, not proof of authorization or successful submission. Before adopting any
candidate, validate the trusted stored attempt, session ownership, confirmed snapshot, expected
base and exact planned result/tree, generated content/paths, authorization and completed
metadata. A forged pushed trailer, an unrelated branch or a mismatching tree cannot be adopted
or deleted. A missing or ambiguous trusted association requires a safe recoverable refusal,
not an unverified adoption or duplicate create.

| Durable boundary / retry | Required recovery behavior |
|---|---|
| Confirmed, no attempt | Start one serialized attempt after re-plan/consent checks |
| Intent exists, no proposal row | Resume verified owned intent or return safely to confirmation |
| Proposal row, no branch | Preserve/reconcile the trusted association with generic cleanup; resume or clean only owned partial state |
| Branch exists at base, no content commit | Verify attempt/base/ownership before CAS cleanup or completion |
| Content commit exists, metadata/head/event incomplete | Verify exact confirmed content; finish the same proposal idempotently |
| Completed SQL/grant state, response lost | Return the recorded proposal; do not create or restore propose rights |
| Original proposal later closes | Return that original completed submission through the enduring association |
| Untrusted/mismatching candidate | Refuse adoption, preserve evidence and never infer authority from trailers |

Only completed, recoverably linked submission changes the session to `submitted` and ends
its propose grant. A partial attempt is not reported as successful. Revocation/cancellation
and stale session generations must prevent further unauthorized writes, including recovery.
ADR-0017 then provides revocable read/comment access to that one open proposal.

The tests use real disposable Git and database fault
injection at the actual create boundaries (including metadata, head and event separately),
repeated recovery itself, concurrent submits, lost responses, moved main requiring confirmation,
forged markers, mismatching snapshots, revocation/expiry and retries after proposal closure.
Both recovery and ordinary reconciliation must preserve one completed proposal/content commit
or safely leave no completed submission; no cross-store atomicity is implied.

## Update 2026-11-12 (import routes)

The maintainer decided: one spreadsheet import writes **up to 500 operations as one commit or one
proposal**. This amends the 1–50 batch limit above for the import routes only, like the
interview's 200 ([Update 2026-11-08](#update-2026-11-08--confirmed-interview-submission-and-durable-recovery)).
The channel itself is [ADR-0032](0032-spreadsheet-import.md).

- **Which routes:** `previewImport` plans any number of operations, 0 included, and reports the
  count; `commitImport` and `proposeImport` submit **1–500 operations** as one all-or-nothing
  `applyOperations` batch. The server selects the limit by the route (a constant in `packages/api-contract` beside `EDIT_LIMITS`), **never by a client flag**,
  an origin string, a supplied limit or a git trailer. Every other channel keeps 1–50
  (`EDIT_LIMITS.operations`); the interview keeps its 1–200. `previewLocalImport` and
  `proposeLocalImport` ([ADR-0032 update 2026-11-14](0032-spreadsheet-import.md#update-2026-11-14-keyusers-import-their-departments-local-tools))
  are import routes with the same limits: the preview any count, the proposal 1–500, chosen by the
  route.
- **The client sends a file, not operations:** the import routes take the spreadsheet and the
  rows the Expert unticked; the server reads it and derives the operations, so the 500 never
  reaches a route that accepts operations from a client. `previewEdits`, `commitEdits`,
  `proposeOperations` over `rest` and every other route or tool that takes operations stay at 50.
- **Same checks:** the operations are `EditOperationSchema` variants (never
  `writeDepartmentText`); `EDIT_LIMITS` per field, the planned-path authorization, the "no new
  errors" gate (ADR-0021) and the `planHash` check of a direct commit apply unchanged.
  `commitImport` and `proposeImport` refuse a file that plans more than 500 operations with 413
  `payload_too_large`, its details naming the 500-operation limit (typed in `packages/api-contract`), and one that
  plans none with 422 `invalid_changes` `no-changes`, as an empty proposal or interview
  submission is; the preview shows both counts and refuses neither.
- **Preview above 500 (Update 2026-11-13):** the preview plans only 1–500 operations;
  above 500 it counts and classifies the rows but returns `plan: null` and `canSubmit: false`
  ([ADR-0032, Update 2026-11-13](0032-spreadsheet-import.md#update-2026-11-13-preview-above-the-limit-endpoint_changed)).
- **New variants:** the catalog operations the import needs (`addSystem`, `addInterface`,
  `addMasterData`, `addMasterDataGroup`, `setElementField`, `setProperty`
  `addTransactionData`, `setOrigin`, and `addSite`, `addCapability`,
  `supportCapability`) are additive variants
  under the rule above, not part of this amendment; each comes with its planner, schema tests,
  `edit.summary.<op>` in de and en and round-trip tests.
- Why: one spreadsheet is one reviewable change. With 50, a 150-system inventory takes three
  imports; splitting automatically into commits of 50 breaks "all or nothing". A server test measures 500
  operations on the CI runners.
- Alternatives: keep 50; split into commits of 50; one higher limit for every
  channel (forms and MCP do not need it, and a large MCP batch is harder to review).

## Update 2026-11-13 (syntax errors)

A clarification that changes no decision. Characters that start no token (an umlaut in an
id, `§`, `;`, a single quote) now raise their own diagnostic, **C4V-SYN-003**, instead of the
generic C4V-SYN-001 ([spec §2, §15](../reference/language-specification.md#15-diagnostics)). Before, both were
C4V-SYN-001, so the rule above covered them; it still means every syntax error:

- **`file_has_errors`:** a planner never edits a file that has a C4V-SYN-001 or a C4V-SYN-003
  error. Every planner, the rename and `writeDepartmentText` check `isSyntaxError()` from
  `packages/dsl`, which is true for both codes.
- **`invalid_text`:** `writeDepartmentText` refuses text whose result has either error; for
  C4V-SYN-003 the refusal carries the transliterated `suggestion` (`stückliste` →
  `stueckliste`) when there is one.
- A future syntax code joins `isSyntaxError()` and so these rules, without another update.

## Update 2026-11-14 (clearing catalog values)

An additive amendment, following this ADR's field rules ("`null`
removes the value", "a list replaces the old list") and
[ADR-0032](0032-spreadsheet-import.md) (the import never clears). The import's
`setElementField` and `setProperty` only set values; a later form, or the removal decision,
can now clear one through the same two variants instead of a second set of operations:

- **`setElementField`:** every scalar field but `name` and `external` takes `null` (`category`,
  `vendor`, `owner`, `level`, `url`, `description`, `protocol`, `format`, `trigger`,
  `middleware`, `key`); a list field (`sites`, `tags`, `carries`, `consumers`, `attributes`) takes the empty
  list. Both remove every statement of the field, so no repeated statement becomes the one the
  builder reads; the rest of the block keeps its formatting and comments. `name` is required by
  the grammar and `external: false` already removes the flag.
- **`setProperty`:** `value: null` removes every entry with the key, and a `properties` block
  that has no other entry. Its keys widen from the catalog shapes of `setElementField` to
  `capability:<id>`, modules `element:<system>.<module>` and the org structure `org:<id>`
  (company, legal entity, site, department; [ADR-0009](0009-first-class-domain-concepts.md)); a
  department's entry goes into its declaration block. Which files that touches the planned-path
  authorization decides, as for every variant.
- **Meaning kept:** every operation valid before reads as it did; only inputs that were refused
  before are now accepted.
- **Summaries:** `edit.summary.setElementField_<field>_removed` per clearable field and
  `edit.summary.setProperty_removed`, in de and en; the engine's summary lists `null` in
  `removed` as for every variant, an empty list stays the field's empty value.
- **The import still never clears:** the import routes refuse an operation that clears a value
  (`clearsCatalogValue` of `@c4visual/model`), behind the rule that an empty cell leaves the value.

## Update 2026-11-28 (KPI and field operations)

An additive amendment for the KPIs, reports and fields
([ADR-0040](0040-business-data-model.md)) are written through new variants under the vocabulary
rule above; each comes with its planner, schema accept and reject tests, `edit.summary.<op>` in de
and en and round-trip tests. Which ones a KeyUser may plan in the catalog decides
[ADR-0041](0041-keyuser-fields-of-department-data.md).

| Variant | Writes | KeyUser (below `expert`) |
|---|---|---|
| `addMeasure` | a `measure` in the department's block of a file under `departments/<id>/` | own department, by path |
| `addReport` | a `report` there | own department, by path |
| `setMeasureField` | one statement of a measure from a closed list: `description`, `unit`, `direction`, `target`, `aliases`, `caveat`, `question`, then the data links `from`, `aggregation`, `time`, `overTime`, `by`, `where`, `formula` | own department, by path |
| `setReportField` | one statement of a report from a closed list: `system`, `measures`, `recipients`, `trigger schedule`, `description`, `aliases` | own department, by path |
| `addField` | a `field` in a catalog or local master-data group, implicit group or transaction data | own local data by path; in the catalog only with the id, name, `description`, code list, `aliases`, `caveat`, on the department's data ([ADR-0041](0041-keyuser-fields-of-department-data.md)) |
| `setElementField` kind `field` | one statement of a field from a closed list in `ELEMENT_FIELDS` | own local data by path; in the catalog only `description`, the code list, `aliases`, `caveat`, on the department's data (ADR-0041) |
| `attributesToFields` | an object's or group's `attributes` list becomes fields in one operation | own local data by path; the catalog never (an Expert action, „Attribute in Felder umwandeln“) |
| `setGrain`, `setPartOf`, `setSnapshot` | the record structure of transaction data | own local data by path; the catalog never |

- **Department variants never write the catalog:** `addMeasure`, `addReport`, `setMeasureField` and `setReportField` plan only into the
  department's own files (ADR-0040 §2), so they are authorized on their paths without an
  exception; their references to catalog fields (`from`, path hops, `formula` operands) are
  written with `referenceText`, hop by hop and operand by operand.
- **Planned-path authorization is unchanged:** every variant is authorized on the paths its plan
  touches. A field or structure variant on a `catalog/` file is refused below `expert` unless
  ADR-0041's exception holds for every edit there; on a department's local data it is judged by
  its path alone, like every operation. The exception reads the operation's own fields, so each field variant carries which
  attributes it sets.
- **Closed lists, append only:** the field lists of `setMeasureField`, `setReportField` and
  `setElementField` kind `field` follow this ADR's field rules (`null` clears a value, a list
  replaces the old one) and only grow.
- **Promote and map carry fields:** `promoteLocal` and `mapLocal` stay the review queue's two
  variants (no new ones). A promote moves the local object's fields with it; the field keys it
  changes (`field:<dept>.<object>.<field>` → `field:<object>.<field>`, ADR-0040) are reported in
  `renamedKeys` and written as `C4visual-Renamed-Key` trailers like the object's keys. The map's
  planner has the same rule for fields.
- **Limits unchanged:** forms, the review queue and MCP 1–50; the interview 1–200; the import
  routes 1–500 ([ADR-0032](0032-spreadsheet-import.md)'s `measures` and `fields` sheets use these
  variants and never clear a value).
- **Channels:** the guided forms, the interview's draft tools (the department
  variants and ADR-0041's field variants on transport `interview`) and the import plan these
  variants; none adds a "raw DSL" path (`writeDepartmentText` stays the interview's only one and
  never reaches the catalog).

## Update 2026-11-29 (schema operations)

An additive amendment ("IT only", the Datenquellen tab) for the schemas, tables and columns
([ADR-0042](0042-physical-sources-and-dwh.md)) are written through new **catalog** variants
under the vocabulary rule above, each with its planner, schema accept
and reject tests, `edit.summary.<op>` in de and en and round-trip tests on the golden example
(formatting and comments kept, invariant 4).

| Variant | Writes | Closed list |
|---|---|---|
| `addSchema` | a `schema` block (its id, the physical schema name, `system`) in `catalog/schemas/<system>.c4v`, or in the `catalog/` file the operation names | — |
| `addTable` | a `table` in a schema block, **carrying its columns** (each with the fields of `setColumnField`), so a new table with its columns, from the import or a form, is one operation | — |
| `addColumn` | a `column` in a table | — |
| `setSchemaField` | one statement of a schema | `database`, `landing`, `dialect`, `caveat` |
| `setTableField` | one statement of a table | `holds`, `loadsFrom`, `dbt`, `kind`, `caveat` |
| `setColumnField` | one statement of a column | `key`, `datatype`, `maps`, `references`, `surrogate`, `history`, `caveat` |

- **Experts and admins only.** Every variant plans into `catalog/` (ADR-0042 §1:
  catalog only, never in a department, never `local`), so the planned-path authorization refuses
  it below `expert`; neither [ADR-0026](0026-keyuser-maintained-by.md)'s nor
  [ADR-0041](0041-keyuser-fields-of-department-data.md)'s exception covers it. There is **no
  department and no interview variant**: what the interview may draft gains nothing, so the
  `interview` transport refuses them (`INTERVIEW_OPERATION_KINDS`, derived from
  `EDIT_OPERATION_KINDS` as the summary enum, lists them as it lists every catalog variant; the
  refusal is `CATALOG_OPERATION_KINDS` holding all six with no key-user exception, see
  `operationAllowed` and `scopedOperation`), and a KeyUser proposal, a viewer and an MCP `propose`
  below `expert` get 403 (proves it; the interview payload carries no `schema:`
  key).
- **Names are cross-references:** `system`, `holds`, `loadsFrom`, `references` and every hop of
  `maps` are written with `referenceText`, as the variants write their paths, so rename and
  diff follow them (invariant 3). A physical name is the quoted display name; the variants write
  it as given and never derive an id from it beyond `suggestId` for a new declaration.
- **Closed lists, append only:** the three field lists follow this ADR's field rules (`null`
  clears a value, a list replaces the old one) and only grow.
- **Limits unchanged:** forms, the review queue and MCP 1–50; the import routes 1–500
  ([ADR-0032](0032-spreadsheet-import.md)'s `tables` sheet uses these variants and never clears a
  value); the interview plans none of them.

Following the rule "IT only", ADR-0042 §1 ("Placement",
the default file) and the update of 2026-11-28 (closed field lists, `referenceText` for paths,
one planner per variant).

## Update 2026-12-05 (value stream operations)

An additive amendment for value streams, stages and process hand-offs (spec 1.3,
[ADR-0043](0043-value-streams-and-process-hand-offs.md)): six new variants under the vocabulary
rule above, each with its planner, schema accept and reject tests, `edit.summary.<op>` in de and
en and round-trip tests (formatting and comments kept, invariant 4).

| Variant | Kind | Writes |
|---|---|---|
| `addValueStream` | catalog | a `valueStream` block with its `description` and stages in the given order, in the catalog file with the most value streams, else `catalog/value-streams.c4v` (created when missing); a stage id is unique in its stream |
| `addStage` | catalog | a `stage` in a value stream, before a given stage of that stream (`before`), else after its last stage |
| `setProcessStage` | department | the process's one `stage <stream>.<stage>` line of that value stream, replaced in place, inserted after `description`, `category`, `bpmn` and `capabilities`, or removed (`stage: null`); a second line of the same stream goes |
| `addFollowUp` | department | the follow-up in the process's `triggers` (its first statement, else a new one), and out of its `notTriggers` |
| `removeFollowUp` | department | the follow-up out of every `triggers` of the process (a statement left empty goes) |
| `declineHandOff` | department | the follow-up in the process's `notTriggers`, and out of its `triggers` (ADR-0043 §5) |

- **Authorization is the planned path** ([ADR-0021](0021-one-write-path.md)): `addValueStream` and
  `addStage` plan into `catalog/` and are in `CATALOG_OPERATION_KINDS`, so a KeyUser, a viewer and
  an MCP `propose` below `expert` get 403; no key-user exception covers them. The four process
  variants plan into the process's department file only (a process declared elsewhere is
  `not_department_owned`), so a KeyUser proposes them for the own department's processes, and is
  refused on another department's. The follow-up may be any department's process: it is only
  named, its file is never touched.
- **Idempotent process variants:** the four process variants change nothing when the file says so
  already; `addValueStream` and `addStage` declare something new each time, as every `add*`.
- **Names are cross-references:** the stage and the follow-up are written with `referenceText`,
  so rename and diff follow them (invariant 3); renaming a stream, a stage or a process stays F2.
- **In the interview** (since [ADR-0017](0017-interview-assistant.md)'s update of 2026-12-06):
  `HAND_OFF_OPERATION_KINDS` lists the four process variants; the interview's `draft_operations`
  and its correction route accept them for the own department's processes, the follow-up an
  existing process of any department, named read-only. The two catalog variants stay refused as
  every catalog operation.
- **Limits unchanged:** forms, the review queue and MCP 1–50; the import routes plan none of
  them.

## Update 2026-12-06 (deleting a process)

An additive amendment (issue #264; the owner's decision of 2026-12-06: delete ships first,
archiving follows as `lifecycle end_of_life`): one new department variant under the vocabulary
rule above, with its planner, schema accept and reject tests, `edit.summary.removeProcess` (and
`_references`) in de and en and round-trip tests (formatting and comments kept, invariant 4).

| Variant | Kind | Writes |
|---|---|---|
| `removeProcess` | department | removes the process declaration with its steps, lanes, statements, its doc comment and one adjacent blank line (every copy of a duplicate); deletes the `.bpmn` file it names when the workspace has it and no other process names it; with `removeReferences: true` also takes the process out of the `triggers` and `notTriggers` of the other processes in its department's folder (a statement left empty goes) |

- **Authorization is the planned path** ([ADR-0021](0021-one-write-path.md)): the plan touches the
  process's department file, the department's other files when references go along, and the
  diagram's path, so a KeyUser proposes the delete of the own department's processes and is
  refused on another department's; Experts and admins also commit it. A diagram outside the
  department's folder makes the plan an Expert's.
- **References break, the gate decides:** another department's `triggers` and `notTriggers` stay
  as written and become C4V-REF-001, so the "no new errors" gate refuses the delete until that
  department has removed them; the process page's dialog lists them with their department. The
  own department's go along only when asked (`removeReferences`), so a delete never changes a
  reference silently. Spec 1.3 has no other reference to a process: a KPI or a report names data
  and systems; the process's own `capabilities` and `stage` lines go with it.
- **The diagram:** `dsl` reads no workspace listing, so `engine` passes the workspace's paths as
  the planner hint `workspacePaths`; without the hint (a language server that sees only `.c4v`
  files) the planner deletes no file. A path that is not a safe workspace path to a `.bpmn` file
  is never deleted. A generated and a drawn diagram are deleted alike: the preview and the review
  list the drawn one as a deleted file, so the reviewer sees it before the merge.
- **Not idempotent:** a second plan is `not_found`, as `removeDeclaration`.
- **Not in the interview:** the interview's vocabulary leaves `removeProcess` out
  ([ADR-0017](0017-interview-assistant.md) offers no delete); its draft route refuses it.
- **The editor's refactoring:** the language server offers it as a `refactor` code action on a
  process's header line, with `removeReferences` and, for a client that deletes files, the
  diagram as a `DeleteFile` with `ignoreIfNotExists`.

## Update 2026-12-06 (archiving and restoring a process)

An additive amendment (issue #272; the owner's decision of 2026-12-06: an archived process is
`lifecycle "end_of_life"`, [ADR-0009](0009-first-class-domain-concepts.md#update-2026-12-06-lifecycle-of-a-process)):
two new department variants under the vocabulary rule above, with their planners, schema accept
and reject tests, `edit.summary.archiveProcess` and `edit.summary.restoreProcess` in de and en and
round-trip tests (formatting and comments kept, invariant 4).

| Variant | Kind | Writes |
|---|---|---|
| `archiveProcess` | department | the process's `properties` entry `lifecycle "end_of_life"`: the first `lifecycle` entry's value replaced, else an entry added to its first `properties` block, else a `properties` block after its statements (before lanes and steps), as `setProperty` writes it |
| `restoreProcess` | department | when the process's first `lifecycle` entry says `end_of_life`, removes every `lifecycle` entry and a `properties` block left empty; any other process is left as it is; `lifecycle_until` stays |

- **Dedicated variants, not `setProperty`:** `setProperty` addresses catalog-shaped keys
  (`propertyTargetKind`) and is a catalog operation; a process is a department's, and
  archiving says what it means in the summary, the audit and the review.
- **Authorization is the planned path** ([ADR-0021](0021-one-write-path.md)): both plan the
  process's department file only, so a KeyUser proposes them for the own department's processes
  and is refused on another department's (403 `department`); Experts and admins also commit them.
- **Idempotent:** archiving an archived process and restoring an active one plan no edit.
- **The gate:** archiving adds no error. An active process that still `triggers` the archived
  one gets C4V-VS-009, a warning the preview lists among the introduced findings; restoring
  resolves it.
- **Not in the interview:** like `removeProcess`, both are the process page's and the editor's;
  the interview's vocabulary leaves them out and its draft route refuses them.
- **The UI:** the process page's „Bearbeiten“ menu has „Prozess archivieren“ beside „Prozess
  löschen“ („Prozess wiederherstellen“ on an archived process); the process list's filter
  „Archiviert“ lists the archived processes, each with „Wiederherstellen“.

## Update 2026-12-12 (AI drafts from a report's idea)

An additive amendment (#399, owner's decision of 2026-12-12): a draft change proposal from an idea
of a value stream's AI review report
([ADR-0045](0045-value-stream-ai-review-report.md#update-2026-12-12--from-an-idea-to-a-draft-proposal))
is a new channel of operation proposals with origin `ai` ([ADR-0021](0021-one-write-path.md)). No
new variant.

- **A fixed subset:** the AI answers only `setProcessStage`, `addStage`, `addFollowUp`,
  `removeFollowUp`, `declineHandOff` and the step-link operations of the BPMN panel (`linkStep`,
  `setLanePerformer`, `removeStep`): `VALUE_STREAM_DRAFT_OPERATIONS` in `packages/api-contract`.
  One operation outside it refuses the whole draft; so does one whose `process` or value stream is
  none of the report context's keys, and a `removeStep` on a process without a BPMN diagram
  (owner, 2026-12-12: without a drawing it deletes the step itself, not only its links).
- **Planned path, as every channel:** the operations are planned with `planEdits` on `main`'s head
  and gated; the proposal is `proposeOperations` with the Expert as principal, so the paths are
  authorized and the operations and their summaries stored with the proposal
  (`proposal_operations`), as for a form's „Als Vorschlag senden“.

## Update 2026-12-12 (the review status of a process)

An additive amendment (story #402; the well-known property `review_status` of
[ADR-0009](0009-first-class-domain-concepts.md#update-2026-12-12-review-status-of-a-process)):
one new department variant and one optional field, under the vocabulary rule above, with the
planner, schema accept and reject tests, `edit.summary.setProcessReviewStatus` (and `_removed`)
in de and en and round-trip tests.

| Variant | Kind | Writes |
|---|---|---|
| `setProcessReviewStatus` | department | `{ process, status }`: the process's `properties` entry `review_status` set to `draft`, `in_review`, `approved` or `rework` (the first entry's value replaced, else an entry added to its first `properties` block, else a `properties` block after its statements, as `archiveProcess` writes it), or with `status: null` every entry removed and a `properties` block left empty |
| `addProcess` (field) | department | the optional `reviewStatus`: `properties { review_status "…" }` in the new declaration, before its steps |

- **Refused on an archived process** (`lifecycle "end_of_life"`): the new failure reason
  `archived_process` (`{ process }`); restore the process first.
- **Refused by the status route with an own scale** (`propertyScale review_status`): the failure
  reason `own_review_scale` (#424), so no built-in value lands outside the workspace's scale.
- **Authorization is the planned path:** the process's department file only, so a KeyUser
  proposes it for the own department's processes and is refused on another department's.
- **Committed directly:** this one operation is the exception of
  [ADR-0046](0046-keyusers-commit-process-review-status.md): Experts, admins and the department's
  KeyUsers commit it over the route `setProcessReviewStatus` without a proposal. The route plans
  exactly this operation itself and asks `authorizeChange` with the `reviewStatus` exception. A
  batch of operations, this one included, keeps the rules above.
- **Idempotent:** the same status plans no edit.
- **The interview:** every process it creates gets `reviewStatus: "draft"`; it may draft the
  operation for its own department's processes with `draft` or `in_review`, never `approved`,
  `rework` or a removal ([ADR-0017](0017-interview-assistant.md#update-2026-12-12--review-status)).
- **The UI:** the status chip in the process page's header (four values and „Status entfernen“),
  „Rückgängig“ for 10 seconds; the process list's status column and filter.

## Update 2026-12-23 (a step's called process)

An additive amendment (#488; the statement `calls` of
[ADR-0048](0048-a-step-calls-a-process.md), spec 1.5): one optional field on an existing variant and
one more reference that `removeProcess` clears, with schema accept and reject tests,
`edit.summary.linkStep_calls` and `edit.summary.linkStep_calls_removed` in de and en and round-trip
tests (formatting and comments kept, invariant 4). No new variant.

| Variant | Kind | Writes |
|---|---|---|
| `linkStep` (field) | department | the optional `calls`: a process key sets the step's `calls` (the first statement's target replaced unless it names the process already, else a statement after `role`), `null` removes every `calls` of the step, an absent field changes nothing |
| `removeProcess` | department | with `removeReferences: true` also removes the `calls` that name the process from the steps in its department's folder; the step stays, also without a statement left |

- **Authorization is the planned path** ([ADR-0021](0021-one-write-path.md)): the plan touches the
  calling process's department file only. A KeyUser proposes it for the steps of the own
  department's processes and may name any department's process, which stays unchanged; another
  department's step is refused (403 `department`). Experts and admins also commit it.
- **Refused:** an unknown process (`not_found`) and another kind of element (`wrong_kind`). The
  step's own process, a loop and an archived process are not refused: ADR-0048 makes them
  findings (warnings), so one department's call never blocks another's save.
- **References break, the gate decides:** another department's `calls` stay when the process they
  name is deleted and become C4V-REF-001, as its `triggers` do. This replaces the sentence of
  [Update 2026-12-06](#update-2026-12-06-deleting-a-process) that spec 1.3 has no other reference
  to a process.
- **Not in the interview:** the interview neither asks about linked processes nor writes the link;
  that would change its data notice ([ADR-0017](0017-interview-assistant.md)) and needs a decision of
  its own. Its tools use their own form of `linkStep` without the field (`InterviewLinkStepSchema`);
  a participant's correction, a replayed intent and a batch that carries it are refused
  (`outside_interview`), and so is free text that declares a step with `calls`. A `calls` that
  `main` already has stays unless the step itself is removed (below).
- **Not in a report's draft:** a `linkStep` with `calls`, set or `null`, refuses the whole draft from
  a value stream report's idea ([ADR-0045](0045-value-stream-ai-review-report.md)) with
  `operation_not_allowed`. The answer's JSON schema does not have the field; the instructions say
  that `linkStep` cannot change the link (#497).
- **`removeStep` is the exception:** it removes the step's whole DSL declaration, its `calls` with
  the other links, also in the interview and in an idea's draft (there only on a process with a BPMN
  diagram). It never writes a link, and the removed line stands in the proposal's diff, which an
  Expert reviews.
- **The summary** says that a step is linked to a process or that the link is removed, also when
  the same operation sets the step's system.
- **MCP:** `propose_change` takes files, not operations. DSL text with `calls` passes the same path
  check and the same gate.

## Update 2026-12-27 (documents)

Within this ADR's scope, for [ADR-0049](0049-documents-belong-to-processes-and-steps.md) (#562):

- **Four variants.** `addDocument` (`department?`, `name`, `id?`, `kind`, exactly one of `file` and `url`,
  `describes?`), `renameDocument`, `setDocumentField` (exactly one of `kind`, `file`, `url`, `describes`; `file` and
  `url` replace each other) and `removeDocument`. A target is `{ target, step? }`.
- **The text is no field of the operation.** It comes as an extra change at `file`, so the declaration and the text
  are one commit or proposal. Without it the gate reports the missing text.
- **Where a new document goes:** directly after the process its first target names, in the catalog after the system or
  interface. Without a target before the first declaration of the department's block, in the catalog before the first
  declaration of the first file that declares a system. Always into an existing file. So proposals for different
  processes, and one for the whole department, merge one after the other.
- **A planner may delete a Markdown file:** with the last document that names it, also when `url` takes the place of
  `file`. The engine keeps the texts beside the files, since a `FileSet` never holds one.
- **`removeStep` and `removeProcess` take the `describes` lines along** that they would leave behind. The planner learns
  the drawn tasks as a hint: a step that is still drawn keeps its lines, and so does one whose drawing cannot be
  read. `removeStep` also takes them for a drawn task that never had a `step` and has left the drawing.
- **The answer.** Both operations take `keepDocuments` and `removeDocuments`, lists of document keys. A document that
  loses its last line and is in neither list refuses the operation with the new reason `documents_unanswered`
  (`{ documents }`). In both lists it stays. An answer for a document that keeps a line changes nothing.
- **Where nobody can be asked** the answer is "it stays", written into the operation so that the summary and the review
  name the document: the engine does it for the interview, whose intent stores it, and the language server for
  „Prozess löschen“. The AI sends no answer: `InterviewRemoveStepSchema` has none, and a draft from a report's idea
  that carries one is refused. Its `removeStep` leaves the task drawn, so the line stays.
- **The interview does not use the document operations yet** (0.6.2), and its free text declares no document.
- **The `planHash` covers what a deleted file held.** So an Expert confirms again when a text or a diagram that goes was
  changed since the preview. A plan without a deletion has the hash it had.

- **Nor is a text overwritten unasked** (#568). The `planHash` also covers what the text held that an extra change
  replaces, so an Expert confirms again when it changed since the preview. A proposal from operations is refused with
  `ref_changed` when such a text changed on the target since its `base`. A change of a text alone is no operation: it goes as
  a change set on the version it was read from.

Stored operations, proposals and drafts keep their meaning: every field is optional, and a workspace without
documents plans as before.

## Update 2026-12-27 (settings)

Update 2026-12-27 ([ADR-0050](0050-missing-instruction-warning-follows-the-department.md), #604): the page
Administration · Arbeitsanweisungen changes `workInstructionWarnings` in `c4visual.json`. It is a form, but its
change is no variant of the vocabulary.

- **How:** a route of its own takes the choices. `setInstructionWarnings` in `packages/engine` plans the text
  edit, beside the code that reads the settings. The rest of the file stays as it is written.
- **Why:** the vocabulary is about declarations, which `packages/dsl` finds in the linked `.c4v` files. The
  settings are JSON. A variant would also reach the routes for KeyUsers and Experts, and could never be
  removed.
- **Before:** every change a form makes was one of the variants, and no form changed a setting.
- What the two have in common is ADR-0021: authorization, the gate, compare-and-swap and the audit.

## Update 2026-12-27 (texts)

Update 2026-12-27 (#623): there is no operation for a document's text. A change of the text alone goes as a change set
through `commitChanges`, `createProposal` or `commitToProposal`, and one that comes with a changed declaration goes with
its operations as `extraChanges`: an operation edits a declaration, and this one would change none. For the person and
the audit log both are one save: the origin is `form`, which `commitChanges` takes for texts of documents alone, a
request sent again finds the proposal it made, and the same queries are read anew.

## Update 2026-12-28 (documents in the interview)

Within this ADR's scope, for the interview from documents
([ADR-0017](0017-interview-assistant.md#update-2026-12-28--a-process-from-instructions), #579):

- **One operation is open there:** `setDocumentField` with `describes` and no other field, on a document whose text the
  interview read, for processes of its own department and their steps. `addDocument`, `renameDocument`, `removeDocument`, the
  fields `kind`, `file` and `url`, any other document and any other target are refused with `outside_interview`, and so are a
  document declared or changed in free text and any other operation that names a document, such as `setDescription`. Every other interview has no document operation, as before.
- **It only adds.** The interview keeps its own places apart from the lines `main` has, and the operation is made of both with every
  plan. So a line somebody else adds or removes meanwhile stays theirs; it goes only with a step the draft itself removes, as in every
  form. A confirmed operation that would take away a line of `main` or bring one back is refused and planned again.
- **They are planned last,** one per document, after every operation on processes. So the order in which the assistant sends
  them does not matter, and a redrawn process keeps its documents. A line whose step or process the draft no longer has is
  dropped before planning and named in an open point of the kind `document`; one just asked for is refused instead.
- **The provider's tool is `link_document`,** not the operation: `draft_operations` still knows no document operation.

## Update 2026-12-28 (who answers for a process)

This extends the vocabulary (story #727): `setProperty` also addresses a process, `process:<id>`, and there it sets one key only, `business_owner`
([ADR-0009](0009-first-class-domain-concepts.md#update-2026-12-28-who-answers-for-a-process)); `null` removes it.

- **One key, a closed list** (`PROCESS_PROPERTIES`). The `lifecycle` and the `review_status` of a process have operations of their own, with rules
  that count and record them (`archiveProcess`, `setProcessReviewStatus`, [ADR-0046](0046-keyusers-commit-process-review-status.md)). Over
  `setProperty` they would be a way around these. The schema refuses every other key, and so does the planner (`wrong_kind`).
- **As the other operations on a process** it edits the file of its own department only (`not_department_owned`). An archived process is not refused:
  nothing reads the value there, the app does not offer it, and somebody may have to take a name out.
- **Who may:** by path, as every operation. A KeyUser proposes it for the processes of the own department; there is no exception to the write path.
- **The interview and AI drafts do not get it:** `setProperty` stays a catalog operation, which neither may send.

## Update 2026-12-31 (what stood there before)

Update 2026-12-31 (#1047; the owner's decision of 2026-12-31): a direct commit, also of a spreadsheet import, compares what the
overwritten files held before as well as what they become. Until then an Expert who set a value that a colleague had set since the
preview got the very same file, so the commit landed and took the colleague's value back unasked. Now it answers `ref_changed` with the new preview; nothing else is refused more often.

The hash of a direct commit is the server's own (`commitHashOf`), on top of the engine's `planHash`. What is stored
for longer keeps the engine's, unchanged: the plans of interviews and of drafts from a report's idea, which are planned again on their base and
have to give the hash they were stored with. A proposal is still the re-plan on the current head, which its reviewer sees.

## Consequences

- One contract for every UI-driven change: new features add variants instead of new shapes.
  Every variant needs a planner, a schema with accept and reject tests, an `edit.summary.<op>`
  message in de and en and round-trip tests (`packages/dsl` CLAUDE.md, edit API invariants).
- Authorization, the gate and the trailers come from ADR-0021 unchanged; operations add no
  second permission model.
- The interview does not lose an answer that no operation covers yet, but its free-text parts
  skip the planners' semantic checks (ids, ownership, references) and rely on the compiler, the
  gate and the Expert's review. Two schemas (`EditOperationSchema`, `InterviewOperationSchema`)
  keep the fallback away from every other channel.
- An Expert has to confirm a preview again whenever a commit since the preview changed one of the
  planned files, also when the result is the same file; commits to other files do not
  matter. That is intended.
- Promote and map keep history, comments and diffs traceable across the key change through
  `C4visual-Renamed-Key`.
- The root `CLAUDE.md` dependency table lets `mcp` depend on `api-contract`.
- Stored operations are app data: a backup must include them (ADR-0023), and losing them loses
  only the summaries, never architecture facts.

## Alternatives considered

- **Raw text or DSL fragments from forms and AI** (ADR-0013's first draft): no stable contract to
  validate, authorize or summarize, and AI output could contain anything. Kept only as the
  interview's bounded, marked fallback.
- **No free text at all** (this ADR as first proposed): the interview would have to drop
  everything no operation covers yet, and the person's answer would be lost.
- **Free text in any file the interview may touch** (the catalog through
  [ADR-0026](0026-keyuser-maintained-by.md), other departments): an interview would change shared
  content without any planner's checks.
- **An open, extensible operation registry:** flexible, but schemas, messages and tests could no
  longer be checked for completeness.
- **Planners in the server or the web app:** two implementations of the CST rules; `dsl` owns the
  syntax tree and is isomorphic, so the browser and the server run the same planner.
- **Authorize on the operation's department:** a plan can touch other files (a promote writes a
  catalog file); paths are what the write path checks for every channel.
- **Commit the client's previewed text edits:** the head may have moved and the client is not
  trusted.
- **Commit whatever the re-plan gives:** the Expert would commit something they did not preview.
- **Keep only the git result, or put the operations into commit messages:** loses the intent and
  the plain-language summaries, or keeps them unstructured and unqueryable.
- **A second copy of the schemas in `mcp`:** the copies drift; one source in `api-contract`.
- **Infer renamed keys by diffing models:** ambiguous; the planner knows what it renamed.
