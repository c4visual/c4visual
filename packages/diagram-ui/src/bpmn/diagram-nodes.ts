import { compareStrings } from "@c4visual/model";
import { is } from "bpmn-js/lib/util/ModelUtil";
import type { BpmnDiagramNode, BpmnElementKind } from "./overlay-model";
import type { CanvasService, ElementRegistryService, ViewerElement } from "./viewer-services";

/** Business object fields read here (bpmn-moddle elements are untyped). */
interface FlowNodeObject {
  readonly name?: unknown;
  readonly flowElements?: readonly unknown[];
}

/**
 * The flow node shapes of the imported diagram (all planes), with their DI bounds. With `lanes`,
 * pools (participants) and lanes too, which the modeler makes selectable with the keyboard.
 */
export function diagramNodes(
  registry: ElementRegistryService,
  { lanes = false }: { readonly lanes?: boolean } = {},
): BpmnDiagramNode[] {
  const include = lanes
    ? (element: ViewerElement) => isFlowNodeShape(element) || isLaneShape(element)
    : isFlowNodeShape;
  return registry.filter(include).map((element) => {
    const object = element.businessObject as FlowNodeObject;
    const name = typeof object.name === "string" ? object.name.replace(/\s+/g, " ").trim() : "";
    return {
      id: element.id,
      ...(name === "" ? {} : { name }),
      x: element.x ?? 0,
      y: element.y ?? 0,
      width: element.width ?? 0,
      height: element.height ?? 0,
      task: isTask(element.businessObject),
      kind: kindOf(element),
    };
  });
}

/**
 * The first task of the plane shown now, where a start below the readable minimum begins
 * (BpmnView and the modeler): the leftmost, then the topmost, then the smallest id. Tasks of
 * other planes (inside a collapsed sub-process) have coordinates of their own and are left out.
 * `undefined` without tasks on the shown plane.
 */
export function firstTask(
  registry: ElementRegistryService,
  canvas: Pick<CanvasService, "findRoot" | "getRootElement">,
): BpmnDiagramNode | undefined {
  const shown = canvas.getRootElement();
  return diagramNodes(registry)
    .filter((node) => node.task && canvas.findRoot(node.id) === shown)
    .sort((a, b) => a.x - b.x || a.y - b.y || compareStrings(a.id, b.id))[0];
}

/** Participants and lanes: drawn on the lane background. */
export function isLaneShape(element: ViewerElement): boolean {
  return (
    element.type !== "label" &&
    !isRoot(element) &&
    (is(element, "bpmn:Participant") || is(element, "bpmn:Lane"))
  );
}

/**
 * Shapes of flow nodes (tasks, events, gateways, sub-processes), not their external labels and
 * not the invisible root (`<id>_plane`) of a collapsed sub-process's plane.
 */
export function isFlowNodeShape(element: ViewerElement): boolean {
  // External labels share the business object of their flow node, and so does a plane's root.
  return (
    element.type !== "label" &&
    !isRoot(element) &&
    element.waypoints === undefined &&
    element.businessObject !== undefined &&
    is(element, "bpmn:FlowNode")
  );
}

/** A root (plane): diagram-js's own test, an element without a parent. */
function isRoot(element: ViewerElement): boolean {
  return element.parent === undefined || element.parent === null;
}

function kindOf(element: ViewerElement): BpmnElementKind {
  if (is(element, "bpmn:Participant")) return "pool";
  if (is(element, "bpmn:Lane")) return "lane";
  if (is(element, "bpmn:Event")) return "event";
  if (is(element, "bpmn:Gateway")) return "gateway";
  if (is(element, "bpmn:SubProcess")) return "subProcess";
  return "task";
}

/** Same notion as `@c4visual/bpmn` coverage: tasks, call activities, empty sub-processes. */
function isTask(object: unknown): boolean {
  if (is(object, "bpmn:Task") || is(object, "bpmn:CallActivity")) return true;
  if (!is(object, "bpmn:SubProcess")) return false;
  const children = (object as FlowNodeObject).flowElements ?? [];
  return !children.some((child) => is(child, "bpmn:FlowNode"));
}
