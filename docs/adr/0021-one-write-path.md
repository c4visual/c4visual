# ADR-0021: One write path for every channel

- **Status:** Accepted
- **Date:** 2026-11-05
- **Extends:** [ADR-0004](0004-app-managed-git-repository.md) (commit granularity, trailers, the
  write gate) and [ADR-0008](0008-roles-department-scope-oidc.md) (`authorizeChange`,
  transport-bound grants). Builds on [ADR-0007](0007-editing-dsl-and-guided-forms.md),
  [ADR-0013](0013-mcp-server-and-ai-assistance.md) ("only proposals without new errors") and
  [ADR-0017](0017-interview-assistant.md) (interview invitations).
- **Updated:** 2026-11-07, the gate of a proposal refresh (a clarification; see
  [Update 2026-11-07](#update-2026-11-07)); 2026-11-08, the gate names the hint params it ignores
  (a clarification; see [Update 2026-11-08](#update-2026-11-08)); 2026-11-12, moves a client
  recorded (see [Update 2026-11-12](#update-2026-11-12)); 2026-11-12, a trailer records those
  moves for the review and the merge (see
  [Update 2026-11-12 (merge gate)](#update-2026-11-12-merge-gate)); 2026-11-12, the gate of a
  scenario refresh from `main` and the origin `scenario` (see
  [Update 2026-11-12 (scenario refresh)](#update-2026-11-12-scenario-refresh)); 2026-11-12, the
  spreadsheet import joins the channels ([ADR-0032](0032-spreadsheet-import.md); see
  [Update 2026-11-12 (import channel)](#update-2026-11-12-import-channel)); 2026-11-14, the head
  side of a refresh maps no renamed keys (a clarification; see
  [Update 2026-11-14 (refresh renames)](#update-2026-11-14-refresh-renames)); 2026-12-24, a
  workflow's role floors stay beside `authorizeChange` (a clarification; see
  [Update 2026-12-24](#update-2026-12-24-role-floors-of-a-workflow)) and the section
  [Current decision](#current-decision); 2026-12-26, Markdown files
  ([ADR-0049](0049-documents-belong-to-processes-and-steps.md); see
  [Update 2026-12-26](#update-2026-12-26-markdown-files)); 2026-12-27, a floor for admins
  ([ADR-0050](0050-missing-instruction-warning-follows-the-department.md); see
  [Update 2026-12-27](#update-2026-12-27-a-floor-for-admins)); 2026-12-27, a KeyUser merges a proposal that holds
  nothing but documents of the own department ([ADR-0051](0051-departments-approve-their-own-documents.md); see
  [Update 2026-12-27](#update-2026-12-27-documents-of-a-department))
- **Exception:** [ADR-0035](0035-read-only-demo-refs.md#not-a-write-channel): the load of the read-only demo refs `refs/demo/*` writes the image's demo layer outside
  these channels; no channel writes a demo ref.
- **Amended:** 2026-12-12 by [ADR-0046](0046-keyusers-commit-process-review-status.md): a KeyUser
  commits the review status of the own department's processes directly; `authorizeChange` allows
  that one `commit` (see [Update 2026-12-12 (review status)](#update-2026-12-12-review-status)).

## Current decision

What holds after the update of 2026-12-27, in short; the sections named are the detail and the record.
Rewrite it with every update ([the ADR rule](README.md)).

- **One change shape:** every channel (uploads, the DSL editor, forms and review actions, the modeler,
  proposals, MCP, git push, the interview, the spreadsheet import, AI drafts) writes `FileChanges`, one
  commit per save with compare-and-swap. Workspace files are `c4visual.json`, `.c4v`, `.bpmn` and, from
  spec 1.6, `.md` below `departments/<id>/` and `catalog/`
  ([Update 2026-12-26](#update-2026-12-26-markdown-files)). A moved ref is 409 `ref_changed`; edit operations are
  re-planned and land only as previewed.
- **Who writes where:** Experts and admins commit to `main` and `scenario/*`; KeyUsers propose, except
  the review status of their own processes ([ADR-0046](0046-keyusers-commit-process-review-status.md)).
  Experts and admins merge proposals; a KeyUser merges one that changes nothing but documents of the own
  department ([ADR-0051](0051-departments-approve-their-own-documents.md));
  AI and MCP always propose.
- **The "no new errors" gate:** errors the write introduces refuse it (422 `compile_errors`), inherited
  ones never do, and nobody overrides it. Findings are compared without their range, the hint params and
  the param `cycle`, after mapping renamed keys and moved paths. A refresh refuses only errors new
  against both heads; a push to a proposal branch may carry errors, its merge may not.
- **Transport and origin:** the server derives the transport from the endpoint and sets the origins a
  client may not send; trailers record the origin, renamed keys, the proposal and moved paths, and only
  those of commits the app wrote (`app_commits`) are trusted.
- **One authorization function:** every write route, MCP tool, git hook and the interview asks
  `authorizeChange`. Its exceptions are [ADR-0026](0026-keyuser-maintained-by.md),
  [ADR-0041](0041-keyuser-fields-of-department-data.md), ADR-0046 and ADR-0051. A workflow's floor beside it only
  narrows: "Experts and admins only" goes through `requireReviewer`, "REST only" through
  `requireRest`; the other floors stay with their step and are listed in
  [Update 2026-12-24](#update-2026-12-24-role-floors-of-a-workflow), the one for admins in
  [Update 2026-12-27](#update-2026-12-27-a-floor-for-admins).
- **One audit port** records every ref update, 365 days by default.

## Context

Eight channels change the workspace: uploads, the DSL editor, guided forms and
review actions, the BPMN modeler, change proposals, MCP `propose_change`, git push over smart HTTP
and the interview assistant. [ADR-0004](0004-app-managed-git-repository.md),
[ADR-0007](0007-editing-dsl-and-guided-forms.md) and [ADR-0008](0008-roles-department-scope-oidc.md)
say who may commit and where. They do not say:

- how many commits a save makes, and against which base;
- what the validation gate does when `main` already has errors (uploads that refuse any error mean that
  one inherited error blocks every upload);
- how a renamed element stays traceable (invariant 3);
- how a role-less interview invitee ([ADR-0017](0017-interview-assistant.md)) passes the central
  route hook, which refuses users without a role;
- where writes are recorded.

If every channel answers these questions itself, the checks drift apart and the weakest channel
decides what reaches `main`.

## Decision

### One change shape, one commit per save

- **`FileChanges { upsert: [{ path, content }], delete: [path] }`** is the only shape in which any
  channel changes workspace files. Its schema (`FileChangesSchema`, `packages/api-contract`)
  allows workspace files only (`c4visual.json`, `*.c4v`, `*.bpmn`; from spec 1.6 also `*.md` below
  `departments/<id>/` and `catalog/`, [Update 2026-12-26](#update-2026-12-26-markdown-files)), safe paths, each path once,
  at least one change, and the upload size limits. A file move is a delete plus an upsert. Edit
  operations ([ADR-0022](0022-semantic-edit-operations.md)) and the modeler ([ADR-0025](0025-bpmn-modeler-saves.md)) produce `FileChanges` too.
- **Each save is one commit** on the edited ref, authored by the user (AI: "C4visual AI on behalf of
  <user>", [ADR-0013](0013-mcp-server-and-ai-assistance.md)). Every commit is a **compare-and-swap**
  (`update-ref <ref> <new> <base>`); which base it checks depends on what the client sends:
  - **Saves that send `FileChanges`** (editor, modeler, upload, git push): the client sends the
    base commit it loaded, and the server writes with compare-and-swap on that base. If the ref
    has moved, the save is refused with 409 `ref_changed` and the client reloads; the server
    never moves `FileChanges` onto a newer head by itself.
  - **Edit-operation routes** (forms, review actions; [ADR-0022](0022-semantic-edit-operations.md)):
    the server re-plans the operations on the current head. A direct commit lands only if its plan
    hash equals the one the user previewed, else it is refused with 409 `ref_changed` and a new
    preview; the compare-and-swap then runs on the head the re-plan used ("commit what you
    previewed").
- The server is stateless between preview and save and checks everything again at commit time.

### Who writes where

- **Experts and admins write `main` and `scenario/*` directly**, through the editor, forms, the
  modeler, uploads and git push ([ADR-0008](0008-roles-department-scope-oidc.md), overview §6).
  Every Expert save dialog also offers **"Als Vorschlag speichern"** (en: "Save as proposal"), which
  creates a proposal instead.
- **KeyUsers always propose**, in every channel, within their departments' paths
  ([ADR-0008](0008-roles-department-scope-oidc.md)).
- **AI and MCP always propose** (invariant 10, [ADR-0013](0013-mcp-server-and-ai-assistance.md)):
  `propose_change` and the interview never write directly to `main` or a scenario, also not with an
  Expert's token. Their result is committed to a proposal branch, and an Expert merges it (clarified
  by the maintainer).
- **Interview proposals get a light review**: the department
  head confirms the summary at the end of the interview, and the Expert sees one proposal with a
  plain-language summary and merges it with one click. (still one decision by one Expert, no second approval.) The interview side is
  [ADR-0017](0017-interview-assistant.md).
- Proposal branches are written only by the proposal service
  ([ADR-0023](0023-change-proposal-workflow.md)).
- An admin switch **"protect main"** (Experts propose too, four-eyes) is backlog.

### The "no new errors" gate

- A write compiles the result and compares it with the base through **`diagnosticsDelta(before,
  after, { renamedKeys, movedPaths })`** (`packages/model`). Findings are compared as multisets by
  **code, severity, target, params (canonical JSON) and file; source ranges and hint params are
  ignored**, so editing above a finding does not make it new. Hint params only add a hint that no
  message interpolates, such as `suggestion` (the closest name in scope, which a rename or an
  added element shifts), `manualInterfaces` (C4V-PR-003), `prefix` (C4V-REF-001,
  [Update 2026-11-14](#update-2026-11-14)) and `named` (C4V-REF-002,
  [Update 2026-11-14 (wrong-kind references)](#update-2026-11-14-wrong-kind-references),
  [Update 2026-11-14 (promote and map)](#update-2026-11-14-promote-and-map)); they are listed in `HINT_PARAMS`
  (`packages/model/src/diagnostics-delta.ts`) and never make a finding new or resolve one. The
  `cycle` of a cycle finding is not compared either
  ([Update 2026-12-02 (cycle findings)](#update-2026-12-02-cycle-findings)).
- Before comparing, the base findings are mapped through the change's **`renamedKeys`** (target
  and key params) and **moved paths** (a deleted path paired with an upserted path of identical
  content, plus the moves a client recorded: [Update 2026-11-12](#update-2026-11-12)), so a rename
  or a move does not turn an inherited finding into a new one. A finding
  that concerns a renamed key is compared without its file, so a rename that also moves the
  declaration to another file (a promote) keeps the element's own findings inherited.
- The write is refused with 422 `compile_errors` (`details.introduced`) if it introduces an
  error. Inherited errors do not block; new warnings and infos are shown and do not block.
- **The gate covers:** uploads (in place of "no errors at all"), editor saves, form commits,
  proposal create, append and merge (against the target head), proposal refresh (below), git pushes
  to `main` and `scenario/*`, and MCP `propose_change`. The interview's submit is a proposal create
  ([ADR-0022](0022-semantic-edit-operations.md) `proposeOperations`) and passes the same gate.
- **Proposal refresh** ([ADR-0023](0023-change-proposal-workflow.md)): an error blocks
  (`compile_errors`) only when it is introduced against the proposal head and against the target
  head; the target's own findings come in with the refresh. A **scenario refresh** from `main`
  is judged the same way
  ([Update 2026-11-12 (scenario refresh)](#update-2026-11-12-scenario-refresh)).
- **There is no override**, for any role.
- **Pushes to proposal branches may carry errors** (work in progress from a git client); the
  merge refuses them.
- A rename typed by hand in the editor and a git push carry no `renamedKeys`; findings on the
  renamed elements then count as introduced. The push report says to use the rename refactoring
  (F2) or to split the change.

### Transport and origin: two separate words

- **Transport** (`rest | mcp | git | interview`) says how the request reached the server. The
  server derives it from the endpoint; **a client never sends it**. It is part of the principal
  and of every authorization decision.
- **Origin** says what produced the change. It comes from **one `ORIGINS` list** in
  `packages/api-contract`: `upload`, `editor`, `form`, `bpmn`, `review`, `merge`, `mcp`, `git`,
  `interview`, `import` (the spreadsheet import, [ADR-0032](0032-spreadsheet-import.md); see
  [Update 2026-11-12 (import channel)](#update-2026-11-12-import-channel)), `ai` (a draft change
  proposal from a value stream report's idea, see
  [Update 2026-12-12 (AI drafts)](#update-2026-12-12-ai-drafts)). Clients may send only `CLIENT_ORIGINS` (`editor`, `form`, `bpmn`, `review`,
  `upload`); the server sets the others. The origin is written to the `C4visual-Origin` trailer,
  the audit event and the proposal.
- **Commit trailers** (git trailer format, at the end of the message) on the commits the app
  writes:
  - `C4visual-Origin: <origin>` on every commit;
  - `C4visual-Renamed-Key: <from> -> <to>` once per renamed element key, so diffs, comments and
    permissions can follow the rename;
  - `C4visual-Proposal: <n>` on the merge commit of proposal `n`
    ([ADR-0023](0023-change-proposal-workflow.md));
  - `C4visual-Moved-Path: <from> -> <to>` once per move a client recorded for the save
    (`movedPaths`), so the review and the merge of a proposal map them too
    ([Update 2026-11-12 (merge gate)](#update-2026-11-12-merge-gate)).

### One authorization function

- **`authorizeChange(principal, { action, target, paths, transport })`** decides every read and
  write of workspace content. `action` is `read | propose | commit | merge`, `target` the ref,
  `paths` the changed paths. It answers allowed, or refused with a reason (`role`, `department`,
  `token-scope`, `ref`, `path`, `transport`).
- **A principal** carries a role or none, departments, token scopes
  ([ADR-0024](0024-api-tokens-and-git-access.md); a session has all
  scopes) and **transport-bound grants**. The server builds it from the authenticated request and
  the transport.
- **Rules:**
  - `read`: viewer and up, every ref ([ADR-0008](0008-roles-department-scope-oidc.md)).
  - `propose` to `main` or `scenario/*`: keyusers on paths of their departments, experts and admins
    on any workspace path.
  - `commit` to `main` or `scenario/*`: experts and admins, over `rest` or `git` only.
  - `merge` of a proposal into `main` or `scenario/*`: experts and admins, over `rest`; a KeyUser's session when the
    server found nothing but documents of the own department in it
    ([ADR-0051](0051-departments-approve-their-own-documents.md)).
  - Token scopes cap these rights: effective rights = the role's rights ∩ the token's scopes ∩ the
    transport rules ([ADR-0024](0024-api-tokens-and-git-access.md)).
  - Paths go through the safe-path check; a path outside the workspace is refused for everyone.
  - Exceptions need their own ADR (e.g. [ADR-0026](0026-keyuser-maintained-by.md),
    `maintainedBy`, and [ADR-0041](0041-keyuser-fields-of-department-data.md), the fields of a
    department's data).
- **[ADR-0017](0017-interview-assistant.md) invitations** become a grant of `read` and `propose` on
  one department's `departments/<id>/**`, over the `interview` transport only, until the interview
  is submitted, cancelled or expired.
- Every write route, MCP tool, git hook and the interview call `authorizeChange`; no channel allows
  what it refuses. A workflow step may have a floor of its own beside it
  ([Update 2026-12-24](#update-2026-12-24-role-floors-of-a-workflow)).
  `authorizeMcp` delegates to it.

### Grant-only principals and the route hook

- The central access hook keeps refusing principals without a role. **Routes flagged
  `grantAware`** in their descriptor also admit a `role: null` principal that holds a grant
  matching the route; the handler then calls `authorizeChange` for the concrete action and target.
- Every other route still refuses them with 403. A principal with a role is checked against the
  route's role as before.

### One audit port

- **Every ref update calls one `recordAudit` port** with user, token, transport, origin, ref,
  old -> new commit and the changed paths, after the compare-and-swap succeeded. Role-mapping and
  token changes call it too. One event per action.
- Events are app data in PostgreSQL, visible to admins only, kept **365 days by default and
  configurable** (built in story `server-audit-log`). No IP
  addresses are stored. A failed record is logged as an error and the write stands.
- Git history stays the record of the content; the audit adds who wrote it through which channel.

## Consequences

- One rule set for eight channels. A new write channel must use `FileChanges`, `authorizeChange`,
  the gate and `recordAudit`; a review checks that.
- Uploads change behaviour: an error already on the target ref no longer blocks an upload.
- `main` gets many small commits (one per save). Snapshots and the semantic diff summarise them.
- Editor saves meet more compare-and-swap conflicts than uploads; the client must handle
  `ref_changed` by reloading.
- `packages/model` gains `diagnosticsDelta` and `movedPathsOf`; `packages/api-contract` gains
  `FileChangesSchema`, `ORIGINS` and `CLIENT_ORIGINS`; `apps/server` gains the permission module,
  the write gate and the audit port.
- The gate's rename mapping depends on correct `renamedKeys` from the planners and the rename
  refactoring; a client's `renamedKeys` and `movedPaths` are checked before the gate ([Update 2026-11-12](#update-2026-11-12)). Hand-written renames and pushes are reported as introduced findings, which is
  acceptable while `main` has no errors.
- The audit trail may need the works council's consent (BetrVG §87(1) no. 6); deployment.md gets
  a works-council note with story `server-audit-log`.

## Alternatives considered

- **"No errors at all"** (the upload rule): one inherited error blocks every save on `main`,
  also unrelated ones.
- **"Warn only":** `main` can break, and the views and analyses degrade without anyone deciding
  it.
- **Four-eyes for Experts** (every Expert change as a proposal): safer, but it slows the IT team
  that owns the model. Kept as an admin "protect main" switch in the backlog.
- **Checks per channel:** each channel drifts; the weakest decides.
- **A client-sent transport, or one word for transport and origin:** a client could claim a
  transport with more rights, and a single word mixes security (how) with traceability (what).
- **Batching saves, or moving `FileChanges` onto a newer head without the user seeing the
  result:** loses "commit what you saw".
- **Comparing findings with their ranges:** every edit above a finding would make it new.
- **Interview invitees as a pseudo-role:** would open every keyuser route to people without a
  role.

## Update 2026-11-07

Update 2026-11-07: the gate list above names the
proposal refresh. It records what the refresh already does (`refreshGate` in
`apps/server/src/proposals/refresh.ts`) and changes no decision, so it needs no superseding
ADR.

- Why: a refresh merges the target into the proposal, so the result carries the target's findings as
  well as the proposal's. Judged against the proposal head alone, every error that `main` gained
  since the proposal's base would count as introduced, and the author, often a KeyUser limited to
  their department's paths, could not refresh until an Expert fixed `main`.
  [ADR-0023](0023-change-proposal-workflow.md) says changes that came in from the target never count
  as the author's; the gate follows that rule.
- The comparison runs on each side as on any write (`diagnosticsDelta` with the moved paths of
  that side). An error blocks only when neither head has it, for example a conflict resolution or
  a clean merge whose two sides together break a reference. The delta shown is the proposal
  head's: what the refresh changes on the proposal.
- Alternatives: comparing with the proposal head only (blocks refreshes whenever the target has
  an error the proposal lacks); comparing with the target head only (an error the proposal
  already carries, e.g. from a push to its branch, would block the refresh, although the merge
  refuses it anyway); recording the rule only in `apps/server/CLAUDE.md` (the gate's owner is
  this ADR, and an ADR reader would not find it).

## Update 2026-11-08

Update 2026-11-08: the gate bullet above names the
hint params that the comparison ignores, `HINT_PARAMS` (`manualInterfaces`, `suggestion`). It
records what `diagnosticsDelta` in `packages/model/src/diagnostics-delta.ts` already does and
changes no decision, so it needs no superseding ADR.

- Why: a hint param only adds a hint that no message interpolates. `suggestion` names the closest
  name in scope, which a rename or an added element shifts; compared as part of the params, an
  unchanged finding would count as new and block an unrelated save. An ADR reader comparing the
  gate's rule with the code would otherwise find a difference the ADR does not explain.
- Alternatives: none needed; the clarification only names what the code does.

## Update 2026-11-12

Update 2026-11-12 ("write-path correctness"): **client-reported moves.** A save that sends `FileChanges` (`commitChanges`,
`createProposal`, `commitToProposal`) may also send `movedPaths` (path before → path after): the
moves the DSL editor recorded, also of a file whose text changed in the same save. Without them a
moved and edited file is a delete plus a new file for the gate, and its inherited findings count as
introduced at the new path.

- The server accepts an entry only when it pairs a deleted path of the change set with an upsert
  of a path the base lacks, and names no target twice (`movedPathsProblem`,
  `packages/api-contract`); an upsert onto an existing file stays an edit of that file, as in
  `movedPathsOf`. Any other entry is refused with 422 `invalid_changes` `invalid-moved-path`
  (`details.path`: the entry's `from`) before the gate, and nothing is written.
- The gate maps the accepted entries together with the server's own pairing by identical content
  (`withMovedPaths(reported, movedPathsOf(changes, base))`: a computed move gives way to a reported
  one with the same `from` or `to`). The editor's save check merges alike, so client and server
  count the same findings as inherited.
- Why: renaming a file and fixing a line in it is one save in the editor. Refusing it, or making
  the author split it into a move and an edit, would make the gate depend on how the work was
  saved. The trust is bounded: an entry can only carry the findings of a file the change deletes
  onto a file it creates, the same mapping a pure move already gets; a new error in the moved file
  that the old file did not have still blocks.
- Git pushes, uploads, MCP and edit operations send no `movedPaths`; their moves stay the
  identical-content pairs. The commit carries no trailer for a reported move, so the gate of a
  proposal's merge, which compares the two sides' files, pairs by content only (changed by
  [Update 2026-11-12 (merge gate)](#update-2026-11-12-merge-gate): a trailer records them).
- Alternatives: trusting `movedPaths` unchecked (a client could map any file's findings onto any
  other); pairing by similarity on the server, as git's rename detection does (a threshold nobody
  can predict, and the editor already knows the move); leaving the moved and edited file as a
  delete plus an add (the case this update fixes).

## Update 2026-11-12 (merge gate)

Update 2026-11-12 (the follow-up of "write-path correctness"): **recorded moves reach the review
and the merge.** With
[Update 2026-11-12](#update-2026-11-12) alone, a KeyUser's proposal that moves and edits a file
with an inherited error is accepted at create, but the review's merge check and the merge gate,
which rebuild the change from the two sides' files, pair moves by identical content only: the
review shows the inherited error as introduced, and the merge answers 422 `compile_errors`.
KeyUsers save only through proposals, so the goal of held for them only up to the merge.

- A commit the app writes for a save that sent `movedPaths` gets one
  `C4visual-Moved-Path: <from> -> <to>` trailer per entry, sorted by the path before, after the
  `C4visual-Renamed-Key` trailers (the trailer list above). A move whose path contains ` -> ` gets
  none (its value could not be split again) and pairs by content only, as before.
- The review of a proposal and `ProposalService.merge` (`changesBetween`) read these trailers on the
  proposal's range (the same commits as its renamed keys: `mergeBase..head`, the app's commits only,
  never a pushed one, [ADR-0024](0024-api-tokens-and-git-access.md)), compose them oldest first
  (`a -> b` then `b -> c` is `a -> c`) and keep a composed move only when the two compared sides
  agree with it: the source is in the before side and not in the after side, the target in the after
  side and not in the before side, and no other move names the same target. The kept moves are
  merged with the identical-content pairs (`withMovedPaths`), as every save's gate does.
- Why: the merge gate must decide like the gates that let the change in (create and append), or
  a change the author was allowed to save cannot be merged. The trust stays bounded as in
  [Update 2026-11-12](#update-2026-11-12): a trailer is written only for a move the server
  checked at save time, it is checked again against the compared sides, and it can only carry the
  findings of a file the range deletes onto a file it creates.
- Alternatives: storing the moves in PostgreSQL with the proposal's commit events (git is the
  source of truth, and the renamed keys already live in trailers); pairing moved and edited files
  by similarity at merge time (a threshold nobody can predict); leaving the merge gate by content
  only (the case this update fixes).

## Update 2026-11-12 (scenario refresh)

Update 2026-11-12 ("Refresh gate and conflicts"): a scenario
is refreshed from `main` with "Aus main aktualisieren", a merge commit of `main` into
`scenario/<slug>` ([ADR-0023](0023-change-proposal-workflow.md#update-2026-11-12)). Its gate is
judged like a proposal refresh ([Update 2026-11-07](#update-2026-11-07)): the result is compared
with the scenario head and with `main`'s head, each with the moved paths of that side, and an error
blocks (422 `compile_errors`) only when it is new against both heads, for example from a conflict
resolution or a clean merge whose two sides together break a reference; `main`'s own findings come
in with the refresh and never count as the scenario's. The delta shown is the scenario head's, what
the refresh changes on the scenario. There is no override, for any role. Creating a proposal from a
scenario writes no content and runs no gate; its merge passes the merge gate against `main` like
every proposal's ([ADR-0023](0023-change-proposal-workflow.md)). That create adds the server-set
origin `scenario` to the `ORIGINS` list above (not to `CLIENT_ORIGINS`); it is written to the
proposal row, its `created` event and the audit event of the branch creation, never to a commit
trailer, since the create writes no commit. This records how the refresh gate applies to a scenario
and changes no decision, so it needs no superseding ADR. A refresh from another scenario ([ADR-0023 update 2026-11-14](0023-change-proposal-workflow.md#update-2026-11-14)) is judged the
same way, with the source scenario's head in place of `main`'s.

- Why: judged against the scenario head alone, every error `main` gained since the fork would
  block the refresh until someone fixed `main`, although the refresh only brings it in.
- Alternatives: comparing with the scenario head only (blocks on `main`'s errors); comparing with
  `main`'s head only (an error the scenario already carries, for example one inherited from the
  snapshot it started from, would block the refresh, although the refresh does not introduce it).

## Update 2026-11-12 (import channel)

Update 2026-11-12: **the
spreadsheet import is a write channel.** [ADR-0032](0032-spreadsheet-import.md) decides it; this
section lists it here, where the channels and their rules live. It changes no rule of this ADR:
the Consequences already require every new channel to use `FileChanges`, `authorizeChange`, the
gate and `recordAudit`.

- **The channels:** uploads, the DSL editor, guided forms and review actions, the BPMN modeler,
  change proposals, MCP `propose_change`, git push, the interview assistant and the
  **spreadsheet import** (`previewImport`, `commitImport`, `proposeImport`). Its rows become edit
  operations ([ADR-0022](0022-semantic-edit-operations.md)), so it follows the edit-operation
  routes above: the server re-plans on the current head, a direct commit lands only if the
  re-plan's `planHash` equals the previewed one (else 409 `ref_changed` with a new preview), and
  a proposal is created from the re-plan.
- **Who writes where:** Experts and admins only, onto `main` and `scenario/*` (`commit`) or as a
  proposal (`propose`), over `rest` only; KeyUsers, viewers, MCP, git and interview grants never
  import.
- **Origin:** `ORIGINS` gains **`import`**, set by the server on the import routes and not in
  `CLIENT_ORIGINS`. It is written to the `C4visual-Origin` trailer, the audit event and the
  proposal; the transport is `rest`.
- **The gate covers** the import's commit and proposal create, with no override; an introduced
  error refuses the whole import (422 `compile_errors`).
- Why: a reader of this ADR finds every channel and every origin in one place, and a review of the
  import checks it against the same rules as the others.
- Alternatives: recording the channel only in [ADR-0032](0032-spreadsheet-import.md) (this ADR's
  channel and origin lists would silently be incomplete).

## Update 2026-11-14

Update 2026-11-14: the rename (spec §4) also renames the resolving prefix of a reference
that does not resolve (`erp.fehlt` without `fehlt` → `sap.fehlt`). The reference stays unresolved,
but its C4V-REF-001 carries the reference text, which changed. So that the rename stays "a rename
alone changes nothing", the gate's mapping through `renamedKeys` also covers that text. It extends
the mapping bullet above with the same intent and changes no decision of this ADR.

- **`prefix`**, a third hint param: a C4V-REF-001 of a dot path names the key of the declaration
  its longest resolving prefix names (`element:erp`). As a hint it never makes a finding new or
  resolves one, so an added or removed element that makes a prefix start or stop resolving
  changes nothing.
- **The mapping:** a base finding whose `prefix` `renamedKeys` renames gets its `reference`
  rewritten: the leading segments that spell the end of the old path become the same segments of
  the new path (`erp.fehlt` → `sap.fehlt`, the relative `app.fehlt` under `element:erp.app` →
  `element:erp.server` → `server.fehlt`). Only when the old and new key have the same number of
  segments, as a rename has; a promote or map leaves unresolved references as written and maps
  nothing.
- Why: without it, every rename of an id with a broken reference below it would count that
  finding as new and the gate would refuse the save, while the rename only followed the id.
  Following this ADR's rule that a rename does not turn an inherited finding
  into a new one.
- Alternatives: keeping unresolved prefixes as written (the old behaviour asks to rename
  them); comparing REF findings without their `reference` (a typo replaced by another typo in the
  same declaration would not count as new); mapping reference texts by segments without a key
  (a relative path in another system or department would be mapped by mistake).

## Update 2026-11-14 (refresh renames)

Update 2026-11-14: [Update 2026-11-07](#update-2026-11-07) says an error blocks a refresh
only when neither head has it. It records one case where the proposal head has the error and the
refresh is still refused, and changes no decision, so it needs no superseding ADR.

- **The head side maps no renamed keys.** The target side maps the proposal's renamed keys,
  but which commits on the target the app wrote is recorded only in the audit log (best effort,
  pruned), so their `C4visual-Renamed-Key` trailers could not be told from a push's
  ([ADR-0024](0024-api-tokens-and-git-access.md)). An error the proposal head carries (e.g. from a
  push) on an element the target renamed therefore counts as new on both sides and blocks the
  refresh, and the delta shows it as resolved on the old key and introduced on the new one. The
  merge refuses such an error anyway, so nothing unsafe lands.
- Why: the cheap safe default (option (c)); the code keeps the earlier behaviour (`refreshGate` in `apps/server/src/proposals/refresh.ts`).
- Alternatives: a table of the app's commits in PostgreSQL to trust their trailers on the head
  side (app data about git history that a restore brings back only partly, invariant 1,
  [ADR-0004](0004-app-managed-git-repository.md)); trusting every trailer on the target (a push
  could forge one).

## Update 2026-11-14 (app commits)

Update 2026-11-14: which commits the app wrote, the commits whose `C4visual-Renamed-Key`
and `C4visual-Moved-Path` trailers the compare and the review of a scenario's proposal
([ADR-0023](0023-change-proposal-workflow.md), its "Review" bullet of the scenario proposals)
trust, is read from a record of its own instead of the audit log's content writes. The rule stays
this ADR's and [ADR-0024](0024-api-tokens-and-git-access.md)'s: only app-written commits carry
trailers the app trusts. It changes no decision.

- **`app_commits`:** one row per commit `ModelService` wrote (`commitFiles`, `commitMerge`) as a
  content write through an app origin (not `git`, not `ref`): the commit id and whether it was
  planned from edit operations, nothing else. Written right after the compare-and-swap,
  beside the audit event and independent of it, so a failed audit record no longer drops it; a
  failed record of its own is logged and the commit stands, as for the audit.
- **No retention:** the row names no person, so the audit retention (`C4V_AUDIT_RETENTION_DAYS`,
  the works-council agreement) does not apply to it, and a rename made in the app stays one
  changed element after its audit event is pruned. The migration fills it from the audit events
  still kept.
- **Restore:** the table is app data in the database backup like the audit log (invariant 1:
  architecture facts stay in git). A commit without its row (a restore older than the commit, a
  failed record) counts as a client's: its rename shows as a removal and an addition, never the
  other way round.
- The refresh's head side ([Update 2026-11-14 (refresh renames)](#update-2026-11-14-refresh-renames))
  keeps mapping no renamed keys; this update does not change the refresh.
- Why: following this ADR and ADR-0024 (the option the issue names;
  accepting the documented limit was the other).
- Alternatives: keeping the audit log as the record (a rename turns into a removal and an
  addition after 365 days by default); exempting the content writes from the audit prune (the
  audit rows name the person, which the retention agreement covers).

## Update 2026-11-14 (wrong-kind references)

Update 2026-11-14: the rename (spec §4) also rewrites a reference of a kind its position
does not accept (C4V-REF-002) when the text is declared in another namespace only (`uses
erp.kopf`, a masterData group): the linker leaves it unresolved, so the rename kept the text,
which then named nothing, and the finding turned into a C4V-REF-001 that the gate counted as new.
The reference stays a C4V-REF-002, but its text changed, as for the unresolved prefix of
[Update 2026-11-14](#update-2026-11-14). It extends that update's mapping with the same intent
and changes no decision of this ADR.

- **`named`**, a fourth hint param: a C4V-REF-002 names the key of the declaration its text names
  (`data:erp.kopf`), resolved in the namespace(s) of its position or, failing that, in any, as
  the check itself looks the text up. As a hint it never makes a finding new or resolves one; the
  finding's identity stays its text, kind and position.
- **The mapping:** a base finding whose `named` `renamedKeys` renames gets its `reference`
  rewritten: the text spells the end of the old path and becomes the same number of segments of
  the new path (`erp.kopf` → `erp_stamm.kopf`, a bare `kopf` stays). Only when the old and new key
  have the same number of segments, as for `prefix`. This also covers a wrong-kind reference that
  resolves (`app -> crm`, a system), which the rename always followed while the gate counted its
  finding as new.
- **The rename's own check** compares, for a reference that does not resolve at its position, the
  declaration its text names in any namespace before and after, and refuses with
  `reference_conflict` when it differs: the finding would change its kind or turn from
  C4V-REF-001 into C4V-REF-002 or back.
- Why: following this ADR's rule that a rename does not turn an
  inherited finding into a new one, and the first of the two outcomes the issue names (rewrite,
  or refuse with a reason).
- Alternatives: refusing every rename of a declaration that a wrong-kind reference names (the
  author would have to fix an unrelated finding first, which the gate does not ask of other
  inherited findings); reusing `prefix` (it names a proper prefix, here the whole text maps).

## Update 2026-11-14 (promote and map)

Update 2026-11-14: the review actions `promoteLocal` and `mapLocal` (spec §14 steps 6-7)
had the gap of [Update 2026-11-14 (wrong-kind references)](#update-2026-11-14-wrong-kind-references):
a reference of a kind its position does not accept (C4V-REF-002) that names the local in another
namespace (`uses liste`, another department's `uses einkauf.liste`, a local masterData) is
unresolved for the linker, so both planners kept its text, which named nothing once the local was
promoted or mapped: a C4V-REF-001 that the gate counted as new, so an inherited finding blocked
the review action. It extends that update with the same intent and changes no decision of this
ADR.

- **The planners** rewrite such a reference like any other, to the text that names the new key at
  its place (`uses liste` after the promote, `uses kunde` after a map onto `kunde`), so it stays
  the C4V-REF-002 it was. They refuse where that cannot hold: no text names the new key there
  because an element the position accepts has that path (`shadowed_reference`), a wrong-kind
  reference names a part of a mapped local (`part_references`), or one inside a promoted
  declaration names another department-scoped element (`depends_on_local`).
- **The comparison:** a finding whose `named` is a key the change renames to is compared by that
  key instead of its `reference` text, on both sides (the base's `named` is mapped through
  `renamedKeys` first). A promote or map changes the number of segments, and a map writes the
  target's own text, so the delta cannot derive the new text from the keys as it does for
  `prefix`. This replaces the `reference` mapping of the update above for `named` (a rename's
  `erp.kopf` → `erp_stamm.kopf` is the same finding by its key) and also covers a wrong-kind
  reference that resolves (`pps -> einkauf.tabelle`, a local system in a relationship), which the
  planners always rewrote while the gate counted its finding as new. Code, severity, target,
  file and the other params (`kind`, `keyword`, `expected`) still have to match, and findings
  still pair one to one.
- Why: following this ADR's rule that a rename (here the key change
  of a promote or map) does not turn an inherited finding into a new one, and the first of the two
  possible outcomes (rewrite, or refuse with a reason).
- Alternatives: refusing every promote or map of a local that a wrong-kind reference names (the
  reviewer would have to fix an unrelated finding first); a second mapping rule that guesses the
  new text (the delta has no scopes, and the text depends on the reference's place).

## Update 2026-12-12 (AI drafts)

Update 2026-12-12: **a draft change proposal from an idea of a value stream's AI review report**
(#399, [ADR-0045](0045-value-stream-ai-review-report.md#update-2026-12-12--from-an-idea-to-a-draft-proposal))
is an operation proposal like a form's. It changes no rule of this ADR.

- **Origin:** `ORIGINS` gains **`ai`**, set by the server on the draft's proposal route and not in
  `CLIENT_ORIGINS`; the transport is `rest`. It is written to the `C4visual-Origin` trailer, the
  audit event and the proposal; `appCommitsOf` counts its commits as the app's (migration `0054`
  adds it to the origin checks of `proposals` and `audit_events`).
- **Proposals only:** the AI's operations are planned with `planEdits` and checked by the gate
  when drafted; only an Expert's „Vorschlag erstellen“ creates a proposal, through
  `proposeOperations` (`authorizeChange` on the planned paths, the gate, `ProposalService.create`).
  No route commits a draft.

## Update 2026-12-02 (cycle findings)

Update 2026-12-02: the cycle findings (C4V-ORG-001, C4V-MD-007, C4V-KPI-005, C4V-SRC-006) report
each element on a cycle with one path through it in the param `cycle`. That path changes with the
rest of the cycle's component: fixing a side cycle of a long ring of KPIs changed the path shown
at every other KPI of the ring, and the gate counted their findings as new, so the repair was
refused; renaming one member (F2) changed which of two equally short cycles another member shows,
so a pure rename introduced an error. It changes no decision of this ADR.

- **The comparison:** a cycle finding is compared by code, severity, target and file (and
  otherwise as every finding), without its `cycle`: it is the same finding as long as its element
  is on a cycle. The param `cycle` decides, not a list of codes
  (`packages/model/src/diagnostics-delta.ts`, 2026-12-24). A rename maps the
  target as before, so a renamed member keeps its finding. The path is still shown.
- Why: the finding says "this element is on a cycle"; the path is an explanation, chosen among
  many, and must not decide whether a change introduces an error.
- Alternatives: making the shown path depend on nothing but the element (no canonical choice
  survives every change of the other cycles through it, and a rename changes key order); a hint
  param (`HINT_PARAMS` are optional params no message interpolates; `cycle` is interpolated).
- 2026-12-23: C4V-PR-010 (a process that calls itself, spec 1.5,
  [ADR-0048](0048-a-step-calls-a-process.md)) is a cycle finding too.
- 2026-12-24 (#521): the comparison leaves the param `cycle` out for every code, where it named the
  five codes before (`CYCLE_CODES`). Exactly these have the param, so no comparison changes; a new
  cycle rule can no longer be forgotten.

## Update 2026-12-12 (review status)

Update 2026-12-12 ([ADR-0046](0046-keyusers-commit-process-review-status.md), story #402): the
one authorization function gets its first exception for a **commit** below the role `expert`,
beside the proposal exceptions of ADR-0026 and ADR-0041.

- **`ChangeRequest.reviewStatus`:** set only by the server's route `setProcessReviewStatus`, which
  plans exactly one `setProcessReviewStatus` itself; it vouches that the change set is that one
  operation, as `maintainedBy` vouches for ADR-0026's. Never taken from a request.
- **What it allows:** a `commit` to `main` or a scenario by a KeyUser whose every planned path
  lies in `departments/<id>/**` of the KeyUser's departments (the process's department file),
  over `rest` only, with the token scope `commit` (a KeyUser's session; their tokens carry no
  `commit`). Experts and admins commit as before; grants never commit.
- **Everything else stays:** the gate, compare-and-swap with re-planning, the author, the origin
  trailer (`form`) and the `ref-update` event; each status change also records one
  `process-review-status` event (actor, role, process key, old and new status, ref, commit,
  transport). A batch with any other operation is no exception: a KeyUser proposes it.

## Update 2026-12-24 (role floors of a workflow)

Update 2026-12-24 (#521): the rule "no channel checks roles on its own" was stricter than the code and
than what `authorizeChange` can decide. It has no action for some steps of a workflow: who asks a
Rückfrage, who proposes a scenario or moves its proposal, who proposes a counter-change, who imports,
who reads the interview roster. Each wrote the same check for Experts and admins with its own refusal.
No right changes, so it needs no superseding ADR.

- **Workspace content:** every write route, MCP tool, git hook and the interview asks `authorizeChange`
  (role, departments, token scopes, refs, paths, transport), as before. A floor beside it only narrows a
  step: it never allows what `authorizeChange` refuses, and never replaces it on a write.
- **Two shared floors** have a helper beside it in `auth/permissions.ts`: "Experts and admins only" goes
  through `requireReviewer(principal, message)` (`forbidden` with the reason `role`), "REST only"
  through `requireRest(transport, message)` (`transport`).
- **The other floors stay with their step**, today:
  - `requireLocalImporter` (`write/imports.ts`): KeyUsers and up import local tools, a KeyUser into an
    own department only ([ADR-0032](0032-spreadsheet-import.md)). `requireDepartmentPaths` there and
    `requireOneDepartment` (`write/edits.ts`) narrow the paths further.
  - `importTemplateOf` (`write/imports.ts`): the import template needs a reading role, not a grant alone.
  - The proposal service: `isAuthorOrReviewer` for commits, title and description, the author alone for
    withdrawing and for editing a comment, the author or an admin for deleting one, an admin alone for
    redacting, and a grant-only principal on its own interview's proposal only
    ([ADR-0023](0023-change-proposal-workflow.md)).
  - The comments on processes (`comments/service.ts`): `mayResolve` (Experts, admins and the
    department's KeyUsers), the author or an admin for deleting. They are app data and change no
    workspace file, so `authorizeChange` is not asked, departments included
    ([ADR-0044](0044-comments-on-processes-are-app-data.md)).
- `canWritePaths`, a check of the paths alone that delegated to `authorizeChange`, is gone: nothing
  called it. Its path cases are tested on `authorizeChange`.
- Why: a reader can tell a workflow's floor from a channel that decides on its own. A new floor for
  Experts and admins or for REST uses the helper.
- Alternatives: an action of `authorizeChange` per workflow step (each would only repeat the role).

## Update 2026-12-26 (Markdown files)

Update 2026-12-26 ([ADR-0049](0049-documents-belong-to-processes-and-steps.md), spec 1.6, #552; built in
#553): the texts of documents are workspace files. They get no write path of their own.

- **Which files:** `*.md` below `departments/<id>/` and `catalog/`. Every other `.md` file stays what it
  was: ignored when read, listed as ignored by an upload, refused in a git push that changes it.
- **Same rules:** `FileChanges`, one commit per save, path rules, limits per change, `authorizeChange`
  (a KeyUser proposes below the own department only), the gate and the audit. New is a limit per text,
  1 MiB.
- **The gate reads no text.** The compile gets the list of the files with their content ids, so a changed
  sentence introduces no finding. A missing file does (C4V-DOC-001, an error), so no change can delete a
  file that a document still names on `main` or in a scenario. A push to a proposal branch may, and its
  merge is refused.
- **An unreadable text never stops the model.** Reading a `.c4v` or `.bpmn` file that is not UTF-8 fails
  the whole branch. A Markdown file is marked instead (C4V-DOC-005), and only a change that writes such a
  file is refused; an upload leaves it out, lists it with the reason and saves the rest. Repositories from before spec 1.6 may hold such files, which nobody read.
- **Whole texts:** a `.md` file changed on both sides of a merge is one conflict with two whole texts to
  choose from, as a `.bpmn` is ([ADR-0025](0025-bpmn-modeler-saves.md)). The dialogs follow with an update
  of [ADR-0023](0023-change-proposal-workflow.md) (#553).
- **A text above the limit** is `invalid_changes` `document-too-large` with its path (a push: the rule
  `document-too-large`). It has a reason of its own, because `payload_too_large` speaks of the whole
  change.
- **Case twins:** a text already in the repository is a twin only for another text. An old README in a
  folder spelled otherwise never refuses the save or the merge of a `.c4v` file.
- **Before:** `c4visual.json`, `*.c4v` and `*.bpmn` were the only workspace files.

## Update 2026-12-27 (a floor for admins)

Update 2026-12-27 ([ADR-0050](0050-missing-instruction-warning-follows-the-department.md), #604): the route
`setInstructionWarnings` changes one setting in `c4visual.json` on `main`. Beside loading the demo company, it
is the only write of workspace content for admins only.

- **The floor:** the route's role `admin`, from a login session only. It narrows, as every floor does:
  `authorizeChange` is asked for the `commit` as well.
- **It protects the page, not the file.** Experts commit `c4visual.json` as before, in the editor, by upload
  and over git.
- **Everything else stays:** the server plans the change, plans it again when `main` has moved, and checks
  the gate. One save is one commit with the origin `form` and one `ref-update` event.
- **Before:** the floors were for KeyUsers and up, for Experts and admins, or for the author.

## Update 2026-12-27 (documents of a department)

Update 2026-12-27 ([ADR-0051](0051-departments-approve-their-own-documents.md), #569): the one authorization function gets
its first exception for a **merge** below the role `expert`.

- **`ChangeRequest.documentsOf`:** the department whose documents, and nothing else, the merge changes. Set only by the
  proposal service from `proposals/document-approval.ts`, which compares the target's head with the merge result. Never
  taken from a request.
- **What it allows:** a `merge` into `main` or a scenario by a KeyUser of that department, over `rest`, from a login session,
  with every changed path below `departments/<id>/`. Experts and admins merge as before; grants never merge.
- **The merge passes its paths:** for such a KeyUser the service names every file that differs between the target and the
  merge result, where it named none before. An Expert's merge still names none: no path narrows it.
- **Two floors of the workflow follow the same answer:** declining asks for the rights of the merge, and so does a Rückfrage,
  which `requireReviewer` kept for Experts and admins before.
- **Everything else stays:** the gate, the compare-and-swap on both heads, the trailers and the audit entries.
