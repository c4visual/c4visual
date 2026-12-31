# Reports of readers (ADR-0052, #572)

`features/reader-reports/`: „Stimmt nicht oder fehlt?“ for every signed-in reader, the line on open reports, and the cards of
those who answer for them.

- **Sending asks the server for nothing else** (`useSendReport`): a request right after it would stand in the server's log with the
  user id and the time (ADR-0052 §3). So the page counts up by itself, the help of the dialog comes with `openReportsQuery`, which the
  page loads anyway, and the dialog is part of the page's bundle, never a lazy chunk. Never invalidate a query there.
- **`openReportsQuery` asks for all places of a version at once**, and `readerReportsQuery` for all reports of one: one request for the page, and
  no address in the log that names the place.
- `report-button.tsx`: the button (`inline`: a text link) and the dialog. `places`: what can be reported from here, the first
  preselected; they and the commit are fixed while the dialog is open, and the
  typed text stays while the page is open. A session that ends loses it on purpose: on a shared device the next person would see it. `mayReport` hides it on snapshots, commit ids and in
  a public demo.
- `open-reports.tsx`: „2 Hinweise offen“, `print:hidden`. `matches` picks the places a page stands for.
- `report-cards.tsx`: `ReportsPanel` below a page, `LostReportsPanel` on „Anleitungen“ for what has no page any more, `ReportList` for #573
  (`named` says what each is about). `Corrections` are the ways from a report to the change. In
  Management mode a card, and the note on a merged proposal, only read (`showsEditEntries`).
- `step-reports.tsx`: at the foot of „Anleitungen“ beside the diagram. A step's only text is preselected, else the step. A drawn task
  without a `step` can be chosen there even without a document (`drawnStep`, `process-journey-page.tsx`).
- `report-answer.tsx`: `?report=` on the writing page shows the report and marks „Bekannter Fehler“; after the save the
  server remembers the proposal or commit (`useWrittenFrom`). A save that is in at once (a commit, „Speichern und freigeben“) asks whether the report is settled, a merged proposal on
  its page (`AnsweredReports`) and on the card.
- Administration · Hinweise (`features/admin/reader-reports-page.tsx`): „Wo gibt es Hilfe?“. An untouched form follows what is stored; what was typed goes out with what was seen (`seen`, #1047). Text and link are one
  statement: when somebody else has changed either of them, the save is refused, the note says from what to what, and saving again replaces it.

Tests: `reader-reports.test.tsx`, `e2e/writes/reader-reports.spec.ts` (also that sending makes one request).
