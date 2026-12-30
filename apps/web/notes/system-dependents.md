# „Was hängt an diesem System?“, its tile and the Überblick link

*What the screens show is in docs/product/views.md
("Datenquellen und DWH", the paragraph on „Was hängt an diesem System?“).*

- **The panel** (`features/element/system-dependents-panel.tsx`, `SystemDependentsPanel`):
  `ElementPage` renders it after `ElementDetails` for a `system` (in Expert mode inside the
  column beside the catalog tree; otherwise `BesideTree` stacks card and panel with a 16px gap).
  `section#dependents[data-dependents=<system>]`, the Schnittstellen panel's header and a full-width
  `table-fixed` table; rows `tr[data-dependent=<id>][data-art][data-mark]` (a step's id is
  `<process> <step>`). Pure helpers in `system-dependents.ts`: `dependentRows` flattens the model's
  lists (`dependentsOf` / `compareDependents` of `@c4visual/model`) in the table's order,
  `splitByMark`, `dependentsSummary` (the Überblick count line), `DEPENDENTS_ID`. A step links
  its journey with the page's system as `?system=`, never the step's declared module or container
  (the journey highlights by the step's system).
- **Archived processes** count nowhere; `[data-archived-processes]` below the table names them, also when the list is empty (#851).
- **Comparison:** `useRefCompare()`; marks only when `compare` is a scenario other than the ref
  shown. The scenario's model is `compiledQuery(compare)` (its step sequences go into
  `compareDependents`); while it loads the list is unmarked with „Vergleich mit … wird geladen …“,
  a failed load reads „Der Vergleich mit … ist nicht verfügbar.“. The moved and removed rows sit
  in a `<details data-moved>` row (the field tables' „n Werte“ look), rendered only while open.
  „Vergleichen mit“ (`[data-dependents-compare]`) navigates to the same page with `compare` set or
  cleared; it shows only when the install has another scenario.
- **DWH tables** read the Datenquellen rows (`deriveDataSources`, one per model): Expert mode the
  physical name, `dataSourceRoleLabel` and `dataSourceHoldsLabel`; other modes the lineage
  diagram's business name (`views.lineage.title.dwh.*`). „geladen aus dem …“ names the systems of
  the tables in `loadsFrom` other than the table's own.
- **Überblick:** `PortfolioOverviewSection` adds `DependentsLink` (`[data-dependents-link=<key>]`)
  under each C4V-VAL-009 hint whose target is a system; `ReportingOverviewSection` adds
  `ContractEndTile` (`[data-contract-end-tile]`) from `contractEndReports(model)`.
- Texts: `explore.element.dependents.*`, `explore.catalog.overview.reporting.contractEnd*`.
- Tests: `test/system-dependents.test.tsx` (the demo company and its Soll 2027 scenario, the
  layer's patch applied in the test: compared Expert view, the group, Management without a
  comparison, the picker, English, the Überblick link and tile; on the ERP a step declared on a
  module links with `?system=element:erp`); `test/data-model.test.tsx` (the
  golden example's tile row).
