import type { ViewLabel, ViewPropertyFacet } from "../types";

/** The same value/count text parts for canvas, layout, accessible names and exported output. */
export function propertyFacetParts(facet: ViewPropertyFacet): readonly ViewLabel[] {
  const parts: ViewLabel[] = [facet.label];
  if (facet.count !== undefined && facet.total !== undefined) {
    parts.push({ text: ` · ${facet.count}/${facet.total}` });
  }
  if (facet.value !== undefined && facet.unranked !== undefined && facet.unranked > 0) {
    parts.push(
      { text: " · " },
      { key: "views.landscape.property.unranked", params: { count: facet.unranked } },
    );
  }
  return parts;
}
