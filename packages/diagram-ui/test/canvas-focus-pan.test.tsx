// Keyboard focus brings the focused item into the canvas: the viewport moves, at the same
// zoom, just far enough to show the item's box, also for a node inside a group, whose React Flow
// position is relative to that group. React Flow's own pan on focus centred on that relative
// position and so panned away from the node. A visible item and a click move nothing. When the
// area then changes size (Enter opens the side panel), the revealed item stays inside. jsdom has
// no layout and no ResizeObserver, so the tests give the diagram area a size (as
// canvas-drill.test.tsx does) and report its resizes; its `:focus-visible` matches every focused
// element.
import {
  DRILL_DURATION,
  READABLE_ZOOM,
  screenBox,
  startViewport,
  ViewCanvas,
  viewBounds,
} from "@c4visual/diagram-ui";
import type { ViewBox, ViewGraph, ViewGroup, ViewNode } from "@c4visual/views";
import { act, fireEvent, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { keepInView } from "../src/canvas/fit";
import { createI18n, renderWithI18n } from "./i18n";

const i18n = createI18n("de");

function node(id: string, layout: ViewBox, extra: Partial<ViewNode> = {}): ViewNode {
  return {
    id,
    element: id as ViewNode["element"],
    kind: "system",
    label: id,
    status: [],
    details: {},
    layout,
    ...extra,
  };
}

function group(id: string, element: string, layout: ViewBox, extra: Partial<ViewGroup> = {}) {
  return {
    id,
    kind: "department",
    element: element as ViewGroup["element"],
    label: { text: id },
    layout,
    ...extra,
  } as ViewGroup;
}

function graph(parts: Partial<ViewGraph>): ViewGraph {
  return { type: "landscape", nodes: [], edges: [], groups: [], badges: [], legend: [], ...parts };
}

const NEAR: ViewBox = { x: 40, y: 60, width: 160, height: 56 };
const FAR: ViewBox = { x: 1700, y: 1300, width: 160, height: 56 };

/**
 * Two department lanes far apart, a system in each: at the readable zoom the canvas starts at the
 * first lane, and the second lane's system lies outside it, to the right and below.
 */
const WIDE = graph({
  groups: [
    group("group:department:einkauf", "department:einkauf", {
      x: 0,
      y: 0,
      width: 400,
      height: 200,
    }),
    group("group:department:versand", "department:versand", {
      x: 1600,
      y: 1200,
      width: 400,
      height: 200,
    }),
  ],
  nodes: [
    node("element:erp", NEAR, { parent: "group:department:einkauf" } as Partial<ViewNode>),
    node("element:spediteur", FAR, { parent: "group:department:versand" } as Partial<ViewNode>),
  ],
  layout: { width: 2000, height: 1400 },
});

/** The level a drill-down into Versand shows: its lane is the focus element, far from the start. */
const WIDE_L1 = graph({
  groups: [
    group(
      "group:department:versand",
      "department:versand",
      { x: 1600, y: 1200, width: 400, height: 200 },
      { emphasis: "focus" },
    ),
  ],
  nodes: [
    node("element:spediteur", FAR, { parent: "group:department:versand" } as Partial<ViewNode>),
    node("element:erp", NEAR),
  ],
  layout: { width: 2000, height: 1400 },
});

/** The size of the diagram area; a test narrows it and reports the resize. */
const AREA = { width: 800, height: 600 };

/** Records every observer, so a test can report a resize of the diagram area. */
class RecordingResizeObserver {
  static readonly all = new Set<RecordingResizeObserver>();
  readonly callback: ResizeObserverCallback;
  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    RecordingResizeObserver.all.add(this);
  }
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {
    RecordingResizeObserver.all.delete(this);
  }
}

/** The area changes size, and its observers hear about it. */
function resizeArea(width: number, height: number): void {
  AREA.width = width;
  AREA.height = height;
  act(() => {
    for (const observer of RecordingResizeObserver.all) {
      observer.callback([], observer as unknown as ResizeObserver);
    }
  });
}

function isArea(element: Element): boolean {
  return (
    element.classList.contains("react-flow") ||
    element.classList.contains("react-flow__renderer") ||
    element.firstElementChild?.classList.contains("react-flow") === true
  );
}

const scrolled = vi.fn();

beforeEach(() => {
  AREA.width = 800;
  AREA.height = 600;
  RecordingResizeObserver.all.clear();
  vi.stubGlobal("ResizeObserver", RecordingResizeObserver);
  const box = Element.prototype.getBoundingClientRect;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    if (!isArea(this)) return box.call(this);
    const { width, height } = AREA;
    return { x: 0, y: 0, top: 0, left: 0, right: width, bottom: height, width, height } as DOMRect;
  });
  const inline = (element: HTMLElement, dimension: "width" | "height") =>
    Number.parseFloat(element.style[dimension]) || 1;
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return isArea(this) ? AREA.width : inline(this, "width");
  });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return isArea(this) ? AREA.height : inline(this, "height");
  });
  // jsdom has no scrollIntoView; the canvas calls it where there is one.
  scrolled.mockClear();
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    configurable: true,
    writable: true,
    value(this: Element, options: unknown) {
      scrolled(this, options);
    },
  });
});

afterEach(() => {
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
});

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
  return { x: Number(match[1]), y: Number(match[2] ?? 0), zoom: Number(match[3]) };
}

function expectViewport(actual: Viewport, expected: Viewport): void {
  expect(actual.x).toBeCloseTo(expected.x, 1);
  expect(actual.y).toBeCloseTo(expected.y, 1);
  expect(actual.zoom).toBeCloseTo(expected.zoom, 4);
}

/** Whether `box` (graph coordinates) is drawn fully inside the diagram area. */
function expectInside(box: ViewBox, shown: Viewport): void {
  const drawn = screenBox(box, shown);
  expect(drawn.x).toBeGreaterThanOrEqual(0);
  expect(drawn.y).toBeGreaterThanOrEqual(0);
  expect(drawn.x + drawn.width).toBeLessThanOrEqual(AREA.width);
  expect(drawn.y + drawn.height).toBeLessThanOrEqual(AREA.height);
}

function nodeElement(id: string): HTMLElement {
  const element = [...document.querySelectorAll<HTMLElement>(".react-flow__node")].find(
    (candidate) => candidate.dataset.id === id,
  );
  if (!element) throw new Error(`no node ${id}`);
  return element;
}

function start(view: ViewGraph): Viewport {
  return startViewport(viewBounds(view) as ViewBox, AREA.width, AREA.height, 0.1, READABLE_ZOOM);
}

function frame(): Promise<void> {
  return act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
}

function Canvas(props: {
  readonly graph: ViewGraph;
  readonly selection?: string;
  readonly onOpen?: (id: string) => void;
}) {
  return (
    <ViewCanvas
      graph={props.graph}
      selection={props.selection ?? null}
      onOpen={props.onOpen ?? (() => {})}
      minFitZoom={READABLE_ZOOM}
      legend={false}
      minimap={false}
    />
  );
}

/** A canvas that keeps its own selection, as a page does: Enter selects the focused card. */
function Selecting() {
  const [selection, setSelection] = useState<string | null>(null);
  return (
    <ViewCanvas
      graph={WIDE}
      selection={selection}
      onSelect={setSelection}
      onOpen={() => {}}
      minFitZoom={READABLE_ZOOM}
      legend={false}
      minimap={false}
    />
  );
}

describe("keyboard focus on the canvas", () => {
  test("a focused node of a group outside the canvas is brought inside, at the same zoom", async () => {
    renderWithI18n(<Canvas graph={WIDE} />, i18n);
    const before = start(WIDE);
    expectViewport(viewport(), before);
    expect(before.zoom).toBe(READABLE_ZOOM);

    const far = nodeElement("element:spediteur");
    act(() => far.focus());
    const shown = viewport();
    expectViewport(shown, keepInView(before, FAR, AREA.width, AREA.height));
    expectInside(FAR, shown);
    // The page then scrolls to the item, in case it is still outside the window.
    await frame();
    expect(scrolled).toHaveBeenCalledWith(far, { block: "nearest", inline: "nearest" });
  });

  test("an item that is inside the canvas moves nothing", () => {
    renderWithI18n(<Canvas graph={WIDE} />, i18n);
    act(() => nodeElement("element:erp").focus());
    expectViewport(viewport(), start(WIDE));
  });

  test("the arrow keys, Home and End bring each focused item inside", () => {
    renderWithI18n(<Canvas graph={WIDE} />, i18n);
    const near = nodeElement("element:erp");
    act(() => near.focus());

    fireEvent.keyDown(near, { key: "End" });
    const far = nodeElement("element:spediteur");
    expect(document.activeElement).toBe(far);
    expectInside(FAR, viewport());

    fireEvent.keyDown(far, { key: "Home" });
    const lane = nodeElement("group:department:einkauf");
    expect(document.activeElement).toBe(lane);
    expectInside({ x: 0, y: 0, width: 400, height: 200 }, viewport());

    fireEvent.keyDown(lane, { key: "ArrowDown" });
    fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
    fireEvent.keyDown(document.activeElement as Element, { key: "ArrowDown" });
    expect(document.activeElement).toBe(far);
    expectInside(FAR, viewport());
  });

  test("Enter on a revealed card: its side panel narrows the canvas, the card stays inside", () => {
    renderWithI18n(<Selecting />, i18n);
    const far = nodeElement("element:spediteur");
    act(() => far.focus());
    const revealed = viewport();
    expectInside(FAR, revealed);

    // Enter selects the card; the element panel (360px and its gap) opens beside the diagram.
    fireEvent.keyDown(far, { key: "Enter" });
    resizeArea(AREA.width - 380, AREA.height);
    const narrowed = viewport();
    expect(narrowed.zoom).toBeCloseTo(revealed.zoom, 4);
    expectInside(FAR, narrowed);

    // The panel closes: the card is still inside, and the wider area is not fitted again.
    resizeArea(800, 600);
    expectInside(FAR, viewport());
    expect(viewport().zoom).toBeCloseTo(revealed.zoom, 4);
  });

  test("a resize after the user zoomed on from a revealed card keeps the centre, as before", () => {
    renderWithI18n(<Canvas graph={WIDE} />, i18n);
    act(() => nodeElement("element:spediteur").focus());
    const revealed = viewport();
    // The user zooms in: the viewport is no longer the one the focus left.
    fireEvent.keyDown(nodeElement("element:spediteur"), { key: "+" });
    const zoomed = viewport();
    expect(zoomed.zoom).toBeGreaterThan(revealed.zoom);

    resizeArea(AREA.width - 380, AREA.height);
    expectViewport(viewport(), { x: zoomed.x - 190, y: zoomed.y, zoom: zoomed.zoom });
  });

  test("a focus that is not from the keyboard (a click) moves nothing", async () => {
    renderWithI18n(<Canvas graph={WIDE} />, i18n);
    const matches = Element.prototype.matches;
    vi.spyOn(Element.prototype, "matches").mockImplementation(function (
      this: Element,
      selector: string,
    ) {
      return selector === ":focus-visible" ? false : matches.call(this, selector);
    });
    act(() => nodeElement("element:spediteur").focus());
    expectViewport(viewport(), start(WIDE));
    await frame();
    expect(scrolled).not.toHaveBeenCalled();
  });

  test("a drill-down by keyboard ends with its focus element inside the canvas", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const { rerender } = renderWithI18n(
      <Canvas graph={WIDE} selection="group:department:versand" />,
      i18n,
    );
    const lane = nodeElement("group:department:versand");
    act(() => lane.focus());
    fireEvent.keyDown(lane, { key: "Enter" });

    rerender(<Canvas graph={WIDE_L1} selection="group:department:versand" />);
    await waitFor(() =>
      expect(document.activeElement).toBe(nodeElement("group:department:versand")),
    );
    const box = { x: 1600, y: 1200, width: 400, height: 200 };
    const aim = keepInView(start(WIDE_L1), box, AREA.width, AREA.height);
    await waitFor(() => expectViewport(viewport(), aim), { timeout: DRILL_DURATION * 5 });
    expectInside(box, viewport());
  });
});
