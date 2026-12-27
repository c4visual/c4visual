# Changes (`src/changes.ts`, ADR-0021)

Every write channel (upload, DSL editor, forms, BPMN modeler, proposal review and merge, MCP, git
push, interview) changes the workspace with one shape and names itself from one list.

- **`FileChanges`** `{ upsert: [{ path, content }], delete: [path] }` (both lists default to
  `[]`): full contents to write and paths to remove on a base commit; a rename or move is a
  delete plus an upsert. `checkFileChanges(changes, limits?)` applies the rules, first problem
  wins: every path safe (`isSafeWorkspacePath` from `@c4visual/model`: `isSafeRelativePath` and no
  `.git` segment in any case, nor git's NTFS/HFS+ aliases of it such as `.git.` or `git~1`) →
  `unsafe-path`; a workspace file (`isWorkspaceFilePath`:
  `c4visual.json`, `*.c4v`, `*.bpmn`, `*.md` per spec §3) → `not-workspace-file`; a document's text at most
  1 MiB as it is stored → `document-too-large`; every **upserted** path
  one Windows can check out (`isPortableWorkspacePath` from `@c4visual/model`, no device
  name such as `con` or `aux.c4v`, none of `< > " | ? *`, no dot or space at the end of a
  segment) → `unsafe-path` too, with no reason of its own, so every client shows it with the text
  it has (a deleted path is not checked: a file with such a name can be deleted or moved away);
  each path once across both lists → `duplicate-path`; no two upserts that differ only in letter
  case, in the file name or a folder (`findCaseTwin`) → `unsafe-path` at the first of them (a
  twin in the tree the change is laid over needs the repository: the server's
  `ModelService.commitFiles`, and the final tree of every merge is checked against both parents); at least one entry → `no-changes`; at most `maxFiles` entries →
  `payload_too_large`; every upserted content well-formed Unicode (`isWellFormed`: no lone
  surrogate, which UTF-8 would store as U+FFFD) → `not-unicode` with the path (the zod issue sits
  at that upsert's `content`; uploads refuse the same text earlier as `invalid_upload`
  `not-utf8`); at most `maxBytes` of UTF-8 content → `payload_too_large`
  (`FILE_CHANGES_LIMITS`, the upload defaults: 2000 entries, 20 MiB). It returns the `ApiError`
  body (`FileChangesProblem`) or `undefined`.
- `FILE_CHANGES_MAX` (100 000, the highest `C4V_UPLOAD_MAX_FILES`) bounds each list of
  `FileChangesShape`, `UploadRequest.files`, the `resolutions` of both refreshes and the entries
  of `RenamedKeysSchema` and `MovedPathsSchema` in the schema itself: zod refuses a longer array
  with one issue before it reads the items, and `boundedRecord` (`src/primitives.ts`) counts a
  record's entries before `z.record` reads them (also `ProfileColours` and `PropertyColours`).
  Below it the configured limit is `checkFileChanges`'s 413, and a size limit is never
  `bad_request`: `fileListsTooLarge(route, body, limits)` (`src/file-lists.ts`) counts the file
  entries the route's schema takes for the body's type, from the lists' lengths alone (upserts
  plus deletes of `changes`, or of `extraChanges` for an operations body (`source`), or an
  upload's `files` for `kind: "files"`; a key the schema does not define never counts), and gives
  `payload_too_large` (`maxFiles`, the server's limits) over `maxFiles`. The server runs it before
  `parseRequest`, so neither the schemas' `FILE_CHANGES_MAX` nor the value budget refuses such a
  set first; `hasFileLists(route)` names the routes (`commitChanges`, `createProposal`,
  `createAndMergeProposal`, `commitToProposal`, `previewEdits`, `commitEdits`, `stageUpload`). The largest valid set
  (`maxFiles` upserts, or a recorded move of half as many files, with `FILE_CHANGES_MAX`
  renamed keys; a full batch of operations with `maxFiles` generated files) fits
  `REQUEST_VALUES_MAX` (`test/request-limits.test.ts`).
- `RenamedKeysSchema`: keys a change renames, element key → element key (the editor's rename
  refactoring), on `CommitChangesRequest`, `CreateProposalRequest` and `CommitToProposalRequest`.
  The server takes genuine renames only (`invalid_changes` `invalid-renamed-key`).
  It lives here, not in `commits.ts`, so `proposals.ts` takes it without an import cycle
  (`commits` → `edits` → `upload` → `proposals`).
- `MovedPathsSchema` (ADR-0021 update 2026-11-12): the files a client recorded as moved,
  path before → path after (the editor's moves, also of a file edited as well), on the same three
  bodies, here for the same reason. Plain strings: `movedPathsProblem(changes, movedPaths,
  before)` checks them in the handler (each `from` a deleted path, each `to` an upsert of a path
  `before` lacks, no `to` twice; first refused entry in `from` order → `invalid_changes`
  `invalid-moved-path` with `details.path` its `from`). `withMovedPaths(reported, computed)`
  merges them with `movedPathsOf` (a computed move with the same `from` or `to` gives way),
  sorted by `from`: the server's gate and the editor's save check merge alike.
- Schemas: `FileChangesShape` (structure only: a route body, whose handler calls
  `checkFileChanges` with the server's configured limits, so a refusal is `invalid_changes` or
  413, not `bad_request`); `FileChangesSchema` (shape plus the rules with the default limits, for
  clients and tests) and `fileChangesSchema(limits)`. A refusal is one zod issue at the
  offending entry with `params: { code, details }`.
- What needs the repository the server checks: `missing-delete` (deleted path not at the base),
  `base-not-on-target`, `up-to-date` (proposal refresh with nothing to bring in), an upsert equal
  to the base (`no-changes`), and `invalid-renamed-key`: a pair of a client's
  `renamedKeys` that is no genuine rename of the change (`renamedKeysProblem` of `model`), and
  `invalid-moved-path`: an entry of a client's `movedPaths` that is no move of the change
  set (`movedPathsProblem`).
  `InvalidChangesDetails { reason, path?, twin?, from?, to?, check? }`: `path` for a path reason; `twin` is the other path of a known case collision,
  optional for older responses and absent for other unsafe names;
  `from`, `to` (element keys) and `check` (`RENAMED_KEY_CHECKS` of `model`) for
  `invalid-renamed-key`.
- **`ORIGINS`** (`Origin`): `upload`, `editor`, `form`, `bpmn`, `review`, `merge`, `mcp`, `git`,
  `interview`, `ref`, `scenario`, `import`, for the `C4visual-Origin` trailer, the audit and
  proposals.
  `ref` (ADR-0004 update 2026-11-11) is ref management that writes no content (a scenario's
  or snapshot's creation, a scenario's archive or restore): only audit events carry it. `scenario` (ADR-0023 update 2026-11-12) is a proposal made from a scenario: its row, `created` event and
  branch audit event; no commit carries it. `import` (ADR-0032) is a spreadsheet import: its
  commit trailer, audit event and proposal. New origins are appended. **`CLIENT_ORIGINS`**
  (`ClientOrigin`): `editor`, `form`, `bpmn`, `review`, `upload`, the only ones a request body may
  carry; the server sets the rest from the endpoint. The transport (`rest`, `mcp`, `git`,
  `interview`) is not an origin and never comes from a client.
  **`PROPOSAL_ORIGINS`** (`ProposalOrigin`): `ORIGINS` without `ref`, in their order, for
  `ProposalSummary.origin`, the `committed` event and the `ProposalsQuery` `origin` filter (which
  refuses `ref`); the server's `proposals.origin` and its check and the web list's origin filter
  use the same list.
