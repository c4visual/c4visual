# Scoped participant entry

The browser's `sessionQuery` bootstraps through session-only `identitySession`; the existing
viewer `/session` contract remains unchanged. `requireSession` additionally requires a real role;
`requireIdentity` admits roleless accounts only to `/interviews` and its own-session/proposal
children. `/` preserves ordinary users' landscape default and sends roleless identities to
My Interviews. Ordinary roles keep AppShell; the roleless ParticipantShell has only brand,
language, theme and account/sign-out, with no refs/model/search/mode/catalog query or rail.
A role withdrawal unmounts ordinary shell content. The account menu links My Interviews without
turning metadata access into a workspace role: while `Session.aiAvailable`, and always for
role-less identities.

`features/interviews/participant-*` uses viewer-bound queries and actual lifecycle calls.
Opening an invitation is read-only: the configured data notice precedes explicit Begin; no
provider request happens here. With AI off an unstarted invitation instead shows the
InterviewAccess design's "Interview derzeit nicht verfügbar" panel with "Zu meinen Interviews",
without the notice or Begin. A started session whose `noticeAccepted` is false (it
accepted an older notice) shows "Der Datenhinweis hat sich geändert", the same notice and Begin
instead of the conversation while AI is on; Begin sends `INTERVIEW_NOTICE_VERSION`, then continues
(writer, resume). Continue first asks for a writer lease, paused sessions invoke
resume, a busy lease stays read-only, takeover requires confirmation, and pause navigates back
only after server acceptance. Tokens remain tab-local memory; heartbeat extends the lease only.
Polling the server generation detects takeover. A non-terminal status comes from the session
read (polled every 5 s, and the one that decides what the page draws), the metadata (every 10 s)
only when the session has none; a terminal status from either masks the content. A failed/withdrawn read masks cached contents.
The stored transcript is plain text. Bounded pasted-note answers use the real transport
(below).

My Interviews/history and minimal submitted outcomes remain available with AI off and no live
interview grant. Once the list succeeds with zero rows and `session.role === null`, its existing
empty PanelMessage instead contains `shell.noAccess.title` and `.description`, and omits the
AI-unavailable note. It keeps `/interviews` and the minimal header; failed/loading lists,
ordinary-role empty lists and any invitation/history rows keep their existing behavior. This is
the existing no-role wording, not a new look; de/en cases and ordinary/invitation controls live
in `interview-participant.test.tsx` and the real roleless browser cases pin it in both languages
and themes. List/detail metadata comes from bounded owner-only APIs. Department names are
server projections; roleless pages never fetch the company model. Both invitation management
and My Interviews use actual `lastParticipantActivityAt`, never `updatedAt` as a substitute.
My Interviews carries the InterviewAccess design's texts around its table: the subtitle
"<Name> · Ihre Einladungen und Gespräche" (`interview.participant.subtitle` with the session's
`displayName`; `subtitleUnnamed` without the name when the IdP gives none, never the user id),
the intro line above the table (`intro`, also on the empty, loading and failed states) and,
while rows are listed, the opening notice below them (`openingNotice`, a `DialogNote` status).
My Interviews marks an open Rückfrage with the `proposals.status.changesRequested` chip beside
the proposal status, only while `proposal.canRead`. Its table follows the InterviewAccess
design: Abteilung · Status · Einladung gültig bis · Letzte Aktivität · Aktion, the status
and the Rückfrage as neutral chips (InterviewLifecycle's "Vorschlag gesendet · Rückfrage"), the
proposal line below the status, and one primary action per row by its state (`interviewNextStep`): „Interview beginnen“ (invited), „Interview fortsetzen“ (begun and open), „Vorschlag
ansehen“ (sent, readable proposal), else „Ansehen“; Mein Bereich's StartInterview shows the same
link for an open interview instead of its start button. Every row
gets that primary because the InterviewAccess design draws it that way: a deliberate
exception to the design README's at-most-one-primary-per-area rule. The expiry cell shows the
design's long date while invited and otherwise follows `interviewExpiry`.
The scoped proposal child uses the detail/thread/reply endpoints exclusively, reuses plain
comment rendering/validation, offers no file/anchor/review actions, and removes cached content
and reply text on closure/revocation. A reply does not reopen an interview.

Unclassified heartbeat/network failures mean generic read-only/lost ownership, not another tab.
A failed lifecycle action (Continue, takeover, pause) drops the tab's token only when the server
refused it (403, 409 `writer_lost`/`not_active`); a network error or a resume refused with
`turn_running`/`replan_running` keeps it. The known private tab token may be explicitly reacquired without takeover; only a server-declined
acquisition or newer generation establishes a different owner. If a focused writer action is
removed, focus moves to the explanation; ordinary polling never steals focus while reading.
Final session-read integration requires the exact-login/lifetime guard before merge.

Metadata and session polling are independent. Terminal/submitting evidence from either endpoint
immediately masks the cached live transcript/actions, even when an older active session response
is still in flight. Submitted outcomes and scoped proposal links use current canonical metadata;
submitting is pending, never labelled completed or offered a second create. A focused reply form
removed by 403 transfers focus to the minimal outcome; a reader's unrelated focus is preserved.
