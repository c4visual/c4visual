import { parsePart } from "../document/office";
import type { LostCode } from "../document/page";
import { OFFICE_RELATIONSHIPS_NAMESPACES } from "../ooxml";
import { scriptOf } from "../scripts";
import type { Block, Inline, Paragraph } from "../word/blocks";
import { isCut } from "../word/body";

// The shapes of a slide, a layout or a page of notes, in the order of the file, each with its place on the slide.

const NAMESPACES = {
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
  readonly blocks: readonly Block[];
  /** The relationship of its picture, and the text that stands for it. */
  readonly picture: ShapePicture | undefined;
  /** Switched off by the author: nobody who sees the slide sees it. */
  readonly isHidden: boolean;
  readonly lost: readonly LostCode[];
}

export interface ShapesOptions {
  /** The address behind a relationship, when a browser may open it. */
  readonly link: (id: string) => string | undefined;
  /** Levels of the body, from 0, whose lines the master shows without a sign in front. */
  readonly plainLevels?: ReadonlySet<number>;
}

interface Bullet {
  readonly kind: "none" | "sign" | "number";
  readonly start: number;
}

interface OpenShape {
  role: string | undefined;
  index: string | undefined;
  place: Place | undefined;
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
  link: string | undefined;
  struck: boolean;
  shift: "raised" | "lowered" | undefined;
}

const PLAIN: OpenRun = {
  ...{ bold: false, italic: false, link: undefined, struck: false, shift: undefined },
};

/** From the units inside a group to those of the slide. */
interface Group {
  off?: readonly [number, number];
  ext?: readonly [number, number];
  childOff?: readonly [number, number];
  childExt?: readonly [number, number];
}

interface OpenTable {
  readonly rows: Block[][][];
  row: Block[][];
  cell: Paragraph[];
  span: number;
  merged: "above" | "left" | undefined;
}

const SHAPES: ReadonlySet<string> = new Set(["p:sp", "p:pic", "p:graphicFrame", "p:cxnSp"]);
/** The body of a slide is a list unless something says otherwise. */
const LISTS: ReadonlySet<string> = new Set(["body", "obj"]);
const MAX_LEVEL = 8;
/** A row of a table that asks for more columns is no table anybody reads. */
const MAX_COLUMNS = 200;
const TRUE = new Set(["1", "true", "on"]);

const pair = (x: string | undefined, y: string | undefined): readonly [number, number] => [
  Number(x) || 0,
  Number(y) || 0,
];

/** Reads the shapes of `part`; `hidden`: the slide is not shown. */
export function readShapes(
  xml: string,
  part: string,
  { link, plainLevels = new Set() }: ShapesOptions,
): { readonly shapes: Shape[]; readonly hidden: boolean } {
  const shapes: Shape[] = [];
  const open: OpenShape[] = [];
  const groups: Group[] = [];
  const tables: OpenTable[] = [];
  let hidden = false;
  let paragraph: OpenParagraph | undefined;
  let run: OpenRun | undefined;
  let inParagraphProperties = false;
  let inText = false;
  /** How many elements are open below the one that is passed over. */
  let skipped = 0;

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

  const endParagraph = () => {
    const shape = open.at(-1);
    if (paragraph === undefined || shape === undefined) return;
    const { inlines, level, bullet } = paragraph;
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
      if (SHAPES.has(name)) {
        // A drawing between two shapes says something no text here says.
        open.push({
          ...{
            role: undefined,
            index: undefined,
            place: undefined,
            blocks: [],
            picture: undefined,
          },
          ...{ alt: "", isHidden: shape?.isHidden ?? false, numbers: [] },
          lost: name === "p:cxnSp" ? ["drawing"] : [],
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
          return;
        case "p:grpSp":
          groups.push({});
          return;
        case "p:cNvPr":
          if (shape === undefined) return;
          shape.alt = attrs().descr ?? "";
          shape.isHidden ||= TRUE.has(attrs().hidden ?? "");
          return;
        case "p:ph":
          if (shape === undefined) return;
          // Without a type it is what the layout has under this number, which is the body nearly always.
          shape.role = attrs().type ?? "body";
          shape.index = attrs().idx;
          return;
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
          } else if (off !== undefined) shape.place ??= placeOf(off, ext);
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
          tables.push({ rows: [], row: [], cell: [], span: 1, merged: undefined });
          return;
        case "a:tr":
          if (tables.length > 0) (tables.at(-1) as OpenTable).row = [];
          return;
        case "a:tc": {
          const table = tables.at(-1);
          if (table === undefined) return;
          const { gridSpan, hMerge, vMerge } = attrs();
          table.cell = [];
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
          return;
        }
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
      const { bold, italic, link: address, struck, shift } = run;
      if (struck) open.at(-1)?.lost.push("strikethrough");
      paragraph.inlines.push({
        ...{ kind: "text", bold, italic },
        text: shift === undefined ? value : scriptOf(value, shift === "raised"),
        ...(address === undefined ? {} : { link: address }),
      });
    },
    close(name) {
      if (skipped > 0) {
        skipped--;
        return;
      }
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
  return { shapes, hidden };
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
