# Interview sessions

`interview-sessions.ts` defines the lifecycle/read and write-lease DTOs. The existing invitation
UUID is the canonical `:id`; the SQL session shares it, rather than creating another public ID.
All six routes are session-only (`tokenScope:none`) and bound by the server to interview transport.
Mutations remain grant-aware and authorize the concrete department action. The session GET is
explicitly authenticated/owner-filtered, with final exact-login/lifetime content masking; identity metadata never grants another person's session. API tokens remain refused.

| Descriptor | Method and path | Request | Response |
|---|---|---|---|
| `interviewSession` | `GET /api/v1/interviews/:id` | UUID params | `InterviewSessionResponse` |
| `beginInterview` | `POST /api/v1/interviews/:id/begin` | `{ noticeVersion: "2" }` | `InterviewSessionResponse` |
| `acquireInterviewWriter` | `POST /api/v1/interviews/:id/writer` | `{ takeover, writer? }` | `InterviewWriterResponse` |
| `heartbeatInterviewWriter` | `POST /api/v1/interviews/:id/heartbeat` | `{ writer }` | `InterviewHeartbeatResponse` |
| `pauseInterview` | `POST /api/v1/interviews/:id/pause` | `{ writer }` | `InterviewSessionResponse` |
| `resumeInterview` | `POST /api/v1/interviews/:id/resume` | `{ writer }` | `InterviewSessionResponse` |

Request objects are strict. `InterviewWriter` contains a 43-character base64url token and safe
nonnegative generation. The server stores its hash, uses a 60-second SQL lease and fences writes
with generation/revision/active-turn identity. A second tab gets `writable:false` and `writer:null`;
explicit takeover rotates ownership. The read DTO never includes a token, lease hash, operations,
raw BPMN/XML, plan hash or provider-history blocks. Its nullable `session` contains lifecycle/base
metadata, `turnRunning`, `replanState`, `needsReconfirmation`, `noticeAccepted`, transcript,
summaries and indexed open/replan issues. `BeginInterviewRequest` accepts only
`INTERVIEW_NOTICE_VERSION`; `noticeAccepted` is false while a session's accepted notice is
older, and begin then accepts the current notice again. Ended-session contents remain
hidden (`session:null`) even with an independent architecture read role or another invitation's
grant; a disclosure-time reread avoids returning a snapshot cancelled while availability was
loaded.

`SESSION_REPLAN_STATES` are `ready`, `replan_required`, `replanning`, `refused`. Resume pins one
current-main commit. Nonempty changed-main intent retains its accepted snapshot/base and stays
recoverably stale without the real trusted adapter. The internal replay injection port is
not a production semantic replanner. No arbitrary client file/operation/provider-history payload
is accepted by these lifecycle routes. Concurrent turn request IDs/hashes, real draft validation,
provider calls and submit recovery belong to the server services and their later integration
stories, not client-supplied shortcuts.

The server preserves immutable first start/consent, separates participant activity from lease
heartbeat, enforces configured idle/absolute expiry and prunes sensitive contents on startup/daily
maintenance. Terminal cleanup keeps canonical identity/audit/turn/budget accounting; submitted
transcript retention starts at actual associated proposal closure. The replay provider loop, the
participant presentation, the proposal association/recovery and the post-submit proposal-only
read/comment access are separate contracts.
