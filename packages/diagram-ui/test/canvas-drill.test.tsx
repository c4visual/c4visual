// Semantic zoom: a new graph that follows an open starts where the opened item was drawn,
// its focus element in the item's place, and the viewport moves to the new graph's start view;
// with reduced motion it goes there at once. Keyboard focus lands on the new focus element. jsdom
// has no layout, and its matchMedia answers every query with "no", so the tests give the diagram
// area a size and stub the media query.
import {
  DRILL_DURATION,
  DRILL_WAIT,
  drillFocus,
  drillFromViewport,
  openedItem,
  READABLE_ZOOM,
  screenBox,
  startViewport,
  ViewCanvas,
  viewBounds,
} from "@c4visual/diagram-ui";
import type { ViewBox, ViewGraph, ViewGroup, ViewNode } from "@c4visual/views";
import { act, fireEvent, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { animatesDrill, answers } from "../src/canvas/drill";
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

/** L0: two department lanes with a system each. */
const L0 = graph({
  groups: [
    group("group:department:einkauf", "department:einkauf", {
      x: 0,
      y: 0,
      width: 400,
      height: 200,
    }),
    group("group:department:vertrieb", "department:vertrieb", {
      x: 420,
      y: 0,
      width: 400,
      height: 200,
    }),
  ],
  nodes: [
    node("element:erp", { x: 40, y: 60, width: 160, height: 56 }, {
      parent: "group:department:einkauf",
    } as Partial<ViewNode>),
    node("element:crm", { x: 460, y: 60, width: 160, height: 56 }, {
      parent: "group:department:vertrieb",
    } as Partial<ViewNode>),
  ],
  layout: { width: 820, height: 200 },
});

/** L1 of Vertrieb: its department group (the focus) and a system it uses beside it. */
const L1 = graph({
  groups: [
    group(
      "group:department:vertrieb",
      "department:vertrieb",
      { x: 0, y: 0, width: 600, height: 300 },
      { emphasis: "focus" },
    ),
  ],
  nodes: [
    node("element:crm", { x: 40, y: 60, width: 160, height: 56 }, {
      parent: "group:department:vertrieb",
    } as Partial<ViewNode>),
    node("element:erp", { x: 700, y: 120, width: 160, height: 56 }),
  ],
  layout: { width: 900, height: 300 },
});

/** L2 of the CRM: the system (the focus) and its partner. */
const L2 = graph({
  nodes: [
    node("element:crm", { x: 300, y: 100, width: 160, height: 56 }, { emphasis: "focus" }),
    node("element:erp", { x: 40, y: 100, width: 160, height: 56 }),
  ],
  layout: { width: 500, height: 260 },
});

// --- jsdom stand-ins -----------------------------------------------------------------------

const AREA = { width: 800, height: 600 };

/**
 * The diagram area and React Flow's elements inside it get the area's size: React Flow pans to a
 * focused node that is outside its pane, and a pane of the inline "100%" would have it pan on
 * almost every focus.
 */
function isArea(element: Element): boolean {
  return (
    element.classList.contains("react-flow") ||
    element.classList.contains("react-flow__renderer") ||
    element.firstElementChild?.classList.contains("react-flow") === true
  );
}

/** `matchMedia` answering the reduced-motion query with `reduce`. */
function stubMotion(reduce: boolean): void {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: reduce && query.includes("prefers-reduced-motion: reduce"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

beforeEach(() => {
  // d3-zoom's transitions interpolate over the zoom pane's size, which React Flow reads from its
  // bounding box (0 × 0 in jsdom, and the moving viewport NaN).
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
  return { x: Number(match[1]), y: Number(match[2] ?? 0), zoom: Number(match[3]) };
}

function expectViewport(actual: Viewport, expected: Viewport): void {
  expect(actual.x).toBeCloseTo(expected.x, 1);
  expect(actual.y).toBeCloseTo(expected.y, 1);
  expect(actual.zoom).toBeCloseTo(expected.zoom, 4);
}

function nodeElement(id: string): HTMLElement {
  const element = [...document.querySelectorAll<HTMLElement>(".react-flow__node")].find(
    (candidate) => candidate.dataset.id === id,
  );
  if (!element) throw new Error(`no node ${id}`);
  return element;
}

/** The start view of `view` in the test area, as the landscape starts it. */
function start(view: ViewGraph): Viewport {
  return startViewport(viewBounds(view) as ViewBox, AREA.width, AREA.height, 0.1, READABLE_ZOOM);
}

/** Opens `id` with Enter on the selected item, as the keyboard does. */
function openWithEnter(id: string): void {
  const element = nodeElement(id);
  act(() => element.focus());
  fireEvent.keyDown(element, { key: "Enter" });
}

function Canvas(props: { readonly graph: ViewGraph; readonly onOpen?: (id: string) => void }) {
  return (
    <ViewCanvas
      graph={props.graph}
      selection="group:department:vertrieb"
      onOpen={props.onOpen ?? (() => {})}
      minFitZoom={READABLE_ZOOM}
      legend={false}
      minimap={false}
    />
  );
}

// --- tests ---------------------------------------------------------------------------------

describe("drill-down geometry", () => {
  test("the new box is drawn inside the opened item's place, as large as fits, centred", () => {
    const rect = { x: 100, y: 50, width: 200, height: 100 };
    const from = drillFromViewport(rect, { x: 0, y: 0, width: 600, height: 300 }, 0.1, 2);
    expect(from.zoom).toBeCloseTo(1 / 3);
    const drawn = screenBox({ x: 0, y: 0, width: 600, height: 300 }, from);
    expect(drawn.x + drawn.width / 2).toBeCloseTo(200);
    expect(drawn.y + drawn.height / 2).toBeCloseTo(100);
    expect(drawn.width).toBeCloseTo(200);
    expect(drawn.height).toBeLessThanOrEqual(100);
    // The zoom stays within React Flow's limits.
    expect(drillFromViewport(rect, { x: 0, y: 0, width: 10, height: 10 }, 0.1, 2).zoom).toBe(2);
    expect(drillFromViewport(rect, { x: 0, y: 0, width: 9000, height: 9000 }, 0.1, 2).zoom).toBe(
      0.1,
    );
  });

  test("the focus element is the item with emphasis focus, else the opened element's item", () => {
    expect(drillFocus(L1)).toEqual({
      id: "group:department:vertrieb",
      box: { x: 0, y: 0, width: 600, height: 300 },
    });
    expect(drillFocus(L2)?.id).toBe("element:crm");
    expect(drillFocus(L0, "element:crm" as ViewNode["element"])?.id).toBe("element:crm");
    expect(drillFocus(L0)).toBeUndefined();
    const summary = graph({
      nodes: [
        node("summary:crm", { x: 0, y: 0, width: 10, height: 10 }, {
          element: "element:crm" as ViewNode["element"],
          summary: { kind: "leadingData", label: { text: "" }, elements: [] },
        } as Partial<ViewNode>),
      ],
    });
    expect(drillFocus(summary, "element:crm" as ViewNode["element"])).toBeUndefined();
  });

  test("an open is answered by the next other graph within DRILL_WAIT", () => {
    const open = openedItem(L0, "group:department:vertrieb", 1000);
    expect(open.box).toEqual({ x: 420, y: 0, width: 400, height: 200 });
    expect(open.element).toBe("department:vertrieb");
    expect(answers(open, L1, 1000 + DRILL_WAIT - 1)).toBe(true);
    expect(answers(open, L0, 1001)).toBe(false);
    expect(answers(open, L1, 1000 + DRILL_WAIT)).toBe(false);
    expect(answers(undefined, L1, 0)).toBe(false);
  });

  test("it moves only where the user does not prefer reduced motion", () => {
    // No `matchMedia` to ask: a window without one, and the global one with it taken away.
    expect(animatesDrill({} as Window)).toBe(false);
    vi.stubGlobal("matchMedia", undefined);
    expect(animatesDrill()).toBe(false);
    stubMotion(true);
    expect(animatesDrill()).toBe(false);
    stubMotion(false);
    expect(animatesDrill()).toBe(true);
  });
});

describe("drill-down on the canvas", () => {
  test("L0 to L1: starts at the opened lane, moves to the fit, focuses the new focus element", async () => {
    stubMotion(false);
    const onOpen = vi.fn();
    const { rerender } = renderWithI18n(<Canvas graph={L0} onOpen={onOpen} />, i18n);
    openWithEnter("group:department:vertrieb");
    expect(onOpen).toHaveBeenCalledWith("group:department:vertrieb");
    const before = viewport();

    rerender(<Canvas graph={L1} onOpen={onOpen} />);
    const lane = screenBox({ x: 420, y: 0, width: 400, height: 200 }, before);
    const from = drillFromViewport(lane, { x: 0, y: 0, width: 600, height: 300 }, 0.1, 2);
    expectViewport(viewport(), from);

    await waitFor(() => expectViewport(viewport(), start(L1)), { timeout: DRILL_DURATION * 5 });
    await waitFor(() =>
      expect(document.activeElement).toBe(nodeElement("group:department:vertrieb")),
    );
  });

  test("L1 to L2 by double click: the system card stays in place, then the fit", async () => {
    stubMotion(false);
    const { rerender } = renderWithI18n(<Canvas graph={L1} />, i18n);
    await waitFor(() => expectViewport(viewport(), start(L1)), { timeout: DRILL_DURATION * 5 });
    fireEvent.doubleClick(nodeElement("element:crm"));
    const before = viewport();

    rerender(<Canvas graph={L2} />);
    const card = screenBox({ x: 40, y: 60, width: 160, height: 56 }, before);
    const from = drillFromViewport(card, { x: 300, y: 100, width: 160, height: 56 }, 0.1, 2);
    expectViewport(viewport(), from);
    // The card keeps its place and size on screen.
    const drawn = screenBox({ x: 300, y: 100, width: 160, height: 56 }, viewport());
    expect(drawn.x).toBeCloseTo(card.x, 1);
    expect(drawn.width).toBeCloseTo(card.width, 1);

    await waitFor(() => expectViewport(viewport(), start(L2)), { timeout: DRILL_DURATION * 5 });
    await waitFor(() => expect(document.activeElement).toBe(nodeElement("element:crm")));
  });

  test("with reduced motion the new graph is fitted at once; the focus still lands", async () => {
    stubMotion(true);
    const { rerender } = renderWithI18n(<Canvas graph={L0} />, i18n);
    openWithEnter("group:department:vertrieb");
    rerender(<Canvas graph={L1} />);
    expectViewport(viewport(), start(L1));
    await waitFor(() =>
      expect(document.activeElement).toBe(nodeElement("group:department:vertrieb")),
    );
  });

  test("a new graph without an open, or after DRILL_WAIT, is fitted at once; focus stays", () => {
    stubMotion(false);
    const { rerender } = renderWithI18n(<Canvas graph={L0} />, i18n);
    rerender(<Canvas graph={L1} />);
    expectViewport(viewport(), start(L1));
    expect(document.activeElement).toBe(document.body);

    openWithEnter("group:department:vertrieb");
    const late = performance.now() + DRILL_WAIT + 1;
    vi.spyOn(performance, "now").mockReturnValue(late);
    rerender(<Canvas graph={L2} />);
    expectViewport(viewport(), start(L2));
    expect(document.activeElement).not.toBe(nodeElement("element:crm"));
  });
});

/** A graph without a focus element and without the opened lane: two systems. */
const OTHER = graph({
  nodes: [
    node("element:mes", { x: 40, y: 40, width: 160, height: 56 }),
    node("element:plm", { x: 300, y: 40, width: 160, height: 56 }),
  ],
  layout: { width: 500, height: 140 },
});

/** The canvas without a selection, the items of `openable` with an open button. */
function Openable(props: { readonly graph: ViewGraph; readonly openable: readonly string[] }) {
  return (
    <ViewCanvas
      graph={props.graph}
      selection={null}
      onOpen={() => {}}
      openable={new Set(props.openable)}
      minFitZoom={READABLE_ZOOM}
      legend={false}
      minimap={false}
    />
  );
}

function openButton(id: string): HTMLButtonElement {
  const button = [...document.querySelectorAll<HTMLButtonElement>("button.c4v-open")].find(
    (candidate) => candidate.dataset.open === id,
  );
  if (!button) throw new Error(`no open button for ${id}`);
  return button;
}

describe("drill-down through the open button", () => {
  // The opened item was the Tab stop; it stays the Tab stop at the new level (same id), so React
  // Flow gets a node with the Tab stop's state, not toFlow's.
  test("L0 to L1: the open button goes away, the focus lands on the lane, the Tab stop", async () => {
    stubMotion(true);
    const lane = "group:department:vertrieb";
    const { rerender } = renderWithI18n(<Openable graph={L0} openable={[lane]} />, i18n);
    act(() => nodeElement(lane).focus());
    const button = openButton(lane);
    act(() => button.focus());
    fireEvent.click(button);
    // The app shows the lane's level: it opens no further, so its button unmounts.
    rerender(<Openable graph={L1} openable={[]} />);
    await waitFor(() => expect(document.activeElement).toBe(nodeElement(lane)));
    expect(nodeElement(lane).tabIndex).toBe(0);
  });

  test("L1 to L2: the focus lands on the system card, not its open button", async () => {
    stubMotion(true);
    const crm = "element:crm";
    const { rerender } = renderWithI18n(<Openable graph={L1} openable={[crm]} />, i18n);
    act(() => nodeElement(crm).focus());
    const button = openButton(crm);
    act(() => button.focus());
    fireEvent.click(button);
    rerender(<Openable graph={L2} openable={[crm]} />);
    await waitFor(() => expect(document.activeElement).toBe(nodeElement(crm)));
  });

  test("without a focus element the first item, the default Tab stop, takes the focus", async () => {
    stubMotion(true);
    const lane = "group:department:vertrieb";
    const { rerender } = renderWithI18n(<Openable graph={L0} openable={[lane]} />, i18n);
    act(() => nodeElement(lane).focus());
    const button = openButton(lane);
    act(() => button.focus());
    fireEvent.click(button);
    rerender(<Openable graph={OTHER} openable={[]} />);
    await waitFor(() => expect(document.activeElement).toBe(nodeElement("element:mes")));
    expect(nodeElement("element:mes").tabIndex).toBe(0);
  });
});

/** The canvas beside a toolbar control, as on a page. */
function Page(props: { readonly graph: ViewGraph }) {
  return (
    <>
      <button type="button">Gruppierung</button>
      <Canvas graph={props.graph} />
    </>
  );
}

describe("an open the app does not answer", () => {
  test.each([
    ["a click", (button: HTMLElement) => fireEvent.pointerDown(button)],
    ["a key", (button: HTMLElement) => fireEvent.keyDown(button, { key: "Enter" })],
  ])(
    "is dropped on %s outside the canvas: the next graph is fitted at once, focus stays",
    async (_, press) => {
      stubMotion(false);
      const { rerender, getByRole } = renderWithI18n(<Page graph={L0} />, i18n);
      openWithEnter("group:department:vertrieb");
      const button = getByRole("button", { name: "Gruppierung" });
      act(() => button.focus());
      press(button);

      rerender(<Page graph={L1} />);
      expectViewport(viewport(), start(L1));
      await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
      expect(document.activeElement).toBe(button);
    },
  );
});
