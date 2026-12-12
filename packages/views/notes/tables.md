# Tables

Tables are not views: no `ViewRequest`, no `ViewGraph`, no audience, no layout. They are pure
functions of the model (plus the diagnostics or the step order), plain JSON, with a `refs` table
like the view data. apps/web shows them as tabs of "Architektur"
([docs/product/views.md](../../../docs/product/views.md#tables-on-architektur)); the CLI, MCP
and exports can reuse them.

- `deriveInterfaceCatalog(model, diagnostics?, compareNames?) → InterfaceCatalog { rows, refs,
  objects }`
  (`src/tables/interface-catalog.ts`): one `InterfaceCatalogRow` per interface: `interface`,
  `name`, `from` / `to` (as declared), `fromSystem` / `toSystem` (`systemOf`), `bidirectional`,
  `carries` (declared order), `protocol?`, `manual` (`protocol manual`), `format?`, `trigger?`,
  `middleware?`, `owner?` (declared, else a local interface's department), `local`,
  `department?` (the declaring one), `findings { error, warning, info }` (diagnostics whose
  `target` is the interface) with `severity?` and `codes?`, and `declaredAt` (the declaration
  block, for a source link). Rows are sorted by name, then key. `refs` also names the object of
  each carried attribute group, and `objects` maps each carried group to that object (group key
  → object key, in key order). Its length and its manual rows are the landscape's KPIs.
- `filterInterfaceCatalog(catalog, filter) → rows` (`InterfaceCatalogFilter`, all parts optional,
  combined with "and"): `text` (every word, case-insensitive, in the name or DSL path of the
  interface, an endpoint or a carried data, and of the master-data object of a carried attribute
  group (`catalog.objects`: the Daten column shows "Kundenstamm · Kontaktdaten", so
  "Kundenstamm" finds it); never the key's namespace), `from` / `to` (a system;
  a `<->` interface matches either end), `department` (`interfaceDepartment(row)`: the owner,
  else the declaring department), `manual`, `findings`, `local`.
- `deriveProcessSystemMatrix(model, context?, compareNames?) → ProcessSystemMatrix { systems,
  rows, refs }` (`src/tables/process-system-matrix.ts`), over the active processes only (an
  archived one, `lifecycle end_of_life`, is no row, #272): `rows` (`ProcessSystemRow { process,
  department, steps, withoutSystem, cells }`) by department name, then process name; `cells`
  (`ProcessSystemCell { system, steps, parts }`) only for systems the process uses, by system
  key: `steps` are the 1-based numbers of the journey's steps on the system (`processJourney`
  with `context.stepSequences`, so the numbers are the journey page's; a step missing from the
  BPMN order is not counted), `parts` the modules, containers and components those steps name.
  `withoutSystem`: the numbers of the steps on no system ("ohne IT"). `systems` (the columns):
  every system with a cell, catalog first, then local, by name, then key.
- `filterProcessSystemMatrix(matrix, { department? })`: the rows of that owning department and
  the columns with a cell in them; without a filter the same object.
  `processSystemTotals(matrix)`: per column, the number of its rows with a cell.
- `compareNames` (default `compareStrings`: code units, the same in every runtime) orders by
  name; a page passes its locale's collator. Everything else sorts by key.
- `tableCsv(rows) → string` (`src/tables/csv.ts`): a table as CSV text for a download, by the
  rules of the import template's `.csv` (ADR-0032; `packages/import` writes bytes with `fflate`
  and is not for the browser, so the rule is repeated here): a byte order mark, `;` between
  fields, CRLF after every record, RFC 4180 quotes (a field that holds `;`, `,`, a tab, a quote or
  a line break), and `guardCsvFormula(text)`: an apostrophe before `=`, `+`, `-` or `@` (also
  after apostrophes) at the start of the text and after every `,`, tab and line break inside it,
  past whitespace and double quotes: an Excel whose list separator is `,` splits the `;` file
  there (ADR-0032, update of 2026-12-08; `a, -b` → `a, '-b`). `apps/cli/test/csv-formula-guard.test.ts`
  holds it to the import's `guardFormula` and `writeCsv`. The caller
  builds the rows of text (labels are i18n) and saves the text as UTF-8.
- `deriveMeasureCatalog(model, diagnostics?, compareNames?) → MeasureCatalog { rows, refs }`
  (`src/tables/measure-catalog.ts`): one `MeasureCatalogRow` per measure:
  `measure`, `name`, `aliases`, `department` (the declaring one), `unit?` or `unitPath?` (a
  `unit <field path>`; `refs` holds the field it ends at, whose name the download's Einheit
  shows, in Expert mode the path as written), `targetValue?`,
  `reports` (the reports whose `measures` name it, by name, then key), `linked` (the Daten
  column: „verknüpft“ / „ohne Daten“), `findings { error, warning, info }` with `severity?` and
  `codes?` (diagnostics whose `target` is the measure), `declaredAt`. `linked` reads a measure's
  data link in `linkedToData`: its `from` (the example's Nettoumsatz and
  Lagerbestand) or `formula` (which returns it there too; the handoff guard in
  `test/kpi-tables.test.ts` fails until it does).
- `filterMeasureCatalog(catalog, { text?, department?, withoutData? })`: `text` is every word
  (case-insensitive) in the id (DSL path), name or an alias; `department` the owner;
  `withoutData` „Nur ohne Daten“.
- `deriveReportInventory(model, compareNames?) → ReportInventory { rows, refs }`
  (`src/tables/report-inventory.ts`): one `ReportInventoryRow` per report:
  `report`, `name`, `aliases`, `department`, `tool?` (its `system` as declared), `local` (the
  tool is a `local` element: reporting in Excel, C4V-KPI-010), `measures` and `recipients` (source
  order), `trigger?` (the Rhythmus), `declaredAt`. `filterReportInventory(inventory, { text?,
  department? })` as above.
- No scenario overlay on either table.
- **The data tables** derive nothing of their own (ADR-0015): the bus matrix and the coverage wrap
  the derived business model (`semanticModel` of `packages/model`) and take the model plus an
  optional `SemanticModel` (a caller that has it passes it); the field list lists the fields as
  declared (`deriveFieldList(model, object, compareNames?)`, no `SemanticModel`).
  No scenario overlay.
  - `deriveBusMatrix(model, semantic?, compareNames?) → BusMatrixTable { columns, rows, refs }`
    (`src/tables/bus-matrix.ts`): `columns` (`BusMatrixColumn` = `DimensionRef | "time"`) are the
    dimensions some fact reaches, master data by name, then key, then `site`, `legalEntity` and
    `time` (only those present; `time` when a fact has a date field). `rows` (`BusMatrixTableRow
    { fact, name, header?, grain?, snapshot?, cells, declaredAt }`) one per fact by name, then
    key; `cells` (`{ column, roles }`) only with a role, in column order; a role is `{ path,
    viaHeader? }`, `viaHeader` the `partOf` header whose field the path starts at (a line reaches
    its header's dimensions). The cells are `semanticModel`'s `busMatrix.cells`, the `time` cell its
    `timeRoles`. `busMatrixRoleText(refs, path)` names a role („Auftraggeber → Kundengruppe“);
    `busMatrixLabels(table, rows?, technical?)` is the download (Bewegungsdaten, then a column per
    dimension: master data by name, `views.table.busMatrix.column.*` for Werk, Gesellschaft,
    Zeit; a cell its roles joined with ", ").
  - `deriveFieldList(model, object, compareNames?) → FieldList | undefined`
    (`src/tables/field-list.ts`; `undefined` unless master data or transaction data):
    `{ object, kind, header?, groups, refs }`; `groups` (`FieldListGroup { group?, fields }`):
    master data's explicit groups by name, then key (an empty one too), or the implicit group
    (`group` = the object), then the fields beside explicit groups (C4V-MD-006) without `group`;
    transaction data one entry without `group`. Fields (`FieldListRow { field, name, aliases,
    type?, key, references?, values, unit?, unitField?, description?, caveats, declaredAt }`) in
    source order (file, position), then key. `fieldListLabels(list, technical?)`: Datengruppe ·
    Feld · Typ (`enums:fieldType.*`) · Schlüssel (`views.table.fields.keyField` „ja“) · Verweis
    auf · Werte (`fieldValuesText`: „MB – Maschinenbau, SO“) · Bedeutung.
  - `deriveDataCoverage(model, semantic?, compareNames?) → DataCoverage { measures, linked,
    defined, timed, facts, refs }` (`src/tables/data-coverage.ts`): the counts of `semanticModel`'s
    `coverage` lists; `facts` (`{ fact, name, fields, described, declaredAt }`) by name, then key.
    `dataCoverageLine(coverage)` gives the line's parts (`views.table.coverage.line.*`, plurals by
    `count`; the page joins them with " · "); `dataCoverageLabels(coverage, facts?, technical?)`
    the fields per fact (Bewegungsdaten · Felder · mit Bedeutung).
- **Download rows as labels** (`src/tables/labels.ts`): `measureCatalogLabels(catalog, rows?,
  technical?)` and `reportInventoryLabels(inventory, rows?, technical?)` give `TableLabelRows`:
  the header (`views.table.measures.column.*`, `views.table.reports.column.*`, in Expert mode
  also `views.table.column.path` / `source`), then one row per shown row in the given order.
  A cell is a model text (`{ text }`: names, lists joined with ", ", unit, target, a schedule's
  text, the number of findings, empty for none) or a generated label (`views.table.measures.data.*`,
  `views.table.reports.localTool` „<tool> (lokal)“, `enums:trigger.<kind>` for a rhythm without
  a schedule). `tableTexts(rows, translate)` turns them into the text rows `tableCsv` and the
  web's `.xlsx` writer (`apps/web/src/features/export/table-xlsx.ts`) take, so the page, the CSV
  and the workbook say the same. `test/i18n.test.ts` collects these keys from the example.
- **The Datenquellen tables** derive nothing of their own
  (ADR-0015): they wrap the physical layer of the derived business model
  (`SemanticModel.physical`) and take the model plus an optional `SemanticModel`.
  No scenario overlay. Physical names are what Experts read; the page decides what a mode shows.
  - `deriveDataSources(model, diagnostics?, semantic?, compareNames?) → DataSources { rows, refs }`
    (`src/tables/data-sources.ts`): one `DataSourceRow` per table of the physical model's `tables` (its caps
    apply) by physical name, then key: `table`, `name`, `schema`, `schemaName`, `database?`,
    `owner?` (the schema's `system` as declared: a container shows „ERP · ERP-Datenbank“),
    `system?`, `role`, `loadsFrom`, `loadedInto` (the physical model's `TableLineage`), `side` (`source` for
    role `source`, else `dwh`: the filter „Quellsysteme | DWH“), `kind?` (`date`), `holds` (the
    declared targets that resolve, each once) and `holdsOrg` (each once: a repeated `holds site`
    reads „Werk“), `stores` (the physical model's `storage.objects` that list
    the table), `columns` (its number), `columnNames` (for the search), `dbt?`, `caveats`, the
    findings of the table **and of its columns** (`findings`, `severity?`, `codes?`: the list's
    Befunde is the table page's „Befunde“ (rail)) and `declaredAt`.
    `filterDataSources(sources, { side?, text?, system?, findings? })`: `text` is every word in
    the physical name or DSL path, a column's physical name, the schema's name or path, the
    database, or the name or path of the schema's system or container.
    `dataSourcesLine(rows, side)` the count line as label groups (the page joins a group with a
    space, the groups with " · "): „5 Tabellen in 2 Systemen · 12 Spalten“, on „DWH“ „in 1 DWH“.
    `dataSourcesLabels(sources, side, rows?, technical?)` the download of one list
    (`DATA_SOURCE_COLUMNS[side]`): Quellsysteme Tabelle · System · Schema · Bildet ab · Spalten ·
    Geladen in · Befunde; DWH Tabelle · System · Schema · Rolle · Bildet ab · Lädt aus ·
    dbt-Modell · Befunde. A download cell holds one value, so System („ERP · ERP-Datenbank“) and
    Schema („ERPDB · dbo“) are two columns where the page shows one. Tables in a cell are named
    „RECHNUNGSPOS (ERP)“ (`tablesText`). Rolle (`dataSourceRoleLabel`): `views.table.sources.role.*`
    „Fakt“, „Dimension“, „Datum“ (`kind date`), „Sonstige“ (role `dwh`), „Quelle“. Bildet ab
    (`dataSourceHoldsLabel`): the held data's names; without, the org dimension („Werk“,
    „Gesellschaft“, both) or „Kalender“ for the date dimension; a table holding data and an org
    dimension names the data only (the page reads `holdsOrg`).
  - `deriveColumnList(model, table, diagnostics?, semantic?) → ColumnList | undefined`
    (`src/tables/column-list.ts`, the table page's „Spalten“): `{ table, role, system?, systems,
    rows, refs }`; rows (`ColumnListRow`) in source order, then key: `column`, `name`,
    `datatype?`, `key`, `surrogate`, `references?` (when it resolves to a column), `maps?` (as
    written), `field?` and `object?` (the canonical end of `maps`, `canonicalMapping`), `role` (a
    `references` column: `maps` names a role), `history?`, `loadsFrom` and `ambiguous` (the physical model's
    `ColumnLineage.sources` and C4V-SRC-016's flag), `caveats`, the column's findings,
    `declaredAt`. `systems` maps the tables the rows reference or load from to their system.
    `columnListLabels(list, technical?)`: Spalte · Datentyp · Schlüssel („ja“) · Verweis auf
    („DIM_KUNDE.KUNDE_KEY“) · Bildet ab (`columnMapsLabel`: „Rechnungsnummer · Ausgangsrechnung“,
    a role „Rechnungsempfänger (Rolle)“) · Lädt aus (`columnLoadsFromLabel`:
    „RECHNUNGSKOPF.RECHNUNG_NR“, a column of another system with its system, „KUNDE.BRANCHE
    (Lagerverwaltung (LVS))“; a surrogate or `references` column of a DWH table „Schlüssel des
    DWH“) · Hinweise.
  - `deriveLoadTable(model, semantic?, compareNames?) → LoadTable { rows, refs, objects }`
    (`src/tables/load-table.ts`): one `LoadTableRow` per pair of the physical model's `loadsFrom` (by the
    loading table's name, then key, then the source table's): `from`, `into`, `fromSystem?`,
    `intoSystem?`, and from `tableLoads` of `packages/model` (C4V-SRC-005's reading) `data` (the
    groups the load carries), `interfaces` (`LoadInterface { interface, trigger? }`: the covering
    interfaces and their rhythm, ADR-0042 §7) and `uncovered` (what C4V-SRC-005 reports).
    `filterLoadTable(loads, { table?, system? })`. `loadTableLabels(loads, rows?)`: Lädt aus ·
    Geladen in · Daten (`loadDataText`: a group with its object) · Schnittstelle · Rhythmus
    (`enums:trigger.*` or the schedule's text), **one row per covering interface** (a cell holds
    one rhythm), one row with both empty for a load no interface covers.
  - `deriveSourceCoverage(model, semantic?) → SourceCoverage { measures, sourced, facts,
    factTables, dimensions, dimensionTables }` (`src/tables/source-coverage.ts`): the physical model's
    `PhysicalCoverage` counted against `semanticModel`'s KPIs, facts and dimensions;
    `sourceCoverageLine(coverage)` „1 von 4 Kennzahlen bis zur Quelle belegt“, „3 von 3
    Bewegungsdaten mit Faktentabelle“, „1 von 3 Dimensionen mit Dimensionstabelle“.
  - `deriveStoredIn(model, object, semantic?) → StoredIn | undefined` (`src/tables/stored-in.ts`,
    „Gespeichert in“): the stored fields of one object (the physical model's `storage.fields`, by key), each
    with **one line per system** (`StoredInSystem { system?, leading, columns }`) in the physical model's
    order (leading or origin first, then by column key); a `references` column is not storage.
    `storedInLines(storedIn, field)`: „ERP · RECHNUNGSKOPF.RECHNUNG_NR, RECHNUNGSPOS.RECHNUNG_NR“.
    `fieldListLabels(list, technical?, storedIn?)` adds the column „Gespeichert in“ after
    „Verweis auf“ with the lines joined by a line break; without `storedIn` the download.
  - **The coverage report** „Herkunft der Kennzahlen“ (`src/tables/measure-coverage.ts`): `deriveMeasureCoverage(model, semantic?, compareNames?) → MeasureCoverage { rows,
    refs }`, one `MeasureCoverageRow` per measure, **the untraced first, then the traced**, each by
    name then key: `measure`, `name`, `aliases`, `department`, `reports` (by name), `sourced`
    (the physical model's `coverage.sourced`, never recomputed), for a traced one `storedIn` (`CoverageLine
    { system?, sources: CoverageSource { table, column? }[] }`: the field's source columns, a
    record count's source tables, a formula's operands' sources depth first in formula order, each
    once, grouped per system in first-appearance order), for an untraced one `reason`
    (`CoverageReason`: `field` with its record, `records`, `formula` with only the untraced
    operands, `withoutData`, also for a `from` that names nothing and a formula without operands).
    `filterMeasureCoverage(coverage, { text?, department?, report?, sourced? })`;
    `measureCoverageLine(rows)` reuses `views.table.sourceCoverage.line.sourced` over the rows it
    is given (the page passes them without the segment); `coverageLines(coverage, row,
    systemsOnly?)`; `measureCoverageLabels(coverage, rows?, technical?)`: Kennzahl · Abteilung ·
    Berichte · Bis zur Quelle belegt („ja“/„nein“) · Gespeichert in (the lines joined by a line
    break, physical names only with `technical`, else the reason as
    `views.table.measureCoverage.reason.*`). No DSL path or source column. Tests:
    `test/measure-coverage.test.ts` (the example, a two-system model with every reason, a traced
    record count and a formula across systems, the filters, the count line, the download in de and
    en, the CSV formula guard, independence of the element order).
  - **Business names** (`src/tables/business-names.ts`): `tableBusinessLabel(model,
    table)` a label „<Daten> · <System>“ for a source table (`tableRole` `source`), „<Daten> ·
    DWH“ for a DWH table, „Kalender · DWH“ (no preposition), „Werke“/„Gesellschaften“ (the
    `views.lineage.title.*` keys), `undefined` for a table that holds nothing or a source table
    without a resolving system; `columnBusinessName(model, column)` the field at the canonical end
    of `maps`. Management's one name for the web's Datenquellen pages, the dependents panel and
    the lineage cards (`deriveLineage` calls it). Tests: `test/business-names.test.ts`.
- Tests: `test/source-tables.test.ts` on the example mirror and a small two-system platform (every
  table, column, load and coverage count equal to the physical model's, the uncovered loads equal to
  C4V-SRC-005's findings, the covering interfaces and their rhythm, the findings roll-up, every
  filter, the count line and the downloads in de and en, „Gespeichert in“ and its field-list
  column, the CSV formula guard, independence of the element order).
- Tests: `test/kpi-tables.test.ts` on the example mirror (both tables, every filter, an alias
  found, the linked case on a hand-set row, the download rows in de and en, the CSV formula guard
  on `=`, `+`, `-`, `@`, determinism and independence of the element order).
- Tests: `test/data-tables.test.ts` on the example mirror and small hand-built models (the
  example's facts × dimensions and their roles, a line's header dimensions, the cells equal to
  `semanticModel`'s, several roles and a two-hop path in one cell, field lists per group, order and kind,
  the coverage counts equal to `semanticModel`'s and the line in de and en, the download rows in de and en,
  the CSV formula guard, independence of the element order).
- Tests: `test/tables.test.ts` on the example mirror (20 interfaces, 2 manual; every filter; the
  matrix's cells, order, totals and department filter; determinism and independence of the
  element order; the CSV rules).

## The comment overview (ADR-0044)

`tables/process-comments.ts`: `deriveProcessCommentOverview(model, comments)` joins the comments
the page fetched (`ProcessCommentInput`, the API's `ProcessComment` fits; views does not import
`api-contract`) with the model: the step's name, the department, the stages (each once) and their
value streams (`stage:<stream>.<stage>` → `valueStream:<stream>`), and the status `active`,
`archived` (`isArchivedProcess`) or `removed` (the key no longer resolves). Rows keep the
comments' order. `filterProcessComments` combines value stream, stage, department, process, kinds,
states, author (user id), from/to (the row's `day`, `YYYY-MM-DD`: the UTC day unless the caller
passes `deriveProcessCommentOverview` its own `dayOf`, as the web app passes the viewer's local
day, #425) and changed;
`processCommentCounts` counts per process and stage (a process on two stages counts on both), most
first; `processCommentLabels` gives the download rows (`views.table.processComments.*`), whose
comment text `tableCsv` guards like every cell.
