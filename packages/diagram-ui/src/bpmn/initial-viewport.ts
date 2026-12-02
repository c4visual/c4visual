import { firstTask } from "./diagram-nodes";
import { fitViewbox } from "./modeler-fit";
import type { BpmnJsInstance, CanvasService, ElementRegistryService } from "./viewer-services";

/**
 * Canvas pixels a whole fit keeps free along the view's edges: beside the zoom controls
 * at the lower left, so they never cover the pool's and lanes' titles, and above and below the
 * diagram for the task overlays that reach past the pool (a system chip above a task, its data
 * lines below one).
 */
export interface FitRoom {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** The room beside the zoom controls: their 12px inset, 40px width and 8px to spare. */
export const CONTROLS_ROOM = 60;

/** Room above and below the diagram for the task overlays (apps/web's pane: 48px in all). */
export const OVERLAY_ROOM_TOP = 16;
export const OVERLAY_ROOM_BOTTOM = 32;

/** The room of a view with or without zoom controls and task overlays; none without both. */
export function roomFor(controls: boolean, overlays: boolean): FitRoom | undefined {
  if (!controls && !overlays) return undefined;
  return {
    left: controls ? CONTROLS_ROOM : 0,
    top: overlays ? OVERLAY_ROOM_TOP : 0,
    right: 0,
    bottom: overlays ? OVERLAY_ROOM_BOTTOM : 0,
  };
}

/**
 * How far below the readable minimum a whole fit may fall and still count as whole: a diagram that
 * misses the minimum by a pixel or two (Order-to-Cash at 1920 with the menu open: 0.7995 for 0.8)
 * is shown whole instead of starting at its first task with the lanes' titles cut off.
 */
export const FIT_TOLERANCE = 0.02;

/** The scale of diagram-js's whole fit of `inner` in a `width` × `height` canvas (at most 1). */
function plainScale(
  inner: { readonly width: number; readonly height: number },
  width: number,
  height: number,
): number {
  return Math.min(1, width / inner.width, height / inner.height);
}

/**
 * The whole fit, as diagram-js's `zoom("fit-viewport", "auto")` (centred, at most at scale 1), but
 * inside the canvas less `room`; without room diagram-js's own. Returns the scale.
 */
export function fitWhole(canvas: CanvasService, room?: FitRoom): number {
  if (room === undefined) return canvas.zoom("fit-viewport", "auto");
  const size = canvas.getSize();
  const area = {
    x: room.left,
    y: room.top,
    width: size.width - room.left - room.right,
    height: size.height - room.top - room.bottom,
  };
  if (area.width <= 0 || area.height <= 0) return canvas.zoom("fit-viewport", "auto");
  const box = fitViewbox(canvas.viewbox().inner, size, area);
  canvas.viewbox(box);
  return size.width / box.width;
}

/**
 * Import-only fit (or the first visible size after a hidden import). The existing whole fit is
 * unchanged unless a caller opts into a larger readable minimum. Navigation and metadata updates
 * never call this; the explicit Fit control always uses the whole fit instead.
 */
export function initialViewport(
  instance: BpmnJsInstance,
  minFitZoom?: number,
  room?: FitRoom,
): boolean {
  const canvas = instance.get<CanvasService>("canvas");
  const { width, height } = canvas.getSize();
  if (width <= 0 || height <= 0) return false;
  const whole = fitWhole(canvas, room);
  const minimum = Number.isFinite(minFitZoom) ? Math.min(1, minFitZoom ?? 0) : 0;
  if (whole >= minimum * (1 - FIT_TOLERANCE)) return true;

  const { inner } = canvas.viewbox();
  // The room never turns a whole fit into a start: a diagram whose plain fit reaches the minimum
  // keeps the whole fit, a little smaller beside the controls.
  if (room !== undefined && plainScale(inner, width, height) >= minimum * (1 - FIT_TOLERANCE)) {
    return true;
  }
  const first = firstTask(instance.get<ElementRegistryService>("elementRegistry"), canvas);
  // Centre an axis the complete diagram fits. Otherwise show the first task near the leading
  // edge, rather than zooming into the mostly empty centre of a large pool. The top inset leaves
  // room for the task's overlays. Without tasks, start at the drawn content's leading edge.
  const axis = (start: number, length: number, size: number, anchor: number, inset: number) =>
    length * minimum <= size - 2 * inset
      ? start + length / 2 - size / minimum / 2
      : anchor - Math.min(inset, size / 4) / minimum;
  canvas.viewbox({
    x: axis(inner.x, inner.width, width, first?.x ?? inner.x, 32),
    y: axis(inner.y, inner.height, height, first?.y ?? inner.y, 48),
    width: width / minimum,
    height: height / minimum,
  });
  return true;
}
