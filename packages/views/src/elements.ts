import {
  type CompanyModel,
  type ElementKey,
  elementsOfKind,
  type LandscapeKey,
  type ModelElement,
} from "@c4visual/model";
import type { SystemParts } from "./types";

/**
 * The element a node of `element` is drawn inside: the system of a module or container, the
 * container of a component, the master-data object of an attribute group, the zone of an asset.
 */
export function containerOf(element: ModelElement): ElementKey | undefined {
  switch (element.kind) {
    case "module":
    case "container":
    case "component":
    case "attributeGroup":
      return element.parent;
    case "asset":
      return element.zone;
    default:
      return undefined;
  }
}

/**
 * Where an element is represented when it has no node of its own: its container, or the
 * department of a role or process. Used to attach edges and findings to the nearest visible item.
 */
export function representativeOf(element: ModelElement): ElementKey | undefined {
  switch (element.kind) {
    case "role":
    case "process":
      return element.department;
    default:
      return containerOf(element);
  }
}

/** The element and its containers, innermost first. Stops at dangling keys and cycles. */
export function containmentChain(model: CompanyModel, key: ElementKey): ModelElement[] {
  const chain: ModelElement[] = [];
  let current: ElementKey | undefined = key;
  while (current !== undefined) {
    const element: ModelElement | undefined = model.elements[current];
    if (element === undefined || chain.includes(element)) break;
    chain.push(element);
    current = containerOf(element);
  }
  return chain;
}

/** `key` is `ancestor` or one of its parts (module, container, component). */
export function isPartOf(model: CompanyModel, key: ElementKey, ancestor: ElementKey): boolean {
  return containmentChain(model, key).some((element) => element.key === ancestor);
}

/**
 * The parts a system's parts view (landscape L3) draws inside it: its modules (`functional`), or
 * its containers and their components (`technical`). In model order.
 */
export function systemPartsOf(
  model: CompanyModel,
  system: ElementKey,
  parts: SystemParts,
): ModelElement[] {
  if (parts === "functional") {
    return elementsOfKind(model, "module").filter((module) => module.parent === system);
  }
  return elementsOfKind(model, "container", "component").filter((part) =>
    isPartOf(model, part.key, system),
  );
}

/**
 * The element an interface partner is drawn as: the system of a module, container or component;
 * assets, actors and systems stand for themselves.
 */
export function partnerOf(model: CompanyModel, key: LandscapeKey): ModelElement | undefined {
  return containmentChain(model, key).find(
    (element) =>
      element.kind !== "module" && element.kind !== "container" && element.kind !== "component",
  );
}
