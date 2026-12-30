import { hexColour, isSameColour } from "../document/colour";
import { drawsEffect } from "../document/effects";
import { parsePart } from "../document/office";
import type { LostCode } from "../document/page";
import { type LinkTarget, withoutSignIn } from "../link-target";
import { OFFICE_RELATIONSHIPS_NAMESPACES } from "../ooxml";
import { scriptOf } from "../scripts";
import type { Block, Inline, Paragraph } from "../word/blocks";
import { isCut } from "../word/body";
import {
  type Box,
  type Cover,
  coverOf,
  type Form,
  onSlide,
  type Turn,
  UNTURNED,
  VEIL,
} from "./covers";

// The shapes of a slide, a layout or a page of notes, in the order of the file, each with its place on the slide.

export const NAMESPACES = {
  ...OFFICE_RELATIONSHIPS_NAMESPACES,
  "http://schemas.openxmlformats.org/presentationml/2006/main": "p",
  "http://purl.oclc.org/ooxml/presentationml/main": "p",
  "http://schemas.openxmlformats.org/drawingml/2006/main": "a",
  "http://purl.oclc.org/ooxml/drawingml/main": "a",
  "http://schemas.openxmlformats.org/drawingml/2006/chart": "c",
  "http://purl.oclc.org/ooxml/drawingml/chart": "c",
  "http://schemas.microsoft.com/office/drawing/2014/chartex": "cx",
  "http://schemas.openxmlformats.org/drawingml/2006/diagram": "dgm",
  "http://purl.oclc.org/ooxml/drawingml/diagram": "dgm",
  "http://schemas.openxmlformats.org/officeDocument/2006/math": "m",
  "http://purl.oclc.org/ooxml/officeDocument/math": "m",
  "http://schemas.openxmlformats.org/markup-compatibility/2006": "mc",
  "http://schemas.microsoft.com/office/powerpoint/2010/main": "p14",
} as const;

/** Left, top, right and bottom, in the units of the slide. */
export type Place = readonly [number, number, number, number];

export interface ShapePicture {
  readonly id: string;
  readonly alt: string;
  /** The slide shows a part of it, and the file holds all of it. */
  readonly isCropped: boolean;
}

export interface Shape {
  /** What it is on the slide (`title`, `body`, `sldNum`), when it fills a place of the layout. */
  readonly role: string | undefined;
  readonly index: string | undefined;
  /** `undefined`: the layout says where it stands. */
  readonly place: Place | undefined;
  /** Its four corners where the slide shows them, turned as it is. */
  readonly box: Box | undefined;
  /** What it hides of all that was drawn before it; `undefined`: the layout says it. */
  readonly cover: Cover | undefined;
  readonly form: Form;
  /** The one colour it is filled with, 0xRRGGBB; `undefined`: none, several, or one nobody can say. */
  readonly paint: number | undefined;
  /** The colours that are set for its texts, as far as nothing else makes them visible. */
  readonly inks: ReadonlySet<number>;
  /** A text of it has the colour that is set for what it stands on: a marker, or its cell of a table. */
  readonly isFaint: boolean;
  /** How thick its outline is, or the line it is, in the units of the slide; 0: none, a veil, or as thin as nobody says. */
  readonly stroke: number;
  /** The numbers an animation calls it by: its own and those of its groups. */
  readonly ids: readonly string[];
  /** Drawn in space or with its text at an angle: its corners do not say what it hides or shows. */
  readonly isAskew: boolean;
  readonly print: Print;
  readonly blocks: readonly Block[];
  /** The relationship of its picture, and the text that stands for it. */
  readonly picture: ShapePicture | undefined;
  /** Switched off by the author: nobody who sees the slide sees it. */
  readonly isHidden: boolean;
  readonly lost: readonly LostCode[];
}

/** What says how much room a text takes. */
export interface Print {
  /** The largest letters, in points; `undefined`: the layout says it. */
  readonly size: number | undefined;
  /** By how much PowerPoint has shrunk them to fit. */
  readonly scale: number;
  readonly wraps: boolean;
  /** The lines run from top to bottom. */
  readonly isUpright: boolean;
  /** The rows of its tables together, in the units of the slide. */
  readonly rows: number;
}

/** Answers the colour behind a name such as `bg1`; `asBackground`: when the theme's first fill for backgrounds is that colour and nothing else. */
export type Scheme = (name: string, asBackground?: boolean) => number | undefined;

export interface ShapesOptions {
  /** Where a relationship leads, when a browser may open it: the same object for the same one. */
  readonly link: (id: string) => LinkTarget | undefined;
  /** The text of a link stays without its address. */
  readonly withoutLinks?: boolean;
  /** Levels of the body, from 0, whose lines the master shows without a sign in front. */
  readonly plainLevels?: ReadonlySet<number>;
  /** The colour behind a name such as `bg1`, by the master and its theme; `undefined`: nobody can say it. */
  readonly scheme?: Scheme;
}

interface Bullet {
  readonly kind: "none" | "sign" | "number";
  readonly start: number;
}

interface OpenShape {
  role: string | undefined;
  index: string | undefined;
  place: Place | undefined;
  box: Box | undefined;
  cover: Cover | undefined;
  form: Form;
  paint: number | undefined;
  readonly inks: Set<number>;
  isFaint: boolean;
  stroke: number;
  readonly ids: string[];
  isAskew: boolean;
  print: Print;
  blocks: Block[];
  picture: ShapePicture | undefined;
  alt: string;
  isHidden: boolean;
  lost: LostCode[];
  /** The last number of its lists by level. */
  readonly numbers: (number | undefined)[];
}

interface OpenParagraph {
  inlines: Inline[];
  level: number;
  bullet: Bullet | undefined;
}

interface OpenRun {
  bold: boolean;
  italic: boolean;
  link: LinkTarget | undefined;
  struck: boolean;
  shift: "raised" | "lowered" | undefined;
  /** The colour set for it, and that of a marker behind it. */
  ink: number | undefined;
  marker: number | undefined;
  /** An outline, a shadow or the like shows it whatever its colour. */
  hasEffect: boolean;
}

const PLAIN: OpenRun = {
  ...{ bold: false, italic: false, link: undefined, struck: false, shift: undefined },
  ...{ ink: undefined, marker: undefined, hasEffect: false },
};

/** From the units inside a group to those of the slide. */
interface Group {
  off?: readonly [number, number];
  ext?: readonly [number, number];
  childOff?: readonly [number, number];
  childExt?: readonly [number, number];
  turn?: Turn;
  id?: string;
  isHidden?: boolean;
  cover?: Cover;
}

/** The fill of a shape while it is read: how much it lets through, in percent. */
interface OpenFill {
  readonly name: string;
  readonly depth: number;
  colours: number;
  readonly alphas: number[];
  /** Its colour, as long as nothing changes it. */
  paint: number | undefined;
}

interface OpenTable {
  /** The colours set for the texts of the cell that is read. */
  inks: Set<number>;
  readonly rows: Block[][][];
  row: Block[][];
  cell: Paragraph[];
  span: number;
  merged: "above" | "left" | undefined;
}

const SHAPES: ReadonlySet<string> = new Set([
  ...["p:sp", "p:pic", "p:graphicFrame", "p:cxnSp"],
  // Drawn with a pen.
  "p:contentPart",
]);
/** What a table, a chart or a pen covers the file does not say. */
const UNCERTAIN: ReadonlySet<string> = new Set(["p:graphicFrame", "p:contentPart"]);
const FILLS: ReadonlySet<string> = new Set(
  ["noFill", "solidFill", "gradFill", "pattFill", "blipFill", "grpFill"].map((one) => `a:${one}`),
);
/** What makes another colour of one. */
const MODIFIERS =
  /^a:(?:tint|shade|comp|inv|gray|gamma|invGamma|(?:lum|sat|hue|red|green|blue)(?:Mod|Off)?)$/;
export const COLOURS = /^a:(?:srgb|scheme|sys|prst|scrgb|hsl)Clr$/;
/** The body of a slide is a list unless something says otherwise. */
const LISTS: ReadonlySet<string> = new Set(["body", "obj"]);
const MAX_LEVEL = 8;
/** A row of a table that asks for more columns is no table anybody reads. */
const MAX_COLUMNS = 200;
const FORMS: ReadonlyMap<string, Form> = new Map([
  ["rect", "rectangle"],
  ["roundRect", "rounded"],
  ["ellipse", "ellipse"],
  ["line", "line"],
  ["straightConnector1", "line"],
]);
const TRUE = new Set(["1", "true", "on"]);

/** What an outline is drawn with. */
const LINES: ReadonlySet<string> = new Set(["a:solidFill", "a:gradFill", "a:pattFill"]);
/** The first of the fills a theme has for backgrounds. */
const FIRST_BACKGROUND = "1001";

/** "50000" and "50%" are the same. */
const percent = (value: string | undefined): number =>
  value === undefined ? 0 : value.endsWith("%") ? Number.parseFloat(value) : Number(value) / 1000;

const isVeil = (name: string, attrs: () => Readonly<Record<string, string>>): boolean =>
  name === "a:alpha" && percent(attrs().val) < VEIL;

const pair = (x: string | undefined, y: string | undefined): readonly [number, number] => [
  Number(x) || 0,
  Number(y) || 0,
];

/** Reads the shapes of `part`; `hidden`: the slide is not shown. */
export function readShapes(
  xml: string,
  part: string,
  { link, withoutLinks = false, plainLevels = new Set(), scheme }: ShapesOptions,
): {
  readonly shapes: Shape[];
  readonly hidden: boolean;
  /** Whether what stands on its layout is seen on it. */
  readonly showsLayout: boolean;
  /** What comes, goes or moves during the show. */
  readonly moving: ReadonlySet<string>;
  /** The colour of the slide itself. `undefined`: it says none, so its layout or master does; `null`: nobody can say it. */
  readonly background: number | null | undefined;
} {
  const shapes: Shape[] = [];
  const open: OpenShape[] = [];
  const groups: Group[] = [];
  const tables: OpenTable[] = [];
  /** Where the texts of links lead. */
  const targets = new Map<Inline, LinkTarget>();
  let hidden = false;
  let showsLayout = true;
  let paragraph: OpenParagraph | undefined;
  let run: OpenRun | undefined;
  let inParagraphProperties = false;
  let inText = false;
  /** How many elements are open below the one that is passed over. */
  let skipped = 0;
  const path: string[] = [];
  const moving = new Set<string>();
  let turn: Turn = UNTURNED;
  let fill: OpenFill | undefined;
  let background: number | null | undefined;
  /** How thick the outline of the shape is, and whether it says that it has none. */
  let thick = 0;
  let isBare = false;
  const inOutline = () => {
    const at = path.lastIndexOf("a:ln");
    return at > 0 && path[at - 1] === "p:spPr";
  };
  /** What a colour is set for: the letters of a text, the marker behind them, a cell of a table, or the slide. */
  let place: "ink" | "marker" | "cell" | "slide" | undefined;
  /** How many elements were open when that colour began. */
  let depth = 0;
  let isPlainBackground = false;
  let found: number | undefined;
  const colourNamed = (name: string, attrs: () => Readonly<Record<string, string>>) =>
    name === "a:srgbClr"
      ? hexColour(attrs().val)
      : name === "a:sysClr"
        ? hexColour(attrs().lastClr)
        : name === "a:schemeClr"
          ? scheme?.(attrs().val ?? "")
          : undefined;
  /** Takes a colour that is set where it counts for {@link isSameColour}; whatever changes it makes it one nobody can say. */
  const openColour = (name: string, attrs: () => Readonly<Record<string, string>>) => {
    if (depth > 0) {
      if (COLOURS.test(name) && path.length === depth + 1) found = colourNamed(name, attrs);
      else found = undefined;
      return;
    }
    const [parent, above] = [path.at(-2), path.at(-3)];
    if (name === "a:solidFill" && parent === "a:rPr") place = "ink";
    else if (name === "a:highlight" && parent === "a:rPr") place = "marker";
    else if (name === "a:solidFill" && parent === "a:tcPr") place = "cell";
    else if (name === "a:solidFill" && parent === "p:bgPr") place = "slide";
    else if (name === "p:bg") background = null;
    else if (name === "p:bgRef") isPlainBackground = attrs().idx === FIRST_BACKGROUND;
    else if (parent === "p:bgRef" && isPlainBackground && name === "a:schemeClr")
      background = scheme?.(attrs().val ?? "", true) ?? null;
    else if (above === "a:rPr" && run !== undefined)
      run.hasEffect ||=
        (parent === "a:effectLst" && drawsEffect(name.slice(2), (key) => attrs()[key])) ||
        (parent === "a:ln" && LINES.has(name));
    if (place !== undefined) [depth, found] = [path.length, undefined];
  };
  const closeColour = () => {
    if (depth === 0 || path.length !== depth) return;
    if (place === "ink" && run !== undefined) run.ink = found;
    else if (place === "marker" && run !== undefined) run.marker = found;
    else if (place === "slide") background = found ?? null;
    else if (place === "cell") {
      const [shape, inks] = [open.at(-1), tables.at(-1)?.inks ?? new Set<number>()];
      if (shape !== undefined && [...inks].some((ink) => isSameColour(ink, found)))
        shape.isFaint = true;
    }
    [place, depth] = [undefined, 0];
  };

  const endFill = () => {
    if (fill === undefined) return;
    const { name, colours, alphas, paint } = fill;
    fill = undefined;
    const shape = open.at(-1);
    const group = groups.at(-1);
    const cover =
      name === "a:grpFill"
        ? (groups.findLast((one) => one.cover !== undefined)?.cover ?? "nothing")
        : coverOf(name, colours, alphas);
    if (shape === undefined) {
      if (group !== undefined && name !== "a:grpFill") group.cover = cover;
    } else if (path.at(-2) === "p:pic" || path.at(-3) === "p:pic") {
      // What a picture lets through its own fill may close.
      if (shape.cover !== "all" && cover !== "nothing") shape.cover = cover;
    } else if (shape.cover === undefined) {
      shape.cover = cover;
      if (name === "a:solidFill" && cover === "all") shape.paint = paint;
    }
  };

  const placeOf = (off: readonly [number, number], ext: readonly [number, number]): Place => {
    let [x0, y0, x1, y1] = [off[0], off[1], off[0] + ext[0], off[1] + ext[1]];
    for (const { off: at, ext: size, childOff, childExt } of [...groups].reverse()) {
      if (!at || !size || !childOff || !childExt) continue;
      const wide = childExt[0] === 0 ? 1 : size[0] / childExt[0];
      const high = childExt[1] === 0 ? 1 : size[1] / childExt[1];
      [x0, x1] = [x0, x1].map((x) => at[0] + (x - childOff[0]) * wide) as [number, number];
      [y0, y1] = [y0, y1].map((y) => at[1] + (y - childOff[1]) * high) as [number, number];
    }
    return [x0, y0, x1, y1];
  };
  let off: readonly [number, number] | undefined;

  const enlarge = (size: string | undefined) => {
    const shape = open.at(-1);
    if (shape === undefined || size === undefined) return;
    const { print } = shape;
    shape.print = { ...print, size: Math.max(print.size ?? 0, (Number(size) || 0) / 100) };
  };

  const endParagraph = () => {
    const shape = open.at(-1);
    if (paragraph === undefined || shape === undefined) return;
    const { level, bullet } = paragraph;
    const inlines = withoutSignIns(paragraph.inlines, targets);
    paragraph = undefined;
    const isEmpty = !inlines.some((one) => one.kind === "text" && one.text.trim() !== "");
    const table = tables.at(-1);
    const plain = { kind: "paragraph", inlines, heading: 0, quote: false } as const;
    if (table !== undefined) {
      if (!isEmpty) table.cell.push(plain);
      return;
    }
    if (isEmpty) return;
    const kind =
      bullet?.kind ??
      (LISTS.has(shape.role ?? "") && !plainLevels.has(level) ? "inherited" : "none");
    if (kind === "none") {
      shape.blocks.push(plain);
      return;
    }
    const number =
      kind === "number" ? (shape.numbers[level] ?? (bullet?.start ?? 1) - 1) + 1 : undefined;
    // What stands deeper begins anew below the next one.
    shape.numbers.length = level;
    shape.numbers[level] = number;
    const list = `${shapes.length}.${open.length}`;
    shape.blocks.push({ ...plain, list: { list, level, number, plain: true } });
  };

  parsePart(xml, part, NAMESPACES, {
    open(name, attrs) {
      if (skipped > 0) {
        skipped++;
        return;
      }
      const shape = open.at(-1);
      const parent = path.at(-1);
      path.push(name);
      openColour(name, attrs);
      if (fill === undefined) {
        const isFill =
          (FILLS.has(name) && (parent === "p:spPr" || parent === "p:grpSpPr")) ||
          (name === "p:blipFill" && parent === "p:pic") ||
          (name === "a:fillRef" &&
            parent === "p:style" &&
            !/^(?:0|1000)$/.test(attrs().idx ?? "0"));
        if (isFill) fill = { name, depth: path.length, colours: 0, alphas: [], paint: undefined };
      } else if (COLOURS.test(name)) {
        fill.colours++;
        fill.paint = colourNamed(name, attrs);
      } else if (MODIFIERS.test(name)) fill.paint = undefined;
      else if (name === "a:alpha" || name === "a:alphaMod") fill.alphas.push(percent(attrs().val));
      else if (name === "a:alphaOff") fill.alphas.push(0);
      else if (name === "a:alphaModFix") fill.alphas.push(percent(attrs().amt ?? "100%"));
      if (shape !== undefined && inOutline()) {
        if (name === "a:ln") thick = Number(attrs().w) || 0;
        else if (name === "a:noFill") isBare = true;
        else if (LINES.has(name)) shape.stroke = thick;
        // Everybody sees what is below it.
        else if (isVeil(name, attrs)) shape.stroke = 0;
      }
      // A line that names no colour has that of its style, if it has one.
      if (name === "a:lnRef" && shape !== undefined && attrs().idx !== "0" && !isBare)
        shape.stroke ||= thick;
      if (SHAPES.has(name)) {
        [thick, isBare] = [0, false];
        // A drawing between two shapes says something no text here says.
        open.push({
          ...{
            role: undefined,
            index: undefined,
            place: undefined,
            box: undefined,
            blocks: [],
            picture: undefined,
          },
          ...{ alt: "", numbers: [], form: "rectangle", stroke: 0, isAskew: false },
          ...{ paint: undefined, inks: new Set(), isFaint: false },
          isHidden: shape?.isHidden ?? groups.some((one) => one.isHidden),
          ids: groups.flatMap(({ id }) => id ?? []),
          print: { size: undefined, scale: 1, wraps: true, isUpright: false, rows: 0 },
          cover:
            name === "p:sp" && TRUE.has(attrs().useBgFill ?? "")
              ? "all"
              : UNCERTAIN.has(name)
                ? "something"
                : undefined,
          lost: name === "p:cxnSp" || name === "p:contentPart" ? ["drawing"] : [],
        });
        return;
      }
      switch (name) {
        case "mc:Fallback":
          // The newer form was read already.
          skipped = 1;
          return;
        case "m:oMath":
        case "m:oMathPara":
          shape?.lost.push("formula");
          skipped = 1;
          return;
        case "p:sld":
          hidden = attrs().show !== undefined && !TRUE.has(attrs().show as string);
          showsLayout =
            attrs().showMasterSp === undefined || TRUE.has(attrs().showMasterSp as string);
          return;
        case "p:grpSp":
          groups.push({ isHidden: groups.at(-1)?.isHidden });
          return;
        case "p:cNvPr":
          if (shape === undefined) {
            const group = groups.at(-1);
            if (group !== undefined) {
              group.id = attrs().id;
              group.isHidden ||= TRUE.has(attrs().hidden ?? "");
            }
            return;
          }
          shape.ids.push(attrs().id ?? "");
          shape.alt = attrs().descr ?? "";
          shape.isHidden ||= TRUE.has(attrs().hidden ?? "");
          return;
        case "p:ph":
          if (shape === undefined) return;
          // Without a type it is what the layout has under this number, which is the body nearly always.
          shape.role = attrs().type ?? "body";
          shape.index = attrs().idx;
          return;
        case "p:spTgt":
          moving.add(attrs().spid ?? "");
          return;
        case "a:prstGeom":
          if (shape !== undefined && parent === "p:spPr")
            shape.form = FORMS.get(attrs().prst ?? "") ?? "other";
          return;
        case "a:custGeom":
          if (shape !== undefined && parent === "p:spPr") shape.form = "other";
          return;
        case "a:camera":
          if (shape !== undefined) shape.isAskew ||= attrs().prst !== "orthographicFront";
          return;
        case "a:bodyPr": {
          if (shape === undefined) return;
          const { rot, vert, wrap } = attrs();
          shape.isAskew ||= (Number(rot) || 0) !== 0;
          const isUpright = vert !== undefined && vert !== "horz";
          shape.print = { ...shape.print, isUpright, wraps: wrap !== "none" };
          return;
        }
        case "a:normAutofit":
          if (shape !== undefined && attrs().fontScale !== undefined)
            shape.print = { ...shape.print, scale: percent(attrs().fontScale) / 100 };
          return;
        case "a:xfrm":
        case "p:xfrm":
        case "p14:xfrm": {
          const { rot, flipH, flipV } = attrs();
          turn = {
            degrees: (Number(rot) || 0) / 60_000,
            ...{ flipsX: TRUE.has(flipH ?? ""), flipsY: TRUE.has(flipV ?? "") },
          };
          if (shape === undefined && groups.length > 0) (groups.at(-1) as Group).turn = turn;
          return;
        }
        case "a:off":
          off = pair(attrs().x, attrs().y);
          if (shape === undefined && groups.length > 0) (groups.at(-1) as Group).off = off;
          return;
        case "a:ext": {
          const { cx, cy } = attrs();
          if (cx === undefined) return;
          const ext = pair(cx, cy);
          if (shape === undefined) {
            if (groups.length > 0) (groups.at(-1) as Group).ext = ext;
          } else if (off !== undefined) {
            shape.place ??= placeOf(off, ext);
            shape.box ??= onSlide(off, ext, turn, groups);
          }
          return;
        }
        case "a:chOff":
          if (groups.length > 0) (groups.at(-1) as Group).childOff = pair(attrs().x, attrs().y);
          return;
        case "a:chExt":
          if (groups.length > 0) (groups.at(-1) as Group).childExt = pair(attrs().cx, attrs().cy);
          return;
        case "c:chart":
        case "cx:chart":
          shape?.lost.push("chart");
          return;
        case "dgm:relIds":
          shape?.lost.push("drawing");
          return;
        case "p:oleObj":
        case "a:videoFile":
        case "a:audioFile":
          shape?.lost.push("embedded-file");
          return;
        case "a:blip": {
          const id = attrs()["r:embed"] ?? attrs()["r:link"];
          if (shape !== undefined && id !== undefined)
            shape.picture ??= { id, alt: shape.alt, isCropped: false };
          return;
        }
        case "a:srcRect": {
          const cut = attrs();
          if (shape?.picture !== undefined && [cut.l, cut.t, cut.r, cut.b].some(isCut))
            shape.picture = { ...shape.picture, isCropped: true };
          return;
        }
        case "a:tbl":
          tables.push({
            ...{ rows: [], row: [], cell: [], span: 1, merged: undefined },
            inks: new Set(),
          });
          return;
        case "a:tr":
          if (tables.length > 0) (tables.at(-1) as OpenTable).row = [];
          if (shape !== undefined)
            shape.print = { ...shape.print, rows: shape.print.rows + (Number(attrs().h) || 0) };
          return;
        case "a:tc": {
          const table = tables.at(-1);
          if (table === undefined) return;
          const { gridSpan, hMerge, vMerge } = attrs();
          table.cell = [];
          table.inks = new Set();
          table.span = Math.min(MAX_COLUMNS, Math.max(1, Number(gridSpan) || 1));
          table.merged = TRUE.has(vMerge ?? "")
            ? "above"
            : TRUE.has(hMerge ?? "")
              ? "left"
              : undefined;
          return;
        }
        case "a:p":
          paragraph = { inlines: [], level: 0, bullet: undefined };
          return;
        case "a:pPr":
          inParagraphProperties = true;
          if (paragraph !== undefined)
            paragraph.level = Math.min(MAX_LEVEL, Math.max(0, Number(attrs().lvl) || 0));
          return;
        case "a:buNone":
        case "a:buChar":
        case "a:buBlip":
        case "a:buAutoNum":
          if (!inParagraphProperties || paragraph === undefined) return;
          paragraph.bullet = {
            kind: name === "a:buNone" ? "none" : name === "a:buAutoNum" ? "number" : "sign",
            start: Math.min(1_000_000, Math.max(1, Number(attrs().startAt) || 1)),
          };
          return;
        case "a:fld":
          // Its own number and today's day belong to whoever shows the slide.
          if (/^(?:slidenum|datetime)/.test(attrs().type ?? "")) skipped = 1;
          else run = { ...PLAIN };
          return;
        case "a:r":
          run = { ...PLAIN };
          return;
        case "a:rPr": {
          if (run === undefined) return;
          const { b, i, strike, baseline } = attrs();
          const by = Number.parseInt(baseline ?? "0", 10);
          run.shift = by > 0 ? "raised" : by < 0 ? "lowered" : undefined;
          run.bold = TRUE.has(b ?? "");
          run.italic = TRUE.has(i ?? "");
          run.struck = strike !== undefined && strike !== "noStrike";
          enlarge(attrs().sz);
          return;
        }
        case "a:defRPr":
          enlarge(attrs().sz);
          return;
        case "a:hlinkClick": {
          const id = attrs()["r:id"];
          if (run !== undefined && id !== undefined && id !== "") run.link = link(id);
          return;
        }
        case "a:br":
          paragraph?.inlines.push({ kind: "break" });
          return;
        case "a:t":
          inText = true;
      }
    },
    text(value) {
      if (skipped > 0 || !inText || paragraph === undefined || run === undefined) return;
      const { bold, italic, link: target, struck, shift } = run;
      if (run.ink !== undefined && !run.hasEffect && value.trim() !== "") {
        const shape = open.at(-1);
        if (run.marker === undefined) (tables.at(-1)?.inks ?? shape?.inks)?.add(run.ink);
        else if (shape !== undefined) shape.isFaint ||= isSameColour(run.ink, run.marker);
      }
      if (struck) open.at(-1)?.lost.push("strikethrough");
      const inline: Inline = {
        ...{ kind: "text", bold, italic },
        text: shift === undefined ? value : scriptOf(value, shift === "raised"),
        ...(target === undefined || withoutLinks ? {} : { link: target.address }),
      };
      if (target !== undefined) targets.set(inline, target);
      paragraph.inlines.push(inline);
    },
    close(name) {
      if (skipped > 0) {
        skipped--;
        if (skipped === 0) path.pop();
        return;
      }
      if (fill !== undefined && fill.depth === path.length) endFill();
      closeColour();
      path.pop();
      if (SHAPES.has(name)) {
        const shape = open.pop();
        off = undefined;
        if (shape === undefined) return;
        const { alt: _alt, numbers: _numbers, ...rest } = shape;
        const outer = open.at(-1);
        // The picture of an embedded file stands in its frame.
        if (outer !== undefined) outer.picture ??= shape.picture;
        else shapes.push(rest);
        return;
      }
      if (name === "a:t") inText = false;
      else if (name === "a:r" || name === "a:fld") run = undefined;
      else if (name === "a:pPr") inParagraphProperties = false;
      else if (name === "a:p") endParagraph();
      else if (name === "p:grpSp") groups.pop();
      else if (name === "a:tc") {
        const table = tables.at(-1);
        if (table === undefined) return;
        const { row, rows, merged, span, cell } = table;
        // A merged cell repeats its value, to the right and downwards.
        if (merged === "above") row.push(rows.at(-1)?.[row.length] ?? []);
        else if (merged === undefined)
          for (let at = 0; at < span && row.length < MAX_COLUMNS; at++) row.push(cell);
      } else if (name === "a:tr") {
        const table = tables.at(-1);
        if (table !== undefined) table.rows.push(table.row);
      } else if (name === "a:tbl") {
        const table = tables.pop();
        if (table !== undefined && table.rows.length > 0)
          open.at(-1)?.blocks.push({ kind: "table", rows: table.rows });
      }
    },
  });
  return { shapes, hidden, showsLayout, moving, background };
}

/** Takes the password out of each link that shows its own address. One link may be several texts, and the password may run over them. */
function withoutSignIns(
  inlines: readonly Inline[],
  targets: ReadonlyMap<Inline, LinkTarget>,
): Inline[] {
  const clean: Inline[] = [];
  for (let at = 0; at < inlines.length; ) {
    const target = targets.get(inlines[at] as Inline);
    let end = at + 1;
    while (target !== undefined && targets.get(inlines[end] as Inline) === target) end++;
    const own = inlines.slice(at, end);
    clean.push(
      ...(target === undefined
        ? own
        : withoutSignIn(
            own.filter((one) => one.kind === "text"),
            target,
          )),
    );
    at = end;
  }
  return clean;
}

/** The levels of the body the master shows without a sign in front, from 0. */
export function plainLevelsOf(xml: string, part: string): Set<number> {
  const plain = new Set<number>();
  let isBody = false;
  let level: number | undefined;
  parsePart(xml, part, NAMESPACES, {
    open(name) {
      if (name === "p:bodyStyle") isBody = true;
      const found = /^a:lvl([1-9])pPr$/.exec(name)?.[1];
      if (found !== undefined) level = Number(found) - 1;
      if (isBody && level !== undefined && name === "a:buNone") plain.add(level);
    },
    close(name) {
      if (name === "p:bodyStyle") isBody = false;
      if (/^a:lvl[1-9]pPr$/.test(name)) level = undefined;
    },
  });
  return plain;
}

/** The slides of a presentation in the order they are shown, and its size. */
export function readShow(
  xml: string,
  part: string,
): { readonly slides: string[]; readonly size: readonly [number, number] } {
  const slides: string[] = [];
  let size: readonly [number, number] = [0, 0];
  parsePart(xml, part, NAMESPACES, {
    open(name, attrs) {
      if (name === "p:sldId") slides.push(attrs()["r:id"] ?? "");
      else if (name === "p:sldSz") size = pair(attrs().cx, attrs().cy);
    },
  });
  return { slides, size };
}
