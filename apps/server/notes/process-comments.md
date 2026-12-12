# Process comments (ADR-0044)

`comments/service.ts` (`ProcessCommentService`) is the one writer of `element_comments` and
`element_comment_replies`; `routes/process-comments.ts` serves the contract routes and the MCP
host's `listProcessComments` reads through the same service.

- **Anchor:** `create` reads `main`'s head (`ModelService.getCompiled("main")`): no commit is
  `ref_not_found`, no such process `element_not_found`, a step must be a DSL step of the process or
  a flow node of its BPMN file at that head (`parseBpmn`). The row keeps the head (`commit`) and
  `processFingerprint` (`comments/fingerprint.ts`: SHA-256 of the process without `provenance`,
  `key` and `id`, plus its BPMN text).
- **Changed since:** every answer compares the row's fingerprint with the process on the current
  head; the head's fingerprints are computed once per head (the service keeps the last head). A
  comment written on the current head is never "changed"; a removed process neither.
- **Rights:** `mayResolve` (Experts, admins, KeyUsers whose `principal.departments` hold the
  process's department on `main`; a removed process only Experts and admins; a KeyUser outside is
  `forbidden` `department`, others `role`). Delete: author without a live reply (`conflict`
  otherwise), admins always; a reply its author or an admin. Each answer carries `canResolve` and
  `canDelete` for the caller. No `authorizeChange`: nothing in the workspace changes.
- **Soft delete:** the text is emptied, `deleted_at`/`deleted_by` set, and one
  `process-comment-delete` audit event (comment id, process, reply id; never the text) in the
  delete's transaction. Lists leave deleted comments and replies out.
- **Renames:** `app.ts` registers `followRenames` with `ModelService.onKeysRenamedOnMain`.
  `commitFiles` calls the listeners with `meta.renamedKeys` and `commitMerge` with the request's
  `renamedKeys` (the proposal merge passes `proposalRenamedKeys`; no trailer is written for them),
  both only for `main` and after the ref moved. A listener's failure is logged
  (`renamed keys not followed`) and the commit stands. A push's renames are never followed.
- **Public demo:** the routes are `viewer` routes; the access hook narrows a visitor to `GET`.
- Tests: `test/process-comments.test.ts` (rights, anchor, F2 and merge renames, `renameProcess`,
  removed and archived processes, audit).
