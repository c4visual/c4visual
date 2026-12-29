# Interview provider coordinator

`ai/interview-agent.ts` is the private concrete Anthropic loop used by the transport.
`app.interviewAgent.turn(...)` takes an authenticated actor with the private exact-login hash,
writer capability, revision, durable request UUID, locale and bounded answer. It claims through
`InterviewSessionStore` once; a duplicate request never launches generation again. It binds the
real draft host and advances one shared cursor through tool changes and `publishHistory`.
No provider tool submits a proposal or commits architecture.

- Freeze the full native SDK body, including `stream:true`, before counting. Persist its bounded
  turn/ordinal UUIDv8 and request hash; `runBudgetedCall` admits EACH generation separately.
  Complete final usage settles even when a later permission check rejects the response. Unknown
  usage, refusal, truncation, transport error or duplicate admission never authorizes tool execution.
  There is no automatic model/credential fallback or SDK tool runner around budget admission.
- `interview-history.ts` stores native message/prefix JSON as private string values inside JSONB,
  preserving object order, opaque thinking/signatures and actual tool IDs. Keep exact pairs and
  all native content; never recreate history from public transcript text. Persist a complete
  assistant tool-use message before execution. After interruption, close its actual pending IDs
  with honest unknown/interrupted results and read the accepted draft; never blindly replay them.
- `interview-prompt.ts` pins the fixed tool/system prefix, then appends scoped own-department data,
  catalog key/kind/name only and each participant answer. The system text names other
  departments' roles (key/kind/name from `search_elements`) as read-only performer candidates
  (ADR-0017 update 2026-11-11). The fixed system cache marker and
  automatic ephemeral conversation-tail marker use the same default five-minute TTL; earlier
  native messages are never rewritten to move markers. Local fixtures prove request shape and
  native-prefix preservation, not actual provider cache hits or currency savings. It excludes generated XML, other
  departments and eval expected outputs. Locale and stale accepted-preview/replay issues are
  explicit context. The system text says to draft each described process with `draft_process`, so
  it gets a generated diagram (`addProcess` alone yields no BPMN), and to give a DSL-only draft
  process its diagram with `draw_process_diagram`. A step whose performer the participant
  does not know stays in the department lane with an open point naming the unknown performer, and
  a role's usage of a system is recorded only when the participant states it: a step's system is
  a step link, not a usage (both pinned in `test/interview-process-diagram.test.ts`). A late
  refusal is not proof of rollback; accepted revision/intent is authority. The tool schemas carry
  the operation field descriptions of `@c4visual/api-contract`: `MANUAL_STEP_DESCRIPTION` on
  `manual`, `SYSTEM_CATEGORY_DESCRIPTION` on `addLocalSystem.category` (the spec's
  known values; `interview-category-schema.test.ts` reads them from language specification §7, hence the spec is
  a `test` input in `turbo.json`) and `LANE_PERFORMER_DESCRIPTION` on a lane's `performer` (the department lane and open point for an unknown performer).
- Engineering limits are 8 provider calls / 16 serial tool executions per participant turn
  (the last call, and one after the sixteenth tool, has no tools so the turn ends with a reply),
  80 participant turns, 16,000 answer bytes and 2,000,000 private journal bytes. Limits stop
  resumably without silent compaction or dropping accepted draft intent. These are separate
  from token budgets and the trusted 200-operation confirmed-submit allowance.
- A tool with `runTogether` (`link_document`, #695) gets the uses of it that stand in a row in one answer together, as many as the limit
  leaves; the checks, events and tool results stay one per use.
- The turn-start preview runs as the writer's task (`drafts.preview(…, "turn")`, the interview id
  as pool key). A `CompilePoolError` there stops the turn before the participant's text is
  published or any provider call starts: `queue_timeout` as `draft_queue_timeout` (InterviewStates
  G), every other reason (capacity, `session_busy`, `execution_timeout`) as
  `draft_unavailable` (state F); the turn is released, so a fresh answer resumes. An abort
  still stops as `interrupted`. The failed turn row keeps that stop (`interview_turns.stop_reason`,
  `SESSION_TURN_STOP_REASONS`; migration `0021_interview_turn_stop_reason`, and
  `0022_interview_turn_queue_timeout` adds `draft_queue_timeout`): a repeat of its request id
  answers `duplicate` with that reason instead of `request_not_completed`, so a client whose first
  response was lost still keeps the text and sends it as a new request.
- Local aborts target exact invalidated turn IDs or a lifecycle-invalidated interview. A 500 ms
  cross-process poll is best effort, excludes same-turn revision changes, and never replaces the
  canonical SQL checks before every accepted publication. Adjacent text deltas coalesce before
  live disclosure checks (first immediately; later incoming deltas at 128 characters or after
  100 ms since the last flush, plus final complete flush),
  avoiding one SQL authorization cycle per tiny token delta. No SQL transaction spans provider IO.
  Every delivery, including the final buffered flush after SDK completion, has an independent
  five-second ceiling and races turn cancellation. The private `onText(delta, deliverySignal)`
  sink must check that effective signal after its own awaits and immediately before emission;
  promise cancellation cannot undo an emitted side effect. A lower-only constructor bound is
  for owned fixtures, never a public setting. Late timeout/rejection stops and releases the turn
  without discarding already settled usage or accepted draft operations.
- **Per-event liveness check** (`assertLive`): before every observed event, text flush,
  count, generation and tool, the turn reads everything again, nothing is cached across checks:
  `actor.principal()` (two statements, see live login revalidation), then `sessions.readLive`:
  ONE plain SELECT of the policy, the interview, the session row without its content and the
  exact login, no lock and no transaction, with the clock read after it. It sees every
  revocation committed before it. It is a check, not a boundary: it was a locked
  `readForAuthenticatedParticipant` before, while the publications (`publishTurn`'s login lock)
  and the stream's final disclosure (the transport's guard) keep their locked reads, and it
  materializes no expiry (an ended lifetime reads as not live). Its policy replaces a separate
  `readAiSettings`, and the call loop takes the model and limits from it (an AI disable seen
  there interrupts the turn, as at every other check). The issue's other option, skipping a
  repeated check while a revocation generation stays unchanged, was not taken: it is fail-closed
  only if every revocation path (logout, offboarding, role and mapping changes, IdP groups,
  invitation revocation, AI disable, expiry by the clock) bumps that generation, and one
  forgotten path would let a turn stream on. Fewer statements per check keep every check
  complete. A `readAiSettings` that finds its row needs no insert (one statement). One persona
  batch (three interviews) ran about 3,700 statements and 300 transactions before, about 2,000
  and 250 after. `test/interview-agent-revocation.test.ts` pins logout, role loss, invitation
  revocation and AI disable, committed on another server during a turn, against the next
  observed event, with the poll's timer faked away.
- **Fence probes and locked reads**. A locked access (`locked`/`lockedLean`, both through
  `transact`) is one transaction: identity FOR UPDATE, policy FOR SHARE, the session row FOR
  UPDATE with materialized expiry. A **fence probe** is one plain SELECT of the interview, its
  session row without content and the policy (and the turn row), no lock, no transaction, the
  clock read after it, no materialized expiry (an ended lifetime refuses as `not_active`; the
  next locked access materializes it). A probe is a check, never a boundary: whatever it lets
  pass is checked again under the locks of a publication or a final disclosure.
  - Fence probes: `readLive` (the agent's `assertLive`, above); `probeTurn` (the checks of
    `readTurn`: writer, availability, active status, ready replan, revision, active turn and the
    claimed turn row) in the draft service's `check` around every worker wait (`mutate`, the
    tool host's `snapshot`), the tool host's `authorize`, `bindTurn`'s department read and
    `publishHistory`'s early check; `probeForParticipant` (the visibility of
    `readForParticipant`) in the preview's `check`; `probeReview` (the checks of
    `readForReview`: writer, no running turn or replan, exact login, lifetime) in the review's
    `check` around the confirmation and submit worker waits (`interview-submit.ts` `plan`). Each
    runs beside the live principal (grants, roles, exact login), as the locked read it replaced
    did.
  - The review's intent check compares a digest PostgreSQL computes (`intentDigest` in
    `session-store.ts`: SHA-256 of the content without `transcript` and `providerHistory`, the
    fields `freezeInterviewIntent` leaves out; equal jsonb has equal text). `readForReview` returns
    it from its locked row (one statement more), `probeReview` selects it instead of the content;
    nothing is stored, so no write can leave it stale. `prepareConfirmation` and
    `claimSubmission` compare revision, base commits and the JS intent hash again under their
    locks.
  - Stay locked: every write (`claimTurn`, `publishTurn` with its exact-login lock,
    `finishTurn`, replan, confirmation, submission); the reads whose content the caller uses
    (`readTurn` in `mutate`, `snapshot` and the agent's history reads; `readForParticipant` at
    the preview's start; `readForReview`, `readForWriter` in the replan's intent check); and every
    final disclosure: `readForAuthenticatedParticipant` (the preview's answer, the session routes)
    and `readForDisclosure` (the stream's guard).
  - Without content (`lockedLean`, the same locks): `publishTurn` with a complete content,
    `finishTurn`, `claimTurn` and `readForDisclosure`; also every locked access whose
    callback and callers never use the content: `read` (`LeanSessionSnapshot`: the session
    routes' `access` and `output`, which reads again for its answer, `acquireWriter`, the resume's
    last read), `checkWriter` (the checks of `readForWriter`: the turn's and the draft's first
    read, the replan's check, the stream route's check), `submission`, `begin`, `acquire`,
    `heartbeat`, `pause`, `finishReplan`, `reopen`, `refuseConfirmation`, `maintain` and the
    submit's execution claims (`claim`/`check`/`releaseSubmissionExecution`, `abortSubmission`).
    Invitation admission and listing and the cancel route select the row without content too.
    `publishTurn` given a function derives the new content from its locked row: `publishHistory`
    reads no content before it.
  - The stream guard: neither side relies on the other. The agent's `assertLive` is the turn's own
    fence (it interrupts the turn, also for callers without a sink); the transport's guard is the
    disclosure boundary for whatever reaches the wire. The guard's `readForDisclosure` returns its
    locked policy, so it reads no separate `readAiSettings`, and it loads no content (about
    25 KB per text chunk before).
  - One persona batch (three interviews) ran 243 locked transactions before, 152 after (32 of
    them without content), 134 (the 18 review checks, each with content before);
    `test/interview-persona-runner.test.ts` ("full opt-in") bounds them at 144, below 152. Of the
    134, 102 loaded the content and 69 after (`read` 9, `submission` 12,
    `checkWriter` 6, `begin` and `acquire` 3 each are lean now); the test bounds those at 72.
    The 69: `publishTurn` with a function 21, `readTurn` 12, `readForReview` 9,
    `readForAuthenticatedParticipant` 9, `readForParticipant` 6, `prepareConfirmation`,
    `confirm`, `claimSubmission` and `completeSubmission` 3 each.
- Disabling AI commits policy and durable claimed-turn invalidation together. Lock order is
  policy -> session -> turn; the cancellation route's session -> turn order must remain compatible.
  Clear only matching active-turn associations, preserve lease/status/intent/retention, and never
  revive those old turn IDs after re-enabling. Local cancellation runs after commit and targets
  only the returned old IDs, so it cannot abort a new re-enabled turn by accident.

`AppDependencies.interviewAnthropic` accepts a concrete SDK instance for owned loopback HTTP tests;
it adds no provider abstraction or installation endpoint. Full HTTP/SSE schemas, the participant
chat and confirmation/submit/recovery live elsewhere. Scripted provider
responses test orchestration; they do not establish the model-quality bar of the quality gates.
