# Interview assistant — the screens in words

> **For contributors:** an internal project record. User docs start at the [docs index](../README.md).

The interview assistant's screens and states, in words. ADR-0017 governs the lifecycle. The [design reference](README.md) supplies typography, colours, controls and dialogs.
No new colour language, chat theme or alternate app navigation is proposed.

## One person's path

A known account signs in through the existing sign-in flow, opens its department interview,
reads the data notice and answers one question at a time. A visibly labelled **Entwurf / Draft**
fills with real validated content. The person can correct it, pause and resume, then confirm an
exact summary and send one proposal. The resulting proposal is reviewed through **Prüfung**.
The assistant does not publish architecture or merge the proposal.

The interview concerns one department on main. Display the department and draft state
throughout; no scenario/ref switch inside the draft. Existing architecture elsewhere remains
unchanged until an Expert merges the proposal. A preview is never labelled as the published model.
A step or lane may name another department's existing role (for example Logistik's
Versandmitarbeiter/in in a Vertrieb process); the draft shows that role by its name only and never
changes it (ADR-0017 update 2026-11-11).

## Entry points and access

| Person | Entry and available work |
|---|---|
| Expert or admin | An **Interviews** section in Prüfung lists invitations and sessions. **Einladen / Invite** selects a known account and department. No email-only account creation or magic-link permission is introduced. |
| Scoped KeyUser | **Interview starten / Start interview** in Mein Bereich for that department, plus **Meine Interviews / My interviews**. An existing own open session is resumed rather than duplicated. |
| Known invitee without an app role | After sign-in, **Meine Interviews** lists only their own invitations/sessions and scoped submitted-proposal links. A minimal header has account, DE/EN and theme controls; no company search, mode/ref switcher, architecture rail or catalogue browsing. |
| Person with an ordinary role and an invitation | Keeps their ordinary shell/role permissions outside the interview; the interview itself still shows the one-department draft. Being invited grants no additional company-wide access. |

Following the confirmed review and the existing InterviewAccess/no-access
parts: a person without a role and with a successfully loaded empty history keeps this entry
and minimal header; its empty message uses the existing no-role title/explanation, without the
AI-unavailable note. Invitation/history rows keep their existing look and actions.

The invitation list has person, department, status, expiry, last activity and a row action. Experts
and admins can invite/revoke; KeyUsers see only starts permitted in their scope. A neutral empty
state explains who can invite. The picker names known accounts; it does not suggest emailing or
creating an account. Revocation uses the existing confirmation-dialog pattern and explains that
interview access ends. Unrelated ordinary roles are not removed by this action.

If another person has an open interview for the department, show a neutral notice naming them
only where the server permits that disclosure. Explain that each person submits a separate
proposal and the Expert reconciles their input. Do not block a legitimate second person's start.

While AI is unavailable, regular architecture screens hide interview-start controls. A known
deep link gives a clear unavailable state and a route back. Admin AI configuration remains
reachable. Hidden means hidden: the account
menu offers **Meine Interviews** only to role-less invitees, an unstarted invitation's deep link
shows the design's **Interview derzeit nicht verfügbar** panel (no data notice, no Begin) with
**Zu meinen Interviews**, and Prüfung keeps the Experts' **Interviews** tab only while an open,
unexpired invitation can still be revoked. Turning AI off does not imply that an already
submitted proposal or its permitted comment thread disappears.

## Before the first answer

Show the department, the interview purpose and a short data notice before any provider call.
Explain that answers, pasted notes, the department excerpt, the required catalog entries with
the fields of the data the department maintains or creates, other departments' names, their role
names and their KPI names with their other names are sent to Anthropic, that a project briefing
(if one is set) guides the questions, and that the result is an Expert-reviewed proposal. The
sentence on Begin names the same data, without answers and notes but with the briefing and the
focus, as what the assistant's opening sends. Link the
install's configured retention notice; render its actual deadlines rather than inventing a fixed
value. The notice has a version (now 5: 2 added other departments' role names; 3 the
project briefing; 4 other departments' KPI names and the department's data fields; 5 other
departments' names; the designs follow it): a participant whose interview
accepted an older notice sees the current one, with **Der Datenhinweis hat sich geändert / The
data notice has changed** and **Interview beginnen / Begin interview**, before the next answer.

The primary action is **Interview beginnen / Begin interview**. No request is made merely by
opening an invitation. An existing interview instead offers **Fortsetzen / Resume**, with the
same notice available from its header. A plain note says that a draft can contain mistakes.
The notice does not promise that unspecified provider retention or billing behaviour is guaranteed.

## Chat, live preview and open points

At desktop width, keep the chat and draft preview side by side using the existing white panels,
normal text and 40px controls. The header shows department, draft state, last saved state and
**Pausieren / Pause**. The chat is the flexible pane; the preview is comparable to the existing
editor's preview panel. Fit within the app's available content width; scroll inside long panes.
At narrow widths use accessible **Gespräch / Conversation**, **Entwurf / Draft** and
**Offene Punkte / Open points** tabs. Changing a tab never resets the conversation or draft.

The assistant asks in plain department language. The transcript identifies the person and
assistant in text, not just by colour: the log's user rows, the running one included, carry the
participant's name as the Interview designs draw them (**Anna Weber**), and a participant without a
role and without a display name reads **Sie / You**, the label the shell avatar gives such an
account (the avatar shows the user id for an account with a role). InterviewStates state A
draws **Du / You** for the running row; the log follows the Interview designs instead, so a row
keeps its label when the saved entry replaces it (following the
Interview designs' chat rows). Historical answers stay in the language they were written;
changing DE/EN changes controls, future questions and deterministic summaries, not past answers.

The German interview uses **Sie** throughout (following the
app's existing address rule). This copy takes precedence over any informal wording. The design
sources remain the approved
visual baseline, and saved participant answers are not rewritten.

The composer is labelled **Ihre Antwort / Your answer**. Enter inserts a new line;
**Ctrl+Enter** sends, with a visible hint and a normal **Senden / Send** button. The hint sits in
the actions row left of **Senden** and describes the field (Interview design); at narrow widths it
is the short line **Strg+Enter: senden / Ctrl+Enter: send** above a full-width **Senden**
(InterviewNarrow design). The recovery states and a running turn draw no hint (InterviewStates
design). Pasting notes
stays bounded text with a visible size limit and field error; document uploads are outside the interview.

While a server turn is active, sending another answer and direct draft edits are unavailable with
an explanation. The conversation log draws InterviewStates state A: the sent text is the
user's row (the participant's name, so the row stays when the saved conversation takes it over),
and the assistant row appears at once, before any streamed text, with the chip **Antwort wird
erstellt / Preparing answer**, the streamed answer and **Die Antwort ist noch nicht vollständig. /
This answer is not complete yet.** No status line sits above the form; the polite live text stays
for screen readers. When the turn ends the sent row goes (a recorded text stays as its saved
entry) and a recovery state such as F or H puts the text back in the field. The
composer draws InterviewStates state A: the field is disabled and empty with the placeholder
**Nach der aktuellen Antwort können Sie fortfahren. / You can continue after the current
response.**, the lock line **Während der Antwort sind Senden und Änderungen am Entwurf gesperrt. /
Sending and draft edits are unavailable while the response is running.** under it in place of the
paste hint and size (the field's description), and a disabled **Senden / Send** before
**Antwort anhalten / Stop response**. Another tab's running turn draws the same field, lock line
and disabled **Senden**, without **Antwort anhalten**. A focus in the composer moves to
**Antwort anhalten**, or to the lock line, instead of being dropped by the disabled field; when
the turn ends, that focus returns to the field (or to a recovery state's primary action), so the
next answer can be typed right away. A takeover or revocation still moves it to the explanatory
state.
An optional secondary **Antwort anhalten / Stop response** cancels the current turn, retaining
the latest validated draft. A stopped response is visibly incomplete. No spinner implies that
a change was saved when validation is still running. Multiple tabs cannot bypass the server's
one-turn/one-writer rule.

The draft groups roles, system usage, local tools, maintenance and processes by familiar names.
It uses the existing KeyUser cards/tables and journey styling. Process previews have real generated
BPMN: the assistant drafts each described process with a generated diagram (its `draft_process`
tool, or `draw_process_diagram` for a process that so far has only DSL steps); where no
diagram exists, use the existing step-list pattern. Simple loops and parallel work are drawn;
unsupported loop shapes or other excluded constructs become open points, never a
plausible-looking invented drawing.
Any detected join approximation is explained alongside the affected process.

Clicking a draft entry selects it and offers the existing plain-field correction pattern after
the current turn ends. The corrected result is validated before it replaces the preview. Show a
field refusal beside the field and keep the last valid preview available. No DSL editor or raw
BPMN input is introduced for the interview participant.

Open points are a separate list of questions, unsupported details and refused draft changes.
Each names the subject, what remains unclear and the person's next action. Ordinary open points,
queue states and AI availability are neutral; severity colours remain reserved for real findings.
Findings use existing de/en messages and names; diagnostic codes and element keys remain Expert-only.

## Pause, resume and another tab

Pause returns to My interviews after confirming that the latest validated draft is saved. If an
answer is still running, offer **Zurück / Back** and **Antwort anhalten und pausieren /
Stop response and pause** in the standard dialog. A failed save stays visible and offers retry;
never claim a successful pause or silently discard the answer.

Reopening resumes the persisted conversation and draft. If main changed, show **Der Stand hat
sich geändert / The model has changed** while re-planning. Refused operations become open points
with an explanation; previously confirmed content that changed must be confirmed again.

A second tab is read-only with **Hier fortsetzen / Continue here**. Takeover explains that the
other tab becomes read-only. The old tab announces the change, disables its composer/edits and
offers to continue here; stale streamed results cannot change the draft. Losing the network does
not assert ownership or successful takeover until the server confirms it.

Expiry/revocation ends controls immediately on the next server response and clears inaccessible
content from the view. Explain the reason and the permitted route back. Do not leave a still-live
composer over a permanent 403 banner, offer a permission-bypassing retry or restore an expired
session merely because a tab retained its text.

## Confirmation and submission

**Zusammenfassung prüfen / Review summary** opens a review of the frozen validated draft. It
lists the actual changes in plain words, affected processes/diagrams, findings delta and open
points. Use **keine neuen Fehler / no new errors** when that is what the gate proves; do not
claim that inherited findings vanished. Warnings and open points stay visible for the Expert.

The confirmation is rendered from the stored operation summaries and result, not a fresh
assistant message. Each free-text section has **Freitext — besonders prüfen / Free text —
review carefully**, the actual text in a read-only disclosure and a plain explanation that it
needs Expert attention. Its marker and text must also remain available in review. The proposed
technical-text disclosure is a narrow design exception to the usual KeyUser hiding of DSL;
file paths/keys otherwise stay in Expert detail. It is not permission for an inline DSL editor.

The footer has **Zurück zum Gespräch / Back to conversation** and the single primary
**Vorschlag senden / Send proposal**. Explain that sending ends interview editing and gives the
Expert a proposal to review. Do not use **Speichern / Save** for this action.

A changed re-plan shows the changed summary and requires renewed confirmation. A refused plan
returns to open points. Neither case submits an unseen result or calls the model to decide consent.

While submitting, show progress and disable duplicate submit/edit actions. If the response is lost,
**Status prüfen / Check status** retrieves that same attempt; it does not start a new proposal.
Pending recovery is **Wird geprüft / Checking submission**. Only verified completion shows the
proposal number and **Vorschlag öffnen / Open proposal**. Returning later, including after the
proposal closes, points to the original completed result rather than an invitation to submit again.

## After submit and Rückfrage

The result screen states **Vorschlag gesendet / Proposal sent**, names its department and links
to the existing proposal page. The interview is read-only. The scoped invitee can read and comment
on that one open proposal until closure or revocation; no company-wide list or file editing is
added. My interviews shows its current outcome and a Rückfrage indicator where access permits.

The English label of a Rückfrage is **Changes requested**, as in the
[glossary](../reference/glossary.md) and the proposal designs, also on interview screens: where
the interview designs say "follow-up" (InterviewLifecycle-en "Proposal sent · Follow-up",
InterviewSubmit-en), that is prose for the same state, and My interviews shows **Rückfrage /
Changes requested**.

A Rückfrage links directly to the standard conversation and **Antworten / Reply**. The invitee
answers there; it does not reopen the interview or restore propose rights. Experts amend files
through the existing write path. Other KeyUsers use separate form proposals. Independently held
ordinary roles still follow the existing permission rules.

After merge/decline, show the known outcome where the account is permitted to see it, and end
the invitation's scoped proposal access. Nobody withdraws an interview proposal
([ADR-0023](../adr/0023-change-proposal-workflow.md#permissions), note "Nobody withdraws an
interview proposal"); a withdrawn one exists only from older installs and is shown and
closed the same way. If closure/revocation removes the right to its
contents, show the minimal permitted outcome/unavailable state rather than retaining the diff,
transcript or thread on screen. The UI must not promise historical content the server no longer
allows it to read. Retention/deletion is separate from architecture facts already merged into Git.

## AI configuration for admins

Add **KI-Assistent / AI assistant** to the existing admin tabs, using the current form, section,
usage-counter and confirmation patterns. It remains available while AI is off. Show enablement,
key availability, selected model, per-interview/monthly token limits, current usage and configured
retention/expiry settings. Only actual configured finite defaults are displayed.

The API key has a status, never a reveal/edit field or returned secret. If missing, point the admin
to the deployment guide to configure it on the server. Model selection is an admin setting, not a
choice on every chat turn. Usage is in clearly labelled tokens; money estimates, if later added,
must not look like a guaranteed bill. Pending/unknown usage remains visibly accounted for.
Save errors stay next to their controls; disabling AI explains the effect on active/new turns
and keeps drafts/proposal access subject to their existing lifecycle rather than deleting them.

## Recovery and unavailable states

| State | Plain-language response and next action |
|---|---|
| Provider refusal | Say that the answer could not be completed; retain the draft and allow a different answer or pause. Never expose a stack trace. |
| Count/budget check unavailable | No generation starts. Explain temporary unavailability; retry or pause. |
| Interview/monthly limit reached | Name which limit was reached; preserve the draft, explain who can adjust it and avoid a blind retry loop. |
| Compiler queue full / session busy | Explain that the last valid draft is safe; retry when available or continue in the owning tab. |
| Queue/execution timeout | Stop the busy indication after the server settles it, retain the valid state and offer a bounded retry. Do not imply that a rejected promise alone stopped background work. |
| Stream/network interruption | Mark the response incomplete and retrieve current server state before another turn. Do not duplicate the answer or apply a stale response. |
| Expired/revoked access | Explain that access ended, remove inaccessible content/controls and offer the permitted destination. |
| Submit result unknown | Check the existing attempt and show pending recovery; never offer a second-create shortcut. |

The answer composer draws these states as the InterviewStates design does: heading, neutral chip,
notice and the design's actions, with **Pausieren / Pause** beside the action wherever the design
draws it (every state but H). It opens the header's pause flow, with its confirmation while a
response runs or local text is unverified. How the app reaches each design state and
what the actions do:

| Design state | When the composer shows it | Primary action |
|---|---|---|
| B · Unvollständige Antwort / Ablehnung | A refusal or any other stop of a started turn, also a provider failure the participant cannot clear (`key_refused`, `model_unavailable`, `request_rejected`, the class is on the admin's settings page, never in the composer) | **Antwort anpassen**: a saved answer frees the composer for the next one; when the automatic read-back failed, it first re-reads the saved state, and an answer still not saved is discarded only after the existing dialog |
| C · Nutzung nicht prüfbar | `count_failed` | **Erneut prüfen** re-reads the saved state; once the answer is confirmed in the conversation, the composer is free for the next answer, whose turn checks the usage again. The same text is not sent twice |
| D / E · Interview- / Monatslimit | The budget stop with its reported scope | **Entwurf ansehen** shows the draft (the Draft tab at narrow widths); no retry |
| F · Warteschlange voll | `draft_unavailable`: the compile pool refused the turn-start draft check (queue full, session busy) or the check ran out of time while running, also on the repeat of that request | **Erneut versuchen** sends the kept text as a new request |
| G · Wartezeit beendet | `draft_queue_timeout`: the turn-start draft check waited in the compile queue until its wait time ran out, before the answer was published, also on the repeat of that request | **Erneut prüfen** sends the kept text as a new request, as F's **Erneut versuchen** does |
| H · Beendigung nicht bestätigt | No confirmed end: a lost connection, Stop, a request still running, or a result the read-back has not confirmed yet | **Erneut versuchen** repeats the same request (disabled while checking) |
| I · Beendigung bestätigt | `timeout`, a repeated request the server reports as not completed, a stream error, or a provider failure a later attempt can clear (`rate_limited`, `provider_unavailable`, `network`, after the server's own retries) | **Erneut versuchen**, as B |

The client cannot tell H from I by itself: it shows H until the server names how the attempt
ended, and a connection lost at the time limit stays H until the repeated request returns I.
H's design notice and chip ("Wir prüfen, ob dieser Versuch beendet ist", "Wird geprüft") are
shown as drawn, also after the participant's own Stop or a lost connection, where "dauert länger
als erwartet" does not describe what happened. The client does not check in the background while
H is shown: the read-back runs once when the stream ends, and the next check of the attempt's end
runs only when **Erneut versuchen** repeats the same request. It is not repeated automatically,
because after a deliberate Stop a request the server never received would then be sent after all.
Where an app text carries a fact the design lacks, it follows the design's notice as a further
sentence: C adds that the text may already have been sent to Anthropic for counting; H adds that
"Erneut versuchen" repeats the same request and adds no notes twice; B–E, H and I add whether the
answer is saved in the conversation or not yet verified as saved. A definite stale-state refusal
(the saved state or writer changed) and a budget stop without a reported scope have no design
state; they keep their one sentence with **Gespeicherten Stand prüfen** and **Eine andere
Antwort schreiben**.

## Accessibility and the design review

Use the existing contrast, focus-ring and keyboard patterns in both themes. Every icon action has
a text label or accessible name. The transcript is a labelled log; coalesce polite progress
announcements instead of reading every streamed token. Leave the person's scroll position and
composer focus stable when answers arrive. Announce saved/failed/read-only changes without
forcing focus away from someone reading the draft.

Dialogs trap focus, Escape cancels only reversible dialog work, and closing restores focus to the
trigger. A rejected field receives its existing inline error linkage and an error-summary route
to it. Takeover/revocation moves focus to the explanatory state when the focused control disappears.
Draft tabs, open-point actions, preview selection and confirmation work without a pointer.

Draw designs only after the words review: (1) chat + real draft/open points, (2) busy/refused/
limited/timeout variants, (3) second tab and moved-main resume, (4) confirmation with Freitext and
changed re-plan, (5) submitting/recovering/sent, (6) invitations and role-less My interviews,
(7) scoped Rückfrage/closed access, (8) admin AI-off/key-missing/settings. Include dark and narrow
states using the existing token mapping. Link the resulting artifact, record the maintainer's
decision there and update this status only after approval. This text accepts no screen and no quality gate.
