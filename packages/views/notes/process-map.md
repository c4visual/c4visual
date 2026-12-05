# Process map

Read before changing `src/process-map/`, `src/layout/process-map-columns.ts`, the view type
`processMap`, the edge kinds `followUp` and `handOffHint`, the group kinds `valueStage`,
`managementBand`, `supportBand`, `unplaced` or `ViewGraph.processMap`.

The decision is [ADR-0043](../../../docs/adr/0043-value-streams-and-process-hand-offs.md) §9;
the approved design is the owner's canvas „Prozesslandkarte – Feinschliff“ (2026-12-05). This
package derives the map, lays it out and exports its SVG; the Prozesse page, the selection and
its highlighting are apps/web's and diagram-ui's (#232).

## What `deriveProcessMap` draws

`ProcessMapRequest { type: "processMap", valueStream?, area?, stage?, hints? }`. From
`processHandOffs` and `valueStreamsInOrder` of `packages/model`, never recomputed:

- **Columns:** the stages of the value stream (default the first in `valueStreamsInOrder`) in
  their order, one `valueStage` group each (`group:<stage key>`), `ViewProcessMap.stages`.
- **Department rows:** every department with a core process (`isCoreProcess`) placed on the
  stream, and the departments above it (`partOf`) inside the area, each a `department` group
  (`group:<org key>`). A parent comes before its sub-departments; siblings by the first column
  their processes (or their sub-departments') stand in, then by key, so the rows run with the
  stream. `ViewProcessMap.lanes` lists them with `depth` and `partOf` (the drawn parent).
- **Cards:** one `process` node per process (`id` and `element` the process key), `parent` its
  row; a card in a department row has its column in `ViewProcessMap.columns`. Cards of a cell
  in key order.
- **Bands:** management processes above (`group:managementBand`), support processes below
  (`group:supportBand`), drawn also when empty (the design frames every map with them; the
  canvas and the export then say „noch keine eingetragen“); core processes placed on **no** value stream in the row „Nicht
  zugeordnet“ (`group:unplaced`, C4V-VS-006's processes). A process placed only on another
  value stream belongs to that map, not to this one's bands.
- **Area:** a department and every department below it (`partOf`, transitively); it filters
  rows, bands and „Nicht zugeordnet“. A sub-department chosen alone stands at depth 0.
- **Stage focus:** the cards in that column and the stage are `focus`, every other card,
  stage and band `context` (drawn faded).
- **Relations:** `ViewProcessMap.relations` per drawn process: `predecessors`, `followUps`
  (drawn or not) and, where hints are shown, its hints to processes placed on the same stream.
  `followUp` edges and `handOffHint` edges (`details.carries` the data) join drawn cards only.
  `departments` and `refs` name every process the relations name, for the selection panel.
- **Audiences:** Management names only: no hints (`hints` ignored), no `counts`. Key users and
  Experts: `counts` (stages, the cards of department rows and „Nicht zugeordnet“, the
  departments with a card, drawn hints) and hints unless `hints: false`. Experts get `details.id` (the process id).
- **Findings:** only the `C4V-VS-*` codes, as badges on the process or stage they are at.
- **Legend:** the card kind, the hint (`edge:handOffHint`, a card sample) where hints are drawn,
  focus and context, the severities; no follow-up line (lines show for a selection only).
- **Requests refused** (`ViewRequestError`): an unknown stream, area or stage
  (`focusNotFound`); a stream that is no value stream, an area that is no department, a stage of
  another stream (`focusKind`). A workspace without a value stream gives an empty graph
  (`processMap.valueStream` absent), which lays out as 0 × 0.

## Layout (`process-map-columns.ts`)

Arithmetic, no ELK (as the capability map's columns and the lineage lanes), with the design's
measurements: a label column (13px semibold labels, at least 140px, at most 220px, indented
12px per level), the stage headers' row (40px), equally wide columns (`processColumnWidth`:
at least 108px, room for every card's longest word, at most 180px) 8px apart, rows 8px apart
(a sub-department 3px under its parent, 10px between kinds of rows), each at least 52px and as
tall as its tallest cell; a parent drawn only for its sub-departments is a 36px header row. Cards wrap their names at spaces (`processCardRows`, 12px semibold on
15px lines, at most three lines, at least 36px high). Bands fill the columns left to right.
Lines (for the selection) leave the right side into the left side of a card further right,
changing height in the gap after the source, run straight within a column, else leave the left
side. The constants the canvas needs are exported (`PROCESS_CARD_*`, `PROCESS_MAP_*`): change
diagram-ui's side with them.

## Export

`renderViewSvg` draws the map as the canvas without a selection (`processMapSvg`): the stage
headers as arrows (the focus stage in the accent fill), the rows with their labels and the „Teil
von …“ and „ohne Abschnitt“ lines, the cards with their name lines and a card's hint count
tag („1 Hinweis“), the findings' badges; no lines. The legend's hint entry is an info-card
sample. `c4visual export process-map` draws the first stream for every department (#235 adds
the stream and the area, a golden file and the reference page).

## Tests

`test/process-map.test.ts`: the derivation on a small workspace (a sub-department, both bands,
„Nicht zugeordnet“, a process only on another stream, a hint), the relations and badges, each
audience, area, stream, hints and stage focus, refused requests, the empty map, layout
determinism and boxes, a small change moving little, the export and the golden example.
