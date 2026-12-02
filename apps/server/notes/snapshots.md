# Snapshots ([ADR-0004](../../../docs/adr/0004-app-managed-git-repository.md))

`routes/snapshots.ts` registers `createSnapshot` (`POST /api/v1/snapshots`, expert, `commit`,
201): the annotated tag `snapshot/<name>` on the head of `main` or a scenario, permanent and
read-only. It is the only snapshot route; none moves or deletes one, and git pushes of tags stay
refused (`git/push-policy.ts`, ADR-0024). Pinned in `test/snapshots.test.ts` (with the
contract's route table in `packages/api-contract/test/snapshots.test.ts`).

- **Authorization:** `authorizeSnapshot(principal, source, transport)` is `authorizeChange` with a
  `commit` onto the source and no paths: Experts and admins with the `commit` scope, over `rest`
  (`SNAPSHOT_TRANSPORT`); MCP and interview principals are refused on `transport`, KeyUsers and
  viewers on `role`, a proposal or snapshot source on `ref`. The body's `SnapshotSource` already
  refuses a proposal, a snapshot or a commit id (400).
- **Write:** `ModelService.createSnapshot({ name, commit, tagger, note }, actor)` resolves
  nothing itself: the route reads the head (`resolve`, 404 `ref_not_found` for a missing branch,
  also `main` of an empty repository) and tags exactly that commit with `createTag` (`mktag` +
  create-only `update-ref`). The tagger is `authorOf` the caller; the message is
  `Snapshot snapshot/<name>` plus the note as its body (`snapshotTagMessage` of
  `@c4visual/api-contract`). An existing tag is a `RefConflict`: 409 `conflict` with
  `details.ref`, nothing moves. No gate (no content is written). One `ref-update` audit event with origin `ref`
  through `recordAuditSafely`; the answer is the snapshot as the ref list shows it, read the same
  way (`GitWorkspace.listRefHeads` of the tags: the tagged commit's date and author come with the
  listing, no commit is read and the service keeps no per-commit memory; the count is
  pinned in `test/proposal-git-processes.test.ts`).
- **Listing:** `listRefs` gives each annotated `snapshot/*` tag `RefInfo.snapshot { createdAt,
  createdBy, note }` from `GitWorkspace.listRefHeads` (tagger date and name; `snapshotNoteOf` of
  `@c4visual/api-contract`, which the CLI's `mcp --ref` reads the same way, the
  body after the app's subject, or the whole message of a tag the app did not write, without a
  signature block; `null` when empty). A lightweight tag has none. No PostgreSQL metadata.
- The audit event also triggers the push mirror (`mirroredAudit`, [Push
  mirror](push-mirror.md)). Not here: the web dialog.
