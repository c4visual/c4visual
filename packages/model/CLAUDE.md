# @c4visual/model

The domain core: the canonical company model and everything computed purely from it (types,
merge, domain rules, analyses, semantic diff, path rules, edit operation types). It is isomorphic
and depends on nothing: it never parses DSL, reads files, touches the DOM or Node, or reads a
clock. Every other package builds on it.

## Rules

- Pure TypeScript: no Langium, no DOM, no Node APIs, no IO, no runtime dependencies.
- Plain, JSON-serializable data (`readonly` types + functions). No behavior-carrying classes; no
  `Map`/`Set` in serialized output (sorted arrays or records).
- **Deterministic:** sort every output collection by key with `compareElementKeys`, other
  strings with `compareStrings`, never `localeCompare`; rules return diagnostics sorted with
  `compareDiagnostics`.
- **No clock:** date-relative findings take the reference date as an argument
  (`portfolioDateFindings(model, today)`), never in a rule or a compile (ADR-0009).
- **Keys** are `<namespace>:<path>` (`element:erp.pps`); URLs, comments and permissions depend on
  them, so changing the format needs an ADR. References are keys, never object links; parts point
  up with `parent`. Keys may dangle after REF errors: handle `undefined`.
- Lists are always present (possibly empty); absent scalars are omitted, never `null`. Field names
  follow the DSL keywords (exceptions in [Public API](notes/public-api.md)).
- **One rule per module:** `src/rules/<area>/<area>-<nnn>.ts` exports one `Rule`
  `{ code, severity, check(model, context?) }` named after the code (`sys001`), listed in `RULES`
  (`src/rules/index.ts`, one line per rule, code order); build findings with `finding(rule,
  element, params)`. Individual rules are not exported.
- **Codes are stable;** never reuse or renumber. A new code goes into spec §15, `packages/i18n`
  (`diagnostics.<code>`) and its row in `docs/reference/diagnostics.md` in the same change, with a fixture raising it in
  `apps/cli/test/diagnostic-params.test.ts`.
- **Params** use the names of `packages/i18n` (`diagnostic-params.ts`); params naming elements
  carry keys, never display names; lists are `readonly string[]`. Diagnostics carry `code`,
  `severity`, `params`, `target`, `source`, never pre-formatted text. Messages never interpolate a
  hint param (`HINT_PARAMS`).
- Module → system collapsing lives in one helper (`systemOf`); don't re-implement it per rule.
- **Public API:** everything is exported from `src/index.ts`; `test/index.test.ts` pins the
  runtime exports, so a change there is deliberate and updates [Public API](notes/public-api.md).
- **Edit operations are additive** (ADR-0022): append variants, optional fields and reasons; never
  rename, remove or change the meaning of one (proposals store operations). A new variant also
  needs its schema and type test in `api-contract`, a planner in `dsl` and an `edit.summary.<op>`
  message in `i18n`. `ELEMENT_FIELDS`, `DIFF_SUMMARY_CHANGES` and the other closed lists are
  append only.
- **Path rules** (`paths.ts`) are the one check of workspace-relative paths;
  don't re-implement them elsewhere. `packages/workspace` keeps a deliberate copy as second line
  of defence; `apps/server/test/path-rules.test.ts` checks both give the same answers.
- `REFERENCE_FIELD_NAMES` is the one list of reference fields; a new reference field is
  added to its set in `diff.ts` only (the web's `REFERENCE_FIELDS` is built from it).
- Whoever counts or lists a diff's changes includes `ModelDiff.propertyScales` (exception: the server's `pushSummary`).
- `diagnosticsDelta` is the one answer to "what does this change do to the findings";
  `introducesErrors` the "no new errors" gate (ADR-0021).
- A function returning a changed model spreads the old one (`{ ...model, elements }`) so
  `propertyScales` and other fields stay.
- **Tests:** one test file per rule (`test/rules/<area>/<area>-<nnn>.test.ts`) with tiny fixtures
  built by `test/builders.ts` (no DSL); analyses also through the engine's golden test on
  `examples/muster-fertigung`. `DSL_RESERVED_WORDS` is compared with the grammar by a `dsl`
  test.

## Map

```
src/
  keys.ts               element keys: build, parse, compare
  source.ts             positions, ranges, provenance
  diagnostic.ts         Diagnostic and its sort order
  diagnostics-delta.ts  introduced/resolved findings of a change, renames and moves mapped
  renamed-keys.ts       genuine-rename check; renamed-key trailers, composeRenames
  model.ts              CompanyModel, PartialModel, FileSet, element unions, iteration
  paths.ts              safe and portable workspace paths, case twins
  document-files.ts     the Markdown files of a workspace: isDocumentPath, documentList, limits
  analysis/document-facts.ts what a text rests on, what changed: documentFacts, documentChanges (ADR-0049)
  analysis/affected-documents.ts the documents a change touches, with the reasons (#574)
  analysis/test-case-coverage.ts the steps no test case describes, with their branch (#578)
  picture-references.ts picturesOf, replacePictures: the pictures a document's text names (ADR-0049)
  content-id.ts         storedText, contentIdOf: git's blob id of a stored text, without Node or browser APIs
  edit.ts               edit operation types, summaries and failures (ADR-0022)
  dsl-keywords.ts       DSL_RESERVED_WORDS
  new-document.ts       newDocumentPlace: folder, file and id of a new document, for the editor and the import
  suggest-id.ts         suggestId, suggestionCandidates, transliterate
  portfolio.ts          well-known property keys, portfolio values
  portfolio-dates.ts    the findings that depend on the day: vendor support, notice period
  process-description.ts, validate-process-description.ts   interview process descriptions
  process-draft-summary.ts  process draft open points and summary types
  types/                element types per namespace, value sets and level defaults
  merge.ts              partial models → company model, ID-001, FILE-003, FILE-004, VAL-004
  usage.ts              derived usage: department usage, system users
  dialect.ts            SQL dialects of physical schemas: alias table, folding, quoting
  schema-mappings.ts    what a table holds, a column mapping's identity, the date dimension
  table-roles.ts        a table's loads (transitive) and its derived role, a table's system
  rules/                rule.ts (Rule, RuleContext, finding), index.ts (RULES, runRules),
                        cycles.ts (the capped cycle helpers),
                        <area>/ one file per code (cap, if, kpi, loc, md, org, ot, pr, src, sys, val, vs)
  analysis/             system-of, lineage, journey, coverage, ot-boundary,
                        department-findings, process-join-approximations,
                        semantic-model (the derived business model),
                        semantic-physical (its physical layer: storage, lineage),
                        semantic-joins (the physical join paths),
                        metricflow (a measure's MetricFlow projection, ADR-0040 §8)
                        process-handoffs (places, follow-ups, predecessors, hand-off hints; spec 1.3)
                        documents (which element a `describes` line relates; spec 1.6)
                        process-calls (the steps that call a process, "used by"; spec 1.5)
                        value-stream-maturity (a value stream's score, dimensions and losses, #396)
                        system-dependents (what depends on a system, the scenario compare)
                        table-loads (the loads of the physical tables and their covering interfaces,
  SRC-003/SRC-005 and the loads table) diff.ts               semantic diff of two models: keys,
  fields, value scales diff-summary.ts       a diff in summary lines
  index.ts              the public exports
```

## Notes

- [Owns](notes/owns.md): read before changing what this package is responsible for (and what
  belongs in `dsl`, `bpmn`, `engine`).
- [Join approximation evidence](notes/join-approximation-evidence.md): read before
  changing the process draft summary types (the points are no longer produced).
- [Rules](notes/rules.md): the original package rules in full; read before changing rule modules,
  params, keys or diagnostic output.
- [Public API](notes/public-api.md): read before changing any export: keys, element types, value
  sets, provenance, diagnostics delta, renamed keys and trailers, paths, edit operations, merge,
  usage, analyses (journey, lineage, coverage, OT), semantic diff, diff summary, rules.
- [Layout](notes/layout.md): read before adding or moving source modules.
- [Tests](notes/tests.md): read before writing tests or using `test/builders.ts`.
- [Storage and load checks](notes/storage-checks.md): read before
  changing C4V-SRC-001, -003, -004, -005, -007, -009, -010, -011, -016, C4V-KPI-012's DWH case or
  their caps.
- [Physical layer](notes/semantic-physical.md): read before changing
  `analysis/semantic-physical.ts`, storage, lineage or its caps.
- [Join paths](notes/semantic-joins.md): read before changing
  `analysis/semantic-joins.ts`, the join rules, the fragments or their caps.
- [What depends on a system](notes/system-dependents.md): read before changing
  `analysis/system-dependents.ts`, the move marks or the Berichtswesen tile's counts.
- [What helps a value stream next](notes/value-stream-next-steps.md): `valueStreamNextSteps`, its rules or checks.
- [Value stream maturity](notes/value-stream-maturity.md): read before changing
  `analysis/value-stream-maturity.ts`, its dimensions, weights, criteria or loss reasons.
- [Well-known properties (spec §5, ADR-0009 update 2026-11-14)](notes/well-known-properties.md):
  read before changing `portfolio.ts`, the portfolio fields or C4V-VAL-005 to 009.
