import type {
  CompanyModel,
  Interface,
  IsaLevel,
  LandscapeElement,
  ModelElement,
} from "@c4visual/model";
import type { AudiencePreset } from "./audience";
import { containmentChain } from "./elements";
import { compact } from "./graph-builder";
import type { NodeCategory, ViewEdgeDetails, ViewNodeDetails, ViewStatus } from "./types";

/** ISA-95 band of a level: 4 business, 3 operations, 2–0 shop floor. */
export function levelCategory(level: IsaLevel): NodeCategory {
  return level === 4 ? "isa4" : level === 3 ? "isa3" : "ot";
}

/**
 * The category of a landscape element: external systems and actors are `external`; systems,
 * zones and assets fall into their ISA-95 band; parts inherit their system's category. Zones
 * without a level and assets without one are shop floor. Other elements have no category.
 */
export function categoryOf(model: CompanyModel, element: ModelElement): NodeCategory | undefined {
  switch (element.kind) {
    case "actor":
      return "external";
    case "system":
      return element.external ? "external" : levelCategory(element.level);
    case "zone":
    case "asset":
      return element.level === undefined ? "ot" : levelCategory(element.level);
    case "module":
    case "container":
    case "component": {
      const system = containmentChain(model, element.key).find((e) => e.kind === "system");
      return system === undefined ? undefined : categoryOf(model, system);
    }
    default:
      return undefined;
  }
}

/** Status facts of an element: `local` for department-local declarations (shadow IT). */
export function elementStatus(element: ModelElement): ViewStatus[] {
  return element.provenance.local ? ["local"] : [];
}

/** Status facts of an interface: `local`, and `manual` for `protocol manual`. */
export function interfaceStatus(iface: Interface): ViewStatus[] {
  return [...elementStatus(iface), ...(iface.protocol === "manual" ? (["manual"] as const) : [])];
}

/** What an interface edge shows: carried data (business), technicalities (Experts). */
export function interfaceDetails(iface: Interface, preset: AudiencePreset): ViewEdgeDetails {
  const technical = preset.technicalDetails;
  return compact({
    carries: preset.businessDetails ? iface.carries : undefined,
    protocol: technical ? iface.protocol : undefined,
    format: technical ? iface.format : undefined,
    trigger: technical ? iface.trigger : undefined,
    middleware: technical ? iface.middleware : undefined,
  });
}

/**
 * What a node shows besides its label, by element kind; `technicalDetails` adds ids, levels and
 * technologies. View-specific fields (`usedBy`, `steps`, coverage) are added by the views.
 */
export function nodeDetails(element: ModelElement, preset: AudiencePreset): ViewNodeDetails {
  const technical = preset.technicalDetails;
  const base = { id: technical ? element.id : undefined, description: element.description };
  switch (element.kind) {
    case "system":
      return compact({
        ...base,
        systemCategory: element.category,
        vendor: element.vendor,
        level: technical ? element.level : undefined,
      });
    case "container":
    case "component":
      return compact({ ...base, technology: technical ? element.technology : undefined });
    case "zone":
      return compact({ ...base, level: technical ? element.level : undefined });
    case "asset":
      return compact({
        ...base,
        assetKind: element.assetKind,
        vendor: element.vendor,
        level: technical ? element.level : undefined,
      });
    case "role":
      return compact({ ...base, headcount: element.count });
    case "process":
      return compact({ ...base, processCategory: element.category });
    default:
      return compact(base);
  }
}

/** Elements that are drawn in the landscape's grouping (as top-level nodes). */
export type GroupedElement = Extract<
  LandscapeElement,
  { readonly kind: "system" | "actor" | "zone" | "asset" }
>;

export function isGroupedElement(element: ModelElement): element is GroupedElement {
  return (
    element.kind === "system" ||
    element.kind === "actor" ||
    element.kind === "zone" ||
    element.kind === "asset"
  );
}
