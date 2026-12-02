# Element pages: content + side rail and header buttons

*The words are in docs/product/views.md, "Element pages use the width".*

- **Which pages:** the element page (`features/element/element-page.tsx`, every kind but KPI,
  report and table), the KPI and report page (`features/kpis/kpi-page.tsx`), the table page
  (`features/catalog/table-page.tsx`), the record page (`features/masterdata/record-page.tsx`)
  and the Stammdaten object map (`features/masterdata/master-data-page.tsx`, the map is the
  card). The element side panel beside a diagram (`ElementPanel`) is not a page: it keeps its
  findings section, source line and buttons.
- **The row** (`features/element/element-rail.tsx`): `ElementRow` (`flex flex-wrap items-start
  gap-4`), the card with `ELEMENT_CARD` (`flex-[999_1_640px]`, no width cap; the 152px label
  column stays), then `ElementRail` (`flex-[1_1_360px]`, `[data-rail]`): the panel „Befunde“
  (`aside`, h2, `SeverityCountChips`, `FindingList`) and, in Expert mode only, „Quelle“ (`aside`,
  h2, `SourceLink` on its own line, the primary „Im Editor öffnen“). The rail is not sticky.
  Findings per page: the element's own plus its date-relative ones (`useElementFindings`), a
  KPI's or report's own (`target === key`; findings on a chain row stay in the card), a
  table's and its columns' (`tableFindings`), a record's and its fields' (`recordFindings`), an
  object's, its groups', its fields' and its carrying interfaces' (`objectFindings`; `CheckResult` is that
  rail). On the Stammdaten map a selected element's `ElementPanel` takes the rail's place
  (`flex-[1_1_360px]`) while the object and ref it was chosen in are shown; another object or
  ref shows its own rail.
- **Facts** (`element-panel.tsx`, `FactList`): an element value links its element page, a key
  the model lacks (an unresolved reference, C4V-REF-001/002) is plain text, as `ElementLink` in
  `catalog/data-sources-page.tsx` does. Values are keyed by position and value: list statements
  add up duplicates included (two equal tags).
- **Header buttons:** `PageHeader`'s `actions`, `Button` secondary (`asChild` over the `Link`),
  `HeaderButtonIcon` (16px, stroke 1.8) with the sidebar icon of the section it opens:
  `ElementHeaderActions` (`element-links.tsx`: the element's view link, Landschaft's, Prozesse's,
  Stammdaten's or Fähigkeiten's icon; on a system's page in Expert mode then
  `SystemDataSourcesButton` from `catalog/system-tables.tsx`, „In Datenquellen zeigen“ with
  Architektur's icon, `[data-show-in-data-sources]`, only when tables lie in the system),
  `DataModelLink` with `button` (Stammdaten's icon; the Überblick keeps the text link) and
  `LineageLink` (always a button, Kennzahlen's icon). `FindingList` lives in `element-rail.tsx`.
- Tests: `test/element.test.tsx`, `test/kpis.test.tsx`, `test/data-sources.test.tsx`,
  `test/data-sources-demo.test.tsx` (the header button), `test/masterdata-fields.test.tsx`,
  `test/master-data.test.tsx`, `test/master-data-check-result.test.tsx` (the rail on its own),
  `test/portfolio.test.tsx`, `test/editor-source-links.test.tsx`: the rail's panels are
  `complementary` landmarks named „Befunde“ / „Quelle“.
