/**
 * Which view a live preview shows for a declaration (Editor designs, "Vorschau";
 * editor-live-preview): the web editor's preview and the VS Code preview share it. Pure: the
 * compiled model and the key of the declaration at the cursor (or the pinned one) give the view
 * request, the element it centres on and the item to select. No new view types: a system and its
 * parts get their system context (L2), an interface the context of the system it starts at, with
 * the interface selected; departments, sites and roles the department or site (L1); actors, zones,
 * assets and the company the company landscape (L0); processes their journey; Stammdaten their
 * map; capabilities the capability map. Spec 1.1: a field gets the view of its record
 * (its object's map, or the map of all data for a field of transaction data), with its group or
 * record selected; a KPI the view of the data it is computed from (`from`), with that record
 * selected, else (a formula, no data yet) its department's landscape (L1); a report the system
 * context of its tool, with the tool selected, else its department's landscape. Spec 1.2:
 * a schema previews its system (the system context of the system or container its
 * `system` names, that part selected), a table its schema's system and a column its table's;
 * without a system that resolves, the company landscape.
 */
import {
  type CompanyModel,
  describedTarget,
  type ElementKey,
  type ModelElement,
} from "@c4visual/model";
import type { Audience, ViewGraph, ViewRequest } from "./types";

/** What the preview's meta line calls the view (`editor.preview.view.<name>`). */
export type PreviewView =
  | "systemContext"
  | "landscape"
  | "company"
  | "journey"
  | "masterData"
  | "masterDataAll"
  | "capabilities";

export interface PreviewTarget {
  /** The declaration the preview is for (the cursor's or the pinned one). */
  readonly key: ElementKey;
  readonly view: PreviewView;
  /** The element the view centres on, named in the header and the meta line; none for L0. */
  readonly focus?: ElementKey;
  readonly request: ViewRequest;
  /** The graph item that stands for the declaration (a node, an interface edge), if drawn. */
  readonly selection: string;
}

/** The audience mode of the view and the ref its model is from (`ViewRequest.audience`, `ref`). */
export interface PreviewTargetOptions {
  readonly audience: Audience;
  readonly ref: string;
}

/** The element of a key, if the model has it (own keys only). */
function findElement(model: CompanyModel, key: string): ModelElement | undefined {
  const elements = model.elements as Readonly<Record<string, ModelElement | undefined>>;
  return Object.hasOwn(elements, key) ? elements[key] : undefined;
}

/** The system a landscape element belongs to: itself, or the system of a part. */
function systemOf(model: CompanyModel, key: ElementKey): ModelElement | undefined {
  let element = findElement(model, key);
  for (let steps = 0; element !== undefined && steps < 8; steps++) {
    if (element.kind === "system") return element;
    if (element.kind !== "module" && element.kind !== "container" && element.kind !== "component") {
      return undefined;
    }
    element = findElement(model, element.parent);
  }
  return undefined;
}

/**
 * The preview of `key` in `model`; `undefined` when the model has no such element (it is still
 * being typed, or does not compile): the caller keeps the last preview then.
 */
export function previewTarget(
  model: CompanyModel,
  key: ElementKey,
  options: PreviewTargetOptions,
): PreviewTarget | undefined {
  const element = findElement(model, key);
  if (element === undefined) return undefined;
  const base = { audience: options.audience, filters: {}, ref: options.ref };
  const landscape = (level: "L0" | "L1" | "L2", focus?: ElementKey) =>
    ({
      type: "landscape",
      level,
      grouping: "department",
      ...(focus === undefined ? {} : { focus }),
      ...base,
    }) as const;
  const company = (focus?: ElementKey): PreviewTarget => ({
    key,
    view: "company",
    request: landscape("L0", focus),
    selection: key,
  });
  /** The view of a data object (Stammdaten or transaction data), `selection` selected. */
  const data = (object: ElementKey, selection: ElementKey): PreviewTarget | undefined => {
    const record = findElement(model, object);
    if (record?.kind === "masterData") {
      return {
        key,
        view: "masterData",
        focus: object,
        request: { type: "masterDataMap", focus: object, ...base },
        selection,
      };
    }
    if (record?.kind === "transactionData") {
      return { key, view: "masterDataAll", request: { type: "masterDataMap", ...base }, selection };
    }
    return undefined;
  };
  /** The department's landscape (L1) with the department selected; else the company's. */
  const department = (owner: ElementKey): PreviewTarget =>
    findElement(model, owner) === undefined
      ? company()
      : {
          key,
          view: "landscape",
          focus: owner,
          request: landscape("L1", owner),
          selection: owner,
        };
  switch (element.kind) {
    case "system":
    case "module":
    case "container":
    case "component": {
      const system = systemOf(model, key);
      if (system === undefined) return company(key);
      return {
        key,
        view: "systemContext",
        focus: system.key,
        request: landscape("L2", key),
        selection: key,
      };
    }
    case "interface": {
      const system = systemOf(model, element.source) ?? systemOf(model, element.target);
      const selection = `edge:${key}`;
      if (system === undefined) return { ...company(key), selection };
      return {
        key,
        view: "systemContext",
        focus: system.key,
        request: landscape("L2", system.key),
        selection,
      };
    }
    case "department":
    case "site":
      return { key, view: "landscape", focus: key, request: landscape("L1", key), selection: key };
    case "role": {
      const department = element.department;
      if (findElement(model, department) === undefined) return company();
      return {
        key,
        view: "landscape",
        focus: department,
        request: landscape("L1", department),
        selection: key,
      };
    }
    case "process":
      return {
        key,
        view: "journey",
        focus: key,
        request: { type: "processJourney", focus: key, ...base },
        selection: key,
      };
    case "masterData":
    case "attributeGroup": {
      const object = element.kind === "attributeGroup" ? element.parent : key;
      return {
        key,
        view: "masterData",
        focus: object,
        request: { type: "masterDataMap", focus: object, ...base },
        selection: key,
      };
    }
    case "transactionData":
      return {
        key,
        view: "masterDataAll",
        request: { type: "masterDataMap", ...base },
        selection: key,
      };
    case "capability":
      return {
        key,
        view: "capabilities",
        focus: key,
        request: { type: "capabilityHeatmap", focus: key, ...base },
        selection: key,
      };
    case "field":
      return data(element.parent, element.group ?? element.parent) ?? company();
    case "measure": {
      const from = element.from === undefined ? undefined : findElement(model, element.from);
      const object = from?.kind === "field" ? from.parent : from?.key;
      return (
        (object === undefined ? undefined : data(object, object)) ?? department(element.department)
      );
    }
    case "report": {
      const tool = element.system === undefined ? undefined : systemOf(model, element.system);
      if (tool === undefined) return department(element.department);
      return {
        key,
        view: "systemContext",
        focus: tool.key,
        request: landscape("L2", tool.key),
        selection: tool.key,
      };
    }
    // Spec 1.6: the first element the document describes; without one its department.
    case "document": {
      for (const line of element.describes) {
        const target = describedTarget(model, element, line);
        const preview =
          target === undefined ? undefined : previewTarget(model, target.key, options);
        if (preview !== undefined) return { ...preview, key };
      }
      return element.department === undefined ? company() : department(element.department);
    }
    case "schema":
    case "table":
    case "column": {
      // Spec 1.2: the system context of the system or container the schema names, with
      // that part selected; a column the same as its table, a table as its schema.
      const table = element.kind === "column" ? findElement(model, element.parent) : element;
      const schema = table?.kind === "table" ? findElement(model, table.parent) : table;
      const part = schema?.kind === "schema" ? schema.system : undefined;
      const system = part === undefined ? undefined : systemOf(model, part);
      if (part === undefined || system === undefined) return company();
      return {
        key,
        view: "systemContext",
        focus: system.key,
        request: landscape("L2", part),
        selection: part,
      };
    }
    case "actor":
    case "zone":
    case "asset":
      return company(key);
    default:
      return company();
  }
}

/**
 * `id` when the graph draws an item with it (a node, an edge or a group), the line that stands
 * for it when its edge is drawn as part of one with others (`ViewEdgeBundle.edges`), else `null`:
 * the preview selects `PreviewTarget.selection` only when its view draws it.
 */
export function drawnItem(graph: ViewGraph, id: string): string | null {
  const drawn =
    graph.nodes.some((node) => node.id === id) ||
    graph.edges.some((edge) => edge.id === id) ||
    graph.groups.some((group) => group.id === id);
  if (drawn) return id;
  // An edge drawn as part of one line with others (`bundleEdges`): that line.
  return graph.edges.find((edge) => edge.bundle?.edges?.includes(id))?.id ?? null;
}

/**
 * The element a drawn item stands for: a node's or group's element (none for a summary node,
 * which stands for several); an interface edge's interface, an aggregated or derived edge's
 * first key. Both previews list its details as "Auswahl" (moved from apps/web for the VS Code
 * preview); the web app's view pages open it. `prefer` (the previews pass the declaration's
 * key) is the answer when the item is an edge that stands for it among others: a line drawn
 * for several interfaces (`bundleEdges`) keeps its first edge's id, and its first element is
 * then another interface than the declaration's.
 */
export function itemElement(
  graph: ViewGraph,
  id: string,
  prefer?: ElementKey,
): ElementKey | undefined {
  const node = graph.nodes.find((candidate) => candidate.id === id);
  if (node !== undefined) return node.summary === undefined ? node.element : undefined;
  const group = graph.groups.find((candidate) => candidate.id === id);
  if (group !== undefined) return group.element;
  const edge = graph.edges.find((candidate) => candidate.id === id);
  if (edge === undefined) return undefined;
  if (prefer !== undefined && edge.elements.includes(prefer)) return prefer;
  return edge.elements[0];
}
