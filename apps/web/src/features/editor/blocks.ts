/**
 * The editor's „Bausteine | Elemente“ panel without React (docs/product/views.md, the DSL
 * editor): which templates and groups the panel lists at the
 * cursor, which elements „Elemente“ finds and in what order, where an insert goes, and whether the
 * panel is open (per browser).
 *
 * - **Bausteine:** the seven groups of `@c4visual/dsl/templates` in their fixed order; in each the
 *   templates that fit the cursor's place (`templatesAt`, the same list the completion offers) and
 *   match the filter. A group none of whose templates fits, or whose main declaration lives
 *   elsewhere (`GROUP_HOMES`), shows one muted line saying where it belongs.
 * - **Elemente:** the command palette's elements (`paletteElements`, every kind as in Expert mode)
 *   whose name or path matches the search (`rankPaletteElements`, without the full-text matches),
 *   grouped by kind: the kinds the reference position at the cursor accepts first, then the other
 *   kinds of their family, then the rest in the panel's group order. A click inserts the element's
 *   DSL path.
 */
import {
  DECLARATION_TEMPLATES,
  type DeclarationTemplate,
  GROUP_HOMES,
  TEMPLATE_GROUPS,
  type TemplateGroup,
  type TemplatePlace,
  templatesAt,
} from "@c4visual/dsl/templates";
import { readPreference, writePreference } from "../../preferences/storage";
import {
  type PaletteElement,
  type PaletteElementKind,
  rankPaletteElements,
} from "../element/palette-elements";

/** One group of „Bausteine“ at the cursor. */
export interface BlockGroup {
  readonly group: TemplateGroup;
  /** The templates that fit the cursor and match the filter, in the catalogue's order. */
  readonly templates: readonly DeclarationTemplate[];
  /** Whether the group's muted line (where its declarations belong) shows. */
  readonly elsewhere: boolean;
}

/**
 * The groups of „Bausteine“ at `place`: every group in its fixed order with the templates that fit
 * and whose name, line or keyword holds every word of `filter` (`label` gives a template's name
 * and line in the UI language). While a filter is set, a group without a match is left out.
 */
export function blockGroups(
  place: TemplatePlace | undefined,
  filter: string,
  label: (template: DeclarationTemplate) => string,
): BlockGroup[] {
  const fitting = new Set(templatesAt(place).map((template) => template.id));
  const words = filter
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word !== "");
  const matches = (template: DeclarationTemplate) => {
    const text = `${label(template)}\n${template.keyword}`.toLowerCase();
    return words.every((word) => text.includes(word));
  };
  return TEMPLATE_GROUPS.flatMap((group): BlockGroup[] => {
    const fits = DECLARATION_TEMPLATES.filter(
      (template) => template.group === group && fitting.has(template.id),
    );
    const home = GROUP_HOMES[group];
    const elsewhere = fits.length === 0 || (home !== undefined && !fitting.has(home));
    if (words.length === 0) return [{ group, templates: fits, elsewhere }];
    const shown = fits.filter(matches);
    return shown.length === 0 ? [] : [{ group, templates: shown, elsewhere: false }];
  });
}

/**
 * The i18n key of a group's muted line: at a department file's top level processes, KPIs and
 * reports belong in the `department` block of that very file, not in "a department file".
 */
export function elsewhereKey(group: TemplateGroup, place: TemplatePlace | undefined): string {
  const inFile =
    place === "departmentFile" && (group === "processes" || group === "measures")
      ? "elsewhereInDepartmentFile"
      : "elsewhere";
  return `editor.blocks.groups.${group}.${inFile}`;
}

/**
 * The order of the kinds in „Elemente“ after the ones that fit: the panel's groups (systems,
 * interfaces, processes, Stammdaten, KPIs, sources, organisation). Every kind of the search
 * (`PALETTE_ELEMENT_KINDS`), each with its heading `editor.blocks.elements.kinds.<kind>`.
 */
export const ELEMENT_KIND_ORDER: readonly PaletteElementKind[] = [
  "system",
  "module",
  "container",
  "component",
  "zone",
  "asset",
  "interface",
  "process",
  "document",
  "capability",
  "valueStream",
  "stage",
  "masterData",
  "attributeGroup",
  "transactionData",
  "field",
  "measure",
  "report",
  "schema",
  "table",
  "column",
  "company",
  "legalEntity",
  "site",
  "actor",
  "department",
  "role",
];

/** A declaration keyword of an accepted kind (spec §16) as a palette kind (`group`). */
function paletteKind(keyword: string): PaletteElementKind | undefined {
  const kind = keyword === "group" ? "attributeGroup" : keyword;
  return (ELEMENT_KIND_ORDER as readonly string[]).includes(kind)
    ? (kind as PaletteElementKind)
    : undefined;
}

/** The kinds of the data and the physical family (spec §4); every other kind is architecture. */
const DATA_KINDS: ReadonlySet<PaletteElementKind> = new Set([
  "masterData",
  "attributeGroup",
  "transactionData",
  "field",
  "measure",
  "report",
]);
const PHYSICAL_KINDS: ReadonlySet<PaletteElementKind> = new Set(["schema", "table", "column"]);

function familyOf(kind: PaletteElementKind): "architecture" | "data" | "physical" {
  return DATA_KINDS.has(kind) ? "data" : PHYSICAL_KINDS.has(kind) ? "physical" : "architecture";
}

/** What a reference position reaches beyond the kinds it accepts (`ReferencePosition` of the dsl). */
export interface ReferenceReach {
  /** Only what this department declares. */
  readonly department?: string;
  /** Only what the catalog declares. */
  readonly catalogOnly?: boolean;
}

/** One kind's results in „Elemente“. */
export interface ElementGroup {
  readonly kind: PaletteElementKind;
  /** The reference position at the cursor accepts this kind. */
  readonly fits: boolean;
  readonly elements: readonly PaletteElement[];
}

/** The results of a search in „Elemente“. */
export interface ElementResults {
  /** Every match (the count line), also those past `limit`. */
  readonly count: number;
  readonly groups: readonly ElementGroup[];
}

/** At most this many rows show; the count line names them all. */
export const ELEMENT_LIMIT = 50;

/**
 * The matches of `search` among `elements`, grouped by kind: the kinds in `accepts` (declaration
 * keywords of the reference position at the cursor) first, in its order, then the other kinds of
 * their family (spec §4: architecture, data, physical; the design: „Felder · passen hier“, then
 * „Bewegungsdaten“), then the rest, each in `ELEMENT_KIND_ORDER`; inside a kind by rank, then
 * name. An empty search lists the elements of the fitting kinds only (none without a reference
 * position). Of a fitting kind only what is in reach there (`reach`): a document's `describes` takes the
 * processes of its own department, in the catalog no `local` element (spec 1.6). At most `limit` rows.
 */
export function elementResults(
  elements: readonly PaletteElement[],
  search: string,
  accepts: readonly string[],
  limit = ELEMENT_LIMIT,
  reach: ReferenceReach = {},
): ElementResults {
  const fitting = accepts.flatMap((keyword) => paletteKind(keyword) ?? []);
  const inReach = (element: PaletteElement): boolean =>
    !fitting.includes(element.kind) ||
    ((reach.department === undefined || element.department === reach.department) &&
      !(reach.catalogOnly === true && element.department !== undefined));
  const matches = (
    search.trim() === ""
      ? elements.filter((element) => fitting.includes(element.kind)).map((element) => ({ element }))
      : rankPaletteElements(elements, search).filter(({ rank }) => rank < 3)
  ).filter(({ element }) => inReach(element));
  const byKind = new Map<PaletteElementKind, PaletteElement[]>();
  for (const { element } of matches) {
    byKind.set(element.kind, [...(byKind.get(element.kind) ?? []), element]);
  }
  const families = new Set(fitting.map(familyOf));
  const order = (kind: PaletteElementKind): number => {
    const fits = fitting.indexOf(kind);
    if (fits >= 0) return fits;
    const rest = ELEMENT_KIND_ORDER.length + ELEMENT_KIND_ORDER.indexOf(kind);
    return families.has(familyOf(kind)) ? rest : rest + ELEMENT_KIND_ORDER.length;
  };
  const kinds = [...byKind.keys()].sort((a, b) => order(a) - order(b));
  let left = limit;
  const groups: ElementGroup[] = [];
  for (const kind of kinds) {
    if (left <= 0) break;
    const shown = (byKind.get(kind) ?? []).slice(0, left);
    left -= shown.length;
    groups.push({ kind, fits: fitting.includes(kind), elements: shown });
  }
  return { count: matches.length, groups };
}

/** The 0-based offset of a 1-based line and column in `text` (LF or CRLF line ends). */
export function offsetAt(text: string, line: number, column: number): number {
  let offset = 0;
  for (let current = 1; current < line; current++) {
    const end = text.indexOf("\n", offset);
    if (end < 0) return text.length;
    offset = end + 1;
  }
  return Math.min(offset + column - 1, text.length);
}

/** Whether the panel is open or a rail, as the user left it. */
export type BlocksState = "open" | "closed";

/** The panel's preference key (`c4v.editorBlocks`), per browser. */
const STORAGE_KEY = "editorBlocks";

/**
 * Open from this width of the page's content on when the user never chose: the wide layout with
 * the panel open (`BLOCKS_OPEN_WIDE_FROM` of `editor-layout.ts`); at 1280 it starts as the rail.
 */
export function initialBlocksState(contentWidth: number, wideFrom: number): BlocksState {
  const stored = readPreference(STORAGE_KEY);
  if (stored === "open" || stored === "closed") return stored;
  return contentWidth >= wideFrom ? "open" : "closed";
}

export function saveBlocksState(state: BlocksState): void {
  writePreference(STORAGE_KEY, state);
}
