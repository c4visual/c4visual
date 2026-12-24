# Scenarios

Creating, archiving and refreshing a scenario, the counter-change of a merged proposal, and a scenario as a proposal for `main`. Proposals themselves: [proposals.md](proposals.md).

## Creating a scenario

**Creating a scenario** (`createScenario`, `routes/scenarios.ts`, `write/scenarios.ts`, ADR-0004
update 2026-11-11): `POST /api/v1/scenarios` (expert, scope `commit`, not `grantAware`) takes
`{ name, from }` (`CreateScenarioRequest`: a slug; `main`, `scenario/<slug>` or `snapshot/<slug>`)
and answers 201 with the new ref's `RefInfo`. In this order: `authorizeChange` (`commit` onto
`scenario/<name>`, no paths, over the route's transport `rest`; 403 `forbidden` with
`details.reason`; called with an `mcp` or `interview` principal the service refuses `transport`,
since MCP and the interview never create refs, ADR-0013) → `from` resolves
(`ModelService.resolve`, a snapshot peeled to its commit; else 404 `ref_not_found`) → it shares a
merge base with `main`, the push rule of `git/push-policy.ts` (no `main` or none: 422
`unrelated_histories`; `main`'s own head needs no git call) → `GitWorkspace.createBranch` with
compare-and-swap from nothing (an existing scenario, also a concurrent create: 409 `conflict` with
`details.ref`) → one `ref-update` audit event through `recordAuditSafely`: origin `ref` (set by
the server, never a `CLIENT_ORIGINS` value), `old: null`, the new commit, no paths. No gate and no
compile: a new ref writes no content. The audit event also triggers the push mirror
(`mirroredAudit`, [Push mirror](push-mirror.md)). Tests: `test/scenarios.test.ts` on real copied
repositories.

## Archiving a scenario

**Archiving a scenario** (`archiveScenario`, same files, ADR-0004 update
2026-11-11): `POST /api/v1/scenarios/:slug/archive` (expert, scope `commit`, not `grantAware`,
`ScenarioParams`) answers 200 with `ArchivedScenario { name, archiveRef, commit }`. In this
order: `authorizeChange` (`commit` onto `scenario/<slug>`, no paths, over `rest`; 403
`forbidden` with `details.reason`, `transport` for an `mcp` or `interview` principal) → the
head resolves (404 `ref_not_found`) → under the scenario's key (`holdTarget`, below) no open
proposal targets the scenario (`openProposalsTargeting` in `proposals/store.ts`: every `open`
row, also a pending interview submission or an unfinished merge; else 409 `proposal_open` with
`ScenarioProposalsOpenDetails { ref, proposals }`) → still under the key, the archive name (`nextArchiveRef`, one `listArchiveRefs` of
`refs/archive/scenario/`, ADR-0004 clarification 2026-11-12): `refs/archive/scenario/<slug>`
for the slug's first archive, else `<slug>.<n>` with n one above its highest generation (a slug
re-created by the API or a push and archived again), so a re-used slug is never refused for
good → `GitWorkspace.archiveBranch` creates that ref at that head and deletes the branch
against it, both compare-and-swap in one `update-ref`
transaction (a head that moved or vanished: 409 `ref_changed` `{ expected, actual }`, and
neither ref changed; an archive name taken between the listing and the write by a different raw
object, including an annotation at the same peeled head: 409 `conflict` `{ ref }`, nothing changed
and a retry takes the next generation; only a legacy raw commit equal to this head is reused,
with `deleteBranch` CAS removing the branch) → one `ref-update` audit event, origin `ref`, the
old head, `new: null`, no paths. Archive refs are neither listed (`listRefs` reads branches and
tags) nor advertised (`ADVERTISED_REFS`). **No open proposal targets an archived scenario**:
`ProposalService.holdTarget(ref, task)` runs `task` under the key `target:<ref>` of
the service's `KeyedLock` (one server process, ADR-0001). An app create (`create`, uploads,
forms, MCP) re-resolves a scenario target under that key right before it writes its row (404
`ref_not_found` when it is gone, nothing written; a head that moved must still have the base on
its history, else `invalid_changes` `base-not-on-target`, as for a slug archived and created
again meanwhile); a push registering new proposals for a
scenario (`-o target=`) holds the key from `pre-receive` to its end (`lockPush`), so an archive
waits for the record or ran first and the push gets `unknown-target`. The archive waits for the
key `ARCHIVE_WAIT_MS` (10 s) at most (`KeyedLock.run`'s `waitMs`, `holdTarget`'s
`wait`): a push whose hooks stall would hold it up to `C4V_GIT_HOOK_TIMEOUT_MS`, so past the
bound the archive answers 409 `ref_busy` with `ScenarioBusyDetails { ref, retryAfterSeconds: 5 }`,
nothing changes and the archive that gave up never runs. `main` takes no key. Its
audit event triggers the push mirror like every ref update (`mirroredAudit`). Tests:
`test/scenarios.test.ts`; `test/scenario-archive-race.test.ts` injects the race at both ends
of an app create's row, with a re-created slug and in a push; `test/git-push-proposals.test.ts`
holds an archive back behind a real `-o target=scenario/…` push.

## Refreshing a scenario from main

**Refreshing a scenario from `main`** ("Aus main aktualisieren", `refreshScenario`,
`previewScenarioRefresh`, `scenarioConflicts` in `write/scenarios.ts`, routes in
`routes/scenarios.ts`, ADR-0023 update 2026-11-12, ADR-0004 update 2026-11-12,
ADR-0021 update 2026-11-12 "scenario refresh"): on the ref-level refresh core of
`proposals/refresh.ts`, with the scenario as the refreshed branch (`ours`, the first
parent; "proposal" in the conflict texts and in `take`) and `main` as the head brought in
(`theirs`, "target"). The source is `from` (ADR-0023 update 2026-11-14): `main` when
absent, or another scenario, with the same checks, gate and write, its head in place of `main`'s
(the conflicts route reads it as `?from=`; a moved or archived source is 409 `ref_changed` from
the CAS, a missing one 404). `POST /api/v1/scenarios/:slug/refresh`
(expert, scope `commit`, not `grantAware`, body `RefreshScenarioRequest { from?, expectedHead,
expectedMainHead, resolutions? }`, the proposal refresh's body limit) answers
`RefreshedScenario { name, commit, mainHead }`. In this order: `authorizeChange` (`commit` onto
`scenario/<slug>`, no paths, over `rest`; 403 `forbidden` with `details.reason`, `transport` for
an `mcp` or `interview` principal: MCP and the interview never refresh, ADR-0013) → the
scenario (404 `ref_not_found`) at `expectedHead` and `main` (404) at `expectedMainHead` (409
`ref_changed` `{ expected, actual }`, nothing retries) → `planRefreshMerge` (409 `merge_conflict`
for unrelated histories or conflicts without resolutions, 422 `invalid_changes` `up-to-date` when
`main`'s head is an ancestor of the scenario head, 422 `invalid_resolution`: markers refused, a
`.bpmn`, a binary file or a symlink takes a side only, 413 past `maxBytes`) → the gate
(`refreshGate`: 422 `compile_errors` only for an error new against both heads; on `main`'s side
the scenario's renamed keys of `mergeBase..head`, from the commits among its
`C4visual-Renamed-Key` trailers that `app_commits` names as the app's, `appCommitsAmong` of
`proposals/store.ts`, injected as `appCommits`, so a pushed rename maps nothing; no override) →
`ModelService.commitMerge` onto `scenario/<slug>` (parents [scenario head, `main`'s head], the
caller as author, `Merge main into scenario/<slug>` with `C4visual-Origin: merge` and no
`C4visual-Proposal`, compare-and-swap on both heads in one ref transaction: a head moved inside
the refresh is 409 `ref_changed` and nothing lands; the result's compile cached, one
`ref-update` audit event with the origin `merge` and the paths the merge changed). The fork
compare then counts 0 base commits. `POST …/refresh/preview` (scope `read`) runs the same checks
with every token scope and answers `ScenarioRefreshPreview` instead of `compile_errors`;
`GET …/refresh` (scope `read`) checks the rights and both heads and answers `ScenarioConflicts`
(`refreshConflicts`). No lock: the compare-and-swap decides, also against an archive. Open
proposals that target the scenario become stale as after any commit on it. Tests:
`test/scenario-refresh.test.ts` on real copied repositories.

## A counter-change of a merged proposal

**A counter-change of a merged proposal** ("Gegenänderung vorschlagen",
`ProposalService.counterChangePreview` and `createCounterChange`, `proposals/counter-change.ts`,
routes `previewCounterChange` and `createCounterChange` in `routes/proposals.ts`, ADR-0023
update 2026-11-15): `GET /api/v1/proposals/:number/counter-change` (expert, scope `read`) and
`POST` (expert, scope `propose`, 201 `ProposalSummary`). Both refuse every transport but `rest`
and every principal below Expert in the service (`forbidden` `transport` / `role`), then read the
proposal (`requireReadable`, a half-done merge finished first; for the `POST` a token's scopes
do not cap this read, `readingToWrite`: its scope is `propose` alone) and its heads
(`counterChangeHeads`): open is 409 `proposal_open` `{ proposal }`, declined or withdrawn 422
`invalid_changes` `no-changes`, the target gone 404 `ref_not_found` `{ ref }`, the merge commit
(the row's, else the `C4visual-Proposal` trailer on the target) missing 404
`proposal_head_missing`, not on the target 422 `base-not-on-target`. `planCounterChange` reads
the workspace files of the merge commit and its first parent, writes an unreachable commit on
the merge commit with the first parent's files (`writeCommit`, author `C4visual`, date 0, so the
same inputs give the same commit), merges it into the target head with `mergeTree` (`.bpmn`
whole) and answers the conflicts, or the workspace files that differ between the target head
and the merged tree (`readTree`) as `ReviewFile`s and `FileChanges`. The create runs under the
key `counter-change:<n>`: the target head is the body's `expectedTargetHead` (409
`ref_changed`), no counter-change of it is open (`counterChangesOf` in `proposals/store.ts`:
origin `review` and `origin_ref` the number; 409 `proposal_open`), no conflict (409
`merge_conflict` with `MergeConflictDetails`), something to take back (422 `no-changes`), then
`createInternal` with origin `review`, `originRef` the number and the message "<title>, Takes
back #<n> (merge commit <id>)." (limits, `authorizeChange`, the gate, the row, branch and commit,
the audit event). `summaryOf` sets `counters` from such a row (`counteredBy`: origin `review` and
a numeric `origin_ref`; a review-queue proposal has none); the detail of a merged proposal lists
`counterChanges`. No migration. Tests: `test/proposal-counter-change.test.ts` (a later change
elsewhere kept, the link both ways, one open at a time; a later change of the same lines, a
moved head, nothing left; KeyUser 403, a `read` token previews but does not create, an open
proposal 409).

## A scenario as a proposal for main

**A scenario as a proposal for main** (`ProposalService.createFromScenario`, route
`proposeScenario` in `routes/proposals.ts`, ADR-0023 update 2026-11-12):
`POST /api/v1/scenarios/:slug/proposals` (expert, scope `propose`, not `grantAware`) answers 201
with the `ProposalSummary`. The service refuses every transport but `rest` (`forbidden`
`transport`) and every principal below Expert (`role`) itself, then under the scenario's key
(`holdTarget`): the scenario and `main` resolve (404 `ref_not_found` `{ ref }`); the scenario head
is the body's `expectedHead`, the head the dialog showed (409 `ref_changed` `{ expected, actual }`); no proposal made from the current scenario is open (`openProposalsFromScenario` with `branchCreatedAt`, the
newest audit creation of the branch, origin `ref` or `git`: a proposal from an archived scenario
of the same slug does not count; 409 `proposal_open` `{ source, proposal }`); a merge base
(422 `unrelated_histories`); `changedPaths(mergeBase, head)` not empty (422 `invalid_changes`
`no-changes`); `authorizeChange` (`propose` onto `main`). No gate (the
scenario head is compiled once after the write, for the change summary, see "Change summary of files" in [proposals.md](proposals.md); a failure is logged and the proposal stands). Then the number, the row
(origin `scenario`, `source_ref`, `source_head`, migration `0025_scenario_proposals`) and its
`created` event (the scenario head) in one transaction, `createBranch` at the head with CAS
(conflict: row deleted, next number; failure: row deleted), one audit event origin `scenario`,
no paths. A crash between row and branch is reconcile case (c). The review's renamed keys and
moves (`appCommits`) add the scenario's app-written commits of `base..sourceHead`
(`scenarioAppCommits`: the commits with trailers, kept, then on every review `appCommitsAmong` in
`proposals/store.ts`, shared with the compare route); `appCommitsOf` skips the `created` commit
of a `scenario` proposal, the scenario's head, which may be a pushed commit, and every
`committed` event of origin `scenario` (the head "Vorschlag nachziehen" moved to): only
`app_commits` classifies the scenario's commits, so a pushed one carries no renamed keys and a
planned one stays planned after a follow. Tests:
`test/scenario-proposals.test.ts` (merge commit with the scenario kept, 409/422/404, re-created
slug, 403s, rename counted once, crash then restart).
`GET /api/v1/scenarios/:slug/proposal` (`scenarioProposal`, viewer, scope `read`, not
`grantAware`) answers the scenario note: the newest proposal made from the current
scenario, any status (`newestProposalFromScenario` with `branchCreatedAt`), `null` while none;
404 `ref_not_found` without the scenario. Tests: the same file (open, withdrawn, merged, a
re-created slug, every role, an invitee 403). An open one carries `follow` (its branch head,
the scenario head and `current` / `behind` / `diverged`, two `isAncestor` at most; left out
while its branch is gone).

## Vorschlag nachziehen

**"Vorschlag nachziehen"** (`ProposalService.followScenario`, route `followScenarioProposal` in
`routes/proposals.ts`): `POST /api/v1/scenarios/:slug/proposal/follow` (expert, scope
`propose`, not `grantAware`) fast-forwards the open proposal made from the current scenario to
the scenario head and answers its `ProposalSummary`. Following
ADR-0023: fast-forward only, no merge. Order: `rest` and Expert as
`createFromScenario`; the scenario resolves (404 `ref_not_found`) and is the body's
`expectedHead` (409 `ref_changed`); an open proposal from the current scenario
(`openProposalsFromScenario`, 404 `proposal_not_found`); under the proposal's lock it is still
open (409 `proposal_not_open`), its branch or head commit exists (404 `proposal_head_missing`)
and the branch is `expectedProposalHead` (409 `proposal_changed`); it does not contain the scenario head yet
(422 `invalid_changes` `no-changes`); a fast-forward, else 409 `proposal_diverged`
(`ProposalDivergedDetails`, nothing moves); `authorizeChange` (`propose` onto `main` on
`changedPaths(mergeBase(main, scenario head), scenario head)`). No gate, as at creation (the
new head is compiled once after the write, for the change summary, see "Change summary of files" in [proposals.md](proposals.md)). The scope is read first; then
`GitWorkspace.fastForwardBranch` (CAS on the head read), right after it the one audit event
(origin `scenario`, no paths), and in one transaction the row's head,
base (the new merge base with `main`), `source_head` (so `scenarioAppCommits` counts the
scenario's renames up to it), scope and, for the creator, the reset 'Rückfrage', with a
`committed` event (origin `scenario`, as a fast-forward push records one). A follow whose
transaction failed is finished from the write intent it recorded before the fast-forward, by
the next read or write or the reconcile (`finishWriteIntents`, [proposals.md](proposals.md)
"Write intents"); the same follow sent
again (branch, row and `source_head` at the scenario head, `expectedProposalHead` an earlier
head) answers 200 with the summary and writes nothing. Tests:
`test/scenario-proposal-follow.test.ts`.
