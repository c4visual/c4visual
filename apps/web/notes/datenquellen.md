# Architektur › Datenquellen and the table pages

*What the screens show is in docs/product/views.md ("Datenquellen und DWH", "The
Datenquellen tab and the table page").*

- **Routes.** The tab `/r/$ref/e/data-sources/` (`r.$ref.e.data-sources.index.tsx`; static, so it
  wins over `/r/$ref/e/$key`, whose keys hold a colon) and a table's page
  `/r/$ref/e/data-sources/$key` (`r.$ref.e.data-sources.$key.tsx`). `ElementPage` sends a table's
  key there (`Navigate`, as KPIs and reports to `/r/$ref/kpis/$key`); schemas and columns keep the
  element page. Both keep the sidebar's Architektur entry active (section `/r/$ref/e/`).
- **Tabs and palette.** `ArchitectureTabs` shows „Datenquellen“ after „Schnittstellen“ in Expert
  mode only (and on its own page in any mode, so the active tab never vanishes);
  `ARCHITECTURE_TABLES` in `components/shell/navigation.ts` carries each table's `audiences`, as
  `MASTER_DATA_TABS`, and the palette filters them.
- **The list** (`features/catalog/data-sources-page.tsx`): `deriveDataSources(model, diagnostics,
  semanticModel(model), collator.compare)` and `filterDataSources` of `@c4visual/views` on the main thread, no layout. URL params in `tables-search.ts` (`DataSourcesSearch`:
  `q`, `side` only as `dwh`, `system`, `findings`; `dataSourcesFilter` always names a side). The
  table is `table-fixed` with column shares per list and mode (`SHARES`), rows
  `tr[data-table=<key>]`, long ids wrap after a dot (`DotBreaks`). The count line is the views'
  `dataSourcesLine` of the shown rows, its first label replaced by „n von m Tabellen“ while a
  filter narrows the list. The Export menu downloads `dataSourcesLabels` of the shown rows.
- **Header.** „Tabellenliste herunterladen (.xlsx)“ is a plain link to
  `templateUrl(ref, "xlsx", "tables", locale)` (the import template, every reading role);
  „Aus Tabelle übernehmen“ is the KPI catalogue's `CatalogImportButton` (Experts and admins in
  Expert mode on a writable ref, `canImport`).
- **The table page** (`features/catalog/table-page.tsx`): one `useMemo` per model derives the row
  (`deriveDataSources`), the columns (`deriveColumnList`) and the loads (`deriveLoadTable`); the
  joins come from `joinPaths(model)` (cached per model), the KPIs from
  `semanticModel(model).physical.measures`. The definition list reuses the KPI page's `Fact` and
  `Lines` (`[data-fact=<name>]`), the rail „Befunde“ ([element-pages.md](element-pages.md))
  with `tableFindings` (the table's and its columns' findings, as the list's Befunde). „Spalten“: rows
  `tr[data-column=<key>]`, Datentyp and DSL-Pfad in Expert mode only.
- Tests: `test/data-sources.test.tsx` (search params, tab and palette per mode, both lists, the
  search, filters and reset, the template link and the import entry, Management by address, the
  DWH and the source table page, the element page's redirect, not found, English);
  `test/physical-kinds-everywhere.test.tsx` follows a table's link to its page.
- **„Tabellen“ on a system's page**:
  `features/catalog/system-tables.tsx` (`SystemTables`), placed by `ElementDetails` of
  `element/element-panel.tsx` after „Nutzung“ (`ElementSections`' `afterUsage`) for a system in
  Expert mode only, not in the side panel. It filters `deriveDataSources` (one `useMemo` per
  model) to the rows whose `system` is the page's, one `div[data-schema]` per schema (named by the
  schema's owner, sorted by that name, the physical schema name and key; „Datenbank · Schema“ in
  Expert mode only), one `li[data-table]` per table („TABELLE · Bildet ab · n Spalten“ with
  `dataSourceHoldsLabel` for org and date tables) and `[data-fact=loadedInto]`. The link
  `[data-show-in-data-sources]` to the list with `?system=` (and `side=dwh` when every table is a
  DWH table) is the page header's button `SystemDataSourcesButton`. Tests: `test/data-sources-demo.test.tsx` (the ERP's section in Expert mode, Key-User
  in English, none in Management mode).
- `DotBreaks` lives in `features/views/ui/breaks.tsx` (with `PathBreaks`), shared with the field
  tables.
- **Business words in Management mode**: `features/catalog/business-names.ts`
  (`tableBusinessName`, `tableName`, `columnName`, `businessColumnText`) over `@c4visual/views`'
  `tableBusinessLabel` and `columnBusinessName`, the helper the lineage diagram's cards use.
  Only `audience === "management"` switches: the list's Tabelle cell, „Geladen in“ / „Lädt aus“
  (`TableLinks` with `business`: no „(System)“ after a business name), the order (the collator
  over the shown names, then key) and the search (`businessRows`: the rows `filterDataSources`
  finds plus those whose business name holds every word); the table page's title and document
  title, the key line, „Lädt aus“ / „Geladen in“ (`TableList`, no system after a business name),
  „Verknüpft mit“, the „Spalten“ names and `ColumnLink` („Rechnungsnummer · Ausgangsrechnung ·
  ERP“). The dependents panel's DWH tables read `tableBusinessName` in every mode but Expert, as
  before. Downloads keep the physical names. Tests: `test/data-sources.test.tsx` („business words
  in Management mode“, the source table page, the list by address), `test/data-sources-demo.test.tsx`
  (the demo's DWH list and DIM_CUSTOMER as „Kundenstamm · DWH“).
