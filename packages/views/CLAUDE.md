# @c4visual/views

Turns the compiled model into view graphs and layouts: `deriveView` (landscape L0–L3, process
journey, Stammdaten map, capability heatmap, data model diagram, lineage diagram, process map), `layoutView` (elkjs), `previewTarget`,
`elementFacts`, the change overlay and the Architektur tables. Rendering happens in `diagram-ui`.
It never draws, never carries a colour, and never decides access: audience presets are
presentation only.

## Run

- `node scripts/text-widths.mjs advances` (from the repo root): regenerates
  `src/layout/plex-advances.ts` from IBM's font files; `scripts/text-widths.test.mjs` fails when it
  is stale (e.g. after an IBM Plex upgrade).
- `node scripts/text-widths.mjs measure`: re-measures `test/fixtures/plex-widths.json` in Chromium;
  re-run it after an IBM Plex upgrade.

## Rules

- **Isomorphic:** no Node or DOM APIs and no IO in `src` (the tsconfig has no DOM or Node types);
  runs in Node and Web Workers.
- **Deterministic:** sort every output by id or key (`compareStrings`, never `localeCompare`); no
  `Date.now()`, randomness or environment-dependent options. Same input → deep-equal graph and
  positions; a small model change should give a small layout change.
- **Derived views** ([ADR-0015](../../docs/adr/0015-derived-views.md)): no view definitions in the
  DSL.
- Use `model`'s analyses and rules (journey, lineage, coverage, OT boundary) through their results
  and the diagnostics; never recompute them. Reading a field (`local`, `protocol`, `leading`,
  `properties`) is fine.
- **Semantics only:** never put a colour, CSS class or token name into a graph; the UI maps each
  value to a design token (ADR-0012) and never relies on colour alone.
- **Labels** are element names from the model plus i18n keys for generated labels; no hard-coded
  text. A new generated label needs its key in `packages/i18n` (de + en) in the same change;
  `test/i18n.test.ts` checks every key a derivation can emit exists and every `views.*` key is
  used.
- **Audience presets** (`AUDIENCE_PRESETS`) are presentation, never security (ADR-0008); the same
  holds for the Key-User finding details.
- **Public API:** everything is exported from `src/index.ts`; `test/index.test.ts` pins the runtime
  exports. `ViewGraph` is the contract with `api-contract` and `diagram-ui`: all arrays sorted by
  id, plain JSON that round-trips unchanged.
- `ref` in a request is not read by `deriveView` (the caller passes that ref's model).
- **Room for the canvas** (`layout/sizes.ts`): one source of truth per drawn element.
  Change the layout side and `diagram-ui`'s side together, with `test/layout-room.test.ts`.
- **Generated labels' nominal lengths** must cover their de/en texts (`test/i18n.test.ts`); a
  longer translation fails there: raise the length in `sizes.ts`.
- **Routes never cross what a header shows** (a compound card's text and badge box) **nor a lane's
  label row**; they may cross the empty rest and end on a
  card's top edge.
- **What audiences see changes only with the maintainer's approval;** the look of small diagrams must not
  change for large-view work.
- **Layout is bounded by counts, never time** (`LayoutWork`, `MAX_LAYOUT_RUNS`, `DETOUR_BUDGET`,
  `LARGE_VIEW_ITEMS`, `LAYOUT_WORK_BUDGET`; root invariant 2). Tests bound a large view by
  these counts, never by time.
- ELK options are fixed (`ELK_LAYOUT_OPTIONS`, `elk.randomSeed` 1); items go to ELK sorted by id;
  sizes are estimated from texts, never measured; results are rounded with routes kept exactly
  orthogonal.
- **Never use `elk.layered.layering.strategy: STRETCH_WIDTH`:** it hangs on these graphs.
- `tableCsv`'s `guardCsvFormula` and quoting repeat `packages/import`'s `guardFormula` and
  `writeCsv` rules (ADR-0032): change them together (`apps/cli/test/csv-formula-guard.test.ts`
  compares them).
- **Pinned elkjs workarounds:** `test/elk-minimum-size.test.ts` fails once elkjs applies a
  compound's minimum as written: then switch `minimumWidth` in `layout-view.ts` to `(w, 0)`.
 `test/layout-retry.test.ts` fails when ELK stops throwing on its fixture: then the
  retry can go.
- **Tests** live in `test/*.test.ts`. `test/example.ts` mirrors `examples/muster-fertigung` as a
  hand-built model; `test/example.test.ts` must find exactly the README's diagnostics: update it
  with the example. Graph-structure snapshots (`test/outline.ts`, no pixel tests) are reviewed
  like code.
- **Size budget** (`test/layout-budget.test.ts`): raise a budget only on purpose; lower it when
  views get smaller or lose crossings. Update pinned sizes (`layout-room`, `layout.test.ts`) on
  purpose.
- **Test load:** a test that only reads a laid-out view takes it from `layoutOnce`; one case
  per view (`test.each`), never a loop with a raised timeout; no case or hook gets a higher
  timeout; layout files warm up in `beforeAll(warmUpLayout)`, lay out small views first and a
  second time only where it adds coverage; a test of one layout property uses a small hand-made
  model, not the example landscape.
- `@c4visual/i18n` and `@c4visual/engine` are devDependencies for the tests only (the engine
  compiles the demo company); `test/tsconfig.json` gives the tests Node's types, `src`
  has none.

## Map

```
src/
  index.ts               every export (pinned by test/index.test.ts)
  types.ts               requests, graph types, view data, vocabulary constants
  derive-view.ts         deriveView: dispatch per view type; compareWith for the overlay
  audience.ts            AUDIENCE_PRESETS
  errors.ts              ViewRequestError
  graph-builder.ts       drafts → sorted ViewGraph; resolution, edge merging, badges, legend
  bundle-edges.ts        drawnEnds (a part's line ends at its system), bundleEdges (one line per
                         pair of boxes and look)
  elements.ts            containment and representative helpers
  semantics.ts           category, status, node and interface details (shared)
  nodes.ts               element nodes with containers, refs tables, finding summaries
  changes.ts             overlayChanges: the change overlay (landscape, journey, Stammdaten map)
  compare.ts             compareStrings (code-unit order, never localeCompare), sorted helpers
  preview-target.ts      previewTarget, drawnItem: the view of a declaration in a live preview
  element-facts.ts       elementFacts, elementDetails: the element panel and preview facts
  landscape/             levels, grouping, filters; collapse.ts: collapsed groups, bundled edges
  journey/               process journey
  master-data/           Stammdaten map and Datenhoheitsmatrix
  capabilities/          capability heatmap; tile-text.ts: tile lines
  data-model/            data model diagram: overview and a record's star
  lineage/               lineage diagram: a KPI's or report's sources
  process-map/           process map: a value stream's stages × departments
  tables/                interface catalogue, process × system matrix, CSV text; KPI
                         catalogue, report inventory, their download label rows; bus
                         matrix, field lists, coverage over `semanticModel`; the
                         Datenquellen list, a table's columns, the loads, the source coverage
                         and „Gespeichert in“ over `semanticModel.physical`; the KPI coverage
                         report „Herkunft der Kennzahlen“
  export/                standalone SVG export (`@c4visual/views/export` subpath); Standard's default colours, by system kind
  layout/                layoutView and ELK options (layout-view.ts), sizes.ts, header-detours.ts,
                         rows.ts (and packed overview rows), wrap.ts (wide rows wrap),
                         capability-columns.ts (the capability map without ELK),
                         lineage-columns.ts (the lineage diagram's four lanes, no ELK),
                         process-map-columns.ts (the process map's columns and rows, no ELK),
                         backtracks.ts, shortcuts.ts (the short
                         way), trunks.ts (lines that end side by side join), labels.ts (labels on
                         their line), geometry.ts (the segment/box helpers the passes share: no
                         private copies in a pass; the one exception is header-detours.ts with
                         its own segmentsOf and alongside, which treat segments of no length
                         differently), centred.ts with centred/ (its steps),
                         grid-route.ts and arrangement.ts (the centred system contexts and the
                         rule that chooses them), plex-advances.ts
                         (generated)
```

## Notes

- [Owns](notes/owns.md): read before changing what the package is responsible for.
- [Public API](notes/public-api.md): read before changing `ViewRequest`, `ViewGraph`, focus rules,
  `previewTarget`, `drawnItem`, `itemElement`, `systemPartsOf` or `elementFacts`.
- [Semantic vocabulary (never colors)](notes/semantic-vocabulary.md): read before changing a
  `category`/`status`/`severity`/`change`/kind value, the i18n keys, finding resolution or the
  audience preset table.
- [Landscape](notes/landscape.md): read before changing landscape levels, grouping, the L2
  Stammdaten summary node or collapsed groups (`landscape/`).
- [Change overlay](notes/change-overlay.md): read before changing
  `changes.ts`, renames, ghosts or the base request.
- [Process journey](notes/process-journey.md): read before changing `journey/` or `ViewJourney`.
- [Stammdaten map](notes/stammdaten-map.md): read before changing `master-data/` or `ViewMatrix`.
- [Tables](notes/tables.md): read before changing `tables/`
  (catalogue, matrix, KPI catalogue, report inventory, bus matrix, field lists, coverage, the
  Datenquellen tables, filters, `tableCsv`, `tableTexts`).
- [Capability heatmap](notes/capability-heatmap.md): read before changing `capabilities/`, buckets,
  tile lines or graded scales.
- [Data model diagram](notes/data-model.md): read before changing `data-model/`,
  the view type `dataModel`, the edge kinds `reference`, `partOf`, `relatedFact` or the group
  kind `noProcess`.
- [Lineage diagram](notes/lineage.md): read before changing `lineage/`,
  `lineage-columns.ts`, the view type `lineage`, the edge kinds `loadedInto`, `basisFor`,
  `shownIn`, the group kind `stage`, `ViewNode.title` or `details.meta`.
- [Process map](notes/process-map.md): read before changing `process-map/`,
  `process-map-columns.ts`, the view type `processMap`, the edge kinds `followUp`,
  `handOffHint`, its group kinds or `ViewGraph.processMap`.
- [Cleaner lines](notes/cleaner-lines.md): read before changing where lines end,
  which lines are bundled (`bundle-edges.ts`), the line spacing, `shortcuts.ts`, label placement
  (`labels.ts`), trunks (`trunks.ts`) or the centred system contexts (`centred.ts`, the rule
  `arrangement.ts`).
- [Layout](notes/layout.md): read before changing anything in `layout/`: ELK options, rows, turned
  edges, routes that turn back, header and lane-label detours, budgets, large views, retry, the
  room table and text estimates.
- [Rules](notes/rules.md): the original package rules (condensed above).
- [Layout of the package](notes/layout-of-the-package.md): the original source map (condensed
  above).
- [Tests](notes/tests.md): read before adding or changing tests: example mirror, layout checks,
  size budget, scale, room, load rules, collapse, overlay and i18n tests.
- [Well-known properties](notes/well-known-properties.md): read before changing
  `ElementFacts.portfolio`, `freeDetails` or the lifecycle/criticality filters.
- [Release-review presentation](notes/release-review-presentation.md): read before changing
  Key-User finding details, the step legend facet or `enums` bucket labels.
- [Standalone export](notes/standalone-export.md): read before changing `export/`, its
  palettes (pinned to the CSS tokens by `scripts/export-tokens.test.mjs`) or its golden SVGs.
- [Connected interface facts](notes/connected-interface-facts.md): read before changing the
  `interfaces` usage fact of `elementFacts`.
- [Landscape answers](notes/landscape-answers.md): read before changing the landscape's
  neighbourhood (`around`/`steps`) or property facets (`colorBy: "property"`).
