import { type TileLine, tileText } from "../capabilities/tile-text";
import { propertyFacetParts } from "../landscape/property-text";
import {
  PROCESS_CARD_LINE_HEIGHT,
  PROCESS_CARD_LINES,
  PROCESS_CARD_PADDING_X,
  PROCESS_CARD_SIZE,
  PROCESS_CHIP_PADDING_X,
  PROCESS_CHIP_SIZE,
  PROCESS_MAP_HEADING_HEIGHT,
  PROCESS_MAP_LABEL_INDENT,
  PROCESS_MAP_LABEL_INSET,
  PROCESS_MAP_LABEL_SIZE,
  PROCESS_MAP_LABEL_TOP,
  PROCESS_MAP_META_SIZE,
  PROCESS_MAP_STAGE_HEIGHT,
  PROCESS_MAP_STAGE_POINT,
  processCardRows,
} from "../layout/process-map-columns";
import {
  badgeWidth,
  capabilityBadgeRoom,
  compoundHeaderHeight,
  type LabelText,
  monoWidth,
  TILE_NAME_LINES,
  textWidth,
  tileNameRows,
} from "../layout/sizes";
import {
  LINEAGE_LEGEND_WITHOUT_INTERFACE,
  type ViewBadge,
  type ViewBox,
  type ViewEdge,
  type ViewGraph,
  type ViewGroup,
  type ViewLabel,
  type ViewNode,
  type ViewPropertyFacet,
} from "../types";
import { colouredProperty, propertyLegendRows, withStandardColours } from "./property-colours";
import { type ExportAccent, type ExportPalette, type ExportTheme, exportPalette } from "./themes";

export interface ExportMetadata {
  readonly company: string;
  readonly view: string;
  readonly ref: string;
  readonly commit: string;
  /** Caller-supplied display date. The renderer never reads a clock. */
  readonly date: string;
  /** Localized footer words (Stand / As of). */
  readonly asOf: string;
}
export interface SvgExport {
  readonly svg: string;
  readonly width: number;
  readonly height: number;
}
export interface ViewSvgOptions {
  readonly metadata: ExportMetadata;
  readonly labelText: LabelText;
  readonly theme?: ExportTheme;
  /** Already-derived branding accent values for this theme. */
  readonly accent?: ExportAccent;
  /**
   * The active colour profile's colours of the graph's coloured property (`colouredProperty`:
   * the landscape's `propertyColoring.property`, the capability map's property, ADR-0039):
   * value → palette colour name (`red`, `teal`, …). They override Standard's default colours
   * (`standardColours`, ADR-0039 update 2026-11-30) value by value; a value without either,
   * "nicht angegeben" and "gemischt" keep the Standard look. Left out (the CLI): Standard.
   */
  readonly propertyColours?: Readonly<Record<string, string>>;
}
export interface TableSvgOptions extends ViewSvgOptions {
  /** Exactly the shown columns and rows; the first row is the header. */
  readonly rows: readonly (readonly string[])[];
  /** Table cell symbols explained in the same picture (e.g. the data ownership matrix). */
  readonly legend?: readonly string[];
}
type Palette = ExportPalette;
const PAD = 24;
const FONT = "IBM Plex Sans, system-ui, sans-serif";

/** XML text/attribute encoding, including XML1.0-invalid controls. Never emits markup from data. */
function xml(value: string): string {
  const safe = [...value]
    .map((char) => {
      const cp = char.codePointAt(0) ?? 0;
      return (cp < 32 && cp !== 9 && cp !== 10 && cp !== 13) ||
        (cp >= 0xd800 && cp <= 0xdfff) ||
        cp === 0xfffe ||
        cp === 0xffff
        ? "�"
        : char;
    })
    .join("");
  return safe
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function n(value: number): string {
  if (!Number.isFinite(value)) throw new Error("Export requires finite layout coordinates");
  return String(Math.round(value * 1000) / 1000);
}
function rect(b: ViewBox, fill: string, stroke: string, width = 1, dash = "", radius = 8): string {
  return `<rect x="${n(b.x)}" y="${n(b.y)}" width="${n(b.width)}" height="${n(b.height)}" rx="${radius}" fill="${fill}" stroke="${stroke}" stroke-width="${width}"${dash === "" ? "" : ` stroke-dasharray="${dash}"`}/>`;
}
function text(value: string, x: number, y: number, color: string, size = 12, weight = 400): string {
  return `<text x="${n(x)}" y="${n(y)}" fill="${color}" font-size="${size}" font-weight="${weight}">${xml(value)}</text>`;
}
/** A capability tile's name line: 14px on 18px. */
const TILE_NAME_LINE_HEIGHT = 18;

/**
 * A capability tile's name in at most `TILE_NAME_LINES` lines `width` px wide (`tileNameRows`, as
 * the layout sized the tile for them); a name that needs more ends its last line in an ellipsis.
 */
function tileTitleRows(title: string, width: number): string[] {
  const rows = tileNameRows(title, width);
  const shown = rows.slice(0, TILE_NAME_LINES - 1);
  const last = rows.slice(TILE_NAME_LINES - 1).join(" ");
  return [...shown.map((row) => fitted(row, width)), ...(last === "" ? [] : [fitted(last, width)])];
}

/** Same Plex advances/kerning as layout; a full title remains in the SVG title element. */
function fitted(
  value: string,
  width: number,
  size = 14,
  weight: "regular" | "semibold" = "semibold",
  face: "sans" | "mono" = "sans",
): string {
  const measure = (text: string) =>
    face === "mono" ? monoWidth(text, size) : textWidth(text, size, weight);
  if (measure(value) <= width) return value;
  let result = "";
  for (const char of value) {
    if (measure(`${result}${char}…`) > width) break;
    result += char;
  }
  return `${result}…`;
}
/**
 * Wraps at spaces, never inside a token (a date, an id, a ref name). A token wider than the whole
 * line keeps whole on its own line when `cutLong` is false (the footer); otherwise (titles, table
 * cells: the picture's width is fixed) only that token is cut by character, every other one stays
 * whole. Line breaks in the value are kept.
 */
function wrap(
  value: string,
  width: number,
  size = 12,
  weight: "regular" | "semibold" = "regular",
  cutLong = true,
): string[] {
  const fits = (text: string) => textWidth(text, size, weight) <= width;
  const lines: string[] = [];
  for (const paragraph of value.split(/\r?\n/u)) {
    let line = "";
    for (const word of paragraph.split(" ")) {
      const next = line === "" ? word : `${line} ${word}`;
      if (fits(next)) {
        line = next;
        continue;
      }
      if (line !== "") lines.push(line);
      line = word;
      if (cutLong && !fits(line)) {
        let piece = "";
        for (const char of word) {
          if (piece !== "" && !fits(piece + char)) {
            lines.push(piece);
            piece = "";
          }
          piece += char;
        }
        line = piece;
      }
    }
    lines.push(line);
  }
  return lines;
}
/** Wraps between the parts of a footer line (joined by " · "); a part wider than a line wraps at its spaces. */
function wrapParts(parts: string[], width: number, size = 12): string[] {
  const sep = " · ";
  const lines: string[] = [];
  let line = "";
  for (const part of parts) {
    const next = line === "" ? part : `${line}${sep}${part}`;
    if (line === "" || textWidth(next, size, "regular") <= width) {
      line = next;
      continue;
    }
    lines.push(line);
    line = part;
  }
  if (line !== "") lines.push(line);
  return lines.flatMap((entry) => wrap(entry, width, size, "regular", false));
}
function frame(
  body: string,
  width: number,
  height: number,
  meta: ExportMetadata,
  p: Palette,
): SvgExport {
  const footerParts = [meta.company, meta.view, meta.ref, `${meta.asOf} ${meta.commit}`, meta.date];
  const footer = footerParts.join(" · ");
  const footerLines = wrapParts(footerParts, width - 2 * PAD);
  const titleLines = wrap(meta.view, width - 2 * PAD, 20, "semibold");
  const headerExtra = (titleLines.length - 1) * 26;
  const total = height + headerExtra + 20 + footerLines.length * 16 + PAD;
  const svg = `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${n(width)}" height="${n(total)}" viewBox="0 0 ${n(width)} ${n(total)}" role="img" aria-labelledby="c4v-title c4v-description"><title id="c4v-title">${xml(meta.view)}</title><desc id="c4v-description">${xml(footer)}</desc><rect width="100%" height="100%" fill="${p.surface}"/><g font-family="${FONT}" font-kerning="normal">${titleLines.map((line, i) => text(line, PAD, 34 + i * 26, p.text, 20, 600)).join("")}<g transform="translate(0 ${headerExtra})">${body}</g><path d="M${PAD} ${n(height + headerExtra + 8)}H${n(width - PAD)}" stroke="${p.border}"/>${footerLines.map((line, i) => text(line, PAD, height + headerExtra + 30 + i * 16, p["text-3"])).join("")}</g></svg>\n`;
  // Raster allocation and @page must use exactly the serialized SVG viewport.
  return { svg, width: Number(n(width)), height: Number(n(total)) };
}
function badgeRow(
  badges: readonly ViewBadge[],
  x: number,
  y: number,
  p: Palette,
  label: LabelText,
): string {
  let output = "";
  for (const b of badges) {
    const value = label(b.label);
    const width = textWidth(value, 12) + 14;
    const severity = b.kind === "finding" || b.kind === "findings" ? b.severity : undefined;
    const fill = severity === undefined ? p.track : p[`${severity}-bg`];
    const color = severity === undefined ? p["text-2"] : p[`${severity}-text`];
    output += `<g data-badge="${b.kind}"><title>${xml(("title" in b ? b.title : undefined) ?? value)}</title>${rect({ x, y, width, height: 20 }, fill, severity === undefined ? p["border-control"] : p[`${severity}-line`], 1, "", 4)}${text(value, x + 7, y + 14, color, 12, 600)}</g>`;
    x += width + 4;
  }
  return output;
}
function border(node: ViewNode | ViewGroup, p: Palette): string {
  if (node.change === "removed") return p.connector;
  if (node.severity !== undefined) return p[`${node.severity}-line`];
  if ("status" in node && node.status.includes("local")) return p["local-border"];
  if (node.emphasis === "focus") return p.emphasis;
  return node.category === "ot"
    ? p["card-ot-border"]
    : node.category === "external"
      ? p["card-external-border"]
      : p["border-control"];
}
/**
 * A landscape property facet's tile look, as diagram-ui's `tileLook` + `TILE_SURFACE`: a
 * graded value its step, "not set" `surface-subtle`, any other value and "mixed" a plain card.
 */
function propertyLook(
  facet: Pick<ViewPropertyFacet, "value" | "mixed" | "grade">,
  p: Palette,
): { readonly fill: string; readonly stroke: string; readonly width: number } {
  if (facet.grade === 3) return { fill: p["info-card-border"], stroke: p["info-line"], width: 1.5 };
  if (facet.grade === 2) return { fill: p["info-bg"], stroke: p["info-card-border"], width: 1 };
  if (facet.grade === 1) return { fill: p["info-card"], stroke: p["info-card-border"], width: 1 };
  const unset = facet.value === undefined && facet.mixed !== true;
  return { fill: unset ? p["surface-subtle"] : p.surface, stroke: p["border-control"], width: 1 };
}
type Colours = Readonly<Record<string, string>> | undefined;
/**
 * A colour profile's look of a facet (ADR-0039), as the canvas's `facetColour` + palette tokens:
 * the palette colour's tint, border and text; `undefined` where the facet keeps its Standard look.
 */
function profileLook(
  facet: Pick<ViewPropertyFacet, "value" | "mixed">,
  p: Palette,
  colours: Colours,
):
  | {
      readonly fill: string;
      readonly stroke: string;
      readonly width: number;
      readonly text: string;
    }
  | undefined {
  if (colours === undefined || facet.mixed === true || facet.value === undefined) return undefined;
  if (!Object.hasOwn(colours, facet.value)) return undefined;
  return paletteLook(colours[facet.value], p);
}
/** A palette colour's tint, border and text; `undefined` for a name outside the palette. */
function paletteLook(
  name: string | undefined,
  p: Palette,
):
  | {
      readonly fill: string;
      readonly stroke: string;
      readonly width: number;
      readonly text: string;
    }
  | undefined {
  const key = (part: string) => `palette-${name}-${part}` as keyof Palette;
  if (!Object.hasOwn(p, key("tint"))) return undefined;
  return { fill: p[key("tint")], stroke: p[key("border")], width: 1, text: p[key("text")] };
}
/** A facet's look: the profile's colour, else the Standard look. */
function facetLook(
  facet: Pick<ViewPropertyFacet, "value" | "mixed" | "grade">,
  p: Palette,
  colours: Colours,
): { readonly fill: string; readonly stroke: string; readonly width: number } {
  return profileLook(facet, p, colours) ?? propertyLook(facet, p);
}
/** A facet's value line (12px, fitted to the card): the canvas's and layout's text parts. */
function propertyRow(
  facet: ViewPropertyFacet,
  box: ViewBox,
  y: number,
  color: string,
  label: LabelText,
): string {
  const value = propertyFacetParts(facet)
    .map((part) => label(part))
    .join("");
  const kind = facet.value ?? (facet.mixed ? "mixed" : "unset");
  return `<g data-property-facet="${xml(kind)}"><title>${xml(value)}</title>${text(fitted(value, box.width - 24, 12, "regular"), box.x + 12, y, color)}</g>`;
}
function nodeFill(node: ViewNode, p: Palette, colours?: Colours): string {
  if (node.change === "removed") return p.track;
  if (node.change === "added") return p["accent-tint"];
  if (node.status.includes("local")) return p["local-bg"];
  // Only the background, as the canvas's `propertyFill`: borders keep their own priority.
  if (node.propertyFacet !== undefined) return facetLook(node.propertyFacet, p, colours).fill;
  if (node.category === "external") return p["card-external"];
  return node.emphasis === "context" ? p["surface-subtle"] : p.surface;
}
function edgeSvg(
  edge: ViewEdge,
  badges: readonly ViewBadge[],
  p: Palette,
  label: LabelText,
): string {
  if (edge.layout === undefined || edge.layout.points.length < 2)
    throw new Error("Export requires every edge to be laid out");
  // As on the canvas, a removed comparison line (a ghost) is a neutral connector whatever its
  // kind: a removed handover is a fixed Medienbruch, not a risk. Otherwise comparison membership
  // never changes connector severity/direction styling.
  const tone =
    edge.change === "removed"
      ? "connector"
      : edge.severity === "error"
        ? "error-line"
        : edge.kind === "handover" || edge.severity === "warning"
          ? "warning-line"
          : edge.status.includes("manual")
            ? "info-line"
            : "connector";
  const color = p[tone];
  const flow =
    [
      "interface",
      "leading",
      "consumes",
      "handover",
      "reference",
      "partOf",
      "relatedFact",
      "loadedInto",
      "basisFor",
      "shownIn",
    ].includes(edge.kind) || (edge.details.steps?.length ?? 0) > 0;
  const leading = edge.kind === "leading";
  const marker = (side: "start" | "end") => ` marker-${side}="url(#c4v-arrow-${tone})"`;
  const start = edge.bundle === undefined && flow && (leading || edge.bidirectional);
  const end = edge.bundle === undefined && flow && (!leading || edge.bidirectional);
  let output = `<g data-edge="${xml(edge.id)}"><title>${xml(label(edge.label ?? { key: `views.legend.edge.${edge.kind}` }))}</title><polyline points="${edge.layout.points.map((v) => `${n(v.x)},${n(v.y)}`).join(" ")}" fill="none" stroke="${color}" stroke-width="1.5"${tone === "info-line" || tone === "warning-line" || edge.change === "removed" ? ' stroke-dasharray="6 6"' : ""}${start ? marker("start") : ""}${end ? marker("end") : ""}/>`;
  const box = edge.layout.label;
  if (box !== undefined) output += labelRow(edge, badges, box, p, label);
  return `${output}</g>`;
}

/**
 * An edge's label row as the canvas draws it (diagram-ui `CanvasEdge`): the text (on a surface
 * of its own, at most two lines), the journey step chips and the badges side by side, `gap-1`
 * apart, centred in the box the layout reserved; the box itself is not filled, so a line under
 * the label shows between its parts as on the canvas.
 */
function labelRow(
  edge: ViewEdge,
  badges: readonly ViewBadge[],
  box: ViewBox,
  p: Palette,
  label: LabelText,
): string {
  const shown = edge.label !== undefined && edge.labelOnDemand !== true;
  const lines = shown ? textLines(label(edge.label as ViewLabel)) : [];
  const textBlock =
    lines.length === 0 ? 0 : Math.max(...lines.map((line) => textWidth(line, 12, "regular"))) + 8;
  const steps = (edge.details.steps ?? []).map((step) => ({
    step,
    width: Math.max(20, 10 + textWidth(String(step), 12)),
  }));
  // As wide as the canvas draws them (with their icon), so the row fills its box as there.
  const badgeWidths = badges.map((b) => badgeWidth(b, label));
  const badgeBlock =
    badgeWidths.length === 0
      ? 0
      : badgeWidths.reduce((sum, w) => sum + w, 0) + 4 * (badgeWidths.length - 1);
  const items = [textBlock, ...steps.map((chip) => chip.width), badgeBlock].filter((w) => w > 0);
  const total = items.reduce((sum, w) => sum + w, 0) + 4 * Math.max(0, items.length - 1);
  let x = box.x + (box.width - total) / 2;
  const middle = box.y + box.height / 2;
  let output = "";
  if (textBlock > 0) {
    const height = lines.length * 16 + 2;
    output += rect(
      { x, y: middle - height / 2, width: textBlock, height },
      p.surface,
      "none",
      0,
      "",
      4,
    );
    lines.forEach((line, i) => {
      output += `<text x="${n(x + textBlock / 2)}" y="${n(middle - height / 2 + 13 + i * 16)}" fill="${p["text-2"]}" font-size="12" font-weight="400" text-anchor="middle">${xml(line)}</text>`;
    });
    x += textBlock + 4;
  }
  for (const chip of steps) {
    output += rect(
      { x, y: middle - 10, width: chip.width, height: 20 },
      p.surface,
      p["border-control"],
      1,
      "",
      10,
    );
    output += `<text x="${n(x + chip.width / 2)}" y="${n(middle + 4)}" fill="${p["text-2"]}" font-size="12" font-weight="600" text-anchor="middle">${chip.step}</text>`;
    x += chip.width + 4;
  }
  badges.forEach((b, i) => {
    const width = badgeWidths[i] as number;
    const value = label(b.label);
    const severity = b.kind === "finding" || b.kind === "findings" ? b.severity : undefined;
    const fill = severity === undefined ? p.track : p[`${severity}-bg`];
    const color = severity === undefined ? p["text-2"] : p[`${severity}-text`];
    const stroke = severity === undefined ? p["border-control"] : p[`${severity}-line`];
    output += `<g data-badge="${b.kind}"><title>${xml(("title" in b ? b.title : undefined) ?? value)}</title>${rect({ x, y: middle - 10, width, height: 20 }, fill, stroke, 1, "", 4)}<text x="${n(x + width / 2)}" y="${n(middle + 4)}" fill="${color}" font-size="12" font-weight="600" text-anchor="middle">${xml(value)}</text></g>`;
    x += width + 4;
  });
  return output;
}

/** An edge label's text in at most two lines of at most 132 px, broken at spaces (`edgeTextLines`). */
function textLines(value: string): string[] {
  const max = 132;
  const words = value.split(" ").filter((word) => word !== "");
  const lines: string[] = [];
  for (const word of words) {
    const last = lines[lines.length - 1];
    if (last !== undefined && textWidth(`${last} ${word}`, 12, "regular") <= max)
      lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  if (lines.length <= 2 && lines.every((line) => textWidth(line, 12, "regular") <= max))
    return lines;
  // Longer than two lines or a word wider than a line: both lines at full width, the last cut.
  // The second line is the text after the first, with its spaces (the canvas's `line-clamp-2`),
  // never the wrapped lines joined: they lost the spaces they were broken at.
  const first = wrap(value, max)[0] ?? "";
  const second = value.trimStart().slice(first.length).trimStart();
  return [first, fitted(second, max, 12, "regular")].filter((line) => line !== "");
}

/** Laid-out graph in, standalone SVG out: no DOM, globals, date, mutable state or dependencies. */
export function renderViewSvg(graph: ViewGraph, options: ViewSvgOptions): SvgExport {
  if (graph.layout === undefined) throw new Error("Export requires a laid-out graph");
  const p = exportPalette(options.theme ?? "light", options.accent);
  n(graph.layout.width);
  n(graph.layout.height);
  const label = options.labelText;
  // A system colouring's Standard colours follow its systems' kinds.
  const colours = withStandardColours(
    colouredProperty(graph),
    options.propertyColours,
    graph.propertyColoring?.buckets,
  );
  // The capability map's property colourings take the same colours as the landscape.
  const tileColours =
    graph.heatmap?.colorBy === "property" || graph.heatmap?.colorBy === "systemProperty"
      ? colours
      : undefined;
  const byTarget = new Map<string, ViewBadge[]>();
  for (const b of graph.badges) {
    const bs = byTarget.get(b.target) ?? [];
    bs.push(b);
    byTarget.set(b.target, bs);
  }
  const badges = (id: string) => byTarget.get(id) ?? [];
  const width = Math.max(640, graph.layout.width + 2 * PAD);
  const defs = `<defs>${["connector", "error-line", "warning-line", "info-line"].map((t) => `<marker id="c4v-arrow-${t}" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M0 0L8 4L0 8Z" fill="${p[t as keyof Palette]}"/></marker>`).join("")}<pattern id="c4v-hatch" width="8" height="8" patternUnits="userSpaceOnUse"><path d="M-2 2L2 -2M0 8L8 0M6 10L10 6" stroke="${p["info-card-border"]}" stroke-width="1"/></pattern></defs>`;
  let body = `${defs}<g transform="translate(${PAD} 64)">`;
  // The process map draws its own rows, stage arrows and cards (`processMapSvg`).
  if (graph.type === "processMap") body += processMapSvg(graph, p, label, badges, colours);
  else {
    for (const group of [...graph.groups].sort(
      (a, b) =>
        (b.layout?.width ?? 0) * (b.layout?.height ?? 0) -
        (a.layout?.width ?? 0) * (a.layout?.height ?? 0),
    )) {
      const box = group.layout;
      if (box === undefined) throw new Error("Export requires every group to be laid out");
      const fill =
        group.change === "removed"
          ? p.track
          : group.propertyFacet !== undefined
            ? facetLook(group.propertyFacet, p, colours).fill
            : group.category === "ot"
              ? p["lane-ot"]
              : group.category === "external"
                ? p["lane-external"]
                : p.lane;
      const change =
        group.change === "added" || group.change === "changed"
          ? label({ key: `canvas.change.${group.change}` })
          : undefined;
      const chipWidth = change === undefined ? 0 : textWidth(change, 12, "regular") + 12;
      const removed =
        group.change === "removed" ? ` · ${label({ key: "canvas.change.removed" })}` : "";
      const header =
        fitted(
          label(group.label),
          box.width - 24 - (chipWidth === 0 ? 0 : chipWidth + 8) - textWidth(removed, 14),
          14,
        ) + removed;
      body += `<g data-group="${xml(group.id)}"><title>${xml(label(group.label))}</title>${rect(box, fill, border(group, p), group.severity !== undefined || group.emphasis === "focus" ? 1.5 : 1, group.change === "removed" ? "6 6" : "")}${text(header, box.x + 12, box.y + 24, p["text-2"], 14, 600)}`;
      if (change !== undefined) {
        const x = box.x + box.width - chipWidth - 12;
        body += `<g data-change-chip="${group.change}">${rect({ x, y: box.y + 10, width: chipWidth, height: 18 }, group.change === "added" ? p.surface : p.track, "none", 0, "", 4)}${text(change, x + 6, box.y + 23, group.change === "added" ? p.accent : p["text-2"])}</g>`;
      }
      if (group.collapsed !== undefined)
        body += text(
          fitted(
            group.collapsed.counts.map((c) => label(c.label)).join(" · "),
            box.width - 24,
            12,
            "regular",
          ),
          box.x + 12,
          box.y + 47,
          p["text-3"],
        );
      // The canvas draws a group's value line only while it is collapsed (52px from its top).
      if (group.collapsed !== undefined && group.propertyFacet !== undefined)
        body += propertyRow(
          group.propertyFacet,
          box,
          box.y + 64,
          profileLook(group.propertyFacet, p, colours)?.text ?? p.text,
          label,
        );
      body += `${badgeRow(badges(group.id), box.x + 12, box.y - 10, p, label)}</g>`;
    }
    const parents = new Set(graph.nodes.map((v) => v.parent));
    const ordered = [...graph.nodes].sort(
      (a, b) =>
        (b.layout?.width ?? 0) * (b.layout?.height ?? 0) -
        (a.layout?.width ?? 0) * (a.layout?.height ?? 0),
    );
    function nodeSvg(node: ViewNode): string {
      const box = node.layout;
      if (box === undefined) throw new Error("Export requires every node to be laid out");
      const compound = parents.has(node.id);
      const domain = compound && node.kind === "capability" && node.parent === undefined;
      const title =
        node.title !== undefined
          ? label(node.title)
          : node.summary === undefined
            ? node.label
            : label(node.summary.label);
      let fill = domain
        ? p["lane-capability"]
        : nodeFill(node, p, node.change === "removed" ? undefined : colours);
      let stroke = border(node, p);
      let dash = node.status.includes("local") || node.change === "removed" ? "6 6" : "";
      let hatch = false;
      /** A tile look's border width (diagram-ui `TILE_SURFACE`); else the card's. */
      let width: number | undefined;
      const bucket = graph.heatmap?.buckets.find((b) =>
        b.capabilities.some((key) => key === node.element),
      );
      // A property bucket's colour (Standard's default or the profile's), as the canvas's tile; a
      // tile with a warning or error keeps its finding look first.
      const tileColour =
        node.kind === "capability" &&
        !domain &&
        bucket !== undefined &&
        node.change === undefined &&
        node.severity !== "warning" &&
        node.severity !== "error"
          ? profileLook(bucket, p, tileColours)
          : undefined;
      if (
        node.kind === "capability" &&
        !domain &&
        bucket !== undefined &&
        node.change === undefined &&
        node.severity !== "warning" &&
        node.severity !== "error"
      ) {
        if (tileColour !== undefined) {
          fill = tileColour.fill;
          stroke = tileColour.stroke;
          width = tileColour.width;
        } else if (bucket.grade !== undefined) {
          // The graded steps as diagram-ui's `TILE_SURFACE` (`propertyLook`): its border and width.
          ({ fill, stroke, width } = propertyLook(bucket, p));
        } else if (
          (graph.heatmap?.colorBy === "coverage" && bucket.value === "gap") ||
          (graph.heatmap?.colorBy === "local" && bucket.value === "unsupported")
        ) {
          fill = p["info-card"];
          stroke = p["info-line"];
          width = 1.5;
          hatch = true;
          dash = "6 6";
        } else if (
          graph.heatmap?.colorBy === "local" &&
          (bucket.value === "some" || bucket.value === "all")
        ) {
          stroke = p["local-border"];
          width = 1.5;
          dash = "6 6";
          if (bucket.value === "all") fill = p["local-bg"];
        } else if (graph.heatmap?.colorBy === "coverage" && bucket.value === "overlap") {
          stroke = p["card-overlap-border"];
          width = 1.5;
        } else if (bucket.value === undefined && bucket.mixed !== true) fill = p["surface-subtle"];
      }
      width ??= node.severity !== undefined || node.emphasis === "focus" ? 1.5 : 1;
      let output = `<g data-node="${xml(node.id)}"><title>${xml(title)}</title>${rect(box, fill, stroke, width, dash)}`;
      if (hatch) output += rect(box, "url(#c4v-hatch)", "none", 0);
      const changed =
        node.change === "added" || node.change === "changed"
          ? label({ key: `canvas.change.${node.change}` })
          : undefined;
      const chipWidth = changed === undefined ? 0 : textWidth(changed, 12, "regular") + 12;
      const nestedBucket =
        node.kind === "capability" && compound && !domain && bucket !== undefined
          ? label(bucket.label) +
            (graph.heatmap?.colorBy === "coverage" &&
            bucket.value === "overlap" &&
            node.details.supportedBy !== undefined
              ? ` (${node.details.supportedBy.length})`
              : "")
          : undefined;
      const bucketRoom =
        nestedBucket === undefined
          ? 0
          : Math.min(
              textWidth(nestedBucket, 12),
              Math.max(0, box.width - 48 - capabilityBadgeRoom(badges(node.id), label)),
            );
      const nameRoom =
        box.width -
        24 -
        (chipWidth === 0 ? 0 : chipWidth + 8) -
        (nestedBucket === undefined
          ? 0
          : bucketRoom + 8 + capabilityBadgeRoom(badges(node.id), label));
      const tile = node.kind === "capability" && !compound;
      // The lineage diagram's collapsed card names its untraced KPIs on two lines.
      const wraps = tile || graph.lineage?.collapsed === node.id;
      // A tile's name wraps to two lines rather than being cut, as on the canvas.
      // The layout's room for it: `px-3` and the 1.5px borders (`tileHeight`).
      const titleRows = wraps ? tileTitleRows(title, nameRoom - 3) : [fitted(title, nameRoom)];
      const shownTitle = titleRows[0] as string;
      for (const [row, value] of titleRows.entries()) {
        output += text(
          value,
          box.x + 12,
          box.y + 22 + row * TILE_NAME_LINE_HEIGHT,
          node.change === "removed" || (graph.type === "lineage" && node.emphasis === "context")
            ? p["text-3"]
            : p.text,
          14,
          600,
        );
      }
      /** The lines under a tile's name move down by its second name line. */
      const below = (titleRows.length - 1) * TILE_NAME_LINE_HEIGHT;
      if (nestedBucket !== undefined) {
        const grade = bucket?.grade;
        const gap =
          (graph.heatmap?.colorBy === "coverage" && bucket?.value === "gap") ||
          (graph.heatmap?.colorBy === "local" && bucket?.value === "unsupported");
        const local =
          graph.heatmap?.colorBy === "local" &&
          (bucket?.value === "some" || bucket?.value === "all");
        const color =
          tileColour !== undefined
            ? tileColour.text
            : grade !== undefined || gap
              ? p["info-text"]
              : local
                ? p["warning-text"]
                : bucket?.value === undefined && bucket?.mixed !== true
                  ? p["text-muted"]
                  : p["text-3"];
        const weight =
          tileColour === undefined && (grade === 3 || gap || (local && bucket?.value === "all"))
            ? "semibold"
            : "regular";
        output += `<g data-capability-bucket="${xml(node.id)}"><title>${xml(nestedBucket)}</title>${text(fitted(nestedBucket, bucketRoom, 12, weight), box.x + 12 + textWidth(shownTitle, 14) + 8, box.y + 21, color, 12, weight === "semibold" ? 600 : 400)}</g>`;
      }
      if (changed !== undefined) {
        const x = box.x + box.width - chipWidth - 12;
        output +=
          rect(
            { x, y: box.y + 8, width: chipWidth, height: 18 },
            node.change === "added" ? p.surface : p.track,
            "none",
            0,
            "",
            4,
          ) + text(changed, x + 6, box.y + 21, node.change === "added" ? p.accent : p["text-2"]);
      }
      if (
        node.kind === "capability" &&
        !compound &&
        bucket !== undefined &&
        graph.heatmap !== undefined
      ) {
        const lines = tileText(node, graph.heatmap.colorBy, bucket, graph.heatmap.refs);
        const line = (v: TileLine) =>
          `${v.label === undefined ? "" : label(v.label)}${v.label !== undefined && (v.names?.length ?? 0) > 0 ? " " : ""}${v.names?.join(", ") ?? ""}`;
        output += text(
          fitted(line(lines.second), box.width - 24, 13, "regular"),
          box.x + 12,
          box.y + 43 + below,
          tileColour !== undefined && lines.second.kind === "bucket"
            ? tileColour.text
            : p["text-2"],
          13,
        );
        if (lines.third !== undefined)
          output += text(
            fitted(line(lines.third), box.width - 24, 12, "regular"),
            box.x + 12,
            box.y + 62 + below,
            p["text-3"],
          );
      } else if ((box.height >= 44 || compound) && !(compound && node.kind === "capability")) {
        const kind = node.kind === "attributeGroup" ? "group" : node.kind;
        const details = node.details;
        // A record of the data model shows its grain in place of the kind.
        const category =
          details.grain !== undefined
            ? details.grain
            : details.systemCategory !== undefined
              ? label({
                  key: `systemCategory.${details.systemCategory}`,
                  params: { ns: "enums", defaultValue: details.systemCategory },
                })
              : details.assetKind !== undefined
                ? label({
                    key: `assetKind.${details.assetKind}`,
                    params: { ns: "enums", defaultValue: details.assetKind },
                  })
                : (details.technology ??
                  label({ key: `elementKind.${kind}`, params: { ns: "enums" } }));
        const meta =
          details.meta !== undefined
            ? label(details.meta)
            : node.summary !== undefined
              ? label({ key: "views.matrix.title" })
              : node.change === "removed"
                ? `${label({ key: "canvas.change.removed" })} · ${details.declaredIn ?? category}`
                : `${node.status.includes("local") ? `${label({ key: "canvas.status.local" })} · ` : ""}${category}`;
        output += text(
          fitted(meta, box.width - 24, 12, "regular"),
          box.x + 12,
          box.y + 40 + below,
          p["text-3"],
        );
      }
      const id = node.kind === "capability" ? undefined : node.details.id;
      if (id !== undefined)
        output += `<g font-family="IBM Plex Mono, ui-monospace, monospace">${text(fitted(id, box.width - 24, 12, "regular", "mono"), box.x + 12, box.y + 56, p["text-muted"])}</g>`;
      // The value row under the meta and ID lines, in the 16px the layout reserves for it.
      if (node.propertyFacet !== undefined)
        output += propertyRow(
          node.propertyFacet,
          box,
          box.y + (id === undefined ? 56 : 72),
          node.change === "removed"
            ? p["text-3"]
            : (profileLook(node.propertyFacet, p, colours)?.text ?? p.text),
          label,
        );
      if (compound && node.kind !== "capability")
        output += `<path d="M${n(box.x)} ${n(box.y + compoundHeaderHeight(node))}H${n(box.x + box.width)}" stroke="${p.border}"/>`;
      output += badgeRow(badges(node.id), box.x + 12, box.y - 10, p, label);
      return `${output}</g>`;
    }
    for (const node of ordered.filter((v) => parents.has(v.id))) body += nodeSvg(node);
    for (const edge of graph.edges) body += edgeSvg(edge, badges(edge.id), p, label);
    for (const node of ordered.filter((v) => !parents.has(v.id))) body += nodeSvg(node);
  }
  body += "</g>";
  let y = graph.layout.height + 88;
  let x = PAD;
  const legend = graph.legend.map((entry) => {
    const { facet, value } = entry;
    let fill = p.surface;
    let stroke = p["border-control"];
    let dash = "";
    let line = false;
    if (facet === "category" && value === "external") {
      fill = p["card-external"];
      stroke = p["card-external-border"];
    } else if (facet === "category" && value === "ot") stroke = p["card-ot-border"];
    else if (facet === "status" && value === "local") {
      fill = p["local-bg"];
      stroke = p["local-border"];
      dash = "6 6";
    } else if (facet === "emphasis" && value === "context") fill = p["surface-subtle"];
    else if (facet === "emphasis" && value === "focus") stroke = p.emphasis;
    else if (facet === "change" && value === "added") fill = p["accent-tint"];
    else if (facet === "change" && value === "changed") fill = p.track;
    else if (facet === "change" && value === "removed") {
      fill = p.track;
      stroke = p.connector;
      dash = "6 6";
    } else if (
      facet === "severity" &&
      (value === "error" || value === "warning" || value === "info")
    ) {
      fill = p[`${value}-bg`];
      stroke = p[`${value}-line`];
    } else if (facet === "edge" && value === "handOffHint") {
      fill = p["info-card"];
      stroke = p["info-card-border"];
    } else if (facet === "edge") {
      line = true;
      // A Medienbruch and the lineage diagram's load without an interface are the warning line.
      const risk = value === "handover" || value === LINEAGE_LEGEND_WITHOUT_INTERFACE;
      stroke = risk ? p["warning-line"] : p.connector;
      if (risk) dash = "6 6";
    } else if (facet === "status" && value === "manual") {
      line = true;
      stroke = p["info-line"];
      dash = "6 6";
    }
    return { label: label(entry.label), fill, stroke, dash, line, hatch: false, width: 1 };
  });
  for (const bucket of graph.heatmap?.buckets ?? []) {
    const colorBy = graph.heatmap?.colorBy;
    let fill = p.surface;
    let stroke = p["border-control"];
    let width = 1;
    let dash = "";
    let hatch = false;
    const coloured = profileLook(bucket, p, tileColours);
    if (coloured !== undefined) {
      fill = coloured.fill;
      stroke = coloured.stroke;
      width = coloured.width;
    } else if (bucket.grade !== undefined) {
      // The samples follow the tiles (diagram-ui's legend uses `TILE_SURFACE` too).
      ({ fill, stroke, width } = propertyLook(bucket, p));
    } else if (
      (colorBy === "coverage" && bucket.value === "gap") ||
      (colorBy === "local" && bucket.value === "unsupported")
    ) {
      fill = p["info-card"];
      stroke = p["info-line"];
      width = 1.5;
      dash = "6 6";
      hatch = true;
    } else if (colorBy === "local" && (bucket.value === "some" || bucket.value === "all")) {
      stroke = p["local-border"];
      width = 1.5;
      dash = "6 6";
      if (bucket.value === "all") fill = p["local-bg"];
    } else if (colorBy === "coverage" && bucket.value === "overlap") {
      stroke = p["card-overlap-border"];
      width = 1.5;
    } else if (bucket.value === undefined && bucket.mixed !== true) fill = p["surface-subtle"];
    legend.push({ label: label(bucket.label), fill, stroke, dash, line: false, hatch, width });
  }
  // The landscape's property buckets, after the property's name (the canvas legend's
  // "Legende · <property>"): one tile sample per drawn value; a system colouring's kinds.
  const coloring = graph.propertyColoring;
  const rows = propertyLegendRows(coloring, colours);
  let heading: string | undefined;
  if (coloring !== undefined && rows.length > 0) {
    heading = label(coloring.label);
    for (const row of rows) {
      const look = paletteLook(row.colour, p) ?? propertyLook(row.facet, p);
      legend.push({
        label: label(row.facet.label),
        fill: look.fill,
        stroke: look.stroke,
        dash: "",
        line: false,
        hatch: false,
        width: look.width,
      });
    }
  }
  const firstProperty = heading === undefined ? -1 : legend.length - rows.length;
  for (const [index, entry] of legend.entries()) {
    if (index === firstProperty && heading !== undefined) {
      const shown = fitted(heading, width - 2 * PAD, 12);
      const w = textWidth(shown, 12, "semibold") + 16;
      if (x + w > width - PAD) {
        x = PAD;
        y += 24;
      }
      body += `<g data-legend-heading="">${text(shown, x, y, p.text, 12, 600)}</g>`;
      x += w;
    }
    const lines = wrap(entry.label, width - 2 * PAD - 28);
    const w = Math.min(width - 2 * PAD, textWidth(entry.label, 12, "regular") + 40);
    if (x + w > width - PAD) {
      x = PAD;
      y += 24;
    }
    body += `<g data-legend="">${entry.line ? `<path d="M${n(x)} ${n(y - 5)}h22" stroke="${entry.stroke}" stroke-width="1.5"${entry.dash === "" ? "" : ` stroke-dasharray="${entry.dash}"`}/>` : rect({ x, y: y - 13, width: 22, height: 14 }, entry.fill, entry.stroke, entry.width, entry.dash, 3)}${entry.hatch ? rect({ x, y: y - 13, width: 22, height: 14 }, "url(#c4v-hatch)", "none", 0, "", 3) : ""}${lines.map((line, i) => text(line, x + 28, y + i * 16, p["text-3"])).join("")}</g>`;
    if (lines.length > 1) {
      x = PAD;
      y += lines.length * 16 + 8;
    } else x += w;
  }
  return frame(body, width, y + 12, options.metadata, p);
}

/**
 * The process map (ADR-0043 §9, the approved design „Prozesslandkarte · Matrix“) as the canvas
 * draws it without a selection: one grid edge to edge, the value stream's name in the corner, the
 * stage heads as arrows, the management and support bands in grey with their processes as chips,
 * the department rows with their names in a tinted label column, the stage columns alternating
 * white and `surface-subtle` (a focused stage's column `accent-tint`), the cards with their names
 * on at most `PROCESS_CARD_LINES` lines and, where hints are drawn, the count of a card's hints as
 * a tag. Follow-up and hint lines are drawn for a selection only, so the picture has none. A
 * stage focus fades the other cards. „Einfärben nach“ (#402): a card or chip whose value has a
 * colour (`colours`, Standard's and the profile's) takes the palette's tint and border, its
 * title names the value; „ohne Status“ and „nicht angegeben“ stay white.
 */
function processMapSvg(
  graph: ViewGraph,
  p: Palette,
  label: LabelText,
  badges: (id: string) => readonly ViewBadge[],
  colours: Colours,
): string {
  const map = graph.processMap;
  const grid = map?.grid;
  if (map === undefined || grid === undefined || graph.layout === undefined) return "";
  const { width } = graph.layout;
  const groups = new Map(graph.groups.map((group) => [group.id, group]));
  const focus = map.stages.findIndex((stage) => groups.get(`group:${stage}`)?.emphasis === "focus");
  const line = (x1: number, y: number, x2: number, colour: string) =>
    `<path d="M${n(x1)} ${n(y)}H${n(x2)}" stroke="${colour}"/>`;
  let output = `<rect x="0" y="0" width="${n(width)}" height="${n(graph.layout.height)}" fill="${p.surface}"/>`;
  // The corner: the value stream drawn (the canvas's picker).
  const stream = map.valueStream === undefined ? "" : (map.refs[map.valueStream]?.name ?? "");
  output += text(
    fitted(stream, grid.labelWidth - 2 * PROCESS_MAP_LABEL_INSET, 13),
    PROCESS_MAP_LABEL_INSET,
    grid.stageTop + PROCESS_MAP_STAGE_HEIGHT / 2 + 4.5,
    p.text,
    13,
    600,
  );
  const bands = new Set(
    map.lanes
      .filter((lane) => lane.kind === "managementBand" || lane.kind === "supportBand")
      .map((lane) => lane.group),
  );
  for (const [index, lane] of map.lanes.entries()) {
    const group = groups.get(lane.group);
    const box = group?.layout;
    if (group === undefined || box === undefined) continue;
    const name = label(group.label);
    const before = map.lanes[index - 1];
    let row = `<g data-group="${xml(group.id)}"><title>${xml(name)}</title>`;
    if (lane.kind === "department" && lane.heading !== true) {
      // A titled row: the group's heading strip on top, its own swimlane below it.
      const head = lane.titled === true ? PROCESS_MAP_HEADING_HEIGHT : 0;
      const body = box.y + head;
      const bodyHeight = box.height - head;
      // The stage columns, every second one shaded, a focused stage's tinted.
      for (const [column, cell] of grid.columns.entries()) {
        const fill =
          column === focus ? p["accent-tint"] : column % 2 === 1 ? p["surface-subtle"] : undefined;
        if (fill !== undefined)
          row += `<rect x="${n(cell.x)}" y="${n(body)}" width="${n(cell.width)}" height="${n(bodyHeight)}" fill="${fill}"/>`;
      }
      // The lane's head: the label cell, tinted, a divider on its right.
      row += `<rect x="${n(box.x)}" y="${n(body)}" width="${n(grid.labelWidth)}" height="${n(bodyHeight)}" fill="${p["surface-subtle"]}"/><path d="M${n(box.x + grid.labelWidth)} ${n(body)}V${n(box.y + box.height)}" stroke="${p["border-control"]}"/>`;
      const groupStart = lane.depth === 0 || before?.kind !== "department";
      row += line(box.x, box.y, box.x + box.width, groupStart ? p["border-control"] : p.border);
      if (head > 0) {
        row += line(box.x, body, box.x + box.width, p.border);
        row += text(
          fitted(name, grid.labelWidth - PROCESS_MAP_LABEL_INSET - 8, PROCESS_MAP_LABEL_SIZE),
          box.x + PROCESS_MAP_LABEL_INSET,
          box.y + head / 2 + 4.5,
          p.text,
          PROCESS_MAP_LABEL_SIZE,
          600,
        );
      }
      const sub = lane.depth > 0 || head > 0;
      const indent = sub ? PROCESS_MAP_LABEL_INDENT : 0;
      const x = box.x + PROCESS_MAP_LABEL_INSET + indent;
      const room = Math.max(24, grid.labelWidth - (x - box.x) - 8);
      row += text(
        fitted(name, room, PROCESS_MAP_LABEL_SIZE, sub ? "regular" : "semibold"),
        x,
        body + PROCESS_MAP_LABEL_TOP + 13,
        sub ? p["text-2"] : p.text,
        PROCESS_MAP_LABEL_SIZE,
        sub ? 500 : 600,
      );
    } else {
      // A heading row (white), a band (grey), „Nicht zugeordnet“ (`surface-subtle`).
      const fill =
        lane.heading === true
          ? p.surface
          : lane.kind === "unplaced"
            ? p["surface-subtle"]
            : p["lane-capability"];
      row += `<rect x="${n(box.x)}" y="${n(box.y)}" width="${n(box.width)}" height="${n(box.height)}" fill="${fill}"/>`;
      row += line(box.x, box.y, box.x + box.width, p["border-control"]);
      const room = grid.labelWidth - PROCESS_MAP_LABEL_INSET - 8;
      const meta =
        lane.kind === "unplaced" ? label({ key: "views.processMap.unplacedMeta" }) : undefined;
      const middle = box.y + box.height / 2;
      row += text(
        fitted(name, room, PROCESS_MAP_LABEL_SIZE),
        box.x + PROCESS_MAP_LABEL_INSET,
        meta === undefined ? middle + 4.5 : middle - 2,
        lane.heading === true ? p.text : p["text-2"],
        PROCESS_MAP_LABEL_SIZE,
        600,
      );
      if (meta !== undefined)
        row += text(
          fitted(meta, room, PROCESS_MAP_META_SIZE, "regular"),
          box.x + PROCESS_MAP_LABEL_INSET,
          middle + 13,
          p["text-muted"],
          PROCESS_MAP_META_SIZE,
        );
      // A band without processes says so where its chips would stand.
      if (bands.has(lane.group) && !graph.nodes.some((node) => node.parent === lane.group))
        row += text(
          label({ key: "views.processMap.emptyBand" }),
          (grid.columns[0]?.x ?? grid.labelWidth) + 10,
          middle + 4.5,
          p["text-muted"],
          PROCESS_MAP_META_SIZE,
        );
    }
    output += `${row}</g>`;
  }
  const last = map.lanes.at(-1);
  const bottom = last === undefined ? undefined : groups.get(last.group)?.layout;
  if (bottom !== undefined)
    output += line(0, bottom.y + bottom.height - 0.5, width, p["border-control"]);
  for (const [index, stage] of map.stages.entries()) {
    const group = groups.get(`group:${stage}`);
    const box = group?.layout;
    const cell = grid.columns[index];
    if (group === undefined || box === undefined || cell === undefined) continue;
    // The arrow: its notch over the point of the one before, its point into the next column.
    const left = index > 0 ? cell.x - 2 : cell.x + PROCESS_MAP_STAGE_POINT;
    const next = grid.columns[index + 1];
    const right = next === undefined ? cell.x + cell.width - 8 : next.x + PROCESS_MAP_STAGE_POINT;
    const top = box.y + grid.stageTop;
    const mid = top + PROCESS_MAP_STAGE_HEIGHT / 2;
    const end = top + PROCESS_MAP_STAGE_HEIGHT;
    const focused = index === focus;
    const shape = `<path d="M${n(left)} ${n(top)}H${n(right - 10)}L${n(right)} ${n(mid)}L${n(right - 10)} ${n(end)}H${n(left)}L${n(left + 10)} ${n(mid)}Z" fill="${focused ? p["accent-fill"] : p.track}"/>`;
    const name = label(group.label);
    output += `<g data-group="${xml(group.id)}"${group.emphasis === "context" ? ' opacity="0.42"' : ""}><title>${xml(name)}</title>${shape}${text(fitted(name, right - left - 30, 12.5), left + 20, mid + 4.5, focused ? p["on-accent"] : p["text-2"], 12.5, 600)}${badgeRow(badges(group.id), left + 14, top - 14, p, label)}</g>`;
  }
  const hintCounts = new Map<string, number>();
  for (const edge of graph.edges)
    if (edge.kind === "handOffHint")
      hintCounts.set(edge.source, (hintCounts.get(edge.source) ?? 0) + 1);
  for (const node of graph.nodes) {
    const box = node.layout;
    if (box === undefined) throw new Error("Export requires every node to be laid out");
    const faded = node.emphasis === "context" ? ' opacity="0.42"' : "";
    const facet = node.propertyFacet;
    const look = facet === undefined ? undefined : profileLook(facet, p, colours);
    const title = facet === undefined ? node.label : `${node.label} · ${label(facet.label)}`;
    let card = `<g data-node="${xml(node.id)}"${faded}${look === undefined ? "" : ` data-palette="${xml(facet?.value ?? "")}"`}><title>${xml(title)}</title>`;
    if (bands.has(node.parent ?? "")) {
      // A band's process: a chip, its name on one line.
      card += rect(box, look?.fill ?? p.surface, look?.stroke ?? p["border-control"], 1);
      card += text(
        fitted(node.label, box.width - 2 * PROCESS_CHIP_PADDING_X, PROCESS_CHIP_SIZE),
        box.x + PROCESS_CHIP_PADDING_X,
        box.y + box.height / 2 + 4.5,
        p.text,
        PROCESS_CHIP_SIZE,
        500,
      );
    } else {
      const room = box.width - 2 * PROCESS_CARD_PADDING_X;
      const rows = processCardRows(node.label, room);
      const shown = rows.slice(0, PROCESS_CARD_LINES - 1);
      const rest = rows.slice(PROCESS_CARD_LINES - 1).join(" ");
      const lines = [...shown, ...(rest === "" ? [] : [rest])].map((value) =>
        fitted(value, room, PROCESS_CARD_SIZE),
      );
      card += rect(
        box,
        look?.fill ?? p.surface,
        // A finding's or the focus's border keeps its priority over the colouring's.
        look === undefined || node.severity !== undefined || node.emphasis === "focus"
          ? border(node, p)
          : look.stroke,
        node.severity !== undefined || node.emphasis === "focus" ? 1.5 : 1,
      );
      const first = box.y + (box.height - lines.length * PROCESS_CARD_LINE_HEIGHT) / 2 + 11;
      for (const [row, value] of lines.entries())
        card += text(
          value,
          box.x + PROCESS_CARD_PADDING_X,
          first + row * PROCESS_CARD_LINE_HEIGHT,
          p.text,
          PROCESS_CARD_SIZE,
          600,
        );
    }
    const hints = hintCounts.get(node.id) ?? 0;
    if (hints > 0) {
      const tag = label({ key: "views.processMap.hintCount", params: { count: hints } });
      const tagWidth = textWidth(tag, 11) + 12;
      const x = box.x + box.width - 6 - tagWidth;
      card += `<g data-hint-count="${hints}">${rect({ x, y: box.y - 8, width: tagWidth, height: 16 }, p.surface, p["info-card-border"], 1, "", 4)}${text(tag, x + 6, box.y + 4, p["info-text"], 11, 600)}</g>`;
    }
    card += badgeRow(badges(node.id), box.x + 8, box.y - 10, p, label);
    output += `${card}</g>`;
  }
  return output;
}

/** Standalone picture of current table rows, with wrapped text and an unabridged footer. */
export function renderTableSvg(options: TableSvgOptions): SvgExport {
  const p = exportPalette(options.theme ?? "light", options.accent);
  const rows = options.rows;
  const columns = Math.max(1, ...rows.map((r) => r.length));
  const widths = Array.from({ length: columns }, (_, c) =>
    Math.min(
      280,
      Math.max(
        110,
        ...rows.map((r, i) => textWidth(r[c] ?? "", 12, i === 0 ? "semibold" : "regular") + 24),
      ),
    ),
  );
  const width = Math.max(640, widths.reduce((a, b) => a + b, 0) + 2 * PAD);
  let y = 60;
  let body = "";
  for (const [index, row] of rows.entries()) {
    const lines = widths.map((w, c) =>
      wrap(row[c] ?? "", w - 20, 12, index === 0 ? "semibold" : "regular"),
    );
    const height = Math.max(1, ...lines.map((v) => v.length)) * 17 + 16;
    let x = PAD;
    for (const [c, w] of widths.entries()) {
      body += rect(
        { x, y, width: w, height },
        index === 0 ? p.track : p.surface,
        p.border,
        1,
        "",
        0,
      );
      body +=
        lines[c]
          ?.map((line, i) =>
            text(
              line,
              x + 10,
              y + 21 + i * 17,
              index === 0 ? p["text-2"] : p.text,
              12,
              index === 0 ? 600 : 400,
            ),
          )
          .join("") ?? "";
      x += w;
    }
    y += height;
  }
  for (const entry of options.legend ?? []) {
    const lines = wrap(entry, width - 2 * PAD);
    body += lines.map((line, i) => text(line, PAD, y + 24 + i * 16, p["text-3"])).join("");
    y += lines.length * 16 + 8;
  }
  return frame(body, width, y + 12, options.metadata, p);
}
