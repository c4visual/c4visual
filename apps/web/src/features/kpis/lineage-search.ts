/**
 * The search of the lineage diagram („Herkunft der Zahlen“, `/r/$ref/kpis/$key/lineage`):
 * „Einfärben nach“ (`colorBy=system` or `colorBy=standard`, absent: System, the diagram's start)
 * and the KPIs not yet traced to a source drawn one card each (`untraced=expanded`; absent: the one
 * collapsed card). Each is its own address, as the data model diagram's, so a copied link shows the
 * same picture, an explicit Standard uncoloured.
 */
export interface LineageSearch {
  readonly colorBy?: "system" | "standard";
  readonly untraced?: "expanded";
}

/** The colouring the diagram draws: the URL's, else System; `standard` none. */
export function lineageColoring(search: LineageSearch): "system" | undefined {
  return search.colorBy === "standard" ? undefined : "system";
}

/**
 * `validateSearch` of the route. Every key is in the result, `undefined` when invalid: the router
 * lays the validated search over the raw one, so a missing key would keep the raw value.
 */
export function parseLineageSearch(search: Record<string, unknown>): LineageSearch {
  return {
    colorBy:
      search.colorBy === "system" || search.colorBy === "standard" ? search.colorBy : undefined,
    untraced: search.untraced === "expanded" ? "expanded" : undefined,
  };
}
