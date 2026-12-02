import {
  type CompanyModel,
  propertyScaleOf,
  wellKnownProperty,
  wellKnownValue,
} from "@c4visual/model";
import { heatmapGrade } from "../capabilities/derive-heatmap";
import { compareStrings } from "../compare";
import { containmentChain } from "../elements";
import { ViewRequestError } from "../errors";
import type {
  LandscapeRequest,
  ViewGraph,
  ViewLabel,
  ViewNode,
  ViewPropertyBucket,
  ViewPropertyFacet,
} from "../types";

/** The decided fields the landscape always offers to colour by. */
const LANDSCAPE_BUILT_IN_PROPERTIES = [
  "lifecycle",
  "criticality",
  "hosting",
  "disposition",
] as const;

/**
 * The property keys the landscape colours by: the four decided fields first, then the authored
 * scales; no unordered property implies a rank. The web's select and `c4visual export landscape
 * --color-by` offer exactly these.
 */
export function landscapeColorProperties(model: Pick<CompanyModel, "propertyScales">): string[] {
  return [
    ...LANDSCAPE_BUILT_IN_PROPERTIES,
    ...Object.keys(model.propertyScales ?? {})
      .filter((key) => !LANDSCAPE_BUILT_IN_PROPERTIES.some((builtIn) => builtIn === key))
      .sort(compareStrings),
  ];
}

/**
 * The values `property` colours by, in scale order, each as the facet the landscape gives a card
 * with it: its value, label and grade. The authored scale wins over the well-known values, as in
 * `colorLandscape`. Administration · Farben lists these to pick a colour profile's colours
 * (ADR-0039); a property without a scale has none.
 */
export function landscapeColorValues(
  model: Pick<CompanyModel, "propertyScales">,
  property: string,
): readonly ViewPropertyFacet[] {
  const authored = propertyScaleOf(model, property);
  const known = wellKnownProperty(property, "system");
  const scale = authored?.values ?? known?.values ?? [];
  // A value listed twice ranks at its first position, as on the cards.
  return [...new Set(scale)].map((value) => ({
    value,
    label:
      authored === undefined && known?.type === "value"
        ? { key: `${property}.${value}`, params: { ns: "enums" } }
        : { text: value },
    grade: heatmapGrade(scale.indexOf(value), scale.length),
  }));
}

const UNSET: ViewLabel = { key: "views.heatmap.property.unset" };
const MIXED: ViewLabel = { key: "views.heatmap.property.mixed" };

/** Color-by semantics of the exact filtered neighbourhood/comparison, after group folding. */
export function colorLandscape(
  graph: ViewGraph,
  expanded: ViewGraph,
  model: CompanyModel,
  request: LandscapeRequest,
  base?: CompanyModel,
): ViewGraph {
  if (request.colorBy !== "property") return graph;
  const property = request.property;
  if (property === undefined || property === "") throw new ViewRequestError("propertyRequired");
  const authored = propertyScaleOf(model, property);
  const known = wellKnownProperty(property, "system");
  const scale = authored?.values ?? known?.values ?? [];
  const rank = (value: string | undefined) => (value === undefined ? -1 : scale.indexOf(value));
  const facets = new Map<string, ViewPropertyFacet>();
  const systems = new Map<string, string>();
  for (const node of expanded.nodes) {
    if (
      node.kind !== "system" &&
      node.kind !== "module" &&
      node.kind !== "container" &&
      node.kind !== "component"
    )
      continue;
    const source = node.change === "removed" ? (base ?? model) : model;
    const system = containmentChain(source, node.element).find((item) => item.kind === "system");
    if (system === undefined) continue;
    systems.set(node.id, system.key);
    const raw = Object.hasOwn(system.properties, property)
      ? system.properties[property]
      : undefined;
    const canonical =
      raw !== undefined && authored === undefined && known?.type === "value"
        ? wellKnownValue(known, raw)
        : undefined;
    const value = canonical ?? raw;
    const label: ViewLabel =
      value === undefined
        ? UNSET
        : canonical === undefined
          ? { text: value }
          : { key: `${property}.${canonical}`, params: { ns: "enums" } };
    const r = rank(value);
    facets.set(node.id, {
      ...(value === undefined ? {} : { value }),
      label,
      ...(r < 0 ? {} : { grade: heatmapGrade(r, scale.length) }),
    });
  }
  const nodeById = new Map(expanded.nodes.map((node) => [node.id, node]));
  const groupIds = new Set(expanded.groups.map((group) => group.id));
  const held = new Map<string, Map<string, ViewPropertyFacet>>();
  for (const node of expanded.nodes) {
    const facet = facets.get(node.id);
    const system = systems.get(node.id);
    if (facet === undefined || system === undefined || node.change === "removed") continue;
    let parent = node.parent;
    const seen = new Set<string>();
    while (parent !== undefined && !groupIds.has(parent) && !seen.has(parent)) {
      seen.add(parent);
      parent = nodeById.get(parent)?.parent;
    }
    if (parent === undefined || !groupIds.has(parent)) continue;
    const members = held.get(parent) ?? new Map<string, ViewPropertyFacet>();
    members.set(system, facet);
    held.set(parent, members);
  }
  const nodes = graph.nodes.map((node): ViewNode => {
    const facet = facets.get(node.id);
    return facet === undefined ? node : { ...node, propertyFacet: facet };
  });
  const groups = graph.groups.map((group) => {
    const values = [...(held.get(group.id)?.values() ?? [])];
    if (group.collapsed === undefined || values.length === 0) return group;
    const unranked = values.filter((value) => rank(value.value) < 0).length;
    const highestRank = values.reduce((highest, value) => Math.max(highest, rank(value.value)), -1);
    const selected =
      highestRank >= 0 ? values.find((value) => rank(value.value) === highestRank) : undefined;
    const distinct = new Set(values.map((value) => value.value));
    const chosen: ViewPropertyFacet =
      selected ??
      (distinct.size === 1 ? (values[0] as ViewPropertyFacet) : { mixed: true, label: MIXED });
    const count =
      selected === undefined
        ? values.length
        : values.filter((value) => value.value === selected.value).length;
    return { ...group, propertyFacet: { ...chosen, count, total: values.length, unranked } };
  });
  const byBucket = new Map<string, { facet: ViewPropertyFacet; items: string[] }>();
  for (const item of [...nodes, ...groups]) {
    const facet = item.propertyFacet;
    if (facet === undefined) continue;
    const key = facet.mixed
      ? "mixed"
      : facet.value === undefined
        ? "unset"
        : `value:${facet.value}`;
    const entry = byBucket.get(key) ?? { facet, items: [] };
    entry.items.push(item.id);
    byBucket.set(key, entry);
  }
  const buckets: ViewPropertyBucket[] = [...byBucket.values()]
    .map(({ facet, items }) => ({
      ...(facet.value === undefined ? {} : { value: facet.value }),
      ...(facet.mixed === true ? { mixed: true as const } : {}),
      ...(facet.grade === undefined ? {} : { grade: facet.grade }),
      label: facet.label,
      items: items.sort(compareStrings),
    }))
    .sort((a, b) => {
      if (a.value === undefined || b.value === undefined) {
        const tail = (v: ViewPropertyBucket) => (v.value !== undefined ? 0 : v.mixed ? 1 : 2);
        return tail(a) - tail(b);
      }
      const ar = rank(a.value),
        br = rank(b.value);
      return ar >= 0 || br >= 0
        ? ar < 0
          ? 1
          : br < 0
            ? -1
            : ar - br
        : compareStrings(a.value, b.value);
    });
  return {
    ...graph,
    nodes,
    groups,
    propertyColoring: {
      property,
      label:
        known === undefined
          ? { text: property }
          : { key: `wellKnownProperty.${property}`, params: { ns: "enums" } },
      scale: [...scale],
      buckets,
    },
  };
}
