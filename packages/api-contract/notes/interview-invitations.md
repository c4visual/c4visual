# Interview invitations

`interviews.ts` owns strict known-user UUID + single `org:<department>` create and self-start
requests; no expiry override, file, model setting or client transport is accepted. An address
is accepted only by the separate pending-invitation routes (ADR-0017, update 2026-12-10):
`createPendingInterviewInvitation`, `listPendingInterviewInvitations` and
`revokePendingInterviewInvitation` under `/api/v1/interview-invitations/pending`, Expert and
session only; `InterviewInviteEmail` trims and lower-cases it; a 409 carries
`PendingInvitationConflict` (`known_account` with `userId`, `pending_exists`). The audit type
`interview-pending` carries `AuditPendingInvitation` (action, id, department, user and interview
on a bind), never the address. The invitations create invited/cancelled/expired identities; the sessions own the
session transitions.
All invitation/start/list/cancel descriptors are session-only. Cancellation is grant-aware;
own listing is explicitly authenticated and owner-filtered, including ended history.
The server binds these to interview transport and permits Expert/admin cancellation.
Lists/pickers use bounded 1–200 pagination with nextCursor. A self-start returns created=false and
the existing live identity on replay. Different people are allowed separate same-department
interviews, disclosed as a count rather than another person's private interview content.
The optional audit `interview` carrier contains identity/person/department only; new event types
are interview-invite/interview-cancel and the filter kind is interviews. Older audit responses
without that carrier continue to decode.

**Process interviews (ADR-0017, update 2026-12-12).** `InterviewProcess` is one-segment
`process:<id>` (at most `INTERVIEW_PROCESS_KEY_MAX`, 200). `CreateInterviewInvitationRequest` and
`CreatePendingInterviewInvitationRequest` take an optional nullable `process`;
`StartOwnInterviewRequest` takes none. `InterviewInvitation` and `PendingInterviewInvitation`
carry `process` and the read-only list metadata `processName` (the name on `main`, `null` when
gone, left out without a process). A refused process is 404 `not_found` with `details.reason`
from `INTERVIEW_PROCESS_REFUSALS` (`process_not_in_department`, `process_archived`); the routes'
declared codes are unchanged. Tests: `test/interviews.test.ts`.

**Documents (#579, ADR-0017 update 2026-12-28).** `InterviewDocuments` (1 to 10 `document:` keys, sorted, each once) in the three
requests that make an interview, never beside `process`; `INTERVIEW_DOCUMENT_LIMITS` holds both limits. Responses carry
`documents` as `{ document, name? }`, left out without any. The refusals are `INTERVIEW_DOCUMENT_REFUSALS` in `details.reason`.
`interviewDocumentChoices` answers what a department offers, with the bytes that would be sent.
