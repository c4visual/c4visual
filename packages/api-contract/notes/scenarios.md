# Scenarios (`src/scenarios.ts`, ADR-0004, ADR-0008)

- **`CreateScenarioRequest`** (strict) `{ name, from }`: `name` a `RefSlug` (`primitives.ts`,
  shared with `CreateSnapshotRequest`: the slug rule of `refKind`, lowercase letters and digits in
  hyphen-separated words, at most 64), the new ref is `scenario/<name>`; `from` a
  `ScenarioSource`, `main`, `scenario/<slug>` or `snapshot/<slug>` (not a proposal ref, not a
  commit id). The answer is the new ref's `RefInfo`, as `GET /api/v1/refs` then lists it.
- **`ScenarioParams`** (strict) `{ slug }`: a `RefSlug`, the path of `archiveScenario` names the
  slug alone. **`scenarioArchiveRef(slug, generation = 1)`** = `refs/archive/scenario/<slug>`,
  where an archived scenario's head is kept (ADR-0004 update 2026-11-11); a slug archived again
  (re-created after its archive) takes generation n ≥ 2, `refs/archive/scenario/<slug>.<n>`
  (clarification 2026-11-12; slugs have no dot, so the names never collide; a generation
  below 1 or not an integer throws `RangeError`). **`parseScenarioArchiveRef(ref)`** → `{ slug,
  generation } | null` reads one back (no suffix = 1; `.1`, leading zeros or a second dot are
  `null`), **`SCENARIO_ARCHIVE_PREFIX`** = `refs/archive/scenario/`; both validate
  **`ScenarioArchiveRef`**.
  **`ArchivedScenario`** (strict) `{ name, archiveRef, commit }`: the archived `scenario/<slug>`,
  its archive ref and the head it holds. **`ScenarioProposalsOpenDetails`** (strict) `{ ref,
  proposals }`: the `details` of the 409 `proposal_open` an archive gets while open proposals
  (their numbers, ascending, at least one) target the scenario. **`ScenarioBusyDetails`**
  (strict) `{ ref, retryAfterSeconds }` (a positive integer): the `details` of the 409 `ref_busy`
  an archive gets when a git push registering proposals for the scenario holds it past the
  archive's wait.
- The routes `createScenario` and `archiveScenario` are Experts' and admins' with the scope
  `commit`, not `grantAware`; the server sets the audit origin `ref` (never a client's).
- **Refresh from `main`** (ADR-0023 update 2026-11-12): **`ScenarioName`** (a
  `RefName` of kind `scenario`, also `ArchivedScenario.name`). **`RefreshScenarioRequest`**
  (strict) `{ expectedHead, expectedMainHead, resolutions? }`: the scenario head and `main`'s head
  the Expert saw (compare-and-swap on both) and, for a conflicted merge, at least one
  `ConflictResolution` per conflicted path, the proposal refresh's shape: `take: "proposal"` keeps
  the scenario's side (the refreshed branch, `ours`), `take: "target"` takes `main`'s.
  **`ScenarioRefreshSource`** (ADR-0023 update 2026-11-14): `main` or a `scenario/<slug>`;
  the request's optional `from` (`main` when absent) and **`ScenarioRefreshQuery`** (strict)
  `{ from? }` of `scenarioConflicts` name it. With another scenario, `expectedMainHead` and
  `RefreshedScenario.mainHead` carry that scenario's head (the names stay from the refresh from `main`) and `target` is
  that scenario's side.
  **`PreviewScenarioRefreshRequest`** is the same schema. **`RefreshedScenario`** (strict)
  `{ name, commit, mainHead }`: the scenario, the merge commit (its new head) and the `main` head
  it brought in. **`ScenarioConflicts`** `{ name, ...RefreshConflicts }` and
  **`ScenarioRefreshPreview`** `{ name, ...RefreshVerdict }` add the scenario's name to the
  subject-free shapes of `src/proposal-refresh.ts`, which `ProposalConflicts` and
  `RefreshPreview` extend with the proposal's `number`: `head` is the scenario head, `targetHead`
  `main`'s, `proposal` / `proposalOnly` the scenario's side, `target` / `targetOnly` `main`'s.
  `scenarioConflicts` and `previewScenarioRefresh` write nothing (scope `read`), `refreshScenario`
  needs `commit`; all three are Experts' and admins' over REST, not `grantAware`.
