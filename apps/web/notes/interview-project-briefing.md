# Administration: the interview's project briefing (ADR-0017, update 2026-11-16)

Decided by the maintainer; the look follows the KI-Assistent page's panels (no
design). `/admin/ai-settings` shows two more panels below the settings form, outside it and with
their own saves: **Projektbriefing** and **Versionen** (`features/admin/interview-briefing-section.tsx`,
queries in `interview-briefing-query.ts`, the form's rules in `interview-briefing.ts`). The page
renders them for admins only (`AdminPage`), so a non-admin fetches nothing. Once the briefing
has loaded, the form stays: a failed background reload (TanStack keeps the data, `isError`) shows
`reloadError` with „Erneut versuchen“ above the form and keeps the draft, which lives only in the
form; the load error replaces the panel only before any data. When a newer version is loaded
under the form (a reload, a retry, the network that comes back), `rebaseBriefingDraft` gives the briefing
and each note the admin left as loaded the new text and keeps the edited ones, so a save never
writes an old text back. **Not where that could replace another admin's text without a word** (`BriefingForm` in `interview-briefing.ts`, the only place that moves the version a save names, #1041): when both have changed the same text, or the answer to a write of one's own got lost and the
version is not the draft, the draft keeps its version, the page says that there is a newer one, and the server refuses the save.

- **Form.** One textarea „Briefing (Markdown oder Text)“ (`min-h-[16rem]`) with a live counter
  „n von 20.000 Bytes“ (`utf8Bytes` of the contract, `INTERVIEW_BRIEFING_MAX_BYTES`), then
  „Hinweise zur Organisation“ (below, update 2026-12-12), each open note with its counter
  against `INTERVIEW_DEPARTMENT_NOTE_MAX_BYTES`. `briefingRequest` mirrors the contract (bytes, no NUL):
  a refused field shows its error, takes the focus and nothing is sent. The PUT carries the
  briefing and only the non-blank notes, sorted by department key. „Briefing speichern“ is
  disabled while the draft equals the version it was made of (`briefingUnchanged`) and there is no newer one; a failed write keeps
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
  the version (`interviewBriefingVersion`), shows its text pre-wrapped and its notes by element
  name and kind (an element `main` lacks: its id, „nicht mehr im Hauptstand“), read-only, and offers „Diese Version wiederherstellen“ for every version but the current.
- **Both questions name the version they replace** (`interview-briefing-replaced.tsx`, #1047), by whom and since when, and that what is typed and not saved is lost with it. That version goes along (`replaces`), as it stood when
  the question was opened: a reload meanwhile does not move it. Is another one current by then, the server writes nothing, the question names that one, and the button waits a second (`usePause`). Nothing is merged: the versions stay in the list.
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

## „Hinweise zur Organisation“ (ADR-0017, update 2026-12-12, #395)

- **Tree.** `useMainOrgTree` (beside `useMainDepartments` in `role-mappings-page.tsx`, the same
  compiled `main`) → `orgTree` (`features/admin/org-tree.ts`, pure): the company at the top, below
  it the legal entities, the sites (each by name) and the departments nested by `partOf` (no
  parent, a parent `main` lacks or a `partOf` cycle: at the top). Without a company the rest stands
  side by side; `[]` for an empty or missing `main`. Rendered as nested `ul`s, each entry an `h4`
  with its name, its kind (`briefing.kind.*`) and, in Expert mode (`useOptionalAudience`), its id
  in Plex Mono. The accessible names carry the kind, since a company and its legal entity often
  share a name: „Hinweis für Einkauf (Abteilung)“, „Hinweis hinzufügen: Werk A (Standort)“,
  „Entfernen: Hinweis für … (…)“.
- **Notes.** An entry without a key in the draft shows „Hinweis hinzufügen“; adding puts the key
  (empty) into the draft and focuses its textarea (`data-org-note`), „Entfernen“ deletes the key
  and focuses the entry's add button (`data-org-add`). `rebaseBriefingDraft` keeps a removed note
  removed. With 100 open notes the add buttons are disabled and the limit is said.
- **Filter.** „Organisation filtern“ (`type=search`) narrows by name or id (case and accents
  folded, `filterOrgTree`), keeping each match's ancestors; „Kein Eintrag passt zum Filter.“
- **Rule.** Above the tree `briefing.orgRule` (`data-org-rule`): the tree is `main`'s
  organization, only its entries get a note and only its departments an invitation, how a
  department gets there, and „Mehr dazu in der Hilfe“ (`briefingOrgGuide` in `lib/help.ts`, the
  guide's „Hinweise zur Organisation“). The invite dialog says it short below the department select
  (`interview.invitations.departmentRule`, the select's `aria-describedby`). An empty `main`:
  `briefing.orgEmpty` instead of the tree.
- **Orphans.** Notes on keys the tree lacks stay in the region „Nicht mehr im Hauptstand“ below
  the tree with their text, counter and „Entfernen“ (label „Hinweis für <id> (nicht mehr im
  Hauptstand)“).
- **Tests:** `test/interview-briefing.test.tsx` (tree structure from the example's company, legal
  entities, sites and nested departments; filter; add on a site and the company, remove with
  focus, the PUT body; the orphan group; the Expert id; an empty `main`; the rule and its link),
  `test/interview-invitations.test.tsx` (the dialog's sentence in de and en). E2E:
  `e2e/interview/briefing.spec.ts` adds the notes through „Hinweis hinzufügen“ and checks the
  provider's `orgNotes`.
- **Concurrent saves and the notes panel (#428):** a save sends `baseVersion` (the version the
  draft was edited from); a 409 `conflict` shows „Ein anderer Admin hat das Projektbriefing
  inzwischen gespeichert …“ and reloads, so the rebase brings the other texts into untouched
  fields. A refused note clears the filter before it takes the focus. Removing the last note of
  „Nicht mehr im Hauptstand“ focuses the status line („Hinweis für … entfernt.“), else the next
  one. When `main` cannot be read (`useMainOrgTreeState`'s `failed`), an alert with a retry
  replaces „Organisation wird geladen …“ and every stored note is listed by its id. The orphan
  group filters by id without the `org:` prefix (`orgKeyMatches`).
