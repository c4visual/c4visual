# Interview invitation UI

`features/interviews` owns the Prüfung Interviews tab, Expert/admin list and known-account
invite/revoke dialogs, plus the KeyUser department-start entry on Mein Bereich. Design source:
`docs/design/interview.md`. Management uses the existing white
panels, neutral chips/notes, 40px controls and standard bordered dialog footers. It is invitation
administration, not an architecture-file edit: Expert/admin management remains available in every
audience mode. Creating invitations requires `Session.aiAvailable`. With AI off the feature is
hidden: `ReviewTabs` offers the Interviews tab only while
`isRevocableInvitation` finds an open, unexpired row (it pages the shared `invitationListQuery`
cache until one turns up, never on the Interviews page itself, which keeps its explicit paging),
so existing invitations can still be revoked.
KeyUser start requires main, an own department, a sufficient role and an editing audience.

The HTTP contract/server authorizes every operation. The UI predicates confer no rights. A 403
from loaded lists or mutations immediately withdraws cached rows, actions and dialogs and refreshes
the session; a stale successful session response cannot reopen that page. Other 404, duplicate 409
and unavailable 503 errors preserve the current form and show localized guidance. Dialog Back and
Escape explicitly restore the connected opener, or the page heading when it disappeared.
Expiration and actual `lastParticipantActivityAt` are rendered as returned. An explicit null activity
reads Not started; older omitted metadata stays unknown; `updatedAt` is never substituted for participant activity. Known account choices use actual ids to distinguish namesakes/unnamed
accounts, never invented names/email; only people who signed in are offered by the server. An
account outside the loaded picker page uses a neutral unresolved label, not an invented null name.
Only a successful main lookup establishes that a department no longer exists; pending/error
lookups retain a neutral department identifier.
The validity field is not hardcoded to a default: actual expiry appears after creation/in the list.
The expiry cell (`InterviewExpiryText`, shared with My Interviews) follows `interviewExpiry`: an
invited row shows its long date, a begun open interview "Laut Installationsfrist" and an
ended one (status outside `OPEN_INTERVIEW_STATUSES`) "Entfällt" / "Not applicable", whatever
activity it recorded; the design draws no ended row, its status chip says how it ended.
Another person's same-department interview is a neutral count notice, never a guessed name.

Queries use viewer-bound `INTERVIEWS_QUERY_KEY`, no ref, with 50 records per request and explicit
Load more actions; repeated cursors stop pagination. Mutation settlement invalidates that viewer's
interview lists, with a session refresh on permission loss. Only the management page fetches known accounts; role/AI/ref/scope guards avoid
issuing unavailable management or start requests. Opening the page or reading lists calls no model.

**Participant integration:** `/interviews` and `/interviews/:id` are registered identity-scoped
routes. MyArea keeps the actual saved/reused invitation status, expiry and neutral other-person
count visible, then provides an explicit Open link to the real participant page. A start response
is not labelled as a successful resume: ownership and resume require their own server calls.
the handoff/data-notice/browser controls add to the invitation management and idempotent
start-transport coverage; chat/provider execution remains a separate integration.

**Invite by email address (ADR-0017, update 2026-12-10).** The invite dialog's „Einladen über“
radios choose „Bekanntes Konto“ (the known-account picker, labelled „Person“) or „E-Mail-Adresse“
(an address field, checked with the contract's `InterviewInviteEmail` before sending). A 409
`known_account` switches the dialog to that account and preselects it; `pending_exists` names
the waiting invitation. After a pending invitation the page shows a ready text with the link to
My Interviews (`myInterviewsLink`, the page's origin) and „Text kopieren“, since C4visual sends no
mail. Pending rows are listed in their own panel „Warten auf erste Anmeldung“ (shown only when
there is one, or its list failed) from `pendingInvitationListQuery`, with Revoke
(`RevokePendingInvitationDialog`, a delete).

**The invitation mail (ADR-0036, update 2026-12-11).** With `Session.mail`, the invite dialog's
description says C4visual sends the invitation email (`mailNote`) instead of „sends no email“
(`noMail`), and the note after a pending invitation offers its text as an addition
(`pendingMailed`) rather than the only way (`pendingTell`). The audit page reads `interview-mail`
events: „invitationMailed“ with the person, „invitationMailedAddress“ without one.

**Process interviews (ADR-0017, update 2026-12-12).** After a valid department the invite dialog
shows „Prozess (optional)“: „Ganze Abteilung“ (the default, no `process`) and the department's
processes on main that are not archived, sorted by name (`InterviewProcessChoice`, computed by the
page from `compiledQuery("main")`); another department resets it, a deep-linked process main no
longer offers blocks sending until a choice. A 404 with `details.reason` from
`INTERVIEW_PROCESS_REFUSALS` (`processRefusalOf`) reads „archiviert“ or „gehört nicht zu dieser
Abteilung“. The deep link (`invite-link.ts`, `parseInviteSearch`, `processInterviewSearch`):
`/r/main/review/interviews?inviteDepartment=org:<id>&inviteProcess=process:<id>`; the page opens
the dialog with them once main has loaded and the assistant is on, then replaces the address
without them, so a reload or Back does not open it again. The process page's „…“ menu
(`process-edit-menu.tsx`) offers „Interview zu diesem Prozess“ for Experts and admins with
`Session.aiAvailable`, at main, for a process that is not archived, in every audience mode (no
architecture edit), never on an interview's proposal; the menu shows for it alone too. Rows of
both lists, My Interviews and the start screen name the process („Interview zum Prozess <Name>“,
`process-line.tsx`, from `processName`, else main's model; a process gone from main reads as such,
never as its key); the start screen adds the two passes (`processPasses`), the data notice the
item `noticeProcess` when the notice lists `process-context`. Tests:
`test/interview-invitations.test.tsx`, `test/archive-process.test.tsx` (the menu),
`test/interview-participant.test.tsx`, `test/interview-process-scope.test.ts`.

**From documents (#579, ADR-0017, update 2026-12-28).** `process-from-documents.tsx` holds the button on the card „Ohne
Prozess“ of „Anleitungen“ and its dialog. The button needs `main`, `Session.aiUses.processDrafts`, a mode that edits and a department
of the person with a document that has a text and no `describes` line. The sizes come from `interviewDocumentChoices`; a
document the server does not list cannot be chosen, and the dialog says why. A KeyUser's „Weiter zum Interview“ calls
`startOwnInterview` with the keys; 409 `open_interview` names the open one. An Expert or admin goes to the invite dialog
through `invite-link.ts` with `inviteDocuments` (a list of keys): it lists them instead of the process select, and another
department clears them. `interview-documents.tsx` shows them in the lists (`DocumentsLine`), on the start page
(`ParticipantDocuments`, with `useDocumentChoice` a tick per document until it begins) and with their places beside the draft and in the summary (`InterviewDocumentPlaces`, from the preview's
`documents`). Points of the kind `document` read through `interviewPointText`. Tests: `test/process-from-documents.test.tsx`,
`test/interview-participant.test.tsx`.
