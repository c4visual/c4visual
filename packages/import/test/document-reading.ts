import { type Zippable, zipSync } from "fflate";
import {
  type DocumentOptions,
  type DocumentPage,
  DocumentRefused,
  type LostCounts,
  readDocument,
} from "../src/document/index";
import { png, zipped } from "./word-fixtures";

// Reading small files of every kind as pages of a source, and making presentations.

export interface ReadDocument {
  readonly pages: DocumentPage[];
  readonly lost: LostCounts;
  readonly pictures: Uint8Array[];
}

/** What the helper calls the picture it got as number `at`. */
export const pictureName = (at: number): string => String(at).padStart(64, "0");

export async function readFile(
  file: Uint8Array,
  options: Partial<DocumentOptions> = {},
): Promise<ReadDocument> {
  const pages: DocumentPage[] = [];
  const pictures: Uint8Array[] = [];
  let lost: LostCounts = {};
  const total = await readDocument(file, {
    ...{ name: "a.zip", pages: 100, copyAllowed: false, pictureBytes: 10_000 },
    zip: { files: 100, unpackedBytes: 1_000_000 },
    take: async (data) => pictureName(pictures.push(new Uint8Array(data))),
    about: async (all) => {
      if (pages.length > 0) throw new Error("too late");
      lost = all;
    },
    page: async (page) => void pages.push(page),
    ...options,
  });
  if (total !== pages.length || pages.some(({ number }, at) => number !== at + 1))
    throw new Error("the pages are not counted right");
  return { pages, lost, pictures };
}

/** Why a file is refused. */
export async function refusal(
  file: Uint8Array,
  options?: Partial<DocumentOptions>,
): Promise<string> {
  try {
    await readFile(file, options);
  } catch (error) {
    if (error instanceof DocumentRefused) return error.reason;
    throw error;
  }
  return "read";
}

export const zipOf = (files: Readonly<Record<string, string | Uint8Array>>): Uint8Array =>
  zipSync(
    Object.fromEntries(
      Object.entries(files).map(([name, content]) => [
        name,
        [typeof content === "string" ? Buffer.from(content) : content, { mtime: "2026-01-01" }],
      ]),
    ) as Zippable,
  );

const P = [
  'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"',
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
].join(" ");
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

type Relations = Readonly<Record<string, readonly [type: string, target: string, mode?: string]>>;
const relations = (all: Relations) =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${Object.entries(
    all,
  )
    .map(
      ([id, [type, target, mode]]) =>
        `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"${mode === undefined ? "" : ` TargetMode="${mode}"`}/>`,
    )
    .join("")}</Relationships>`;

export interface SlideInput {
  /** The shapes on it. */
  readonly shapes: string;
  readonly hidden?: boolean;
  readonly notes?: string;
  readonly relations?: Relations;
}

/** The files a presentation is made of; the slide is 1000 wide and 500 high. */
export function deckParts(
  slides: readonly SlideInput[],
  more: Readonly<Record<string, string | Uint8Array>> = {},
): Record<string, string | Uint8Array> {
  const ids = slides.map((_, at) => `s${at + 1}`);
  const parts: Record<string, string | Uint8Array> = {
    "[Content_Types].xml":
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/></Types>',
    "_rels/.rels": relations({ r1: ["officeDocument", "ppt/presentation.xml"] }),
    "ppt/presentation.xml": `<p:presentation ${P}><p:sldIdLst>${ids.map((id, at) => `<p:sldId id="${256 + at}" r:id="${id}"/>`).join("")}</p:sldIdLst><p:sldSz cx="1000" cy="500"/></p:presentation>`,
    "ppt/_rels/presentation.xml.rels": relations(
      // The order of the show is not that of the file names.
      Object.fromEntries(
        ids.map((id, at) => [id, ["slide", `slides/slide${slides.length - at}.xml`]]),
      ),
    ),
    "ppt/slideLayouts/layout.xml": `<p:sldLayout ${P}><p:cSld><p:spTree>${shape("", { role: "body", index: "7", at: [0, 400, 100, 50] })}</p:spTree></p:cSld></p:sldLayout>`,
  };
  for (const [at, { shapes, hidden, notes, relations: own }] of slides.entries()) {
    const name = `slide${slides.length - at}`;
    parts[`ppt/slides/${name}.xml`] =
      `<p:sld ${P}${hidden ? ' show="0"' : ""}><p:cSld><p:spTree>${shapes}</p:spTree></p:cSld></p:sld>`;
    parts[`ppt/slides/_rels/${name}.xml.rels`] = relations({
      layout: ["slideLayout", "../slideLayouts/layout.xml"],
      ...(notes === undefined ? {} : { notes: ["notesSlide", `../notesSlides/${name}.xml`] }),
      ...own,
    });
    if (notes !== undefined)
      parts[`ppt/notesSlides/${name}.xml`] =
        `<p:notes ${P}><p:cSld><p:spTree>${shape(para("7"), { role: "sldNum" })}${shape(notes, { role: "body" })}</p:spTree></p:cSld></p:notes>`;
  }
  return { ...parts, ...more };
}

export const webPicture = (shade: number): Uint8Array => new Uint8Array(png(shade));

export const deck = (...input: Parameters<typeof deckParts>): Uint8Array =>
  zipped(deckParts(...input));

export const para = (text: string, properties = "", run = ""): string =>
  `<a:p>${properties}<a:r><a:rPr${run}/><a:t>${text}</a:t></a:r></a:p>`;

type Where = readonly [x: number, y: number, wide: number, high: number];
interface ShapeOptions {
  readonly role?: string;
  readonly index?: string;
  readonly at?: Where;
  readonly hidden?: boolean;
}
const place = (at: Where | undefined, name = "a:xfrm") =>
  at === undefined
    ? ""
    : `<${name}><a:off x="${at[0]}" y="${at[1]}"/><a:ext cx="${at[2]}" cy="${at[3]}"/></${name}>`;

export const shape = (paragraphs: string, { role, index, at, hidden }: ShapeOptions = {}): string =>
  `<p:sp><p:nvSpPr><p:cNvPr id="2" name="x"${hidden ? ' hidden="1"' : ""}/><p:nvPr>${
    role === undefined && index === undefined
      ? ""
      : `<p:ph${role === undefined ? "" : ` type="${role}"`}${index === undefined ? "" : ` idx="${index}"`}/>`
  }</p:nvPr></p:nvSpPr><p:spPr>${place(at)}</p:spPr><p:txBody>${paragraphs}</p:txBody></p:sp>`;

export const frame = (content: string, at?: Where): string =>
  `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="3" name="y"/></p:nvGraphicFramePr>${place(at, "p:xfrm")}<a:graphic><a:graphicData>${content}</a:graphicData></a:graphic></p:graphicFrame>`;

export const pictureShape = (id: string, alt: string, at?: Where): string =>
  `<p:pic><p:nvPicPr><p:cNvPr id="4" name="z" descr="${alt}"/></p:nvPicPr><p:blipFill><a:blip r:embed="${id}"/></p:blipFill><p:spPr>${place(at)}</p:spPr></p:pic>`;
