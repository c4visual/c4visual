// The modeler's first fit keeps the pool's and lanes' titles and the flow clear of the
// palette (upper left) and the bpmn.io watermark (lower right): the whole diagram in the larger
// free area beside them. jsdom has no layout, so the tests give the canvas, the palette and the
// watermark the sizes the 1440 × 1000 process editor (933 × 420 canvas, two-column palette) and
// a 390px phone (342 × 520) draw; the free areas and the viewbox are checked as numbers.
// Below a readable minimum the first fit starts at the first task at that minimum instead.
// the handle's scroll to an element targets the same free areas, at the editor's desktop
// (933 × 420) and phone (260 × 404, 324 × 404) canvases.
import type { BpmnModelerHandle } from "@c4visual/diagram-ui";
import { act } from "@testing-library/react";
import type Modeler from "bpmn-js/lib/Modeler";
import { createRef } from "react";
import { describe, expect, test, vi } from "vitest";
import {
  type CanvasArea,
  fitViewbox,
  freeAreas,
  scrollOffset,
  startViewbox,
} from "../src/bpmn/modeler-fit";
import type { SelectionService } from "../src/bpmn/modeler-services";
import type {
  CanvasBounds,
  CanvasService,
  CanvasViewbox,
  ElementRegistryService,
  ViewerElement,
} from "../src/bpmn/viewer-services";
import {
  type BpmnModelerTestProps,
  collapsedSubProcessXml,
  hundredPixelTasksXml,
  O2C_TASKS,
  orderToCashXml,
  renderBpmnModeler,
} from "./bpmn-test-utils";

/** bpmn-js's palette (two columns, 20px from the corner) and watermark (15px from the corner). */
const PALETTE: CanvasArea = { x: 20, y: 20, width: 94, height: 335 };
const watermarkOf = (width: number, height: number): CanvasArea => ({
  x: width - 15 - 60,
  y: height - 15 - 23,
  width: 60,
  height: 23,
});
const DESKTOP = { width: 933, height: 420 };
const NARROW = { width: 342, height: 520 };
/** A wide two-lane diagram, as the generator draws one (diagram coordinates). */
const INNER: CanvasBounds = { x: 40, y: 30, width: 1154, height: 500 };

/** Where `box` (diagram coordinates) lands on the canvas under `viewbox`, in canvas pixels. */
function onCanvas(box: CanvasBounds, viewbox: CanvasBounds, size: typeof DESKTOP): CanvasArea {
  const scale = size.width / viewbox.width;
  return {
    x: (box.x - viewbox.x) * scale,
    y: (box.y - viewbox.y) * scale,
    width: box.width * scale,
    height: box.height * scale,
  };
}

function overlaps(a: CanvasArea, b: CanvasArea): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function inside(a: CanvasArea, size: typeof DESKTOP): boolean {
  // Half a pixel: the Modeler's viewbox comes back through its rounded transform attribute.
  const near = 0.5;
  return (
    a.x >= -near &&
    a.y >= -near &&
    a.x + a.width <= size.width + near &&
    a.y + a.height <= size.height + near
  );
}

/** The fit `fitBesidePalette` picks: the free area with the largest scale. */
function bestFit(size: typeof DESKTOP, inner: CanvasBounds = INNER): CanvasBounds {
  return freeAreas(size, PALETTE, watermarkOf(size.width, size.height))
    .map((area) => fitViewbox(inner, size, area))
    .reduce((best, fit) => (fit.width < best.width ? fit : best));
}

describe("free areas and the fit", () => {
  test("without overlays the fit is diagram-js's centred fit-viewport", () => {
    const size = DESKTOP;
    expect(freeAreas(size, undefined, undefined)).toEqual([{ x: 0, y: 0, ...size }]);
    const scale = Math.min(1, size.width / INNER.width, size.height / INNER.height);
    // diagram-js Canvas#_fitViewport with `center`.
    expect(fitViewbox(INNER, size, { x: 0, y: 0, ...size })).toEqual({
      x: INNER.x + INNER.width / 2 - size.width / scale / 2,
      y: INNER.y + INNER.height / 2 - size.height / scale / 2,
      width: size.width / scale,
      height: size.height / scale,
    });
  });

  test("right of or below the palette, above or left of the watermark, with the overlays' margins", () => {
    // Palette: 20 + 94 + 20 = 134 wide, 20 + 335 + 20 = 375 tall. Watermark: from 933 - 15 - 60
    // - 15 = 843 on the right, from 420 - 15 - 23 - 15 = 367 at the bottom. Below the palette and
    // above the watermark nothing is left at this height.
    expect(freeAreas(DESKTOP, PALETTE, watermarkOf(DESKTOP.width, DESKTOP.height))).toEqual([
      { x: 134, y: 0, width: 799, height: 367 },
      { x: 134, y: 0, width: 709, height: 420 },
      { x: 0, y: 375, width: 843, height: 45 },
    ]);
  });

  test("a wide panel shows the whole diagram right of the palette and clear of the watermark", () => {
    const viewbox = bestFit(DESKTOP);
    const diagram = onCanvas(INNER, viewbox, DESKTOP);
    expect(diagram.x).toBeCloseTo(134);
    expect(inside(diagram, DESKTOP)).toBe(true);
    expect(overlaps(diagram, PALETTE)).toBe(false);
    expect(overlaps(diagram, watermarkOf(DESKTOP.width, DESKTOP.height))).toBe(false);
    // Smaller than the plain fit (933 / 1154), as the palette's column is left free.
    expect(DESKTOP.width / viewbox.width).toBeCloseTo(799 / 1154);
  });

  test("a narrow panel shows it below the palette, which keeps it larger than right of it", () => {
    const viewbox = bestFit(NARROW);
    const diagram = onCanvas(INNER, viewbox, NARROW);
    expect(diagram.y).toBeGreaterThanOrEqual(375);
    expect(inside(diagram, NARROW)).toBe(true);
    expect(overlaps(diagram, PALETTE)).toBe(false);
    expect(overlaps(diagram, watermarkOf(NARROW.width, NARROW.height))).toBe(false);
    expect(NARROW.width / viewbox.width).toBeGreaterThan((NARROW.width - 134) / INNER.width);
  });

  test("a small diagram is not zoomed in beyond scale 1 and stays centred in its area", () => {
    const small = { x: 0, y: 0, width: 300, height: 200 };
    const viewbox = bestFit(DESKTOP, small);
    expect(viewbox.width).toBe(DESKTOP.width);
    const diagram = onCanvas(small, viewbox, DESKTOP);
    expect(diagram.x + diagram.width / 2).toBeCloseTo(134 + 799 / 2);
    expect(overlaps(diagram, PALETTE)).toBe(false);
  });

  test("a canvas the overlays fill falls back to the whole canvas", () => {
    const tiny = { width: 100, height: 300 };
    expect(freeAreas(tiny, PALETTE, watermarkOf(tiny.width, tiny.height))).toEqual([
      { x: 0, y: 0, ...tiny },
    ]);
  });
});

/** The start `fitBesidePalette` picks below `minimum`, with the editor's overlays. */
function startAt(size: typeof DESKTOP, minimum: number, first?: CanvasBounds, inner = INNER) {
  const areas = freeAreas(size, PALETTE, watermarkOf(size.width, size.height));
  return startViewbox(inner, size, areas, minimum, first, PALETTE);
}

/** The pool's and lanes' title strip (their leftmost 2 × 30px, the whole height) on the canvas. */
function titleStrip(inner: CanvasBounds, viewbox: CanvasBounds, size: typeof DESKTOP) {
  return onCanvas({ ...inner, width: 60 }, viewbox, size);
}

describe("the start at a readable minimum", () => {
  /** INNER's first task: right of the pool's and lanes' title strips, in the upper lane. */
  const FIRST: CanvasBounds = { x: 220, y: 80, width: 100, height: 80 };

  test("a wide panel starts at the pool's leading edge right of the palette, the first task whole", () => {
    // The whole fit (799 / 1154, about 0.69) is below 0.8: the diagram (923 × 400 at 0.8) fits
    // neither the 799 × 367 area right of the palette nor the 709 × 420 one left of the watermark
    // across; the 799 × 367 one shows more of it.
    const viewbox = startAt(DESKTOP, 0.8, FIRST);
    expect(DESKTOP.width / viewbox.width).toBeCloseTo(0.8);
    const diagram = onCanvas(INNER, viewbox, DESKTOP);
    expect(diagram.x).toBeCloseTo(134);
    expect(diagram.y).toBeCloseTo(0);
    expect(overlaps(diagram, PALETTE)).toBe(false);
    const task = onCanvas(FIRST, viewbox, DESKTOP);
    expect(inside(task, { width: 134 + 799, height: 367 })).toBe(true);
    expect(overlaps(task, watermarkOf(DESKTOP.width, DESKTOP.height))).toBe(false);
  });

  test("an axis the diagram fits at the minimum is centred in the area", () => {
    // An order-to-cash-like pool: 928 × 272 at 0.8, which fits the 367px height.
    const flat: CanvasBounds = { x: 160, y: 60, width: 1160, height: 340 };
    const task: CanvasBounds = { x: 320, y: 105, width: 100, height: 80 };
    const viewbox = startAt(DESKTOP, 0.8, task, flat);
    const diagram = onCanvas(flat, viewbox, DESKTOP);
    expect(diagram.x).toBeCloseTo(134);
    expect(diagram.y + diagram.height / 2).toBeCloseTo(367 / 2);
    expect(overlaps(diagram, PALETTE)).toBe(false);
  });

  test("a narrow panel starts below the palette, where the first task is whole without cutting the titles", () => {
    // Right of the palette (208px) the first task only fits when the start is at the task, which
    // would put the pool's and lanes' titles under the palette: below it (252 × 145) both show.
    const viewbox = startAt(NARROW, 0.8, FIRST);
    expect(NARROW.width / viewbox.width).toBeCloseTo(0.8);
    const diagram = onCanvas(INNER, viewbox, NARROW);
    expect(diagram.x).toBeCloseTo(0);
    expect(diagram.y).toBeCloseTo(375);
    expect(overlaps(diagram, PALETTE)).toBe(false);
    const task = onCanvas(FIRST, viewbox, NARROW);
    expect(inside(task, { width: 252, height: 520 })).toBe(true);
    expect(task.y).toBeGreaterThanOrEqual(375);
  });

  test("a narrow panel with the first task in a lower lane keeps the titles off the palette", () => {
    // Neither area shows the first task whole from the pool's edge: right of the palette (208px)
    // across, below it (145px) down. At the task right of the palette the titles would lie under
    // the palette's column, below it beside its rows: the start keeps them just left of the canvas.
    const lower: CanvasBounds = { x: 220, y: 250, width: 100, height: 80 };
    const viewbox = startAt(NARROW, 0.8, lower);
    expect(NARROW.width / viewbox.width).toBeCloseTo(0.8);
    expect(overlaps(titleStrip(INNER, viewbox, NARROW), PALETTE)).toBe(false);
    const task = onCanvas(lower, viewbox, NARROW);
    expect(inside(task, NARROW)).toBe(true);
    expect(overlaps(task, PALETTE)).toBe(false);
    expect(overlaps(task, watermarkOf(NARROW.width, NARROW.height))).toBe(false);
  });

  // The process editor's canvas at 390px, as the browser lays it out (E2E measurement):
  // 324px wide with the page's rail wrapped above it, 260px beside the rail. The palette
  // leaves a strip of 190px or 126px right of it and 29px below it.
  test.each([324, 260])(
    "a %ipx phone canvas, too narrow for the titles and the first task, starts at the pool's edge right of the palette",
    (width) => {
      const size = { width, height: 404 };
      // The example's order-to-cash: at 0.8 its first task ends 208px after the pool's edge.
      const pool: CanvasBounds = { x: 160, y: 60, width: 1160, height: 340 };
      const startEvent: CanvasBounds = { x: 232, y: 127, width: 36, height: 36 };
      const task: CanvasBounds = { x: 320, y: 105, width: 100, height: 80 };
      const viewbox = startAt(size, 0.8, task, pool);
      expect(size.width / viewbox.width).toBeCloseTo(0.8);
      const diagram = onCanvas(pool, viewbox, size);
      expect(diagram.x).toBeCloseTo(134);
      // Centred down the strip above the watermark (404 - 15 - 23 - 15 = 351px).
      expect(diagram.y + diagram.height / 2).toBeCloseTo(351 / 2);
      const strip = titleStrip(pool, viewbox, size);
      expect(inside(strip, size)).toBe(true);
      expect(overlaps(strip, PALETTE)).toBe(false);
      const start = onCanvas(startEvent, viewbox, size);
      expect(inside(start, size)).toBe(true);
      expect(overlaps(start, PALETTE)).toBe(false);
      // The first task continues past the canvas's right edge: the user pans to it.
      const first = onCanvas(task, viewbox, size);
      expect(first.x + first.width).toBeGreaterThan(size.width);
      expect(overlaps(first, PALETTE)).toBe(false);
    },
  );

  test.each([
    ["wide", DESKTOP],
    ["narrow", NARROW],
  ] as const)("a %s panel never starts with the titles under the palette", (_name, size) => {
    // First tasks across the whole diagram, lane by lane and column by column.
    for (let x = 100; x <= 1100; x += 125) {
      for (let y = 40; y <= 450; y += 45) {
        const viewbox = startAt(size, 0.8, { x, y, width: 100, height: 80 });
        expect(overlaps(titleStrip(INNER, viewbox, size), PALETTE), `${x}, ${y}`).toBe(false);
      }
    }
  });

  test("a first task far from the leading edge starts there, with room for its overlays", () => {
    const far: CanvasBounds = { x: 1000, y: 80, width: 100, height: 80 };
    const viewbox = startAt(DESKTOP, 0.8, far);
    const task = onCanvas(far, viewbox, DESKTOP);
    // Right of the palette the titles lie far left of the canvas, so of the two areas there the
    // one showing more of the diagram: 32px after its start.
    expect(overlaps(titleStrip(INNER, viewbox, DESKTOP), PALETTE)).toBe(false);
    expect(task.x).toBeCloseTo(134 + 32);
    expect(inside(task, DESKTOP)).toBe(true);
  });

  test("without tasks or overlays the start is the diagram's upper left corner", () => {
    const size = { width: 600, height: 300 };
    const viewbox = startViewbox(INNER, size, [{ x: 0, y: 0, ...size }], 0.8);
    expect(viewbox).toEqual({
      x: INNER.x,
      y: INNER.y,
      width: size.width / 0.8,
      height: size.height / 0.8,
    });
  });
});

/** The free areas of the editor's canvas `size`, with bpmn-js's palette and watermark. */
function areasOf(size: typeof DESKTOP): CanvasArea[] {
  return freeAreas(size, PALETTE, watermarkOf(size.width, size.height));
}

/** `box` lies whole in one of `areas` (half a pixel of slack, as `inside`). */
function wholeIn(box: CanvasArea, areas: readonly CanvasArea[]): boolean {
  const near = 0.5;
  return areas.some(
    (area) =>
      box.x >= area.x - near &&
      box.y >= area.y - near &&
      box.x + box.width <= area.x + area.width + near &&
      box.y + box.height <= area.y + area.height + near,
  );
}

/** `box` after the scroll `scrollOffset` picks for it in `size`. */
function scrolled(box: CanvasArea, size: typeof DESKTOP): CanvasArea {
  const { dx, dy } = scrollOffset(box, areasOf(size));
  return { ...box, x: box.x + dx, y: box.y + dy };
}

// Diagram-js's `scrollToElement` measures against the whole canvas, whose upper left the
// palette covers; the modeler's scroll targets the free areas beside the palette and the watermark.
describe("the scroll to an element", () => {
  /** A task at the readable minimum (0.8): 80 × 64 canvas pixels. */
  const TASK = { width: 80, height: 64 };
  /** The process editor's canvas on a 390px phone: beside the rail, and with the rail wrapped. */
  const PHONES = [
    { width: 260, height: 404 },
    { width: 324, height: 404 },
  ];

  test("an element scrolled in from the left lands right of the palette, with diagram-js's room", () => {
    // diagram-js alone: left edge at 100px, under the palette (20 to 114px).
    const task = scrolled({ x: -300, y: 150, ...TASK }, DESKTOP);
    expect(task).toEqual({ x: 134 + 100, y: 150, ...TASK });
    expect(overlaps(task, PALETTE)).toBe(false);
    // Where diagram-js puts it (100, 100): out from under the palette.
    expect(scrolled({ x: 100, y: 100, ...TASK }, DESKTOP).x).toBe(134 + 100);
  });

  test("from the right or from below it lands above the watermark, 100px inside the area", () => {
    // Right of the canvas: the area above the watermark reaches the canvas's right edge.
    expect(scrolled({ x: 1200, y: 150, ...TASK }, DESKTOP)).toEqual({
      x: DESKTOP.width - 100 - TASK.width,
      y: 150,
      ...TASK,
    });
    // Over the watermark's corner: up, above its margin (367px).
    const corner = scrolled({ x: 850, y: 370, ...TASK }, DESKTOP);
    expect(corner).toEqual({ x: 850, y: 367 - 100 - TASK.height, ...TASK });
    expect(overlaps(corner, watermarkOf(DESKTOP.width, DESKTOP.height))).toBe(false);
    // Below the canvas, left of the watermark: the area left of it is the full height.
    expect(scrolled({ x: 400, y: 600, ...TASK }, DESKTOP)).toEqual({
      x: 400,
      y: DESKTOP.height - 100 - TASK.height,
      ...TASK,
    });
  });

  test.each([DESKTOP, NARROW, ...PHONES])(
    "on a $width × $height canvas a task lands whole in a free area, and one already there is not moved",
    (size) => {
      const areas = areasOf(size);
      const watermark = watermarkOf(size.width, size.height);
      let stayed = 0;
      // Tasks all over the canvas and around it.
      for (let x = -200; x <= size.width + 200; x += 23) {
        for (let y = -200; y <= size.height + 200; y += 29) {
          const from = { x, y, ...TASK };
          const to = scrolled(from, size);
          expect(wholeIn(to, areas), `${x}, ${y}`).toBe(true);
          expect(overlaps(to, PALETTE), `${x}, ${y}`).toBe(false);
          expect(overlaps(to, watermark), `${x}, ${y}`).toBe(false);
          if (!wholeIn(from, areas)) continue;
          expect(to, `${x}, ${y}`).toEqual(from);
          stayed += 1;
        }
      }
      expect(stayed).toBeGreaterThan(0);
    },
  );

  test.each(PHONES)(
    "a $width px phone canvas shows a task in the strip right of the palette",
    (size) => {
      // diagram-js alone: the padded canvas is narrower than a task, so its corner goes to
      // (100, 100), mostly under the palette.
      const strip = { x: 134, y: 0, width: size.width - 134, height: 404 - 15 - 23 - 15 };
      expect(areasOf(size)[0]).toEqual(strip);
      // The first task of the order-to-cash at the first fit: past the canvas's right edge.
      const task = scrolled({ x: 262, y: 75.5, ...TASK }, size);
      // As much room as the strip has on both sides, at most 100px.
      const room = Math.min(100, (strip.width - TASK.width) / 2);
      expect(task).toEqual({ x: size.width - room - TASK.width, y: 75.5, ...TASK });
      expect(wholeIn(task, [strip])).toBe(true);
      // From the left it lands after the palette, in the free area with the shorter scroll (on
      // the wider canvas the one left of the watermark, 100px wide: 10px of room).
      const left = scrolled({ x: -400, y: 75.5, ...TASK }, size);
      expect(wholeIn(left, [strip])).toBe(true);
      expect(left.x).toBe(134 + (size.width === 324 ? 10 : room));
    },
  );

  test("an element larger than every area starts at the area that shows most of it", () => {
    // The order-to-cash's pool at 0.8 (928 × 272), panned away: its leading edge right of the
    // palette, down the middle of the area above the watermark (367px high).
    const pool = scrolled({ x: -500, y: -300, width: 928, height: 272 }, DESKTOP);
    expect(pool.x).toBe(134);
    expect(pool.y).toBe((367 - 272) / 2);
    // A task zoomed in on the phone (135px in a 126px strip): its left edge at the strip's start.
    const zoomed = scrolled({ x: 300, y: 500, width: 135, height: 108 }, PHONES[0] ?? DESKTOP);
    expect(zoomed.x).toBe(134);
    expect(overlaps(zoomed, PALETTE)).toBe(false);
  });

  test("a pool or lane whose leading edge shows near the area's start is not moved", () => {
    // As the first fit leaves them: the pool at the area's start, a lane 24px (its title strip
    // at 0.8) after it; both continue past the canvas's right edge.
    const pool = { x: 134, y: 47.5, width: 928, height: 272 };
    const lane = { x: 158, y: 47.5, width: 904, height: 136 };
    expect(scrolled(pool, DESKTOP)).toEqual(pool);
    expect(scrolled(lane, DESKTOP)).toEqual(lane);
    // Further in than 100px, the lane goes back to the area's start.
    expect(scrolled({ ...lane, x: 400 }, DESKTOP).x).toBe(134);
  });

  test("without overlays the area is the whole canvas", () => {
    const whole = freeAreas(DESKTOP, undefined, undefined);
    expect(scrollOffset({ x: 20, y: 20, ...TASK }, whole)).toEqual({ dx: 0, dy: 0 });
    expect(scrollOffset({ x: -50, y: 20, ...TASK }, whole)).toEqual({ dx: 150, dy: 0 });
  });
});

/** The overlay boxes (page pixels) jsdom cannot lay out, as the browser draws them. */
function layOut(container: HTMLElement, size: typeof DESKTOP) {
  const at = (element: Element | null, box: CanvasArea) => {
    if (element === null) throw new Error("missing overlay");
    vi.spyOn(element, "getBoundingClientRect").mockReturnValue(
      DOMRect.fromRect({ x: 98 + box.x, y: 332 + box.y, width: box.width, height: box.height }),
    );
  };
  const host = container.querySelector(".bjs-container")?.parentElement ?? null;
  at(host, { x: 0, y: 0, ...size });
  at(container.querySelector(".djs-palette"), PALETTE);
  at(container.querySelector(".bjs-powered-by"), watermarkOf(size.width, size.height));
}

/** The pool and lanes of the example's order-to-cash, from the Modeler. */
/** Pinned diagram-js 15.28.1 Canvas.viewbox()/zoom() round reports to 3 decimals.
 * The actual SVG transform retains its precision (Canvas.js1307/1497); test rendered bounds
 * against that matrix, retaining the existing half-pixel geometry tolerance.
 */
function viewportMatrix(modeler: Modeler): DOMMatrix {
  const host = modeler.get<{ getContainer(): HTMLElement }>("canvas").getContainer();
  const viewport = host.querySelector<SVGGElement>(".viewport");
  const matrix = viewport?.transform.baseVal.consolidate()?.matrix;
  if (!matrix) throw new Error("Missing actual SVG viewport transform");
  return matrix;
}

function renderedOnCanvas(modeler: Modeler, box: CanvasBounds): CanvasArea {
  const matrix = viewportMatrix(modeler);
  const points = [
    [box.x, box.y],
    [box.x + box.width, box.y],
    [box.x, box.y + box.height],
    [box.x + box.width, box.y + box.height],
  ].map(([x = 0, y = 0]) => ({
    x: matrix.a * x + matrix.c * y + matrix.e,
    y: matrix.b * x + matrix.d * y + matrix.f,
  }));
  const x = Math.min(...points.map((point) => point.x));
  const y = Math.min(...points.map((point) => point.y));
  return {
    x,
    y,
    width: Math.max(...points.map((point) => point.x)) - x,
    height: Math.max(...points.map((point) => point.y)) - y,
  };
}

function titles(modeler: Modeler): CanvasBounds[] {
  return modeler
    .get<ElementRegistryService>("elementRegistry")
    .filter((element: ViewerElement) => /^(Participant|Lane)_/.test(element.id))
    .map(({ x = 0, y = 0, width = 0, height = 0 }) => ({ x, y, width, height }));
}

describe("BpmnModelerView fits beside the palette", () => {
  /** The view, hidden at first (jsdom: no size), and its ResizeObserver callback. */
  async function hiddenModeler(props: Partial<BpmnModelerTestProps> = {}) {
    let resize = () => {};
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const rendered = await renderBpmnModeler({ xml: orderToCashXml, ...props });
    const canvas = rendered.modeler.get<CanvasService>("canvas");
    // jsdom's SVG boxes are empty: the diagram's bounds are those of its shapes (diagram-js reads
    // them from the active layer's getBBox), not of the root, which is not drawn.
    const shapes = rendered.modeler
      .get<ElementRegistryService>("elementRegistry")
      .filter(
        (element) =>
          element.x !== undefined && element.width !== undefined && element.waypoints === undefined,
      )
      .map(({ x = 0, y = 0, width = 0, height = 0 }) => ({ x, y, width, height }));
    const left = Math.min(...shapes.map(({ x }) => x));
    const top = Math.min(...shapes.map(({ y }) => y));
    const bounds = {
      x: left,
      y: top,
      width: Math.max(...shapes.map(({ x, width }) => x + width)) - left,
      height: Math.max(...shapes.map(({ y, height }) => y + height)) - top,
    };
    vi.spyOn(SVGElement.prototype as SVGGraphicsElement, "getBBox").mockReturnValue(
      DOMRect.fromRect(bounds),
    );
    /** Gives every canvas (also a later Modeler's) `size`. */
    const sized = (size: typeof DESKTOP) =>
      vi.spyOn(Object.getPrototypeOf(canvas) as CanvasService, "getSize").mockReturnValue(size);
    return { ...rendered, canvas, bounds, sized, resize: () => act(async () => resize()) };
  }

  test.each([
    ["wide", DESKTOP],
    ["narrow", NARROW],
  ] as const)(
    "once a hidden view gets a %s size: pool and lane titles clear of the palette and the watermark",
    async (_name, size) => {
      const { container, modeler, canvas, bounds, sized, resize } = await hiddenModeler();
      sized(size);
      layOut(container, size);
      await resize();
      const viewbox: CanvasViewbox = canvas.viewbox();
      expect(viewbox.inner).toEqual(bounds);
      const watermark = watermarkOf(size.width, size.height);
      const shapes = titles(modeler);
      expect(shapes.length).toBe(3);
      for (const shape of shapes) {
        const drawn = renderedOnCanvas(modeler, shape);
        expect(inside(drawn, size)).toBe(true);
        expect(overlaps(drawn, PALETTE)).toBe(false);
        expect(overlaps(drawn, watermark)).toBe(false);
      }
      // The largest of the free areas' fits (up to the rounding of the transform attribute).
      expect(viewbox.scale).toBeCloseTo(size.width / bestFit(size, viewbox.inner).width, 3);
    },
  );

  test("later resizes, a new import and a language switch keep the user's navigation", async () => {
    const { container, canvas, sized, resize, rerender, switchLanguage } = await hiddenModeler();
    sized(DESKTOP);
    layOut(container, DESKTOP);
    await resize();
    const fitted = canvas.viewbox();
    // The user zooms; a resize (a side panel opening) does not fit again.
    canvas.zoom(1);
    const navigated = canvas.viewbox();
    expect(navigated.scale).not.toBeCloseTo(fitted.scale);
    const zoom = vi.spyOn(canvas, "zoom");
    const set = vi.spyOn(canvas, "viewbox");
    await resize();
    expect(zoom).not.toHaveBeenCalled();
    expect(set.mock.calls.some((call) => call.length > 0)).toBe(false);
    // The saved XML coming back keeps the viewbox.
    await rerender({ xml: orderToCashXml.replace("Order-to-Cash", "Order to Cash") });
    expect(canvas.viewbox().x).toBeCloseTo(navigated.x);
    expect(canvas.viewbox().y).toBeCloseTo(navigated.y);
    // A language switch carries it to the new Modeler.
    const next = await switchLanguage("en");
    const carried = next.get<CanvasService>("canvas").viewbox();
    expect(carried.x).toBeCloseTo(navigated.x);
    expect(carried.y).toBeCloseTo(navigated.y);
  });

  test("a new import and a language switch keep a drilled-in sub-process plane with its viewbox and selection", async () => {
    const { container, modeler, canvas, sized, resize, rerender, switchLanguage } =
      await hiddenModeler({ xml: collapsedSubProcessXml });
    sized(DESKTOP);
    layOut(container, DESKTOP);
    await resize();
    const registry = modeler.get<ElementRegistryService>("elementRegistry");
    const plane = registry.get("Sub_Pruefen_plane");
    const task = registry.get("Task_Sichten");
    if (task === undefined) throw new Error("no Task_Sichten");
    await act(async () => {
      canvas.setRootElement(plane);
      canvas.zoom(1.5);
      modeler.get<SelectionService>("selection").select(task);
    });
    const navigated = canvas.viewbox();
    const rootId = (of: CanvasService) => (of.getRootElement() as ViewerElement).id;
    expect(rootId(canvas)).toBe("Sub_Pruefen_plane");

    // The saved XML coming back: the plane and its viewbox stay.
    await rerender({ xml: collapsedSubProcessXml.replace("Ware sichten", "Ware sichten!") });
    expect(rootId(canvas)).toBe("Sub_Pruefen_plane");
    expect(canvas.viewbox().x).toBeCloseTo(navigated.x);
    expect(canvas.viewbox().scale).toBeCloseTo(navigated.scale);

    // A language switch carries the plane, its viewbox and the selection to the new Modeler.
    await act(async () => {
      modeler.get<SelectionService>("selection").select(registry.get("Task_Sichten") ?? null);
    });
    const next = await switchLanguage("en");
    const nextCanvas = next.get<CanvasService>("canvas");
    expect(rootId(nextCanvas)).toBe("Sub_Pruefen_plane");
    expect(nextCanvas.viewbox().x).toBeCloseTo(navigated.x);
    expect(nextCanvas.viewbox().scale).toBeCloseTo(navigated.scale);
    const selected = next.get<SelectionService>("selection").get();
    expect(selected.map(({ id }) => id)).toEqual(["Task_Sichten"]);
  });

  test("a new import without the drilled-in plane fits the main plane instead of keeping that plane's viewbox", async () => {
    const { container, modeler, canvas, sized, resize, rerender } = await hiddenModeler({
      xml: collapsedSubProcessXml,
    });
    sized(DESKTOP);
    layOut(container, DESKTOP);
    await resize();
    const fitted = canvas.viewbox();
    const registry = modeler.get<ElementRegistryService>("elementRegistry");
    await act(async () => {
      canvas.setRootElement(registry.get("Sub_Pruefen_plane"));
      canvas.zoom(1.5);
      canvas.scroll({ dx: -400, dy: -300 });
    });
    const navigated = canvas.viewbox();
    expect(navigated.scale).not.toBeCloseTo(fitted.scale);

    // The saved XML comes back with the sub-process turned into a task: its plane is gone.
    const flat = collapsedSubProcessXml
      .replace(
        /<bpmn:subProcess id="Sub_Pruefen" name="Ware prüfen">[\s\S]*?<\/bpmn:subProcess>/,
        '<bpmn:task id="Sub_Pruefen" name="Ware prüfen" />',
      )
      .replace(/<bpmndi:BPMNDiagram id="Diagram_Pruefen">[\s\S]*?<\/bpmndi:BPMNDiagram>/, "")
      .replace(' isExpanded="false"', "");
    expect(flat).not.toContain("Diagram_Pruefen");
    await rerender({ xml: flat });
    expect((canvas.getRootElement() as ViewerElement).id).toBe("Process_Pruefung");
    // The main plane's own first fit, not the old plane's pan and zoom.
    const shown = canvas.viewbox();
    expect(shown.scale).toBeCloseTo(fitted.scale);
    expect(shown.x).toBeCloseTo(fitted.x);
    expect(shown.y).toBeCloseTo(fitted.y);
  });

  test("without a laid-out palette (jsdom) the first fit is diagram-js's own", async () => {
    const { canvas, sized, resize } = await hiddenModeler();
    sized(DESKTOP);
    await resize();
    const ours = canvas.viewbox();
    canvas.zoom("fit-viewport", "auto");
    const theirs = canvas.viewbox();
    expect(ours.x).toBeCloseTo(theirs.x);
    expect(ours.y).toBeCloseTo(theirs.y);
    expect(ours.scale).toBeCloseTo(theirs.scale);
  });
  test.each([
    ["wide", DESKTOP],
    ["narrow", NARROW],
  ] as const)(
    "with minFitZoom a %s view starts at 0.8 at the first task, the titles clear of the palette and the watermark",
    async (_name, size) => {
      const { container, modeler, canvas, sized, resize } = await hiddenModeler({
        minFitZoom: 0.8,
      });
      sized(size);
      layOut(container, size);
      await resize();
      const viewbox: CanvasViewbox = canvas.viewbox();
      // Below the minimum, the whole fit is not used (up to the transform attribute's rounding).
      expect(size.width / bestFit(size, viewbox.inner).width).toBeLessThan(0.8);
      expect(viewbox.scale).toBeCloseTo(0.8, 3);
      const registry = modeler.get<ElementRegistryService>("elementRegistry");
      const task = registry.get("Task_Angebot");
      if (task === undefined) throw new Error("missing first task");
      const first = onCanvas(
        { x: task.x ?? 0, y: task.y ?? 0, width: task.width ?? 0, height: task.height ?? 0 },
        viewbox,
        size,
      );
      const watermark = watermarkOf(size.width, size.height);
      expect(inside(first, size)).toBe(true);
      expect(overlaps(first, PALETTE)).toBe(false);
      expect(overlaps(first, watermark)).toBe(false);
      // The title strips (bpmn-js draws the pool's and lanes' names in their leftmost 30px) of
      // the pool and lanes drawn in the canvas.
      for (const shape of titles(modeler)) {
        const strip = onCanvas({ ...shape, width: 30 }, viewbox, size);
        expect(overlaps(strip, PALETTE)).toBe(false);
        expect(overlaps(strip, watermark)).toBe(false);
      }
    },
  );

  // The process editor draws its own zoom controls (−, %, +, "Einpassen") from the handle.
  test("the handle zooms in steps, fits again and reports each new zoom, not a pan", async () => {
    const ref = createRef<BpmnModelerHandle>();
    const zooms: number[] = [];
    const { container, modeler, canvas, sized, resize } = await hiddenModeler({
      ref,
      onZoomChange: (zoom) => zooms.push(zoom),
    });
    sized(DESKTOP);
    layOut(container, DESKTOP);
    await resize();
    const fitted = canvas.viewbox();
    expect(ref.current?.zoomLevel()).toBeCloseTo(fitted.scale);
    expect(zooms.at(-1)).toBeCloseTo(fitted.scale);

    // diagram-js's steps: ten between 20 % and 400 % on a log scale, around the centre. A step
    // first snaps the zoom to the nearest of them, so from the fitted zoom the first one is half
    // a step to one and a half and lands on a step.
    const step = (Math.log(4) - Math.log(0.2)) / 10;
    let zoomed: boolean | undefined;
    await act(async () => {
      zoomed = ref.current?.zoom(1);
    });
    expect(zoomed).toBe(true);
    const inScale = ref.current?.zoomLevel() ?? 0;
    expect(inScale).toBeGreaterThan(fitted.scale);
    const gain = Math.log(inScale) - Math.log(fitted.scale);
    expect(gain).toBeGreaterThanOrEqual(step / 2 - 1e-9);
    expect(gain).toBeLessThanOrEqual(1.5 * step + 1e-9);
    const rawScale = viewportMatrix(modeler).a;
    expect(Math.log(rawScale) / step).toBeCloseTo(Math.round(Math.log(rawScale) / step), 6);
    expect(inScale).toBeCloseTo(Math.round(rawScale * 1000) / 1000, 6);
    expect(zooms.at(-1)).toBe(inScale);
    await act(async () => {
      ref.current?.zoom(-1);
      ref.current?.zoom(-1);
    });
    expect(ref.current?.zoomLevel()).toBeLessThan(inScale);
    expect(zooms.at(-1)).toBe(ref.current?.zoomLevel());

    // Panning keeps the zoom: nothing is reported.
    const reported = zooms.length;
    const { x, y, width, height } = canvas.viewbox();
    await act(async () => {
      canvas.viewbox({ x: x + 40, y: y + 10, width, height });
    });
    expect(zooms).toHaveLength(reported);

    // "Einpassen" fits the whole diagram beside the palette again, as the first import did.
    let fit: boolean | undefined;
    await act(async () => {
      fit = ref.current?.fit();
    });
    expect(fit).toBe(true);
    const again = canvas.viewbox();
    expect(again.scale).toBeCloseTo(fitted.scale);
    expect(again.x).toBeCloseTo(fitted.x);
    expect(again.y).toBeCloseTo(fitted.y);
    expect(zooms.at(-1)).toBeCloseTo(fitted.scale);
  });

  // The zoom controls from a start at the readable minimum.
  test("from a start at minFitZoom the handle zooms in steps, and fit shows the whole diagram", async () => {
    const ref = createRef<BpmnModelerHandle>();
    const zooms: number[] = [];
    const { container, modeler, canvas, sized, resize } = await hiddenModeler({
      ref,
      minFitZoom: 0.8,
      onZoomChange: (zoom) => zooms.push(zoom),
    });
    sized(DESKTOP);
    layOut(container, DESKTOP);
    await resize();
    expect(ref.current?.zoomLevel()).toBeCloseTo(0.8, 3);
    expect(zooms.at(-1)).toBeCloseTo(0.8, 3);

    // diagram-js's steps around 0.8 are 74 % and 100 %: one step in from the start is 100 %, one
    // out from there 74 %.
    const step = (Math.log(4) - Math.log(0.2)) / 10;
    await act(async () => {
      ref.current?.zoom(1);
    });
    expect(ref.current?.zoomLevel()).toBeCloseTo(1);
    expect(zooms.at(-1)).toBeCloseTo(1);
    await act(async () => {
      ref.current?.zoom(-1);
    });
    expect(ref.current?.zoomLevel()).toBeCloseTo(Math.exp(-step));

    // "Einpassen" shows the whole diagram beside the palette, below the minimum of the start.
    let fit: boolean | undefined;
    await act(async () => {
      fit = ref.current?.fit();
    });
    expect(fit).toBe(true);
    const viewbox: CanvasViewbox = canvas.viewbox();
    expect(viewbox.scale).toBeLessThan(0.8);
    expect(viewbox.scale).toBeCloseTo(DESKTOP.width / bestFit(DESKTOP, viewbox.inner).width, 3);
    expect(zooms.at(-1)).toBeCloseTo(viewbox.scale);
    for (const shape of titles(modeler)) {
      const drawn = renderedOnCanvas(modeler, shape);
      expect(inside(drawn, DESKTOP)).toBe(true);
      expect(overlaps(drawn, PALETTE)).toBe(false);
    }
  });

  test("a fit asked for without a size shows the whole diagram once there is one, also with minFitZoom", async () => {
    const ref = createRef<BpmnModelerHandle>();
    const { container, canvas, sized, resize } = await hiddenModeler({ ref, minFitZoom: 0.8 });
    expect(ref.current?.fit()).toBe(false);
    sized(DESKTOP);
    layOut(container, DESKTOP);
    await resize();
    const viewbox: CanvasViewbox = canvas.viewbox();
    expect(viewbox.scale).toBeLessThan(0.8);
    expect(viewbox.scale).toBeCloseTo(DESKTOP.width / bestFit(DESKTOP, viewbox.inner).width, 3);
  });

  test("a scrollTo before the first size is shown after the first fit", async () => {
    const ref = createRef<BpmnModelerHandle>();
    const first = await hiddenModeler({ ref, minFitZoom: 0.8 });
    // The page's deep link: the last task of the order-to-cash, far right of a narrow start.
    expect(ref.current?.scrollTo("Task_Rechnung")).toBe(true);
    const task = first.modeler.get<ElementRegistryService>("elementRegistry").get("Task_Rechnung");
    if (task === undefined) throw new Error("missing task");
    const drawn = async ({ container, canvas, sized, resize }: typeof first) => {
      sized(NARROW);
      layOut(container, NARROW);
      await resize();
      const viewbox: CanvasViewbox = canvas.viewbox();
      expect(viewbox.scale).toBeCloseTo(0.8, 3);
      const { x = 0, y = 0, width = 0, height = 0 } = task;
      return onCanvas({ x, y, width, height }, viewbox, NARROW);
    };
    const scrolled = await drawn(first);
    expect(inside(scrolled, NARROW)).toBe(true);
    expect(overlaps(scrolled, PALETTE)).toBe(false);
    // Without the scroll, the start leaves it right of the canvas.
    const start = await drawn(await hiddenModeler({ minFitZoom: 0.8 }));
    expect(start.x).toBeGreaterThan(NARROW.width);
  });

  test("fit without a size waits for one; a language switch keeps the zoom", async () => {
    const ref = createRef<BpmnModelerHandle>();
    const zooms: number[] = [];
    const { container, canvas, sized, resize, switchLanguage } = await hiddenModeler({
      ref,
      onZoomChange: (zoom) => zooms.push(zoom),
    });
    expect(ref.current?.fit()).toBe(false);
    sized(DESKTOP);
    layOut(container, DESKTOP);
    await resize();
    const fitted = canvas.viewbox();
    expect(zooms.at(-1)).toBeCloseTo(fitted.scale);
    await act(async () => {
      ref.current?.zoom(1);
    });
    const zoomed = ref.current?.zoomLevel() ?? 0;
    const next = await switchLanguage("en");
    expect(next.get<CanvasService>("canvas").zoom()).toBeCloseTo(zoomed);
    expect(ref.current?.zoomLevel()).toBeCloseTo(zoomed);
    expect(zooms.at(-1)).toBeCloseTo(zoomed);
  });

  // The handle's scroll targets the free areas beside the palette and the watermark.
  /** Where the element `id` is drawn on the canvas now. */
  function drawnAt(modeler: Modeler, id: string) {
    const element = modeler.get<ElementRegistryService>("elementRegistry").get(id);
    if (element === undefined) throw new Error(`missing ${id}`);
    const { x = 0, y = 0, width = 0, height = 0 } = element;
    return renderedOnCanvas(modeler, { x, y, width, height });
  }

  test("scrollTo from a start at minFitZoom shows an element in a free area and leaves one that is there", async () => {
    const ref = createRef<BpmnModelerHandle>();
    const { container, modeler, canvas, sized, resize } = await hiddenModeler({
      ref,
      minFitZoom: 0.8,
    });
    sized(DESKTOP);
    layOut(container, DESKTOP);
    await resize();
    const areas = areasOf(DESKTOP);
    const start = canvas.viewbox();
    const own = vi.spyOn(canvas, "scrollToElement");

    // In view at the start: tasks whole in a free area, and the pool and a lane, whose leading
    // edges show right of the palette.
    for (const id of ["Task_Angebot", "Task_Versand", "Participant_O2C", "Lane_Versand"]) {
      expect(ref.current?.scrollTo(id), id).toBe(true);
      expect(canvas.viewbox(), id).toEqual(start);
    }
    expect(wholeIn(drawnAt(modeler, "Task_Versand"), areas)).toBe(true);

    // The last task continues past the canvas's right edge: 100px inside the area, at the same
    // zoom and height.
    expect(wholeIn(drawnAt(modeler, "Task_Rechnung"), areas)).toBe(false);
    expect(ref.current?.scrollTo("Task_Rechnung")).toBe(true);
    const last = drawnAt(modeler, "Task_Rechnung");
    expect(wholeIn(last, areas)).toBe(true);
    expect(last.x + last.width).toBeCloseTo(DESKTOP.width - 100, 0);
    expect(canvas.viewbox().scale).toBeCloseTo(start.scale, 6);
    expect(canvas.viewbox().y).toBeCloseTo(start.y, 6);

    // The user pans on, the first task under the palette: back right of it, 100px in.
    const pan = () => act(async () => void canvas.scroll({ dx: -100, dy: 0 }));
    await pan();
    expect(overlaps(drawnAt(modeler, "Task_Angebot"), PALETTE)).toBe(true);
    expect(ref.current?.scrollTo("Task_Angebot")).toBe(true);
    const first = drawnAt(modeler, "Task_Angebot");
    expect(wholeIn(first, areas)).toBe(true);
    expect(first.x).toBeCloseTo(134 + 100, 0);

    // A connection has waypoints, no box: the flow into the first task, from under the palette.
    const flow = modeler.get<ElementRegistryService>("elementRegistry").get("Flow_1");
    const points = (flow?.waypoints ?? []) as { x: number; y: number }[];
    expect(points.length).toBeGreaterThan(1);
    const shown = () =>
      points.every(({ x, y }) =>
        wholeIn(onCanvas({ x, y, width: 0, height: 0 }, canvas.viewbox(), DESKTOP), areas),
      );
    await pan();
    await pan();
    expect(shown()).toBe(false);
    expect(ref.current?.scrollTo("Flow_1")).toBe(true);
    expect(shown()).toBe(true);
    // All of it the view's own scroll, never diagram-js's against the whole canvas.
    expect(own).not.toHaveBeenCalled();
  });

  // the process editor selects the task of its deep link (and of the ‹ › jump), and
  // diagram-js draws the context pad right of it from its top. A task whole in its area stays,
  // but flush with the canvas's lower edge its pad continued past that edge. jsdom draws
  // nothing: the pad's box is placed from the drawn task as diagram-js places it (8px right of
  // it at zoom 1), in the size the browser draws it.
  describe("scrollTo with the task's context pad", () => {
    const PAD = { width: 76, height: 122 };

    async function withPad(size = DESKTOP, props: Partial<BpmnModelerTestProps> = {}) {
      const ref = createRef<BpmnModelerHandle>();
      const rendered = await hiddenModeler({ ref, minFitZoom: 0.8, ...props });
      const { container, modeler, canvas, sized, resize } = rendered;
      sized(size);
      layOut(container, size);
      await resize();
      const selection = modeler.get<SelectionService>("selection");
      const padOf = (): CanvasArea => {
        const [selected] = selection.get();
        if (selected === undefined) throw new Error("nothing selected");
        const task = drawnAt(modeler, selected.id);
        return { x: task.x + task.width + 8 * canvas.viewbox().scale, y: task.y, ...PAD };
      };
      const own = Element.prototype.getBoundingClientRect;
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
        this: Element,
      ) {
        if (!this.classList.contains("djs-context-pad")) return own.call(this);
        const pad = padOf();
        return DOMRect.fromRect({ x: 98 + pad.x, y: 332 + pad.y, ...PAD });
      });
      /** Pans the task flush with the canvas's lower edge (2px above it), whole in its area. */
      const flush = async (id: string) => {
        const task = drawnAt(modeler, id);
        await act(
          async () => void canvas.scroll({ dx: 0, dy: size.height - 2 - task.y - task.height }),
        );
      };
      const select = (id: string) =>
        act(async () => {
          const element = modeler.get<ElementRegistryService>("elementRegistry").get(id);
          selection.select(element ?? null);
        });
      /** diagram-js places the pad through its scheduler (a timeout); the scroll follows it. */
      const settle = () => act(() => new Promise((done) => setTimeout(done, 0)));
      const both = (id: string) => {
        const task = drawnAt(modeler, id);
        const pad = padOf();
        return { task, pad };
      };
      return { ...rendered, ref, flush, select, settle, both, areas: areasOf(size) };
    }

    test("a deep link's task flush with the lower edge: the pad lies whole in a free area once it opens", async () => {
      const { ref, modeler, canvas, flush, select, settle, both, areas } = await withPad();
      await flush("Task_Angebot");
      const zoom = canvas.viewbox().scale;
      // The deep link scrolls first: the task is whole in its area and stays; then the
      // selection opens the pad, which would continue past the lower edge.
      const before = drawnAt(modeler, "Task_Angebot");
      expect(wholeIn(before, areas)).toBe(true);
      expect(before.y + PAD.height).toBeGreaterThan(DESKTOP.height);
      expect(ref.current?.scrollTo("Task_Angebot")).toBe(true);
      expect(drawnAt(modeler, "Task_Angebot")).toEqual(before);
      await select("Task_Angebot");
      await settle();
      const after = both("Task_Angebot");
      expect(wholeIn(after.task, areas)).toBe(true);
      expect(wholeIn(after.pad, areas)).toBe(true);
      expect(inside(after.pad, DESKTOP)).toBe(true);
      // Up, at the same zoom and across: the pad 100px above the lower edge, as the deep link's
      // room.
      expect(after.task.x).toBeCloseTo(before.x, 3);
      expect(after.pad.y + after.pad.height).toBeCloseTo(DESKTOP.height - 100, 0);
      expect(canvas.viewbox().scale).toBeCloseTo(zoom, 6);
    });

    test("an open pad scrolls in with its task, and one that shows whole moves nothing", async () => {
      const { ref, canvas, flush, select, settle, both, areas } = await withPad();
      // The ‹ › jump to the selected task, its pad already open.
      await select("Task_Versand");
      await settle();
      await flush("Task_Versand");
      await settle();
      expect(wholeIn(both("Task_Versand").pad, areas)).toBe(false);
      expect(ref.current?.scrollTo("Task_Versand")).toBe(true);
      await settle();
      expect(wholeIn(both("Task_Versand").pad, areas)).toBe(true);
      expect(wholeIn(both("Task_Versand").task, areas)).toBe(true);
      // Both show whole now: a second scroll leaves them.
      const viewbox = canvas.viewbox();
      expect(ref.current?.scrollTo("Task_Versand")).toBe(true);
      await settle();
      expect(canvas.viewbox()).toEqual(viewbox);
    });

    test("a pad that opens for another element than the scroll's moves nothing", async () => {
      const { ref, canvas, flush, select, settle } = await withPad();
      await flush("Task_Angebot");
      expect(ref.current?.scrollTo("Task_Angebot")).toBe(true);
      const viewbox = canvas.viewbox();
      await select("Task_Versand");
      await settle();
      expect(canvas.viewbox()).toEqual(viewbox);
      // The wait has ended: the scroll's task, selected later, is not scrolled to any more.
      await select("Task_Angebot");
      await settle();
      expect(canvas.viewbox()).toEqual(viewbox);
    });
    // On the phone canvas the strip beside the palette is 126px (260) or 190px (324) wide; the
    // task with the gap and the pad needs about 162px. Where they do not fit, the box is longer
    // than the strip and its leading edge already shows near the start (`scrollOffset`): the
    // task stays whole beside the palette and the pad continues past the canvas's right edge.
    test.each([260, 324])(
      "on a %ipx phone canvas the deep-linked task stays whole beside the palette with its pad",
      async (width) => {
        const size = { width, height: 404 };
        const { ref, canvas, select, settle, both, areas } = await withPad(size, {
          xml: hundredPixelTasksXml,
        });
        const [strip] = areas;
        if (strip === undefined) throw new Error("no free area");
        for (const id of [
          "Task_Angebot",
          "Task_Rechnung",
          "Task_Kommissionieren",
          "Task_Auftrag",
        ]) {
          expect(ref.current?.scrollTo(id), id).toBe(true);
          await select(id);
          await settle();
          const after = both(id);
          expect(wholeIn(after.task, [strip]), id).toBe(true);
          expect(overlaps(after.task, PALETTE), id).toBe(false);
          // The pad fits beside the task only in the wider strip.
          expect(wholeIn(after.pad, [strip]), id).toBe(width === 324);
          // Already there, pad and all: a second scroll moves nothing.
          const viewbox = canvas.viewbox();
          expect(ref.current?.scrollTo(id), id).toBe(true);
          await settle();
          expect(canvas.viewbox(), id).toEqual(viewbox);
        }
      },
    );
  });

  // The process editor's canvas on a 390px phone (E2E measurement).
  test.each([260, 324])(
    "scrollTo on a %ipx phone canvas shows each controlled 100px task whole beside the palette",
    async (width) => {
      const size = { width, height: 404 };
      const ref = createRef<BpmnModelerHandle>();
      const { container, modeler, canvas, sized, resize } = await hiddenModeler({
        xml: hundredPixelTasksXml,
        ref,
        minFitZoom: 0.8,
      });
      sized(size);
      layOut(container, size);
      await resize();
      const [strip] = areasOf(size);
      if (strip === undefined) throw new Error("no free area");
      expect(strip.x).toBe(134);
      // The start shows the titles and the start event; the first task is panned to.
      expect(wholeIn(drawnAt(modeler, "Task_Angebot"), [strip])).toBe(false);
      for (const id of ["Task_Angebot", "Task_Rechnung", "Task_Kommissionieren", "Task_Auftrag"]) {
        expect(ref.current?.scrollTo(id), id).toBe(true);
        const task = drawnAt(modeler, id);
        expect(wholeIn(task, [strip]), id).toBe(true);
        expect(overlaps(task, PALETTE), id).toBe(false);
        expect(overlaps(task, watermarkOf(size.width, size.height)), id).toBe(false);
        expect(task.width, id).toBeCloseTo(80, 0);
        // Already there: a second scroll does not move it.
        const viewbox = canvas.viewbox();
        ref.current?.scrollTo(id);
        expect(canvas.viewbox(), id).toEqual(viewbox);
      }
    },
  );

  test.each([260, 324])(
    "actual variable-width example tasks remain reachable at readable zoom on a %ipx canvas",
    async (width) => {
      const size = { width, height: 404 };
      const ref = createRef<BpmnModelerHandle>();
      const { container, modeler, canvas, sized, resize } = await hiddenModeler({
        ref,
        minFitZoom: 0.8,
      });
      sized(size);
      layOut(container, size);
      await resize();
      const [strip] = areasOf(size);
      if (!strip) throw new Error("No actual phone strip");
      const registry = modeler.get<ElementRegistryService>("elementRegistry");
      for (const id of O2C_TASKS) {
        const element = registry.get(id);
        if (!element || element.width === undefined) throw new Error(`Missing example task ${id}`);
        expect(ref.current?.scrollTo(id), id).toBe(true);
        const task = drawnAt(modeler, id);
        expect(canvas.viewbox().scale, id).toBeCloseTo(0.8, 6);
        expect(task.width, id).toBeCloseTo(element.width * 0.8, 0);
        expect(overlaps(task, PALETTE), id).toBe(false);
        expect(overlaps(task, watermarkOf(size.width, size.height)), id).toBe(false);
        if (task.width <= strip.width) {
          expect(wholeIn(task, [strip]), id).toBe(true);
        } else {
          // Existing scrollOffset oversize policy: keep readable 0.8, expose the leading edge and
          // all available 126px. A 160px task is128px wide, so its last 2px cannot fit this strip.
          expect(wholeIn(task, [strip]), id).toBe(false);
          expect(task.x, id).toBeCloseTo(strip.x, 0);
          expect(task.x + task.width, id).toBeGreaterThan(strip.x + strip.width);
          expect(
            Math.min(task.x + task.width, strip.x + strip.width) - Math.max(task.x, strip.x),
            id,
          ).toBeCloseTo(strip.width, 0);
        }
        const before = canvas.viewbox();
        expect(ref.current?.scrollTo(id), id).toBe(true);
        expect(canvas.viewbox(), id).toEqual(before);
        const button = container.querySelector<HTMLButtonElement>(`button[data-bpmn-id="${id}"]`);
        if (!button) throw new Error(`Missing task focus target ${id}`);
        await act(async () => {
          button.focus();
          button.click();
        });
        expect(document.activeElement, id).toBe(button);
        expect(
          modeler
            .get<{ get(): { id: string }[] }>("selection")
            .get()
            .map((selected) => selected.id),
          id,
        ).toEqual([id]);
      }
    },
  );

  test.each([
    ["wide", DESKTOP],
    ["narrow", NARROW],
  ] as const)(
    "scrollTo after a whole fit in a %s panel moves nothing, also for the pool and lanes flush with the area's edges",
    async (_name, size) => {
      const ref = createRef<BpmnModelerHandle>();
      const { container, modeler, canvas, sized, resize } = await hiddenModeler({ ref });
      sized(size);
      layOut(container, size);
      await resize();
      const fitted = canvas.viewbox();
      // Not a three-decimal zoom: diagram-js reports the viewbox with its scale rounded to that,
      // which puts an element flush with the area's edge a fraction of a pixel past it.
      expect(size.width / bestFit(size, fitted.inner).width).not.toBeCloseTo(fitted.scale, 5);
      const pan = vi.spyOn(canvas, "scroll");
      const elements = modeler
        .get<ElementRegistryService>("elementRegistry")
        .filter((element) => element.x !== undefined || element.waypoints !== undefined);
      expect(elements.length).toBeGreaterThan(15);
      for (const { id } of elements) {
        expect(ref.current?.scrollTo(id), id).toBe(true);
        expect(pan, id).not.toHaveBeenCalled();
      }
      expect(canvas.viewbox()).toEqual(fitted);
    },
  );

  test("scrollTo an element inside a collapsed sub-process shows its plane, the element in a free area", async () => {
    const ref = createRef<BpmnModelerHandle>();
    const { container, modeler, canvas, sized, resize } = await hiddenModeler({
      ref,
      xml: collapsedSubProcessXml,
    });
    sized(DESKTOP);
    layOut(container, DESKTOP);
    await resize();
    const own = vi.spyOn(canvas, "scrollToElement");
    const main = canvas.getRootElement();
    expect(canvas.findRoot("Task_Sichten")).not.toBe(main);
    expect(ref.current?.scrollTo("Task_Sichten")).toBe(true);
    expect(canvas.getRootElement()).toBe(canvas.findRoot("Task_Sichten"));
    expect(wholeIn(drawnAt(modeler, "Task_Sichten"), areasOf(DESKTOP))).toBe(true);
    expect(own).not.toHaveBeenCalled();
    // A plane's root has no box: diagram-js's scroll, which shows the plane and pans nothing.
    expect(ref.current?.scrollTo("Process_Pruefung")).toBe(true);
    expect(own).toHaveBeenCalledTimes(1);
    expect(canvas.getRootElement()).toBe(main);
  });

  test("without a laid-out palette and watermark (jsdom) scrollTo is diagram-js's own", async () => {
    const ref = createRef<BpmnModelerHandle>();
    const { modeler, canvas, sized, resize } = await hiddenModeler({ ref });
    sized(DESKTOP);
    await resize();
    const own = vi.spyOn(canvas, "scrollToElement");
    expect(ref.current?.scrollTo("Task_Rechnung")).toBe(true);
    const task = modeler.get<ElementRegistryService>("elementRegistry").get("Task_Rechnung");
    expect(own).toHaveBeenCalledWith(task);
  });
});
