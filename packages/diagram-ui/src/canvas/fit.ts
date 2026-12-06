/**
 * Fitting the diagram to its area: the box a fit shows (`viewBounds`), the viewports of a fit
 * (`fitViewport`, `startViewport`) and the hook that keeps the viewport fitted until the user
 * moves it (`useFitView`). React Flow's own `fitView` measures only the nodes, so edge routes
 * running outside them were cut off, and it zoomed small graphs beyond the design's type sizes.
 */
import type { ViewBox, ViewGraph } from "@c4visual/views";
import {
  getViewportForBounds,
  useReactFlow,
  useReactFlowStoreApi,
  type Viewport,
} from "@xyflow/react";
import { type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import {
  animatesDrill,
  answers,
  DRILL_DURATION,
  DRILL_WAIT,
  type DrillOpen,
  drillFocus,
  drillFromViewport,
  screenBox,
} from "./drill";
import { FALLBACK_SIZE } from "./to-flow";

/** Space around the fitted graph, as React Flow's fraction of the area. */
export const FIT_PADDING = 0.08;

/** A fit never zooms in beyond 1, so small graphs keep the design's type sizes. */
export const FIT_MAX_ZOOM = 1;

/**
 * How far a presented diagram ("Präsentieren", `ViewCanvasProps.fitMaxZoom`) may zoom in to fill
 * the screen (the collapsed ISA-95 overview, fitted at most at 1, would leave most of a
 * 1920 × 1080 screen empty). At 1.75 a card's 14px title reads at about 25px, still
 * a card and not a poster; React Flow's own limit is 2.
 */
export const PRESENT_FIT_MAX_ZOOM = 1.75;

/**
 * The zoom below which the card text gets hard to read: 14px titles render at 11.2px, 12px meta
 * lines at 9.6px. A canvas given it as `minFitZoom` starts no smaller and is panned instead.
 */
export const READABLE_ZOOM = 0.8;

/**
 * The box a fit shows, in graph coordinates: the laid-out size (`graph.layout`, from the origin)
 * and everything drawn on it, i.e. node and group boxes, edge routes and edge label boxes. Items
 * without layout count at the origin with the fallback size. `undefined` for an empty graph.
 */
export function viewBounds(graph: ViewGraph): ViewBox | undefined {
  const boxes: ViewBox[] = [];
  if (graph.layout !== undefined && graph.layout.width > 0 && graph.layout.height > 0) {
    boxes.push({ x: 0, y: 0, ...graph.layout });
  }
  for (const item of [...graph.groups, ...graph.nodes]) {
    boxes.push(item.layout ?? { x: 0, y: 0, ...FALLBACK_SIZE });
  }
  for (const edge of graph.edges) {
    for (const point of edge.layout?.points ?? []) boxes.push({ ...point, width: 0, height: 0 });
    if (edge.layout?.label !== undefined) boxes.push(edge.layout.label);
  }
  const [first, ...rest] = boxes;
  if (first === undefined) return undefined;
  let left = first.x;
  let top = first.y;
  let right = first.x + first.width;
  let bottom = first.y + first.height;
  for (const box of rest) {
    left = Math.min(left, box.x);
    top = Math.min(top, box.y);
    right = Math.max(right, box.x + box.width);
    bottom = Math.max(bottom, box.y + box.height);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * Where a fit puts a graph that needs less height than its area: at the top, after the fit's
 * padding (`"top"`, the default: the app sizes the canvas to the graph), or in the middle
 * (`"middle"`: a canvas that fills the screen, apps/web's "Präsentieren", whose floating bar sits
 * over the top of the canvas).
 */
export type FitAlign = "top" | "middle";

/**
 * The viewport that shows all of `bounds` in a `width` × `height` area, at most at `maxZoom`
 * (default 1): centred across, and from the top of the area down, after the fit's padding.
 * A graph that needs less height than the area leaves the room below it, never a blank band above
 * it; with `align` `"middle"` it is centred in both directions.
 */
export function fitViewport(
  bounds: ViewBox,
  width: number,
  height: number,
  minZoom: number,
  align: FitAlign = "top",
  maxZoom: number = FIT_MAX_ZOOM,
  fraction: number = FIT_PADDING,
): Viewport {
  // React Flow 13 reads a padding number as pixels: the fraction's inset per axis (as 12 did).
  const padding = { x: insetOf(width, fraction), y: insetOf(height, fraction) };
  const centred = getViewportForBounds(bounds, width, height, minZoom, maxZoom, padding);
  if (align === "middle") return centred;
  return { x: centred.x, y: topOf(bounds, height, centred.zoom, fraction), zoom: centred.zoom };
}

/** The viewport's `y` that puts the top of `bounds` at the top of the area, after the padding. */
function topOf(bounds: ViewBox, height: number, zoom: number, fraction = FIT_PADDING): number {
  return insetOf(height, fraction) - bounds.y * zoom;
}

/**
 * What a canvas starts with: the whole graph (`"whole"`, the default), or its whole width
 * (`"width"`, the capability map): a graph taller than the area at that zoom starts
 * at its top edge and is panned down to.
 */
export type FitFill = "whole" | "width";

/**
 * The width a fit shows of an area `size` px wide: the area without the fit's padding
 * (`FIT_PADDING`) on both sides. apps/web lays the capability map out for it.
 */
export function fitRoom(size: number, fraction: number = FIT_PADDING): number {
  return size - 2 * insetOf(size, fraction);
}

/**
 * The viewport a canvas starts with: the whole fit (`fitViewport`), unless that is smaller than
 * `minFitZoom`, or with `fill` `"width"` smaller than the zoom that shows the graph's whole width
 * (at most `maxZoom`). Then the zoom is the larger of both; the graph starts at its top edge
 * (after the fit's padding), is centred across where it fits and starts at its left edge where it
 * does not, and the rest is panned to. `from` (graph x coordinates, left to right; the lineage
 * diagram's lanes) moves that start right: to the first of them from which the rest of the
 * graph fits, else the last of them.
 */
export function startViewport(
  bounds: ViewBox,
  width: number,
  height: number,
  minZoom: number,
  minFitZoom = 0,
  align: FitAlign = "top",
  maxZoom: number = FIT_MAX_ZOOM,
  fill: FitFill = "whole",
  from: readonly number[] = [],
  fraction: number = FIT_PADDING,
): Viewport {
  const whole = fitViewport(bounds, width, height, minZoom, align, maxZoom, fraction);
  const across =
    fill === "width" && bounds.width > 0
      ? Math.min(maxZoom, fitRoom(width, fraction) / bounds.width)
      : 0;
  const zoom = Math.min(Math.max(minFitZoom, across), FIT_MAX_ZOOM);
  if (whole.zoom >= zoom) return whole;
  const inset = insetOf(width, fraction);
  const right = bounds.x + bounds.width;
  const start =
    from.find((x) => (right - x) * zoom + 2 * inset <= width) ?? from.at(-1) ?? bounds.x;
  const x =
    bounds.width * zoom + 2 * inset <= width
      ? (width - bounds.width * zoom) / 2 - bounds.x * zoom
      : inset - Math.max(bounds.x, start) * zoom;
  return { x, y: topOf(bounds, height, zoom, fraction), zoom };
}

/**
 * `viewport` moved by the smallest distance that puts `box` (graph coordinates) inside the
 * `width` × `height` area, the fit's padding kept; the zoom stays. A box larger than the area is
 * shown from its top or left edge.
 */
export function keepInView(
  viewport: Viewport,
  box: ViewBox,
  width: number,
  height: number,
  fraction: number = FIT_PADDING,
): Viewport {
  const axis = (offset: number, start: number, length: number, size: number) => {
    const inset = insetOf(size, fraction);
    const from = start * viewport.zoom + offset;
    const to = from + length * viewport.zoom;
    if (from < inset || to - from > size - 2 * inset) return offset + inset - from;
    if (to > size - inset) return offset - (to - (size - inset));
    return offset;
  };
  return {
    x: axis(viewport.x, box.x, box.width, width),
    y: axis(viewport.y, box.y, box.height, height),
    zoom: viewport.zoom,
  };
}

/**
 * `viewport` (a start that does not show the whole graph) moved, at the same zoom, so that `box`
 * (the selection) sits in the middle of the area along each axis the graph does not fit, as far as
 * the graph reaches (no blank beyond its edges, `clampToBounds`); an axis the graph fits keeps its
 * offset. The editor's preview starts a large context at its focus this way.
 */
export function centredOn(
  viewport: Viewport,
  bounds: ViewBox,
  box: ViewBox,
  width: number,
  height: number,
  fraction: number = FIT_PADDING,
): Viewport {
  const { zoom } = viewport;
  const axis = (
    offset: number,
    start: number,
    length: number,
    at: number,
    size: number,
    extent: number,
  ) =>
    length * zoom + 2 * insetOf(size, fraction) <= size
      ? offset
      : clampToBounds(size / 2 - (at + extent / 2) * zoom, start, length, size, zoom, fraction);
  return {
    x: axis(viewport.x, bounds.x, bounds.width, box.x, width, box.width),
    y: axis(viewport.y, bounds.y, bounds.height, box.y, height, box.height),
    zoom,
  };
}

/**
 * Where a selected line is drawn, for `centredOn`: its label's box, else the box of its route;
 * `undefined` for an id that is no line or a line without layout.
 */
export function edgeBox(graph: ViewGraph, id: string): ViewBox | undefined {
  const layout = graph.edges.find((edge) => edge.id === id)?.layout;
  if (layout?.label !== undefined) return layout.label;
  const [first, ...rest] = layout?.points ?? [];
  if (first === undefined) return undefined;
  let left = first.x;
  let top = first.y;
  let right = first.x;
  let bottom = first.y;
  for (const point of rest) {
    left = Math.min(left, point.x);
    top = Math.min(top, point.y);
    right = Math.max(right, point.x);
    bottom = Math.max(bottom, point.y);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * A group whose chevron was pressed (or whose collapsed band was clicked): where its top left
 * corner was drawn, in the area's coordinates, to keep it there on the graph that answers the
 * toggle (`anchoredViewport`). The next other graph within `DRILL_WAIT` that still draws the
 * group answers it (`answersToggle`).
 */
export interface GroupToggle {
  readonly graph: ViewGraph;
  readonly id: string;
  readonly screen: { readonly x: number; readonly y: number };
  /** When it was pressed (`performance.now()`). */
  readonly at: number;
}

/** The toggle of group `id` of `graph`, drawn at `viewport`; none for a group without layout. */
export function toggledGroup(
  graph: ViewGraph,
  id: string,
  viewport: Viewport,
  at: number,
): GroupToggle | undefined {
  const box = graph.groups.find((group) => group.id === id)?.layout;
  if (box === undefined) return undefined;
  const screen = { x: box.x * viewport.zoom + viewport.x, y: box.y * viewport.zoom + viewport.y };
  return { graph, id, screen, at };
}

/** The group's box on `graph` when `graph` answers `toggle` at `now`, else `undefined`. */
export function answersToggle(
  toggle: GroupToggle | undefined,
  graph: ViewGraph,
  now: number,
): ViewBox | undefined {
  if (toggle === undefined || toggle.graph === graph || now - toggle.at >= DRILL_WAIT) {
    return undefined;
  }
  return graph.groups.find((group) => group.id === toggle.id)?.layout;
}

/**
 * The viewport after a group was expanded or collapsed: at the zoom the new graph starts with
 * (`startViewport`: the whole graph, at most 1, no smaller than `minFitZoom`), the group's top left
 * corner where it was drawn (`screen`, the pointer's place), then moved just far enough that the
 * graph shows no blank beyond its edges (whole on an axis where it fits, filling the area where it
 * does not) and that the group, all that opened, is inside the area (`keepInView`; a group larger
 * than the area from its top left).
 */
export function anchoredViewport(
  bounds: ViewBox,
  box: ViewBox,
  screen: { readonly x: number; readonly y: number },
  width: number,
  height: number,
  minZoom: number,
  minFitZoom?: number,
  fill: FitFill = "whole",
  fraction: number = FIT_PADDING,
): Viewport {
  const { zoom } = startViewport(
    bounds,
    width,
    height,
    minZoom,
    minFitZoom,
    "top",
    FIT_MAX_ZOOM,
    fill,
    [],
    fraction,
  );
  const within = {
    x: clampToBounds(screen.x - box.x * zoom, bounds.x, bounds.width, width, zoom, fraction),
    y: clampToBounds(screen.y - box.y * zoom, bounds.y, bounds.height, height, zoom, fraction),
    zoom,
  };
  return keepInView(within, box, width, height, fraction);
}

/**
 * One axis of a viewport (`offset`) moved as little as possible so that the graph's extent
 * (`start`, `length`) at `zoom` lies inside an area `size` long where it fits (the fit's padding
 * kept), and covers it where it does not: no blank beyond the graph's edges.
 */
function clampToBounds(
  offset: number,
  start: number,
  length: number,
  size: number,
  zoom: number,
  fraction: number = FIT_PADDING,
): number {
  const inset = insetOf(size, fraction);
  const from = start * zoom + offset;
  const to = from + length * zoom;
  const fits = length * zoom + 2 * inset <= size;
  if (fits ? from < inset : to < size - inset) {
    return fits ? offset + inset - from : offset + (size - inset - to);
  }
  if (fits ? to > size - inset : from > inset) {
    return fits ? offset - (to - (size - inset)) : offset - (from - inset);
  }
  return offset;
}

/**
 * Scrolls the page just far enough that all of `element` (the canvas) is in the window, when it
 * is not: smooth, unless the user prefers reduced motion. The canvas is never higher than the
 * window (apps/web's `canvasHeight`), so it fits after the scroll.
 */
export function scrollIntoWindow(element: HTMLElement | null): void {
  const view = element?.ownerDocument.defaultView;
  if (element === null || element === undefined || view === null || view === undefined) return;
  const box = element.getBoundingClientRect();
  if (box.top >= 0 && box.bottom <= view.innerHeight) return;
  element.scrollIntoView?.({ block: "nearest", behavior: animatesDrill() ? "smooth" : "auto" });
}

/**
 * The pixel inset of the fraction `padding` (default `FIT_PADDING`; React Flow 12's
 * parsePadding), per side.
 */
function insetOf(size: number, padding: number = FIT_PADDING): number {
  return Math.floor((size - size / (1 + padding)) / 2);
}

/**
 * Keeps the viewport fitted to `viewBounds(graph)` inside `area` (the element React Flow fills)
 * until the user moves it. It starts with `startViewport` (the whole graph at most at zoom 1, but
 * no smaller than `minFitZoom`; centred across, from the top of the area down) once React Flow's
 * viewport exists and for every new graph. The
 * returned fit, for the fit-view control, shows the whole graph (`fitViewport`), also below
 * `minFitZoom`.
 *
 * When the area changes size (a side panel opens, the window resizes; observed with a
 * ResizeObserver where there is one), a viewport that the last fit set is fitted the same way
 * again; one the user zoomed or panned keeps its zoom and the graph point at the area's centre.
 * An area without a size (hidden) is fitted once it gets one. A start view is moved, at
 * the same zoom, just far enough to keep the selected node or group (`selection`) inside the
 * area (`keepInView`), so the card a click selected stays visible when its side panel narrows the
 * area; the selection alone never moves the viewport.
 *
 * A new graph that answers an open (`drill`, semantic zoom) starts where the opened item was
 * drawn: its focus element (`drillFocus`, else the whole graph) in the item's place and size
 * (`drillFromViewport`), and the viewport moves from there to the start view in `DRILL_DURATION`
 * ms (`animatesDrill`: not with reduced motion). A resize while it moves aims it at the new start
 * view for the time left; a zoom, pan or fit of the user's stops it.
 *
 * `reveal` is for the keyboard focus: it moves the viewport, at the same zoom, by the
 * smallest distance that puts a box inside the area (`keepInView`; nothing for a box that is
 * inside). The viewport then counts as moved by the user. While a drill-down moves the viewport,
 * the move is aimed at its fit with the box inside, for the time left. A resize keeps the revealed
 * box inside the area for as long as the viewport is the one `reveal` left (no zoom or pan since):
 * Enter on the focused card opens its side panel, which narrows the area.
 *
 * A new graph that answers a group toggle (`options.toggle`) keeps the group where it was drawn
 * (`anchoredViewport`), and the page scrolls just far enough to show the whole canvas
 * (`options.canvas`, `scrollIntoWindow`); a resize fits it the
 * same way again. The fit-view control scrolls the canvas into the window too, then shows the
 * whole graph. `options.align` puts a graph lower than the area at its top (default) or in its
 * middle (the presentation); `options.top` keeps room free above the fitted graph (the
 * presentation's floating bar).
 */
export function useFitView(
  graph: ViewGraph,
  area: RefObject<HTMLElement | null>,
  minFitZoom?: number,
  selection?: string | null,
  drill?: RefObject<DrillOpen | undefined>,
  options: FitOptions = {},
): FitView {
  const {
    toggle,
    canvas,
    align = "top",
    top = 0,
    maxZoom = FIT_MAX_ZOOM,
    fill = "whole",
    from = NO_START,
    centre = false,
    padding = FIT_PADDING,
  } = options;
  const { optionsStore, viewportStore } = useReactFlowStoreApi();
  const { setViewport, viewportInitialized } = useReactFlow();
  const bounds = useMemo(() => viewBounds(graph), [graph]);
  /** The selected node's or group's box; read by the fit, so a selection alone moves nothing. */
  const selected = useRef<ViewBox | undefined>(undefined);
  useLayoutEffect(() => {
    selected.current =
      selection === null || selection === undefined
        ? undefined
        : ([...graph.nodes, ...graph.groups].find((item) => item.id === selection)?.layout ??
          (centre ? edgeBox(graph, selection) : undefined));
  }, [graph, selection, centre]);
  /** The area size the viewport was last set for: a report of the same size changes nothing. */
  const shownSize = useRef<Size | undefined>(undefined);
  /** The viewport the last fit set, and which fit it was. */
  const fitted = useRef<{ readonly viewport: Viewport; readonly mode: FitMode } | undefined>(
    undefined,
  );
  /** Until when (`performance.now()`) the viewport moves to the fit a drill-down set. */
  const moving = useRef<number | undefined>(undefined);
  /** The box `reveal` last showed and the viewport it left: a resize keeps that box inside. */
  const revealed = useRef<{ readonly box: ViewBox; readonly viewport: Viewport } | undefined>(
    undefined,
  );

  /**
   * Sets the viewport of a fit: at once, or moving to it in `duration` ms, from `from` if given
   * (else from where it is).
   */
  const fit = useCallback(
    (mode: FitMode, motion?: { readonly duration: number; readonly from?: Viewport }) => {
      const size = sizeOf(area.current);
      const { panZoom, minZoom } = optionsStore.getState();
      if (size === undefined || panZoom === null || bounds === undefined) return;
      // The whole and the start fit leave `top` free above them (an overlay's room).
      const room = { width: size.width, height: Math.max(1, size.height - top) };
      const below = (viewport: Viewport): Viewport => ({ ...viewport, y: viewport.y + top });
      const start = () => {
        const viewport = startViewport(
          bounds,
          room.width,
          room.height,
          minZoom,
          minFitZoom,
          align,
          maxZoom,
          fill,
          from,
          padding,
        );
        const box = selected.current;
        if (box === undefined) return below(viewport);
        const shown = centre
          ? centredOn(viewport, bounds, box, room.width, room.height, padding)
          : viewport;
        return below(keepInView(shown, box, room.width, room.height, padding));
      };
      const viewport =
        mode === "whole"
          ? below(fitViewport(bounds, room.width, room.height, minZoom, align, maxZoom, padding))
          : mode === "start"
            ? start()
            : anchoredViewport(
                bounds,
                mode.box,
                mode.screen,
                size.width,
                size.height,
                minZoom,
                minFitZoom,
                fill,
                padding,
              );
      shownSize.current = size;
      fitted.current = { viewport, mode };
      revealed.current = undefined;
      if (motion === undefined || motion.duration <= 0) {
        moving.current = undefined;
        void setViewport(viewport);
        return;
      }
      if (motion.from !== undefined) void setViewport(motion.from);
      moving.current = performance.now() + motion.duration;
      void setViewport(viewport, { duration: motion.duration });
    },
    [
      area,
      bounds,
      minFitZoom,
      align,
      top,
      maxZoom,
      fill,
      from,
      centre,
      padding,
      setViewport,
      optionsStore,
    ],
  );

  // A layout effect: the new graph is never painted at the old graph's viewport.
  useLayoutEffect(() => {
    if (!viewportInitialized) return;
    // A group's chevron: the group stays where it was drawn, and the page shows the canvas.
    const toggled = toggle?.current;
    if (toggle !== undefined && toggled !== undefined && toggled.graph !== graph) {
      toggle.current = undefined;
      const box = answersToggle(toggled, graph, performance.now());
      if (box !== undefined) {
        fit({ box, screen: toggled.screen });
        scrollIntoWindow(canvas?.current ?? null);
        return;
      }
    }
    const open = drill?.current;
    if (open?.box === undefined || !answers(open, graph, performance.now()) || !animatesDrill()) {
      return fit("start");
    }
    // The old graph is still drawn at this viewport: the opened item's place on screen.
    const [x, y, zoom] = viewportStore.getState().transform;
    const { minZoom, maxZoom } = optionsStore.getState();
    const target = drillFocus(graph, open.element)?.box ?? bounds;
    if (target === undefined) return fit("start");
    const from = drillFromViewport(screenBox(open.box, { x, y, zoom }), target, minZoom, maxZoom);
    fit("start", { duration: DRILL_DURATION, from });
  }, [viewportInitialized, fit, graph, bounds, drill, toggle, canvas, optionsStore, viewportStore]);

  const onResize = useCallback(() => {
    const size = sizeOf(area.current);
    const before = shownSize.current;
    const last = fitted.current;
    if (size === undefined || (before?.width === size.width && before.height === size.height)) {
      return;
    }
    if (before === undefined || last === undefined) return fit("start");
    const left = moving.current === undefined ? 0 : moving.current - performance.now();
    if (left > 0) return fit(last.mode, { duration: left });
    const [x, y, zoom] = viewportStore.getState().transform;
    if (sameViewport(last.viewport, { x, y, zoom })) return fit(last.mode);
    // The user zoomed or panned: keep the zoom and the graph point at the centre.
    shownSize.current = size;
    const centred = {
      x: x + (size.width - before.width) / 2,
      y: y + (size.height - before.height) / 2,
      zoom,
    };
    // Still where the keyboard focus left it: the focused item stays inside the new area.
    const shown = revealed.current;
    if (shown === undefined || !sameViewport(shown.viewport, { x, y, zoom })) {
      revealed.current = undefined;
      void setViewport(centred);
      return;
    }
    const kept = keepInView(centred, shown.box, size.width, size.height, padding);
    revealed.current = { box: shown.box, viewport: kept };
    void setViewport(kept);
  }, [area, fit, padding, setViewport, viewportStore]);

  const latestResize = useRef(onResize);
  useEffect(() => {
    latestResize.current = onResize;
  }, [onResize]);

  useEffect(() => {
    const element = area.current;
    if (element === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => latestResize.current());
    observer.observe(element);
    return () => observer.disconnect();
  }, [area]);

  const reveal = useCallback(
    (box: ViewBox): boolean => {
      const size = sizeOf(area.current);
      if (size === undefined || optionsStore.getState().panZoom === null) return false;
      const last = fitted.current;
      const left = moving.current === undefined ? 0 : moving.current - performance.now();
      if (left > 0 && last !== undefined) {
        const aim = keepInView(last.viewport, box, size.width, size.height, padding);
        if (!sameViewport(aim, last.viewport)) void setViewport(aim, { duration: left });
        return false;
      }
      const [x, y, zoom] = viewportStore.getState().transform;
      const shown = keepInView({ x, y, zoom }, box, size.width, size.height, padding);
      // Also for a box that is inside: a resize keeps it there. A viewport that a fit set stays a
      // fit, and its resize fits again.
      revealed.current = { box, viewport: shown };
      if (!sameViewport(shown, { x, y, zoom })) void setViewport(shown);
      return true;
    },
    [area, padding, setViewport, optionsStore, viewportStore],
  );

  // The fit control and the key 0: the whole graph in the canvas, and the whole canvas in the
  // window (a canvas whose lower part was below the window showed no change).
  const whole = useCallback(() => {
    scrollIntoWindow(canvas?.current ?? null);
    fit("whole");
  }, [canvas, fit]);
  return useMemo(() => ({ fit: whole, reveal }), [whole, reveal]);
}

/** Which fit set the viewport: the whole graph, the start view, or a group kept in its place. */
type FitMode =
  | "whole"
  | "start"
  | { readonly box: ViewBox; readonly screen: { readonly x: number; readonly y: number } };

/** `useFitView`'s further inputs. */
export interface FitOptions {
  /** The last group toggle, until the next graph answers it (`anchoredViewport`). */
  readonly toggle?: RefObject<GroupToggle | undefined>;
  /** The canvas element the page scrolls to after a toggle and a whole fit. */
  readonly canvas?: RefObject<HTMLElement | null>;
  /** Where a fit puts a graph lower than the area (default `"top"`). */
  readonly align?: FitAlign;
  /** Pixels at the top of the area that the whole and the start fit leave free (default 0). */
  readonly top?: number;
  /**
   * How far the whole and the start fit may zoom in (default `FIT_MAX_ZOOM`, 1; the presentation
   * `PRESENT_FIT_MAX_ZOOM`).
   */
  readonly maxZoom?: number;
  /** What the start fit shows (`FitFill`, default `"whole"`). */
  readonly fill?: FitFill;
  /**
   * Where the start fit may begin a graph wider than the area (`startViewport`'s `from`); pass a
   * stable array (the fit runs again when it changes).
   */
  readonly from?: readonly number[];
  /**
   * The start fit puts the selection, a line too (`edgeBox`), in the middle of the area
   * (`centredOn`; default false).
   */
  readonly centre?: boolean;
  /**
   * The space a fit leaves around the graph, as a fraction of the area (default `FIT_PADDING`;
   * the process map's grid `0`, edge to edge in its card).
   */
  readonly padding?: number;
}

const NO_START: readonly number[] = [];

/** What `useFitView` hands the canvas. */
export interface FitView {
  /** Shows the whole graph (`fitViewport`): the fit-view control and the key 0. */
  readonly fit: () => void;
  /**
   * Puts `box` (graph coordinates) inside the area, moving the viewport as little as possible.
   * `true` when the box is shown now; `false` while a drill-down still moves the viewport there,
   * and for an area without a size.
   */
  readonly reveal: (box: ViewBox) => boolean;
}

interface Size {
  readonly width: number;
  readonly height: number;
}

/** The element's layout size; `undefined` without an element or a size (hidden). */
function sizeOf(element: HTMLElement | null): Size | undefined {
  if (element === null || element.offsetWidth === 0 || element.offsetHeight === 0) return undefined;
  return { width: element.offsetWidth, height: element.offsetHeight };
}

/** Whether the viewport is still the one a fit set (d3-zoom may change it by a rounding hair). */
function sameViewport(a: Viewport, b: Viewport): boolean {
  return Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.zoom - b.zoom) < 1e-4;
}
