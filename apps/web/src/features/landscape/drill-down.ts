/**
 * Where opening a landscape item (its open button, a double click, Enter on the selection) leads
 * (docs/product/views.md, "Company landscape + drill-down"): departments and sites to L1,
 * systems to their context (L2), the context's own system to its parts (L3), processes to their
 * journey, master data to its map, the summary card of the Stammdaten a system leads to the
 * Stammdaten map's Datenhoheitsmatrix, anything else to the element page.
 */
import type { CompanyModel, ElementKey } from "@c4visual/model";
import {
  itemElement,
  type LandscapeLevel,
  type SystemParts,
  systemPartsOf,
  type ViewGraph,
} from "@c4visual/views";
import { dslPath, findElement } from "../views/text";
import type { ViewTarget } from "../views/view-frame";

/**
 * A ghost of the change overlay: an element, edge or lane only the comparison's base has.
 * Its key is not in the model shown, so it opens no element panel and leads nowhere.
 */
export function isGhost(graph: ViewGraph, id: string): boolean {
  const item =
    graph.nodes.find((candidate) => candidate.id === id) ??
    graph.groups.find((candidate) => candidate.id === id) ??
    graph.edges.find((candidate) => candidate.id === id);
  return item?.change === "removed";
}

/** The landscape shown: its level and focus. */
export interface LandscapePlace {
  readonly level: LandscapeLevel;
  readonly focus?: ElementKey;
}

/** The landscape shown, and the parts a parts view (L3) opened from it draws: the audience's. */
export interface OpenPlace extends LandscapePlace {
  readonly parts: SystemParts;
}

/**
 * The deeper view opening `id` leads to: `drillDown`'s target when it lies below the
 * view shown. Such an item shows the open button, and its details sheet the primary action.
 * None for:
 *
 * - a ghost, and an item that has only its element page;
 * - the view already shown: the focus department or site of its own L1, the focus system of a
 *   context whose focus is one of its parts;
 * - the focus system of its parts view (L3): its context lies above, and the sheet links it as
 *   "Systemkontext" among the element's views;
 * - the focus system of its context (L2) without parts to draw for the audience (`current.parts`:
 *   modules, or containers and components): its L3 would show nothing more.
 *
 * A double click and Enter still follow `drillDown`.
 */
export function deeperView(
  model: CompanyModel,
  graph: ViewGraph,
  id: string,
  current: OpenPlace,
): ViewTarget | undefined {
  if (isGhost(graph, id)) return undefined;
  const target = drillDown(model, graph, id, current);
  if (target === undefined || target.view === "element") return undefined;
  if (target.view !== "landscape") return target;
  const { level, focus } = target.search;
  const focused = isFocus(graph, id);
  if (level === current.level && (focused || focus === current.focus)) return undefined;
  if (focused && current.level === "L3") return undefined;
  if (level === "L3" && focus !== undefined) {
    if (systemPartsOf(model, focus, current.parts).length === 0) return undefined;
  }
  return target;
}

/** Whether `id` is the item the view is about (`emphasis: "focus"`). */
function isFocus(graph: ViewGraph, id: string): boolean {
  const item =
    graph.nodes.find((candidate) => candidate.id === id) ??
    graph.groups.find((candidate) => candidate.id === id);
  return item?.emphasis === "focus";
}

/** The nodes and groups of `graph` with a deeper view (`deeperView`): ViewCanvas's `openable`. */
export function openableItems(
  model: CompanyModel,
  graph: ViewGraph,
  current: OpenPlace,
): ReadonlySet<string> {
  const ids = [...graph.nodes, ...graph.groups].map((item) => item.id);
  return new Set(ids.filter((id) => deeperView(model, graph, id, current) !== undefined));
}

export function drillDown(
  model: CompanyModel,
  graph: ViewGraph,
  id: string,
  current: LandscapePlace,
): ViewTarget | undefined {
  if (graph.nodes.some((node) => node.id === id && node.summary?.kind === "leadingData")) {
    return { view: "masterData" };
  }
  const key = itemElement(graph, id);
  if (key === undefined) return undefined;
  const element = findElement(model, key);
  if (element === undefined) return undefined;
  switch (element.kind) {
    case "department":
    case "site":
      return { view: "landscape", search: { level: "L1", focus: element.key } };
    case "system":
      if (element.key === current.focus && current.level === "L2") {
        return { view: "landscape", search: { level: "L3", focus: element.key } };
      }
      return { view: "landscape", search: { level: "L2", focus: element.key } };
    case "module":
    case "container":
    case "component":
      // A part on its own system's parts view has nothing below it: show its details.
      if (current.level === "L3") return { view: "element", key: element.key };
      return { view: "landscape", search: { level: "L2", focus: element.key } };
    case "process":
      return { view: "process", id: dslPath(element.key) };
    case "masterData":
      return { view: "masterData", id: dslPath(element.key) };
    case "attributeGroup":
      return { view: "masterData", id: dslPath(element.parent) };
    default:
      return { view: "element", key: element.key };
  }
}
