import type { CanvasBounds, CanvasService, ViewerElement } from "./viewer-services";

/** A rectangle in canvas pixels, from the canvas's upper left corner. */
export interface CanvasArea {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The modeler's fit: like diagram-js's `zoom("fit-viewport", "auto")` the whole diagram,
 * centred, at most at scale 1, but in a canvas area bpmn-js's own overlays leave free. bpmn-js
 * draws the palette over the canvas at its upper left, where a plain fit puts the pool's and
 * lanes' titles and the first flow nodes, and the bpmn.io watermark at its lower right. Of the
 * areas beside both (`freeAreas`) the fit takes the one that shows the diagram largest, so a wide
 * panel shifts the diagram right of the palette and a narrow one moves it below. Without drawn
 * overlays (hidden, jsdom) it is the plain fit. Only the first import (or the first size of a
 * hidden view) fits; later imports, resizes and the user's navigation keep the viewbox. False
 * while the canvas has no size.
 *
 * With a readable minimum (`minFitZoom`, capped at 1) a whole fit smaller than it is not
 * used: the diagram starts at the minimum in one of the free areas (`startViewbox`), at its first
 * task (`first`, diagram coordinates), the titles clear of the palette, and the user pans to the
 * rest.
 */
export function fitBesidePalette(
  canvas: CanvasService,
  host: HTMLElement,
  minFitZoom = 0,
  first?: CanvasBounds,
): boolean {
  const size = canvas.getSize();
  if (size.width <= 0 || size.height <= 0) return false;
  const { inner } = canvas.viewbox();
  const palette = overlayArea(host, ".djs-palette");
  const areas = freeAreas(size, palette, overlayArea(host, ".bjs-powered-by"));
  const fits = areas.map((area) => fitViewbox(inner, size, area));
  // The largest scale is the narrowest viewbox; on a tie the first area.
  const whole = fits.reduce((best, fit) => (fit.width < best.width ? fit : best));
  const minimum = Number.isFinite(minFitZoom) ? Math.min(1, minFitZoom) : 0;
  canvas.viewbox(
    size.width / whole.width >= minimum
      ? whole
      : startViewbox(inner, size, areas, minimum, first, palette),
  );
  return true;
}

/** Space before the first task when the start is anchored at it, as BpmnView's start. */
const TASK_INSET = { x: 32, y: 48 };

/**
 * Diagram pixels along a pool's leading (left) edge that hold the titles: bpmn-js draws a pool's
 * name in its leftmost 30px and each lane's name in the next 30px.
 */
const TITLE_STRIP = 60;

/** Slack for comparing canvas pixels computed along different paths. */
const NEAR = 1e-6;

/** Where a start puts the diagram along one axis: the canvas pixel of the diagram's `start`. */
interface AxisStart {
  /** Canvas pixel where the diagram's leading edge lands. */
  readonly at: number;
  /** Nothing of the diagram lies before the area's start, unless that start is the canvas edge. */
  readonly clear: boolean;
  /** The first task lies whole in the area along this axis (true without a first task). */
  readonly whole: boolean;
  /** Canvas pixels of the diagram inside the area along this axis. */
  readonly shown: number;
}

/**
 * The viewbox a modeler starts with when the whole fit is smaller than `minimum`: scale
 * `minimum` in one of the free `areas`. Along each axis the diagram is centred in the area where
 * it fits, else starts at its leading edge (the pool's border, so the pool's and lanes' titles
 * show) when the first task is then whole in the area, else at the first task (`TASK_INSET` before
 * it, at most a quarter of the area). A start at the first task falls back to the leading edge at
 * the area's start, and across (the titles run along the left edge) a start that is not centred
 * falls back to the titles just left of the canvas.
 *
 * The titles (`TITLE_STRIP` along the diagram's left edge, its whole height) never lie under the
 * `palette`: a start that would put them there is not taken, and an area's leading-edge start is
 * clear of it by construction (the area begins right of or below the palette). Of the rest the
 * start wins that has the first task whole in its area, then one where nothing of the diagram lies
 * before an area start the palette sets (only the canvas edge may cut it there), then the one
 * showing the largest part of the diagram, on a tie the first. As with the canvas's
 * `startViewport`, the user pans to the rest.
 */
export function startViewbox(
  inner: CanvasBounds,
  size: { readonly width: number; readonly height: number },
  areas: readonly CanvasArea[],
  minimum: number,
  first?: CanvasBounds,
  palette?: CanvasArea,
): CanvasBounds {
  const strip = TITLE_STRIP * minimum;
  const axis = (
    start: number,
    length: number,
    areaStart: number,
    areaLength: number,
    inset: number,
    across: boolean,
    task?: { readonly start: number; readonly length: number },
  ): AxisStart[] => {
    const drawn = length * minimum;
    const option = (at: number): AxisStart => {
      const taskAt = task === undefined ? areaStart : at + (task.start - start) * minimum;
      const taskEnd = task === undefined ? areaStart : taskAt + task.length * minimum;
      return {
        at,
        clear: areaStart <= 0 || at >= areaStart - NEAR,
        whole: taskAt >= areaStart - NEAR && taskEnd <= areaStart + areaLength + NEAR,
        shown: Math.max(0, Math.min(at + drawn, areaStart + areaLength) - Math.max(at, areaStart)),
      };
    };
    if (drawn <= areaLength) return [option(areaStart + (areaLength - drawn) / 2)];
    // Across, a start that shows the titles may put them under the palette's column: the titles
    // just left of the canvas instead (ranked by whether the first task stays whole).
    const offCanvas = (at: number) => (across && at + strip > 0 ? [option(-strip)] : []);
    if (task === undefined || (task.start + task.length - start) * minimum <= areaLength) {
      return [option(areaStart), ...offCanvas(areaStart)];
    }
    const at = areaStart + Math.min(inset, areaLength / 4) - (task.start - start) * minimum;
    return [option(at), option(areaStart), ...offCanvas(at)];
  };
  // The title strip, from the diagram's upper left corner at canvas pixel (x, y), under the palette.
  const underPalette = (x: number, y: number) =>
    palette !== undefined &&
    x < palette.x + palette.width &&
    palette.x < x + strip &&
    y < palette.y + palette.height &&
    palette.y < y + inner.height * minimum;
  const starts = areas.flatMap((area) => {
    const xs = axis(
      inner.x,
      inner.width,
      area.x,
      area.width,
      TASK_INSET.x,
      true,
      first && { start: first.x, length: first.width },
    );
    const ys = axis(
      inner.y,
      inner.height,
      area.y,
      area.height,
      TASK_INSET.y,
      false,
      first && { start: first.y, length: first.height },
    );
    return xs.flatMap((x) =>
      ys
        .filter((y) => !underPalette(x.at, y.at))
        .map((y) => ({
          whole: x.whole && y.whole,
          clear: x.clear && y.clear,
          shown: x.shown * y.shown,
          viewbox: {
            x: inner.x - x.at / minimum,
            y: inner.y - y.at / minimum,
            width: size.width / minimum,
            height: size.height / minimum,
          },
        })),
    );
  });
  const better = (a: (typeof starts)[number], b: (typeof starts)[number]) =>
    a.whole !== b.whole ? a.whole : a.clear !== b.clear ? a.clear : a.shown > b.shown;
  const best = starts.reduce<(typeof starts)[number] | undefined>(
    (best, start) => (best === undefined || better(start, best) ? start : best),
    undefined,
  );
  if (best !== undefined) return best.viewbox;
  // Only an area that covers the palette (none was left beside it) can leave no start: its upper
  // left corner.
  const area = areas[0] ?? { x: 0, y: 0 };
  return {
    x: inner.x - area.x / minimum,
    y: inner.y - area.y / minimum,
    width: size.width / minimum,
    height: size.height / minimum,
  };
}

/** Room diagram-js's `scrollToElement` leaves around the element it scrolls to, in canvas pixels. */
const SCROLL_PADDING = 100;

/** Half the last digit of the three decimals diagram-js rounds a viewbox's scale and offset to. */
const VIEWBOX_ROUNDING = 0.0005;

/**
 * The modeler's scroll to an element: like diagram-js's `scrollToElement` the least pan,
 * at the same zoom, that shows the element, but in a canvas area bpmn-js's own overlays leave free
 * (`freeAreas`), so the element lands right of or below the palette and clear of the watermark;
 * diagram-js measures against the whole canvas, whose upper left the palette covers. An element
 * already whole in a free area is not moved (`scrollOffset`). An element on another plane (inside
 * a collapsed sub-process) shows that plane first, as diagram-js does.
 *
 * `beside` (canvas pixels) is drawn with the element and scrolled in with it: the element's open
 * context pad, which diagram-js draws right of the element from its top, so a task flush
 * with the canvas's edge shows its whole pad.
 *
 * False, and nothing done, when the scroll is diagram-js's own to do: the canvas has no size,
 * no overlay is drawn (hidden, jsdom), or the element has no box on a plane (a root).
 */
export function scrollBesidePalette(
  canvas: CanvasService,
  host: HTMLElement,
  element: ViewerElement,
  beside?: CanvasArea,
): boolean {
  const bounds = elementBounds(element);
  if (bounds === undefined) return false;
  const size = canvas.getSize();
  if (size.width <= 0 || size.height <= 0) return false;
  const palette = overlayArea(host, ".djs-palette");
  const watermark = overlayArea(host, ".bjs-powered-by");
  if (palette === undefined && watermark === undefined) return false;
  const root = canvas.findRoot(element.id);
  if (root === undefined || root === null) return false;
  if (root !== canvas.getRootElement()) canvas.setRootElement(root);
  // Read after the plane is shown: bpmn-js restores a plane's own viewbox.
  const viewbox = canvas.viewbox();
  // diagram-js reports the viewbox with its scale and offset rounded to three decimals, so the
  // element's place on the canvas is known to within this: an element the fit put flush with an
  // area's edge must not count as past it.
  const far = Math.max(
    Math.abs(bounds.x),
    Math.abs(bounds.x + bounds.width),
    Math.abs(bounds.y),
    Math.abs(bounds.y + bounds.height),
  );
  const drawn = {
    x: (bounds.x - viewbox.x) * viewbox.scale,
    y: (bounds.y - viewbox.y) * viewbox.scale,
    width: bounds.width * viewbox.scale,
    height: bounds.height * viewbox.scale,
  };
  const { dx, dy } = scrollOffset(
    beside === undefined ? drawn : union(drawn, beside),
    freeAreas(size, palette, watermark),
    VIEWBOX_ROUNDING * (1 + far) + NEAR,
  );
  if (dx !== 0 || dy !== 0) canvas.scroll({ dx, dy });
  return true;
}

/** The smallest box around both. */
function union(a: CanvasArea, b: CanvasArea): CanvasArea {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

/** A shape's or label's box, or the box around a connection's waypoints (diagram coordinates). */
function elementBounds(element: ViewerElement): CanvasBounds | undefined {
  const { x, y, width, height } = element;
  if (x !== undefined && y !== undefined && width !== undefined && height !== undefined) {
    return { x, y, width, height };
  }
  const points = (element.waypoints ?? []).filter(isPoint);
  if (points.length === 0) return undefined;
  const left = Math.min(...points.map((point) => point.x));
  const top = Math.min(...points.map((point) => point.y));
  return {
    x: left,
    y: top,
    width: Math.max(...points.map((point) => point.x)) - left,
    height: Math.max(...points.map((point) => point.y)) - top,
  };
}

function isPoint(value: unknown): value is { readonly x: number; readonly y: number } {
  if (typeof value !== "object" || value === null) return false;
  const { x, y } = value as { readonly x?: unknown; readonly y?: unknown };
  return typeof x === "number" && typeof y === "number";
}

/**
 * How far a scroll moves `box` (an element as drawn, canvas pixels) to show it in one of the free
 * `areas`: `dx` to the right, `dy` down. Along each axis of an area:
 *
 * - an element that fits the area and lies inside it stays; one that sticks out lands inside, with
 *   `SCROLL_PADDING` of room to the edge it came over (as diagram-js's scroll), at most half the
 *   room the area has left, so a strip barely wider than the element centres it;
 * - an element longer than the area starts at the area's start and continues past its end. It
 *   stays when its leading edge already shows near the start (`SCROLL_PADDING`, at most a quarter
 *   of the area, in), as a lane does after the first fit.
 *
 * Of the areas the one wins that shows the largest part of the element (a whole element first),
 * then the one with the shortest scroll, on a tie the first. An element whole in a free area is
 * therefore not moved, also when another area would show it with more room. `slack` is how exactly
 * `box` is known, in canvas pixels: an element that far past an area's edge counts as inside.
 */
export function scrollOffset(
  box: CanvasArea,
  areas: readonly CanvasArea[],
  slack = NEAR,
): { readonly dx: number; readonly dy: number } {
  const along = (at: number, length: number, start: number, room: number) => {
    const end = start + room;
    if (length <= room + slack) {
      if (at >= start - slack && at + length <= end + slack) return { by: 0, shown: length };
      const padding = Math.max(0, Math.min(SCROLL_PADDING, (room - length) / 2));
      return { by: (at < start ? start + padding : end - padding - length) - at, shown: length };
    }
    const lead = Math.min(SCROLL_PADDING, room / 4);
    const placed = at >= start - slack && at <= start + lead + slack ? at : start;
    return { by: placed - at, shown: end - Math.max(placed, start) };
  };
  let best: { dx: number; dy: number; shown: number; distance: number } | undefined;
  for (const area of areas) {
    const x = along(box.x, box.width, area.x, area.width);
    const y = along(box.y, box.height, area.y, area.height);
    const scroll = {
      dx: x.by,
      dy: y.by,
      shown: x.shown * y.shown,
      distance: x.by * x.by + y.by * y.by,
    };
    if (
      best === undefined ||
      scroll.shown > best.shown + NEAR ||
      (scroll.shown >= best.shown - NEAR && scroll.distance < best.distance - NEAR)
    ) {
      best = scroll;
    }
  }
  return best === undefined ? { dx: 0, dy: 0 } : { dx: best.dx, dy: best.dy };
}

/**
 * The largest areas of a canvas of `size` that neither the palette (upper left corner) nor the
 * watermark (lower right corner) cover, in canvas pixels: right of or below the palette, each
 * either above or left of the watermark. An overlay keeps its own margin to the canvas edge on
 * its open sides too. Without overlays, or when no area is left, the whole canvas.
 */
export function freeAreas(
  size: { readonly width: number; readonly height: number },
  palette: CanvasArea | undefined,
  watermark: CanvasArea | undefined,
): CanvasArea[] {
  const { width, height } = size;
  const starts =
    palette === undefined
      ? [{ x: 0, y: 0 }]
      : [
          { x: palette.x + palette.width + Math.max(0, palette.x), y: 0 },
          { x: 0, y: palette.y + palette.height + Math.max(0, palette.y) },
        ];
  const ends =
    watermark === undefined
      ? [{ x: width, y: height }]
      : [
          { x: width, y: watermark.y - Math.max(0, height - watermark.y - watermark.height) },
          { x: watermark.x - Math.max(0, width - watermark.x - watermark.width), y: height },
        ];
  const areas = starts
    .flatMap((start) =>
      ends.map((end) => ({
        x: start.x,
        y: start.y,
        width: end.x - start.x,
        height: end.y - start.y,
      })),
    )
    .filter((area) => area.width > 0 && area.height > 0);
  return areas.length === 0 ? [{ x: 0, y: 0, width, height }] : areas;
}

/**
 * The viewbox showing `inner` (the diagram's bounds, diagram coordinates) whole and centred in
 * `area` of a canvas of `size` pixels, at most at scale `maxScale` (default 1). For the whole
 * canvas it is diagram-js's centred `fit-viewport`.
 */
export function fitViewbox(
  inner: CanvasBounds,
  size: { readonly width: number; readonly height: number },
  area: CanvasArea,
  maxScale = 1,
): CanvasBounds {
  const scale = Math.min(maxScale, area.width / inner.width, area.height / inner.height);
  return {
    x: inner.x + inner.width / 2 - (area.x + area.width / 2) / scale,
    y: inner.y + inner.height / 2 - (area.y + area.height / 2) / scale,
    width: size.width / scale,
    height: size.height / scale,
  };
}

/**
 * The box of the bpmn-js overlay `selector` (the palette, the watermark) in canvas pixels, as drawn
 * (the palette has one or two columns: bpmn-js switches with the canvas height on
 * `canvas.resized`). `undefined` without it or while it is not laid out.
 */
export function overlayArea(host: HTMLElement, selector: string): CanvasArea | undefined {
  const overlay = host.querySelector(selector);
  if (overlay === null) return undefined;
  const box = overlay.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0) return undefined;
  const origin = host.getBoundingClientRect();
  return {
    x: box.left - origin.left,
    y: box.top - origin.top,
    width: box.width,
    height: box.height,
  };
}
