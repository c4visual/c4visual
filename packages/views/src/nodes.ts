import {
  type CompanyModel,
  compareElementKeys,
  type Diagnostic,
  type DiagnosticCode,
  type ElementKey,
  type LandscapeKey,
  type ModelElement,
  type Severity,
  systemOf,
} from "@c4visual/model";
import { sortedUnique } from "./compare";
import { containerOf } from "./elements";
import { compact, type GraphBuilder, maxSeverity } from "./graph-builder";
import { categoryOf, elementStatus } from "./semantics";
import type { Emphasis, ViewElementRef, ViewElementRefs, ViewNodeDetails } from "./types";

/**
 * Adds the node of `key` and the nodes of its containers (system of a module, container of a
 * component, master-data object of a group, zone of an asset), without groups. Returns the node
 * id; undefined for a key that does not resolve. An existing node only gets its emphasis raised.
 */
export function addElementNode(
  graph: GraphBuilder,
  model: CompanyModel,
  key: ElementKey,
  details: (element: ModelElement) => ViewNodeDetails,
  emphasis?: Emphasis,
  visiting: ReadonlySet<ElementKey> = new Set(),
): string | undefined {
  const element = model.elements[key];
  if (element === undefined || visiting.has(key)) return undefined;
  const container = containerOf(element);
  const parent =
    container === undefined
      ? undefined
      : addElementNode(graph, model, container, details, undefined, new Set([...visiting, key]));
  if (graph.hasNode(key)) {
    graph.emphasize(key, emphasis);
    return key;
  }
  graph.addNode(
    compact({
      id: key,
      element: key,
      kind: element.kind,
      label: element.name,
      parent,
      category: categoryOf(model, element),
      status: elementStatus(element),
      emphasis,
      details: details(element),
    }),
  );
  return key;
}

/**
 * The `refs` table of view-specific data: kind and name of every key that resolves, plus the
 * system of each module, container and component. Inserted in key order.
 */
export function elementRefs(model: CompanyModel, keys: Iterable<ElementKey>): ViewElementRefs {
  const wanted = new Set<ElementKey>();
  for (const key of keys) {
    const element = model.elements[key];
    if (element === undefined) continue;
    wanted.add(key);
    const system = partSystem(model, element);
    if (system !== undefined) wanted.add(system);
  }
  const refs: Record<string, ViewElementRef> = {};
  for (const key of [...wanted].sort(compareElementKeys)) {
    const element = model.elements[key] as ModelElement;
    refs[key] = compact({
      kind: element.kind,
      name: element.name,
      system: partSystem(model, element),
    });
  }
  return refs;
}

function partSystem(model: CompanyModel, element: ModelElement): LandscapeKey | undefined {
  if (element.kind !== "module" && element.kind !== "container" && element.kind !== "component") {
    return undefined;
  }
  const system = systemOf(model, element.key);
  return system !== element.key && model.elements[system] !== undefined ? system : undefined;
}

/** Highest severity and sorted codes of some findings; both absent for none. */
export function findingSummary(diagnostics: readonly Diagnostic[]): {
  readonly severity?: Severity;
  readonly codes?: readonly DiagnosticCode[];
} {
  if (diagnostics.length === 0) return {};
  return compact({
    severity: maxSeverity(diagnostics.map((d) => d.severity)),
    codes: sortedUnique(diagnostics.map((d) => d.code)),
  });
}
