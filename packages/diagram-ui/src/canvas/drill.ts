/**
 * Semantic zoom: opening an item (`onOpen`: double click, Enter on the selection) usually
 * gives the canvas a new graph, the next landscape level. Without help the viewport jumps to the
 * new graph's fit. With it the new graph starts where the opened item was drawn, its focus element
 * (the department group of L1, the system of L2) in the opened item's place and size, and the
 * viewport animates from there to the new graph's start view (`useFitView`), unless the user
 * prefers reduced motion. Keyboard focus then lands on the new focus element.
 *
 * The canvas remembers the open (`openedItem`); the next graph that arrives within `DRILL_WAIT`
 * answers it. An open that leads elsewhere (another page) or to nothing is forgotten after that,
 * or as soon as the user presses a pointer or a key outside the canvas (`ViewCanvas`).
 */
import type { ElementKey } from "@c4visual/model";
import { itemElement, type ViewBox, type ViewGraph } from "@c4visual/views";
import type { Viewport } from "@xyflow/react";

/** How long the viewport moves from the opened item to the new graph, in ms. */
export const DRILL_DURATION = 400;

/**
 * How long an open waits for its new graph, in ms: the view worker derives and lays out the next
 * level in that time. A new graph after it (a grouping switch, say) is not a drill-down.
 */
export const DRILL_WAIT = 10_000;

/** An item the user opened, on the graph it was drawn on. */
export interface DrillOpen {
  /** The graph the item was opened on; the drill-down answers the next other graph. */
  readonly graph: ViewGraph;
  readonly id: string;
  /** The item's laid-out box on `graph`; without one the new graph is just fitted. */
  readonly box?: ViewBox;
  /** The element the item shows, to find it again on the new graph. */
  readonly element?: ElementKey;
  /** When it was opened (`performance.now()`). */
  readonly at: number;
}

/** The item `id` of `graph`, opened at `at`. */
export function openedItem(graph: ViewGraph, id: string, at: number): DrillOpen {
  const item =
    graph.nodes.find((node) => node.id === id) ?? graph.groups.find((group) => group.id === id);
  const element = itemElement(graph, id);
  return {
    graph,
    id,
    ...(item?.layout === undefined ? {} : { box: item.layout }),
    ...(element === undefined ? {} : { element }),
    at,
  };
}

/** Whether `open` still waits for its graph at `now`, and `graph` is another one than its own. */
export function answers(open: DrillOpen | undefined, graph: ViewGraph, now: number): boolean {
  return open !== undefined && open.graph !== graph && now - open.at < DRILL_WAIT;
}

/** An item of the new graph that the drill-down starts from and focuses. */
export interface DrillFocus {
  readonly id: string;
  readonly box?: ViewBox;
}

/**
 * The item of `graph` a drill-down lands on: its focus element (`emphasis: "focus"`, a node before
 * a group), else the item that shows the opened `element`. `undefined` when there is neither.
 */
export function drillFocus(graph: ViewGraph, element?: ElementKey): DrillFocus | undefined {
  const items = [...graph.nodes, ...graph.groups];
  const item =
    items.find((candidate) => candidate.emphasis === "focus") ??
    (element === undefined
      ? undefined
      : items.find(
          (candidate) =>
            candidate.element === element &&
            !("summary" in candidate && candidate.summary !== undefined),
        ));
  if (item === undefined) return undefined;
  return item.layout === undefined ? { id: item.id } : { id: item.id, box: item.layout };
}

/** `box` (graph coordinates) as the viewport draws it, in the coordinates of the diagram area. */
export function screenBox(box: ViewBox, viewport: Viewport): ViewBox {
  return {
    x: box.x * viewport.zoom + viewport.x,
    y: box.y * viewport.zoom + viewport.y,
    width: box.width * viewport.zoom,
    height: box.height * viewport.zoom,
  };
}

/**
 * The viewport that draws `box` (graph coordinates of the new graph) inside `rect` (where the
 * opened item was, in area coordinates), as large as fits and centred on it; the zoom stays
 * within `minZoom` and `maxZoom`.
 */
export function drillFromViewport(
  rect: ViewBox,
  box: ViewBox,
  minZoom: number,
  maxZoom: number,
): Viewport {
  const scale = Math.min(
    box.width > 0 ? rect.width / box.width : maxZoom,
    box.height > 0 ? rect.height / box.height : maxZoom,
  );
  const zoom = Math.min(Math.max(scale, minZoom), maxZoom);
  return {
    x: rect.x + rect.width / 2 - (box.x + box.width / 2) * zoom,
    y: rect.y + rect.height / 2 - (box.y + box.height / 2) * zoom,
    zoom,
  };
}

/**
 * Whether the drill-down should move: not when the user prefers reduced motion, and not where
 * there is no `matchMedia` to ask (bare jsdom), so the viewport goes straight to the new fit there.
 */
export function animatesDrill(view: Window | undefined = globalThis.window): boolean {
  if (view === undefined || typeof view.matchMedia !== "function") return false;
  return !view.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
