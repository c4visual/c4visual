/** A small Word file as Word saves one: headings, paragraphs and a picture, enough for the import to read. */
import { strToU8, zipSync } from "fflate";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";
const TYPES = "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml";
const DRAWING = "http://schemas.openxmlformats.org/drawingml/2006";

export interface UploadedFile {
  readonly name: string;
  readonly mimeType: string;
  readonly buffer: Buffer;
}

/** `title` becomes the heading, `text` one paragraph each. */
export function wordFile(
  name: string,
  title: string,
  text: readonly string[],
  picture?: Buffer,
): UploadedFile {
  const paragraph = (content: string, style?: string) =>
    `<w:p>${style === undefined ? "" : `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>`}<w:r>${content}</w:r></w:p>`;
  const image = `<w:drawing><wp:inline><wp:extent cx="3000000" cy="1500000"/><wp:docPr id="1" name="Bild" descr="Bildschirmmaske"/><a:graphic><a:graphicData uri="${DRAWING}/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="Bild"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="bild"/></pic:blipFill><pic:spPr/></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>`;
  const body = [
    paragraph(`<w:t>${title}</w:t>`, "Heading1"),
    ...text.map((line) => paragraph(`<w:t>${line}</w:t>`)),
    ...(picture === undefined ? [] : [paragraph(image)]),
  ].join("");
  const xml = (content: string) =>
    strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${content}`);
  const relationship = (id: string, type: string, target: string) =>
    `<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="${id}" Type="${R}/${type}" Target="${target}"/></Relationships>`;
  const parts: Record<string, Uint8Array> = {
    "[Content_Types].xml": xml(
      `<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="${TYPES}"/></Types>`,
    ),
    "_rels/.rels": xml(relationship("main", "officeDocument", "word/document.xml")),
    "word/document.xml": xml(
      `<w:document xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="${DRAWING}/wordprocessingDrawing" xmlns:a="${DRAWING}/main" xmlns:pic="${DRAWING}/picture"><w:body>${body}</w:body></w:document>`,
    ),
  };
  if (picture !== undefined) {
    parts["word/_rels/document.xml.rels"] = xml(relationship("bild", "image", "media/bild.png"));
    parts["word/media/bild.png"] = new Uint8Array(picture);
  }
  return {
    name,
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    buffer: Buffer.from(zipSync(parts)),
  };
}
