# Process comments (ADR-0044)

`features/process-comments/` holds everything of the comments in the web app.

- `comments-data.ts`: the queries (`processCommentsQuery`, `processCommentCountsQuery`, all under
  `PROCESS_COMMENTS_KEY`, invalidated as a whole by every write in `useCommentWrites`),
  `mayComment` (a role and not the public demo's visitor) and `COMMENTS_REF` (`main`: comments
  belong to `main` only).
- `comment-entry.tsx`: the quick entry, one field plus the kind select („Hinweis“ by default),
  Ctrl/⌘+Enter sends, the field keeps the focus for the next remark.
- `comment-thread.tsx`: one comment, its replies and the caller's actions as the answer allows
  (`canResolve`, `canDelete`, replies' `canDelete`).
- `comments-panel.tsx`: „Kommentare“ on the process page, after the journey pane.
- `journey-comments.tsx`: `useJourneyComments` (only on `main` with a role), `withComments` (the
  BPMN badges' `comments`), `StepComments` („Kommentar zum Schritt“ in the step details) and
  `PresentationComment` („Kommentar“ in the presentation bar, a popover; „Bezug“ only when a step
  was chosen on the diagram).
- `comments-page.tsx` and `comments-search.ts`: the overview tab „Kommentare“ of Architektur
  (`/r/$ref/e/comments`): Experts and admins by role (others read a notice), always `main`'s model
  and comments; rows, filters, counts and the download from `@c4visual/views`. The „Datum“
  column, the date filters and the download use the viewer's local day (`localIsoDate` as
  `dayOf`), as the threads show local times (#425).
- The process map passes `processCommentCountsQuery` to `DiagramPanel`'s `processComments` in
  KeyUser and Expert mode on `main`.
- The audit page names `process-comment-delete` events (`processCommentDeleted`,
  `processCommentReplyDeleted`, kind `process-comments`).
- Tests: `test/process-comments.test.tsx` (web-mocking: the BpmnView stub).
