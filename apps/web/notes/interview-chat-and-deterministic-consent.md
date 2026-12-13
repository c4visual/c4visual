# Interview chat and deterministic consent

German interview controls and notices use Sie/Ihr consistently.
`docs/design/interview.md` records the formal address; historical answers remain unchanged.
Resource tests guard Unicode whole-word
informal pronouns, and the composer/recovery tests pin the actual formal labels.


`features/interviews/chat-workspace.tsx` composes the existing notes transport with actual scoped
`interviewDraftPreview` reads. A `draft` SSE marker only invalidates that query and the session;
it never carries a model/XML payload or replaces the authoritative GET result. Keep one cache
entry per viewer/interview, refresh on accepted revision changes, and withdraw it on permission
loss. Neither the roleless page nor these controls queries company refs/model/workspace files.
The preview query retries once, after `PREVIEW_RETRY_DELAY_MS` (500 ms), only a 503 whose details
say `retryable: true` and name one of the compile pool's admission refusals (`overloaded`,
`queue_timeout`, `session_busy`; `retryPreviewOnce`); an `execution_timeout` (also `retryable`
from the server) is not retried, it already used its whole budget; 401/403 and every other error
show at once.
Historical transcript text remains literal when the controls' locale changes.

The interview layout has independently scrollable conversation/preview panes on desktop and
keyboard-operable Conversation/Draft/Open points tabs on narrow screens. `draft-cards.tsx` renders
actual own roles/counts, usage/purpose, local tools, maintenance changes and process steps, then,
each only when present, „Kennzahlen“ and „Berichte“ (the department's own measures and
reports from `preview.elements`) and „Felder“: `draft-fields.ts` reads the fields the draft adds
or describes from the operation summaries (`addField`, `setElementField` on a field, a later one
replacing), keyed through the preview's catalog names, since the preview carries catalog names only
(ADR-0017); a field of the department's own folder comes from its compiled element. A field shows
and corrects only what a key user sets (ADR-0041): never type, key, references or leading.
The same rows as the role card, no new look. Generated
XML goes only to the existing read-only `BpmnView`, mounted when its disclosure opens. The
interview opts into its readable initial scale and keyboard-operable zoom/Fit controls; Fit
shows the complete graph, and native Ctrl/Cmd-arrow panning reaches cropped tasks. No XML/DI
changes are made for presentation. DSL-only processes keep the step list. `interview-evidence-text.tsx` supplies the same typed open-point and
operation-summary text as proposal review. Participant missing names/steps/lanes use explicit plain
fallbacks, with no invented names, raw keys, technical paths or generic server reason identifiers.

`draft-correction.tsx` sends existing semantic operations through `correctInterviewDraft`, never
raw DSL/XML. A KPI's correction sends one `setMeasureField` per changed business statement
(description, unit, target), a report's `setReportField` description, a field's `setElementField`
description. Fields remain local until explicit Check and apply; a real server refusal stays beside
the field and preserves the accepted preview. Correcting one usage preserves the other purposes
of that same target. Unknown delivery freezes the UUID/revision/operations for a same-request
retry; it cannot silently resend a different correction. Writer loss, an active turn, changed
revision or replan state disables correction. Named edit actions identify their actual subject.
Every correction sends only what differs from the selection; with no difference Check and apply
sends nothing and says so (`interview.chat.correctionUnchanged`, a status note, no field mark). A
step's correction is the journey's `stepLinkOperations` (system, manual, reads, writes) plus a
changed `name`, and never a name for a process whose diagram was drawn before the interview (a
`bpmnFile` not in the preview's `generated`): its step names are the diagram's labels, which the
engine copies into unnamed steps, so the Name field is read-only there with
`interview.chat.nameFromDiagram`. A diagram the interview generated (its process in `generated`)
follows its steps, so the name stays editable and the server generates the diagram again. A step
without a drawn diagram needs a name: a cleared one is marked on the client. `invalid_edit`, `compile_errors` and `invalid_changes` refusals all go
through `editProblem` (a `no-changes` one reads as the unchanged note). The server admits a
correction only in an active interview while the assistant is available (`checkWriter`), so the
page passes `corrections` (AI available and status `active`): without it the draft shows no Edit
actions and `interview.chat.correctionsNeedAssistant`, and a 503 `disabled`/`missing_key`
reads as `interview.participant.unavailable`.

`use-review.ts` prepares the server-owned frozen summary and records human `accepted:true` only
from the explicit Send action after its checkbox. `confirmation-panel.tsx` renders its actual
operation summaries, finding comparison, typed process/open points and literal read-only Freitext.
No provider call generates this summary. The preview's gate means no new errors against its checked
base, not that inherited findings vanished. A changed result clears consent and requires another
review. New displayed finding comparisons are consent-bound; older saved previews lacking them
show the explicit unavailable explanation. Do not invent a zero comparison for older records.

Human review uses `acquireInterviewReviewWriter` when AI is off or a session is confirmed, and
keeps its lease heartbeating independently of provider availability. Its prepare/confirm/reopen/
submit routes do not require a key or available token budget. A writer lost to another tab (the
page sets it to `null`) keeps the frozen review on screen, locked, with the reason and „Hier
übernehmen“ beside the box; a new writer of this tab (a takeover) invalidates local consent and
late responses and drops a `reconfirmation_required` or `refused` submission, so the workspace
returns to the conversation. A revision past the review's (a resume replanned on a newer main)
drops it with `interview.confirmation.changed` (#421). „Zusammenfassung prüfen“ stays open when
the draft is stale only because main moved (`replanState` ready, no replan issue): prepare pins
main's head and replays the draft, also with AI off (#421). The server remains authority for
every revision/hash/lease check.

**Lease renewal and the send bar (#394).** The participant page renews its writer lease when
the workspace arms (also after an outage, #421), every 20 s and at once on `visibilitychange` to
visible and on `online` (a background tab's timers sleep; the server renews a lapsed lease of the
same writer and keeps the confirmation). Only a refusal of the writer (`writer_lost`: another tab
took it over or paused it; `not_active`; 403) makes the tab read-only and reads the session and
metadata again; an outage keeps it writable and the next renewal tries again. A 403 sets no
denial of its own: the reads decide between the outcome (a send just ended the grant) and a lost
access. An ended interview's outcome comes before the forbidden page, and once a send went through
the review's refresh leaves the draft (403 then) alone (#421). A failed read with an earlier
answer keeps that answer; only a read that never succeeded shows the error page (#421).
While read-only, the confirmation panel repeats the reason (`interview.participant.otherTab` or
`interview.confirmation.readonly`) and the page's „Fortsetzen“ (and „Hier übernehmen“) right
above the consent box (`readOnly` from the page through the workspace). The consent box, „Zurück
zum Gespräch“ and „Vorschlag senden“ stand in one `sticky bottom-0` region
(`interview.confirmation.sendBar`, `data-interview-send-bar`) after the whole summary, with
`interview.confirmation.consentFirst` beside the disabled send action (its `aria-describedby`)
while the box is unticked and the panel not locked. „Zusammenfassung prüfen“ is `lg:sticky
bottom-0` in the scrolling draft column (`data-interview-review-action`).

An uncertain submit retains its state and offers GET status for the same interview, never another
POST/create. `submission-recovery.tsx` provides that same capability after reload without a browser
writer token; canonical metadata determines the pending/verified outcome. Only the verified receipt
shows the proposal number/link. Permission/terminal responses unmount private chat/confirmation
and remove inaccessible cached previews. Post-submit reading/replies retain the scope; no
interview control restores file-write rights. Tests distinguish real-worker/Git/SQL behavior from
transport-intercepted UI/browser proofs and never claim provider quality or quality-gate acceptance.

## Conversation log, Markdown, opening reply and budget

`conversation-log.tsx` wraps the `role="log"` (its `aria-live="off"` unchanged; the composer's
polite status speaks for a running answer) and `use-follow-log.ts` keeps it at its newest content:
it follows while at the end (48 px slack), on every new message and streamed text, and from the
start of this tab's send; scrolled up it stays and shows „Zu neuen Nachrichten“ / „Jump to latest“
(smooth unless `prefers-reduced-motion`). A log that does not scroll (narrow, the page scrolls) is
left alone. Assistant text, live and saved and in the proposal's transcript, renders through
`assistant-markdown.tsx`: a small Markdown subset to React elements (paragraphs, breaks, bold,
italic, code, lists, headings as bold text, fenced code), never HTML; `_` emphasises only beside
non-word characters so DSL ids stay; a link shows its label and its http(s) address as text, no
anchor (a steered label could hide its target). Participant text stays plain. The parser is
linear in the text: a heading's closing hashes are cut with string operations (a closing run
counts only after a space), and an emphasis marker's search for its closing shares its result with
the openings before it; `assistant-markdown.test.tsx` holds a 10,000-space heading line.

With `session.canOpen` (notice accepted, nothing sent yet) the participant page sends one opening
turn (`opening: true`, no text) after „Interview beginnen“; it has no user row and leaves no
attempt, and a failed one shows `interview.answer.openingFailed`. `session.budget` drives
„Budget fast aufgebraucht“ (80 %) and, with `blocked`, InterviewStates D/E before sending; a
`budget_exhausted` stop of an unpublished answer (the server's admission) keeps the text editable;
a session read after that stop (`sessionReadAt`, the query's `dataUpdatedAt`) whose budget no
longer blocks ends the stop, so Send is offered again once an administrator raised the limit.
The draft query is not refetched while a turn runs (revision effect, `draft` marker, window
focus): reads during the turn's tools meet a moving revision (409); it is read once the turn ends.

## Names, open points, findings and layout (live run of 2026-11-17)

- **Names.** A summary never shows a placeholder or an id to a reader who is not an Expert: a lane
  is named by the process summary's `laneNames`, else by that very process's drawing in
  `preview.bpmn` (`bpmn-lanes.ts`, `useInterviewLaneNames`); a step by its name in the draft
  (BPMN task names are in the model). A step or lane without a known name reads without one: the
  `*_unnamed` variants of `edit.summary.*` (`summaryText`, for every page, also the review and the
  proposal rows). `EditTextOptions.laneName` returns `undefined` for a lane it does not know.
- **Lines.** `summary-lines.ts` drops a lane takeover a later one of the same lane replaces and
  shows equal lines once, counted („(2×)“) when different operations read the same.
- **Open points.** The session's and the evidence's `openPoints` also hold each process summary's
  points; `InterviewPoints` lists the others first and each process's under that process
  (`generalOpenPoints`, a multiset difference), so every point shows once.
- **Findings.** The preview's `current` includes the introduced findings; `findingGroups` shows
  „neu durch den Entwurf“, „durch den Entwurf behoben“ and „schon vorher vorhanden“ (current minus
  introduced) as disjoint lists, with one line explaining them (`interview.chat.findingScope`).
- **Layout.** `usePaneHeight` measures where the panes start on the page and makes both reach the
  window's bottom (`paneHeight`, at least 520 px), so the composer and „Senden“ stay visible on a
  wide screen; from `xl` the draft takes about 46 % of the width. A drafted diagram opens large in
  a dialog („Groß öffnen“, the editor's large preview pattern).
