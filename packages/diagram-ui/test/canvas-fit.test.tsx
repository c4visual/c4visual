// Fitting the canvas: the fit shows the edge routes too, never zooms in beyond 1 and is
// redone when the canvas changes size, unless the user zoomed; `minFitZoom` sets the
// smallest zoom the canvas starts with, while the fit-view control shows everything; a fit
// is centred across and starts at the top of the canvas, with no blank band above. A group
// toggle keeps the group where it was drawn and scrolls the canvas into the window; the fit control
// „Alles einpassen“ shows the whole graph with its inward-arrows icon, also from a handle. jsdom
// has no layout and no ResizeObserver, so the tests give
// the diagram area a size and record the observers to report resizes.
import {
  FIT_MAX_ZOOM,
  FIT_PADDING,
  fitRoom,
  fitViewport,
  PRESENT_FIT_MAX_ZOOM,
  READABLE_ZOOM,
  startViewport,
  ViewCanvas,
  type ViewCanvasHandle,
  viewBounds,
} from "@c4visual/diagram-ui";
import {
  CAPABILITY_READABLE_ZOOM,
  type ViewBox,
  type ViewEdge,
  type ViewGraph,
  type ViewGroup,
  type ViewNode,
} from "@c4visual/views";
import { act, fireEvent, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { anchoredViewport, centredOn, edgeBox } from "../src/canvas/fit";
import { GRAPH } from "./canvas-fixture";
import { createI18n, renderWithI18n, translator } from "./i18n";

const i18n = createI18n("de");
const t = translator(i18n);

function node(id: string, layout?: ViewBox): ViewNode {
  return {
    id,
    element: id as ViewNode["element"],
    kind: "system",
    label: id,
    status: [],
    details: {},
    ...(layout ? { layout } : {}),
  };
}

function edge(id: string, source: string, target: string, layout: ViewEdge["layout"]): ViewEdge {
  return {
    id,
    kind: "interface",
    source,
    target,
    elements: [],
    bidirectional: false,
    status: [],
    details: {},
    ...(layout ? { layout } : {}),
  };
}

function graph(parts: Partial<ViewGraph>): ViewGraph {
  return { type: "landscape", nodes: [], edges: [], groups: [], badges: [], legend: [], ...parts };
}

/**
 * Two systems side by side and an interface whose route runs far to the left of and below both,
 * as ELK routes long interfaces around other items. Fitting only the nodes cuts the route off.
 */
const DETOUR = graph({
  nodes: [
    node("element:a", { x: 100, y: 100, width: 160, height: 56 }),
    node("element:b", { x: 500, y: 100, width: 160, height: 56 }),
  ],
  edges: [
    edge("edge:interface:detour", "element:a", "element:b", {
      points: [
        { x: 100, y: 128 },
        { x: 20, y: 128 },
        { x: 20, y: 400 },
        { x: 580, y: 400 },
        { x: 580, y: 156 },
      ],
      label: { x: 280, y: 404, width: 80, height: 16 },
    }),
  ],
});

/** One small card: at zoom 1 it needs far less than the canvas. */
const SMALL = graph({
  nodes: [node("element:a", { x: 24, y: 24, width: 160, height: 56 })],
  layout: { width: 208, height: 104 },
});

// --- jsdom stand-ins -----------------------------------------------------------------------

/** The size of the diagram area (the element React Flow fills). */
let area = { width: 800, height: 600 };

/** The diagram area is the element around React Flow's wrapper. */
function isArea(element: Element): boolean {
  return element.firstElementChild?.classList.contains("react-flow") === true;
}

function areaElement(): HTMLElement {
  const element = document.querySelector<HTMLElement>(".react-flow")?.parentElement;
  if (!element) throw new Error("no diagram area");
  return element;
}

/** Records every observer, so a test can report a resize of the elements it observes. */
class RecordingResizeObserver {
  static readonly all = new Set<RecordingResizeObserver>();
  readonly targets = new Set<Element>();
  readonly callback: ResizeObserverCallback;
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    RecordingResizeObserver.all.add(this);
  }
  observe(target: Element): void {
    this.targets.add(target);
  }
  unobserve(target: Element): void {
    this.targets.delete(target);
  }
  disconnect(): void {
    this.targets.clear();
  }
  static observing(target: Element): RecordingResizeObserver[] {
    return [...RecordingResizeObserver.all].filter((observer) => observer.targets.has(target));
  }
  static report(target: Element): void {
    act(() => {
      for (const observer of RecordingResizeObserver.observing(target)) {
        observer.callback([], observer as unknown as ResizeObserver);
      }
    });
  }
}

/** The area changes size, and its observers hear about it. */
function resizeArea(width: number, height: number): void {
  area = { width, height };
  RecordingResizeObserver.report(areaElement());
}

beforeEach(() => {
  area = { width: 800, height: 600 };
  RecordingResizeObserver.all.clear();
  vi.stubGlobal("ResizeObserver", RecordingResizeObserver);
  // Reduced motion: fits land at once and the page scrolls with `auto`. jsdom (31.3 on) answers
  // `matchMedia` with "no preference", which would animate them.
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("prefers-reduced-motion: reduce"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  // Other elements keep the setup's inline size (1px without one).
  const inline = (element: HTMLElement, dimension: "width" | "height") =>
    Number.parseFloat(element.style[dimension]) || 1;
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return isArea(this) ? area.width : inline(this, "width");
  });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return isArea(this) ? area.height : inline(this, "height");
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

// --- reading the result --------------------------------------------------------------------

interface Viewport {
  readonly x: number;
  readonly y: number;
  readonly zoom: number;
}

function viewport(): Viewport {
  const transform = document.querySelector<HTMLElement>(".react-flow__viewport")?.style.transform;
  const match = /translate\((-?[\d.e+-]+)px(?:,\s*(-?[\d.e+-]+)px)?\)\s*scale\(([\d.e+-]+)\)/.exec(
    transform ?? "",
  );
  if (!match) throw new Error(`no viewport transform in "${transform}"`);
  // jsdom 31 serialises `translate(x, 0)` as `translate(x)`.
  return { x: Number(match[1]), y: Number(match[2] ?? 0), zoom: Number(match[3]) };
}

/** Every point the graph draws: node corners, route points, label corners. */
function drawnPoints(view: ViewGraph): { x: number; y: number }[] {
  const corners = (box: ViewBox) => [
    { x: box.x, y: box.y },
    { x: box.x + box.width, y: box.y + box.height },
  ];
  return [
    ...[...view.nodes, ...view.groups].flatMap((item) => (item.layout ? corners(item.layout) : [])),
    ...view.edges.flatMap((item) => [
      ...(item.layout?.points ?? []),
      ...(item.layout?.label ? corners(item.layout.label) : []),
    ]),
  ];
}

/** The graph point at the centre of the area. */
function centre(at: Viewport = viewport()): { x: number; y: number } {
  return { x: (area.width / 2 - at.x) / at.zoom, y: (area.height / 2 - at.y) / at.zoom };
}

function zoomIn(): void {
  fireEvent.click(screen.getByRole("button", { name: t("canvas.controls.zoomIn") }));
}

function fitButton(): HTMLElement {
  return screen.getByRole("button", { name: t("canvas.controls.fitView") });
}

/** The fit's padding on one side of an area `size` long (React Flow's, floored). */
function inset(size: number): number {
  return Math.floor((size - size / (1 + FIT_PADDING)) / 2);
}

/** Points of `view` that the viewport puts outside the area. */
function cutOff(view: ViewGraph, at: Viewport = viewport()) {
  return drawnPoints(view).filter((point) => {
    const x = point.x * at.zoom + at.x;
    const y = point.y * at.zoom + at.y;
    return x < 0 || y < 0 || x > area.width || y > area.height;
  });
}

// --- tests ---------------------------------------------------------------------------------

describe("viewBounds", () => {
  test("covers the laid-out size, nodes, groups, edge routes and edge labels", () => {
    expect(viewBounds(DETOUR)).toEqual({ x: 20, y: 100, width: 640, height: 320 });
    expect(viewBounds({ ...DETOUR, layout: { width: 700, height: 200 } })).toEqual({
      x: 0,
      y: 0,
      width: 700,
      height: 420,
    });
    expect(viewBounds(SMALL)).toEqual({ x: 0, y: 0, width: 208, height: 104 });
    const bounds = viewBounds(GRAPH);
    for (const point of drawnPoints(GRAPH)) {
      expect(point.x).toBeGreaterThanOrEqual(bounds?.x ?? Number.NaN);
      expect(point.y).toBeGreaterThanOrEqual(bounds?.y ?? Number.NaN);
      expect(point.x).toBeLessThanOrEqual((bounds?.x ?? 0) + (bounds?.width ?? 0));
      expect(point.y).toBeLessThanOrEqual((bounds?.y ?? 0) + (bounds?.height ?? 0));
    }
  });

  test("items without layout count at the origin; an empty graph has no bounds", () => {
    expect(viewBounds(graph({ nodes: [node("element:a")] }))).toEqual({
      x: 0,
      y: 0,
      width: 160,
      height: 56,
    });
    expect(viewBounds(graph({}))).toBeUndefined();
  });
});

describe("fit", () => {
  test("shows the edge routes, not just the nodes", () => {
    area = { width: 400, height: 300 };
    renderWithI18n(<ViewCanvas graph={DETOUR} legend={false} />, i18n);
    expect(cutOff(DETOUR)).toEqual([]);
    // React Flow's node-only fit would have cut the route off at the bottom.
    const nodesOnly = { x: 100, y: 100, width: 560, height: 56 };
    const zoom = Math.min((400 - 28) / nodesOnly.width, (300 - 22) / nodesOnly.height);
    const nodeFit = { zoom, x: 200 - 380 * zoom, y: 150 - 128 * zoom };
    expect(cutOff(DETOUR, nodeFit)).not.toEqual([]);
  });

  test("never zooms in beyond 1; the graph is centred across and starts at the top", () => {
    area = { width: 1600, height: 900 };
    renderWithI18n(<ViewCanvas graph={SMALL} />, i18n);
    expect(FIT_MAX_ZOOM).toBe(1);
    // No blank band above the graph: the room it does not need is below it.
    expect(viewport()).toEqual({ x: (1600 - 208) / 2, y: inset(900), zoom: 1 });
  });

  test("a graph that does not start at the origin starts at the top too", () => {
    // DETOUR's highest point is y = 100.
    renderWithI18n(<ViewCanvas graph={DETOUR} legend={false} />, i18n);
    expect(viewport()).toEqual({ x: 400 - 340, y: inset(600) - 100, zoom: 1 });
    expect(cutOff(DETOUR)).toEqual([]);
  });

  test("zooms out when the graph does not fit at 1", () => {
    area = { width: 480, height: 320 };
    renderWithI18n(<ViewCanvas graph={GRAPH} />, i18n);
    expect(viewport().zoom).toBeLessThan(1);
    expect(cutOff(GRAPH)).toEqual([]);
  });

  test("fits again for a new graph", () => {
    const { rerender } = renderWithI18n(<ViewCanvas graph={SMALL} />, i18n);
    expect(viewport().zoom).toBe(1);
    area = { width: 400, height: 300 };
    rerender(<ViewCanvas graph={DETOUR} />);
    expect(viewport().zoom).toBeLessThan(1);
    expect(cutOff(DETOUR)).toEqual([]);
  });

  test("the fit-view control does the same fit", () => {
    area = { width: 1600, height: 900 };
    renderWithI18n(<ViewCanvas graph={SMALL} />, i18n);
    const fitted = viewport();
    fireEvent.click(screen.getByRole("button", { name: t("canvas.controls.zoomIn") }));
    expect(viewport().zoom).toBeGreaterThan(1);
    const fitButton = screen.getByRole("button", { name: t("canvas.controls.fitView") });
    expect(fitButton.getAttribute("title")).toBe(t("canvas.controls.fitView"));
    fireEvent.click(fitButton);
    expect(viewport()).toEqual(fitted);
  });
});

describe("minFitZoom", () => {
  // DETOUR (640 × 320) fits a 400 × 200 area whole only at about 0.58.
  const SIZE = { width: 400, height: 200 };

  test("the canvas starts at minFitZoom, from the graph's top left, and is panned", () => {
    area = { ...SIZE };
    renderWithI18n(<ViewCanvas graph={DETOUR} minFitZoom={READABLE_ZOOM} />, i18n);
    const bounds = viewBounds(DETOUR) as ViewBox;
    expect(viewport()).toEqual({
      x: inset(400) - bounds.x * READABLE_ZOOM,
      y: inset(200) - bounds.y * READABLE_ZOOM,
      zoom: READABLE_ZOOM,
    });
    expect(cutOff(DETOUR)).not.toEqual([]);
  });

  test("the fit-view control shows the whole graph; a resize keeps that fit", () => {
    area = { ...SIZE };
    renderWithI18n(<ViewCanvas graph={DETOUR} minFitZoom={READABLE_ZOOM} />, i18n);
    fireEvent.click(fitButton());
    expect(viewport().zoom).toBeLessThan(READABLE_ZOOM);
    expect(cutOff(DETOUR)).toEqual([]);
    resizeArea(360, 200);
    expect(viewport().zoom).toBeLessThan(READABLE_ZOOM);
    expect(cutOff(DETOUR)).toEqual([]);
  });

  test("a resize of the starting view starts again; a graph that fits is fitted as before", () => {
    area = { ...SIZE };
    const { rerender } = renderWithI18n(
      <ViewCanvas graph={DETOUR} minFitZoom={READABLE_ZOOM} />,
      i18n,
    );
    resizeArea(300, 300);
    expect(viewport().zoom).toBe(READABLE_ZOOM);
    rerender(<ViewCanvas graph={SMALL} minFitZoom={READABLE_ZOOM} />);
    expect(viewport()).toEqual({ x: (300 - 208) / 2, y: inset(300), zoom: 1 });
  });

  test("a resize of the starting view keeps the selected card inside the area, at the same zoom", () => {
    // 700 wide: DETOUR fits across at 0.8 and is centred, so element:b (500..660) is visible.
    area = { width: 700, height: 200 };
    const { rerender } = renderWithI18n(
      <ViewCanvas graph={DETOUR} minFitZoom={READABLE_ZOOM} />,
      i18n,
    );
    const right = (at: Viewport) => 660 * at.zoom + at.x;
    expect(right(viewport())).toBeLessThan(700);
    // Without a selection the narrower start view leaves element:b beyond the right edge.
    resizeArea(400, 200);
    expect(right(viewport())).toBeGreaterThan(400);
    resizeArea(700, 200);
    // Selecting moves nothing; the panel's narrowing moves just far enough to keep b in view.
    const before = viewport();
    rerender(<ViewCanvas graph={DETOUR} minFitZoom={READABLE_ZOOM} selection="element:b" />);
    expect(viewport()).toEqual(before);
    resizeArea(400, 200);
    const after = viewport();
    expect(after.zoom).toBe(READABLE_ZOOM);
    expect(after.y).toBe(before.y);
    expect(right(after)).toBe(400 - inset(400));
    expect(500 * after.zoom + after.x).toBeGreaterThanOrEqual(inset(400));
    // It is still the start view: widening starts again, centred.
    resizeArea(700, 200);
    expect(viewport()).toEqual(before);
  });
});

describe("startViewport", () => {
  const bounds = { x: 10, y: 20, width: 1000, height: 200 };

  test("without padding the graph's width fills the area edge to edge (the process map)", () => {
    const grid = { x: 0, y: 0, width: 1156, height: 1200 };
    const viewport = startViewport(grid, 1156, 700, 0.1, 0.7, "top", 1, "width", [], 0);
    expect(viewport).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(fitRoom(1156, 0)).toBe(1156);
    // The default keeps its padding.
    expect(startViewport(grid, 1156, 700, 0.1, 0.7, "top", 1, "width").zoom).toBeLessThan(1);
  });

  test("is the whole fit when that is at least minFitZoom", () => {
    expect(startViewport(bounds, 2000, 1000, 0.1, 0.8)).toEqual(
      fitViewport(bounds, 2000, 1000, 0.1),
    );
    expect(startViewport(bounds, 500, 400, 0.1)).toEqual(fitViewport(bounds, 500, 400, 0.1));
  });

  test("the whole fit is centred across and starts at the top, after the padding", () => {
    // 1000 × 200 in 2000 × 1000 fits at zoom 1: 500 free on each side, the top inset is 37.
    expect(fitViewport(bounds, 2000, 1000, 0.1)).toEqual({ x: 500 - 10, y: 37 - 20, zoom: 1 });
    // Limited by its height, the fit fills the area from the padding down: top as bottom.
    const tall = { x: 0, y: 0, width: 200, height: 1000 };
    const fitted = fitViewport(tall, 800, 600, 0.1);
    expect(fitted.y).toBe(inset(600));
    expect(600 - (fitted.y + 1000 * fitted.zoom)).toBeCloseTo(inset(600), 0);
  });

  test("starts at the top; centred across where the graph fits at minFitZoom, else from its left edge", () => {
    // 1000 × 200 at 0.8 is 800 × 160: too wide for 500 (inset 18); the top inset of 400 is 14.
    expect(startViewport(bounds, 500, 400, 0.1, 0.8)).toEqual({
      x: 18 - 10 * 0.8,
      y: 14 - 20 * 0.8,
      zoom: 0.8,
    });
    // 900 wide it fits across (inset 33) and is centred there.
    expect(startViewport(bounds, 900, 100, 0.1, 0.8)).toEqual({
      x: (900 - 800) / 2 - 10 * 0.8,
      y: inset(100) - 20 * 0.8,
      zoom: 0.8,
    });
    // Never above FIT_MAX_ZOOM.
    expect(startViewport(bounds, 500, 400, 0.1, 3).zoom).toBe(FIT_MAX_ZOOM);
  });

  test('with fill "width": the whole width from the top edge, a taller graph panned down to', () => {
    // 1000 × 2000 in 1100 × 600: the whole fit is limited by its height, the width fit is 1000 of
    // the 1100 without the padding (`fitRoom`), at most zoom 1.
    const tall = { x: 0, y: 0, width: 1000, height: 2000 };
    expect(fitRoom(1100)).toBe(1100 - 2 * inset(1100));
    const start = startViewport(tall, 1100, 600, 0.1, 0.75, "top", FIT_MAX_ZOOM, "width");
    expect(start.zoom).toBe(1);
    expect(start.y).toBe(inset(600));
    expect(start.x).toBe(50);
    // a graph wider than the room: the width's fit, above `minFitZoom`
    const wide = { x: 0, y: 0, width: 1250, height: 2000 };
    const narrower = startViewport(wide, 1100, 600, 0.1, 0.75, "top", FIT_MAX_ZOOM, "width");
    expect(narrower.zoom).toBeCloseTo(fitRoom(1100) / 1250, 9);
    // a graph that fits whole starts whole, as without it
    expect(startViewport(bounds, 2000, 1000, 0.1, 0.75, "top", FIT_MAX_ZOOM, "width")).toEqual(
      fitViewport(bounds, 2000, 1000, 0.1),
    );
    // without it, the height limits the start to `minFitZoom`
    expect(startViewport(tall, 1100, 600, 0.1, 0.75).zoom).toBe(0.75);
  });

  test("with `from`: a graph too wide starts at the first lane from which the rest fits", () => {
    // 1000 wide at 0.8 is 800, too wide for 500 (inset 18): the rest from x 500 is 400 wide at
    // 0.8, which fits (400 + 36 <= 500); from x 210 it would be 640.
    expect(
      startViewport(bounds, 500, 400, 0.1, 0.8, "top", FIT_MAX_ZOOM, "whole", [10, 210, 500, 800]),
    ).toEqual({ x: 18 - 500 * 0.8, y: 14 - 20 * 0.8, zoom: 0.8 });
    // None from which the rest fits: the last one (the focus's lane).
    expect(
      startViewport(bounds, 300, 400, 0.1, 0.8, "top", FIT_MAX_ZOOM, "whole", [10, 210]).x,
    ).toBe(inset(300) - 210 * 0.8);
    // A graph that fits across is centred, whatever `from` says.
    expect(startViewport(bounds, 900, 100, 0.1, 0.8, "top", FIT_MAX_ZOOM, "whole", [500]).x).toBe(
      (900 - 800) / 2 - 10 * 0.8,
    );
  });

  test("the capability map plans its columns for the readable zoom", () => {
    expect(CAPABILITY_READABLE_ZOOM).toBe(READABLE_ZOOM);
  });
});

describe("resize", () => {
  test("the canvas fits again when its area changes size", () => {
    renderWithI18n(<ViewCanvas graph={DETOUR} />, i18n);
    expect(RecordingResizeObserver.observing(areaElement())).toHaveLength(1);
    expect(viewport().zoom).toBe(1);

    // A side panel opens: the area gets narrower.
    resizeArea(400, 600);
    expect(viewport().zoom).toBeLessThan(1);
    expect(cutOff(DETOUR)).toEqual([]);

    // It closes again: back to the first fit.
    resizeArea(800, 600);
    expect(viewport()).toEqual({ x: 400 - 340, y: inset(600) - 100, zoom: 1 });
  });

  test("after a manual zoom, a resize keeps the zoom and the visible centre", () => {
    renderWithI18n(<ViewCanvas graph={DETOUR} />, i18n);
    zoomIn();
    const zoomed = viewport();
    const seen = centre(zoomed);
    expect(zoomed.zoom).toBeGreaterThan(1);

    // The element panel opens: the area gets narrower, the zoom and the centre stay.
    resizeArea(500, 600);
    expect(viewport().zoom).toBe(zoomed.zoom);
    expect(centre()).toEqual(seen);
    // A window resize changes both sides; it closes again.
    resizeArea(640, 420);
    expect(viewport().zoom).toBe(zoomed.zoom);
    expect(centre()).toEqual(seen);
    resizeArea(800, 600);
    expect(viewport()).toEqual(zoomed);
  });

  test("after the fit-view control or a new graph, a resize fits again", () => {
    const { rerender } = renderWithI18n(<ViewCanvas graph={DETOUR} />, i18n);
    zoomIn();
    fireEvent.click(fitButton());
    resizeArea(400, 600);
    expect(viewport().zoom).toBeLessThan(1);
    expect(cutOff(DETOUR)).toEqual([]);

    zoomIn();
    rerender(<ViewCanvas graph={SMALL} />);
    expect(viewport()).toEqual({ x: (400 - 208) / 2, y: inset(600), zoom: 1 });
    resizeArea(800, 600);
    expect(viewport()).toEqual({ x: (800 - 208) / 2, y: inset(600), zoom: 1 });
  });

  test("a report without a new size keeps the user's zoom", () => {
    renderWithI18n(<ViewCanvas graph={SMALL} />, i18n);
    fireEvent.click(screen.getByRole("button", { name: t("canvas.controls.zoomIn") }));
    const zoomed = viewport();
    resizeArea(800, 600);
    expect(viewport()).toEqual(zoomed);
  });

  test("an area without a size is fitted once it gets one", () => {
    area = { width: 0, height: 0 };
    renderWithI18n(<ViewCanvas graph={SMALL} />, i18n);
    expect(viewport()).toEqual({ x: 0, y: 0, zoom: 1 });
    resizeArea(1000, 500);
    expect(viewport()).toEqual({ x: (1000 - 208) / 2, y: inset(500), zoom: 1 });
  });

  test("the observer is disconnected on unmount", () => {
    const { unmount } = renderWithI18n(<ViewCanvas graph={SMALL} />, i18n);
    const element = areaElement();
    const [observer] = RecordingResizeObserver.observing(element);
    unmount();
    expect(observer?.targets.size).toBe(0);
  });
});

// --- group toggles, the fit control and the handle --------

/** A lane `id` with a collapsible group. */
function lane(id: string, layout: ViewBox, collapsed: boolean): ViewGroup {
  return {
    id,
    kind: "level",
    category: "isa3",
    label: { text: id },
    collapsible: true,
    ...(collapsed
      ? {
          collapsed: {
            counts: [
              {
                kind: "system",
                count: 3,
                label: { key: "views.landscape.holds.system", params: { count: 3 } },
              },
            ],
          },
        }
      : {}),
    layout,
  };
}

/** A landscape of 2000 × 1500 whose lane `group:a` opens from one row to 300 × 600. */
const BAND = graph({
  groups: [
    lane("group:rest", { x: 0, y: 0, width: 2000, height: 500 }, false),
    lane("group:a", { x: 600, y: 560, width: 600, height: 64 }, true),
  ],
  layout: { width: 2000, height: 1500 },
});
const BAND_OPEN = graph({
  groups: [
    lane("group:rest", { x: 0, y: 0, width: 2000, height: 500 }, false),
    lane("group:a", { x: 600, y: 560, width: 300, height: 600 }, false),
  ],
  layout: { width: 2000, height: 1500 },
});
/** The opened group alone, to check that all of it is on screen. */
const OPENED = { ...BAND_OPEN, groups: BAND_OPEN.groups.slice(1) };

function chevron(id: string): HTMLButtonElement {
  const button = [...document.querySelectorAll<HTMLButtonElement>("button.c4v-chevron")].find(
    (candidate) => candidate.dataset.toggle === id,
  );
  if (button === undefined) throw new Error(`no chevron for ${id}`);
  return button;
}

/** The canvas element (legend and diagram), whose box decides whether the page scrolls. */
function canvasElement(): HTMLElement {
  const element = document.querySelector<HTMLElement>(".c4v-canvas");
  if (!element) throw new Error("no canvas");
  return element;
}

/** jsdom has no `scrollIntoView` and no boxes: the canvas's box in the window, and a spy. */
function placeCanvas(top: number, bottom: number) {
  vi.spyOn(canvasElement(), "getBoundingClientRect").mockReturnValue({
    top,
    bottom,
    left: 0,
    right: 800,
    x: 0,
    y: top,
    width: 800,
    height: bottom - top,
    toJSON: () => ({}),
  });
  const scroll = vi.fn();
  Object.defineProperty(canvasElement(), "scrollIntoView", { configurable: true, value: scroll });
  return scroll;
}

describe("anchoredViewport", () => {
  const bounds = { x: 0, y: 0, width: 2000, height: 1500 };

  test("keeps the group's top left corner where it was, at the start zoom", () => {
    const box = { x: 1000, y: 800, width: 300, height: 200 };
    const at = anchoredViewport(bounds, box, { x: 300, y: 200 }, 800, 600, 0.1, READABLE_ZOOM);
    expect(at).toEqual({ x: 300 - 1000 * READABLE_ZOOM, y: 200 - 800 * READABLE_ZOOM, zoom: 0.8 });
  });

  test("moves just far enough to show all that opened, and no blank beyond the graph", () => {
    // Anchored at the bottom right, the opened group would end below and right of the area.
    const box = { x: 1000, y: 800, width: 600, height: 400 };
    const at = anchoredViewport(bounds, box, { x: 700, y: 500 }, 800, 600, 0.1, READABLE_ZOOM);
    expect(at.zoom).toBe(READABLE_ZOOM);
    expect(1600 * at.zoom + at.x).toBe(800 - inset(800));
    expect(1200 * at.zoom + at.y).toBe(600 - inset(600));
    // Anchored beyond the graph's top left, it starts at the graph's edge, not at a blank band.
    const top = { x: 0, y: 0, width: 300, height: 64 };
    expect(anchoredViewport(bounds, top, { x: 400, y: 300 }, 800, 600, 0.1, READABLE_ZOOM)).toEqual(
      { x: inset(800), y: inset(600), zoom: READABLE_ZOOM },
    );
  });

  test("a graph that fits whole stays whole, as near to the anchor as it can", () => {
    const small = { x: 0, y: 0, width: 600, height: 400 };
    const box = { x: 0, y: 200, width: 600, height: 200 };
    expect(anchoredViewport(small, box, { x: 0, y: 0 }, 800, 600, 0.1, READABLE_ZOOM)).toEqual({
      x: inset(800),
      y: inset(600),
      zoom: 1,
    });
  });
});

describe("centredOn (the editor's preview)", () => {
  const bounds = { x: 0, y: 0, width: 4000, height: 3000 };

  test("puts the selection in the middle of the area along an axis the graph does not fit", () => {
    const start = startViewport(bounds, 400, 300, 0.1, READABLE_ZOOM);
    const box = { x: 2000, y: 1500, width: 200, height: 100 };
    const at = centredOn(start, bounds, box, 400, 300);
    expect(at.zoom).toBe(READABLE_ZOOM);
    expect((box.x + box.width / 2) * at.zoom + at.x).toBe(200);
    expect((box.y + box.height / 2) * at.zoom + at.y).toBe(150);
  });

  test("a selected line counts by its label, else by its route", () => {
    const line = (id: string, layout: ViewEdge["layout"]): ViewEdge =>
      ({ ...GRAPH.edges[0], id, layout }) as ViewEdge;
    const label = { x: 40, y: 50, width: 60, height: 20 };
    const graph: ViewGraph = {
      ...GRAPH,
      edges: [
        line("labelled", { points: [{ x: 0, y: 0 }], label }),
        line("route", {
          points: [
            { x: 10, y: 90 },
            { x: 300, y: 20 },
          ],
        }),
      ],
    };
    expect(edgeBox(graph, "labelled")).toEqual(label);
    expect(edgeBox(graph, "route")).toEqual({ x: 10, y: 20, width: 290, height: 70 });
    expect(edgeBox(graph, "none")).toBeUndefined();
  });

  test("as far as the graph reaches: no blank beyond its edges; a fitting axis keeps its offset", () => {
    const corner = { x: 3900, y: 2950, width: 100, height: 50 };
    const start = startViewport(bounds, 400, 300, 0.1, READABLE_ZOOM);
    const at = centredOn(start, bounds, corner, 400, 300);
    expect(4000 * at.zoom + at.x).toBe(400 - inset(400));
    expect(3000 * at.zoom + at.y).toBe(300 - inset(300));
    // 300 wide at 0.8 fits a 400px area across: x stays where the start put it.
    const narrow = { x: 0, y: 0, width: 300, height: 3000 };
    const from = startViewport(narrow, 400, 300, 0.1, READABLE_ZOOM);
    expect(centredOn(from, narrow, { x: 0, y: 1500, width: 100, height: 50 }, 400, 300).x).toBe(
      from.x,
    );
  });
});

describe("group toggles", () => {
  test("the toggled group keeps its place, opens inside the canvas and the page scrolls to it", () => {
    const onToggleGroup = vi.fn();
    const { rerender } = renderWithI18n(
      <ViewCanvas graph={BAND} minFitZoom={READABLE_ZOOM} onToggleGroup={onToggleGroup} />,
      i18n,
    );
    const before = viewport();
    const scroll = placeCanvas(400, 1300);
    fireEvent.click(chevron("group:a"));
    expect(onToggleGroup).toHaveBeenCalledWith("group:a");
    rerender(
      <ViewCanvas graph={BAND_OPEN} minFitZoom={READABLE_ZOOM} onToggleGroup={onToggleGroup} />,
    );
    const box = { x: 600, y: 560, width: 300, height: 600 };
    const screenOf = { x: 600 * before.zoom + before.x, y: 560 * before.zoom + before.y };
    const bounds = viewBounds(BAND_OPEN) as ViewBox;
    expect(viewport()).toEqual(
      anchoredViewport(bounds, box, screenOf, 800, 600, 0.1, READABLE_ZOOM),
    );
    // Across, the group kept its place; down, it moved just far enough to fit.
    const after = viewport();
    expect(600 * after.zoom + after.x).toBeCloseTo(screenOf.x, 6);
    expect(cutOff(OPENED, after)).toEqual([]);
    // The canvas's lower part was below the window: the page scrolls just enough to show it.
    expect(scroll).toHaveBeenCalledWith({ block: "nearest", behavior: "auto" });
  });

  test("a resize fits the toggled view the same way; a canvas in the window does not scroll", () => {
    const { rerender } = renderWithI18n(
      <ViewCanvas graph={BAND} minFitZoom={READABLE_ZOOM} onToggleGroup={() => {}} />,
      i18n,
    );
    const scroll = placeCanvas(100, 700);
    fireEvent.click(chevron("group:a"));
    rerender(<ViewCanvas graph={BAND_OPEN} minFitZoom={READABLE_ZOOM} onToggleGroup={() => {}} />);
    expect(scroll).not.toHaveBeenCalled();
    resizeArea(760, 600);
    const after = viewport();
    expect(after.zoom).toBe(READABLE_ZOOM);
    expect(cutOff(OPENED, after)).toEqual([]);
  });

  test("with anchorToggles={false} the toggled graph is fitted as any other", () => {
    const { rerender } = renderWithI18n(
      <ViewCanvas graph={BAND} onToggleGroup={() => {}} anchorToggles={false} />,
      i18n,
    );
    const scroll = placeCanvas(400, 1300);
    fireEvent.click(chevron("group:a"));
    rerender(<ViewCanvas graph={BAND_OPEN} onToggleGroup={() => {}} anchorToggles={false} />);
    const start = startViewport(viewBounds(BAND_OPEN) as ViewBox, 800, 600, 0.1);
    expect(viewport().x).toBeCloseTo(start.x, 3);
    expect(viewport().y).toBeCloseTo(start.y, 3);
    expect(viewport().zoom).toBeCloseTo(start.zoom, 5);
    expect(cutOff(BAND_OPEN)).toEqual([]);
    expect(scroll).not.toHaveBeenCalled();
  });
});

describe("the fit control", () => {
  test("has the inward-arrows icon and its name in German and English", () => {
    renderWithI18n(<ViewCanvas graph={SMALL} />, i18n);
    expect(t("canvas.controls.fitView")).toBe("Alles einpassen");
    expect(translator(createI18n("en"))("canvas.controls.fitView")).toBe("Fit all");
    expect(fitButton().getAttribute("title")).toBe("Alles einpassen");
    expect(fitButton().querySelector('svg[data-icon="fit-all"]')).not.toBeNull();
    expect(fitButton().querySelectorAll("svg path")).toHaveLength(4);
  });

  test("zoomed in, it changes the view to the whole graph and scrolls the canvas into the window", () => {
    area = { width: 400, height: 200 };
    renderWithI18n(<ViewCanvas graph={DETOUR} minFitZoom={READABLE_ZOOM} />, i18n);
    zoomIn();
    const zoomed = viewport();
    expect(cutOff(DETOUR, zoomed)).not.toEqual([]);
    const scroll = placeCanvas(500, 900);
    fireEvent.click(fitButton());
    expect(viewport()).not.toEqual(zoomed);
    expect(cutOff(DETOUR)).toEqual([]);
    expect(scroll).toHaveBeenCalledWith({ block: "nearest", behavior: "auto" });
  });

  test("fitAlign middle centres a low graph in both directions", () => {
    area = { width: 1600, height: 900 };
    renderWithI18n(<ViewCanvas graph={SMALL} fitAlign="middle" />, i18n);
    expect(viewport()).toEqual({ x: (1600 - 208) / 2, y: (900 - 104) / 2, zoom: 1 });
  });

  test("fitTop leaves room above the fitted graph, for an overlay", () => {
    area = { width: 1600, height: 900 };
    renderWithI18n(<ViewCanvas graph={SMALL} fitAlign="middle" fitTop={100} />, i18n);
    expect(viewport()).toEqual({ x: (1600 - 208) / 2, y: 100 + (800 - 104) / 2, zoom: 1 });
    // A graph that needs the whole height is fitted into the area below the room.
    area = { width: 400, height: 300 };
    renderWithI18n(<ViewCanvas graph={DETOUR} fitTop={100} legend={false} />, i18n);
    const [, second] = document.querySelectorAll<HTMLElement>(".react-flow__viewport");
    const match = /scale\(([\d.]+)\)/.exec(second?.style.transform ?? "");
    const zoom = Number(match?.[1]);
    expect(zoom).toBeLessThan(1);
    expect(320 * zoom).toBeLessThanOrEqual(200);
  });

  test("fitMaxZoom lets a presented overview zoom in to fill the screen, centred (2026-11-17)", () => {
    // A low, wide overview (a collapsed ISA-95 overview, 900 × 300) on a 1920 × 1080 screen with
    // the floating bar's 70 px: at most 1 it left most of the screen empty.
    const overview = graph({
      nodes: [node("element:a", { x: 0, y: 0, width: 900, height: 300 })],
      layout: { width: 900, height: 300 },
    });
    area = { width: 1920, height: 1080 };
    renderWithI18n(
      <ViewCanvas
        graph={overview}
        fitAlign="middle"
        fitTop={70}
        fitMaxZoom={PRESENT_FIT_MAX_ZOOM}
        legend={false}
      />,
      i18n,
    );
    const shown = viewport();
    expect(PRESENT_FIT_MAX_ZOOM).toBeGreaterThan(1);
    expect(PRESENT_FIT_MAX_ZOOM).toBeLessThanOrEqual(2);
    // Limited by the width (1920 / 1.08 / 900 ≈ 1.98), so at the cap.
    expect(shown.zoom).toBe(PRESENT_FIT_MAX_ZOOM);
    // Centred across, and in the middle of the room below the bar.
    expect(shown.x).toBeCloseTo((1920 - 900 * shown.zoom) / 2, 5);
    expect(shown.y).toBeCloseTo(70 + (1010 - 300 * shown.zoom) / 2, 5);
    expect(cutOff(overview)).toEqual([]);
  });

  test("without fitMaxZoom the fit stays at most at 1; a large graph is fitted as before", () => {
    expect(
      fitViewport({ x: 0, y: 0, width: 900, height: 300 }, 1920, 1010, 0.1, "middle").zoom,
    ).toBe(1);
    const large = { x: 0, y: 0, width: 4000, height: 3000 };
    expect(fitViewport(large, 1920, 1010, 0.1, "middle", PRESENT_FIT_MAX_ZOOM)).toEqual(
      fitViewport(large, 1920, 1010, 0.1, "middle"),
    );
  });

  test("the handle zooms and fits from outside the canvas", () => {
    area = { width: 1600, height: 900 };
    const handle = createRef<ViewCanvasHandle>();
    renderWithI18n(<ViewCanvas graph={SMALL} ref={handle} />, i18n);
    const fitted = viewport();
    act(() => handle.current?.zoomIn());
    expect(viewport().zoom).toBeGreaterThan(1);
    act(() => handle.current?.zoomOut());
    act(() => handle.current?.zoomOut());
    expect(viewport().zoom).toBeLessThan(1);
    act(() => handle.current?.fit());
    expect(viewport()).toEqual(fitted);
  });
});
