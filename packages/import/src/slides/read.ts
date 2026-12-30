import { KNOWLEDGE_BATCH_LIMITS } from "@c4visual/api-contract";
import { countMargins } from "../document/margins";
import type { OfficePackage } from "../document/office";
import {
  count,
  type DocumentOptions,
  type DocumentPage,
  type LostCounts,
  Pictures,
  takeable,
  titleOf,
} from "../document/page";
import { DocumentRefused } from "../document/refused";
import { type LinkTarget, linkTarget } from "../link-target";
import type { Block, Paragraph } from "../word/blocks";
import { writeMarkdown } from "../word/markdown";
import { Covers, type Drawn } from "./covers";
import { Grounds, schemeOf } from "./ground";
import { type Place, plainLevelsOf, readShapes, readShow, type Scheme, type Shape } from "./shapes";

// A presentation as pages of a source (#661), one for each slide.

/** Places of every slide that say nothing of it: its number, the day, header and footer. */
const MARGINS: ReadonlySet<string> = new Set(["sldNum", "ftr", "dt", "hdr"]);
const TEXT_MARGINS: ReadonlySet<string> = new Set(["ftr", "hdr"]);
const TITLES: ReadonlySet<string> = new Set(["title", "ctrTitle"]);
/** What the notes of the speaker stand below: the file does not say in which language it speaks. */
const NOTES = "Notizen / Notes";

/** Hands out the slides of a presentation one by one and answers how many there are. */
export async function readSlides(file: OfficePackage, options: DocumentOptions): Promise<number> {
  const { slides, size } = readShow(file.text(file.main) ?? "", file.main);
  if (slides.length === 0) throw new DocumentRefused("empty");
  if (slides.length > options.pages) throw new DocumentRefused("too-many-pages");
  const parts = file.relationships(file.main);
  const show = {
    file,
    size,
    layouts: new Layouts(file),
    pictures: new Pictures(options),
    covers: new Covers(),
    grounds: new Grounds(),
  };
  for (const [index, id] of slides.entries()) {
    const part = parts.get(id)?.target ?? "";
    const xml = file.text(part);
    if (xml === undefined) throw new DocumentRefused("damaged");
    await options.page(await slideOf(show, part, xml, index + 1));
  }
  return slides.length;
}

type Relationships = ReturnType<OfficePackage["relationships"]>;

interface Show {
  readonly file: OfficePackage;
  readonly size: readonly [number, number];
  readonly layouts: Layouts;
  readonly pictures: Pictures;
  readonly covers: Covers;
  readonly grounds: Grounds;
}

async function slideOf(
  { file, size, layouts, pictures, covers, grounds }: Show,
  part: string,
  xml: string,
  number: number,
): Promise<DocumentPage> {
  const relationships = file.relationships(part);
  const link = linksOf(relationships);
  const layout = layouts.of(relationships);
  const { shapes, hidden, moving, showsLayout, background } = readShapes(xml, part, {
    ...{ link, plainLevels: layout.plainLevels, scheme: schemeIn(xml, layout.scheme) },
  });
  const lost: LostCounts = {};
  if (hidden) count(lost, "hidden-slide");

  const drawn = shapes.filter(({ isHidden }) => !isHidden);
  const placedShapes = drawn.map((shape) => drawnAs(shape, layout.shapeOf(shape)));
  const over = covers.over(placedShapes, moving);
  const above = new Map(drawn.map((shape, at) => [shape, over[at]]));
  const isCovered = covers.overPictures(placedShapes);
  const covered = new Set(drawn.filter((_, at) => isCovered[at]));
  const isFaint = grounds.faint(
    ...([placedShapes, showsLayout ? layout.drawn : []] as const),
    background === undefined ? layout.background : background,
  );
  const faint = new Set(drawn.filter((_, at) => isFaint[at]));
  countMargins(lost, [
    ...drawn
      .filter(({ role }) => TEXT_MARGINS.has(role ?? ""))
      .map(({ blocks }) => allTextOf(blocks)),
    ...(showsLayout ? layout.texts : []),
  ]);
  const placed = shapes
    .filter(({ role }) => !MARGINS.has(role ?? ""))
    .map((shape) => ({ shape, place: shape.place ?? layout.shapeOf(shape)?.place }));
  const seen = placed.filter(({ shape, place }) => {
    const isSeen = !shape.isHidden && !isOutside(place, size) && above.get(shape) !== "hidden";
    if (!isSeen && shape.blocks.length > 0) count(lost, "unseen-text");
    if (isSeen && (above.get(shape) === "covered" || faint.has(shape)))
      count(lost, "doubtful-text");
    return isSeen;
  });
  const titleShape = seen.find(({ shape }) => TITLES.has(shape.role ?? ""));
  const title = titleOf(textOf(titleShape?.shape.blocks ?? []), KNOWLEDGE_BATCH_LIMITS.title);
  const blocks: Block[] = [];
  let tables = 0;
  // Arrows between boxes are one drawing, however many there are.
  if (seen.some(({ shape }) => shape.lost.includes("drawing"))) count(lost, "drawing");
  for (const { shape } of inOrder(seen.filter((one) => one !== titleShape))) {
    for (const code of shape.lost) if (code !== "drawing") count(lost, code);
    tables += shape.blocks.filter(({ kind }) => kind === "table").length;
    blocks.push(...shape.blocks);
    if (shape.picture === undefined || !pictures.areWanted) continue;
    const { id, alt, isCropped } = shape.picture;
    // One that lies elsewhere is never fetched.
    const target = relationships.get(id)?.external === false ? relationships.get(id)?.target : "";
    const found = await pictures.named(
      target === undefined || target === ""
        ? undefined
        : { key: target, size: file.size(target) ?? 0, bytes: () => file.bytes(target) },
    );
    if ("lost" in found) {
      count(lost, found.lost);
      continue;
    }
    if (isCropped) count(lost, "picture-cropped");
    if (covered.has(shape)) count(lost, "picture-covered");
    blocks.push({
      ...{ kind: "paragraph", heading: 0, quote: false },
      inlines: [
        { kind: "picture", address: `picture:${found.name}`, alt: titleOf(alt, 300) ?? "" },
      ],
    });
  }
  const isOnlyPicture =
    title === null &&
    seen.some(({ shape }) => shape.picture !== undefined) &&
    seen.every(({ shape }) => shape.blocks.length === 0);
  if (isOnlyPicture) count(lost, "scanned");
  const notes = notesOf(file, relationships, lost);
  if (notes.length > 0) blocks.push(heading(NOTES, 2), ...notes);
  return {
    ...{ number, kind: "slide", below: null, title, tables, lost },
    text: takeable(writeMarkdown(blocks), KNOWLEDGE_BATCH_LIMITS.text, lost),
  };
}

/** Letters as large as PowerPoint makes them when neither a shape nor its layout says how large. */
const SIZES: ReadonlyMap<string, number> = new Map([
  ...[...TITLES].map((role) => [role, 44] as const),
  ...["body", "obj", "subTitle"].map((role) => [role, 28] as const),
]);

const drawnAs = (shape: Shape, base?: Shape): Drawn => ({
  shape: base === undefined || shape.form !== "rectangle" ? shape : { ...shape, form: base.form },
  box: shape.box ?? base?.box,
  cover: shape.cover ?? base?.cover ?? "nothing",
  paint: shape.cover === undefined ? base?.paint : shape.paint,
  size: base?.print.size ?? SIZES.get(shape.role ?? "") ?? 18,
});

/** Beside the slide, where whoever sees the show never looks. */
const isOutside = (place: Place | undefined, [wide, high]: readonly [number, number]): boolean =>
  place !== undefined &&
  wide > 0 &&
  (place[0] >= wide || place[1] >= high || place[2] <= 0 || place[3] <= 0);

const heading = (text: string, level: number): Paragraph => ({
  ...{ kind: "paragraph", heading: level, quote: false },
  inlines: [{ kind: "text", text, bold: false, italic: false }],
});

const textOf = (blocks: readonly Block[]): string =>
  blocks
    .flatMap((block) => (block.kind === "paragraph" ? block.inlines : []))
    .map((one) => (one.kind === "text" ? one.text : " "))
    .join("");

/** Where the links of a part lead. */
function linksOf(relationships: Relationships): (id: string) => LinkTarget | undefined {
  const known = new Map<string, LinkTarget | undefined>();
  return (id) => {
    const found = relationships.get(id);
    if (!known.has(id))
      known.set(id, found?.external === true ? linkTarget(found.target) : undefined);
    return known.get(id);
  };
}

/** The same with what stands in tables. */
const allTextOf = (blocks: readonly Block[]): string =>
  blocks
    .map((block) =>
      block.kind === "table"
        ? block.rows
            .flat(2)
            .map((cell) => textOf([cell]))
            .join(" ")
        : textOf([block]),
    )
    .join(" ");

/** What the speaker wrote below the slide. */
function notesOf(
  file: OfficePackage,
  relationships: ReturnType<OfficePackage["relationships"]>,
  lost: LostCounts,
): Block[] {
  const part = [...relationships.values()].find(
    ({ type, external }) => !external && type.endsWith("/notesSlide"),
  )?.target;
  const xml = part === undefined ? undefined : file.text(part);
  if (part === undefined || xml === undefined) return [];
  const { shapes, moving } = readShapes(xml, part, {
    ...{ link: linksOf(file.relationships(part)), withoutLinks: true, plainLevels: ALL_LEVELS },
  });
  const seen = shapes.filter(({ isHidden }) => !isHidden);
  const over = new Covers().over(
    seen.map((shape) => drawnAs(shape)),
    moving,
  );
  return seen.flatMap(({ role, blocks }, at) => {
    // Its other places hold the slide itself, its number and the day.
    if (role !== "body") return [];
    // Whatever is drawn over a note, it can be read below its slide.
    if (over[at] !== undefined) count(lost, "doubtful-text");
    return blocks;
  });
}

const ALL_LEVELS: ReadonlySet<number> = new Set(Array.from({ length: 9 }, (_, level) => level));

interface Placed {
  readonly shape: Shape;
  readonly place: Place | undefined;
}

const side = ({ place }: Placed, at: 0 | 1 | 2 | 3) => (place as Place)[at];

/** The shapes in groups that a straight line across the slide (`x`: from top to bottom) parts from each other. */
function parted(shapes: readonly Placed[], along: "x" | "y"): Placed[][] {
  const [from, to] = along === "x" ? ([0, 2] as const) : ([1, 3] as const);
  const parts: Placed[][] = [];
  let end = Number.NEGATIVE_INFINITY;
  for (const one of [...shapes].sort((a, b) => side(a, from) - side(b, from))) {
    if (parts.length === 0 || side(one, from) >= end) parts.push([one]);
    else parts.at(-1)?.push(one);
    end = Math.max(end, side(one, to));
  }
  return parts;
}

/** Columns about equally wide: each has a text of its own. A narrow one beside a wide one names what stands in it, line by line. */
function columnsOf(shapes: readonly Placed[]): Placed[][] | undefined {
  const parts = parted(shapes, "x");
  const wide = parts.map(
    (part) =>
      Math.max(...part.map((one) => side(one, 2))) - Math.min(...part.map((one) => side(one, 0))),
  );
  return parts.length > 1 && Math.min(...wide) >= 0.7 * Math.max(...wide) ? parts : undefined;
}

/** From top to bottom, and columns one after the other. What overlaps keeps to its upper left corner. */
function inOrder(shapes: readonly Placed[], depth = 0): readonly Placed[] {
  if (shapes.length < 2 || depth > 20 || shapes.some(({ place }) => place === undefined))
    return shapes;
  const next = (part: readonly Placed[]) => inOrder(part, depth + 1);
  const rows = parted(shapes, "y");
  if (rows.length === 1) {
    const parts = parted(shapes, "x");
    if (parts.length > 1) return parts.flatMap(next);
    return [...shapes].sort((a, b) => side(a, 1) - side(b, 1) || side(a, 0) - side(b, 0));
  }
  const all: Placed[] = [];
  for (let at = 0; at < rows.length; ) {
    // As many rows as stand in the same columns.
    let columns = columnsOf(rows[at] as Placed[]);
    let end = at + 1;
    for (; columns !== undefined && end < rows.length; end++) {
      const more = columnsOf(rows.slice(at, end + 1).flat());
      if (more?.length !== columns.length) break;
      columns = more;
    }
    all.push(...(columns === undefined ? next(rows[at] as Placed[]) : columns.flatMap(next)));
    at = end;
  }
  return all;
}

/** The colours a part calls by the names of its master, unless it gives them other ones. */
const schemeIn = (xml: string, scheme: Scheme): Scheme =>
  xml.includes("overrideClrMapping") ? () => undefined : scheme;

interface Layout {
  /** What stands on every slide with it, and in none of them. */
  readonly texts: readonly string[];
  readonly plainLevels: ReadonlySet<number>;
  readonly scheme: Scheme;
  /** What both show below the shapes of the slide, that of the master first. */
  readonly drawn: readonly Drawn[];
  /** The colour of a slide that says none itself. */
  readonly background: number | null | undefined;
  /** What the layout has where the shape stands. */
  shapeOf(shape: Shape): Shape | undefined;
}

/** Where the layout of a slide, and behind it the master, puts what says nothing about its place. */
class Layouts {
  private readonly file: OfficePackage;
  private readonly known = new Map<string, Layout>();

  constructor(file: OfficePackage) {
    this.file = file;
  }

  of(relationships: ReturnType<OfficePackage["relationships"]>): Layout {
    const part = this.partOf(relationships, "/slideLayout");
    const known = this.known.get(part);
    if (known !== undefined) return known;
    const master = this.partOf(this.file.relationships(part), "/slideMaster");
    const xml = master === "" ? undefined : this.file.text(master);
    const theme = this.partOf(this.file.relationships(master), "/theme");
    const scheme: Scheme =
      xml === undefined
        ? () => undefined
        : schemeOf(xml, master, theme === "" ? undefined : this.file.text(theme));
    const read = (one: string) => {
      const text = one === "" ? undefined : this.file.text(one);
      return text === undefined
        ? { shapes: [], background: undefined, showsLayout: true }
        : readShapes(text, one, { link: () => undefined, scheme: schemeIn(text, scheme) });
    };
    const [{ shapes: own, background, showsLayout }, { shapes: above, background: behind }] = [
      read(part),
      read(master),
    ];
    // The places for the texts of a slide are not shown themselves.
    const shown = (shapes: readonly Shape[]) =>
      shapes
        .filter(({ role, isHidden }) => role === undefined && !isHidden)
        .map((shape) => drawnAs(shape));
    const layout: Layout = {
      texts: [...own, ...above]
        .filter(({ role, isHidden }) => role === undefined && !isHidden)
        .map(({ blocks }) => allTextOf(blocks)),
      plainLevels: xml === undefined ? new Set() : plainLevelsOf(xml, master),
      scheme,
      drawn: [...(showsLayout ? shown(above) : []), ...shown(own)],
      background: background === undefined ? behind : background,
      shapeOf({ role, index }) {
        if (role === undefined) return undefined;
        const isSame = (one: Shape) => one.place !== undefined && one.role === role;
        return (
          own.find(
            (one) => one.place !== undefined && index !== undefined && one.index === index,
          ) ??
          own.find(isSame) ??
          above.find(isSame)
        );
      },
    };
    this.known.set(part, layout);
    return layout;
  }

  private partOf(relationships: ReturnType<OfficePackage["relationships"]>, type: string): string {
    const found = [...relationships.values()].find(
      (one) => !one.external && one.type.endsWith(type),
    );
    return found?.target ?? "";
  }
}
