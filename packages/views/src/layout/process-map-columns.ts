import type {
  ViewBox,
  ViewEdge,
  ViewGraph,
  ViewGroup,
  ViewNode,
  ViewPoint,
  ViewProcessMap,
  ViewProcessMapGrid,
} from "../types";
import { simplified } from "./geometry";
import { type LabelText, labelWidth, textWidth } from "./sizes";

/**
 * The process map's layout (ADR-0043 §9; the approved design „Prozesslandkarte · Matrix“): one
 * grid. On top a header row, its left corner kept for the value stream picker, the stages as
 * arrow-shaped column heads; below it the rows (`ViewProcessMap.lanes`) one under the other, with
 * no gap: the management band, the department rows, „Nicht zugeordnet“ and the support band. A
 * label column on the left, then one column per stage. A pure arithmetic layout, as the
 * capability map's value-chain columns and the lineage diagram's lanes: no ELK, and the same
 * graph gives the same boxes (core invariant 2). The drawing has no padding: the canvas shows it
 * edge to edge in the page's card.
 *
 * - **Columns** are equally wide: a card (the widest of `PROCESS_CARD_MIN_WIDTH` and every card's
 *   longest word, so a name breaks only at its spaces, at most `PROCESS_CARD_MAX_WIDTH`) and
 *   `PROCESS_MAP_CARD_INSET` on each side. Given the canvas's `width`, a map narrower than it
 *   widens its columns (and cards) to fill it: the grid fills the card, no gutter beside it.
 * - **The label column** fits the widest row name at its indent and the corner's value stream
 *   picker with the longest stream name, within `PROCESS_MAP_LABEL_MIN_WIDTH` and
 *   `PROCESS_MAP_LABEL_MAX_WIDTH`.
 * - **Department rows:** each card in its stage's column, the cards of one cell one below the
 *   other in key order; a row is as tall as its tallest cell. A parent department without
 *   processes of its own is a slim heading row; a top-level parent with processes of its own
 *   opens its row with that heading strip (`titled`), its own processes below it. Every sub-department sits at one indent, however
 *   deep (the design: a process map shows no sub-sub-departments).
 * - **„Nicht zugeordnet“:** its cards fill the columns left to right, then the next line.
 * - **The bands:** management and support processes belong to no stage, so they are chips at
 *   their own width, flowing from the first column to the right edge, then the next line.
 * - **Cards** wrap their names at spaces into at most `PROCESS_CARD_LINES` lines
 *   (`processCardRows`): the canvas and the export draw the same lines.
 * - **Lines** (follow-ups and hints, drawn for a selection): out of the card's right side along
 *   its row, then into the target from above or below, `PROCESS_MAP_LINE_ENTRY` from its left
 *   edge (clear of the tags on the right); straight across between cards at the same height;
 *   on the left side within a column; back to the left out of the card's left side.
 */

/** The drawing's padding: none, the grid fills the page's card. */
export const PROCESS_MAP_PADDING = 0;
/** The header row: the corner with the value stream picker and the stage heads. */
export const PROCESS_MAP_HEADER_HEIGHT = 44;
/** A stage head (an arrow) in the header row: its top and height. */
export const PROCESS_MAP_STAGE_TOP = 6;
export const PROCESS_MAP_STAGE_HEIGHT = 32;
/**
 * The room a stage's badge needs above its arrow: the header row grows by it, and the badge
 * (18px) overlaps the arrow's top edge by 4px, clear of the stage's name.
 */
export const PROCESS_MAP_STAGE_BADGE_ROOM = 14;
/** How far a stage head's point reaches into the next column, past its notch. */
export const PROCESS_MAP_STAGE_POINT = 6;
/** The label column's narrowest width, as the design's; a longer name widens it. */
export const PROCESS_MAP_LABEL_MIN_WIDTH = 164;
/** The label column's widest width: a longer name is cut with an ellipsis. */
export const PROCESS_MAP_LABEL_MAX_WIDTH = 280;
/**
 * The corner's value stream picker around its text: 8px inside on the left, the select's arrow
 * and its room on the right (28px), the corner's 8px on each side and the select's border.
 */
const PICKER_CHROME = 8 + 28 + 16 + 2;
/** The picker's text: 13px semibold. */
const PICKER_SIZE = 13;
/** A row's name: 12.5px, `LABEL_INSET` from the left edge, a sub-department one indent more. */
export const PROCESS_MAP_LABEL_SIZE = 12.5;
export const PROCESS_MAP_LABEL_INSET = 14;
export const PROCESS_MAP_LABEL_INDENT = 14;
/** Room right of a row's name, before the column divider. */
const LABEL_END = 8;
/** A department row's name stands this far below the row's top: level with a card's first line. */
export const PROCESS_MAP_LABEL_TOP = 20;
/** The line under „Nicht zugeordnet“ („ohne Abschnitt“), and an empty band's: 12px regular. */
export const PROCESS_MAP_META_SIZE = 12;
/** A card's distance from its column's edges; two cards side by side stand twice that apart. */
export const PROCESS_MAP_CARD_INSET = 5;
/** Between two cards of a cell (room for a tag on the lower one's edge). */
export const PROCESS_MAP_GAP = 10;
/** A row's padding above and below its cards. */
const LANE_INSET = 12;
/** The lowest department row and „Nicht zugeordnet“. */
export const PROCESS_MAP_LANE_MIN_HEIGHT = 58;
/** A heading row: a parent department without processes of its own, its name only. */
export const PROCESS_MAP_HEADING_HEIGHT = 30;
/** The lowest band: one line of chips. */
export const PROCESS_MAP_BAND_MIN_HEIGHT = 52;
/** Where a line enters its target card from above or below, from the card's left edge. */
export const PROCESS_MAP_LINE_ENTRY = 16;

/** A process card: 11.5px semibold names on 15px lines, 8px from the sides (7px plus the border). */
export const PROCESS_CARD_SIZE = 11.5;
export const PROCESS_CARD_LINE_HEIGHT = 15;
export const PROCESS_CARD_PADDING_X = 8;
/** A card's height: this plus `PROCESS_CARD_LINE_STEP` per line (34px for one, 48px for two). */
const PROCESS_CARD_BASE = 20;
const PROCESS_CARD_LINE_STEP = 14;
export const PROCESS_CARD_MIN_WIDTH = 114;
export const PROCESS_CARD_MAX_WIDTH = 180;
/** The most lines a card's name takes; the canvas and the export clamp there. */
export const PROCESS_CARD_LINES = 3;

/** A band's chip: 12.5px names, 10px from the sides, 30px high, 8px apart. */
export const PROCESS_CHIP_SIZE = 12.5;
export const PROCESS_CHIP_PADDING_X = 10;
export const PROCESS_CHIP_HEIGHT = 30;
const PROCESS_CHIP_GAP = 8;
/** The longest chip: a longer name is cut with an ellipsis. */
const PROCESS_CHIP_MAX_WIDTH = 320;

/**
 * Room for the text as a browser draws it: `textWidth` measures IBM Plex's advances, which the
 * canvas keeps at every zoom (`text-rendering: geometricPrecision` in diagram-ui's
 * view-canvas.css, #255). A few pixels more cover a browser's own rounding: every width the map
 * sizes from its text (a chip, a row name, the picker, a card's longest word and its lines) counts
 * it this much wider, so no name is cut where it fits.
 */
const TEXT_SLACK = 1.03;

/** `textWidth` with `TEXT_SLACK`: the room the map gives a text. */
function roomFor(text: string, size: number): number {
  return textWidth(text, size) * TEXT_SLACK;
}

export interface ProcessMapLayoutOptions {
  readonly labelText?: LabelText;
  /** The canvas's width at zoom 1: a narrower map widens its columns to fill it. */
  readonly width?: number;
}

/**
 * A card's name broken into lines `width` px wide at its spaces, as many words on a line as fit
 * (`textWidth` at the card's size, semibold), a longer word on a line of its own. The export
 * draws the first `PROCESS_CARD_LINES`; the canvas breaks the name the same way.
 */
export function processCardRows(name: string, width: number): string[] {
  const space = roomFor(" ", PROCESS_CARD_SIZE);
  const rows: string[] = [];
  let line = 0;
  for (const word of name.split(" ").filter((part) => part !== "")) {
    const length = roomFor(word, PROCESS_CARD_SIZE);
    if (rows.length > 0 && line + space + length <= width) {
      rows[rows.length - 1] += ` ${word}`;
      line += space + length;
    } else {
      rows.push(word);
      line = length;
    }
  }
  return rows.length === 0 ? [name] : rows;
}

/** A card's height for its name on a card `width` px wide. */
export function processCardHeight(name: string, width: number): number {
  const lines = Math.min(
    PROCESS_CARD_LINES,
    processCardRows(name, width - 2 * PROCESS_CARD_PADDING_X).length,
  );
  return PROCESS_CARD_BASE + lines * PROCESS_CARD_LINE_STEP;
}

/** A card's width: room for every card's longest word, within the bounds. */
export function processColumnWidth(names: readonly string[]): number {
  let widest = 0;
  for (const name of names)
    for (const word of name.split(" "))
      widest = Math.max(widest, Math.ceil(roomFor(word, PROCESS_CARD_SIZE)));
  return Math.min(
    PROCESS_CARD_MAX_WIDTH,
    Math.max(PROCESS_CARD_MIN_WIDTH, widest + 2 * PROCESS_CARD_PADDING_X),
  );
}

/** A band chip's width for its name. */
export function processChipWidth(name: string): number {
  return Math.min(
    PROCESS_CHIP_MAX_WIDTH,
    Math.ceil(roomFor(name, PROCESS_CHIP_SIZE)) + 2 * PROCESS_CHIP_PADDING_X + 2,
  );
}

/** The laid-out process map (`layoutView` of a `processMap`). */
export function layoutProcessMap(
  graph: ViewGraph,
  options: ProcessMapLayoutOptions = {},
): ViewGraph {
  const map = graph.processMap;
  // A workspace without a value stream: nothing to place.
  if (map?.valueStream === undefined) return { ...graph, layout: { width: 0, height: 0 } };
  const cardWidth = processColumnWidth(
    graph.nodes.filter((node) => !isBand(map, node.parent)).map((node) => node.label),
  );
  const groups = new Map(graph.groups.map((group) => [group.id, group]));
  const label = labelColumnWidth(map, groups, options.labelText);
  const columns = Math.max(1, map.stages.length);
  // The columns fill the canvas when the map is narrower than it (whole pixels, the rest of the
  // division left over at the right edge is less than one px per column).
  const natural = cardWidth + 2 * PROCESS_MAP_CARD_INSET;
  const fill =
    options.width === undefined
      ? 0
      : Math.floor((options.width - 2 * PROCESS_MAP_PADDING - label) / columns);
  const columnWidth = Math.max(natural, fill);
  const wideCard = columnWidth - 2 * PROCESS_MAP_CARD_INSET;
  const columnX = (index: number) => PROCESS_MAP_PADDING + label + index * columnWidth;
  const cardX = (index: number) => columnX(index) + PROCESS_MAP_CARD_INSET;
  const right = columnX(columns);
  const width = right + PROCESS_MAP_PADDING;
  // A stage with a badge (a finding): the badge sits on its arrow's top edge, so the header row
  // grows and the arrows move down by its room; without one the drawing starts at the arrows.
  const stageGroups = new Set(map.stages.map((stage) => `group:${stage}`));
  const badged = graph.badges.some((badge) => stageGroups.has(badge.target));
  const room = badged ? PROCESS_MAP_STAGE_BADGE_ROOM : 0;
  const header = PROCESS_MAP_HEADER_HEIGHT + room;
  const grid: ViewProcessMapGrid = {
    labelWidth: label,
    stageTop: PROCESS_MAP_STAGE_TOP + room,
    columns: Array.from({ length: columns }, (_, index) => ({
      x: columnX(index),
      width: columnWidth,
    })),
  };

  const boxes = new Map<string, ViewBox>();
  for (const [index, stage] of map.stages.entries()) {
    boxes.set(`group:${stage}`, {
      x: columnX(index),
      y: PROCESS_MAP_PADDING,
      width: columnWidth,
      height: header,
    });
  }
  const cardsOf = new Map<string, ViewNode[]>();
  for (const node of graph.nodes) {
    const list = cardsOf.get(node.parent ?? "") ?? [];
    list.push(node);
    cardsOf.set(node.parent ?? "", list);
  }
  const height = (node: ViewNode) => processCardHeight(node.label, wideCard);

  let top = PROCESS_MAP_PADDING + header;
  for (const lane of map.lanes) {
    const cards = cardsOf.get(lane.group) ?? [];
    let laneHeight: number;
    if (lane.heading === true) {
      laneHeight = PROCESS_MAP_HEADING_HEIGHT;
    } else if (lane.kind === "department") {
      // A titled row opens with the group's heading strip; its cards stand below it.
      const head = lane.titled === true ? PROCESS_MAP_HEADING_HEIGHT : 0;
      const body = top + head;
      // Each cell: its cards one below the other.
      const cells = new Map<number, number>();
      let bottom = body + LANE_INSET;
      for (const node of cards) {
        const column = map.columns[node.id] ?? 0;
        const y = cells.get(column) ?? body + LANE_INSET;
        const h = height(node);
        boxes.set(node.id, { x: cardX(column), y, width: wideCard, height: h });
        cells.set(column, y + h + PROCESS_MAP_GAP);
        bottom = Math.max(bottom, y + h);
      }
      laneHeight = head + Math.max(PROCESS_MAP_LANE_MIN_HEIGHT, bottom + LANE_INSET - body);
    } else if (lane.kind === "unplaced") {
      // The cards fill the columns, then the next line; one line stands in the row's middle.
      const lines: ViewNode[][] = [];
      for (let start = 0; start < cards.length; start += columns)
        lines.push(cards.slice(start, start + columns));
      const tallest = lines.map((line) => Math.max(0, ...line.map(height)));
      const content =
        tallest.reduce((sum, h) => sum + h, 0) + Math.max(0, lines.length - 1) * PROCESS_MAP_GAP;
      laneHeight = Math.max(PROCESS_MAP_LANE_MIN_HEIGHT, content + 2 * LANE_INSET);
      let y = top + (laneHeight - content) / 2;
      for (const [row, line] of lines.entries()) {
        for (const [index, node] of line.entries()) {
          const h = height(node);
          boxes.set(node.id, { x: cardX(index), y, width: wideCard, height: h });
        }
        y += (tallest[row] ?? 0) + PROCESS_MAP_GAP;
      }
    } else {
      // A band: chips at their own width from the first column on, then the next line.
      const start = cardX(0);
      const end = right - PROCESS_MAP_CARD_INSET;
      const placed: { node: ViewNode; x: number; line: number; width: number }[] = [];
      let x = start;
      let line = 0;
      for (const node of cards) {
        const chip = processChipWidth(node.label);
        if (x > start && x + chip > end) {
          x = start;
          line += 1;
        }
        placed.push({ node, x, line, width: Math.min(chip, end - start) });
        x += chip + PROCESS_CHIP_GAP;
      }
      const lines = placed.length === 0 ? 1 : line + 1;
      const content = lines * PROCESS_CHIP_HEIGHT + (lines - 1) * PROCESS_CHIP_GAP;
      laneHeight = Math.max(PROCESS_MAP_BAND_MIN_HEIGHT, content + 2 * 11);
      const first = top + (laneHeight - content) / 2;
      for (const chip of placed) {
        boxes.set(chip.node.id, {
          x: chip.x,
          y: first + chip.line * (PROCESS_CHIP_HEIGHT + PROCESS_CHIP_GAP),
          width: chip.width,
          height: PROCESS_CHIP_HEIGHT,
        });
      }
    }
    boxes.set(lane.group, { x: PROCESS_MAP_PADDING, y: top, width: right, height: laneHeight });
    top += laneHeight;
  }
  const totalHeight = top + PROCESS_MAP_PADDING;

  const nodes = graph.nodes.map((node) => withBox(node, boxes));
  const laidGroups = graph.groups.map((group) => withBox(group, boxes));
  const edges = graph.edges.map((edge): ViewEdge => {
    const source = boxes.get(edge.source);
    const target = boxes.get(edge.target);
    if (source === undefined || target === undefined) return edge;
    const others = graph.nodes.flatMap((node) => {
      const box = boxes.get(node.id);
      return box === undefined || node.id === edge.source || node.id === edge.target ? [] : [box];
    });
    return { ...edge, layout: { points: route(source, target, others) } };
  });
  return {
    ...graph,
    nodes,
    groups: laidGroups,
    edges,
    processMap: { ...map, grid },
    layout: { width, height: totalHeight },
  };
}

function isBand(map: ViewProcessMap, group: string | undefined): boolean {
  const lane = map.lanes.find((entry) => entry.group === group);
  return lane?.kind === "managementBand" || lane?.kind === "supportBand";
}

/** The label column: room for the widest row name at its indent, within the bounds. */
function labelColumnWidth(
  map: ViewProcessMap,
  groups: ReadonlyMap<string, ViewGroup>,
  labelText: LabelText | undefined,
): number {
  let widest = PROCESS_MAP_LABEL_MIN_WIDTH;
  // The corner's picker shows the longest value stream name whole.
  for (const key of map.valueStreams) {
    const name = map.refs[key]?.name ?? key;
    const text = labelText === undefined ? name : labelText({ text: name });
    widest = Math.max(widest, Math.ceil(roomFor(text, PICKER_SIZE) + PICKER_CHROME));
  }
  for (const lane of map.lanes) {
    const group = groups.get(lane.group);
    if (group === undefined) continue;
    const name = labelWidth(group.label, PROCESS_MAP_LABEL_SIZE, 24, labelText) * TEXT_SLACK;
    const below =
      lane.kind === "unplaced"
        ? labelWidth(
            { key: "views.processMap.unplacedMeta" },
            PROCESS_MAP_META_SIZE,
            16,
            labelText,
          ) * TEXT_SLACK
        : 0;
    const indent =
      lane.kind === "department" && (lane.depth > 0 || lane.titled === true)
        ? PROCESS_MAP_LABEL_INDENT
        : 0;
    widest = Math.max(
      widest,
      Math.ceil(PROCESS_MAP_LABEL_INSET + indent + Math.max(name, below) + LABEL_END),
    );
  }
  return Math.min(PROCESS_MAP_LABEL_MAX_WIDTH, widest);
}

function withBox<T extends { readonly id: string }>(
  item: T,
  boxes: ReadonlyMap<string, ViewBox>,
): T {
  const box = boxes.get(item.id);
  return box === undefined ? item : { ...item, layout: box };
}

/** Whether a polyline runs through a card (a box other than its ends, 1px kept clear). */
function blocked(points: readonly ViewPoint[], cards: readonly ViewBox[]): boolean {
  for (let index = 1; index < points.length; index++) {
    const from = points[index - 1] as ViewPoint;
    const to = points[index] as ViewPoint;
    const left = Math.min(from.x, to.x);
    const right = Math.max(from.x, to.x);
    const top = Math.min(from.y, to.y);
    const bottom = Math.max(from.y, to.y);
    for (const card of cards)
      if (
        right > card.x + 1 &&
        left < card.x + card.width - 1 &&
        bottom > card.y + 1 &&
        top < card.y + card.height - 1
      )
        return true;
  }
  return false;
}

/**
 * The line between two cards (see the module comment). A line to the right takes the first of
 * its routes that runs through no other card (`others`): along the source's row into the
 * target's top or bottom; down or up the source's column into the target's left side; through
 * the gap before the target's column. Between cards at the same height it runs straight across.
 */
function route(a: ViewBox, b: ViewBox, others: readonly ViewBox[] = []): ViewPoint[] {
  const ay = a.y + a.height / 2;
  const by = b.y + b.height / 2;
  let points: ViewPoint[];
  const straight = [
    { x: a.x + a.width, y: ay },
    { x: b.x, y: ay },
  ];
  if (b.x > a.x + a.width / 2 && Math.abs(by - ay) < 2 && !blocked(straight, others)) {
    points = straight;
  } else if (b.x > a.x + a.width / 2) {
    const down = by > ay;
    const entry = b.x + PROCESS_MAP_LINE_ENTRY;
    const column = a.x + PROCESS_MAP_LINE_ENTRY;
    const gap = b.x - PROCESS_MAP_CARD_INSET;
    const routes: ViewPoint[][] = [
      [
        { x: a.x + a.width, y: ay },
        { x: entry, y: ay },
        { x: entry, y: down ? b.y : b.y + b.height },
      ],
      [
        { x: column, y: down ? a.y + a.height : a.y },
        { x: column, y: by },
        { x: b.x, y: by },
      ],
      [
        { x: a.x + a.width, y: ay },
        { x: gap, y: ay },
        { x: gap, y: by },
        { x: b.x, y: by },
      ],
    ];
    points = routes.find((candidate) => !blocked(candidate, others)) ?? (routes[0] as ViewPoint[]);
  } else if (Math.abs(b.x - a.x) < 1) {
    const x = a.x + PROCESS_MAP_LINE_ENTRY;
    points =
      b.y > a.y
        ? [
            { x, y: a.y + a.height },
            { x, y: b.y },
          ]
        : [
            { x, y: a.y },
            { x, y: b.y + b.height },
          ];
  } else {
    const x = a.x - PROCESS_MAP_CARD_INSET;
    points = [
      { x: a.x, y: ay },
      { x, y: ay },
      { x, y: by },
      { x: b.x + b.width, y: by },
    ];
  }
  return simplified(points.map((point) => ({ x: Math.round(point.x), y: Math.round(point.y) })));
}
