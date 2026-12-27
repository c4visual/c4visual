/** Word files for the specs: small ones made here, and one that Word itself has saved. */
import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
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

const MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** A file saved by Word (`packages/import/test/fixtures/word.docx`), under a name of the spec's. */
export function savedByWord(name: string): UploadedFile {
  const file = new URL("../../../../packages/import/test/fixtures/word.docx", import.meta.url);
  return { name, mimeType: MIME, buffer: readFileSync(file) };
}

/** A picture of a fictional screen for orders, as an instruction shows one; `id` makes it one of its own. */
export async function screenPicture(page: Page, id: string): Promise<Buffer> {
  const field = (label: string, value: string) =>
    `<label>${label}</label><span class="field">${value}</span>`;
  await page.setViewportSize({ width: 640, height: 320 });
  await page.setContent(`<style>
    body { margin: 0; font: 14px sans-serif; background: #eef1f5; }
    header { background: #274b7a; color: #fff; padding: 10px 16px; font-weight: 600; }
    main { display: grid; grid-template-columns: 130px 1fr; gap: 12px 16px; padding: 20px 16px; align-items: center; }
    .field { background: #fff; border: 1px solid #9aa7b8; padding: 6px 10px; }
    footer { display: flex; gap: 10px; justify-content: flex-end; padding: 0 16px; }
    footer b { background: #274b7a; color: #fff; padding: 8px 18px; }
    footer i { border: 1px solid #9aa7b8; background: #fff; padding: 8px 18px; font-style: normal; }
  </style>
  <header>Auftrag erfassen</header>
  <main>${field("Auftrag", id)}${field("Kunde", "Muster Maschinenbau GmbH")}${field("Artikel", "Getriebemotor GM-40")}${field("Menge", "12 Stück")}</main>
  <footer><i>Abbrechen</i><b>Speichern</b></footer>`);
  return page.screenshot();
}

/** `title` becomes the heading, `steps` a numbered list. */
export function wordFile(
  name: string,
  title: string,
  steps: readonly string[],
  picture?: Buffer,
): UploadedFile {
  const paragraph = (content: string, properties = "") =>
    `<w:p>${properties === "" ? "" : `<w:pPr>${properties}</w:pPr>`}<w:r>${content}</w:r></w:p>`;
  const image = `<w:drawing><wp:inline><wp:extent cx="3000000" cy="1500000"/><wp:docPr id="1" name="Bild" descr="Bildschirmmaske"/><a:graphic><a:graphicData uri="${DRAWING}/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="Bild"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="bild"/></pic:blipFill><pic:spPr/></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>`;
  const body = [
    paragraph(`<w:t>${title}</w:t>`, '<w:pStyle w:val="Heading1"/>'),
    ...steps.map((line) =>
      paragraph(`<w:t>${line}</w:t>`, '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>'),
    ),
    ...(picture === undefined ? [] : [paragraph(image)]),
  ].join("");
  const xml = (content: string) =>
    strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${content}`);
  const relationships = (all: readonly (readonly [id: string, type: string, target: string])[]) =>
    `<Relationships xmlns="${PACKAGE}/relationships">${all
      .map(
        ([id, type, target]) => `<Relationship Id="${id}" Type="${R}/${type}" Target="${target}"/>`,
      )
      .join("")}</Relationships>`;
  const parts: Record<string, Uint8Array> = {
    "[Content_Types].xml": xml(
      `<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="${TYPES}"/></Types>`,
    ),
    "_rels/.rels": xml(relationships([["main", "officeDocument", "word/document.xml"]])),
    "word/_rels/document.xml.rels": xml(
      relationships([
        ["styles", "styles", "styles.xml"],
        ["numbering", "numbering", "numbering.xml"],
        ...(picture === undefined ? [] : [["bild", "image", "media/bild.png"] as const]),
      ]),
    ),
    "word/styles.xml": xml(
      `<w:styles xmlns:w="${W}"><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr></w:style></w:styles>`,
    ),
    "word/numbering.xml": xml(
      `<w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>`,
    ),
    "word/document.xml": xml(
      `<w:document xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="${DRAWING}/wordprocessingDrawing" xmlns:a="${DRAWING}/main" xmlns:pic="${DRAWING}/picture"><w:body>${body}</w:body></w:document>`,
    ),
  };
  if (picture !== undefined) {
    parts["word/media/bild.png"] = new Uint8Array(picture);
  }
  return {
    name,
    mimeType: MIME,
    buffer: Buffer.from(zipSync(parts)),
  };
}
