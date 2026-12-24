# Kennzahlen and Berichte

*What the screens show is in [views.md](../../../docs/product/views.md#kennzahlen-und-daten)
("The Kennzahlen screens").*

`src/features/kpis/`:

- `kpis-search.ts` (no React): the URL of the two tabs, as `catalog/tables-search.ts`:
  `MeasuresSearch` (`q`, `department`, `withoutData`) and `ReportsSearch` (`q`, `department`);
  invalid values fall away; `measuresFilter` / `reportsFilter` hand them to `filterMeasureCatalog`
  / `filterReportInventory` of `@c4visual/views`.
- `kpi-tabs.tsx`: the segmented control „Kennzahlen | Berichte“ (`KpiTabs`), each tab its route.
- `kpi-table.tsx`: what both tables share: the Schnittstellen table's classes, `KpiFilters` (the
  search field, the Filter popover of with the Abteilung select and the tab's checkboxes),
  `labelTexts` (the views' `TableLabelRows` in the page's language for the Export menu),
  `KpiLink` / `KpiLinks` (a KPI or report to `/r/$ref/kpis/$key`, anything else to its element
  page), `PathAndSourceCells` (Expert mode's last two columns, also of Bewegungsdaten).
- `measures-page.tsx`: the KPI catalogue on the main thread from `useCompiled` (no layout, so no
  worker): `deriveMeasureCatalog(model, diagnostics, collator.compare)`, rows
  `tr[data-measure=<key>]`, the Daten cell `[data-linked]` („ohne Daten“ in `text-3`, no severity
  colour). Header: `HandbookButton` (a link to `templateUrl(ref, "xlsx", …)`: the import
  template's `.xlsx` with its sheet „Kennzahlen“, the read-scoped route every reader may call),
  `CatalogImportButton` (`useImport()`: only the catalog import, never a KeyUser's local one) and
  `TableExportMenu`.
- `reports-page.tsx`: the report inventory (`deriveReportInventory`), rows `tr[data-report=<key>]`,
  the warning chip „lokal“ beside a local tool; `rhythmText` (a schedule's text, else the
  trigger's word) is shared with the report page.
- `kpi-page.tsx`: the page of one KPI or report, laid out as `element/element-page.tsx` (a card
  plus a rail, [element-pages.md](element-pages.md); `--element-label-width: 152px`); the rows are
  `[data-fact=<name>]`; findings through `FindingList` in `element/element-rail.tsx`. The rows Zeitbezug, Aufgliederung and Filter (`[data-fact=time|breakdowns|filters]`, `PathText` and `FilterText`: names joined by „→“,
  Experts `fieldPathText` / `measureFilterText`) and Formel show when set. Einheit reads a
  `unitPath` through `PathText` too; the catalogue's Einheit cell (`UnitText` in
  `measures-page.tsx`) shows the field the path ends at, Experts the path.

## „Woher kommt die Zahl?“ and „Berichtswesen“

What the words leave open is in
[views.md](../../../docs/product/views.md#kennzahlen-und-daten) ("The Datenmodell tab").

- `origin.ts` (no React): `originChain(model, semanticMeasure, diagnostics)`, the hops of
  `SemanticMeasure.origin` in order (`field`, `system` with `role` `leading` or `origin`,
  `steps`, or `operands` for a formula, then `reports`), whether the KPI is linked (`data`,
  `formula`, `none`) and the findings on the chain's field, data, group and reports.
- `origin-chain.tsx`: `OriginChainSection`, the section under the definition list of
  `kpi-page.tsx` (`section[data-origin=<linked>]`, rows `[data-hop=<kind>]`, steps
  `li[data-step=<id>]`, one per step: `stepLines` groups `writtenBy`, which holds one entry per
  data a step writes); `semanticModel` is computed once per model in `KpiDetails`.
- `reporting-overview.tsx`: `reportingOverview(model)` (the counts, from
  `semanticModel(model).coverage` and the reports' `local` tools), `linkedShare` (`Intl` percent)
  and `ReportingOverviewSection` (`section[data-reporting]`, three `Kpi` tiles of
  `views/ui/panel.tsx`, whose `value` takes a formatted string), rendered by
  `catalog/catalog-overview-panel.tsx`.
- Texts: `explore.kpis.page.fact.time|breakdowns|filters`, `explore.kpis.page.origin.*`,
  `explore.catalog.overview.reporting.*`. Tests: `test/data-model.test.tsx` (the chain on
  Nettoumsatz in KeyUser, Management and Expert mode and English, a formula, a KPI without data, a
  report, the chain's findings; Berichtswesen's numbers, tiles and links in de and en; no
  hard-coded strings) and `test/kpis.test.tsx` (the new rows).
- **Down to the column (the cases in
  [views.md](../../../docs/product/views.md#datenquellen-und-dwh)).** `originChain` takes the
  model's `SemanticPhysical` (`KpiDetails` computes `semanticModel` once and passes `physical`)
  and, for a KPI on data on a model with a table, adds the hops `stored` (`PhysicalPlace`: the
  source columns of `MeasurePhysicalOrigin`, or its source tables for a record count) and `dwh`
  (`DwhPlace`: each DWH column with `ColumnLineage.origins` as `from`, the interfaces of the
  `tableLoads` on its way back through `ColumnLineage.sources` (a source column in a table
  several loads away, past a staging table that stores no column of the field, counts the direct
  loads of the one shortest way between, the way the lineage takes: `loadsBetween`, breadth-first
  over `TableLineage.loadsFrom`; a direct load is the way itself, an alternative or longer way
  never counts), `withoutInterface` from a load's
  `uncovered`, the table's then the column's caveats) after `steps`. A place carries the schema's
  container when it is not the system itself. `origin-chain.tsx` renders them as
  `[data-hop=stored|dwh]` (`li[data-place]`, `ul[data-place]` with `li[data-loaded]`) in Expert
  mode, business words („im ERP“, „aus dem DWH der …, geladen aus dem …“) in the other modes.
  `reportingOverview` adds `sourced` (the physical model's `coverage.sourced`, only when the model declares a
  table) and `sourcedShare`; the fourth tile „Bis zur Quelle belegt“ links the coverage report „Herkunft der Kennzahlen“ on „Nicht belegt“ (`/r/$ref/kpis/origin?sourced=no`).
  Texts `explore.kpis.page.origin.hop.stored|dwh`, `…origin.inSystem|dwhOf|loadedFrom|
  loadedFromSystem|via|withoutInterface|noStored|noDwh`,
  `explore.catalog.overview.reporting.sourced|sourcedMeta`. Tests: `test/data-sources-demo.test.tsx`
  (Nettoumsatz on the demo in Expert, Management and Key-User mode and English; the tile's 4 von
  19), `test/data-model.test.tsx` (the golden example's chain and tiles) and
  `test/kpi-origin-physical.test.tsx` (a record count; a DWH column past a staging table; two
  ways to the source, of which only the lineage's counts).

Elsewhere: `components/shell/navigation.ts` (`VIEWS` entry `kpis`, `KPI_TABS`, `KPIS_ENTRY_ID`),
`command-palette.tsx` (a view's tabs after its entry), `element/element-page.tsx` (a measure or
report key sends to `/r/$ref/kpis/$key`). Texts: `nav.kpis`, `explore.kpis.*`,
`shell.palette.viewHints.kpis|reports`, the tables' heads from `views.table.*`.

Tests: `test/kpis.test.tsx` (search params, the navigation and the palette, both tables on the
golden example with the alias search, the department and „Nur ohne Daten“ in the URL, the
handbook link, the Expert additions, English, both pages, the element page's redirect, no
hard-coded strings). The example's Nettoumsatz and Lagerbestand name their data (`from`) and read „verknüpft“; Vertrieb's Umsatz reads „ohne Daten“ and stays under „Nur ohne
Daten“.

## Mein Bereich: „Kennzahlen und Berichte“ and the KPI forms

The card „Kennzahlen und Berichte“ has its forms at the top of the rail
([guided-edits-the-plumbing.md](guided-edits-the-plumbing.md));
what the words leave open is in
[views.md](../../../docs/product/views.md#kennzahlen-und-daten) ("The KPI forms on Mein Bereich").

- `my-area/my-area-data.ts`: `DepartmentArea.measures` and `.reports`, the KPIs and reports the
  department declares, by key. `my-area-page.tsx` `KpisPanel` sorts them by name and links
  each through `KpiLink`; a report's rhythm is `rhythmText` of `reports-page.tsx`, a local tool
  gets the warning chip „lokal“; rows `li[data-measure=<key>]`, `li[data-report=<key>]`. With the
  edit panel (`editPanelAccess`) its text buttons open the panel at the top of the rail on that
  form through the page's `EditPanelOpen` request, as „Datenfluss erfassen“ does.
- `edit/forms/kpi.ts` (pure): `measureOperations` and `reportOperations` (one `addMeasure` /
  `addReport` of the department; trimmed texts, unset fields left out, an emptied name kept for
  the schema to refuse), `textLines` (a list textarea: one entry per line, blank lines and repeats
  dropped), `reportTools` (catalog systems, then the department's own local ones), `reportMeasures`
  (KPIs by department, the own first) and `suggestedKpiId` (Expert mode's id hint: `suggestId` over
  the kind's ids, as the planner).
- `edit/forms/measure-form.tsx` (`MEASURE_FORM`, also `TextField`) and `report-form.tsx`
  (`REPORT_FORM`; the lists are `ChipsField` of `process-edit/step-link-form.tsx` with
  `data-field="measures|recipients"`, disabled while a submit runs, a refusal their group's
  `aria-invalid` and `aria-describedby` and the add button's description): the panel's segments
  after „Beschreibung korrigieren“. A form
  reports operations from its first input on, so an empty name is marked at once (`nameMissing`).
- Texts: `explore.myArea.kpis.*`, `edit.forms.measure.*`, `edit.forms.report.*`; the summaries
  `edit.summary.addMeasure|addReport`. Tests: `test/edit-kpis.test.tsx` (the pure
  operations and options, the card for a viewer in de and en, both forms to one proposal, the
  required name and a name clash in de and en, the Expert's id, no hard-coded strings);
  `test/edit-form-states.test.tsx` (the report's lists during a submit and with a refusal).

## The new kinds everywhere

- **Palette:** `element/palette-elements.ts` lists `measure`, `report` and `field`; `aliasesOf`
  adds an element's aliases (KPIs, reports, Stammdaten, Bewegungsdaten, fields) to `keywords`
  after the name, so `rankPaletteElements` matches them as the name (ranks 1–2). A field's path
  is `<object>.<field>`. A KPI or report has the target `kpi` (`/r/$ref/kpis/$key`, the
  Kennzahlen icon in `element-command.tsx`), a field the element page.
- **Links:** `/r/$ref/e/$key` of a KPI or report sends to its KPI page; a field's shows
  the generic element page (`elementFacts` of `@c4visual/views`), which links to
  its object's page.
- **Review and comparison** (`proposals/proposal-review.ts`, rendered by `field-row.tsx` for the
  review page, the upload preview, the edit panel and the comparison's `ElementChangeList`):
  `shownValue` reads a measure's `time` / `unitPath` / a `by` item as `path` (by name joined by
  „→“; Expert `fieldPathText` in Plex Mono), a `where` item as `filter` (path, the
  `enums:filterOperator` label, the values; Expert `measureFilterText`), a whole `by` or `where`
  value as `list` (the model diff reports `time` and `unitPath` as one value, before → after,
  never as items); a field's `values` item as „code – label“; `aggregation`, `overTime`,
  `direction` (measure) and `type` (field) by their enum sets. Labels:
  `proposals.review.field.{aggregation,aliases,caveats,direction,keyField,overTime,questions,targetValue,type,unit,values}`.
  No scenario overlay on the Kennzahlen tables.
- Tests: `test/kinds-everywhere.test.tsx` (Ctrl+K by alias, name and `<object>.<field>`, the
  links, `shownValue`, the review in Key-User and Expert mode and English, the comparison's
  change list).

## „Herkunft der Kennzahlen“, the coverage report

The look is in the design README and
[views.md](../../../docs/product/views.md#the-coverage-report)).

- `coverage-page.tsx`: `/r/$ref/kpis/origin` (`routes/r.$ref.kpis.origin.tsx`), the rows of
  `deriveMeasureCoverage(model, semanticModel(model), collator.compare)` on the main thread (no
  layout). The table is `table-fixed` with the shares 18/13/22/12/35 % (no `min-width`, so
  no horizontal scrollbar at 1280); rows `tr[data-measure][data-sourced]`; „ja“ plain, „nein“
  the neutral `Chip`; `SourceLines` (system → `/r/$ref/e/$key`, `TABLE.<wbr>COLUMN` →
  `/r/$ref/e/data-sources/$key`; every mode but Expert the systems only), `Reason` (the field's
  name, its record through `DataLink` of `masterdata/fields-panel.tsx`, „in keiner Quelltabelle“
  = `explore.kpis.page.origin.noStored`; a formula's prefix `explore.kpis.coverage.formula` and
  the operands through `KpiLinks`; „ohne Daten“ = `views.table.measures.data.missing`). The count
  line `[data-count]` is `measureCoverageLine` over the rows without the segment. Header: only
  `TableExportMenu` (`measureCoverageLabels(coverage, shown, technical)`).
- `kpis-search.ts`: `CoverageSearch` (`q`, `department`, `report`, `sourced` `yes`|`no`),
  `coverageFilter(search, withSegment?)`.
- `kpi-table.tsx` `KpiFilters` takes `report` (the Bericht select and its chip „Bericht: …“) and
  `after` (the segment „Alle | Belegt | Nicht belegt“ between the Filter button and the chips,
  through `FilterMenu`'s `after`); the popover's reset keeps the segment.
- `kpi-tabs.tsx`: `KpiTabs` `origin` adds „Herkunft“; the catalogue and the report inventory pass
  `hasLineage(model)` (a ref with physical tables), the coverage page always shows it.
- The entries: `reporting-overview.tsx` (the tile, `?sourced=no`) and `lineage-page.tsx` (the
  grey card's open button, `?sourced=no`, a report focus also `&report=<key>`).
  The grey card is drawn only for a report focus (`derive-lineage.ts` adds it in the report branch), so a KPI focus never shows it and `kpi-coverage.test.tsx` covers only the report case.
- Texts: `explore.kpis.coverage.*`, `explore.kpis.tabs.origin`, `views.table.measureCoverage.*`.
  Tests: `test/kpi-coverage.test.tsx` (the demo company in Expert and Management mode and English,
  the segment and the URL, the tile, the grey card, the tab) and `test/kpis.test.tsx` (the third
  tab, no hard-coded strings on the golden example).
- A reason's record links in every mode, Bewegungsdaten in Management mode too (`DataLink`'s
  `linkRecordsInManagement`, as the design draws it). *Following the palette's rule that it lists
  the tabs every ref has:* the command palette does not list „Herkunft“, which only a ref with
  physical tables shows. opened by its address on a
  ref without physical tables, the page still lists every KPI (all „nein“), and its tab shows
  there as the current one.
