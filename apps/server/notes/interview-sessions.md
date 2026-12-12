# Interview sessions

The invitation's UUID is the canonical interview identity: `interview_sessions.interview_id` is
its primary/foreign key, and turn claims, cancellation and later proposal `originRef` use that
same UUID. There is no second public session identity. `ai/session-store.ts` stores pending
operations, generated BPMN, transcript, summaries, open points and accepted/candidate bases in
PostgreSQL; architecture truth remains the Git workspace. Migration `0016_interview_sessions`
adds sessions and durable turn requests. This foundation does not submit a proposal or run a
provider loop.

- **Ownership:** lock the identity, current policy and session in that order. A writer receives a
  random 32-byte token; only its SHA-256 hash is stored. The 60-second SQL lease and generation
  work across server processes. A second tab receives `writable:false`, no token and the current
  lease expiry until explicit takeover or lease expiry. Takeover rotates token/generation,
  aborts claimed turns and invalidates stale replay callbacks. Heartbeat and `acquire` with the
  tab's own writer (same generation and token hash, `sameWriter`) renew its lease, also one that
  lapsed while a background tab's timers slept (#394): only a takeover, pause, submission or
  ended lifetime changes the writer, so no other tab can own it meanwhile. The renewal keeps the
  confirmation and `needsReconfirmation`; a lapse that fenced a claimed turn or replan claim ends
  them on renewal (`renewLease`: the turn `aborted`, `replanning` back to `replan_required`,
  `cancelLocal(id, "writer")`), so a renewal never revives either. Every other writer action
  still needs a live lease (`requireWriter`). After a lapse another tab acquires without explicit
  takeover (new generation, the confirmation dropped), and the old token is then refused
  (`writer_lost`). Best-effort local compiler cancellation runs after durable invalidation; its
  failure cannot undo the SQL fence or hide an acquired token. `cancelLocal(id, scope)`: a
  takeover or pause passes `writer` (the turn and the writer's pool slot stop; a participant's
  read-only preview keeps its own slot), materialized expiry passes `session` (the preview stops
  too). Invitation revoke/cancel/expiry routes cancel both.
- **Turns and retries:** a unique `(interview_id, request_id)` claim and input hash are committed
  before external work; the same request never grants launch twice, and changed retry input
  conflicts. One active turn owns successive tool publications. Each publication requires the
  current token, generation, turn ID and revision and returns the next revision fence; another
  turn/direct draft apply must wait. Old completion cannot release a newer owner or turn.
  `publishTurn` is an internal trusted replacement boundary: its caller supplies real worker,
  planned-path and gate validation before publishing; SQL persistence is not draft validation.
- **Orphaned turns and replans:** a turn is released by its own `finishTurn`, a takeover, pause,
  expiry or AI-off fence; a replan claim by its `finishReplan`, a takeover, pause or expiry. A
  turn or replan whose process was killed has none of them while the participant's tab
  keeps its lease alive (heartbeat and `acquire` with the tab's own writer only renew the lease),
  so the start releases them: `releaseOrphanedClaims` runs once in `onReady`, before the server
  listens, and in one transaction marks every `claimed` turn `aborted`, clears every
  `activeTurnId` and sets every `replanning` session that holds a claim id back to
  `replan_required` without it, as a takeover does (one process per
  install; a second process started beside a running one would interrupt its turns and replans,
  whose next publication or `finishReplan` then refuses). Like the AI-off fence it keeps the
  accepted draft and transcript, status, writer, lease, retention and the budget rows; a repeat
  of the lost request id answers `request_not_completed`, a new answer starts a turn, and the
  next resume claims the replan again. A late `finishReplan` of the lost claim writes nothing: it
  refuses `replan_changed` on the state and, beside a newer claim, on the claim id. It logs the
  two counts only. A submission is neither and stays with its recovery.
- **Release at a turn's end:** the agent's and the correction's `finally` call `releaseTurn`:
  `finishTurn`, tried again at once when the storage failed (`service_unavailable` or an error
  that is no `ApiProblem`), `TURN_RELEASE_ATTEMPTS` (3) times in all, no delay and no timer, so
  nothing outlives the request. `false` and every other refusal are final. Each failed attempt
  is the store's "Interview SQL operation failed" line, the last one the caller's cleanup-failed
  line. Not covered: a storage that stays down for all attempts, a publication whose commit
  succeeded while its answer was lost (the fence is a revision behind, `finishTurn` answers
  `false`) and a `finishReplan` that fails in a running process; each holds its claim until a
  takeover, pause or the next start. A general fix is a turn lease (a column and a migration).
- **Activity and expiry:** first start and accepted notice version/time are immutable across
  retries. Begin with a newer `INTERVIEW_NOTICE_VERSION` on a live session that accepted an older
  notice updates only the notice version and its acceptance time; `claimTurn` refuses
  `notice_changed` until then, and the session read reports `noticeAccepted`. Begin, real participant turn admission, pause and resume establish activity, and so does a
  review action (prepare, reopen, refused replay) that turns `paused` into `active`, the return
  when AI is off and the review writer never resumes; reads,
  heartbeat and provider/tool publications do not renew participant retention. Each access uses
  current configured policy and the earlier stored deadline: loosening policy/read/heartbeat
  alone cannot extend it. Both active/paused absolute limits count from the original first start.
  Idle expiry becomes `abandoned`; absolute expiry becomes `expired`. Materialization commits the
  logical deadline, clears leases/claims and fences outstanding work even when the requested
  action deliberately refuses. Unexpected SQL failures roll back the transaction, never report a
  committed fence, and do not run post-commit local cancellation. `submitting` is left to durable recovery, not blind expiry.
- **Resume:** the route resolves one pinned current-main SHA. Empty intent can initialize on that
  base; nonempty moved-main intent remains `replan_required`, preserving ordered operations, raw
  fallback text, generated XML and the last accepted content/base. The previous preview is stale,
  and previous confirmation needs revalidation. `ai/session-replan.ts` claims replay durably,
  runs an optional trusted `InterviewReplan` outside SQL locks and accepts only a still-current
  completion. Missing production adapter means blocked replay, never mock semantic success.
  `AppDependencies.interviewReplan` is the injection port still owns the real Git/worker/
  permission/gate replay. The HTTP coordinator observes request abort and premature response
  close; a disconnected or superseded callback cannot publish a successful current preview.
- **Public projection:** `GET /api/v1/interviews/:id` and begin/writer/heartbeat/pause/resume are
  session-only, owner-filtered and interview-transport/grant-aware. Reads expose invitation/status,
  availability/notice, lifecycle and fence metadata, transcript, summaries and indexed open/replan
  issues. They exclude complete provider blocks, raw generated XML, operations, plan hash, lease
  hash and plaintext writer token. Only the writer acquisition response carries its token.
  Lifecycle responses use `Cache-Control: no-store`, including the token-bearing acquisition.
  A final disclosure read follows availability and budget loading (no SQL follows it); the
  budget is read only for a started status (`active`, `paused`, `confirmed`, `submitting`), so an
  idle tab polling a not yet started or ended interview runs no budget query, and its largest
  counted input is one lookup on the index `ai_budget_calls_interview_input`; ended states return `session:null` even
  when the owner has an ordinary architecture role or another invitation's read grant.
  `readForParticipant` also hides contents once a submitting lifetime ends, without changing
  that pending submission's recovery state or completed association. Internal `read` (without the
  content) remains available to trusted lifecycle/recovery code.
- **Cleanup:** `ai/session-maintenance.ts` runs at startup and daily, without overlapping local
  sweeps, scanning UUID keyset pages of 100 rather than loading every identity at once. Every
  store access already enforces logical expiry before a sweep. Cancellation uses its actual
  timestamp; idle/absolute expiry uses the crossed logical deadline, so downtime does not reset
  retention. Current policy gives separate cancelled/expired/abandoned cleanup periods (initially
  30 days each). Submitted content is eligible only after a matching interview-origin proposal's
  actual merged/declined/withdrawn closure plus `closedProposalTranscriptDays` (initially 90), not
  submission time, an absent proposal branch or an unverified association. Pruning empties content
  and replan issues, marks `contentPrunedAt` and invalidates writer/revision state. Identity,
  proposal, audit, durable turn/idempotency and budget/accounting rows remain. Shutdown stops the
  timer and waits for an active sweep; failures are logged and can be retried by the next run.

Recognized SQL query failures return safe `service_unavailable`/503 with `dependency: interview_storage`;
SQL parameters and original database errors are not attached to that response or the local log.
The draft replay and tool loop, the participant shell and its history, the durable proposal
association and recovery, and the post-submit read/comment grants live in their own modules. A
service port or seeded SQL association in a test does not implement them.
