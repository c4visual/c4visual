# Owns

- `deriveView(model, request, diagnostics?, context?) → ViewGraph` for the four first-release
  views ([docs/product/views.md](../../../docs/product/views.md)):
  - `landscape`: levels L0–L3, grouped by department, site or ISA-95 level
  - `processJourney`: the systems and interfaces a process touches, in step order
  - `masterDataMap`: the Stammdaten object graph plus the Datenhoheitsmatrix
  - `capabilityHeatmap`: nested capability tiles with coverage and a colour-by facet
- `layoutView(graph, { engine?, labelText?, onWork? }) → Promise<ViewGraph>`: positions with
  elkjs, with room for what `diagram-ui` draws (see "Room for what the canvas draws"); `labelText`
  (`LabelText`: `ViewLabel` → display text) sizes generated labels by their text in one
  language; `onWork` is called once with what the layout took (`LayoutWork { elkRuns,
  detourWork, shortcutWork, labelWork, trunkWork, gridWork }`, counts and never time; see
  "Large views").
- `ViewRequest` and `ViewGraph` types: the contract with `api-contract` and `diagram-ui`.
- **Audience presets** (`AUDIENCE_PRESETS`): which elements, attributes and edges each mode
  shows. Presentation only, never security (ADR-0008).
- **Which view a live preview shows** (`previewTarget`, `src/preview-target.ts`): the rule
  the web editor's "Vorschau" and the VS Code preview share (below).
- **What a live preview and the element panel list about an element** (`elementFacts`,
  `elementDetails`, `src/element-facts.ts`): pure functions of the model (below). A zone's
  details name its assets (`assets`), its usage its conduits (`conduits`): the interfaces with
  exactly one end among the zone's assets.
- **The change overlay** (`context.changes`, `src/changes.ts`): on the landscape,
 the process journey and the Stammdaten map, what a comparison added, changed
  and removed, removed elements as ghosts (below).
- **Tables** (`src/tables/`; [tables.md](tables.md)): the interface
  catalogue (`deriveInterfaceCatalog`), the process × system matrix (`deriveProcessSystemMatrix`),
  the KPI catalogue (`deriveMeasureCatalog`), the report inventory (`deriveReportInventory`), the
  bus matrix (`deriveBusMatrix`), the field lists (`deriveFieldList`) and the coverage
  (`deriveDataCoverage`, the last three wrapping `semanticModel`), with their filters, the label
  rows of a download (`measureCatalogLabels`, `reportInventoryLabels`, `busMatrixLabels`,
  `fieldListLabels`, `dataCoverageLabels`, `tableTexts`) and the CSV text of a table
  (`tableCsv`). Plain data, no graph, no layout.
