# Capability heatmap

From `capabilityCoverage`. One `capability` node (tile) per capability, children nested in their
parent; no edges, no groups; C4V-CAP-001 on its tile.

- **`heatmap` (`ViewHeatmap`):** `colorBy`, `property?`, `scale?`, `buckets` (`ViewHeatmapBucket {
  value?, mixed?, grade?, label, capabilities }`, only non-empty, in legend order): coverage = `CoverageStatus`;
  local = share of local systems among `CapabilityCoverage.systems` (`none`/`some`/`all`,
  `unsupported` without systems); property = the capability's own property value (values in
  code-unit order, label `{ text }`), then "not set" (no `value`); systemProperty = the value of
  `CapabilityCoverage.systems` when all of them set the same one (values in code-unit order),
  then "mixed" (`mixed: true`, no `value`: they differ or only some set it), then "not set" (none
  sets it, also without systems; docs/product/views.md §4). A value of a well-known `value` key
  on the element's kind is its built-in value (`wellKnownValue`, aliases resolved: `hoch` and
  `high` are one bucket and agree) while the workspace declares no `propertyScale` for the key,
  as `portfolioValue` and the landscape's colouring; else the text as written. Every tile is in
  exactly one bucket. `refs`: the supporting elements and processes of the tiles. `order`: every
  tile in the declared order (`declaredOrder`: by `provenance`, the file's path in code-unit
  order, then the position, so a parent before its nested capabilities; the key breaks a tie);
  the layout's value-chain columns follow it (notes/layout.md), `nodes` stay in key order.
- **Tile lines (`capabilities/tile-text.ts`):** `tileText` gives a tile without children
  the lines under its name from its own `details.supportedBy` and `details.processes`, named
  through `refs` (a module, container or component as "<system> · <part>"), in key order;
  keys `refs` does not name are left out, never shown. Coverage: the second line is `systems`
  (one system: the names; an overlap: `views.heatmap.tile.systems` with the count of distinct
  systems, then the names) or for the gap the `bucket` line `views.heatmap.tile.gap`; the third
  is `processes` (`views.heatmap.tile.processes`, plural by count) when the capability has
  any. Other facets: the second line is the bucket's label, the third the `systems` names.
  Without `refs` (no heatmap data) the second line is the bucket's label (the coverage gap:
  `views.heatmap.tile.gap`). Names are listed in key order (core invariant 2).
- **Graded by a declared order:** when the model declares a `propertyScale` for the
  property (`propertyScaleOf`), both property modes set `scale` (its values, lowest first) and
  list the scale's values first, in its order, each with `grade` (`HEATMAP_GRADES` 1–3,
  `heatmapGrade(rank, length)`: the scale spread evenly over the steps, by the whole scale so a
  focus keeps every value's step); values outside it follow ungraded in code-unit order, then
  "mixed" and "not set" (never graded). Without a scale nothing changes. Colours stay out of
  `views`: `diagram-ui` maps each step to a look.
