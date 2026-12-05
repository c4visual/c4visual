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

interface Obstacle extends CanvasBounds {
  readonly shape: Shape;
}

function overlaps(a: CanvasBounds, b: CanvasBounds) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** Slide a colliding flow label the shortest clear distance along either axis. Each pass
 * clears at least one obstacle and only moves forward along its axis. */
function separateFlowLabels(items: Obstacle[], registry: ShapeRegistry) {
  const gateways = items.filter(({ shape }) => shape.type === "label" && is(shape, "bpmn:Gateway"));
  if (!gateways.length) return;
  for (const item of items) {
    if (
      item.shape.type !== "label" ||
      !is(item.shape, "bpmn:SequenceFlow") ||
      !gateways.some((gateway) => overlaps(item, gateway))
    )
      continue;
    const others = items.filter((other) => other !== item);
    const candidates = (
      [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const
    ).map(([dx, dy]) => {
      const box = { ...item };
      for (;;) {
        const blocked = others.find((other) => overlaps(box, other));
        if (!blocked) break;
        if (dx === 1) box.x = blocked.x + blocked.width + gap;
        if (dx === -1) box.x = blocked.x - box.width - gap;
        if (dy === 1) box.y = blocked.y + blocked.height + gap;
        if (dy === -1) box.y = blocked.y - box.height - gap;
      }
      return box;
    });
    const distance = (box: CanvasBounds) => Math.abs(box.x - item.x) + Math.abs(box.y - item.y);
    const nearest = candidates.sort((a, b) => distance(a) - distance(b))[0];
    if (!nearest) continue;
    item.shape.x += nearest.x - item.x;
    item.shape.y += nearest.y - item.y;
    Object.assign(item, { x: nearest.x, y: nearest.y });
    registry
      .getGraphics(item.shape)
      .setAttribute("transform", `translate(${item.shape.x} ${item.shape.y})`);
  }
}

/** Adjust only imported viewer graphics and its in-memory label positions, before viewport fit. */
export function layoutViewerLabels(viewer: BpmnJsInstance) {
  const registry = viewer.get<ShapeRegistry>("elementRegistry");
  const renderer = viewer.get<AnnotationRenderer>("textRenderer");
  const canvas = viewer.get<CanvasService>("canvas");
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return;
  ctx.font = viewerLabelFont;
  const planes = new Map<unknown, Obstacle[]>();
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
    const plane = canvas.findRoot(shape.id);
    const items = planes.get(plane) ?? [];
    const bounds = shape.type === "label" ? text?.getBBox() : undefined;
    items.push(
      bounds?.width && bounds.height
        ? {
            shape,
            x: shape.x + bounds.x,
            y: shape.y + bounds.y,
            width: bounds.width,
            height: bounds.height,
          }
        : { shape, x: shape.x, y: shape.y, width: shape.width, height: shape.height },
    );
    planes.set(plane, items);
  }
  for (const items of planes.values()) separateFlowLabels(items, registry);
}
