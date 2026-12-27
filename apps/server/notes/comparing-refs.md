# Comparing refs

`routes/compare.ts` registers `compare` (`GET /api/v1/compare?base=&head=&mode=fork|direct`,
viewer, `read`): the semantic diff of two refs for the scenario diff view and its "Vergleichen
mit" picker. `compareRefModels(deps, query)` (`model/compare.ts`) does the work, with
`compareDependencies` (routes/compare.ts); MCP `compare_refs` calls it too, through
`compareMcpRefs` (mcp/context.ts, `McpContext.compareRefs`): a side that fails `RefOrCommit` or
is `ref_not_found` is the tool's `unknown_ref`, `unrelated_histories` stays that code.
`registerMcpRoutes` gets the `workspace` for it. Pinned in `test/compare.test.ts` (also the
tool's answer against the route's, both modes; the contract in
`packages/api-contract/test/compare.test.ts`).

- **Sides:** `ModelService.resolve` of `base` and `head` (a ref name or a commit id; 404
  `ref_not_found` with `details.ref`), then `GitWorkspace.mergeBase`. `fork` (the default)
  diffs the merge base → `head`, as the proposal review diffs an unmergeable proposal, so a
  scenario shows only its own changes after `main` moved and also when it was created from a
  snapshot; no merge base is 422 `unrelated_histories`. `direct` diffs `base` → `head` as
  given (a snapshot against `main`; `mergeBase: null` for unrelated histories). Both compiles
  come from the compile cache by commit (`readCompiled`): a repeated call compiles nothing.
- **Renamed keys:** the `C4visual-Renamed-Key` trailers (`trailersBetween`) of the commits the
  app wrote, `appCommitsAmong(db, commits)` (proposals/store.ts): an `app_commits` row, a
  content write (`pathCount` > 0) through an app origin (`appWrittenCommits`,
  model/app-commits.ts, not `git`, whose trailers are the client's, ADR-0021/ADR-0024, and
  not `ref`), `planned` when its writes are a guided-form or review-queue save straight onto
  `main` or a scenario (origin `form`
  or `review` on a `main`/`scenario/*` ref, which `commitEdits` writes, and `commitChanges` with `form` for texts of
  documents alone, which rename nothing: the contract refuses renamed keys, moves and other files with it, and must go
  on doing so; `import`, which only `commitImport` writes and which renames nothing) or when a
  proposal's operation batch was planned into it (`plannedCommitsAmong`, proposals/store.ts). On
  a proposal ref `form`/`review` alone proves nothing (a client may name them for a change set
  from files); an `editor`, `bpmn` or `upload` save stays on the client-named rule.
  `renamedKeysOf` composes and checks them against the two compiles, as for the proposal review.
 From the merge base: `mergeBase..head` when `from` is the merge base; otherwise
  the renames of `mergeBase..base` are undone and those of `mergeBase..head` applied
  (`composeRenames` of `@c4visual/model`, the merge base compiled from the cache; a pair counts only as `diff`
  applies it). The audit retention (`C4V_AUDIT_RETENTION_DAYS`) prunes no `app_commits` row: a
  rename the app wrote stays one change after its audit event is gone (a commit whose
  record failed shows as a removal and an addition).
- **Recorded moves:** the `C4visual-Moved-Path` trailers of the same commits (one
  `appCommits` lookup for both trailer keys, `trailersOf`), handed to `changesBetween` as the
  proposal review does: `mergeBase..head` when `from` is the merge base; otherwise those
  of `mergeBase..base` undone first (`undoneMoves`, write/trailers.ts: newest first, each `a -> b`
  as `b -> a`), so `recordedMovesOf` composes `base` → `head` and checks each move against the two
  compiles' files. A moved and edited file keeps its inherited findings inherited in
  `diagnosticsDelta`; a pushed commit's trailer maps nothing.
- **Diagram changes:** `collectDiagramPairs` looks up only differing referenced XML
  bytes in the two existing cached `CompiledFiles`, mapping renamed process keys and prior
  diagram paths. No extra compile/Git read and no synchronous parser on the request thread.
  One `CompilePool.compareDiagrams` interactive operation carries only selected
  `{ process, beforePath, bpmnFile, before, after }` pairs, never models or the full workspace.
  `compile-worker.ts` supplies `compareDiagramPairs` as `serveCompiles`' fourth callback; its
  parser/diff/canonical work shares the existing caller fairness, queue/execution deadlines,
  worker heap cap and error propagation (as does `diagramNodes`, the fifth callback: the flow nodes
  of one BPMN file for the process comments and the process interview). No new scheduler/config. Empty selection skips admission.
  The test server's explicit in-process compiler mode injects the same pure operation; production
  always uses the pool. Pool refusals propagate to the existing retryable 503 handler, never a
  fake zero/unavailable success. Heap crashes propagate through the existing safe 500 handler
  (not a new retryable-refusal policy). Malformed/missing XML is explicit `comparison: unavailable`.
  `diffBpmn` is unchanged: if its delta is empty but canonical parsed non-DI data differs, mark
  comparison unavailable; bounds/XML/property/collection order alone do not count. The same
  holds for XML outside the diagram interchange that the parsed document leaves out (a timer
  value, a condition, a default flow, documentation, extensions): `nonDiXml` digests each file
  without its `BPMNDiagram` (linear, hand-written scanner). Elements and attributes count by
  namespace URI and local name (a prefix does not, a URI does), and so do QName values
  (`xsi:type`, BPMN's QName attributes such as `structureRef`, schema-defined QName values with a
  declared prefix); attribute values count as written after XML's own normalization (line
  breaks, a tab or line break in an attribute value), and an element's text as one string, its
  text and CDATA sections joined in order, so whitespace inside a condition and the order of its
  pieces count. Comments,
  prolog, namespace declarations, whitespace-only text between elements, attribute and sibling
  order do not. A difference there is unavailable too, never a false layout-only zero; a file
  it cannot read counts as changed. Pinned on XML pairs alone in
  `test/compare-diagram-pairs.test.ts` (no repository or compile). Safe fetchable
  paths only are returned. Each drawing process counts once unless already in the element diff.
  Focused tests: `test/compare-diagrams.test.ts`, `test/compare-diagrams-worker.test.ts` (including
  a real production worker operation and controlled queue/deadline/heap failures).
- **Answer:** `diff(from, head, { renamedKeys })` (a rename is one changed element),
  `changeCount` (model/scales plus diagram processes not already counted: the chip's "N Änderungen"), `diagnosticsDelta` (the
  ADR-0021 gate's delta, `changesBetween`: moved paths and renamed keys mapped),
  `baseCommitsSinceFork` (`GitWorkspace.commitCount(mergeBase, base)`, both modes; `null`
  without a merge base: the fork notice's "N Commits"), `fromCommittedAt` (`readCommit(from)`:
  the scenario diff view's "Gezählt ab dem Abzweig von main am …") and `previewNames` of the diff keys, the
  renamed keys' old keys and the findings. `cache-control: private, no-cache` and no ETag: the
  renamed keys read `app_commits` as well as git.
- Not here: the overlay (`packages/views`), the banner and the picker.

Direct writes to main and scenario branches persist a SQL intent before the branch moves. Git
records a private receipt in the same ref transaction as the branch update. If recording provenance
fails, startup uses the matching receipt and intent to recover the `app_commits` entry used by
compare, then removes both. A SQL intent alone stays pending and emits a warning. A pushed trailer
cannot establish rename provenance.
