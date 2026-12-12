# Process comments (ADR-0044)

`features/process-comments/` holds everything of the comments in the web app.

- `comments-data.ts`: the queries (`processCommentsQuery`, `processCommentCountsQuery`, all under
  `PROCESS_COMMENTS_KEY`, invalidated as a whole by every write in `useCommentWrites`: a reply,
  a state and a delete also when refused, as a refusal often means a stale thread, #425),
  `mayComment` (a role and not the public demo's visitor) and `COMMENTS_REF` (`main`: comments
  belong to `main` only).
- `comment-entry.tsx`: the quick entry, one field plus the kind select („Hinweis“ by default),
  Ctrl/⌘+Enter sends, the field keeps the focus for the next remark; a save that arrives later
  clears only the text it sent, what was typed meanwhile stays. With `openForm` it takes part in
  the page's one-form host (the step details' entry: typed text asks „Änderungen verwerfen?“
  before another step shows, #425).
- `comment-thread.tsx`: one comment, its replies and the caller's actions as the answer allows
  (`canResolve`, `canDelete`, replies' `canDelete`); one error line for the last write (every
  write resets the others), a reply's delete disabled while one runs.
- `comments-panel.tsx`: „Kommentare“ on the process page, after the journey pane.
- `journey-comments.tsx`: `useJourneyComments` (only on `main` with a role), `withComments` (the
  BPMN badges' `comments`), `StepComments` („Kommentar zum Schritt“ in the step details) and
  `PresentationComment` („Kommentar“ in the presentation bar, a popover; „Bezug“ only when a step
  was chosen on the diagram, the step shown first included once clicked; changing it keeps the
  text and kind). `withComments` gives an id without a step's entry no `mapped`, so an event or a
  gateway with comments is never marked unlinked.
- `comments-page.tsx` and `comments-search.ts`: the overview tab „Kommentare“ of Architektur
  (`/r/$ref/e/comments`): Experts and admins by role (others read a notice), always `main`'s model
  and comments; rows, filters, counts and the download from `@c4visual/views`. A row of a removed
  process (no page to open) offers the state and „Löschen“ as its answer allows. The palette
  lists the page after „Architektur“ for Experts and admins in every mode (`roles` on its
  `ARCHITECTURE_TABLES` entry), as the tab shows it (#425). The „Datum“
  column, the date filters and the download use the viewer's local day (`localIsoDate` as
  `dayOf`), as the threads show local times (#425).
- The process map passes `processCommentCountsQuery` to `DiagramPanel`'s `processComments` in
  KeyUser and Expert mode on `main`.
- The audit page names `process-comment-delete` events (`processCommentDeleted`,
  `processCommentReplyDeleted`, kind `process-comments`).
- Tests: `test/process-comments.test.tsx` (web-mocking: the BpmnView stub).
