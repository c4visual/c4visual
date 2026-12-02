/**
 * What the process editor's modeler shows at its first fit, measured in the page. The pool
 * and lane titles (the `<text>` bpmn-js draws in their header strip, found by the view's
 * `c4v-bpmn-lane` marker) and the flow nodes the canvas shows must lie clear of bpmn-js's palette
 * (upper left), the titles also clear of the bpmn.io watermark (lower right). A diagram whose
 * whole fit is below the readable minimum starts at that minimum at its leading edge or first
 * task and continues past the canvas's edges. Validation only: no zoom, pan or layout
 * change.
 */
import type { Locator, TestInfo } from "@playwright/test";
import { expect } from "./test";

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ModelerFit {
  readonly viewport: { readonly width: number; readonly height: number };
  readonly canvas: Box;
  readonly palette: Box;
  readonly watermark: Box;
  /** Pool and lane titles: element id, text and the text's box. */
  readonly titles: readonly { readonly id: string; readonly text: string; readonly box: Box }[];
  /** Flow nodes and their external labels (every other shape). */
  readonly shapes: readonly { readonly id: string; readonly box: Box }[];
}

/** Measures the first fit of the modeler in `diagram` (the process editor's diagram region). */
export async function measureModelerFit(diagram: Locator): Promise<ModelerFit> {
  await expect(diagram.locator(".djs-palette")).toBeVisible();
  await expect(diagram.locator(".djs-shape.c4v-bpmn-lane").first()).toBeAttached();
  return diagram.evaluate((root) => {
    const box = (element: Element | null) => {
      if (element === null) throw new Error("modeler fit fixture missing");
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    };
    const lanes = [...root.querySelectorAll(".djs-shape.c4v-bpmn-lane")];
    const titles = lanes.flatMap((lane) => {
      const text = lane.querySelector(":scope > .djs-visual > text");
      // A pool or lane without a name draws no title.
      if (text === null || (text.textContent ?? "").trim() === "") return [];
      return [
        {
          id: lane.getAttribute("data-element-id") ?? "",
          text: text.textContent ?? "",
          box: box(text),
        },
      ];
    });
    const shapes = [...root.querySelectorAll(".djs-shape")]
      .filter((shape) => !lanes.includes(shape))
      .map((shape) => ({
        id: shape.getAttribute("data-element-id") ?? "",
        box: box(shape.querySelector(":scope > .djs-visual") ?? shape),
      }));
    return {
      viewport: { width: innerWidth, height: innerHeight },
      canvas: box(root.querySelector(".djs-container")),
      palette: box(root.querySelector(".djs-palette")),
      watermark: box(root.querySelector(".bjs-powered-by")),
      titles,
      shapes,
    };
  });
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** `a` lies wholly inside `b` (half a pixel of slack). */
export function insideBox(a: Box, b: Box): boolean {
  const near = 0.5;
  return (
    a.x >= b.x - near &&
    a.y >= b.y - near &&
    a.x + a.width <= b.x + b.width + near &&
    a.y + a.height <= b.y + b.height + near
  );
}

/**
 * The shape `id` lies wholly inside the canvas, clear of the palette and the watermark: where the
 * modeler's scroll to an element puts it.
 */
export function shownBesidePalette(fit: ModelerFit, id: string): boolean {
  const shape = fit.shapes.find((shape) => shape.id === id);
  return (
    shape !== undefined &&
    insideBox(shape.box, fit.canvas) &&
    !overlaps(shape.box, fit.palette) &&
    !overlaps(shape.box, fit.watermark)
  );
}

/**
 * Attaches the measurement as `<name>.json` and asserts the fit: every title and shape the canvas
 * shows (that overlaps it) clear of the palette, every such title clear of the watermark too, and
 * each of `titles` (pool or lane names) wholly inside the canvas. When the whole diagram is inside
 * the canvas, every shape is also clear of the watermark; a start at the readable minimum
 * continues under the canvas's edges, the watermark's corner included. `first`, the id of
 * the diagram's first task, lies wholly inside the canvas, clear of both (left out where the
 * canvas beside the palette is too narrow for the titles and the first task together: a phone).
 * Returns the measurement.
 */
export async function expectFitClearOfPalette(
  diagram: Locator,
  info: TestInfo,
  name: string,
  titles: readonly string[] = [],
  first?: string,
): Promise<ModelerFit> {
  const fit = await measureModelerFit(diagram);
  await info.attach(`${name}.json`, {
    body: Buffer.from(JSON.stringify(fit, null, 2)),
    contentType: "application/json",
  });
  for (const title of titles) {
    const drawn = fit.titles.find(({ text }) => text === title);
    expect(drawn, `${title} drawn`).toBeDefined();
    if (drawn) expect(insideBox(drawn.box, fit.canvas), `${title} inside the canvas`).toBe(true);
  }
  const shown = (box: Box) => overlaps(box, fit.canvas);
  const whole = [...fit.titles, ...fit.shapes].every(({ box }) => insideBox(box, fit.canvas));
  for (const { id, box } of fit.titles.filter(({ box }) => shown(box))) {
    expect(overlaps(box, fit.palette), `${id} clear of the palette`).toBe(false);
    expect(overlaps(box, fit.watermark), `${id} clear of the watermark`).toBe(false);
  }
  for (const { id, box } of fit.shapes.filter(({ box }) => shown(box))) {
    expect(overlaps(box, fit.palette), `${id} clear of the palette`).toBe(false);
    if (whole) expect(overlaps(box, fit.watermark), `${id} clear of the watermark`).toBe(false);
  }
  if (first !== undefined) {
    const task = fit.shapes.find(({ id }) => id === first);
    expect(task, `${first} drawn`).toBeDefined();
    if (task) {
      expect(insideBox(task.box, fit.canvas), `${first} inside the canvas`).toBe(true);
      expect(overlaps(task.box, fit.palette), `${first} clear of the palette`).toBe(false);
      expect(overlaps(task.box, fit.watermark), `${first} clear of the watermark`).toBe(false);
    }
  }
  return fit;
}
