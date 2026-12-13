# Lineage diagram

Read before changing `src/lineage/`, `src/layout/lineage-columns.ts`, the view type `lineage`, the
edge kinds `loadedInto`, `basisFor`, `shownIn`, the group kind `stage`, `ViewNode.title`,
`ViewNodeDetails.meta` or `ViewGraph.lineage`.

The words are in
[views.md](../../../docs/product/views.md#the-lineage-diagram). This package derives the view, lays it out and exports
its SVG; the web page „Herkunft der Zahlen“ and „Präsentieren“ are the web's.

## What `deriveLineage` draws

`LineageRequest { type: "lineage", focus, colorBy?, expandUntraced? }`, `focus` required: a KPI
(`measure:…`) or a report (`report:…`). Four lanes (`LINEAGE_STAGES`, groups
`group:lineage:<stage>` of kind `stage`), every card's `parent` its lane, `ViewGraph.lineage.order`
the drawn order top to bottom.

- **Kennzahlen:** a report's KPIs, or the focus KPI. Traced = in
  `semanticModel(model).physical.coverage.sourced`, meta „bis zur Quelle belegt“. A
  report's untraced KPIs are one context card `lineage:untraced` (`LINEAGE_UNTRACED_ID`, `title`
  „n Kennzahlen noch nicht bis zur Quelle belegt“, meta their names in the report's order),
  joined to the report only; `expandUntraced` draws them one context card each („nicht bis zur
  Quelle belegt“). An untraced focus KPI is its own card without tables.
- **DWH-Tabellen**, in the order a traced KPI reads them: its value (`physical.measures[].dwhColumns`
  of the `from` field; a formula's operands' followed down; a record count its data's
  `dwhTables`), its `time` (the date dimension through a derivable DWH join, `joinPaths`, the
  column `dateDimensionColumn`), its breakdowns (the fact role that starts the `by` path, the
  dimension table of its DWH join, the column storing the path's end field; for a breakdown by
  the dimension itself, whose path ends at the role's field, the dimension table's columns of
  the last step of this role's joins from every fact table that reaches it (all of them: FACT_SALES
  by CUSTOMER_KEY and another fact by CUSTOMER_NO give both), labelled with the reference field's
  name, `by rechnungsposition.material` reads DIM_MATERIAL.MATERIAL_NO; without join columns, an
  org dimension's code column (only for an org role: a table that holds customers and plants
  keeps its customer join's column for a customer breakdown), else the column storing the field). Only joins from the
  tables that store the KPI's data. Then the DWH tables these
  load from (bounded).
- **Quelltabellen:** direct sources first, then the source tables the drawn DWH tables load from
  (`deriveLoadTable`), in DWH order by physical name. A field without a DWH column reads its
  source columns. A record count without a DWH table reads its source tables. Formula operands
  follow the same rules.
- **Berichte:** the focus report, or the reports whose `measures` list the focus KPI.
- **Lines:** `loadedInto` (from → into) labelled Expert „erp_bi · nächtlich“, others „nächtlich
  geladen“ (`views.lineage.load.scheduled`), „ohne Schnittstelle“ with `severity: "warning"` when
  `uncovered` is not empty and no interface carries it (the finding C4V-SRC-005 stays the table's
  badge), none within one system. `basisFor` (table → KPI) labelled with every column the table
  gives the drawn KPIs (physical names for Experts, field names otherwise), so the lines out of one
  table share it; the line's own columns are in `elements`. `shownIn` (KPI → report), no label.
  Labels show for every audience: no `bundleEdges`, no `withEdgeLabels`.
- **Cards:** tables `kind: "table"`, Expert title the physical name, `details.id` the path in
  `schema:` (`erp_dbo.rechnungskopf`), `details.meta` „Fakt · mart“ (`views.lineage.meta.<role>`);
  Management and Key users a `title` „Ausgangsrechnung · ERP“ / „Rechnungsposition · DWH“
  (`tableBusinessLabel` of `src/tables/business-names.ts`, shared with the web's Datenquellen
  pages and „Was hängt an diesem System?“, `views.lineage.title.<source|dwh>.<data|date|legalEntity|site>`) and the grain line as meta
  (the record's `grain`, else „Eine Zeile je …“, „… und Zeitraum“ with validity columns). A
  report's meta „Bericht · <rhythm>“ for a schedule.
- **Findings** on the table (a column's too), KPI or report they are about.
- **„Einfärben nach“** `colorBy: "system"`: tables by their system, the report by the system it
  runs on, as `propertyColoring` under `DATA_MODEL_COLOR_PROPERTY`, so a colour profile colours a
  system once for both diagrams (ADR-0039). KPIs stay plain.

## Layout (`lineage-columns.ts`)

Arithmetic, no ELK (as the capability map's columns): the four lanes are fixed. Following the design
(laid out by hand „the way the ELK layered layout would place them“) and the capability map's
precedent: deterministic, bounded by counts, no ELK run. Lanes are as tall as each other, cards of a
lane as wide as each other, `LINEAGE_CARD_GAP` apart; DWH tables (and a report's KPIs) stand from
the top, source tables at the middle of what they load, the focus KPI at the middle of its tables,
reports at the middle of their KPIs, never above the card before. A card on its own that is
taller than the one it stands beside (a report with its system line beside its one KPI) would
reach above the top: the whole drawing moves down instead, so their line stays straight (#448);
a block of several cards with one wish keeps the top. Lines leave a card's right side
and enter the next lane's left side; a load's label sits on the row of its DWH table, other labels
on the row of their source; a line changes height in a channel of its source (left of the label
column) or target (right of it), one per card, so lines into or out of one card join. A card with
several label rows spreads them 36 px apart around its middle; the rows of a gap then keep apart
from the top down (each at least 36 px and its label box 8 px below the one above it), so the
rows of two tables that stand close never meet. The label box
goes on the bundle's last line (drawn last, nothing runs over it). A load between two DWH tables
runs left of the lane's cards, without a label box. Direct source-to-KPI lines use their own
channels and cross the DWH lane below its cards. The collapsed card is `LINEAGE_COLLAPSED_HEIGHT`
high: its title wraps to two lines in the SVG export.

## Export and CLI

`renderViewSvg` draws it as every view (`ViewNode.title`, `details.meta`, the collapsed card's two
title lines, arrowheads on the three kinds). `c4visual export lineage --measure <id> | --report
<id> [--color-by standard|system]` (`EXPORT_VIEW_NAMES`, `apps/cli`); the title is „Herkunft der
Zahl“ or „Herkunft der Zahlen“ (`explore.lineage.title.*`).

## Tests

`test/lineage.test.ts` (the demo company's Monatsbericht and Nettoumsatz, the
golden example, determinism, layout checks); `test/i18n.test.ts` (every key, the meta line); the
CLI's golden SVGs `apps/cli/test/golden/export/lineage-*.svg`.

## The legend and the page

`lineageLegend` makes the generic legend the lineage diagram's: the card kinds in the lanes' order (Tabelle,
Kennzahl, Bericht), the grey card's entry „nicht bis zur Quelle belegt“
(`views.lineage.untraced.kpi`, not „Kontext“), and after the line kinds the entry
`LINEAGE_LEGEND_WITHOUT_INTERFACE` „ohne Schnittstelle“ while a load has no interface, drawn as the
dashed warning line by the canvas legend and `renderViewSvg`. The colour buckets of
`colorBy: "system"` follow the drawn order (ERP, CRM, Berichtsplattform, as the designs legend).
A lineage card (one with `details.meta`) may grow to `GRAIN_CARD_MAX_WIDTH` as a record with a
grain does, so the report card names „Monatsbericht Geschäftsführung“ whole. The
collapsed card's chevron and open button are the canvas's (diagram-ui), not drawn in the export,
as a collapsed landscape group's are not. The page is apps/web's
[lineage-diagram.md](../../../apps/web/notes/lineage-diagram.md).
