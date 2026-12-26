import type {
  AssetKind,
  ElementKey,
  ElementKind,
  KNOWN_SYSTEM_CATEGORIES,
  Severity,
} from "@c4visual/model";
import type { TileLine, TileText } from "../capabilities/tile-text";
import { propertyFacetParts } from "../landscape/property-text";
import type {
  Emphasis,
  GroupCountKind,
  ViewBadge,
  ViewBox,
  ViewChange,
  ViewGroupCollapsed,
  ViewGroupCount,
  ViewLabel,
  ViewNode,
  ViewNodeSummary,
  ViewPropertyFacet,
} from "../types";
import {
  PLEX_GLYPHS,
  PLEX_MONO_ADVANCE,
  PLEX_SANS_REGULAR,
  PLEX_SANS_REGULAR_KERNING,
  PLEX_SANS_SEMIBOLD,
  PLEX_SANS_SEMIBOLD_KERNING,
} from "./plex-advances";

/**
 * Sizes of what `diagram-ui` draws, estimated without measuring text (that needs a DOM). The
 * layout reserves this room and the canvas draws into it; one source of truth per element
 * (packages/views/CLAUDE.md, "Layout"): element cards are as wide as their title and meta line,
 * edge label rows fit into the box reserved here, compound headers are `COMPOUND_HEADER_HEIGHT`
 * high on both sides, capability tiles get room for each of their lines.
 */

const NODE_HEIGHT: Readonly<Partial<Record<ElementKind, number>>> = {
  system: 56,
  actor: 56,
  zone: 56,
  asset: 44,
  module: 40,
  container: 44,
  component: 40,
  role: 44,
  process: 44,
  masterData: 40,
  attributeGroup: 36,
  transactionData: 36,
};

const DEFAULT_HEIGHT = 44;
/** The narrowest element card or capability tile. */
const MIN_WIDTH = 112;
/** Generated labels are translated later; without `LabelText`, assume this many characters. */
const NOMINAL_LABEL_LENGTH = 16;

/**
 * The display text of a label in one language: an element name as it is, a generated
 * label (an i18n key of the `ui` namespace with its params) as the canvas translates it. apps/web's
 * view worker passes one built on i18next (`layoutView(graph, { labelText })`), so heatmap tiles,
 * edge labels, badges and summary cards are as wide as their text in the current language.
 * Without one, generated labels are sized by nominal lengths that cover every translation.
 */
export type LabelText = (label: ViewLabel) => string;

// --- Text ------------------------------------------------------------------------------------

/**
 * The UI font is IBM Plex Sans, bundled with the app and served from its own origin (ADR-0019), so
 * the estimate takes its widths from Plex's own glyph advances and kerning (`plex-advances.ts`,
 * generated from IBM's font files by `scripts/text-widths.mjs`). Text is set in two weights: 400 (a
 * card's meta line and change chip, the names on a tile's second line and the third line) and 600
 * (titles, badges, step chips, lane labels, headings). "semibold" is also the weight for text the
 * canvas draws in either (an edge label is 600 in a warning or error tone, a tile's bucket text
 * with some looks): it takes the wider of both weights, glyph by glyph and pair by pair.
 */
export type TextWeight = "regular" | "semibold";

interface Face {
  /** Advance per glyph in em. */
  readonly advances: ReadonlyMap<string, number>;
  /** Positive kerning per pair of glyphs in em: the room a pair takes beyond its advances. */
  readonly kerning: ReadonlyMap<string, number>;
}

function kerningPairs(table: Readonly<Record<number, string>>): Map<string, number> {
  const pairs = new Map<string, number>();
  for (const [amount, glyphs] of Object.entries(table)) {
    const chars = [...glyphs];
    for (let i = 0; i + 1 < chars.length; i += 2) {
      pairs.set(`${chars[i]}${chars[i + 1]}`, Number(amount) / 1000);
    }
  }
  return pairs;
}

function face(advances: readonly number[], kerning: Readonly<Record<number, string>>): Face {
  return {
    advances: new Map([...PLEX_GLYPHS].map((glyph, i) => [glyph, (advances[i] ?? 1000) / 1000])),
    kerning: kerningPairs(kerning),
  };
}

/** The wider of two faces, glyph by glyph and pair by pair. */
function wider(a: Face, b: Face): Face {
  const advances = new Map(a.advances);
  for (const [glyph, em] of b.advances) advances.set(glyph, Math.max(em, advances.get(glyph) ?? 0));
  const kerning = new Map(a.kerning);
  for (const [pair, em] of b.kerning) kerning.set(pair, Math.max(em, kerning.get(pair) ?? 0));
  return { advances, kerning };
}

const REGULAR = face(PLEX_SANS_REGULAR, PLEX_SANS_REGULAR_KERNING);
const FACES: Readonly<Record<TextWeight, Face>> = {
  regular: REGULAR,
  semibold: wider(REGULAR, face(PLEX_SANS_SEMIBOLD, PLEX_SANS_SEMIBOLD_KERNING)),
};

/**
 * A nominal lowercase letter, 0.61 em: at least as wide as every lowercase letter of IBM Plex Sans
 * but m, w and ß (b, d, p and q at 600 are 0.6 em). Nominal lengths count in it; test/i18n.test.ts
 * checks that they cover the German and English texts.
 */
const LOWERCASE_EM = 0.61;

/** A glyph's advance: from the table, else its base letter's (é → e), else a full em. */
function glyphEm(advances: ReadonlyMap<string, number>, glyph: string): number {
  return advances.get(glyph) ?? advances.get(glyph.normalize("NFD").charAt(0)) ?? 1;
}

/**
 * `px` as a renderer may lay it out: as it is with subpixel positioning, rounded to whole pixels
 * without it (Chromium then rounds each glyph's advance); the wider of the two.
 */
function laidOutPx(px: number): number {
  return Math.max(px, Math.round(px));
}

/**
 * Width in px of one line of UI text at `fontSize` px in IBM Plex Sans (`weight`): an estimate,
 * never below the real one. Each glyph's advance (rounded up to whole pixels where a renderer
 * without subpixel positioning would round it so), plus the kerning of pairs Plex moves apart;
 * pairs it moves closer keep their room. test/layout-room.test.ts checks it against the example's
 * de/en texts measured in Chromium (test/fixtures/plex-widths.json): never below them and at most
 * 6 % + 1px above. Chromium sizes the text in 1/64 px, rounded up; the layout rounds every size it
 * reserves up to whole pixels, which covers that.
 */
export function textWidth(text: string, fontSize: number, weight: TextWeight = "semibold"): number {
  const { advances, kerning } = FACES[weight];
  let px = 0;
  let previous = "";
  for (const glyph of text) {
    px += laidOutPx(glyphEm(advances, glyph) * fontSize);
    const kern = kerning.get(previous + glyph);
    if (kern !== undefined) px += laidOutPx(kern * fontSize);
    previous = glyph;
  }
  return px;
}

/** Width of a generated label of `length` characters (its text differs per language). */
function nominalWidth(length: number, fontSize: number): number {
  return length * LOWERCASE_EM * fontSize;
}

/**
 * Display width of a label: an element name by its text, a generated label (an i18n key) by its
 * text in `labelText`'s language, else (translated later) by a nominal length. test/i18n.test.ts
 * checks that the nominal lengths cover the German and English texts of every label the views
 * emit.
 */
export function labelWidth(
  label: ViewLabel,
  fontSize: number,
  nominalLength = NOMINAL_LABEL_LENGTH,
  labelText?: LabelText,
): number {
  if ("text" in label) return textWidth(label.text, fontSize);
  return labelText === undefined
    ? nominalWidth(nominalLength, fontSize)
    : textWidth(labelText(label), fontSize);
}

// --- Element cards ---------------------------------------------------------------------------

export interface Size {
  readonly width: number;
  readonly height: number;
}

/**
 * An element card (diagram-ui `ElementNode`, also the header of a compound card): the kind icon
 * (16px), `gap-2`, then the title over the meta line, with `px-3` and a border of at most 1.5px
 * (local, focus, finding) on both sides.
 */
export const CARD_CHROME = 2 * 1.5 + 2 * 12 + 16 + 8;
/**
 * The widest card. The example needs up to 242px in every audience (the meta line
 * "Dokumentenmanagement (DMS)", the title "Kontakt- und Vertriebsdaten"; 248px for the ERP's L2
 * summary card "Führt 5 Stammdaten-Objekte"): since the Expert id has
 * a line of its own, Expert cards are no wider than the others (before, up to 363px with
 * "lokal · Tabellenkalkulation · lieferantenbewertung"). Beyond the cap the title and the meta
 * and id lines truncate with an ellipsis; the title's tooltip and the card's accessible name keep
 * the full name.
 */
export const CARD_MAX_WIDTH = 250;
/** The title: 14px semibold. */
const TITLE_SIZE = 14;
/** The meta line: 12px. */
const META_SIZE = 12;
/** Between the parts of the meta line. */
const META_SEPARATOR = " · ";
/** The Expert id is set in IBM Plex Mono, every glyph as wide (0.6 em), without kerning. */
const MONO_EM = PLEX_MONO_ADVANCE / 1000;
/**
 * The Expert id's line under the meta line (12px on 16px, like the meta line): an Expert card is
 * this much higher than the same card for Management and Key users, so the card stays no wider
 * than theirs.
 */
export const ID_LINE_HEIGHT = 16;
/** The local marker in front of the category ("lokal", "local"), as a nominal length. */
const LOCAL_MARKER_LENGTH = 4;
/** A ghost's marker in front of its department or category ("entfernt", "removed"). */
const REMOVED_MARKER_LENGTH = 7;
/**
 * The change chip after the title (`canvas.change.<change>`): "Neu" / "New", "Geändert" /
 * "Changed", 12px with `px-1.5`, 6px (`gap-1.5`) after the title. Nominal lengths as above.
 */
const CHANGE_CHIP_LENGTHS = { added: 4, changed: 8 } as const;
const CHANGE_CHIP_PADDING = 2 * 6;
const CHANGE_CHIP_GAP = 6;

type KnownSystemCategory = (typeof KNOWN_SYSTEM_CATEGORIES)[number];

/**
 * Nominal lengths of the translated labels a card's meta line shows (the `enums` namespace): the
 * fewest lowercase letters (0.61 em each) whose width covers the wider of the German and English
 * text. Per value, so a card is only as wide as its own label needs. test/i18n.test.ts checks
 * them against the resources: if a translation gets longer, raise its length here.
 */
const SYSTEM_CATEGORY_LENGTHS: Readonly<Record<KnownSystemCategory, number>> = {
  bi: 20,
  cad: 4,
  crm: 4,
  database: 9,
  dms: 26,
  ecommerce: 11,
  edi: 3,
  erp: 4,
  hr: 18,
  logistics: 7,
  mes: 4,
  office: 15,
  other: 8,
  plm: 4,
  qms: 23,
  scada: 6,
  spreadsheet: 16,
  wms: 25,
};

const ASSET_KIND_LENGTHS: Readonly<Record<AssetKind, number>> = {
  agv: 29,
  gateway: 7,
  hmi: 17,
  machine: 8,
  other: 8,
  plc: 4,
  robot: 7,
  scada: 6,
  sensor: 6,
  terminal: 16,
};

/** By element kind; diagram-ui shows an attribute group as `enums` `elementKind.group`. */
const ELEMENT_KIND_LENGTHS: Readonly<Record<ElementKind, number>> = {
  actor: 13,
  asset: 6,
  attributeGroup: 13,
  capability: 8,
  column: 6,
  company: 11,
  component: 11,
  container: 8,
  department: 10,
  document: 8,
  field: 5,
  interface: 10,
  legalEntity: 10,
  masterData: 10,
  measure: 8,
  module: 6,
  process: 6,
  report: 8,
  role: 4,
  schema: 6,
  site: 7,
  stage: 9,
  system: 8,
  table: 7,
  transactionData: 14,
  valueStream: 12,
  zone: 7,
};

/**
 * A summary node's card (`ViewNode.summary`): its title is the generated
 * `views.landscape.summary.<kind>` ("Führt 5 Stammdaten-Objekte", 14px semibold), its meta line
 * where it leads, `views.matrix.title` ("Datenhoheitsmatrix"). Nominal lengths in lowercase
 * letters at the line's size; test/i18n.test.ts checks them. The title's length grows with the
 * count's digits (`summaryTitleLength`): with one digit the card fits `CARD_MAX_WIDTH`;
 * from ten objects on it reaches the cap and its title truncates like any long name.
 */
const SUMMARY_TITLE_BASE_LENGTH = 21;
const SUMMARY_META_LENGTH = 18;

/** Nominal length of a summary title with `count` (`SUMMARY_TITLE_BASE_LENGTH` + 2 per digit). */
export function summaryTitleLength(count: number): number {
  return SUMMARY_TITLE_BASE_LENGTH + 2 * String(Math.max(0, Math.trunc(count))).length;
}

/** The count a summary's title shows (its label's `count` param). */
function summaryCount(summary: ViewNodeSummary): number {
  const { label } = summary;
  const count = "key" in label ? label.params?.count : undefined;
  return typeof count === "number" ? count : Number(count ?? 0);
}

/** The nominal lengths of the meta line's labels (test/i18n.test.ts checks them). */
export const META_LABEL_LENGTHS = {
  local: LOCAL_MARKER_LENGTH,
  removed: REMOVED_MARKER_LENGTH,
  changeChip: CHANGE_CHIP_LENGTHS,
  systemCategory: SYSTEM_CATEGORY_LENGTHS,
  assetKind: ASSET_KIND_LENGTHS,
  elementKind: ELEMENT_KIND_LENGTHS,
  summary: SUMMARY_META_LENGTH,
} as const;

/** What a card's size depends on. */
type CardContent = Pick<
  ViewNode,
  "kind" | "label" | "status" | "details" | "change" | "summary" | "propertyFacet" | "title"
>;

/** A label of a vocabulary by its nominal length; a value outside it is shown as written. */
function vocabularyWidth(lengths: Readonly<Record<string, number>>, value: string): number {
  const length = Object.hasOwn(lengths, value) ? lengths[value] : undefined;
  return length === undefined
    ? textWidth(value, META_SIZE, "regular")
    : nominalWidth(length, META_SIZE);
}

/** Width in px of a DSL id in IBM Plex Mono at `fontSize` px, laid out like `textWidth`. */
export function monoWidth(text: string, fontSize: number): number {
  return [...text].length * laidOutPx(MONO_EM * fontSize);
}

/**
 * Width of a card's meta line (diagram-ui `metaOf`), `·`-separated: the local marker, the system
 * category (translated, an unknown one as written), else the asset kind, else the technology
 * (Experts), else the element kind; a record of the data model shows its grain instead. A ghost
 * (`change: "removed"`) shows its marker, then the department that declared it
 * (`details.declaredIn`) in place of the local marker and the category, else the category. A
 * summary node shows where it leads (`views.matrix.title`). The Expert id is not on it but on a
 * line of its own below (`idLineWidth`). Set in 400.
 */
export function metaLineWidth(node: Omit<CardContent, "label">, labelText?: LabelText): number {
  if (node.summary !== undefined) return nominalWidth(SUMMARY_META_LENGTH, META_SIZE);
  const { details } = node;
  // The lineage diagram's generated meta line, in `labelText`'s language.
  if (details.meta !== undefined) {
    const meta = details.meta;
    if ("text" in meta) return textWidth(meta.text, META_SIZE, "regular");
    return labelText === undefined
      ? nominalWidth(NOMINAL_LABEL_LENGTH, META_SIZE)
      : textWidth(labelText(meta), META_SIZE, "regular");
  }
  const ghost = node.change === "removed";
  const category = details.grain
    ? textWidth(details.grain, META_SIZE, "regular")
    : details.systemCategory
      ? vocabularyWidth(SYSTEM_CATEGORY_LENGTHS, details.systemCategory)
      : details.assetKind
        ? vocabularyWidth(ASSET_KIND_LENGTHS, details.assetKind)
        : details.technology !== undefined
          ? textWidth(details.technology, META_SIZE, "regular")
          : vocabularyWidth(ELEMENT_KIND_LENGTHS, node.kind);
  const parts = ghost
    ? [
        nominalWidth(REMOVED_MARKER_LENGTH, META_SIZE),
        details.declaredIn !== undefined
          ? textWidth(details.declaredIn, META_SIZE, "regular")
          : category,
      ]
    : [
        ...(node.status.includes("local") ? [nominalWidth(LOCAL_MARKER_LENGTH, META_SIZE)] : []),
        category,
      ];
  const separators = (parts.length - 1) * textWidth(META_SEPARATOR, META_SIZE, "regular");
  return parts.reduce((sum, part) => sum + part, separators);
}

/** Width of the Expert id's line under the meta line (diagram-ui `IdLine`): 0 without an id. */
export function idLineWidth(node: Pick<CardContent, "details">): number {
  return node.details.id ? monoWidth(node.details.id, META_SIZE) : 0;
}

/** How much higher the card is for its Expert id's line: `ID_LINE_HEIGHT`, else 0. */
function idLineHeight(node: Pick<CardContent, "details">): number {
  return node.details.id ? ID_LINE_HEIGHT : 0;
}

/**
 * Width of a card's title line: the title (a summary node's generated one by its text in
 * `labelText`'s language, else by its nominal length), and the change chip of an added or changed
 * element.
 */
export function titleLineWidth(
  node: Pick<CardContent, "label" | "change" | "summary" | "title">,
  labelText?: LabelText,
): number {
  const title =
    node.title !== undefined
      ? labelWidth(node.title, TITLE_SIZE, NOMINAL_LABEL_LENGTH, labelText)
      : node.summary === undefined
        ? textWidth(node.label, TITLE_SIZE)
        : labelWidth(
            node.summary.label,
            TITLE_SIZE,
            summaryTitleLength(summaryCount(node.summary)),
            labelText,
          );
  if (node.change !== "added" && node.change !== "changed") return title;
  const chip = nominalWidth(CHANGE_CHIP_LENGTHS[node.change], META_SIZE) + CHANGE_CHIP_PADDING;
  return title + CHANGE_CHIP_GAP + chip;
}

/**
 * The width a card's title, meta and id line need, without the bounds of `cardWidth`.
 * `titleRoom` is kept free after the title line for the badges (`titleBadgeRoom`).
 */
export function cardContentWidth(node: CardContent, titleRoom = 0, labelText?: LabelText): number {
  const title = titleLineWidth(node, labelText) + titleRoom;
  return (
    Math.max(
      title,
      metaLineWidth(node, labelText),
      idLineWidth(node),
      propertyFacetWidth(node.propertyFacet, labelText),
    ) + CARD_CHROME
  );
}

/**
 * An element card's width: its title line (with `titleRoom` after it), meta and id line, at least
 * 112px, at most `CARD_MAX_WIDTH` (a record with a grain, and a lineage card with its generated
 * meta line, `GRAIN_CARD_MAX_WIDTH`) plus `titleRoom`: the room for badges never takes from the
 * title, which truncates only where it would without badges.
 */
export function cardWidth(node: CardContent, titleRoom = 0, labelText?: LabelText): number {
  const content = Math.ceil(cardContentWidth(node, titleRoom, labelText));
  const max =
    node.details.grain || node.details.meta !== undefined ? GRAIN_CARD_MAX_WIDTH : CARD_MAX_WIDTH;
  return clamp(content, MIN_WIDTH, max + titleRoom);
}

/**
 * A record card with a grain line (the data model) may grow to this width, so a grain
 * such as „Bestand je Material, Werk und Monatsende“ shows whole; a longer one truncates. So may
 * a card of the lineage diagram (the report card names „Monatsbericht
 * Geschäftsführung“ whole).
 */
const GRAIN_CARD_MAX_WIDTH = 320;

/** The height of an element card without children and without an Expert id, by its kind. */
export function cardHeight(kind: ElementKind): number {
  return NODE_HEIGHT[kind] ?? DEFAULT_HEIGHT;
}

/**
 * An element card without children: as wide as `cardWidth` (with room for its `badges` beside
 * the title on a low card, `titleBadgeRoom`), as high as its kind's card (a record with a grain
 * at least `GRAIN_CARD_HEIGHT`), plus the Expert id's line.
 */
export function nodeSize(
  node: CardContent,
  badges: readonly ViewBadge[] = [],
  labelText?: LabelText,
): Size {
  const room = titleBadgeRoom(node.kind, badges, false, labelText);
  return {
    width: cardWidth(node, room, labelText),
    height:
      Math.max(cardHeight(node.kind), node.details.grain ? GRAIN_CARD_HEIGHT : 0) +
      idLineHeight(node) +
      (node.propertyFacet ? 16 : 0),
  };
}

/**
 * A record card with a grain line (the data model) is as high as a card whose meta line
 * shows (a role's or a process's), so the canvas and the SVG export draw it under the title.
 */
const GRAIN_CARD_HEIGHT = 44;

// --- Groups and compounds --------------------------------------------------------------------

/** The narrowest group lane without members. */
const EMPTY_GROUP_MIN_WIDTH = 144;
const EMPTY_GROUP_HEIGHT = 56;

/**
 * A group without members is drawn as a lane with just its label row: as wide as the row
 * needs (`laneMinWidth`), at least `EMPTY_GROUP_MIN_WIDTH`, with no upper bound, so that its
 * label never truncates.
 */
export function emptyGroupSize(
  group: LaneLabelGroup,
  badges: readonly ViewBadge[],
  labelText?: LabelText,
): Size {
  const width = Math.max(EMPTY_GROUP_MIN_WIDTH, laneMinWidth(group, badges, labelText));
  return { width, height: EMPTY_GROUP_HEIGHT };
}

/**
 * Height of a compound element card's header (a system with modules, a zone with assets, a
 * Stammdaten object with attribute groups) without an Expert id: 8px padding, the title line
 * (14px on 18px) and the meta line (12px on 16px). `compoundHeaderHeight` adds the id's line.
 */
export const COMPOUND_HEADER_HEIGHT = 42;

/**
 * Height of a compound element card's header: `COMPOUND_HEADER_HEIGHT`, plus `ID_LINE_HEIGHT` for
 * an Expert card's id line. `diagram-ui` draws the header in exactly this height; the
 * layout keeps the children below it and the routes out of its text (`compoundHeaderBoxes`,
 * `header-detours.ts`).
 */
export function compoundHeaderHeight(node: Pick<CardContent, "details" | "propertyFacet">): number {
  return COMPOUND_HEADER_HEIGHT + idLineHeight(node) + (node.propertyFacet ? 16 : 0);
}

/** Badges sit 10px above a card's top edge (`-top-2.5`), half outside the card. */
export const BADGE_OVERHANG = 10;

/** A card's badge row ends 8px before its right edge (`right-2`). */
const BADGE_ROW_INSET = 8;

/** An element card's title line (18px) over its meta line (16px). */
const CARD_TEXT_HEIGHT = 18 + 16;

/**
 * A card without children at least this high keeps its title below the badges: the text is
 * centred, so its title starts `(height - CARD_TEXT_HEIGHT) / 2` from the top, and the badges
 * reach `BADGE_OVERHANG` into the card (systems, actors and zones, 56px). A compound card's
 * header starts its title 8px from the top (`pt-2`), always within their reach.
 */
const BADGE_CLEAR_HEIGHT = CARD_TEXT_HEIGHT + 2 * BADGE_OVERHANG;

/**
 * The room a card keeps free after its title line so that its badges never cover the title:
 * on a card lower than `BADGE_CLEAR_HEIGHT` and on every compound card's header, the
 * width of the badge row; 0 without badges or on a high card. The badges end `BADGE_ROW_INSET`
 * (8px) before the card's right edge and keep `ITEM_GAP` (4px) to the title; the title line ends
 * at the `px-3` padding (12px) and the border before that edge, so the badge row's width is all
 * the title line has to give up. The layout widens the card by it (`nodeSize`, `cardWidth`, also
 * beyond `CARD_MAX_WIDTH`), and diagram-ui's `ElementNode` sets it as the title row's right
 * padding, so that a title too long for the widest card truncates before the badges.
 */
export function titleBadgeRoom(
  kind: ElementKind,
  badges: readonly ViewBadge[],
  compound: boolean,
  labelText?: LabelText,
): number {
  if (badges.length === 0) return 0;
  if (!compound && cardHeight(kind) >= BADGE_CLEAR_HEIGHT) return 0;
  return Math.ceil(badgesWidth(badges, labelText));
}

/**
 * What the header of a compound element card shows, where no route may run: the text box
 * and, if the card has badges, the badge box. Routes may cross the rest of the header.
 *
 * - The text box: icon, title and meta line as `diagram-ui` draws them, from the card's left
 *   edge as wide as the card would be without children (`cardContentWidth`: padding, icon, gap,
 *   the widest of title, meta and id line; at most the card), `compoundHeaderHeight` high.
 * - The badge box: the badge row at the top right (`-top-2.5 right-2`, 20px high, half above
 *   the card), out to the card's right edge.
 */
export function compoundHeaderBoxes(
  node: CardContent,
  badges: readonly ViewBadge[],
  card: ViewBox,
  labelText?: LabelText,
): ViewBox[] {
  const text = {
    x: card.x,
    y: card.y,
    width: Math.min(card.width, Math.ceil(cardContentWidth(node, 0, labelText))),
    height: compoundHeaderHeight(node),
  };
  if (badges.length === 0) return [text];
  const width = Math.ceil(badgesWidth(badges, labelText)) + BADGE_ROW_INSET;
  return [
    text,
    {
      x: card.x + card.width - width,
      y: card.y - BADGE_OVERHANG,
      width,
      height: CHIP_HEIGHT,
    },
  ];
}

/**
 * Room for the group label above a lane's members (`lanePadding` in `header-detours.ts` adds the
 * levels for routes under the label), and the lane's padding on its other sides.
 */
export const GROUP_LABEL_ROOM = 40;
export const GROUP_INSET = 20;

/**
 * A group lane's label row (diagram-ui `GroupNode`): 10px below the lane's top (`top-2.5`), 16px
 * in from its sides (`left-4 right-4`), label, change chip and badges 8px apart (`gap-2`).
 */
const LANE_LABEL_TOP = 10;
const LANE_LABEL_INSET = 16;
const LANE_LABEL_GAP = 8;
/**
 * The keep-out box reaches this far beyond the row's content, so that a route shifted past it
 * never runs on the first glyph or the badges' border: 4px before the text, 8px after the
 * last part, as `compoundHeaderBoxes` keeps a card's text and badges clear.
 */
const LANE_LABEL_MARGIN_BEFORE = 4;
const LANE_LABEL_MARGIN_AFTER = 8;
/** The lane label: 12px semibold uppercase on a 16px line, letter spacing 0.04em per glyph. */
const LANE_LABEL_SIZE = 12;
const LANE_LABEL_LINE = 16;
const LANE_LABEL_TRACKING = 0.04;
/**
 * Uppercase letters are at most this wide, except M and W (G, H, K, O, Q, Ö); the nominal lengths
 * of lane labels count in it.
 */
const UPPERCASE_EM = 0.78;

/**
 * Nominal lengths of the generated lane labels (`views.landscape.group.*`, in uppercase glyphs)
 * for a layout without `LabelText`; test/i18n.test.ts checks that they cover the German and
 * English texts. `removed`: the marker after a removed org unit's label (`canvas.change.removed`).
 */
export const LANE_LABEL_LENGTHS = {
  "views.landscape.group.companyWide": 18,
  "views.landscape.group.external": 8,
  "views.landscape.group.unowned": 14,
  "views.landscape.group.level.isa4": 14,
  "views.landscape.group.level.isa3": 16,
  "views.landscape.group.level.ot": 21,
  "views.dataModel.group.noProcess": 12,
  "views.lineage.group.source": 13,
  "views.lineage.group.dwh": 12,
  "views.lineage.group.measure": 10,
  "views.lineage.group.report": 8,
  removed: 8,
} as const;

/** Width in px of a lane label's text: uppercase, with its letter spacing. */
export function laneTextWidth(text: string): number {
  const upper = text.toUpperCase();
  const tracking = [...upper].length * LANE_LABEL_TRACKING * LANE_LABEL_SIZE;
  return textWidth(upper, LANE_LABEL_SIZE) + tracking;
}

/** Width of a generated lane label of `length` uppercase glyphs. */
export function nominalLaneWidth(length: number): number {
  return length * (UPPERCASE_EM + LANE_LABEL_TRACKING) * LANE_LABEL_SIZE;
}

/**
 * Width of a lane label's text: an org unit's name by its text, a generated label by its text in
 * `labelText`'s language, else by its nominal length (`LANE_LABEL_LENGTHS`).
 */
function laneLabelWidth(label: ViewLabel, labelText?: LabelText): number {
  if ("text" in label) return laneTextWidth(label.text);
  if (labelText !== undefined) return laneTextWidth(labelText(label));
  const lengths: Readonly<Record<string, number>> = LANE_LABEL_LENGTHS;
  return nominalLaneWidth(lengths[label.key] ?? NOMINAL_LABEL_LENGTH);
}

/** The marker after a removed org unit's label: " · ENTFERNT", " · REMOVED". */
function removedMarkerWidth(labelText?: LabelText): number {
  const marker =
    labelText === undefined
      ? nominalLaneWidth(LANE_LABEL_LENGTHS.removed)
      : laneTextWidth(labelText({ key: "canvas.change.removed" }));
  return laneTextWidth(META_SEPARATOR) + marker;
}

/**
 * What a group lane's label row shows: the label and the group's change; and what draws the
 * lane's border (`severity`, `emphasis`).
 */
export interface LaneLabelGroup {
  readonly label: ViewLabel;
  readonly change?: ViewChange;
  readonly severity?: Severity;
  readonly emphasis?: Emphasis;
}

/**
 * A lane with a finding's severity or the focus is drawn with a 1.5px border (`GroupNode`), and
 * its label row's insets start inside it; other lanes have no border.
 */
const LANE_BORDER = 1.5;

/** The border on each side of a group lane: 1.5px with a severity or the focus, else 0. */
export function laneBorderWidth(group: Pick<LaneLabelGroup, "severity" | "emphasis">): number {
  return group.severity !== undefined || group.emphasis === "focus" ? LANE_BORDER : 0;
}

/**
 * Width of a group lane's label row content: its label (with the marker of a
 * removed org unit), the change chip of an added or changed one and its badges, 8px apart.
 */
export function laneRowContentWidth(
  group: LaneLabelGroup,
  badges: readonly ViewBadge[],
  labelText?: LabelText,
): number {
  const removed = group.change === "removed" ? removedMarkerWidth(labelText) : 0;
  const parts = [laneLabelWidth(group.label, labelText) + removed];
  if (group.change === "added" || group.change === "changed") {
    parts.push(nominalWidth(CHANGE_CHIP_LENGTHS[group.change], META_SIZE) + CHANGE_CHIP_PADDING);
  }
  if (badges.length > 0) parts.push(badgesWidth(badges, labelText));
  return Math.ceil(parts.reduce((sum, part) => sum + part, LANE_LABEL_GAP * (parts.length - 1)));
}

/**
 * The narrowest a group lane may be so that its label row (`laneRowContentWidth`) fits between
 * its 16px insets, inside its border (`laneBorderWidth`), and its label never truncates.
 * The layout sets it as the lane's minimum width (`compoundOptions` in `layout-view.ts`) and as
 * an empty group's width (`emptyGroupSize`).
 */
export function laneMinWidth(
  group: LaneLabelGroup,
  badges: readonly ViewBadge[],
  labelText?: LabelText,
): number {
  const chrome = 2 * (LANE_LABEL_INSET + laneBorderWidth(group));
  return Math.ceil(laneRowContentWidth(group, badges, labelText) + chrome);
}

/**
 * Where no route may run in a group lane's label row: its label (with the marker of a
 * removed org unit), the change chip of an added or changed one and its badges, from 16px in from
 * the lane's left edge, at most as wide as the row (a lane the layout made is never narrower,
 * `laneMinWidth`), as high as its line or, with badges, as they are; plus a margin of 4px
 * before and 8px after them, within the lane. A lane's 1.5px border (`laneBorderWidth`) moves
 * the drawn row by as much, which the margins cover. Routes may cross the rest of the band above
 * the members.
 */
export function laneLabelBox(
  group: LaneLabelGroup,
  badges: readonly ViewBadge[],
  lane: ViewBox,
  labelText?: LabelText,
): ViewBox {
  const content = laneRowContentWidth(group, badges, labelText);
  const shown = Math.max(0, Math.min(lane.width - 2 * LANE_LABEL_INSET, content));
  const left = Math.max(0, LANE_LABEL_INSET - LANE_LABEL_MARGIN_BEFORE);
  const right = Math.min(lane.width, LANE_LABEL_INSET + shown + LANE_LABEL_MARGIN_AFTER);
  return {
    x: lane.x + left,
    y: lane.y + LANE_LABEL_TOP,
    width: Math.max(0, right - left),
    height: badges.length > 0 ? CHIP_HEIGHT : LANE_LABEL_LINE,
  };
}

// --- Collapsed groups ------------------------------------------------------------------

/**
 * A collapsed group's card (diagram-ui `GroupNode`): the lane's label row as on a lane
 * (10px from the top, 16px in from the sides: the label, a removed org unit's marker, the change
 * chip), with the open button at its right end on an org unit; below it the count line with the
 * badges (the findings inside, the changes inside), 32px from the top, 20px high; 12px below.
 */
export const COLLAPSED_GROUP_HEIGHT = 64;
/** The open button (24px) at the right end of an org unit's label row, 8px after its content. */
const OPEN_BUTTON_ROOM = 24 + LANE_LABEL_GAP;

/**
 * Nominal lengths of a count line's words (`views.landscape.holds.<kind>`, without the count) in
 * lowercase letters, for a layout without `LabelText`; test/i18n.test.ts checks that they cover
 * the German and English texts, singular and plural.
 */
export const GROUP_COUNT_LENGTHS: Readonly<Record<GroupCountKind, number>> = {
  system: 8,
  actor: 8,
  zone: 6,
  asset: 8,
  role: 6,
  process: 10,
  masterData: 21,
  transactionData: 25,
};

/** What a collapsed group's card shows beyond a lane's label row. */
export interface CollapsedGroup extends LaneLabelGroup {
  readonly propertyFacet?: ViewPropertyFacet;
  readonly element?: ElementKey;
  readonly collapsed?: ViewGroupCollapsed;
}

/** Width of a collapsed group's count line (12px, 400): its parts `" · "` apart. */
export function countLineWidth(counts: readonly ViewGroupCount[], labelText?: LabelText): number {
  const parts = counts.map((part) =>
    labelText === undefined
      ? textWidth(`${part.count} `, META_SIZE, "regular") +
        nominalWidth(GROUP_COUNT_LENGTHS[part.kind], META_SIZE)
      : textWidth(labelText(part.label), META_SIZE, "regular"),
  );
  const separators =
    Math.max(0, parts.length - 1) * textWidth(META_SEPARATOR, META_SIZE, "regular");
  return parts.reduce((sum, part) => sum + part, separators);
}

/**
 * A collapsed group's card: fixed by its content, so the layout stays deterministic. As wide as
 * the wider of its label row (with the open button's room on an org unit, which opens L1) and its
 * count line with the badges after it, between the 16px insets and inside its border; at least as
 * wide as an empty lane; `COLLAPSED_GROUP_HEIGHT` high.
 */
export function collapsedGroupSize(
  group: CollapsedGroup,
  badges: readonly ViewBadge[],
  labelText?: LabelText,
): Size {
  const opens = group.element !== undefined && group.change !== "removed";
  const label = laneRowContentWidth(group, [], labelText) + (opens ? OPEN_BUTTON_ROOM : 0);
  const counts = countLineWidth(group.collapsed?.counts ?? [], labelText);
  const chips = badges.length > 0 ? badgesWidth(badges, labelText) : 0;
  const line = counts + (counts > 0 && chips > 0 ? LANE_LABEL_GAP : 0) + chips;
  const chrome = 2 * (LANE_LABEL_INSET + laneBorderWidth(group));
  return {
    width: Math.max(
      EMPTY_GROUP_MIN_WIDTH,
      Math.ceil(Math.max(label, line, propertyFacetWidth(group.propertyFacet, labelText)) + chrome),
    ),
    height: COLLAPSED_GROUP_HEIGHT + (group.propertyFacet ? 16 : 0),
  };
}

/**
 * A capability compound's heading, 8px from the top: a domain column's name (15px on 20px, its
 * badges 20px high) or a nested capability's name and bucket (one 18px line).
 */
const CAPABILITY_HEADING_HEIGHT = 28;

/**
 * A capability compound's insets around its children: room for its heading, plus a child's
 * finding badge, above them; 12px on the other sides.
 */
export const CAPABILITY_INSET = {
  top: CAPABILITY_HEADING_HEIGHT + BADGE_OVERHANG,
  side: 12,
  bottom: 12,
} as const;

// --- Capability tiles ------------------------------------------------------------------------

/**
 * A tile: the name (14px semibold on 18px) over its second line (13px on 18px), centred.
 * A third line (12px on 16px) adds its height.
 */
const TILE_HEIGHT = 56;
const TILE_THIRD_LINE_HEIGHT = 16;
/** `px-3` on both sides plus the 1.5px border of the strong, gap and local looks. */
const TILE_CHROME = 27;
/** Bucket labels that are i18n keys ("teilweise Schatten-IT", "Lücke (kein System)"). */
const BUCKET_LABEL_LENGTH = 17;
/**
 * Nominal lengths of the tile lines' own labels: "Lücke: kein System", "12 Systeme:",
 * "Prozesse:"; other labels are buckets (`BUCKET_LABEL_LENGTH`).
 */
const TILE_LABEL_LENGTHS: Readonly<Record<string, number>> = {
  "views.heatmap.tile.gap": 19,
  "views.heatmap.tile.systems": 12,
  "views.heatmap.tile.processes": 10,
};
/** The tile's second and third line (`TileText`). */
const TILE_SECOND_SIZE = 13;
const TILE_THIRD_SIZE = 12;
/**
 * A line that lists names widens its tile up to the widest element card (`CARD_MAX_WIDTH`);
 * beyond, it truncates (its tooltip keeps the whole line).
 */
const TILE_NAMES_MAX_WIDTH = CARD_MAX_WIDTH - TILE_CHROME;
/** Gap between the name and what follows it on one line (`gap-2`). */
const LINE_GAP = 8;
/** A domain column's heading: 15px semibold, 14px from both sides. */
const COLUMN_HEADING_SIZE = 15;
const COLUMN_CHROME = 28;

/** A capability's heatmap bucket as the heading of a nested capability with children shows it. */
export interface TileBucket {
  readonly label: ViewLabel;
  /** Shown as " (n)" after the label: the number of systems of a coverage overlap. */
  readonly count?: number;
}

/** Width of a tile's bucket text (12px): its label, then " (n)" for a count. */
export function bucketTextWidth(bucket: TileBucket | undefined, labelText?: LabelText): number {
  if (bucket === undefined) return 0;
  const count = bucket.count === undefined ? 0 : textWidth(` (${bucket.count})`, 12);
  return labelWidth(bucket.label, 12, BUCKET_LABEL_LENGTH, labelText) + count;
}

/**
 * Width of a line under a tile's name (`TileLine`) at `fontSize`: its label and a space (600 on the
 * second line or with some looks, `TextWeight` "semibold"), its names ", " apart (400); a line
 * with names at most `TILE_NAMES_MAX_WIDTH`.
 */
export function tileLineWidth(
  line: TileLine | undefined,
  fontSize: number,
  labelText?: LabelText,
): number {
  if (line === undefined) return 0;
  const nominal =
    line.label !== undefined && "key" in line.label
      ? (TILE_LABEL_LENGTHS[line.label.key] ?? BUCKET_LABEL_LENGTH)
      : BUCKET_LABEL_LENGTH;
  const label = line.label === undefined ? 0 : labelWidth(line.label, fontSize, nominal, labelText);
  const names = line.names ?? [];
  if (names.length === 0) return label;
  const space = line.label === undefined ? 0 : textWidth(" ", fontSize);
  const text = textWidth(names.join(", "), fontSize, "regular");
  return Math.min(label + space + text, TILE_NAMES_MAX_WIDTH);
}

/**
 * The most lines a tile's name wraps to: a longer name wraps at its spaces rather
 * than being cut; diagram-ui clamps it at two lines (`line-clamp-2`).
 */
export const TILE_NAME_LINES = 2;
/** The name's line: 14px semibold on 18px. */
const TILE_NAME_LINE_HEIGHT = 18;
const TILE_NAME_SIZE = 14;

/**
 * A tile's name broken into lines `width` px wide: at its spaces, as many words on a
 * line as fit (`textWidth`, never below the drawn width, so the canvas breaks no later), a word
 * wider than the line on a line of its own. The SVG export draws these lines; diagram-ui lets the
 * browser break the name the same way and clamps it at `TILE_NAME_LINES`.
 */
export function tileNameRows(name: string, width: number): string[] {
  const space = textWidth(" ", TILE_NAME_SIZE);
  const rows: string[] = [];
  let line = 0;
  for (const word of name.split(" ").filter((part) => part !== "")) {
    const length = textWidth(word, TILE_NAME_SIZE);
    if (rows.length > 0 && line + space + length <= width) {
      rows[rows.length - 1] += ` ${word}`;
      line += space + length;
    } else {
      rows.push(word);
      line = length;
    }
  }
  return rows.length === 0 ? [name] : rows;
}

/** The lines a tile's name takes in `width` px of text (`tileNameRows`). */
export function tileNameLines(name: string, width: number): number {
  return tileNameRows(name, width).length;
}

/**
 * The narrowest a capability tile without children may be: its name in at most two
 * lines (`TILE_NAME_LINES`, each word whole) and a bucket line whole; of a line that lists names
 * only its label ("2 Systeme:"), since the names after it truncate (the tooltip keeps the line
 * whole), as the processes line does. At least `MIN_WIDTH`. The map then makes every tile as wide
 * as the widest of these, or wider (`layout/capability-columns.ts`).
 */
export function tileMinWidth(
  name: string,
  text: TileText | undefined,
  labelText?: LabelText,
): number {
  const words = name.split(" ").map((word) => textWidth(word, TILE_NAME_SIZE));
  let low = Math.ceil(Math.max(0, ...words));
  let high = Math.ceil(textWidth(name, TILE_NAME_SIZE));
  // The fewest pixels in which the name takes at most two lines: lines only drop as it widens.
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (tileNameLines(name, middle) <= TILE_NAME_LINES) high = middle;
    else low = middle + 1;
  }
  const content = Math.max(
    high,
    wholePartWidth(text?.second, TILE_SECOND_SIZE, labelText),
    wholePartWidth(text?.third, TILE_THIRD_SIZE, labelText),
  );
  return Math.max(MIN_WIDTH, Math.ceil(content + TILE_CHROME));
}

/**
 * The part of a tile line that must show whole (`tileMinWidth`): a bucket line all of it, a line
 * of names its label; the names truncate.
 */
function wholePartWidth(
  line: TileLine | undefined,
  fontSize: number,
  labelText: LabelText | undefined,
): number {
  if (line === undefined) return 0;
  return tileLineWidth({ ...line, names: [] }, fontSize, labelText);
}

/**
 * The height of a capability tile without children `width` px wide: 56px, 18px more
 * when its name takes two lines, 16px more with a third line (12px on 16px).
 */
export function tileHeight(name: string, text: TileText | undefined, width: number): number {
  const lines = Math.min(TILE_NAME_LINES, tileNameLines(name, width - TILE_CHROME));
  return (
    TILE_HEIGHT +
    (lines - 1) * TILE_NAME_LINE_HEIGHT +
    (text?.third === undefined ? 0 : TILE_THIRD_LINE_HEIGHT)
  );
}

/**
 * The narrowest a capability with children may be: a domain column (top level) fits its heading
 * and badges, a nested capability its name and bucket on one line with its badges' width after
 * it (`capabilityBadgeRoom`).
 */
export function capabilityMinWidth(
  name: string,
  topLevel: boolean,
  bucket: TileBucket | undefined,
  badges: readonly ViewBadge[],
  labelText?: LabelText,
): number {
  if (!topLevel) {
    const bucketLine = bucket ? LINE_GAP + bucketTextWidth(bucket, labelText) : 0;
    const room = capabilityBadgeRoom(badges, labelText);
    return Math.ceil(textWidth(name, 14) + bucketLine + TILE_CHROME + room);
  }
  const marks = badges.length === 0 ? 0 : LINE_GAP + badgesWidth(badges, labelText);
  return Math.ceil(textWidth(name, COLUMN_HEADING_SIZE) + marks + COLUMN_CHROME);
}

/**
 * The room a nested capability with children keeps free after its heading (name and bucket on
 * one line, 8px from the top, within the badges' reach) so that its badges never cover it, as
 * `titleBadgeRoom` does for element cards: the badge row's width, 0 without
 * badges. The badges end `BADGE_ROW_INSET` (8px) before the tile's right edge and keep
 * `ITEM_GAP` (4px) to the heading, which ends at the `px-3` padding (12px) and the border, so the
 * badge row's width is all the heading has to give up. The layout widens the compound by it
 * (`capabilityMinWidth`), and diagram-ui's `CapabilityTile` adds it to the heading's right
 * padding, so that a heading too long for the compound truncates before the badges.
 */
export function capabilityBadgeRoom(badges: readonly ViewBadge[], labelText?: LabelText): number {
  return badges.length === 0 ? 0 : Math.ceil(badgesWidth(badges, labelText));
}

// --- Edge labels -----------------------------------------------------------------------------

/**
 * The widest an edge label's text is drawn, its `px-1` padding included: a longer name wraps to a
 * second line, at spaces; a name that
 * needs more than two lines ends in an ellipsis. `diagram-ui` `CanvasEdge` draws the text at
 * most this wide.
 */
export const EDGE_LABEL_TEXT_MAX_WIDTH = 140;
/** The text of an edge label: 12px on 16px lines, with `px-1`. */
const EDGE_TEXT_SIZE = 12;
const EDGE_TEXT_PADDING = 8;
/** The widest line of an edge label's text, without its padding. */
const EDGE_LINE_MAX = EDGE_LABEL_TEXT_MAX_WIDTH - EDGE_TEXT_PADDING;
const EDGE_LINE_HEIGHT = 16;
/** The most lines an edge label's text wraps to. */
const EDGE_TEXT_LINES = 2;
/** A text label: its 16px lines plus 1px above and below. */
const EDGE_TEXT_CHROME = 2;
/** Step chips and badges are 20px high (`h-5`). */
const CHIP_HEIGHT = 20;
/** A step chip: at least 20px (`min-w-5`), else its number with 1px border and 4px padding. */
const STEP_CHIP_MIN = 20;
const STEP_CHIP_CHROME = 10;
/** Between the text, the chips and the badges (`gap-1`). */
const ITEM_GAP = 4;
/** A finding badge: 1px border and 6px padding per side, the 12px severity icon, a 4px gap. */
const BADGE_CHROME = 2 + 12 + 12 + 4;
/** A collapsed-children badge and a changes badge have no icon. */
const COLLAPSED_BADGE_CHROME = 2 + 12;
/** The word of a count badge ("Befunde", "findings", "Anlagen", "assets"). */
const BADGE_WORD_LENGTH = 7;
/** The word of a collapsed group's changes badge ("Änderungen", "changes"). */
const CHANGES_WORD_LENGTH = 11;

function stepChipWidth(step: number): number {
  return Math.max(STEP_CHIP_MIN, STEP_CHIP_CHROME + textWidth(String(step), 12));
}

/**
 * Width of a badge's text (12px semibold): its label in `labelText`'s language, else as the canvas
 * shows it by a nominal length. A finding badge shows its code, with the count when repeated, in
 * every language; a summary or collapsed badge a count and a word.
 */
export function badgeTextWidth(badge: ViewBadge, labelText?: LabelText): number {
  if (labelText !== undefined) return labelWidth(badge.label, 12, BADGE_WORD_LENGTH, labelText);
  if (badge.kind === "finding") {
    const repeated = badge.count > 1 ? ` (${badge.count}×)` : "";
    return textWidth(`${badge.code}${repeated}`, 12);
  }
  const word = badge.kind === "changes" ? CHANGES_WORD_LENGTH : BADGE_WORD_LENGTH;
  return textWidth(`${badge.count} `, 12) + nominalWidth(word, 12);
}

/** A badge as the canvas draws it (`Badges`): its text plus border, padding and icon. */
export function badgeWidth(badge: ViewBadge, labelText?: LabelText): number {
  const plain = badge.kind === "collapsed" || badge.kind === "changes";
  return (plain ? COLLAPSED_BADGE_CHROME : BADGE_CHROME) + badgeTextWidth(badge, labelText);
}

/** Badges side by side, `gap-1` apart. */
function badgesWidth(badges: readonly ViewBadge[], labelText?: LabelText): number {
  const gaps = ITEM_GAP * Math.max(0, badges.length - 1);
  return badges.reduce((sum, badge) => sum + badgeWidth(badge, labelText), gaps);
}

/** What the canvas draws at an edge's label: the label, journey step chips, badges. */
export interface EdgeLabelContent {
  readonly label?: ViewLabel;
  readonly steps: readonly number[];
  readonly badges: readonly ViewBadge[];
}

/** Whether the canvas draws a label row for the edge, and so the layout reserves a box. */
export function hasEdgeLabel(content: EdgeLabelContent): boolean {
  return content.label !== undefined || content.steps.length > 0 || content.badges.length > 0;
}

/** An edge label's text as the canvas wraps it: its widest line, without padding, and its lines. */
export interface EdgeTextLines {
  readonly width: number;
  readonly lines: number;
}

/**
 * How an edge label's text wraps (12px, at most `EDGE_LINE_MAX` per line): greedily at spaces,
 * as the browser does. A browser wrapping the real, narrower glyphs into a box as wide as the
 * widest estimated line never needs more lines (it breaks each line at the same space or later;
 * it may also break after a hyphen). A name that needs more than two lines, or a word wider than
 * a line, takes both lines at full width; the canvas breaks it and ends it in an ellipsis. A
 * generated label (an i18n key) wraps like a name as its text in `labelText`'s language; without
 * one it stays on one line: its nominal length fits.
 */
export function edgeTextLines(label: ViewLabel, labelText?: LabelText): EdgeTextLines {
  let text: string;
  if ("text" in label) text = label.text;
  else if (labelText !== undefined) text = labelText(label);
  else return { width: Math.min(EDGE_LINE_MAX, labelWidth(label, EDGE_TEXT_SIZE)), lines: 1 };
  const space = textWidth(" ", EDGE_TEXT_SIZE);
  const words = text.split(" ").filter((word) => word !== "");
  const lines: number[] = [];
  for (const word of words) {
    const width = textWidth(word, EDGE_TEXT_SIZE);
    const last = lines.length - 1;
    const joined = last < 0 ? Number.POSITIVE_INFINITY : (lines[last] as number) + space + width;
    if (joined <= EDGE_LINE_MAX) lines[last] = joined;
    else lines.push(width);
  }
  if (lines.length === 0) return { width: 0, lines: 1 };
  const widest = Math.max(...lines);
  if (lines.length > EDGE_TEXT_LINES || widest > EDGE_LINE_MAX) {
    return { width: EDGE_LINE_MAX, lines: EDGE_TEXT_LINES };
  }
  return { width: widest, lines: lines.length };
}

/**
 * The box of an edge's label row (diagram-ui `CanvasEdge`): the text (wrapped to at most two
 * lines, `edgeTextLines`), one chip per step, then the badges, `gap-1` apart, centred on one
 * another. The canvas centres the row in this box and never lets it grow beyond: it wraps the
 * text only in a box two lines high, and a text longer than estimated ends in an ellipsis (a
 * generated label's one line truncates). With `labelText`, generated labels and badges are
 * measured in its language.
 */
export function edgeLabelSize(content: EdgeLabelContent, labelText?: LabelText): Size {
  const text = content.label === undefined ? undefined : edgeTextLines(content.label, labelText);
  const items = [
    ...(text === undefined ? [] : [text.width + EDGE_TEXT_PADDING]),
    ...content.steps.map(stepChipWidth),
    ...(content.badges.length === 0 ? [] : [badgesWidth(content.badges, labelText)]),
  ];
  const gaps = ITEM_GAP * Math.max(0, items.length - 1);
  const chips = content.steps.length > 0 || content.badges.length > 0;
  const textHeight = text === undefined ? 0 : text.lines * EDGE_LINE_HEIGHT + EDGE_TEXT_CHROME;
  return {
    width: Math.ceil(items.reduce((sum, item) => sum + item, gaps)),
    height: Math.max(textHeight, chips ? CHIP_HEIGHT : 0),
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** One 12px property-value row; nominal fallback covers both built-in UI languages. */
function propertyFacetWidth(facet: ViewPropertyFacet | undefined, labelText?: LabelText): number {
  if (facet === undefined) return 0;
  return propertyFacetParts(facet).reduce(
    (width, part) => width + labelWidth(part, 12, 32, labelText),
    0,
  );
}
