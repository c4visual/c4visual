/**
 * The default colours of „Standard“ (ADR-0039): the well-known properties
 * with a closed value set (`WELL_KNOWN_PROPERTIES` of
 * type `value` in `packages/model`, ADR-0009) map each built-in value to one of the palette's ten
 * colours. The renderers (diagram-ui's canvas and legend, `renderViewSvg`) apply them; a saved
 * colour profile overrides them value by value. The system colourings (the data model's leading
 * system, the lineage's system) colour each system by its kind (ADR-0039 update 2026-11-30). A
 * graph never carries a colour: these are the renderer's, as `EXPORT_THEMES` is.
 */
import { wellKnownProperty, wellKnownValue } from "@c4visual/model";
import {
  DATA_MODEL_COLOR_PROPERTY,
  NODE_CATEGORIES,
  type NodeCategory,
  PROCESS_MAP_DEPARTMENT_PROPERTY,
  type ViewGraph,
  type ViewPropertyBucket,
  type ViewPropertyColoring,
  type ViewPropertyFacet,
} from "../types";

/**
 * The palette's colour names, in the order every reader lists them; the same ten as the contract's
 * `PALETTE_COLOURS` and diagram-ui's (`apps/web/test/colour-palette.test.ts`).
 */
export const PROPERTY_PALETTE = [
  "red",
  "orange",
  "amber",
  "green",
  "teal",
  "blue",
  "indigo",
  "violet",
  "pink",
  "grey",
] as const;
export type PropertyPaletteColour = (typeof PROPERTY_PALETTE)[number];

/**
 * Standard's colour per built-in value. Lebenszyklus: from planned to its end; Kritikalität: from
 * green to red; Hosting: the palette's cool, non-judging hues; Strategie: a TIME review's colours.
 */
export const STANDARD_PROPERTY_COLOURS = {
  lifecycle: { planned: "blue", active: "green", phase_out: "amber", end_of_life: "grey" },
  criticality: { low: "green", medium: "amber", high: "orange", critical: "red" },
  hosting: {
    on_premises: "blue",
    private_cloud: "indigo",
    saas: "teal",
    hybrid: "violet",
    external_provider: "pink",
  },
  disposition: { keep: "blue", invest: "green", migrate: "amber", retire: "red" },
  // A process's review status (#402): Entwurf blue, In Abstimmung amber, Abgestimmt green,
  // Überarbeitung nötig red; „ohne Status“ has no colour (the neutral card).
  review_status: { draft: "blue", in_review: "amber", approved: "green", rework: "red" },
} as const satisfies Readonly<Record<string, Readonly<Record<string, PropertyPaletteColour>>>>;

/**
 * Standard's colour per system kind (ADR-0039: "Colour by system kind instead"): the system
 * colourings (the data model's leading system, the lineage's
 * system, `DATA_MODEL_COLOR_PROPERTY`) colour a card by its system's level or kind as the
 * landscape draws it (`categoryOf`), never one colour per system. Four palette colours, none
 * repeated, in the hues the landscape's level looks lean to: Ebene 4 · Geschäft the cool blue of
 * the business lanes, Ebene 3 · Betrieb teal between business and shop floor, Shopfloor (OT) the
 * green of the OT lane and border, extern the neutral grey of the external column.
 */
export const STANDARD_SYSTEM_KIND_COLOURS = {
  isa4: "blue",
  isa3: "teal",
  ot: "green",
  external: "grey",
} as const satisfies Readonly<Record<NodeCategory, PropertyPaletteColour>>;

/**
 * Standard's colours of the process map's departments (`PROCESS_MAP_DEPARTMENT_PROPERTY`, #402):
 * given to the departments in the order of their buckets (the map's rows), round and round; no
 * red (a finding's colour) and no grey (the neutral card).
 */
export const STANDARD_DEPARTMENT_COLOURS = [
  "blue",
  "teal",
  "violet",
  "amber",
  "green",
  "pink",
  "indigo",
  "orange",
] as const satisfies readonly PropertyPaletteColour[];

/** One property's colours: value → palette colour name. */
export type PropertyValueColours = Readonly<Record<string, string>>;

/** A system colouring's values with their systems' kinds (a coloring's buckets, a values list). */
export type SystemKinds = readonly Pick<ViewPropertyFacet, "value" | "category">[];

export function isPropertyPaletteColour(value: unknown): value is PropertyPaletteColour {
  return typeof value === "string" && (PROPERTY_PALETTE as readonly string[]).includes(value);
}

const NONE: PropertyValueColours = Object.freeze({});

/**
 * Standard's colours of `property`, by the value as a card shows it: each built-in value and each
 * alias of one (`hoch` takes `high`'s colour), so a workspace's own scale that writes the German
 * words takes them too. The system colourings (`DATA_MODEL_COLOR_PROPERTY`): each system of
 * `systems` its kind's colour (`STANDARD_SYSTEM_KIND_COLOURS`). The process map's departments
 * (`PROCESS_MAP_DEPARTMENT_PROPERTY`): each department of `systems` (the buckets) the next of
 * `STANDARD_DEPARTMENT_COLOURS`. Empty for any other property
 * (dates, numbers, text, own keys).
 */
export function standardColours(
  property: string | undefined,
  systems?: SystemKinds,
): PropertyValueColours {
  if (property === DATA_MODEL_COLOR_PROPERTY) return systemKindColours(systems);
  if (property === PROCESS_MAP_DEPARTMENT_PROPERTY) return departmentColours(systems);
  if (property === undefined || !Object.hasOwn(STANDARD_PROPERTY_COLOURS, property)) return NONE;
  const defaults: Readonly<Record<string, PropertyPaletteColour>> =
    STANDARD_PROPERTY_COLOURS[property as keyof typeof STANDARD_PROPERTY_COLOURS];
  const known = wellKnownProperty(property);
  if (known?.type !== "value") return NONE;
  const colours: Record<string, PropertyPaletteColour> = {};
  const spellings = [...(known.values ?? []), ...Object.keys(known.aliases ?? {})];
  for (const spelling of spellings) {
    const value = wellKnownValue(known, spelling);
    if (value !== undefined && Object.hasOwn(defaults, value)) {
      colours[spelling] = defaults[value] as PropertyPaletteColour;
    }
  }
  return colours;
}

/** Each department of `buckets` (by key), in their order → `STANDARD_DEPARTMENT_COLOURS`. */
function departmentColours(buckets: SystemKinds | undefined): PropertyValueColours {
  const colours: Record<string, PropertyPaletteColour> = {};
  let index = 0;
  for (const { value } of buckets ?? []) {
    if (value === undefined || Object.hasOwn(colours, value)) continue;
    colours[value] = STANDARD_DEPARTMENT_COLOURS[
      index % STANDARD_DEPARTMENT_COLOURS.length
    ] as PropertyPaletteColour;
    index++;
  }
  return colours;
}

/** Each system of `systems` (by key) → its kind's colour; a system without a kind has none. */
function systemKindColours(systems: SystemKinds | undefined): PropertyValueColours {
  const colours: Record<string, PropertyPaletteColour> = {};
  for (const { value, category } of systems ?? []) {
    if (value !== undefined && category !== undefined) {
      colours[value] = STANDARD_SYSTEM_KIND_COLOURS[category];
    }
  }
  return colours;
}

/**
 * The colours a renderer draws for `property`: Standard's defaults, then the profile's own colour
 * for each value it colours (a saved profile wins value by value; a name outside the palette is
 * ignored, so that value keeps its default). `systems`: a system colouring's values with their
 * kinds (`graph.propertyColoring.buckets`). `undefined` when nothing is coloured.
 */
export function withStandardColours(
  property: string | undefined,
  profile: PropertyValueColours | undefined,
  systems?: SystemKinds,
): PropertyValueColours | undefined {
  const colours: Record<string, string> = { ...standardColours(property, systems) };
  for (const [value, colour] of Object.entries(profile ?? {})) {
    if (isPropertyPaletteColour(colour)) colours[value] = colour;
  }
  return Object.keys(colours).length === 0 ? undefined : colours;
}

/**
 * The property a graph's cards are coloured by: the landscape's (and the data model's, the
 * lineage's) `propertyColoring`, else the capability map's `property` and `systemProperty`
 * colourings. Coverage and the share of shadow IT colour by no property.
 */
export function colouredProperty(
  graph: Pick<ViewGraph, "propertyColoring" | "heatmap"> | undefined,
): string | undefined {
  if (graph?.propertyColoring !== undefined) return graph.propertyColoring.property;
  const heatmap = graph?.heatmap;
  return heatmap?.colorBy === "property" || heatmap?.colorBy === "systemProperty"
    ? heatmap.property
    : undefined;
}

/**
 * One row of a property colouring's legend: a bucket's sample and label, or a system kind's
 * (`kind`) standing for every system of that kind drawn in its kind's colour.
 */
export interface PropertyLegendRow {
  /** The bucket's look (value, „gemischt“, „nicht angegeben“, grade) and label. */
  readonly facet: Pick<ViewPropertyBucket, "value" | "mixed" | "grade" | "label">;
  /** A system kind's row: the kind it stands for. */
  readonly kind?: NodeCategory;
  /** The palette colour of the sample; absent: the Standard tile look of `facet`. */
  readonly colour?: PropertyPaletteColour;
}

/**
 * The legend rows of a property colouring, drawn with `colours` (`withStandardColours`): one row
 * per bucket. A system colouring (`DATA_MODEL_COLOR_PROPERTY`) lists instead the kinds
 * whose systems draw in their kind's colour, in the landscape's order (Ebene 4 · Geschäft, Ebene 3
 * · Betrieb, Shopfloor (OT), extern) and labelled as the landscape's legend labels them; then each
 * system a profile gives a colour of its own, by name; then „gemischt“ and „nicht angegeben“. The
 * cards name their systems on their value line.
 */
export function propertyLegendRows(
  coloring: Pick<ViewPropertyColoring, "property" | "buckets"> | undefined,
  colours: PropertyValueColours | undefined,
): readonly PropertyLegendRow[] {
  if (coloring === undefined) return [];
  const colourOf = (bucket: ViewPropertyBucket): PropertyPaletteColour | undefined => {
    if (bucket.mixed === true || bucket.value === undefined || colours === undefined) return;
    if (!Object.hasOwn(colours, bucket.value)) return;
    const colour = colours[bucket.value];
    return isPropertyPaletteColour(colour) ? colour : undefined;
  };
  const row = (bucket: ViewPropertyBucket): PropertyLegendRow => {
    const colour = colourOf(bucket);
    return { facet: bucket, ...(colour === undefined ? {} : { colour }) };
  };
  if (coloring.property !== DATA_MODEL_COLOR_PROPERTY) return coloring.buckets.map(row);
  const kinds = new Set<NodeCategory>();
  const own: PropertyLegendRow[] = [];
  for (const bucket of coloring.buckets) {
    const kind = bucket.category;
    if (kind !== undefined && colourOf(bucket) === STANDARD_SYSTEM_KIND_COLOURS[kind]) {
      kinds.add(kind);
    } else own.push(row(bucket));
  }
  return [
    ...NODE_CATEGORIES.filter((kind) => kinds.has(kind)).map(
      (kind): PropertyLegendRow => ({
        facet: { label: { key: `views.legend.category.${kind}` } },
        kind,
        colour: STANDARD_SYSTEM_KIND_COLOURS[kind],
      }),
    ),
    ...own,
  ];
}
