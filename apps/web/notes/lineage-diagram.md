# „Herkunft der Zahlen“: the lineage diagram

*The words are in
[views.md](../../../docs/product/views.md#the-lineage-diagram). The view itself (lanes,
cards, lines, layout, the SVG export) is `packages/views` ([lineage.md](../../../packages/views/notes/lineage.md)).*

`src/features/kpis/`:

- `lineage-search.ts`: the URL, `colorBy=system` or `colorBy=standard` („Einfärben nach“;
  `lineageColoring`: none is System, the start colouring, `standard` no colours) and
  `untraced=expanded` (the untraced KPIs one card each); anything else falls away. Links within
  the page (a KPI's lineage, the untraced card) keep the URL's `colorBy` as it is.
- `lineage-page.tsx`: the page at `/r/$ref/kpis/$key/lineage` (route `r.$ref.kpis.$key_.lineage.tsx`,
  not nested in the KPI page's route, so Kennzahlen stays the active section, as the design draw
  the sidebar). The Datenmodell diagram's shell: `PageHeader` with the breadcrumb „<Bericht oder
  Kennzahl> › Herkunft“ (`trail`, the first item a link to the KPI or report page), title „Herkunft
  der Zahlen“ (report) or „Herkunft der Zahl“ (KPI) and its one-line subtitle, „Exportieren“
  (`GraphExportMenu`, SVG, PNG, PDF) and „Präsentieren“; `DiagramPanel` with the toolbar
  „Einfärben nach“ Standard | System and, coloured, the colour profile select; the hint line.
  System colours each table and the report by its system's kind in „Standard“ (Ebene 4 blue,
  Ebene 3 teal, Shopfloor green, extern grey; a profile overrides single systems; the legend
  lists the kinds present; `lineage-demo.test.tsx` checks the Monatsbericht's Ebene 4).
  - **Clicks:** a KPI other than the focus opens its own lineage (keeping the colouring); a table,
    the report and the focus KPI show their details beside the diagram (`ElementPanel`); the
    collapsed card expands. Enter or a double click: a table its page, a KPI or report its page.
  - **The untraced KPIs:** the canvas draws the chevron of the collapsed card and of each expanded
    card (`onToggleGroup` with the card's id); the collapsed card's open button
    (`openable`) opens the coverage report `/r/$ref/kpis/origin?sourced=no`, for a report focus
    with `&report=<key>` ([kpis.md](kpis.md)).
  - **Fit:** at most zoom 1, never below `READABLE_ZOOM` (`minFitZoom`), the whole width where it
    fits (`fitFill="width"`); a canvas too narrow starts at the left edge of the first lane from
    which the rest fits, never right of the focus's lane (`fitFrom`, `startLanes`), so at 1280 px
    the DWH tables, KPIs and the report show and the source tables are a pan to the left.
    „Präsentieren“ fits the whole drawing.
- `lineage-link.tsx`: „Herkunft als Diagramm“ (`LineageLink`, a header button with Kennzahlen's
  icon) and `hasLineage` (the ref declares physical tables). The KPI page shows it for a KPI and a report beside „Im Datenmodell zeigen“;
  the table page (`catalog/table-page.tsx`) for the first KPI by key of its „Kennzahlen“. Every
  mode.

## Tests

`test/lineage-demo.test.tsx` on the demo company: the Monatsbericht in Expert mode (lanes, cards,
legend, the collapsed card expanding on a click and collapsing by a chevron, a KPI's click),
Nettoumsatz in Management mode from the KPI page, the links of the report and table pages,
„Präsentieren“. The canvas parts: `packages/diagram-ui/test/canvas-lineage.test.tsx`; the start
fit: `canvas-fit.test.tsx` (`startViewport` with `from`). The browser walk is E2E-2.
