import { READABLE_ZOOM } from "@c4visual/diagram-ui";
import { useLayoutEffect, useMemo, useState } from "react";
import { useWindowSize, type WindowSize } from "./window-size";

/**
 * The height of a BPMN pane (readable at company size, 2026-11-17): a fixed 400 px pane showed only
 * the upper lanes of a process with five lanes or more (Order-to-Cash six, „Artikel anlegen“
 * eight), and fitting them all into it ("Alles einpassen") made them too small to read. Now the
 * pane follows the drawing, as a landscape's canvas does: the drawing's height at the zoom
 * it starts with, at most 1 (the design's type sizes), at least `READABLE_ZOOM` (0.8) and
 * otherwise what fits the pane's width, plus the room of the task overlays (`OVERLAY_ROOM`) and
 * the pane's own `chrome` (padding, legend row); never smaller than `min` (the pane as it was) and
 * never more than the window less `PANE_WINDOW_MARGIN`, so the whole pane is on screen once the
 * page is scrolled to it. At the readable zoom the drawing then starts whole wherever the window
 * is high enough; a taller one starts at its first task. The rule is the canvas's.
 */

/**
 * Room beside the lanes, in px: the inset above the first task where a drawing wider than the pane
 * starts (BpmnView's initial viewport, 48 px), which also holds the overlays that reach past the
 * lanes (the system chip above a task in the top lane, its data lines below one in the bottom
 * lane). With no more, the example's Order-to-Cash (two lanes) keeps its 400 px pane.
 */
export const OVERLAY_ROOM = 48;

/** The room the pane leaves in the window: 12 px above and below (`CANVAS_WINDOW_MARGIN`). */
export const PANE_WINDOW_MARGIN = 24;

/** The pane's padding across (`p-2` on both sides), in px. */
const PANE_PADDING = 16;

export interface DrawingBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * The box of everything a BPMN file draws: the union of its shapes' bounds (`<dc:Bounds>`) and its
 * edges' waypoints. `undefined` without diagram interchange (a file without a drawing).
 */
export function bpmnDrawingBox(xml: string): DrawingBox | undefined {
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  const number = (attributes: string, name: string) => {
    const match = new RegExp(`\\b${name}="(-?[\\d.]+)"`).exec(attributes);
    return match === null ? Number.NaN : Number(match[1]);
  };
  for (const match of xml.matchAll(/<(?:[\w-]+:)?(Bounds|waypoint)\b([^>]*)>/g)) {
    const attributes = match[2] ?? "";
    const x = number(attributes, "x");
    const y = number(attributes, "y");
    const width = match[1] === "Bounds" ? number(attributes, "width") : 0;
    const height = match[1] === "Bounds" ? number(attributes, "height") : 0;
    if (![x, y, width, height].every(Number.isFinite)) continue;
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + width);
    bottom = Math.max(bottom, y + height);
  }
  if (!Number.isFinite(left)) return undefined;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export interface PaneHeightOptions {
  /** The pane's width (padding included); without one the zoom is the readable one. */
  readonly width?: number;
  /** The window's inner size; without it the height is not capped. */
  readonly window?: WindowSize;
  /** The pane's height before the drawing is known, and its least height. */
  readonly min: number;
  /** The pane's padding and rows above and below the drawing (legend), in px. */
  readonly chrome: number;
  /**
   * The page above the pane, in px (its top in the document): given, the pane also ends above
   * the window's first fold, so the page need not scroll to reach its bottom (the process
   * editor, where the wheel and the palette work on the diagram).
   */
  readonly above?: number;
}

/** The pane height for `box` (`bpmnDrawingBox`), as described above. */
export function bpmnPaneHeight(box: DrawingBox | undefined, options: PaneHeightOptions): number {
  if (box === undefined) return options.min;
  const across =
    options.width === undefined || options.width <= 0
      ? READABLE_ZOOM
      : (options.width - PANE_PADDING) / box.width;
  const zoom = Math.min(1, Math.max(across, READABLE_ZOOM));
  const needed = Math.ceil(box.height * zoom + OVERLAY_ROOM + options.chrome);
  const cap =
    options.window === undefined
      ? Number.POSITIVE_INFINITY
      : Math.max(
          options.min,
          options.window.height - PANE_WINDOW_MARGIN - Math.max(0, options.above ?? 0),
        );
  return Math.min(Math.max(needed, options.min), cap);
}

/** The width of `element`, kept up to date; `undefined` before it is drawn. */
export function useElementWidth(element: HTMLElement | null): number | undefined {
  const [width, setWidth] = useState<number | undefined>(undefined);
  useLayoutEffect(() => {
    if (element === null) return;
    const measure = () => {
      if (element.clientWidth > 0) setWidth(element.clientWidth);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return width;
}

/**
 * A BPMN pane sized to its drawing (`bpmnPaneHeight`): the callback ref for the pane and its
 * height in px, from the pane's width and the window's size; with `fold`, it also ends above the
 * window's first fold (`PaneHeightOptions.above`, measured once the pane is drawn).
 */
export function useBpmnPane(
  xml: string | undefined,
  options: Pick<PaneHeightOptions, "min" | "chrome"> & { readonly fold?: boolean },
): { readonly ref: (element: HTMLElement | null) => void; readonly height: number } {
  const [element, setElement] = useState<HTMLElement | null>(null);
  const width = useElementWidth(element);
  const size = useWindowSize();
  const [above, setAbove] = useState<number | undefined>(undefined);
  const { min, chrome, fold } = options;
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new window size moves the page above the pane
  useLayoutEffect(() => {
    if (element === null || fold !== true) return;
    setAbove(Math.round(element.getBoundingClientRect().top + window.scrollY));
  }, [element, fold, size]);
  const box = useMemo(() => (xml === undefined ? undefined : bpmnDrawingBox(xml)), [xml]);
  const height = bpmnPaneHeight(box, {
    min,
    chrome,
    ...(width === undefined ? {} : { width }),
    ...(size === undefined ? {} : { window: size }),
    ...(above === undefined ? {} : { above }),
  });
  return { ref: setElement, height };
}
