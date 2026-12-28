# @c4visual/context-pack

The AI context pack ([ADR-0013 update 2026-11-28](../../docs/adr/0013-mcp-server-and-ai-assistance.md),
"Context pack"): a compiled model and a locale become the
company's business data model as one deterministic text, a header chunk and one chunk per
Stammdaten object, fact and KPI, in Markdown and JSON, then one physical chunk per fact and system
(the FROM, JOIN lines, columns and KPI SQL for the stored tables), and last the list of documents, only when there are any. MCP serves it (`get_context_pack` in
`packages/mcp`); the CLI writes it and the web downloads it client-side. It also
holds the dbt export (ADR-0042 §11): its YAML writer and `exportDbt` (exposures, relationships and every other table as a source; MetricFlow
semantic models and metrics), one `models/_c4visual.yml` for one target DWH system. And the
context of a value stream's AI review report (ADR-0045, #397): the stream's stages, processes,
systems, data, KPIs, findings and maturity breakdown as one deterministic JSON text. The context for
drafting test cases (#578): a process with its branches, what surrounds it and the texts about it. And what a draft
of one document reads of the model (`documentDraftContext`, #577): its process, system or interface in names, not keys.
And the context for drafting test cases (`testCaseContext`, #578): a process with its branches, what surrounds it and the texts about it.

## Rules

- **Isomorphic:** no Node or DOM API, no IO, no clock, no randomness, no LLM call; runtime
  dependencies `@c4visual/model`, `@c4visual/i18n` and `@c4visual/diagnostic-text` (the review
  context's finding messages) only (`workspace:*`), no external one
  (ADR-0014; ask first). `test/isomorphic.test.ts` checks the manifest,
  `scripts/architecture.test.mjs` checks `src`; `tsconfig.json` leaves out the Node types.
  `@c4visual/engine` is a devDependency (the tests compile the example), `yaml` too (ISC, the YAML 1.1 reader of `test/yaml.test.ts`).
- **Deterministic (invariant 2):** the same model, commit and locale give byte-identical
  Markdown and JSON. Chunks by kind (header, Stammdaten, facts, KPIs, physical, documents), then by key; every list in
  the model's order. The pack names no time, user, ref name or install address; the commit only
  when the caller passes one (absent for a folder or a working copy).
- **From the derived model, never from views:** facts, dimensions, additivity and origins
  come from `semanticModel` and `masterDataLineage` of `packages/model`, the physical chunks'
  tables and joins from `semanticModel(model).physical` and `joinPaths`.
- **No records (ADR-0040 §9):** names, meanings, code lists, free-text targets and keys only;
  never data rows, samples, counts, profiling or diagnostics (`list_diagnostics` has those).
  `test/pack.test.ts` checks every value of the example's pack against the files.
- **Data is locale-independent, Markdown is not:** a chunk's `data` holds keys, DSL codes and the
  texts the files write; the labels (`ui:contextPack`, `enums`) appear only in `markdown` and the
  header's `title`. de and en give the same data (but the header's `locale`) and the same lines.
- **Stable ids (invariant 3):** a chunk's id is its element's key (`data:kunde`,
  `measure:nettoumsatz`), the header's `header`. `CONTEXT_PACK_FORMAT` rises only when a JSON
  reader would break; adding an optional field does not raise it.
- **Markdown safety:** declared text on one line (`inline`) or as a paragraph whose lines that
  would open a block are escaped (`block`: a heading's `#`, a setext underline, a code fence, an
  HTML block), so a description never opens a chunk of its own or swallows the next one.
- **YAML is written by `src/yaml.ts` only:** every workspace text double-quoted with escapes and
  the Jinja openers escaped, keys in the caller's order, templates from typed parts; every output
  is read back with a YAML 1.1 reader in the tests ([YAML writer](notes/yaml.md)).
- A new label goes into `ui.contextPack` of both locales in sorted position (`packages/i18n`).

## Public API

Everything is exported from `src/index.ts`; `test/index.test.ts` pins the runtime exports.

| Export | Purpose |
|---|---|
| `contextPack(model, { locale, commit? })` | The `ContextPack` (`format`, `locale`, `chunks`) of a compiled model |
| `contextPackMarkdown(pack)` | One Markdown text: the chunks' Markdown, a blank line between them |
| `contextPackJson(pack)` | JSON text `{ format, locale, chunks: [{ id, kind, title, data, markdown }] }`, two-space indented, final newline |
| `contextPackChunk(pack, id)` | One chunk by id, or `undefined` |
| `contextPackChunkJson(chunk)` | One chunk's JSON text, as it stands in the pack's list |
| `yamlDocument(value, { comments? })` | The YAML text of a value: `# ` comment lines first, two-space indentation, final newline |
| `yamlMap(entries)`, `yamlPlain(token)` | A mapping in the entries' order (`undefined` values left out); a token of the export's own vocabulary, unquoted when safe |
| `` yamlTemplate`…` ``, `sqlLiteral(code, dialect?)`, `templateName(name)` | A generated Jinja template (a MetricFlow filter) whose interpolations are SQL-quoted workspace codes or identifiers |
| `exportDbt(model, { system, locale, commit?, prefix?, metricPrefix? })` | The text of `models/_c4visual.yml` (`DBT_EXPORT_PATH`) for one target system: the header comment with the skipped KPIs, `version: 2`, the sources (every table outside the target's dbt models) with descriptions, meta and `data_tests`, the reports' `exposures` ([dbt export](notes/dbt.md)), the `semantic_models` and `metrics` ([MetricFlow export](notes/metricflow.md)) |
| `isDbtPrefix(text)` | Whether `text` is a valid `prefix` or `metricPrefix` (empty, or a name start): the CLI's check of `--prefix` and `--metric-prefix` |
| `DBT_EXPORT_PATH`, `DBT_SUPPORTED_RANGE`, `DBT_DEFAULT_PREFIX` | `"models/_c4visual.yml"`, `">=1.12.0, <1.13.0"`, `"c4v_"` |
| `valueStreamReviewContext(compiled, valueStream, { locale })`, `valueStreamReviewJson(context)`, `valueStreamReviewKeys(context)` | A value stream's review context (ADR-0045): stages, the placed core processes (steps with the process each calls, lanes, follow-ups, open hints, Medienbrüche, the other value streams each stands on), the systems, interfaces, data and KPIs they use, the departments, the stream's findings (messages in the locale) and the maturity breakdown, with a `names` map of every key; its compact JSON (what the provider reads, byte-identical per compile and locale); the keys a report point may name. `undefined` for an unknown stream. Caps `VALUE_STREAM_REVIEW_LIMITS` ([review context](notes/value-stream-review.md)) |
| `testCaseContext(compiled, process, { locale, texts, branches?, textLimit? })`, `testCaseContextJson(context)`, `testCaseDocuments(model, process)` | What the AI reads to draft test cases of a process (#578), its compact JSON, and the documents it names, so the caller knows which texts to load. Limits `TEST_CASE_CONTEXT_LIMITS` ([test case context](notes/test-cases.md)) |
| `CONTEXT_PACK_FORMAT`, `CONTEXT_PACK_HEADER_ID`, `CONTEXT_PACK_CHUNK_KINDS` | `1`, `"header"`, `["header", "masterData", "fact", "measure", "physical", "documents"]` |
| `CONTEXT_PACK_DOCUMENTS_ID` | `"documents"`, the id of the one chunk that lists the documents |
| `physicalChunkId(fact, system)`, `PHYSICAL_CHUNK_PREFIX` | A physical chunk's id, `physical:<fact key>@<system key>`; `"physical:"` |
| `MAX_PHYSICAL_TABLES`, `MAX_PHYSICAL_JOINS`, `MAX_PHYSICAL_COLUMNS`, `MAX_PHYSICAL_MEASURES` | The caps per physical chunk: 8 tables, 32 JOIN lines and 64 columns per table, 32 KPIs per table ([physical chunks](notes/physical.md)) |
| `ContextPack`, `ContextPackChunk`, `ContextPackOptions`, `DbtExportOptions`, `MetricFlowSkip`, `MetricFlowSkipReason`, `ContextPackData`, `HeaderData`, `MasterDataData`, `FactData`, `MeasureData`, `PhysicalData`, `PhysicalTableData`, `YamlValue`, `YamlEntry`, `YamlMapping`, … | Types |

## Map

```
src/
  index.ts      public exports
  pack.ts       contextPack, the Markdown and JSON texts, chunk lookup
  data.ts       the chunks' locale-independent data from the derived model
  physical.ts   the physical chunks' data: tables, aliased joins, columns, KPI SQL, the caps
  documents.ts  the documents chunk: names, kinds and places, never a text or a state
  names.ts      the names map of a chunk
  markdown.ts   one chunk's Markdown and title in a locale
  physical-markdown.ts  a physical chunk's Markdown: the SQL block or the column pairs
  render.ts     the Markdown pieces: items, references, paths, code spans, declared text
  sql.ts        SQL string literals of workspace codes per dialect (KPI SQL, filters, accepted_values)
  yaml.ts       the YAML writer of the dbt export (no dependency)
  dbt.ts        the dbt export for one target system: sources, descriptions, meta, data_tests
                (relationships from the joins), exposures from the reports
  metricflow.ts the dbt export's semantic models and metrics, the skip list (metricFlowShape)
  value-stream-review.ts  the context of a value stream's AI review report (ADR-0045)
  test-cases.ts the context for drafting test cases of a process (#578)
  context-elements.ts  what both contexts share: system, interface and data entries, the names map
test/           index, isomorphic, pack (determinism, de/en, no records, Markdown safety), documents, physical
                (the join paths' fragments, history, no dialect, skip cases, caps), physical-markdown
                (the SQL block's comments and fence, linear time), render, yaml
                (the hazard table, read back with a YAML 1.1 reader), dbt (golden bytes, the
                fixture's quoting, tests, relationships and exposures, the demo's), metricflow (semantic
                models, metrics, the skip reasons, the resolution and parity tests), dbt-fixture
                (the demo's export in the dbt project `test/dbt-fixture/`, a file snapshot), sql
                (each dialect's code literals in the KPI SQL, filters and accepted_values); helpers
```

## Notes

- [Format](notes/format.md): read before changing what a chunk holds, its Markdown layout or the
  JSON shape (what each chunk carries, the order of its lines, which readers depend on it).
- [Physical chunks](notes/physical.md): read before changing a physical chunk's content, its
  aliases, its SQL text or its caps (ids, order, the not-derivable cases, the caps table).
- [YAML writer](notes/yaml.md): read before changing how the dbt export's YAML quotes, escapes or
  lays out a value (the hazards, the Jinja escape, the filter templates, the read-back tests).
- [dbt export](notes/dbt.md): read before changing what the export writes for a source, table,
  column or exposure (which tables are sources, locations, quoting per dialect, descriptions,
  meta, tests, relationships, exposures, the fixture project `test/dbt-fixture/` that a changed
  export or demo company refreshes).
- [Value stream review context](notes/value-stream-review.md): read before changing what the AI
  review report of a value stream reads (its parts, caps, the keys a point may name).
- [Test case context](notes/test-cases.md): read before changing what the AI reads to draft test
  cases (its parts, which texts go first, the limits, what is never in it).
- [MetricFlow export](notes/metricflow.md): read before changing a semantic model, an entity, a
  dimension, a measure or a metric of the dbt export, their names or the skip reasons (the
  projection, placement, filters, the resolution and parity tests).
