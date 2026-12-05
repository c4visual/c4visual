# Deterministic interview confirmation and submit

`ai/interview-submit.ts` supplies the authenticated deterministic review/submit routes. It has no SDK/provider or budget admission dependency.
`acquireWriter` uses the separate authenticated review admission path: keyless/AI-off human
review does not relax provider/draft admission. `prepare` and `submit` pin one main SHA and call
`InterviewDraftPlanner` with its trusted `singleTask` option. The separate `interviewReplay`
worker request compiles that pinned base and applies the full original accumulated intent in
one scheduler task; it retains normal interview quotas/cancellation/timeout behavior and all
scope, original-file ownership, 200-operation, no-new-errors and referenced-BPMN coverage checks.
No compiler runtime is imported into the server main thread.

Migration `0018_interview_submissions` adds a nullable prepared confirmation to the session and
an enduring attempt table. `interview-confirmation.ts` explicitly selects architecture intent
(operations, generated BPMN, summaries, points, plan hash and private draft bindings); transcripts,
provider history and credentials never enter the consent snapshot. Its hash binds UUID,
revision/generation, original/pinned bases, actual architecture and exact typed process evidence.
The result hash covers the real changed-file plan hash, operation summaries and all carried
unsupported/approximation evidence, so an unrelated main SHA alone does not force reconfirmation.
`confirm` requires the exact prepared ID/hash/revision and literal affirmative consent. Returning
to conversation is an explicit `reopen` that invalidates consent without discarding accepted intent.
A refused replay preserves that intent and indexed unresolved issues; ordinary history publication
does not silently clear those issues. Preview is stale until a real successful replay clears them.

`claimSubmission` serializes identity/policy/session/exact-login and persists confirmed→submitting
plus its immutable plan before cross-store work. One partial unique index allows only one pending,
completed or quarantined attempt per interview; completion remains unique after proposal closure. A concurrent
caller receives that same attempt/result even when its outstanding worker loses the writer fence.
The claim clears the writer lease; it neither marks submitted nor ends the propose grant. Provider,
compiler and Git work never run inside that SQL transaction. The same insert also takes the
launching producer's first execution claim (version 1, token hash, `INTERVIEW_LEASE_MS` lease) and
returns it with `{ launch: true }`: a recovery tick, status check or peer process that runs
right after the claim sees a live lease and leaves the attempt alone, instead of aborting it as a
crashed one. A producer lost right after the claim is recoverable once that lease expires;
`claimSubmissionExecution` is recovery's takeover of an expired/released claim (a migrated
version-0 row with no lease is claimable at once).

`ProposalService.createInterview` is a trusted internal bridge, not a request-selected flag. It
loads the owner, original confirmation, exact files/operations/metadata, attribution and hashes from
the SQL attempt and compares the real staged worker result with them. The existing private proposal
writer still performs authorization, gate, row→branch→content commit→operation metadata→head→created
event. The number is durably reserved on the attempt before the proposal row. Ordinary creates
keep their rollback behavior; an interrupted interview create preserves its known partial state for
the submission recovery. Pending canonical numbers are absent from generic proposal lists/activity/ref labels and
refused by proposal detail/mutations/Git push entry points. Generic reconcile leaves their partial
state intact. This is not a claim that raw workspace/Git capabilities hide every commit/ref.

`C4visual-Interview` and `C4visual-Interview-Attempt` are UUID lookup hints only. Completion verifies
actual parent/base, full workspace contents, exact changed paths/regular-file modes, author/message,
SQL owner/origin/target/head, exactly one stored operation batch and its created event. The author
is frozen through `authorOf`. Older Git strips periods along with other punctuation at the
edges of the name and email, while newer Git preserves the periods. Recovery accepts either
complete spelling so it also works after a Git upgrade.
The commit's author and committer must match. The final
SQL transaction binds the proposal number and completed attempt while marking the interview
submitted. Proposal-only rights continue to use the canonical association, never trailers.
After an accepted durable claim, response loss is an unknown/pending outcome; retry never executes
the cross-store write again. Recovery and public activation are owned by the service described below. Retention prunes nonpending sensitive attempt payloads with session content while
retaining identity, hashes and minimal receipt. Pending payloads remain until durable recovery.


`ai/interview-submission-fence.ts` rechecks content-write authority after awaited branch creation:
fresh principal/grants first, then identity → policy → session → attempt → exact-login SQL locks,
with a fresh clock after the final wait. The attempt must remain pending and match the accepted
revision/generation/confirmation; the interview lifetime and exact login must still be live even
for an owner retaining an Expert role. AI enabled/key/budget remain irrelevant. The SQL transaction
ends before the Git content write; this is admission after preparation, not a cross-store atomic
transaction. Completed content's metadata can be verified/finalized without inventing a new content
write. Generic proposal lookup loads its row before checking the authoritative pending association,
so an initially missing proposal cannot appear between a negative pending check and row lookup.

Expected file verification uses GitWorkspace's existing text-read contract: CRLF→LF and exactly
one initial UTF-8 BOM removed. Raw writes retain that BOM. Live, recovery and historical checks
also compare every changed upsert's actual Git blob id with its literal LF-normalized UTF-8 bytes
(including the BOM), using the repository's SHA-1 or SHA-256 id format. Equal decoded text never
waives a missing/changed BOM or other byte mismatch. Accepted raw fallback text and the
frozen consent/intent hashes retain the original input; canonicalization is local to the expected
read view, never a global rewrite of drafts or history. Existing path/mode/parent/operation/event
checks remain in force. The planner supplies changed files only; no-op operations add no new
file-diff requirement.

The minimal pending/completed retry receipt also performs its exact-login check after its attempt
query and captures the clock there. Ending propose access does not end receipt idempotency, but
an expired login never receives even that minimal result after an awaited SQL lookup.

First responses use that same final authenticated receipt read for both completed and pending
outcomes, outside the recovery catch. Cookie-independent completion preserves accepted durable
content if logout/expiry happens during verification or metadata completion, but no receipt is
disclosed to the ended login and 403 is never flattened into an apparently usable pending result.
