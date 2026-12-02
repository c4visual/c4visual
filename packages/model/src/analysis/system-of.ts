import type { LandscapeKey } from "../keys";
import type { CompanyModel } from "../model";

/**
 * The system an element belongs to, for analyses that compare at system level (master-data
 * lineage, process journey: "modules collapse to their system", spec §13). Modules and containers
 * collapse to their system, components to the system of their container. Systems, assets, actors
 * and zones are their own system. A key that does not resolve (after C4V-REF-* errors) is returned
 * as it is, so callers need no special case.
 */
export function systemOf(model: CompanyModel, key: LandscapeKey): LandscapeKey {
  const visited = new Set<LandscapeKey>();
  let current = key;
  for (;;) {
    const element = model.elements[current];
    if (element === undefined || visited.has(current)) return current;
    switch (element.kind) {
      case "module":
      case "container":
      case "component":
        visited.add(current);
        current = element.parent;
        break;
      default:
        return current;
    }
  }
}
