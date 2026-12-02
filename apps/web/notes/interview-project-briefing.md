# Administration: the interview's project briefing (ADR-0017, update 2026-11-16)

Decided by the maintainer; the look follows the KI-Assistent page's panels (no
design). `/admin/ai-settings` shows two more panels below the settings form, outside it and with
their own saves: **Projektbriefing** and **Versionen** (`features/admin/interview-briefing-section.tsx`,
queries in `interview-briefing-query.ts`, the form's rules in `interview-briefing.ts`). The page
renders them for admins only (`AdminPage`), so a non-admin fetches nothing. Once the briefing
has loaded, the form stays: a failed background reload (TanStack keeps the data, `isError`) shows
`reloadError` with „Erneut versuchen“ above the form and keeps the draft, which lives only in the
form; the load error replaces the panel only before any data. When the saved version changes
under the form (a reload, a retry, another admin's save), `rebaseBriefingDraft` gives the briefing
and each note the admin left as loaded the new text and keeps the edited ones, so a save never
writes an old text back.

- **Form.** One textarea „Briefing (Markdown oder Text)“ (`min-h-[16rem]`) with a live counter
  „n von 20.000 Bytes“ (`utf8Bytes` of the contract, `INTERVIEW_BRIEFING_MAX_BYTES`), then
  „Abteilungshinweise“: one textarea „Hinweis für <Name>“ per department of `main`
  (`useMainDepartments`) and one per stored note whose department `main` no longer declares
  („Hinweis für <id> (nicht mehr im Hauptstand)“), each with its counter against
  `INTERVIEW_DEPARTMENT_NOTE_MAX_BYTES`. `briefingRequest` mirrors the contract (bytes, no NUL):
  a refused field shows its error, takes the focus and nothing is sent. The PUT carries the
  briefing and only the non-blank notes, sorted by department key. „Briefing speichern“ is
  disabled while the draft equals the current version (`briefingUnchanged`); a failed write keeps
  the draft. Save, reset and restore share one mutation, and each shows only its own failure
  (`write.variables.kind`): the panel a failed save's `saveError`, the reset dialog a failed
  reset's, the version dialog `restoreError`.
- **Upload.** „Datei laden …“ clicks a hidden `input[type=file][data-briefing-file]`
  (`accept=".md,.txt,text/markdown,text/plain"`); `readBriefingFile` refuses another extension,
  bytes that are no valid UTF-8 (`TextDecoder` with `fatal`) and a text over the limit once it
  drops a BOM and turns CRLF into LF (before reading, only a file over twice the limit is refused,
  a memory cap). It only fills the field; nothing is saved until „Briefing speichern“.
- **Reset.** „Zurücksetzen“ (disabled while the briefing is already empty) opens the standard
  dialog „Projektbriefing zurücksetzen?“; „Zurücksetzen“ there sends the DELETE, „Zurück“ nothing.
  Closing returns the focus to „Zurücksetzen“ while it is enabled; after a reset (it is then
  disabled) the status line „Projektbriefing zurückgesetzt.“ (`tabIndex=-1`) takes it.
- **Versionen.** A table, newest first: version (Chip „aktuell“ on the current one), date
  (`formatDateTime`), author (display name, `admin.audit.deletedUser` for a deleted user), change
  (gespeichert / aus Version n wiederhergestellt / zurückgesetzt), size („n Bytes, k Hinweise“)
  and „Ansehen“ (`aria-label` „Version n ansehen“). The dialog „Projektbriefing · Version n“ loads
  the version (`interviewBriefingVersion`), shows its text pre-wrapped and its notes by department
  name, read-only, and offers „Diese Version wiederherstellen“ for every version but the current.
- Every write answers the whole state: it replaces the query's data, resets the draft to the new
  current version and reloads the audit log, which reads `interview-briefing-change` as
  „hat das Projektbriefing gespeichert (Version n)“, „… aus Version m wiederhergestellt
  (Version n)“ and „… zurückgesetzt (Version n)“ (`briefingSaved`, `briefingRestored`,
  `briefingReset`).
- **Participants.** The data notice (version 3, now 4) lists the field `project-briefing`
  (`admin.aiSettings.dataFields.project-briefing`), whose label names the administration's
  briefing and the inviter's focus (areas and note), both sent in the interview context block;
 the participant's notice adds
  `interview.participant.briefingNotice` when the server lists the field: that a briefing guides
  the questions, that they do not see it and that it is no fact about their department. The
  briefing's text never reaches a participant's browser.
- **Tests:** `test/interview-briefing.test.tsx` (form, counters, limit, upload with CRLF, save
  body, failed save, a failed reload, each action's own error, reset dialog and its focus,
  history, view and restore, English, non-admin),
  `test/admin-audit.test.tsx` and `test/admin-audit-rules.test.ts` (the audit sentences),
  `test/interview-participant.test.tsx` (the notice sentence).

## Interview focus and the participant's consent (ADR-0017, update 2026-11-17)

- **Focus** (`features/interviews/interview-focus.tsx`). The invitation dialog (`InviteDialog`)
  has „Schwerpunkt“: a `fieldset` of toggle buttons (`aria-pressed`, one per
  `INTERVIEW_FOCUS_AREAS`, a ✓ beside the label when pressed), a hint what a focus does (plus the
  roles hint while „Rollen und Personen“ is pressed) and „Hinweis zum Schwerpunkt (optional)“ with
  „n von 500 Zeichen“ (the contract counts the trimmed text's length). A too long note is
  refused at the field (focus, `aria-invalid`) before anything is sent; `focusRequest` sends
  `focus` only with an area or a non-blank note, areas in the contract's order. `FocusSummary`
  shows a focus read-only: chips and the note, `compact` in the invitation list and My Interviews
  (the note cut on one line with its whole text as `title`), in full on the proposal review's
  „Aus dem Interview“ („Schwerpunkt der Einladung“). The participant's start screen shows
  „Heute geht es vor allem um …“ with the chips and „Hinweis aus der Einladung: …“ inside
  „Bevor Sie beginnen“; nothing without a focus.
- **Notice and consent.** `ParticipantDataNotice` is plain language in bullets: what goes to
  Anthropic (answers and pasted notes with the per-answer byte limit; the department excerpt,
  catalog entries, other departments' names, role names and KPI names), that the briefing and the focus guide the
  questions (when the notice lists `project-briefing`), that a sent answer reaches Anthropic even
  without a reply and that opening or Begin sends nothing, that nothing enters the model without
  the participant's confirmation and IT's review, and the configured retention. Begin
  („Interview beginnen“) stays disabled until the checkbox „Ich habe die Hinweise gelesen und
  möchte das Interview beginnen“ is ticked, also when a changed notice is accepted again; the
  mail choice stays its own checkbox.
- Tests: `test/interview-invitations.test.tsx` (chips, order, the 500-character refusal, the
  body, no focus without input, the list row), `test/interview-participant.test.tsx` (consent,
  notice texts, the focus on the start screen), `test/interview-review.test.tsx` (the review's
  focus), `test/interview-notes.test.tsx` (Begin with consent).
