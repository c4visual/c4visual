# Interview invitations

`interviews.ts` owns strict known-user UUID + single `org:<department>` create and self-start
requests; no email-only identity, expiry override, file, model setting or client transport is
accepted. The invitations create invited/cancelled/expired identities; the sessions own the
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
