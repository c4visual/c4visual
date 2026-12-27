# Commits (`src/commits.ts`, ADR-0021)

The DSL editor and the BPMN modeler of an Expert save one `FileChanges` with `commitChanges` onto
a `WritableRef` (`main`, `scenario/*`); saves to proposal refs use `commitToProposal`. A
proposal ref is `bad_request` (the params schema), so `commitChanges` answers no proposal codes.


- `CommitChangesRequest { expectedParent: CommitId | null, changes: FileChangesShape, message?,
  renamedKeys?: RenamedKeysSchema (element key → element key), movedPaths?: MovedPathsSchema
  (path → path, the editor's recorded moves), origin: CommitOrigin }`;
  `COMMIT_ORIGINS` = `editor`, `bpmn`, `form`. `form` is for the texts of documents alone (the writing page): with
  another file, a delete, renamed keys or moves it is `bad_request`, since the server trusts the renamed keys of a
  `form` commit as the planner's. `expectedParent` is the commit the client loaded (`null`:
  the first save onto a missing `main`); the server never moves the change onto a newer head
  (409 `ref_changed`).
- `CommitChangesResponse { ref, commit, files: [{ path, change: added|modified|deleted }] }`,
  sorted by path; upserts equal to the parent's file are left out and not committed.
- The descriptor declares `tokenScope: "commit"`; the server checks it in the access hook and
  again in `authorizeChange`.
