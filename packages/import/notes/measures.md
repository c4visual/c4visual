# The Kennzahlenhandbuch (`measures` sheet)

The template's sheet „Kennzahlen“ („KPIs“) and its import (ADR-0032 update 2026-11-28).
Controlling fills it in Excel, an Expert imports it; the KPI catalogue's download is the same
template route (one writer, not two).

## Columns (`columns.ts`)

- The column ids come from `packages/api-contract`: `MEASURE_BUSINESS_COLUMNS` (`id`, `name`,
  `department`, `description`, `unit`, `direction`, `target`, `aliases`, `caveats`, `questions`)
  then `MEASURE_DISPLAY_ONLY_COLUMNS` (`from`, `aggregation`, `time`, `overTime`, `by`, `where`,
  `formula`, `reports`, `data`); `SHEET_COLUMNS.measures` is `MEASURE_SHEET_COLUMNS`.
- Headers: `import.column.measures.*` in de and en, the column id, and the DSL keywords `measure`,
  `caveat`, `question`. Required: `name` and `department` (so a sheet of ID, name and description
  stays a systems sheet). `DISPLAY_ONLY_COLUMNS` lists the columns no reader reads.
- No property columns: `columnOf("measures", "Eigenschaft: x")` is `unknown` (no `setProperty`
  addresses a measure).

## Rows (`plan-rows.ts`, `MeasuresReader`)

- Applied last (`IMPORT_SHEET_KINDS`, `KIND_ORDER`). The `Registry` holds the departments' KPIs
  with their department (`Entry.department`); other department declarations stay out.
- Department: `resolve("department", …)`, the model's or one an earlier systems row creates; never
  created here (`unknown_reference` with `kind: department`).
- Matching: by ID (`measure:<id>`, keys global); one of another department is
  `department_changed`. Else by normalized name among the department's KPIs only; none is new with
  `suggestId(name, taken("measure"), "measure")`.
- New: one `addMeasure` with the filled fields (empty lists left out). Existing: one
  `setMeasureField` per scalar cell that differs (`description`, `unit`, `direction`, `target` vs.
  `targetValue`) and per list whose union with the cell grows (`aliases`, `caveats`,
  `questions`). An ID-matched row with another name: note `name_kept`, the name stays.
- `direction`: `directionValue` (`values.ts`) reads `up`, `down` and the de/en words of
  `enums:measureDirection`; the template writes the locale's word (`directionTemplateCell`).
- Display-only columns: never read; `display_only_column` once per such column, only when the
  sheet has data rows.
- A department's import of local tools ignores the sheet (`NOT_LOCAL`, reason `experts_only`).

## Template (`template.ts`, `measureRows`)

- Every measure of every department in source order; the department's ID, the direction's word,
  the lists as `listCell` (an item holding `,` or `;` in double quotes); the data links
  as the language writes them (`from` and `time` as the paths of their keys, the compiled
  default `time` too, `aggregation` and `overTime` as their DSL values; `time`, `by` and
  `where` as field paths (`fieldPathText`, `measureFilterText`: `rechnung.kunde ->
  branche`, `rechnung.art not in "IC"`, a list cell each); `formula` as the DSL writes it
  (`formulaText`: `(umsatz - nettoumsatz) / umsatz * 100`)), the IDs
  of the reports whose
  `measures` name the KPI (source order) and the data status in the KPI catalogue's words
  (`views.table.measures.data.*`): linked with `from` or `formula`. `linkedToData` mirrors `linkedToData` of
  `packages/views/src/tables/measure-catalog.ts`: change them together.
- The guide lists each column (`import.template.guide.measures.*`, `{{directions}}`,
  `{{linked}}`, `{{missing}}`), the data links with `guide.displayOnly` appended, and no property
  row.

## Tests

`test/measures.test.ts` (columns, rows, the round trip on a small workspace, the local import);
`apps/server/test/import-template.test.ts` (the golden example's handbook re-imports with zero
operations), `import-routes.test.ts` (commit and proposal over REST), `import-guide.test.ts`
(the guide's table `columns measures` in `docs/model/import.md`); `test/demo-handbook.test.ts`
(the demo company's template lists its 19 KPIs and re-imports with zero operations in de
and en, the round trip `apps/web/e2e/demo/kpi-data-context.spec.ts` drives in the browser).
