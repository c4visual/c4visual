# Interview stream contract

`interview-stream.ts` exports strict `InterviewTurnRequest`, `InterviewStreamEvent`,
`InterviewTurnStop`, `InterviewStreamTool` and the documented `INTERVIEW_STREAM_LIMITS`,
`INTERVIEW_STREAM_TOOLS` (the interview draft tool names, `draw_process_diagram`, plus
`unknown`), `INTERVIEW_TURN_STOP_REASONS` tuples. No SDK/provider types or Node/DOM
APIs enter this package. The pure byte checks reject oversized or malformed Unicode strings.
The request's `text` also refuses a NUL character (U+0000), which the session's `jsonb` content
cannot hold: an ordinary `bad_request` before any claim.

`interviewTurn` is `POST /api/v1/interviews/:id/turn`, viewer/grant-aware, session-only. Its strict
body is `{writer,revision,requestId,locale,text}`, never a client model, context or operation.
The descriptor's response schema describes EACH SSE JSON data frame, not a JSON document for
the complete response. A consumer uses explicit fetch streaming; the ordinary JSON callApi helper
is not a stream parser. Ordinary pre-stream errors retain the shared ApiError/status behavior.

Events are started, text, safe tool activity, draft-preview invalidation, complete and bounded
error. Each carries interview/request/turn/revision/connection-sequence identity; a pre-claim
error alone may have null turnId. Text is at most 4,096 UTF-8 bytes, frames 8,192 encoded bytes,
with finite 4,000,000-byte/16,384-event response limits. No token, private history, thinking,
raw arguments/results or XML field exists. Tool names and stop reasons have closed vocabularies.
`draft_unavailable`: the compile pool refused the turn-start preview; the turn stopped
before the answer was recorded or a provider call started, and a fresh answer resumes.
`draft_queue_timeout` is the same stop when the preview's wait in the pool queue ran out
(InterviewStates G instead of F). A repeat
of either request id answers `duplicate` with the same reason (other unfinished repeats:
`request_in_progress`, `request_not_completed`), so a lost first response ends alike.
Draft metadata points to the existing authorized real preview GET. `revision` is current accepted
state; `turnRevision` separately identifies a historical completion/duplicate result. Sequences
are connection-local, not a promise of durable Last-Event-ID replay. Recover history through the
existing owner reads; replaying the same durable request UUID never starts another provider call.

Budget-exhausted stopped completions may include budgetScope: interview or month, copied from
the actual denied reservation. It is optional for compatible/generic recovery and forbidden on
other stop reasons. It is not a balance, policy setting, provider bill or estimate.
