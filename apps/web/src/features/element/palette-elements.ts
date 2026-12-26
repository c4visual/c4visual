/**
 * The command palette's "Elemente": every model kind, with existing contextual
 * hints and routes. Containers/components follow the audience mode. An alias (`aliases`, spec 1.1:
 * of a KPI, a report, Stammdaten, Bewegungsdaten or a field) finds an element as its name does;
 * a description, vendor, category, tag or property value finds it too, below
 * every name/path match. Schemas, tables and columns (spec 1.2) are found by their id path
 * and their physical name, a column also as „TABELLE.SPALTE“, in Expert mode only. No
 * React.
 */
import type { Audience } from "@c4visual/api-contract";
import type { CompanyModel, ModelElement } from "@c4visual/model";
import { dslPath, findElement as elementOf, nameOf, qualifiedName } from "../views/names";

/** Every model kind; entries are sorted by display name, independently of this list. */
export const PALETTE_ELEMENT_KINDS = [
  "system",
  "module",
  "process",
  "masterData",
  "capability",
  "company",
  "legalEntity",
  "site",
  "department",
  "role",
  "actor",
  "interface",
  "transactionData",
  "attributeGroup",
  "zone",
  "asset",
  "container",
  "component",
  "measure",
  "report",
  "field",
  "schema",
  "table",
  "column",
  "valueStream",
  "stage",
  "document",
] as const satisfies readonly ModelElement["kind"][];

/**
 * The kinds only Expert mode lists (presentation, never permission): containers and components,
 * and the physical schemas, tables and columns, whose names are physical names (physical
 * names show only in Expert mode).
 */
const EXPERT_KINDS: ReadonlySet<PaletteElementKind> = new Set([
  "container",
  "component",
  "schema",
  "table",
  "column",
]);

export type PaletteElementKind = (typeof PALETTE_ELEMENT_KINDS)[number];

/**
 * Where an entry goes: a process opens its journey, a Stammdaten object/group the object's map (the views of
 * `ElementViewLinks`), a KPI or report its page under "Kennzahlen", every other element
 * its element page in Architektur (a field too: it links on to its object's page).
 */
export type PaletteTarget =
  | { readonly page: "element"; readonly key: string }
  | { readonly page: "kpi"; readonly key: string }
  | { readonly page: "process"; readonly id: string }
  | { readonly page: "masterData"; readonly id: string };

/** An `shell.palette.elementHints.*` key and its params. */
export interface PaletteHint {
  readonly key:
    | "system"
    | "module"
    | "process"
    | "masterData"
    | "masterDataGroups"
    | "capability"
    | "capabilityIn"
    | "company"
    | "legalEntity"
    | "site"
    | "department"
    | "role"
    | "actor"
    | "interface"
    | "transactionData"
    | "attributeGroup"
    | "zone"
    | "asset"
    | "container"
    | "component"
    | "measure"
    | "report"
    | "field"
    | "schema"
    | "schemaOf"
    | "table"
    | "tableOf"
    | "column"
    | "valueStream"
    | "stage"
    | "document"
    | "documentIn";
  readonly params: Readonly<Record<string, string | number>>;
}

export interface PaletteElement {
  readonly key: string;
  readonly kind: PaletteElementKind;
  readonly name: string;
  /** The department whose folder declares it (`org:einkauf`); absent for the catalog's. */
  readonly department?: string;
  /** The DSL path ("erp.einkauf", "o2c"): the id the search matches, without the key's kind. */
  readonly path: string;
  /**
   * The name, for parts/groups their qualified parent name ("ERP · Einkauf"), then the aliases
   * in source order ("Umsatz", "Net sales"): searched as the name is.
   */
  readonly keywords: readonly string[];
  /**
   * The lower-ranked search text: description, vendor, category (value and label), tags
   * and property values, in that order, each trimmed and cut to `FULL_TEXT_LIMITS`; empty ones
   * left out. Property keys are not in it: "lifecycle" would list nearly every system.
   */
  readonly fullText: readonly string[];
  readonly hint: PaletteHint;
  readonly target: PaletteTarget;
}

const KINDS: ReadonlySet<string> = new Set(PALETTE_ELEMENT_KINDS);

function isPaletteElement(
  element: ModelElement,
): element is Extract<ModelElement, { readonly kind: PaletteElementKind }> {
  return KINDS.has(element.kind);
}

/**
 * The size bounds of `PaletteElement.fullText`: a description up to 1000 characters,
 * every other value up to 200, and at most 2000 characters per element, so a long text or many
 * properties cannot slow the search down; words past a bound are not found.
 */
export const FULL_TEXT_LIMITS = { description: 1000, value: 200, element: 2000 } as const;

/** The label of a category value (`enums:systemCategory`, `enums:processCategory`). */
export type CategoryLabel = (set: "systemCategory" | "processCategory", value: string) => string;

/** The palette's elements of `model`, sorted by name in `locale`, then by key. */
export function paletteElements(
  model: CompanyModel,
  locale: string,
  audience: Audience = "management",
  categoryLabel?: CategoryLabel,
): PaletteElement[] {
  const elements = Object.values(model.elements) as readonly ModelElement[];
  const groups = new Map<string, number>();
  for (const element of elements) {
    if (element.kind === "attributeGroup") {
      groups.set(element.parent, (groups.get(element.parent) ?? 0) + 1);
    }
  }
  const collator = new Intl.Collator(locale);
  return elements
    .filter(isPaletteElement)
    .filter((element) => audience === "expert" || !EXPERT_KINDS.has(element.kind))
    .map((element): PaletteElement => {
      const qualified = qualifiedName(model, element.key);
      const keywords = qualified === element.name ? [element.name] : [element.name, qualified];
      for (const alias of aliasesOf(element)) {
        const trimmed = alias.trim();
        if (trimmed !== "" && !keywords.includes(trimmed)) keywords.push(trimmed);
      }
      return {
        key: element.key,
        kind: element.kind,
        name: element.name,
        ...(element.provenance.department === undefined
          ? {}
          : { department: element.provenance.department }),
        path: dslPath(element.key),
        keywords,
        fullText: fullTextOf(element, categoryLabel),
        hint: hintOf(model, element, groups.get(element.key) ?? 0),
        target: targetOf(element),
      };
    })
    .sort(
      (a, b) => collator.compare(a.name, b.name) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0),
    );
}

/** The other names the business uses (`aliases`, spec 1.1), of the kinds that have them. */
function aliasesOf(element: ModelElement): readonly string[] {
  switch (element.kind) {
    case "measure":
    case "report":
    case "masterData":
    case "transactionData":
    case "field":
      return element.aliases ?? [];
    default:
      return [];
  }
}

function fullTextOf(element: ModelElement, categoryLabel: CategoryLabel | undefined): string[] {
  const values: { readonly text: string | undefined; readonly limit: number }[] = [
    { text: element.description, limit: FULL_TEXT_LIMITS.description },
  ];
  const value = (text: string | undefined) => values.push({ text, limit: FULL_TEXT_LIMITS.value });
  if (element.kind === "system" || element.kind === "asset") value(element.vendor);
  if (element.kind === "system" || element.kind === "process") {
    const category = element.category;
    value(category);
    if (category !== undefined && categoryLabel !== undefined) {
      const label = categoryLabel(
        element.kind === "system" ? "systemCategory" : "processCategory",
        category,
      );
      if (label !== category) value(label);
    }
  }
  for (const tag of element.tags) value(tag);
  for (const property of Object.values(element.properties)) value(property);

  const texts: string[] = [];
  let room: number = FULL_TEXT_LIMITS.element;
  for (const { text, limit } of values) {
    const trimmed = text?.trim().slice(0, Math.min(limit, room)) ?? "";
    if (trimmed === "") continue;
    texts.push(trimmed);
    room -= trimmed.length;
    if (room <= 0) break;
  }
  return texts;
}

function hintOf(
  model: CompanyModel,
  element: Extract<ModelElement, { readonly kind: PaletteElementKind }>,
  groups: number,
): PaletteHint {
  switch (element.kind) {
    case "system":
      return { key: "system", params: {} };
    case "module":
      return { key: "module", params: { system: nameOf(model, element.parent) } };
    case "process":
      return { key: "process", params: { department: nameOf(model, element.department) } };
    case "masterData":
      return groups === 0
        ? { key: "masterData", params: {} }
        : { key: "masterDataGroups", params: { count: groups } };
    case "role":
    case "measure":
    case "report":
      return { key: element.kind, params: { department: nameOf(model, element.department) } };
    case "interface":
      return {
        key: "interface",
        params: {
          source: nameOf(model, element.source),
          target: nameOf(model, element.target),
          direction: element.bidirectional ? "↔" : "→",
        },
      };
    case "attributeGroup":
    case "container":
    case "component":
    case "field":
      return { key: element.kind, params: { parent: nameOf(model, element.parent) } };
    case "company":
    case "legalEntity":
    case "site":
    case "department":
    case "actor":
    case "transactionData":
    case "zone":
    case "asset":
      return { key: element.kind, params: {} };
    case "capability":
      return element.parent === undefined
        ? { key: "capability", params: {} }
        : { key: "capabilityIn", params: { parent: nameOf(model, element.parent) } };
    case "schema":
      return element.system === undefined
        ? { key: "schema", params: {} }
        : { key: "schemaOf", params: { system: qualifiedName(model, element.system) } };
    case "table": {
      // "System / Schema", as the Datenquellen list's column.
      const schema = elementOf(model, element.parent);
      const system = schema?.kind === "schema" ? schema.system : undefined;
      const schemaName = nameOf(model, element.parent);
      return system === undefined
        ? { key: "table", params: { schema: schemaName } }
        : {
            key: "tableOf",
            params: { system: qualifiedName(model, system), schema: schemaName },
          };
    }
    case "column":
      return { key: "column", params: { table: nameOf(model, element.parent) } };
    // Spec 1.3: a value stream, and a stage with the value stream it belongs to.
    case "valueStream":
      return { key: "valueStream", params: {} };
    case "stage":
      return { key: "stage", params: { valueStream: nameOf(model, element.parent) } };
    // Spec 1.6: a department's document names it, one of the catalog only its kind.
    case "document":
      return element.department === undefined
        ? { key: "document", params: {} }
        : { key: "documentIn", params: { department: nameOf(model, element.department) } };
  }
}

function targetOf(element: ModelElement): PaletteTarget {
  switch (element.kind) {
    case "process":
      return { page: "process", id: dslPath(element.key) } as const;
    case "masterData":
      return { page: "masterData", id: dslPath(element.key) } as const;
    case "attributeGroup":
      return { page: "masterData", id: dslPath(element.parent) };
    case "measure":
    case "report":
      return { page: "kpi", key: element.key };
    default:
      return { page: "element", key: element.key } as const;
  }
}

/**
 * The rank of a match, best first: 0 a name that starts with the search or a DSL path the
 * search is (`erp_report` for the schema whose physical name is "report"), 1 a name with a
 * word that starts with its first word, 2 the rest of the name/path matches, 3 a match that needs
 * `fullText` (some word only in a description, vendor, category, tag or property value).
 */
export type PaletteRank = 0 | 1 | 2 | 3;

/** The rank of the full-text matches: below every name/path match. */
export const FULL_TEXT_RANK = 3 satisfies PaletteRank;

export interface PaletteMatch {
  readonly element: PaletteElement;
  readonly rank: PaletteRank;
}

const LOWERED = new WeakMap<
  PaletteElement,
  { readonly text: string; readonly full: () => string }
>();

/** The lower-cased search texts of an element, built once per element (not per keystroke). */
function lowered(element: PaletteElement): { readonly text: string; readonly full: () => string } {
  let entry = LOWERED.get(element);
  if (entry === undefined) {
    const text = [element.name, ...element.keywords, element.path].join("\n").toLowerCase();
    let full: string | undefined;
    entry = {
      text,
      full: () => {
        full ??= [text, ...element.fullText].join("\n").toLowerCase();
        return full;
      },
    };
    LOWERED.set(element, entry);
  }
  return entry;
}

/**
 * The entries that match `search`, with their rank: the search is cut at whitespace into words,
 * lower-cased (`toLowerCase`, nothing else: umlauts, "ß" and punctuation stay literal), and every
 * word must be part (a substring) of the name, the keywords, the DSL path (not the key, whose
 * kind prefix "data:", "process:" would list a whole kind for "data" or "process") or, at rank 3,
 * the full text. Words may be in different fields ("sap einkauf": the vendor and the name). This
 * decides which entries the group renders: cmdk's own filter is fuzzy, so nearly every element
 * would match a word such as "diagnosen" and could take the highlight from the view it means.
 * cmdk orders the entries inside a group by its own score but keeps the groups in DOM order (its
 * group lookup by `data-value` never matches, the value holds the heading); `paletteFilter`
 * scores the full-text matches in their rank order. The
 * returned order, best first ("mat": Materialstamm before Einkauf & Materialwirtschaft), is by
 * rank (`PaletteRank`), each rank in the given (name, then key) order.
 */
export function rankPaletteElements(
  elements: readonly PaletteElement[],
  search: string,
): PaletteMatch[] {
  const query = search.trim().toLowerCase();
  const words = query.split(/\s+/).filter((word) => word !== "");
  if (words.length === 0) return [];
  const ranked: PaletteMatch[] = [];
  for (const element of elements) {
    const { text, full: fullOf } = lowered(element);
    if (!words.every((word) => text.includes(word))) {
      if (element.fullText.length === 0) continue;
      const full = fullOf();
      if (words.every((word) => full.includes(word))) {
        ranked.push({ element, rank: FULL_TEXT_RANK });
      }
      continue;
    }
    const name = element.name.toLowerCase();
    const rank =
      name.startsWith(query) || element.path.toLowerCase() === query
        ? 0
        : name.split(/[\s\-–·&/(),.]+/).some((part) => part.startsWith(words[0] ?? ""))
          ? 1
          : 2;
    ranked.push({ element, rank });
  }
  return ranked.sort((a, b) => a.rank - b.rank);
}
