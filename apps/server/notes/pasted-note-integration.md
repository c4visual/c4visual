# Pasted-note integration

Pasted notes use the ordinary strict 16,000-UTF-8-byte `InterviewTurnRequest.text` over the
turn stream, not a new source/document endpoint or provider loop. Consent is persisted by Begin; the browser
posts only on explicit Send. The fixed prompt already labels participantAnswer/notes as untrusted
business data, asks about ambiguities and records unsupported process descriptions as open points.
Do not interpolate notes into the system prefix or grant them tool/department authority.

The coordinator persists the user transcript BEFORE counting/admission. A failed counter or
budget check can therefore retain that answer and may already have sent its data to Anthropic
for counting. It prevents the next generation call; it does not prove that nothing was sent or
that no earlier call in the same turn ran. The browser retains an immutable UUID for uncertain
retry and verifies the canonical turn/user/text entry after completion. Never replace that retry
with another UUID to append the same notes automatically. Pause/resume and canonical retention
cover both transcript and native provider history; no notes-specific persistent store is added.

`test/interview-pasted-notes.test.ts` exercises the actual public turn route with the concrete
SDK, owned loopback HTTP provider/counter, worker planner and SQL: actual note-seeded operation,
foreign-department injection refusal, unsupported loop open point, initial count/budget denial
with zero generation, retry/pause/resume, exact Unicode boundary and sensitive-content pruning
while identity/accounting remain. Scripted responses prove those boundaries, not a real model's
interpretation or the quality gates' bar. There are no paid calls in these tests.
