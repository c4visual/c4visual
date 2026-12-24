# Layout of the package

```
src/
  types.ts               requests, graph types, view data, vocabulary constants
  preview-target.ts      previewTarget: the view of a declaration in a live preview; drawnItem
  audience.ts            AUDIENCE_PRESETS
  derive-view.ts         deriveView: dispatch per view type
  errors.ts              ViewRequestError
  graph-builder.ts       drafts → sorted ViewGraph; resolution, edge merging, badges, legend
  elements.ts            containment and representative helpers
  semantics.ts           category, status, node and interface details (shared)
  nodes.ts               element nodes with containers, refs tables, finding summaries (shared)
  changes.ts             overlayChanges: the change overlay (landscape, journey, Stammdaten map)
  landscape/             landscape levels, grouping, filters; collapse.ts: collapsed groups and
                         bundled edges
  journey/               process journey
  master-data/           Stammdaten map and matrix
  capabilities/          capability heatmap
  tables/                interface catalogue, process × system matrix, CSV text
  layout/                layoutView, fixed ELK options, size estimates, header detours, rows,
                         routes without loops and stubs (backtracks.ts); the retry, the large
                         views and the detour budget; geometry.ts: the segment and box helpers of
                         every pass; centred.ts and centred/: the centred contexts, a file per step
```
