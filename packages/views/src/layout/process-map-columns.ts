import type {
  ViewBox,
  ViewEdge,
  ViewGraph,
  ViewGroup,
  ViewLabel,
  ViewNode,
  ViewPoint,
  ViewProcessMap,
  ViewProcessMapLane,
} from "../types";
import { simplified } from "./geometry";
import { type LabelText, labelWidth, textWidth } from "./sizes";

/**
 * The process map's layout (ADR-0043 §9): the stages of the value stream as columns under a row
 * of stage headers, a label column on the left, the rows (`ViewProcessMap.lanes`) one below the
 * other, the management band on top and the support band at the bottom. A pure arithmetic
 * layout, as the capability map's value-chain columns and the lineage diagram's lanes: no ELK,
 * and the same graph gives the same boxes (core invariant 2).
 *
 * - **Columns** are equally wide: the widest of `PROCESS_CARD_MIN_WIDTH` and every card's
 *   longest word, so a name breaks only at its spaces, at most `PROCESS_CARD_MAX_WIDTH`.
 * - **Department rows:** each card in its stage's column, the cards of one cell one below the
 *   other in key order; a row is as tall as its tallest cell.
 * - **Bands and „Nicht zugeordnet“:** their cards fill the columns left to right, then the next
 *   line, in key order.
 * - **Cards** wrap their names at spaces into at most `PROCESS_CARD_LINES` lines
 *   (`processCardRows`): the canvas and the export draw the same lines.
 * - **Lines** (follow-ups and hints, drawn for a selection): out of the card's right side into
 *   the target's left side when the target stands to the right, changing height in the gap after
 *   the source; straight down or up within a column; else out of the left side.
 */

/** The drawing's padding on every side, as the other views'. */
export const PROCESS_MAP_PADDING = 24;
/** The stage headers' row, the arrow-shaped column heads. */
export const PROCESS_MAP_HEADER_HEIGHT = 40;
/** Between the headers and the first row. */
const HEADER_GAP = 12;
/** The label column's narrowest width, as the design's. */
export const PROCESS_MAP_LABEL_MIN_WIDTH = 140;
/** The label column's widest width: a longer department name is cut with an ellipsis. */
export const PROCESS_MAP_LABEL_MAX_WIDTH = 220;
/** The row label: 13px semibold, `LABEL_INSET` from the row's left edge, deeper rows indented. */
export const PROCESS_MAP_LABEL_SIZE = 13;
export const PROCESS_MAP_LABEL_INSET = 10;
/** The line under a row's label („Teil von Vertrieb“, „ohne Abschnitt“): 11px regular. */
export const PROCESS_MAP_META_SIZE = 11;
/** A sub-department's label moves right by this per level. */
export const PROCESS_MAP_LABEL_INDENT = 12;
/** Between the label column and the first column. */
const LABEL_GAP = 10;
/** Between two columns, and between two cards of a cell. */
export const PROCESS_MAP_GAP = 8;
/** A row's padding above and below its cards. */
const LANE_INSET = 8;
/** The lowest row, so a label with its „Teil von …“ line fits. */
export const PROCESS_MAP_LANE_MIN_HEIGHT = 52;
/** A parent department's row without processes of its own: its name only. */
export const PROCESS_MAP_HEADER_LANE_HEIGHT = 36;
/** Between two rows; a sub-department sits closer to its parent. */
const LANE_GAP = 8;
const SUB_LANE_GAP = 3;
/** Between the department rows and a band or „Nicht zugeordnet“. */
const BAND_GAP = 10;

/** A process card: 12px semibold names on 15px lines, 8px padding (7px plus the border). */
export const PROCESS_CARD_SIZE = 12;
export const PROCESS_CARD_LINE_HEIGHT = 15;
export const PROCESS_CARD_PADDING_X = 8;
const PROCESS_CARD_PADDING_Y = 8;
export const PROCESS_CARD_MIN_WIDTH = 108;
export const PROCESS_CARD_MAX_WIDTH = 180;
export const PROCESS_CARD_MIN_HEIGHT = 36;
/** The most lines a card's name takes; the canvas and the export clamp there. */
export const PROCESS_CARD_LINES = 3;

export interface ProcessMapLayoutOptions {
  readonly labelText?: LabelText;
}

/**
 * A card's name broken into lines `width` px wide at its spaces, as many words on a line as fit
 * (`textWidth` at 12px semibold, never below the drawn width), a longer word on a line of its
 * own. The export draws the first `PROCESS_CARD_LINES`; the canvas breaks the name the same way.
 */
export function processCardRows(name: string, width: number): string[] {
  const space = textWidth(" ", PROCESS_CARD_SIZE);
  const rows: string[] = [];
  let line = 0;
  for (const word of name.split(" ").filter((part) => part !== "")) {
    const length = textWidth(word, PROCESS_CARD_SIZE);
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

/** A card's height for its name in a column `width` px wide. */
export function processCardHeight(name: string, width: number): number {
  const lines = Math.min(
    PROCESS_CARD_LINES,
    processCardRows(name, width - 2 * PROCESS_CARD_PADDING_X).length,
  );
  return Math.max(
    PROCESS_CARD_MIN_HEIGHT,
    2 * PROCESS_CARD_PADDING_Y + lines * PROCESS_CARD_LINE_HEIGHT,
  );
}

/** The width of a column: room for every card's longest word, within the bounds. */
export function processColumnWidth(names: readonly string[]): number {
  let widest = 0;
  for (const name of names)
    for (const word of name.split(" "))
      widest = Math.max(widest, Math.ceil(textWidth(word, PROCESS_CARD_SIZE)));
  return Math.min(
    PROCESS_CARD_MAX_WIDTH,
    Math.max(PROCESS_CARD_MIN_WIDTH, widest + 2 * PROCESS_CARD_PADDING_X + 2),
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
  const cardWidth = processColumnWidth(graph.nodes.map((node) => node.label));
  const groups = new Map(graph.groups.map((group) => [group.id, group]));
  const labelColumn = labelColumnWidth(map, groups, options.labelText);
  const columns = Math.max(1, map.stages.length);
  const columnX = (index: number) =>
    PROCESS_MAP_PADDING + labelColumn + LABEL_GAP + index * (cardWidth + PROCESS_MAP_GAP);
  const right = columnX(columns - 1) + cardWidth + PROCESS_MAP_GAP;
  const laneWidth = right - PROCESS_MAP_PADDING;

  const boxes = new Map<string, ViewBox>();
  for (const [index, stage] of map.stages.entries()) {
    boxes.set(`group:${stage}`, {
      x: columnX(index),
      y: PROCESS_MAP_PADDING,
      width: cardWidth,
      height: PROCESS_MAP_HEADER_HEIGHT,
    });
  }
  const cardsOf = new Map<string, ViewNode[]>();
  for (const node of graph.nodes) {
    const list = cardsOf.get(node.parent ?? "") ?? [];
    list.push(node);
    cardsOf.set(node.parent ?? "", list);
  }
  const height = (node: ViewNode) => processCardHeight(node.label, cardWidth);

  let top = PROCESS_MAP_PADDING + PROCESS_MAP_HEADER_HEIGHT + HEADER_GAP;
  let previous: ViewProcessMapLane | undefined;
  for (const lane of map.lanes) {
    if (previous !== undefined)
      top +=
        previous.kind !== lane.kind
          ? BAND_GAP
          : lane.depth > 0 && lane.partOf !== undefined
            ? SUB_LANE_GAP
            : LANE_GAP;
    previous = lane;
    const cards = cardsOf.get(lane.group) ?? [];
    let bottom = top + LANE_INSET;
    if (lane.kind === "department") {
      // Each cell: its cards one below the other.
      const cells = new Map<number, number>();
      for (const node of cards) {
        const column = map.columns[node.id] ?? 0;
        const y = cells.get(column) ?? top + LANE_INSET;
        const h = height(node);
        boxes.set(node.id, { x: columnX(column), y, width: cardWidth, height: h });
        cells.set(column, y + h + PROCESS_MAP_GAP);
        bottom = Math.max(bottom, y + h);
      }
    } else {
      // A band: the cards fill the columns, then the next line.
      let y = top + LANE_INSET;
      for (let start = 0; start < cards.length; start += columns) {
        const line = cards.slice(start, start + columns);
        let tallest = 0;
        for (const [index, node] of line.entries()) {
          const h = height(node);
          boxes.set(node.id, { x: columnX(index), y, width: cardWidth, height: h });
          tallest = Math.max(tallest, h);
        }
        bottom = y + tallest;
        y += tallest + PROCESS_MAP_GAP;
      }
    }
    // A parent drawn only for its sub-departments is a header row: its name, no cards.
    const header = lane.kind === "department" && cards.length === 0 && lane.partOf === undefined;
    const laneHeight = header
      ? PROCESS_MAP_HEADER_LANE_HEIGHT
      : Math.max(PROCESS_MAP_LANE_MIN_HEIGHT, bottom + LANE_INSET - top);
    boxes.set(lane.group, { x: PROCESS_MAP_PADDING, y: top, width: laneWidth, height: laneHeight });
    top += laneHeight;
  }
  const width = right + PROCESS_MAP_PADDING;
  const totalHeight = top + PROCESS_MAP_PADDING;

  const nodes = graph.nodes.map((node) => withBox(node, boxes));
  const laidGroups = graph.groups.map((group) => withBox(group, boxes));
  const edges = graph.edges.map((edge): ViewEdge => {
    const source = boxes.get(edge.source);
    const target = boxes.get(edge.target);
    if (source === undefined || target === undefined) return edge;
    return { ...edge, layout: { points: route(source, target) } };
  });
  return { ...graph, nodes, groups: laidGroups, edges, layout: { width, height: totalHeight } };
}

/** The label column: room for the widest row label at its indent, within the bounds. */
function labelColumnWidth(
  map: ViewProcessMap,
  groups: ReadonlyMap<string, ViewGroup>,
  labelText: LabelText | undefined,
): number {
  let widest = PROCESS_MAP_LABEL_MIN_WIDTH;
  for (const lane of map.lanes) {
    const group = groups.get(lane.group);
    if (group === undefined) continue;
    const name = labelWidth(group.label, PROCESS_MAP_LABEL_SIZE, 24, labelText);
    // The line under the name: „Teil von …“ or „ohne Abschnitt“ (11px regular).
    const meta: ViewLabel | undefined =
      lane.partOf !== undefined
        ? {
            key: "views.processMap.partOf",
            params: { department: map.refs[lane.partOf]?.name ?? lane.partOf },
          }
        : lane.kind === "unplaced"
          ? { key: "views.processMap.unplacedMeta" }
          : undefined;
    // Without the texts, a nominal length: „Teil von “ and the parent's name, or 16 letters.
    const nominal =
      lane.partOf === undefined ? 16 : 9 + (map.refs[lane.partOf]?.name ?? lane.partOf).length;
    const below =
      meta === undefined ? 0 : labelWidth(meta, PROCESS_MAP_META_SIZE, nominal, labelText);
    widest = Math.max(
      widest,
      Math.ceil(
        2 * PROCESS_MAP_LABEL_INSET + lane.depth * PROCESS_MAP_LABEL_INDENT + Math.max(name, below),
      ),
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

/** The line between two cards: right to left, within a column, or back to the left. */
function route(a: ViewBox, b: ViewBox): ViewPoint[] {
  const ay = a.y + a.height / 2;
  const by = b.y + b.height / 2;
  let points: ViewPoint[];
  if (b.x > a.x + a.width / 2) {
    const x = a.x + a.width + PROCESS_MAP_GAP / 2;
    points = [
      { x: a.x + a.width, y: ay },
      { x, y: ay },
      { x, y: by },
      { x: b.x, y: by },
    ];
  } else if (Math.abs(b.x - a.x) < 1) {
    const x = a.x + a.width / 2;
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
    const x = a.x - PROCESS_MAP_GAP / 2;
    points = [
      { x: a.x, y: ay },
      { x, y: ay },
      { x, y: by },
      { x: b.x + b.width, y: by },
    ];
  }
  return simplified(points.map((point) => ({ x: Math.round(point.x), y: Math.round(point.y) })));
}
