import { deflateSync } from "node:zlib";
import { strToU8, zipSync } from "fflate";
import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";
import { readWordFile, type WordReadLimits, type WordText, wordReadLimits } from "../src/index";

// Word files built part by part, for the cases Word itself does not save on request.

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const REL = "http://schemas.openxmlformats.org/package/2006/relationships";
const MAIN_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
export const NAMESPACES = [
  `xmlns:w="${W}"`,
  `xmlns:r="${R}"`,
  'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"',
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"',
  'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"',
  'xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram"',
  'xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"',
  'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"',
  'xmlns:v="urn:schemas-microsoft-com:vml"',
  'xmlns:o="urn:schemas-microsoft-com:office:office"',
].join(" ");

export const TEST_LIMITS: WordReadLimits = wordReadLimits({
  maxBytes: 5 * 1024 * 1024,
  maxPictureBytes: 1024 * 1024,
  maxTextBytes: 1024 * 1024,
});

export interface WordInput {
  /** The content of `<w:body>`. */
  readonly body: string;
  /** The content of `<w:styles>` and `<w:numbering>`. */
  readonly styles?: string;
  readonly numbering?: string;
  /** Relationships of the text part: id → type's end and target; an address is external. */
  readonly links?: Readonly<Record<string, readonly [type: string, target: string]>>;
  /** More files, or other ones in place of those made here. */
  readonly parts?: Readonly<Record<string, string | Uint8Array>>;
  /** The content type of the text part. */
  readonly type?: string;
}

const xml = (content: string) =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${content}`;

function relationships(all: Readonly<Record<string, readonly [string, string]>>): string {
  const items = Object.entries(all).map(([id, [type, target]]) => {
    const mode = /^[a-z]+:|^\\\\/i.test(target) ? ' TargetMode="External"' : "";
    return `<Relationship Id="${id}" Type="${R}/${type}" Target="${target}"${mode}/>`;
  });
  return xml(`<Relationships xmlns="${REL}">${items.join("")}</Relationships>`);
}

export function wordParts(input: WordInput): Record<string, string | Uint8Array> {
  const { body, styles, numbering, links = {}, parts = {}, type = MAIN_TYPE } = input;
  return {
    "[Content_Types].xml": xml(
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="${type}"/></Types>`,
    ),
    "_rels/.rels": relationships({ rId1: ["officeDocument", "word/document.xml"] }),
    "word/document.xml": xml(
      `<w:document ${NAMESPACES}><w:body>${body}<w:sectPr/></w:body></w:document>`,
    ),
    "word/_rels/document.xml.rels": relationships({
      ...(styles === undefined ? {} : { styles: ["styles", "styles.xml"] }),
      ...(numbering === undefined ? {} : { numbering: ["numbering", "numbering.xml"] }),
      ...links,
    }),
    ...(styles === undefined
      ? {}
      : { "word/styles.xml": xml(`<w:styles ${NAMESPACES}>${styles}</w:styles>`) }),
    ...(numbering === undefined
      ? {}
      : { "word/numbering.xml": xml(`<w:numbering ${NAMESPACES}>${numbering}</w:numbering>`) }),
    ...parts,
  };
}

/** The time of every entry: without one the zip holds the clock, and the same file twice differs. */
const ENTRY_TIME = "2026-01-01T00:00:00";

export function zipped(parts: Readonly<Record<string, string | Uint8Array>>): Uint8Array {
  return zipSync(
    Object.fromEntries(
      Object.entries(parts).map(([name, data]) => [
        name,
        typeof data === "string" ? strToU8(data) : data,
      ]),
    ),
    { mtime: ENTRY_TIME },
  );
}

export const wordFile = (input: WordInput): Uint8Array => zipped(wordParts(input));

export const read = (input: WordInput, limits: WordReadLimits = TEST_LIMITS): WordText =>
  readWordFile(wordFile(input), limits);

/** The Markdown of a text part. */
export const markdownOf = (body: string, more: Omit<WordInput, "body"> = {}): string =>
  read({ body, ...more }).markdown;

/** What was lost, as `{ kind: count }`. */
export const lostOf = (input: WordInput): Record<string, number> =>
  Object.fromEntries(read(input).lost.map(({ kind, count }) => [kind, count]));

/** What a strict CommonMark reader with GitHub's tables makes of a Markdown text. */
export function htmlOf(markdown: string): string {
  return micromark(markdown, {
    extensions: [gfm()],
    htmlExtensions: [gfmHtml()],
    allowDangerousProtocol: true,
  });
}

const xmlText = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** A run of text; `format` is the content of `<w:rPr>`. */
export const r = (text: string, format = ""): string =>
  `<w:r>${format === "" ? "" : `<w:rPr>${format}</w:rPr>`}<w:t xml:space="preserve">${xmlText(text)}</w:t></w:r>`;

/** A paragraph; `format` is the content of `<w:pPr>`, `content` text or runs. */
export const p = (content: string, format = ""): string =>
  `<w:p>${format === "" ? "" : `<w:pPr>${format}</w:pPr>`}${content.startsWith("<") || content === "" ? content : r(content)}</w:p>`;

export const styled = (style: string) => `<w:pStyle w:val="${style}"/>`;
export const inList = (list: number, level = 0) =>
  `<w:numPr><w:ilvl w:val="${level}"/><w:numId w:val="${list}"/></w:numPr>`;

export const tc = (content: string, format = ""): string =>
  `<w:tc><w:tcPr>${format}</w:tcPr>${content}</w:tc>`;
export const tr = (...cells: string[]): string => `<w:tr>${cells.join("")}</w:tr>`;
export const tbl = (...rows: string[]): string => `<w:tbl><w:tblPr/>${rows.join("")}</w:tbl>`;

/** A list definition of one format per level, and the `w:num` ids that use it. */
export function list(
  id: number,
  levels: readonly (readonly [format: string, text: string])[],
  nums: Readonly<Record<number, string>> = { [id]: "" },
): readonly [abstract: string, nums: string] {
  const defined = levels.map(
    ([format, text], at) =>
      `<w:lvl w:ilvl="${at}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text}"/></w:lvl>`,
  );
  return [
    `<w:abstractNum w:abstractNumId="${id}">${defined.join("")}</w:abstractNum>`,
    Object.entries(nums)
      .map(
        ([num, more]) => `<w:num w:numId="${num}"><w:abstractNumId w:val="${id}"/>${more}</w:num>`,
      )
      .join(""),
  ];
}

export const numbering = (...lists: ReturnType<typeof list>[]): string =>
  lists.map(([abstract]) => abstract).join("") + lists.map(([, nums]) => nums).join("");

/** A picture in the text, as Word writes it. */
export function drawing(id: string, options: { alt?: string; crop?: string } = {}): string {
  const { alt = "", crop = "" } = options;
  return `<w:r><w:drawing><wp:inline><wp:docPr id="1" name="Grafik 1" descr="${alt}"/><a:graphic><a:graphicData uri="x"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="IMG_2041.jpg"/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/>${crop}</pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
}

/** A small PNG that only its colour tells from another. */
export function png(shade: number): Uint8Array {
  const crcOf = (data: Uint8Array) => {
    let crc = 0xffffffff;
    for (const byte of data) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
    return (crc ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Uint8Array) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "latin1");
    out.set(data, 8);
    out.writeUInt32BE(crcOf(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0])),
      chunk("IDAT", deflateSync(Buffer.from([0, shade]))),
      chunk("IEND", new Uint8Array()),
    ]),
  );
}
