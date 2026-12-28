import { KNOWLEDGE_BATCH_LIMITS } from "@c4visual/api-contract";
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
import type { Block, Paragraph } from "../word/blocks";
import { linkAddress } from "../word/body";
import { writeMarkdown } from "../word/markdown";
import { type Place, plainLevelsOf, readShapes, readShow, type Shape } from "./shapes";

// A presentation as pages of a source (#661), one for each slide.

/** Places of every slide that say nothing of it. */
const MARGINS: ReadonlySet<string> = new Set(["sldNum", "ftr", "dt", "hdr"]);
const TITLES: ReadonlySet<string> = new Set(["title", "ctrTitle"]);
/** What the notes of the speaker stand below: the file does not say in which language it speaks. */
const NOTES = "Notizen / Notes";

/** Hands out the slides of a presentation one by one and answers how many there are. */
export async function readSlides(file: OfficePackage, options: DocumentOptions): Promise<number> {
  const { slides, size } = readShow(file.text(file.main) ?? "", file.main);
  if (slides.length === 0) throw new DocumentRefused("empty");
  if (slides.length > options.pages) throw new DocumentRefused("too-many-pages");
  const parts = file.relationships(file.main);
  const show = { file, size, layouts: new Layouts(file), pictures: new Pictures(options) };
  for (const [index, id] of slides.entries()) {
    const part = parts.get(id)?.target ?? "";
    const xml = file.text(part);
    if (xml === undefined) throw new DocumentRefused("damaged");
    await options.page(await slideOf(show, part, xml, index + 1));
  }
  return slides.length;
}

interface Show {
  readonly file: OfficePackage;
  readonly size: readonly [number, number];
  readonly layouts: Layouts;
  readonly pictures: Pictures;
}

async function slideOf(
  { file, size, layouts, pictures }: Show,
  part: string,
  xml: string,
  number: number,
): Promise<DocumentPage> {
  const relationships = file.relationships(part);
  const link = (id: string) => {
    const found = relationships.get(id);
    return found?.external === true ? linkAddress(found.target) : undefined;
  };
  const layout = layouts.of(relationships);
  const { shapes, hidden } = readShapes(xml, part, { link, plainLevels: layout.plainLevels });
  const lost: LostCounts = {};
  if (hidden) count(lost, "hidden-slide");

  const placed = shapes
    .filter(({ role }) => !MARGINS.has(role ?? ""))
    .map((shape) => ({ shape, place: shape.place ?? layout.placeOf(shape) }));
  const seen = placed.filter(({ shape, place }) => {
    const isSeen = !shape.isHidden && !isOutside(place, size);
    if (!isSeen && shape.blocks.length > 0) count(lost, "unseen-text");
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
    const { id, alt } = shape.picture;
    // One that lies elsewhere is never fetched.
    const target = relationships.get(id)?.external === false ? relationships.get(id)?.target : "";
    const found = await pictures.named(
      target === undefined || target === ""
        ? undefined
        : { key: target, size: file.size(target) ?? 0, bytes: () => file.bytes(target) },
    );
    if ("lost" in found) count(lost, found.lost);
    else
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
  const notes = notesOf(file, relationships);
  if (notes.length > 0) blocks.push(heading(NOTES, 2), ...notes);
  return {
    ...{ number, kind: "slide", below: null, title, tables, lost },
    text: takeable(writeMarkdown(blocks), KNOWLEDGE_BATCH_LIMITS.text, lost),
  };
}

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

/** What the speaker wrote below the slide. */
function notesOf(
  file: OfficePackage,
  relationships: ReturnType<OfficePackage["relationships"]>,
): Block[] {
  const part = [...relationships.values()].find(
    ({ type, external }) => !external && type.endsWith("/notesSlide"),
  )?.target;
  const xml = part === undefined ? undefined : file.text(part);
  if (part === undefined || xml === undefined) return [];
  return (
    readShapes(xml, part, { link: () => undefined, plainLevels: ALL_LEVELS })
      // Its other places hold the slide itself, its number and the day.
      .shapes.filter(({ role, isHidden }) => role === "body" && !isHidden)
      .flatMap(({ blocks }) => blocks)
  );
}

const ALL_LEVELS: ReadonlySet<number> = new Set(Array.from({ length: 9 }, (_, level) => level));

interface Placed {
  readonly shape: Shape;
  readonly place: Place | undefined;
}

/**
 * From top to bottom where a strip across the slide parts the shapes, else from left to right where an upright one does: two columns are read one after the
 * other. What overlaps everything keeps the order of the file.
 */
function inOrder(shapes: readonly Placed[], depth = 0): readonly Placed[] {
  if (shapes.length < 2 || depth > 20 || shapes.some(({ place }) => place === undefined))
    return shapes;
  for (const [from, to] of [
    [1, 3],
    [0, 2],
  ] as const) {
    const at = (one: Placed, side: 0 | 1 | 2 | 3) => (one.place as Place)[side];
    const parts: Placed[][] = [];
    let end = Number.NEGATIVE_INFINITY;
    for (const one of [...shapes].sort((a, b) => at(a, from) - at(b, from))) {
      if (parts.length === 0 || at(one, from) >= end) parts.push([one]);
      else parts.at(-1)?.push(one);
      end = Math.max(end, at(one, to));
    }
    if (parts.length > 1) return parts.flatMap((part) => inOrder(part, depth + 1));
  }
  return [...shapes].sort(
    (a, b) =>
      (a.place as Place)[1] - (b.place as Place)[1] ||
      (a.place as Place)[0] - (b.place as Place)[0],
  );
}

interface Layout {
  readonly plainLevels: ReadonlySet<number>;
  placeOf(shape: Shape): Place | undefined;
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
    const [own, above] = [part, master].map((one) => {
      const xml = one === "" ? undefined : this.file.text(one);
      return xml === undefined ? [] : readShapes(xml, one, { link: () => undefined }).shapes;
    }) as [Shape[], Shape[]];
    const xml = master === "" ? undefined : this.file.text(master);
    const layout: Layout = {
      plainLevels: xml === undefined ? new Set() : plainLevelsOf(xml, master),
      placeOf({ role, index }) {
        if (role === undefined) return undefined;
        const isSame = (one: Shape) => one.place !== undefined && one.role === role;
        return (
          own.find(
            (one) => one.place !== undefined && index !== undefined && one.index === index,
          ) ??
          own.find(isSame) ??
          above.find(isSame)
        )?.place;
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
