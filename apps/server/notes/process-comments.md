# Process comments (ADR-0044)

`comments/service.ts` (`ProcessCommentService`) is the one writer of `element_comments` and
`element_comment_replies`; `routes/process-comments.ts` serves the contract routes and the MCP
host's `listProcessComments` reads through the same service.

- **Anchor:** `create` reads `main`'s head (`ModelService.getCompiled("main")`): no commit is
  `ref_not_found`, no such process `element_not_found`, a step must be a DSL step of the process or
  a flow node of its BPMN file at that head (`ModelService.diagramNodes`: the compile worker
  parses the file, never the request thread; the ids are kept per head). The row keeps the head (`commit`) and
  `processFingerprint` (`comments/fingerprint.ts`: SHA-256 of the process without `provenance`,
  `key`, `id` and the properties `review_status` and `business_owner`, plus its BPMN text; `formerFingerprint` is that of release 0.6.2, for older comments). The insert runs under the
  advisory lock `RENAME_LOCK` that `followRenames` takes too, on the head read again there: a
  process renamed meanwhile is `element_not_found`, never a comment on the old key.
- **Bounds:** `PROCESS_COMMENT_LIMITS` (api-contract): 500 live comments per process, 100 live
  replies per comment, counted in the write's transaction; past them `conflict` with
  `details.limit` (`comments`, `replies`) and `max`. The list reads replies by a subquery on the
  comments' condition, never one bind parameter per comment.
- **Changed since:** every answer compares the row's fingerprint with the process on the current
  head; the head's fingerprints are computed once per head (the service keeps the last head). A
  comment written on the current head is never "changed"; a removed process neither.
- **Rights:** `mayResolve` (Experts, admins, KeyUsers whose `principal.departments` hold the
  process's department on `main`; a removed process only Experts and admins; a KeyUser outside is
  `forbidden` `department`, others `role`). Delete: author without a live reply (`conflict`
  otherwise), admins always; a reply its author or an admin. Each answer carries `canResolve` and
  `canDelete` for the caller. No `authorizeChange`: nothing in the workspace changes.
- **Soft delete:** the text is emptied, `deleted_at`/`deleted_by` set (an admin's delete of a
  comment empties its live replies too), and one
  `process-comment-delete` audit event (comment id, process, reply id; never the text) in the
  delete's transaction. Lists leave deleted comments and replies out. A reply and every delete
  first lock the comment's row (`lockedComment`, `for update`), so the author's check for a live
  reply and a reply sent meanwhile never both pass.
- **Renames:** `app.ts` registers `followRenames` with `ModelService.onKeysRenamedOnMain`.
  `commitFiles` calls the listeners with `meta.renamedKeys` and `commitMerge` with the request's
  `renamedKeys` (the proposal merge passes `proposalRenamedKeys`; no trailer is written for them),
  both only for `main` and after the ref moved. A listener's failure is logged
  (`renamed keys not followed`) and the commit stands. A push's renames are never followed. At
  startup (`onReady`, after the proposal reconcile) `followMissedRenames` moves the comments whose
  key is no process on `main` along the `C4visual-Renamed-Key` trailers of the app's own commits
  since their `commit` (`keyRenamedSince`, `model/renamed-since.ts`, shared with the value stream
  reports): a process that stopped after the ref moved.
- **Public demo:** the routes are `viewer` routes; the access hook narrows a visitor to `GET`.
- Tests: `test/process-comments.test.ts` (rights, anchor, F2 and merge renames, `renameProcess`,
  removed and archived processes, audit; the review status, the bounds, the reply/delete race,
  the rename race, the replies subquery and the missed renames, #425).
