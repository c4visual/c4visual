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
  before another step shows, #425). The rail's entry has no `openForm`: it follows the chosen step
  and keeps its text. `useCommentDraft` holds the text, the kind and
  the save. The presentation's popover unmounts its entry, so `PresentationComment` owns the draft and passes it in
  (#561): never a copy of the text alone, or a save that is still running is sent twice.
- `comment-thread.tsx`: one comment, its replies and the caller's actions as the answer allows
  (`canResolve`, `canDelete`, replies' `canDelete`); one error line for the last write (every
  write resets the others), a reply's delete disabled while one runs.
- `comments-panel.tsx`: „Kommentare“ on the process page, a tab of the rail beside the Flow panel (#450): the quick entry
  on top, on the step chosen on the diagram or in the step list (`step`; „Bezug“ turns it to the process until another
  step is chosen; no key per target, so the typed text stays), then „Offene | Alle“ and the threads.
- `process-journey/process-rail.tsx`: the rail itself, with „Kommentare“ and „Anleitungen“ as tabs
  ([documents.md](documents.md)); without comments (another ref) the instructions alone under a heading.
  `RailRow` puts the Flow panel and the rail in one row from a 1280px window on (a media
  query, `min-[80rem]:`, never a container query: a query container would hold the presented
  diagram, which is `position: fixed`), below it in a narrower one. Beside
  the flow the rail is as tall as the Flow panel (at least 440px) and its lists scroll. Once
  opened, both tabs stay mounted, also while it is collapsed, so neither loses anything; the tab is `c4v.processRail.tab`. Collapsed,
  a strip whose one button opens it and names both numbers; both toggles carry
  `aria-expanded` and hand the focus to the other. The choice is per browser,
  `c4v.processComments.rail` (`open` | `collapsed`, `preferences/storage.ts`); without one the
  rail starts collapsed, so the diagram fits on first view (owner, #450). A toggle calls the
  page's `onToggle`, which fits the diagram („Alles einpassen“, the handle's `fit`) two frames
  later, once the view has its new width. The guide screenshot opens the rail before its shot.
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
