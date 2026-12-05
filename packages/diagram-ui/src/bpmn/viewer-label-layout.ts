import type { Shape } from "bpmn-js/lib/model/Types";
import { TEXT_ANNOTATION_PADDING } from "bpmn-js/lib/util/AnnotationUtil";
import { is } from "bpmn-js/lib/util/ModelUtil";
import { bpmnTextRendererOptions } from "./viewer-options";
import type { BpmnJsInstance, CanvasBounds, CanvasService } from "./viewer-services";

interface ShapeRegistry {
  filter(predicate: (element: Shape) => boolean): Shape[];
  getGraphics(element: Shape): SVGGElement;
}

// bpmn-js uses left-top for annotations, although its published type omits that alignment.
interface AnnotationRenderer {
  createText(text: string, options: { align: "left-top"; box: Shape; padding: number }): SVGElement;
}

const { fontSize, fontFamily, lineHeight } = bpmnTextRendererOptions.defaultStyle;
export const viewerLabelFont = `${fontSize}px ${fontFamily}`;
const linePixels = fontSize * lineHeight;
const gap = 4;

/** Give bpmn-js explicit word boundaries. Its proportional estimate can split even a word
 * that fits on its own line. The renderer still handles a single word wider than the box. */
function annotationLines(text: string, width: number, ctx: CanvasRenderingContext2D): string {
  return text
    .split(/\r?\n/)
    .map((paragraph) => {
      const lines: string[] = [];
      let line = "";
      for (const word of paragraph.trim().split(/\s+/)) {
        const next = line ? `${line} ${word}` : word;
        if (line && ctx.measureText(next).width > width) {
          lines.push(line);
          line = word;
        } else {
          line = next;
        }
      }
      return [...lines, line].join("\n");
    })
    .join("\n");
}

function fitTask(
  text: SVGTextElement,
  shape: Shape,
  gfx: SVGGElement,
  ctx: CanvasRenderingContext2D,
) {
  const lines = [...text.querySelectorAll("tspan")];
  const limit = Math.max(1, Math.floor((shape.height - 2 * gap) / linePixels));
  const last = lines[limit - 1];
  if (!last || lines.length <= limit) return;

  const width = Math.max(0, shape.width - 14); // bpmn-js embeds task labels with 7px padding.
  const chars = Array.from(last.textContent.trimEnd());
  while (chars.length && ctx.measureText(`${chars.join("")}…`).width > width) chars.pop();
  last.textContent = `${chars.join("").trimEnd()}…`;
  last.setAttribute("x", String((shape.width - ctx.measureText(last.textContent).width) / 2));
  for (const line of lines.slice(limit)) line.remove();
  text.setAttribute("transform", `translate(0 ${((lines.length - limit) * linePixels) / 2})`);
  const title = text.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "title");
  title.textContent = shape.businessObject.name;
  gfx.prepend(title);
}

interface Point {
  x: number;
  y: number;
}
interface Segment {
  from: Point;
  to: Point;
}
interface Caption {
  shape: Shape;
  origin: Point;
  bounds: CanvasBounds;
}

interface Plane {
  fixed: CanvasBounds[];
  segments: Segment[];
  captions: Caption[];
}

/** Project only the portion of a connector inside the caption's perpendicular span.
 * This also handles diagonal and reversed connectors without blocking their entire bounding box. */
function segmentInterval(segment: Segment, axis: "x" | "y", low: number, high: number) {
  const cross = axis === "x" ? "y" : "x";
  const { from, to } = segment;
  const delta = to[cross] - from[cross];
  if (Math.max(from[cross], to[cross]) < low || Math.min(from[cross], to[cross]) > high) return;
  const a = delta === 0 ? 0 : (low - from[cross]) / delta;
  const b = delta === 0 ? 1 : (high - from[cross]) / delta;
  const along = (t: number) => from[axis] + t * (to[axis] - from[axis]);
  const start = along(Math.max(0, Math.min(a, b)));
  const end = along(Math.min(1, Math.max(a, b)));
  return { low: Math.min(start, end), high: Math.max(start, end) };
}

/** Slide along either axis, keeping the nearest clear position to the authored caption. */
function clearPosition(bounds: CanvasBounds, obstacles: CanvasBounds[], segments: Segment[]) {
  let nearest = { x: bounds.x, y: bounds.y };
  let distance = Infinity;
  for (const axis of ["x", "y"] as const) {
    const cross = axis === "x" ? "y" : "x";
    const span = axis === "x" ? "width" : "height";
    const breadth = axis === "x" ? "height" : "width";
    const low = bounds[cross] - gap;
    const high = bounds[cross] + bounds[breadth] + gap;
    const intervals = obstacles
      .filter((box) => box[cross] < high && box[cross] + box[breadth] > low)
      .map((box) => ({ low: box[axis], high: box[axis] + box[span] }));
    for (const segment of segments) {
      const interval = segmentInterval(segment, axis, low, high);
      if (interval) intervals.push(interval);
    }
    // Forbidden intervals for the top-left coordinate. The ends leave the full gap.
    const ranges = intervals
      .map((i) => ({ low: i.low - bounds[span] - gap, high: i.high + gap }))
      .sort((a, b) => a.low - b.low);
    let left = bounds[axis],
      right = bounds[axis];
    for (const range of ranges) if (range.low < right && right < range.high) right = range.high;
    if (right === bounds[axis]) return bounds;
    for (const range of ranges.reverse())
      if (range.low < left && left < range.high) left = range.low;
    const pos = right - bounds[axis] <= bounds[axis] - left ? right : left;
    if (Math.abs(pos - bounds[axis]) < distance) {
      distance = Math.abs(pos - bounds[axis]);
      nearest = { x: bounds.x, y: bounds.y, [axis]: pos };
    }
  }
  return { ...bounds, ...nearest };
}

/** Adjust only imported viewer graphics and its in-memory label positions, before viewport fit. */
export function layoutViewerLabels(viewer: BpmnJsInstance) {
  const registry = viewer.get<ShapeRegistry>("elementRegistry");
  const renderer = viewer.get<AnnotationRenderer>("textRenderer");
  const canvas = viewer.get<CanvasService>("canvas");
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return;
  ctx.font = viewerLabelFont;
  const planes = new Map<unknown, Plane>();
  function planeOf(id: string) {
    const root = canvas.findRoot(id);
    let plane = planes.get(root);
    if (!plane) {
      plane = { fixed: [], segments: [], captions: [] };
      planes.set(root, plane);
    }
    return plane;
  }
  const byId = new Map<string, Shape>();
  for (const edge of registry.filter((shape) => !shape.hidden && "waypoints" in shape)) {
    const points = (edge as Shape & { waypoints: Point[] }).waypoints;
    const segments = planeOf(edge.id).segments;
    points.slice(1).forEach((to, i) => {
      const from = points[i];
      if (from) segments.push({ from, to });
    });
  }
  const shapes = registry.filter((shape) => !shape.hidden && shape.width > 0 && shape.height > 0);
  for (const shape of shapes) {
    const gfx = registry.getGraphics(shape);
    const text = gfx.querySelector<SVGTextElement>(":scope > .djs-visual > text.djs-label");
    if (text && shape.type !== "label") {
      if (is(shape, "bpmn:Task") || is(shape, "bpmn:CallActivity")) {
        fitTask(text, shape, gfx, ctx);
      } else if (is(shape, "bpmn:TextAnnotation")) {
        const wrapped = annotationLines(
          shape.businessObject.text ?? "",
          shape.width - 2 * TEXT_ANNOTATION_PADDING,
          ctx,
        );
        const label = renderer.createText(wrapped, {
          align: "left-top",
          box: shape,
          padding: TEXT_ANNOTATION_PADDING,
        });
        text.replaceChildren(...label.childNodes);
      }
    }
    if (
      shape.type !== "label" &&
      (is(shape, "bpmn:Lane") ||
        is(shape, "bpmn:Participant") ||
        (is(shape, "bpmn:SubProcess") && !shape.collapsed))
    )
      continue;
    byId.set(shape.id, shape);
    const plane = planeOf(shape.id);
    const textBox = shape.type === "label" ? text?.getBBox() : undefined;
    const bounds =
      textBox?.width && textBox.height
        ? {
            x: shape.x + textBox.x,
            y: shape.y + textBox.y,
            width: textBox.width,
            height: textBox.height,
          }
        : { x: shape.x, y: shape.y, width: shape.width, height: shape.height };
    if (
      shape.type === "label" &&
      ["bpmn:Event", "bpmn:Gateway", "bpmn:SequenceFlow"].some((type) => is(shape, type))
    ) {
      plane.captions.push({ shape, origin: { x: shape.x, y: shape.y }, bounds });
    } else plane.fixed.push(bounds);
  }
  function place(slots?: ReadonlyMap<string, HTMLElement>) {
    const badges = new Map<Plane, CanvasBounds[]>();
    for (const [id, slot] of slots ?? []) {
      const shape = byId.get(id);
      if (!shape) continue;
      const anchor = slot.getBoundingClientRect();
      if (!anchor.width) continue;
      const scale = anchor.width / shape.width;
      const plane = planeOf(id);
      const boxes = badges.get(plane) ?? [];
      for (const row of slot.querySelectorAll("[data-row], [data-lines]")) {
        const rect = row.getBoundingClientRect();
        if (rect.width && rect.height)
          boxes.push({
            x: shape.x + (rect.left - anchor.left) / scale,
            y: shape.y + (rect.top - anchor.top) / scale,
            width: rect.width / scale,
            height: rect.height / scale,
          });
      }
      badges.set(plane, boxes);
    }
    for (const plane of planes.values()) {
      const obstacles = [...plane.fixed, ...(badges.get(plane) ?? [])];
      // Reserve captions that already fit before placing ones that need to move.
      const moving: Caption[] = [];
      const position = (caption: Caption, box: CanvasBounds) => {
        const { shape, origin, bounds } = caption;
        shape.x = origin.x + (box.x - bounds.x);
        shape.y = origin.y + (box.y - bounds.y);
        registry.getGraphics(shape).setAttribute("transform", `translate(${shape.x} ${shape.y})`);
        obstacles.push(box);
      };
      for (const caption of plane.captions) {
        const box = clearPosition(caption.bounds, obstacles, plane.segments);
        if (box === caption.bounds) position(caption, box);
        else moving.push(caption);
      }
      for (const caption of moving)
        position(caption, clearPosition(caption.bounds, obstacles, plane.segments));
    }
  }
  place();
  return place;
}
