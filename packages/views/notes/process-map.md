# Process map

Read before changing `src/process-map/`, `src/layout/process-map-columns.ts`, the view type
`processMap`, the edge kinds `followUp` and `handOffHint`, the group kinds `valueStage`,
`managementBand`, `supportBand`, `unplaced` or `ViewGraph.processMap`.

The decision is [ADR-0043](../../../docs/adr/0043-value-streams-and-process-hand-offs.md) §9;
the approved design is the owner's canvas „Prozesslandkarte – Feinschliff“ (2026-12-05), its
grid the artboard „Prozesslandkarte · Matrix“ (approved 2026-12-05). This
package derives the map, lays it out and exports its SVG; the Prozesse page, the selection and
its highlighting are apps/web's and diagram-ui's (#232).

## What `deriveProcessMap` draws

`ProcessMapRequest { type: "processMap", valueStream?, area?, stage?, hints? }`. From
`processHandOffs` and `valueStreamsInOrder` of `packages/model`, never recomputed. An archived
process (`activeProcesses`, `lifecycle end_of_life`, #272) is no card and no relation:

- **Columns:** the stages of the value stream (default the first in `valueStreamsInOrder`) in
  their order, one `valueStage` group each (`group:<stage key>`), `ViewProcessMap.stages`. A
  stage group carries `stageTarget` (spec 1.4, `stageTarget` of the model: categories as
  written, systems by name, the guidelines) when the stage or its stream states anything; the
  canvas shows it as the stage head's tooltip, nothing measures it here.
- **Department rows:** every department with a core process (`isCoreProcess`) placed on the
  stream, and the departments above it (`partOf`) inside the area, each a `department` group
  (`group:<org key>`). A parent comes before its sub-departments; siblings by the first column
  their processes (or their sub-departments') stand in, then by key, so the rows run with the
  stream. `ViewProcessMap.lanes` lists them with `depth` and `partOf` (the drawn parent). A
  parent without processes of its own is a heading row (`heading`); a top-level parent with
  processes of its own opens its row with the same heading (`titled`), also without
  sub-departments, so every area starts alike (#255). A heading above all others (one root
  without processes of its own, such as a Geschäftsführung every department is `partOf`) gets no
  row: it would look like one more group's heading. The departments below it are the top
  departments at `depth` 0 without `partOf`, each group with its heading (#253), the level the
  area chips offer (`processMapAreas` in apps/web). The map's text sizes count `TEXT_SLACK` (3%)
  wider than `textWidth`; the canvas keeps the font's advances at every zoom
  (`text-rendering: geometricPrecision`, diagram-ui).
- **Cards:** one `process` node per process (`id` and `element` the process key), `parent` its
  row; a card in a department row has its column in `ViewProcessMap.columns`. Cards of a cell
  in key order.
- **Bands:** management processes above (`group:managementBand`), support processes below
  (`group:supportBand`), drawn also when empty (the design frames every map with them; the
  canvas and the export then say „noch keine eingetragen“); core processes placed on **no** value stream in the row „Nicht
  zugeordnet“ (`group:unplaced`; C4V-VS-006's processes, and those a placed process
  calls, for which the finding stays silent, spec 1.5). A process placed only on another
  value stream belongs to that map, not to this one's bands.
- **Area:** a department and every department below it (`partOf`, transitively); it filters
  rows, bands and „Nicht zugeordnet“. A sub-department chosen alone stands at depth 0.
- **Stage focus:** the cards in that column and the stage are `focus`, every other card,
  stage and band `context` (drawn faded).
- **Relations:** `ViewProcessMap.relations` per drawn process: `predecessors`, `followUps`
  (drawn or not) and, where hints are shown, its hints to processes placed on the same stream.
  `followUp` edges and `handOffHint` edges (`details.carries` the data) join drawn cards only.
  `departments` and `refs` name every process the relations name, for the selection panel.
- **Audiences:** Management sees no hints (`hints` ignored, its hint count 0) but the `counts`
  like everyone (#265, the page's facts line). Key users and Experts: `counts` (stages, the cards of department rows and „Nicht zugeordnet“, the
  departments with a card, drawn hints) and hints unless `hints: false`. Experts get `details.id` (the process id).
- **Findings:** only the `C4V-VS-*` codes, as badges on the process or stage they are at; C4V-VS-004
  (a hint) is the card's hint count instead, not a badge as well.
- **Legend:** the card kind, the hint (`edge:handOffHint`, a card sample) where hints are drawn,
  focus and context, the severities; no follow-up line (lines show for a selection only).
- **Requests refused** (`ViewRequestError`): an unknown stream, area or stage
  (`focusNotFound`); a stream that is no value stream, an area that is no department, a stage of
  another stream (`focusKind`). A workspace without a value stream gives an empty graph
  (`processMap.valueStream` absent), which lays out as 0 × 0.

## Layout (`process-map-columns.ts`)

Arithmetic, no ELK (as the capability map's columns and the lineage lanes), with the approved
grid's measurements; one grid with **no padding**, the canvas shows it edge to edge in the
page's card (`fitPadding` 0):

- **Header row** (44px): the corner over the label column (the page's value stream picker), the
  stage heads as arrows (32px high, 6px from the top, the notch of each over the point of the
  one before; no numbers).
- **Label column**: at least 164px, at most 280px (`PROCESS_MAP_LABEL_MAX_WIDTH`, a longer name
  ends in an ellipsis); names 12.5px, 14px from the edge, every sub-department one 14px indent
  in, however deep (`titled` rows' own names too). It also fits the corner's picker with the
  longest stream name (13px semibold plus `PICKER_CHROME`, the select's padding, arrow, border
  and the corner's 8px on each side), so no stream name is cut (#250).
- **Columns**: equally wide, a card (`processColumnWidth`: at least 114px, room for every card's
  longest word at 11.5px semibold, at most 180px) and 10px on each side
  (`PROCESS_MAP_CARD_INSET`). Given the canvas's width (`LayoutViewOptions.width`, apps/web
  passes the card's), a map narrower than it widens every column, and its cards with it, to fill
  it in whole pixels: no gutter beside the grid (#250). A wider map keeps its natural columns and
  the canvas scales it down. The cards' heights follow the wider card. `ViewProcessMap.grid`
  gives the label width and each column's x and width, for the canvas's and the export's column
  shading. The export and the CLI pass no width: the natural grid.
- **Rows** join without a gap. A department row is at least 58px, as tall as its tallest cell
  (12px padding, cards of a cell 10px apart); a heading row 30px; a `titled` row the 30px
  heading plus its own row. „Nicht zugeordnet“ fills the columns left to right, one line in its
  middle. The **bands** (at least 52px) hold their processes as chips at their own width
  (`processChipWidth`, 12.5px names, 30px high, 8px apart) from the first column on, then the
  next line: they belong to no stage.
- **Cards** wrap their names at spaces (`processCardRows`, 11.5px semibold on 15px lines, at
  most three lines): 34px for one line, 48px for two.
- **Lines** (#267, `layout/process-map-lines.ts`): the canvas draws a selection's declared lines
  together and one hint's line at a time, so each line of a card gets a track of its own.
  - *Routes*, the first that runs through no other card: out of the source's right side along
    its row into the target's top or bottom; down or up the source's column into the target's
    left side; through the gap before the target's column (straight across at the same height);
    else up or down the gap after the source's column to the boundary of the target's row, along
    it and into the target's top, bottom or (through the gap before its column) left side. Within
    a column card to card, else through the gap on its left; back to the left through the gap
    before the source's column, else along the target's row boundary. Row boundaries are the rows
    below their heading strips (the layout passes them): they and the column gaps hold no card.
  - *Ports*: a side hands each line a point of its own, spread evenly along a left or right side,
    16px in and then 10px apart on a top or bottom (clear of the tags), ordered so the lines at
    a side do not cross there; a side's hints share one port (only one shows at a time). A line
    through the gap before its target runs straight across when its source port lies along the
    target's side and no other port is near.
  - *Tracks*: a line's stretches between its first and its last (in a column gap, along a row
    boundary) stand 5px apart in a column gap (20px wide since #267, the owner's „more space“:
    three lines) and 4px along a boundary (five) from those of the card's other lines in the
    same channel, centred on it; a track is taken only where the line keeps 3px clear of every
    line shown with it. A left or right side takes at most as many lines as fit 8.5px apart
    (three on a one-line card, so the 6.4px arrowheads never touch); the lines to the cards
    furthest away move over the top or bottom. Moved ports or tracks that would cross a card send
    the line to its next route (a few rounds).
  - The test `process-map-lines.test.ts` builds a made-up hub with seven follow-ups, five
    predecessors and twelve hints: no two of a card's shown lines share a stretch, none crosses a
    card.

The constants the canvas needs are exported (`PROCESS_CARD_*`, `PROCESS_CHIP_*`,
`PROCESS_MAP_*`): change diagram-ui's side with them.

## Export

`renderViewSvg` draws the map as the canvas without a selection (`processMapSvg`): the stream's
name in the corner, the stage heads as arrows (the focus stage in the accent fill, its column
`accent-tint`), the bands in `lane-capability` with their chips, the department rows with the
tinted lane head (`surface-subtle`, a divider) and the stage columns alternating white and
`surface-subtle`, the heading rows and a `titled` row's heading in white, „Nicht zugeordnet“ with
„ohne Abschnitt“, the cards with their name lines and a card's hint count tag („1 Hinweis“), the
findings' badges; no lines. The legend's hint entry is an info-card sample.
`c4visual export process-map` draws the first stream for every department (#235 adds the stream
and the area, a golden file and the reference page).

## Tests

`test/process-map.test.ts`: the derivation on a small workspace (a sub-department, both bands,
„Nicht zugeordnet“, a process only on another stream, a hint), the relations and badges, each
audience, area, stream, hints and stage focus, refused requests, the empty map, layout
determinism and boxes, a small change moving little, the export and the golden example.
