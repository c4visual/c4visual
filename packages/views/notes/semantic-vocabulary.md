# Semantic vocabulary (never colors)

Nodes, edges and groups carry meaning only; the UI maps each value to a design token (ADR-0012)
and never relies on color alone (dash patterns, icons, labels). The constants are exported.

| Field | Values | Meaning |
|---|---|---|
| `category` (nodes, groups) | `isa4` · `isa3` · `ot` · `external` | ISA-95 level 4 (business), level 3 (operations), levels 2–0 (shop floor); external systems and actors. Parts inherit their system's. Org, data and capability nodes have none |
| `status` (nodes, edges) | `local` · `manual` | Declared `local` (shadow IT, review item; draw dashed). Interface with `protocol manual`, or a `consumes` edge whose consumer only gets the data by manual interfaces (info: blue dashed). Aggregated edges: union |
| `emphasis` (nodes, groups) | `focus` · `context` · *(absent)* | The view's centre; shown only because it connects (L1 site and L3 partners); content |
| `severity` (nodes, edges, groups) | `error` · `warning` · `info` | Highest severity of the attached findings. Risks (C4V-OT-001 bypass, C4V-SYS-001 no owner, Medienbruch, …) are findings, not a status. Red only for errors |
| `change` (nodes, edges, groups; `VIEW_CHANGES`) | `added` · `changed` · `removed` | Only with `context.changes`: Neu, Geändert, Entfernt (a ghost). Not a finding: no severity; ghosts carry no status, emphasis or findings ("Change overlay") |
| edge `kind` (`EDGE_KINDS`) | `interface` · `handover` · `uses` · `process` · `leading` · `consumes` · `maintains` · `origin` · `relationship` · `reference` · `partOf` · `relatedFact` · `loadedInto` · `basisFor` · `shownIn` | Data exchange; manual handover (Medienbruch, C4V-PR-003, from the writing to the reading step's node; orange dashed, warning); department/role/actor uses; process steps run there; system leads / consumes the data; department maintains the data (matrix M, department → data); transaction data is created there; technical relationship of parts; the data model's references to Stammdaten (labelled with the roles), lines to their header, records to related records ([data model](data-model.md)); the lineage diagram's loads (a load no interface carries has `severity` `warning`), tables a KPI reads (labelled with the columns), KPIs shown in a report ([lineage](lineage.md)). `leading`, `consumes`, `origin` point from data to system |
| group `kind` | `department` · `site` · `level` · `companyWide` · `unowned` · `external` · `noProcess` · `stage` | Org units (`element` set); ISA-95 band (`category`); no or several sites; internal systems without owner; externals; the data model's records no process writes; the lineage diagram's lanes (`LINEAGE_STAGES`) |
| node `kind` | the model's `ElementKind` | Drives the icon, with `details.systemCategory` / `details.assetKind` |
| legend `facet` | `kind` · `category` · `status` · `emphasis` · `edge` · `step` · `severity` · `change` | Ghosts count for `change` only |
| `title` (nodes), `details.meta` | `ViewLabel` | The lineage diagram's generated title (business names, the collapsed card) in place of `label`, and its meta line in place of the kind ([lineage](lineage.md)) |
| `details.declaredIn` (ghost nodes) | department name | The department whose folder declared a removed element (the meta line's "entfernt · Produktion"); absent for catalog elements |
| `details.steps` (journey nodes and edges) | `number[]` | 1-based journey step numbers: steps running on the node; steps an edge serves (`via` step, reading step of a handover) |
| `details.coverage` (capability nodes) | `gap` · `single` · `overlap` | The model's `CoverageStatus`, aggregated over the subtree. With `details.supportedBy` (element keys) and `details.processes` (process keys) of the capability itself, absent when empty |
| matrix cell `kind` (`MATRIX_CELL_KINDS`) | `leading` · `consumer` · `consumerManual` · `consumerMissing` | L / F, C / K, C~ / K~ (manual only), C! / K! (no interface); M is the row's `maintainedBy` |
| heatmap bucket `value` | coverage: `gap` · `single` · `overlap`; local (`HEATMAP_LOCAL_SHARES`): `none` · `some` · `all` · `unsupported`; property: the value, absent for "not set" | |

i18n keys (`packages/i18n` `ui`, de + en; `test/i18n.test.ts` checks every key a derivation can
emit, and that every `views.*` key is used): `views.legend.<facet>.<value>` (every vocabulary
value, all element kinds, `views.legend.change.<change>` too),
`views.landscape.group.{companyWide,unowned,external}`,
`views.landscape.group.level.{isa4,isa3,ot}`, `views.heatmap.coverage.<status>`,
`views.heatmap.local.<share>`, `views.heatmap.property.unset`; plurals (`_one`/`_other`, the label
has a `count` param): `views.landscape.edge.interfaces`, `views.landscape.summary.leadingData`
(the summary node's title), `views.badge.finding` (`code`),
`views.badge.findings`, `views.badge.collapsed.asset`, `views.badge.changes` and
`views.landscape.holds.<kind>` (a collapsed group's count line, one per `GROUP_COUNT_KINDS`). For the renderer, not emitted:
`views.heatmap.colorBy.<facet>`, `views.matrix.cell.<kind>.{symbol,label}`,
`views.matrix.column.{data,maintainedBy}`, `views.matrix.title` (also the summary card's meta
line).

**Resolution:** an element without its own node is represented by its nearest drawn container
(module → system, asset → zone, attribute group → master-data object) or, in the landscape, for
roles and processes, its department's group. Edges and findings attach there; parallel facts merge
into one edge. Findings about a part of their target go to that part: C4V-PR-003 to its `handover`
edge, C4V-PR-005/PR-002 to the step's node (journey), C4V-MD-003 to its `consumes` edge,
C4V-MD-004 to its `leading` edge (Stammdaten map).

| Preset | Management | KeyUser | Expert |
|---|---|---|---|
| `aggregateInterfaces` (landscape: one edge per node pair, count label) | ✓ | | |
| `showRoles` (else usage from the department group) | | ✓ | ✓ |
| `foldAttributeGroups` (groups → master-data object; landscape and Stammdaten map) | ✓ | | |
| `collapseZones` (zones without assets, `collapsed` badge) | ✓ | | |
| `showTransactionData` (L2 `origin`) | | | ✓ |
| `defaultParts` (L3) | functional | functional | technical |
| `summarizeFindings` (`findings` instead of `finding` badges) | ✓ | | |
| `technicalDetails` (ids, levels, technology, protocol, format, trigger, middleware) | | | ✓ |
| `businessDetails` (carried data, `uses` purposes) | | ✓ | ✓ |
| `edgeTextLabels` (a label row with text only is drawn; else `labelOnDemand`, no room, shown on hover or selection) | | ✓ | ✓ |
| `collapsedOverview` (`collapsed: "auto"` at L0: every group collapsed; else only beyond `COLLAPSE_AUTO_MAX_CARDS`, 40) | ✓ | | |
