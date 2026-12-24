# Durable interview submission recovery

`ai/interview-submission-recovery.ts` runs before generic proposal reconciliation and lifecycle
maintenance at startup, and retries periodically. It claims a short SQL execution version/token
on the enduring attempt, independently of the participant's browser lease. Worker/Git I/O never
runs inside SQL transactions. Original and recovered producers share an attempt-locked SQL-only
operation/head/created-event finalizer; a former producer returning after its actual Git CAS
cannot append a second batch/event after another execution completes it.

Recovery replays frozen intent with the real worker at its accepted original/pinned bases through
`InterviewDraftPlanner.verifyStored`. This is a read-only semantic verifier, not a synthetic
Principal or permission bypass. It retains all strict intent, original-path ownership, trusted
200-operation, scope, no-new-errors and BPMN coverage checks. New content commits still require
`createInterview`'s live actor and fresh SQL execution/lifetime/login admission. Admission is not
an atomic promise across the subsequent physical Git CAS: CAS plus exact content verification
contains already-admitted writes. Recovery itself never creates a new content commit.

An owned absent/base-only partial is CAS-cleaned and returned to fresh review with accepted
intent retained and consent invalidated. A real exact content commit can finish its metadata and
canonical association without a cookie; expired/cancelled/abandoned sessions keep their terminal
status, deadline, pruned content and generation, so this cannot revive participant access. Unknown
or forged content is never adopted/deleted. At the finite terminal cleanup deadline, after an
actual unsuccessful recovery and expired execution, it becomes an enduring unique `quarantined`
attempt with raw intent removed. Its public result is `unresolved`, not `submitted`. Every
non-completed associated number stays outside ordinary proposal reads/writes/reconciliation.

Migrations `0019_interview_submission_recovery` and `0020_interview_submission_quarantine` are
additive upgrades. `interview_proposal_evidence` retains strict shared operation/process summaries,
all authored unsupported statements and exact split/join/data/writer evidence, bound to immutable
attempt confirmation/plan/result hashes and the actual initial commit. It contains no transcript
or provider blocks. `readInterviewProposalEvidence` checks that association, the initial operation
summaries and recomputed result hash; later review commits/closure never replace the initial fact.
Completed legacy attempts receive a carrier only after real replay and exact historical proof.
The periodic sweep selects pending attempts and completed attempts that still have intent but
lack an evidence row. A page of 50 candidates is ordered by attempt ID. An idle sweep reads only
the candidate query and never loads a completed attempt's intent for an existing carrier.
The submit (`createInterview`), the recovery and this backfill bind the replay to the stored
attempt with one check, `replayBound` in `proposals/interview-submission.ts`: base commit, plan,
result, confirmation and content hashes, the plan's content hash of its base and changes, and the
replay's changes, plan and intent.

`ai/interview-submission-proof.ts` holds the conditions that the write fence, the session store
and the proposal's metadata step and verification share: who owns the execution
(`ownsExecution`), the stored operation batch with its commit (`expectedBatch`), the `created`
event (`isCreatedEvent`) and the evidence (`proposalEvidenceOf`). How many batches and events a
step accepts differs on purpose and stays with the step (the metadata step accepts none yet). The
fence reads the clock once, after its login read, so it checks the claim first
(`holdsExecution`) and the lease last (`leaseExpired`).

Finite cleanup records an explicit unavailable marker if historical evidence cannot be proved;
it does not manufacture approximation flags. A missing historical proposal row cannot satisfy the
carrier FK: its static `submission_evidence_unavailable` issue is written after the session's
prune reset and survives repeated sweeps, while immutable attempt receipt/hash remains. With no
verifiable closure row, cleanup uses known submission time plus the configured closed-proposal
transcript duration as the partial-restore fallback; it does not claim the proposal closed.

The admin's account of it is `docs/operate/interview-submission-recovery.md`; the recovery states
and operator limits are below.


Ordinary reads keep logically expired `submitting` content masked. After a real unsuccessful
recovery releases its attempted execution claim, maintenance uses the immutable logical started
expiry plus `expiredCleanupDays`; at that finite deadline it records expired identity/quarantine
and prunes raw input. A live recovery keeps its consent/input. Eligibility uses the released
claim, not an assumed counter value, so the first recovery of a migrated 0018/version 0 attempt
works too. No new propose/proposal-only grant is created by cleanup.

Recovery runs once in `onReady` (before the proposal reconcile), then every
`SUBMISSION_RECOVERY_INTERVAL_MS` (a minute; `AppDependencies.submissionRecoveryIntervalMs` for
tests). The interval starts in `onReady` after that first run, like every other schedule, never in
`buildApp`: `main.ts` builds the app before it waits for and migrates the database
(`test/submission-recovery-schedule.test.ts`).

Recovery has its own preClose abort controller. Closing stops new pages/attempt admission and
aborts bounded worker verification before HTTP/worker drain; onClose awaits only the already
started run. The actual-ready app test holds its first real replay, starts close, then proves the
next durable attempt remains unclaimed. Admitted Git writes are still governed by CAS and durable
verification, not a false promise that shutdown rolls them back.

## Recovery states and operator limits

Confirmed intent is persisted before a proposal side effect. A response loss is an unknown outcome:
retry the same interview, rather than creating a fresh proposal. Human confirmation/submission does
not call the AI provider and continues to work AI-off, keyless or over budget.

| Durable point at interruption | Recovery outcome |
| --- | --- |
| Before claim | No proposal write; normal explicit confirmation/submit remains possible. |
| Claim or number only | Once the producer's execution lease (taken with the claim) expires, abort the owned empty attempt; retain accepted draft and require fresh review. While the producer's lease is live (taken with the claim, renewed on each execution check), recovery leaves the attempt alone. |
| Proposal row, missing/base-only branch | Verify canonical ownership; CAS-remove only the base-only branch and remove its partial row; return to review. |
| Content CAS succeeded, result/metadata lost | Replay frozen intent at its accepted base with the actual worker; verify exact files/paths/modes, parent, signatures, message and canonical SQL association; finish one metadata batch/event. |
| Metadata partly persisted by an older process | Refuse conflicting metadata; insert only missing exact entries under the attempt execution lock. |
| Verified content/metadata, session association pending | Complete the enduring association without requiring the lost cookie; preserve cancellation/expiry/pruning and never restore grants. |
| Completed, response lost or proposal later closed | Return the same minimal receipt to its exact live authenticated owner; never allocate another proposal. |
| Foreign/forged/ambiguous/missing content | Keep private and unresolved; never trust a trailer or delete/adopt an unverified content commit. |
| Terminal cleanup deadline, unsuccessful recovery | Expired execution becomes durable quarantine; prune sensitive intent, retain identity/hash/number and explicit non-success. |

Startup handles canonical interview recovery before generic proposal reconciliation and transcript
maintenance. Periodic recovery retries the same attempt; a version/token lease serializes separate
processes. The ordinary proposal allocator never reuses a number reserved on any attempt. Pending,
aborted and quarantined partial rows remain outside ordinary proposal surfaces. Existing raw
workspace/Git privileges remain governed by their own policy; these guards are not a secret-ref ACL.

Only a live authenticated actor may admit a **new** content write. The SQL admission check ends
before physical Git I/O. A write already admitted when a later cancellation arrives is contained
by Git compare-and-swap and verified idempotency; recovery makes no cross-store rollback promise.
Cookie-independent recovery may finish an already committed exact result, not generate new content.

Typed proposal evidence is retained separately from transcripts/consent input. It preserves the
actual operation/process summaries, unsupported statements and XOR split/join/data/writer facts.
Read verification recomputes the stored result binding. Real historical replay may backfill a
legacy completed proposal's evidence, including after review closure; unavailable proof gets an
explicit unavailable marker rather than invented process coverage. Raw cleanup uses the configured
terminal/closed-proposal deadline. For a partial restore missing its historical proposal row,
known submission time plus the configured closed-proposal transcript duration is the finite
fallback; a static unavailable issue and minimal original receipt/hash survive cleanup.

A normally expired interview can still have durable status `submitting` while its outcome is
unknown; reads mask its content without guessing the write outcome. Once an actual unsuccessful
recovery releases its claim, maintenance applies the logical expiry plus the configured expired
cleanup period. At that deadline it records expired/quarantined metadata and removes raw input.
An active recovery lease preserves input/consent until completion or a later recovery attempt.
The same rule covers pending attempts migrated from 0018.

Server preClose stops new recovery pages/claims and interrupts bounded worker verification;
current already-admitted work remains subject to the durable fence and Git CAS. Shutdown does not
promise a rollback across SQL/Git.

No automatic process repairs unknown content, recreates missing architecture objects, trusts a
trailer as authority, changes `main`, or sends data to a provider. Operators should preserve the
repository and database together when restoring backups. A quarantined outcome requires inspection
of both stores; it must not be represented as a successfully submitted proposal.
