# Write gate, commits and saves

The one write path ([ADR-0021](../../../docs/adr/0021-one-write-path.md)): the gate, what a client may send with a save, the commit and its trailers, uploads, and editor and modeler saves.

## The write gate

**The write gate** (`write/gate.ts`, "no new errors"): `writeGate(base, staged, { renamedKeys,
movedPaths })` compares the base compile with the staged one through `diagnosticsDelta` from
`@c4visual/model` (code, severity, target, params, file; ranges ignored), after mapping the
base findings through the renamed keys and moved paths (`movedPathsOf`, merged with a client's
recorded moves, below). Inherited errors
never block; an introduced error does; new warnings and infos never block; `base` `null` is
the empty tree. `requireGate(gate)` throws 422 `compile_errors` with `details.introduced`
(`CompileErrorsDetails`). `ModelService.compileOverlay` returns the gate of its change set.
No override, for any role. A proposal refresh gates against both heads (`refreshGate`,
`proposals/refresh.ts`; [ADR-0021](../../../docs/adr/0021-one-write-path.md#the-no-new-errors-gate)
"Proposal refresh").

## A client's renamed keys

**A client's renamed keys** (`write/renamed-keys.ts`): the gate trusts `renamedKeys`, so
every key map a client sends is checked first. `requireGenuineRenames(base, staged,
renamedKeys)` runs `renamedKeysProblem` of `@c4visual/model` (base model → staged model; `null`
= the empty tree): a pair holds only when `from` is declared before and not after, `to` after
and not before, both of one namespace and kind, the map injective, and a part following its
owner's pair (or keeping its owner). Else 422 `invalid_changes` `invalid-renamed-key` with
`details { from, to, check }` (`RENAMED_KEY_CHECKS`). It runs after the overlay compile and
before `requireGate` in `commitChanges` and in `ProposalService.create`/`append` for a change
set from files (no `operations`), so a map that renames nothing (`data:old -> data:victim`
with both still declared, the swap `a -> b, b -> a`) can neither make a new error look
inherited nor write a misleading trailer. A planner's keys (operations: `promoteLocal`,
`mapLocal`, a rename) skip it: `mapLocal` maps onto an existing key, and the server planned
them. Known edge: deleting `b` and renaming `a` to `b` in one save is refused
(`to-declared-before`; the editor's text says to save in two steps). A pushed commit's
`C4visual-Renamed-Key` trailer maps nothing: the review and merge read the app's commits only
(`appCommitsOf`, ADR-0021, ADR-0024), and check their composed pairs with the same checker
(`renamedKeysOf`; `test/git-push-proposals.test.ts` pins that a forged trailer hides no
error).

## A client's recorded moves

**A client's recorded moves** (ADR-0021 update 2026-11-12): `commitChanges`,
`createProposal` and `commitToProposal` take `movedPaths` (the editor's moves, also of a file
edited in the same save) and hand them to `compileOverlay`, which checks them after the
`missing-delete` check (`movedPathsProblem` of `api-contract`: each `from` a deleted path, each
`to` an upsert of a path the base lacks, no `to` twice; else 422 `invalid_changes`
`invalid-moved-path`, `details.path` the entry's `from`) and gates with `withMovedPaths(reported,
movedPathsOf(changes, base))`. Nothing else sends them (pushes, uploads, MCP, edit operations).
A `staged` compile is used as it is (its callers record no moves). The commit records each entry
in a `C4visual-Moved-Path: <from> -> <to>` trailer (ADR-0021 update 2026-11-12 "merge
gate"), and the review's and the merge's gate (`changesBetween(fromSide, toSide, renamedKeys,
moves)`) map them: `proposalMoves(workspace, range, appCommits)` (review.ts) reads the trailers
of the range the renamed keys come from (`mergeBase..head`; the app's commits only, never a
push's), and `recordedMovesOf` (write/trailers.ts) composes them oldest first (`a -> b`, `b ->
c` is `a -> c`; moved back, a path created meanwhile, a malformed value left out) and keeps a
move only when the source is in the before side and not the after side, the target in the
after side and not the before side, and no other move names its target; the kept moves are
merged with `movedPathsOf` (`withMovedPaths`). A path containing ` -> ` gets no trailer (pairs by
content only). The scenario compare maps them too ([comparing-refs.md](comparing-refs.md)); the refresh
gate passes none (its head side already holds a moved file).

## Commits and the audit port

**Commits and the audit port:** `ModelService.commitFiles(request, { origin, renamedKeys?,
movedPaths?, actor })` appends the `C4visual-Origin: <origin>` trailer, one `C4visual-Renamed-Key:
<from> -> <to>` per renamed key and one `C4visual-Moved-Path: <from> -> <to>` per recorded move
(`write/trailers.ts`, each sorted, own last paragraph; a line of the client's message that git
reads as the end of the message, `# ------------------------ >8 ------------------------`, is
indented by one space, so git never reads the client's paragraph before it as the trailers),
and after
a successful compare-and-swap calls the **`recordAudit` port** (`write/audit.ts`,
`AppDependencies.recordAudit`) once with a `ref-update` event: actor (user, token, transport),
origin, ref, old → new commit, the changed paths (sorted); `auditOld` overrides `old` when the
action began before the commit (a proposal create: `null`). The app's port is the audit log
([audit.md](audit.md)); a failed record is logged at error (`audit record failed`) and the commit stands.
Origins come from `ORIGINS` of `@c4visual/api-contract`. Callers authorize and gate before they
commit. A deleted branch (a closed proposal) is an event with `new: null`. A ref the server
creates without content (a snapshot, `ModelService.createSnapshot`) is an event with origin
`ref`, `old: null`, `new` the tagged commit and no paths.

## App commits

**App commits** (`model/app-commits.ts`; following ADR-0021 and
ADR-0024: only the commits the app wrote carry trailers the app trusts): `ModelService`'s
`commitFiles` and `commitMerge` call `recordAppCommit` (`ModelServiceOptions.recordAppCommit`,
the app's `databaseAppCommits(db)`, default `noAppCommits`) after the compare-and-swap, before
and independent of the audit event, so a failed audit record keeps it; its own failure is logged
at error (`app commit record failed`) and the commit stands. `appCommitPlanned` keeps a content
write (`pathCount` > 0) through an app origin (`upload`, `editor`, `form`, `bpmn`, `review`,
`merge`, `mcp`, `interview`, `import`; not `git`, not `ref`) as one `app_commits` row
(`commit` primary key, `planned`: `form`, `review` or `import` onto `main` or a scenario; a
commit written again stays planned only while every write was, `planned and excluded.planned`).
No person, no time: the audit retention does not apply. Migration `0030_app_commits` creates
the table and fills it from the `ref-update` rows the audit log still holds, by the rule
`appWrittenCommits` read them by before (`test/app-commits-migration.test.ts`).

## Uploads

**Uploads** (`upload/`, overview §7): `files` or `zip` (`readZipDirectory` and
`inflateZipEntry` of `packages/import`, as the import reads a workbook).
- Limits: `C4V_UPLOAD_MAX_MB` (uncompressed bytes of the workspace files; zip entries are
  checked by their declared size before anything is inflated, and each is decoded no further
  than it; the directory is read no further than the first file past `C4V_UPLOAD_MAX_FILES`;
  records that share or overlap their data, and an entry larger or smaller than
  declared, are `invalid-zip`)
  and `C4V_UPLOAD_MAX_FILES` (all entries) → 413 `payload_too_large` with `details.limit`. The
  stage route's body limit is twice the size limit plus 1 MiB. `C4V_UPLOAD_MAX_MB` is at
  most 200 (`UPLOAD_MAX_MB_LIMIT`): Fastify decodes a JSON body into one string, so the largest
  body (401 MiB) stays well below Node's longest string (about 512 MiB).
- Checks → 422 `invalid_upload` with `details.reason` (`InvalidUploadReason`) and `path`:
  `isSafeRelativePath` (zip-slip, absolute, `\`, `:`) and, for workspace files,
  `isSafeWorkspacePath` (no `.git` segment in any letter case, nor its NTFS/HFS+ aliases such as
  `.git.` or `git~1`), both from `@c4visual/model` (`unsafe-path`; other entries of a
  zipped clone's `.git/` are ignored); a workspace file whose name Windows cannot check out
  (`isPortableWorkspacePath`, a device name such as `con` or `aux.c4v`, one of
  `< > " | ? *`, a dot or space at the end of a name) is `unsafe-path` too, and so is, at the
  stage (`stageUpload`, `caseTwinOf`), a changed file that differs only in letter case from
  another file of the upload or of the branch (a document is left out instead, as `name`, by `extractUpload`),
  `duplicate-path`, `invalid-zip`, `not-utf8` (well-formed text for `files`),
  `no-workspace-files` (with `details.skippedDocuments`, path and reason, when the upload held only
  texts of documents that cannot be stored), and on commit `no-changes`. Text is stored as git returns it: BOM
  dropped, CRLF → LF. Files outside the layout are `ignored`; a zip wrapped in one top-level
  folder is read relative to it; `__MACOSX/` entries are ignored.
- Stage (`stageUpload`, keyuser, scope `read`; `main`, `scenario/*` or `proposal/*`):
  `authorizeChange` for the step that follows, on the workspace paths (403 `forbidden` with
  `details.reason`), without the token scope: onto `main` or a scenario a `commit` for experts
  and admins and a `propose` for keyusers (their departments only); onto a proposal ref the
  rights of an append (`ProposalService.authorizeAppend`: an open proposal on that branch from
  `refLabels`, else `proposal_not_found`, a missing branch `ref_not_found`; its author or a
  reviewer; in scope with what it already changes; the branch gone with its head commit 404
  `proposal_head_missing`). Staging writes nothing, so the route's
  scope is `read` (ADR-0024): a `[read]` and a `[read, propose]` token get the same answer from
  the hook and the handler, and the next step checks its scope. Then overlay on the branch (a
  missing `main` is the empty tree, other missing branches 404), compile, the model's `diff`
  (branch → staged, without renamed keys: an upload has none, so a rename is a removal plus an
  addition; `preview.diff`, its keys in `preview.elements`), the write gate
  (`canCommit` = no introduced error and something to write, for a commit or a proposal alike;
  `introduced` = the gate's `introducedErrors`, what a refused send's `compile_errors` names;
  `delta` = the gate's whole delta, `resolved` named from the branch)
  and keep the upload with its compile (`StagedCompile`: base, file changes, gate, result; not
  the tree).
  `previewNames` (`model/preview-names.ts`, shared with the proposal review and the edit
  previews; `elementChanges` gives a diff's keys) names what the preview shows, for clients whose
  model of the branch lacks new elements: `names` (`ModelElement.name`, as the MCP tools'
  `namesOf`) of every diff key, diagnostic target and element key in a key param
  (`diagnosticKeyParams`), from the staged compile, removed elements from the branch;
  `parents` of the parts among them (their parents named too, up to the system) and of every column (its table, spec 1.2); `steps`
  (step names of the named processes, staged). Keys neither model has are left out; all sorted
  by key.
- Staged uploads live in memory (`StagedUploads`; one process per install, and they are not
  architecture facts yet): 30 minutes, at most 3 per user (`STAGED_UPLOADS_PER_USER`: one more
  drops that user's own oldest, never another user's; a user's session and API tokens count
  together, by the user id `find` binds to) and at most 16 over all users (the oldest of all is
  dropped only when more users stage than fit), bound to the user and
  the ref that staged them. Restoring a preview after a failed commit preserves its original
  expiry and follows the same capacity limit. A restart drops them (`upload_not_found`: stage again).
- Commit: `compile_errors` (`details.introduced`) if the upload introduces an error (errors the
  branch already has do not block, ADR-0021), `invalid_upload` (`no-changes`) without
  changes, `authorizeChange` again, then CAS on the staged base commit: `ref_changed` (409) if the branch moved. A
  commit or a conflict uses the upload up. Author = the user (`displayName`, else the subject;
  the email, else `<user id>@users.c4visual.invalid`). Message as given, else
  `Upload to <ref>: n added, m modified` and one line per file. The staged compile becomes the
  new commit's cached result, so nothing is compiled after a commit. Origin `upload`. Expert,
  scope `commit`, onto `main` and scenarios only (an upload staged onto a proposal ref is
  `bad_request`).
- Propose (`proposeUpload`, `POST /api/v1/refs/:ref/uploads/:uploadId/propose`, keyuser, scope
  `propose`, 201 `ProposalSummary`; ADR-0021: KeyUsers always propose): `upload_not_found`,
  title rules (`bad_request`), a missing branch (`ref_not_found`: the first upload into an
  empty `main` is an Expert commit), the gate and `no-changes` as on commit, then
  `ProposalService` with origin `upload`, transport `rest`, author `authorOf` the user and the
  staged compile (`staged`: reused when its base is the service's, so nothing compiles). Onto
  `main` or a scenario `create` on the staged base (`title` required, `description` optional;
  a branch that moved since staging gives a stale proposal, never `ref_changed`); onto a
  proposal ref `append` with `expectedHead` = the staged head (`title` and `description`
  refused; `proposal_changed` when it moved, 404 `proposal_head_missing` when the branch and
  the head commit are gone, the upload is kept, a restore can make it pass). The service
  authorizes again with the caller's token scopes. A proposal, `proposal_changed`,
  `proposal_not_open` or `invalid_changes` `base-not-on-target` (the staged base left the
  target's history) use the upload up; other refusals keep it.

## Editor and modeler saves

**Editor and modeler saves** (`commitChanges`, `routes/commits.ts`, `write/commit-changes.ts`,
overview §7): `POST /api/v1/refs/:ref/commits` (expert; `main` or `scenario/*`: a proposal ref
is 400 `bad_request` from the params schema, never `ref_not_found`) takes
`{ expectedParent, changes, message?, renamedKeys?, origin: editor | bpmn | form }` (`form`: texts of documents alone, checked by the contract) and answers 201
`{ ref, commit, files }`. Stateless, in this order: `checkFileChanges` with the upload limits
(422 `invalid_changes`, 413 `payload_too_large` with `details.limit`; body limit twice the
size limit plus 1 MiB) → `authorizeChange` (`commit` onto the ref over `rest`, every upserted
and deleted path; 403 `forbidden` with `details.reason`) → the branch exists (a missing `main` is the empty tree, saved with
`expectedParent: null`; else 404 `ref_not_found`) and its head is `expectedParent` (else 409
`ref_changed` with `details { expected, actual }`; never rebased onto a newer head) →
`compileOverlay` on the head with `renamedKeys` and `movedPaths` (`missing-delete`,
`invalid-moved-path`); upserts equal to the head's
file are dropped and an empty rest is `no-changes` → `requireGenuineRenames` (a pair that is no
genuine rename: `invalid_changes` `invalid-renamed-key`) → `requireGate` (renamed keys and moved
paths mapped; inherited errors never block) → `commitFiles` with CAS on the head (a race is
`ref_changed`), author `authorOf` the user, origin as sent, the
`C4visual-Renamed-Key` and `C4visual-Moved-Path` trailers, the staged compile cached, the audit
port. Default message
`Editor save to <ref>: 1 added, 2 modified, 1 deleted` (`Process editor save` for `bpmn`),
then one `<change>: <path>` line per file. Proposal refs are `bad_request` (they take
`commitToProposal`). The route declares `tokenScope: "commit"`, so the access hook refuses an
Expert `[read, propose]` token with 403 `forbidden` `details.scope: "commit"` before the
handler runs; `authorizeChange` checks the scope again.

## Warnings about missing work instructions

**`setInstructionWarnings`** (`PUT /api/v1/admin/instruction-warnings`, admin, session only; #604,
[ADR-0050](../../../docs/adr/0050-missing-instruction-warning-follows-the-department.md)) is
`write/instruction-warnings.ts`'s `changeInstructionWarnings`: the one route that writes a member of
`c4visual.json`, always on `main`. The body names only the choices that change, all of one save, so one
save is one commit and one `ref-update` event. Per attempt: the head (`ref_not_found`) → the file as the
engine reads it (`checkDslVersion`; missing, no JSON, comments or an unknown `dslVersion` is `conflict`
with `SettingsUnreadableDetails`, and the file is never rewritten) → every named key is an element of the
kind `department` on the head (`element_not_found`, also when nothing would change; `org:` names the
company and sites too) → the engine's `setInstructionWarnings` on the text, which leaves the rest of the
file as it is; the same text answers `commit: null` → `authorizeCommit`, the change-set limits,
`compileOverlay`, `requireGate` → `commitFiles` (origin `form`) with compare-and-swap. A lost one plans
again on the new head (`EDIT_COMMIT_ATTEMPTS`, then `ref_changed`), so another admin's choice for another
department stays; for the same one the later save counts. The commit message names each choice that
changed, old and new. The admin floor is the route's role: Experts write the same file through the editor,
an upload or git. Tests: `test/instruction-warnings.test.ts`.
