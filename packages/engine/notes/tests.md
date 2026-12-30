# Tests

- **Golden test** (`test/golden.test.ts`): compile `examples/muster-fertigung` (read with
  `node:fs`; tests only) and assert exactly the expected diagnostics from its README (code,
  severity, target, params and source), cross-checked against the README's table and counts,
  plus a snapshot of the model (ranges compacted to `line:char-line:char`), the step sequences,
  the coverage, the stats and the README's "What the analyses should show". Update the snapshot
  deliberately, never blindly: `pnpm --filter @c4visual/engine exec vitest run -u`.
- **Demo layer** (`test/demo-layer.test.ts`): replays the manifest of
  `examples/demo-company-layer` on the demo company (`examples/demo-company`; `test/demo-layer.ts`:
  `readManifest`, `applyPatch`, which finds each unified-diff hunk by its lines and refuses a
  missing, ambiguous or new-file hunk; the server's demo loader has the same reader, and
  `apps/server/test/demo-patch-reader.test.ts` fails when the two disagree) and asserts, like the
  golden test, exactly the expected diagnostics its README lists for `snapshot/ist-2026-q3` and
  `scenario/soll-2027` (code, severity, target, params; table and counts), that `main` ends as the
  demo company, that the predecessor lacks `wms_spedition` and that the scenario resolves C4V-OT-001
  and the o2c C4V-PR-003 (by the assembly plant's ERP consolidation: `erp_montage`,
  `pruefstand_erp_direkt`). No model snapshot and no source ranges, so example edits outside the
  patches' hunks keep it green. The KPI story: the three intentional KPI findings with their params,
  the Monatsbericht's twelve KPIs and the coverage (15 of 19 KPIs traced, the four untraced ones the
  README names), Nettoumsatz's, Auftragseingang's and Offene Forderungen's origin, every demo
  measure through the MetricFlow shape of `packages/model/test/analysis/metricflow-shape.ts` (a
  re-export of the model's `metricFlowShape`, record counts sum 1;
  `expectAgreesWithAdditivity` too), the bus matrix against the demo company README's table
  (`readmeBusMatrix` parses it: one header cell per dimension, its code span the key) and the
  scenario's step „Eigenständiges Berichtswesen“, called „Eigenes DWH“ (`bi_eigen`, the reports'
  `system`, the diff). Cited titles that name the old company keep their words, their assertions
  follow the new one. All on the one compile per ref of the file.
- **The spec's example** (`test/spec-example.test.ts`): reads section 17 of
  `docs/reference/language-specification.md` (each `c4v` block into the file its first line `// <path>` names, the
  `json` block as `c4visual.json`), compiles it once in `beforeAll` and asserts zero diagnostics,
  that the text uses every word of `SOFT_KEYWORDS_1_1` (frozen to spec 1.1, the words spec
  1.2 adds are the §18 example's), the fiscal year setting and what the section's
  closing paragraph derives (additivity per measure, the bus-matrix role, Nettoumsatz's origin).
  The spec is a test input of this package (`packages/engine/turbo.json`, with the root's
  `examples/**`; `scripts/ci-scope.test.mjs` names the spec's readers): a spec edit there runs
  the engine's tests in CI.
- **The spec 1.2 example** (`test/spec-example-1-2.test.ts`): the same reader on
  section 18 (the schema files under `catalog/schemas/`), zero diagnostics, every word spec 1.2
  adds (`SOFT_KEYWORDS_BY_VERSION`) and the forms they take
  (`history from|to|current`, `kind date`, `holds legalEntity`, a `references`, an org `code`),
  and what its closing paragraph derives: the table roles, Nettoumsatz from `RECHNUNGSPOS.NETTO`
  to `FACT_SALES.NET_AMOUNT`, the DWH join fragments (surrogate, business key with the validity
  condition, org code, date key) and the ERP's header join. The §17 test stays frozen.
- **Determinism:** two compiles are deep-equal (`toStrictEqual`), a reordered `FileSet` gives the
  same result, and the result survives a JSON round trip.
- Small `FileSet` fixtures (`test/helpers.ts`: `fileSet`, `summary`, `reordered`) for
  classification (`classify.test.ts`), C4V-FILE-005 (`dsl-version.test.ts`), the layout findings
  C4V-FILE-006 and C4V-PR-008 (`layout-findings.test.ts`: each misplaced path, files without a
  finding, the department filter, a process pointed at a new diagram, reordered and incremental
  compiles), BPMN step names (`step-names.test.ts`), the Medienbruch cases of the release review
  end to end from DSL and BPMN to C4V-PR-003/C4V-PR-005 (`medienbruch-review.test.ts`, a
  by-hand step, a hub as two interfaces, object vs. group data, link events) and the
  orchestration (`compile.test.ts`:
  cross-file linking, BPMN order and lanes, every stage in one sorted list, concurrency, C4V-PR-007
  for an unreadable BPMN file).
- **Incremental compile** (`test/incremental.test.ts`): a scripted sequence on the example (DSL
  edits and a syntax error, BPMN edits and an unreadable file, adding and deleting `.c4v`, BPMN
  and ignored files, `dslVersion` broken, edited meanwhile and fixed, everything reverted, `load`
  replacing the workspace); after each step the result `toStrictEqual`s `compile(files)` and a
  JSON round trip of itself. The load and a full compile of the example run once, in `beforeAll`
  (the cold start is paid there), and the load's cases each check one thing.
  `test/incremental-counting.test.ts` wraps `buildPartialModel` and `parseBpmn` (`vi.mock`) and
  counts: an edit in a department file nothing refers into rebuilds only its partial model, one
  others refer into rebuilds exactly what the session relinked, an unchanged text nothing, a BPMN
  edit one parse and no partial model.
  `test/incremental-outside-layout.test.ts`: a `.c4v` file outside the layout loaded, edited,
  added, moved into the layout and back, removed, on the compiler's own services and on shared
  services where another caller builds a document for every changed file (as a language server
  does for an open buffer or a file event); each step `toStrictEqual`s `compile(files)`.
- **The same answer as the plain way** (`test/apply-operations-same.test.ts`, #870): `applyOperations` against `test/one-by-one.ts`, which links
  the whole workspace after every operation and compiles from scratch. The lists are made up from the elements of an example company
  (`test/random-operations.ts`: a maker for every kind of operation, so a new kind does not compile without one; many operations name what the ones before
  them made). Compared to the letter: the whole answer, refused operations at their index, and that two halves one after the other leave the same files. Some cases
  are an interview, bring files of their own, have a file with a syntax error or a document without `kind`. A few seeds run in the suite. Whoever changes how
  a list is planned runs thousands (`test/compare-lists.ts` says how), in both companies, and gives a list that differs its seed in the test.
- **Applying operations** (`test/apply-operations.test.ts`): on the example, `setDescription`
  changes one line and introduces nothing; a refusal returns its index; the result is the same
  with or without `base` and for a reordered `FileSet`; an extra `.bpmn` change is included,
  compiled and hashed; a second operation is planned on the first one's result; a local interface
  crm -> erp carrying `angebot` resolves the o2c C4V-PR-003 with `protocol api` and introduces only
  C4V-LOC-001, with `protocol manual` keeps it (now naming the interface in `manualInterfaces`,
  neither resolved nor introduced) and introduces C4V-LOC-001 and C4V-IF-002; extra deletes and
  an unsupported `dslVersion` on tiny fixtures; `composeRenames`. Every result `toStrictEqual`s
  `compile` of the files after the batch. `test/apply-operations-hints.test.ts` wraps
  `planOperation` (`vi.mock`) and checks the step-order hints (a plain copy read during the call),
  including missing/malformed extra BPMN and hints for every operation, and that an operation
  changing no `.c4v` file keeps the linked workspace and hints for the next.
  `test/apply-operations-lazy-hints.test.ts` wraps `planOperation`, `buildPartialModel`,
  `merge` and `stepOrder`: only a `linkStep` that creates a step merges and reads the step order
  while planned, and hints not read during the batch throw when read after it.
  `test/apply-operations-real-hints.test.ts` uses no mocks: real `linkStep` calls insert
  missing branches in BPMN display order (DI position differs from XML/id/operation order), for an
  existing BPMN file and one supplied only by `extraChanges`.
  It checks DSL/model order, unchanged BPMN/comments, full coverage, fresh compile equality and
  reordered-input determinism; the wrapper test stays because it also pins absent/invalid hints.
  `test/operation-summary.test.ts`
  (one sample per operation kind) and `test/plan-hash.test.ts` (FIPS vectors, `node:crypto`).

`test/process-draft.test.ts` uses real generator/planner/compiler calls (the sequential draft is
planned once, in `beforeAll`, and its cases each check one thing): sequential/XOR/loop/parallel diagrams,
explicit IDs/control-flow order, full task coverage, typed unsupported/approximation carry-forward,
renamed/colliding identities, own/catalog/foreign references, CRLF/comment preservation, actual
inherited/new-error gates, orphan/unmapped generated BPMN, and conservative DSL-only derivation.
The maximum supported graph (32 lanes, 100 tasks: 133 operations) is planned one limit per case,
on a workspace of one department file: 32 lanes (34 operations) and 100 tasks (102, past the
ordinary 50); the graph at both limits is only generated.
No mocked semantic replay or real provider call substitutes for these checks.
