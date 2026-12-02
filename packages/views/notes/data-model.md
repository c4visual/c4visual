# Data model diagram

Read before changing `src/data-model/`, the view type `dataModel`, the edge kinds `reference`,
`partOf` and `relatedFact`, or the group kind `noProcess`.

The screen words are in
[views.md](../../../docs/product/views.md#the-data-model-diagram). This package derives
the view and exports its SVG; the web's rendering, the Datenmodell tab's „Diagramm | Busmatrix“,
„Präsentieren“ and the links are the web's (`apps/web/notes/stammdaten-fields-and-records.md`).

**The grain line.** A record's node carries its grain label as `details.grain`; its card
shows it on the meta line in place of the kind (diagram-ui `metaOf`, the SVG export's meta line),
the layout makes such a card 44px high (`GRAIN_CARD_HEIGHT`, so the export draws the line too) and
lets it grow to 320px (`GRAIN_CARD_MAX_WIDTH`) for the grain (`metaLineWidth`).

## What `deriveDataModel` draws

Derived from the business model (`semanticModel` in `packages/model`: the facts, their roles,
headers, lines, related facts and measures); the view never walks the fields itself.

- **Overview** (`DataModelRequest` without `focus`): a node per record (a fact, its headers and the
  transaction data a fact's field references) and per Stammdaten object a record reaches.
  - Records stand in a group per area: the department whose process steps write the record's
    topmost header most often, a tie going to the first of them (process key, then step order);
    without a writer of the header, the same over the records under it; records no step writes
    stand in `noProcess` (`views.dataModel.group.noProcess`). A line is in its header's group:
    header and lines are **adjacent** in one group (joined by a `partOf` edge), not nested, so
    every record keeps its own card and lines.
  - Stammdaten objects stand outside the groups; the layered layout puts them below the records
    that reference them.
  - Edges: each hop of a role path is a `reference` from the object that holds the field (record or
    Stammdaten) to the Stammdaten object it references, one edge per pair, labelled with the
    fields' names joined by ", " (the bus matrix's separator). A line's roles through its header's
    fields are the header's edges, never repeated from the line. `partOf` points from a line to its
    header (no label); `relatedFact` from a record to transaction data its own field references
    (labelled with the field). A record without fields that is only referenced is `context`.
- **Star** (`focus` = a record): the record (`emphasis: "focus"`) with its KPIs (`measure` nodes)
  inside its card, every Stammdaten object it reaches around it, one `reference` edge each
  labelled with all its role paths (`Rechnungsempfänger → Branche`, as the bus matrix; a line's
  header fields included: a line reaches its header's dimensions), its header and lines (`partOf`)
  and related records (`relatedFact`). A parent-child hop back into the same object is the
  object's hierarchy, not another role. `contextArrangement` lays it out centred like a system
  context; a focus with more than 30 lines stays layered (`MAX_FOCUS_LINES`, as system contexts).
- **Not drawn:** org dimensions (Werk, Gesellschaft) and time, which are no Stammdaten objects: the
  bus matrix shows them.
- **Labels for every audience:** `withEdgeLabels` (Management's labels on demand) does not
  apply: the roles are what the view is about.
- **Findings** go to the record, Stammdaten object or KPI they are about; a field's to its record
  or object, a group's to its object.
- **Errors:** `focusNotFound`, `focusKind` (the focus is no transaction data).

## „Einfärben nach“: leading system

`colorBy: "leadingSystem"` sets a `propertyFacet` on every record (its origin's system, a line its
header's: `recordSystem`) and Stammdaten card (its groups' leading system; „gemischt“ when they
differ, „nicht angegeben“ without one) and `propertyColoring` with the property
`DATA_MODEL_COLOR_PROPERTY` (`leadingSystem`), buckets by system key, then mixed, then unset. No
value has a rank, so the Standard profile draws plain cards whose value line names the system;
a colour profile gives systems palette colours under the key `leadingSystem` (ADR-0039;
`dataModelColorValues` lists the values for Administration · Farben). No new token or colour.

## Export and CLI

`renderViewSvg` draws it as every view; the data model's edge kinds have arrowheads (they point to
what they reference), as `EDGE_KIND_STYLES` in `diagram-ui`. The CLI names the view `data-model`
(`EXPORT_VIEW_NAMES` in `apps/cli`): `c4visual export data-model [--focus <record>] [--color-by
standard|leadingSystem]`, the star centred as on the canvas.

## Tests

`test/data-model.test.ts` (the golden example's mirror and the demo company, compiled with the
engine, a devDependency for tests only); the size budget's families `dataModel overview` and
`dataModel star` (`test/layout-budget.test.ts`, layered as the L2 families); the CLI's golden SVGs
`apps/cli/test/golden/export/dataModel-*.svg`.
