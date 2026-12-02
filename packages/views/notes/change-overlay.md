# Change overlay

`deriveView(model, request, diagnostics, { changes: { diff, base, stepSequences? } })` derives the
view of `model` as always and then `overlayChanges` (`src/changes.ts`) marks it, from the base's
view of the same request (`baseRequest`: the focus and the filters' org units under their old
keys; derived without findings; `compareWith` in `derive-view.ts`). The landscape, the process
journey and the Stammdaten map take it; the capability heatmap ignores `changes` (no
approved look marks a tile). The design: the `Scenario` designs (docs/design/README.md,
"Szenarien und Snapshots"); the journey and the Stammdaten map reuse the landscape's marks.
The base's journey follows `changes.stepSequences` (the base's BPMN
step order; without it the written order), so its handovers are the base's own.

- **Renames** (`renamesOf`: the diff's changed elements with a `key` change) map the base's ids,
  parents, group ids and edge ids (`edge:<interface>`, `edge:interface:<a>|<b>`,
  `edge:<kind>:<source>|<target>`) to the new keys, so a renamed element is one `changed` node,
  never a ghost plus an added node.
- **Nodes:** `added` / `changed` by their element's diff entry; also `changed` when an element they
  stand for without a node of its own was added, changed or removed (its nearest drawn container
  by `containerOf`: a module at L0, an attribute group folded for Management, an asset of a
  collapsed zone; removed ones through the base model). Roles and processes do not mark their
  department. The L2 summary node is marked only by what it folds (the head's
  `summary.elements` and their objects; for removed keys the base's), never by its `element`;
  its `consumes` edges are `changed` also when one of their consumed groups changed (as
  an interface edge with its interfaces), not when their leading system did.
  The base folds exactly when the head does (`deriveLandscape`'s internal `foldLeadingData`, set
  by `compareLandscape` from the head's summary node), so a comparison that crosses
  `LEADING_DATA_SUMMARY_MIN` pairs nodes and edges: 3 → 2 led objects draws the removed one as a
  ghost and leaves the others unmarked; 2 → 3 marks the summary and its edge `changed`.
- **Ghosts:** the base's nodes of removed elements (in `diff.removed`, not drawn in the head),
  under their base parent: a head node or group, another ghost, or, when the head lacks it, the
  base's group (added as it was, `change: "removed"` if its org unit was removed). They carry
  `change: "removed"`, no status, emphasis or severity, and `details.declaredIn`. They enter the
  layout like every node, sorted by id, so the layout is as deterministic as any other.
- **Edges:** an edge whose id the base lacks is `added`; one in both is `changed` when one of its
  interfaces changed or its endpoints, elements, label, direction or status differ. The base's
  other edges whose endpoints are drawn are ghosts (`removed`, no status or severity).
- **Groups:** department and site groups by their org unit's diff entry.
- A focus the comparison added has no base view (`ViewRequestError` there): no ghosts, and an edge
  is `added` when it touches an added element, `changed` when one of its interfaces changed.
- The legend adds the `change` facet; ghosts count for nothing else (a removed local system adds
  no "lokal" entry). With an empty diff the graph equals the plain derivation.
- Element keys stay Expert-only (`details.id`): ghosts are derived with the request's audience.
- **Process journey and Stammdaten map:** the same rules on their nodes and edges (ids
  `edge:<interface>`, `edge:handover|leading|maintains|consumes:<source>|<target>`, mapped through
  renames like the landscape's). Ghost nodes and edges carry no `details.steps`: those would count
  the base's journey, which the page does not list. `journey` (the step list) and `matrix` (the
  Datenhoheitsmatrix) stay the head's, unmarked. Tests: `test/changes-views.test.ts`.
