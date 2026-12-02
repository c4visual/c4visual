# Bounded pasted-note answers

The scoped participant page now accepts ordinary plain-text answers/notes after the persisted
Begin notice and a current writer acquisition. Opening, Begin, paste, typing and Resume never
call the provider. Only Send / Ctrl+Enter / Cmd+Enter posts the existing turn. Enter inserts
a line. The hint keeps the design's Ctrl/Strg wording on every platform (unlike the search
field, which shows ⌘ K on Apple platforms) and reads exactly as on the Interview designs:
"Enter: neue Zeile · Strg+Enter: senden". No upload, document parser, model selector,
provider endpoint or second generation path is added.
Full chat, preview editing and confirmation are documented in the integration below.

`features/interviews/turn-client.ts` validates the shared request/event schemas and the actual
same-origin POST response. It enforces UTF-8/frame/connection/event limits, exact interview and
request IDs, consistent turn IDs, monotonic current revisions and ordered connection sequences.
A missing terminal event is interrupted, not completed. History GETs remain authoritative;
sequence numbers never become a durable replay cursor. No `EventSource`/URL token is used.
The dedicated fetch function is invoked through the TanStack mutation in `use-answer.ts`, not
from rendering or an automatic effect. Ordinary JSON failures expose typed codes, never raw text.

`useInterviewAnswer` is the shared notes/chat seam. It returns text/change, immutable
attempt, pending/checking, provisional streamText/tool status, terminal/failed/refusal/checked/recorded,
send/reload/stop/clear and unsent/unverifiedText. The request UUID, text, locale and original
revision freeze once on explicit Send; a retry reuses them and only the currently owned writer
lease may change. Unknown delivery never silently creates a fresh UUID. The fresh owner GET
must contain the exact turn-ID/user/text entry before successful completion clears the field.
Stopped or unknown responses retain local text. A `draft_unavailable` stop is known to
end before the text was published and is a stop where sending the same text again can
succeed: it drops the spent attempt, keeps the text editable and shows InterviewStates state F
(`draftStop: "queueFull"`); "Erneut versuchen" sends the same text as a new request (fresh UUID,
current revision), with no discard dialog. A `draft_queue_timeout` stop (the turn-start
preview's queue wait ran out) ends alike but shows state G (`draftStop: "waitEnded"`,
`draftWaitEnded*` texts), whose "Erneut prüfen" sends the text as a new request too. A
`duplicate` naming either stop (the repeat after a lost first response) ends the same way.
A `refusal` stop whose text the saved conversation does not hold (the provider declined the
answer at once, and the server took it out of the conversation and the transcript) ends alike
with `draftStop: "notTaken"` (`answerNotTaken*` texts): the text stays in the field to change and
send as a new answer, with no discard dialog. Only a read that confirms the text is not saved
leads there: a refusal whose answer was saved, or whose state read failed (a tool may already
have changed the draft), keeps state B, which reads the state again first.
Other stops before publication
(`turn_limit`, `invalid_history`) keep the generic path. A known accepted stopped answer requires an
explicit different-answer action; it is not blindly appended again. Token limits identify the
actual reported interview/month scope; counting/budget failure means the NEXT generation call
was withheld, not that earlier calls never happened or data was never sent for counting.

`answer-composer.tsx` draws every recovery state of a sent answer as the InterviewStates design
does (docs/design/interview.md): `recoveryOf` picks B (refusal and other stops), C
(`count_failed`), D/E (the budget's interview/month scope), H (no confirmed end: a lost
connection, Stop, `turn_running`, `request_in_progress`, or a completed result the read-back has
not confirmed) or I (`timeout`, `request_not_completed`, a stream `error`). Each shows
`RecoveryHead` (h3, neutral `Chip`, a `role="status"` notice, optional caption) and the design's
actions in the form's button row: B and I clear a saved answer for the next one (an unverified
copy only after the discard dialog), C re-reads the saved state (`reload` resolves `saved`) and
then clears, D/E call `onShowDraft` (the workspace's Draft tab and heading), H repeats the same
request. Pausieren (`onPause`: the page's one pause flow, confirming while a response runs or
text is unverified, focus back to the opener) appears wherever the design draws it, F and G
included.
The design's notice is followed by the facts it lacks (`countSent`, `sameRequest`, `saved` or
`unverified`). A definite stale refusal and a budget stop without scope have no design state and
keep their sentence with "check saved state" / "write a different answer". The header action
reads "Pausieren" / "Pause". Tests: `interview-recovery-states.test.tsx` (each state in de and
en, its actions), `interview-notes.test.tsx` (the routed pause flow, F and G with their repeats).
While the row offers "Senden", the keyboard hint is its first item (`${field}-keys`, in the textarea's
`aria-describedby`): `interview.answer.keyboard` grows left of the buttons from `lg`, and
below `lg` the short `interview.answer.keyboardShort` is a line above full-width buttons
(InterviewNarrow design); the other variant is `display: none`, so the description reads only the
visible one. The hint is left out beside the recovery actions and while a turn runs (also
another one, `turnRunning`), as the InterviewStates design draws none there. Tests:
`interview-composer-keys.test.tsx`, the e2e acceptance run at 1440 and 390.
The running state is InterviewStates A: `locked` is `answer.pending || (turnRunning &&
attempt === null && !draftStop)`, so a recovery state of this tab's attempt keeps its own design
state. While locked the textarea is disabled with `interview.answer.lockedPlaceholder`, the lock
line `${field}-lock` (`interview.answer.locked`) replaces the `${field}-hint` block and is the
field's only `aria-describedby`, and the row draws a disabled primary "Senden" followed by
"Antwort anhalten" (this tab's own turn only). Focus: when the lock starts while the composer is
enabled, a focus in the form (or on the page right after this tab's send) moves to "Antwort
anhalten", or to the lock line for another tab's turn; when the lock ends, a focus it held that
is now on the page returns to the editable field, otherwise to the first enabled button (a
recovery action), or to `explanation` when the composer was disabled meanwhile. A disabled
composer leaves takeover/revocation to the explanation effect. Tests:
`interview-composer-running.test.tsx`. The log's side of state A: while
`answer.pending` the textarea's value is `""` (the text stays in `answer.text`, so F, H and the
other recovery states show it again), and `LiveAnswer` draws the attempt's text as a user row
(`userLabel`: the participant's display name, else `interview.participant.you`, as the saved
user rows) unless the transcript already holds a user entry with
`answer.turnId`, then the assistant row at once with the `interview.answer.preparingChip` chip,
any `streamText` and `interview.answer.notComplete`. After the turn it draws only leftover
`streamText` with `interview.answer.provisional`. The server saves each provider call's text as
an assistant entry when the call ends, while the stream carries all calls of the turn: the live
row draws only `unsavedStreamText`, the stream without this turn's saved assistant entries (after
its user entry, or all for the opening), matched from the front ignoring whitespace. A tool event
between two texts starts the next call's text on a paragraph of its own. The read-back after a
turn cancels a session or metadata read already in flight before it reads (a poll started before
the turn's end would otherwise answer it with the older state). The `role="status"` line above the form is
`sr-only` (the design draws none). Tests: `interview-notes.test.tsx` (state A, F, H).

The controlled composer rejects an excessive input without truncating or replacing previous
unsent text (16,000 UTF-8 bytes, shared constant); its inline error explains that the last input
was not added. Notes, writer tokens and provisional text stay in tab memory, never drafts,
localStorage or sessionStorage. The accepted ordinary transcript/native history uses canonical
server retention. Historical text stays as written when controls switch language.

`answer-exit.tsx` reuses router, before-unload and sign-out guards for unsent/unverified local
text or an owned active connection; it does not create browser drafts. Pause only navigates after
server acceptance, with explicit discard/stop confirmation where necessary. A transient network
error retains memory text; ended/forbidden identity masks and clears it. Ownership/AI loss
aborts only this connection and disables the composer. Dialog Escape restores the real opener;
when a focused control disappears, the permitted explanatory state receives focus. Streamed
updates do not move focus or announce every token. Operational states use neutral styles.

Tests: `interview-turn-client.test.ts` (bounded Unicode/framing/identity/abort),
`interview-notes.test.tsx` (actual routed consent/composer/recovery/permissions/unsent focus and
pause/resume, intercepted DTOs). `e2e/interview-notes.spec.ts` uses the built SPA/CSP and real OIDC
roleless identity with explicitly intercepted interview DTOs, DE/EN/light/dark/narrow keyboard
and layout controls. That browser fixture does not prove provider execution or accounting;
`apps/server/test/interview-pasted-notes.test.ts` exercises the concrete SDK/local HTTP provider,
SQL, worker, public route and real retention. Scripted model replies are no quality-gate evidence.

Known HTTP revision/writer/not-ready/request-content conflicts are safe typed refusal state,
not an invented SSE receipt. After current owner GETs and ownership recovery, an explicit
Different answer action can clear an unverified local copy with confirmation. The old frozen
revision is not blindly retried through Send or Ctrl+Enter. Unknown network delivery still uses
same-UUID recovery; no new request or note batch is created automatically.
