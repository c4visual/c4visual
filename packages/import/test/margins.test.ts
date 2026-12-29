// Headers and footers are left out and counted, and one with a mark such as "confidential" is named: people are asked to look for these before they use a file.
import { expect, test } from "vitest";
import { countMargins } from "../src/document/margins";
import type { LostCounts } from "../src/document/page";
import { deck, deckParts, para, readFile, type SlideInput, shape } from "./document-reading";
import { line } from "./pdf-fixtures";
import { read } from "./pdf-reading";
import { p, r, wordFile } from "./word-fixtures";

const counted = (...texts: readonly string[]) => {
  const lost: LostCounts = {};
  countMargins(lost, texts);
  return lost;
};
const PLAIN = { "header-footer": 1 };
const MARKED = { "header-marked": 1 };

test("a mark is told from other words, and a page number alone is nothing", () => {
  for (const text of [
    "Vertraulich",
    "STRENG VERTRAULICH",
    "Dieses Dokument ist vertraulich.",
    "Beispiel AG \u2013 intern",
    "Nur f\u00fcr den internen Gebrauch",
    "Confidential",
    "For internal use",
  ])
    expect(counted("Handbuch", text)).toEqual(MARKED);
  for (const text of ["Handbuch 7.2", "International GmbH", "Internet: www.beispiel.example"])
    expect(counted(text)).toEqual(PLAIN);
  for (const texts of [[], [""], ["12"], ["Seite 3 von 12"], ["page 3 of 12", "- 4 -"]])
    expect(counted(...texts)).toEqual({});
});

test("PDF: once for each page, however many lines it has, and not the head of a table", async () => {
  const pages = (footer: string) =>
    [1, 2, 3, 4].map(
      (page) =>
        `${line("Beispiel AG", 20, 190, 8)}${line(`Inhalt der Seite ${"ABCD"[page - 1]}`, 20, 120, 8)}${line(footer, 20, 8, 8)}${line(`Seite ${page}`, 150, 8, 8)}`,
    );
  const lost = async (footer: string) => (await read(pages(footer))).pages.map((page) => page.lost);
  expect(await lost("Handbuch 7.2")).toEqual([PLAIN, PLAIN, PLAIN, PLAIN]);
  expect(await lost("Vertraulich")).toEqual([MARKED, MARKED, MARKED, MARKED]);
  const { pages: read1 } = await read(pages("Vertraulich"));
  expect(read1[0]?.text).toBe("Inhalt der Seite A");
});

test("PowerPoint: its footer, and what stands on every slide by its layout", async () => {
  const slide = async (input: SlideInput, layout = "") => {
    const parts = deckParts([input]);
    const name = "ppt/slideLayouts/layout.xml";
    const more = { [name]: String(parts[name]).replace("</p:spTree>", `${layout}</p:spTree>`) };
    return (await readFile(deck([input], more))).pages[0]?.lost;
  };
  const text = shape(para("Inhalt"));
  const footer = (words: string) => shape(para(words), { role: "ftr" });
  expect(await slide({ shapes: text + footer("Beispiel AG") })).toEqual(PLAIN);
  expect(await slide({ shapes: text + footer("Nur f\u00fcr interne Zwecke") })).toEqual(MARKED);
  const number = shape(para("7"), { role: "sldNum" }) + shape(para("29.12.2026"), { role: "dt" });
  expect(await slide({ shapes: text + number })).toEqual({});
  expect(await slide({ shapes: text }, shape(para("Vertraulich")))).toEqual(MARKED);
});

test("Word: each header and footer once, for the file and not for its chapters", async () => {
  const xmlns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const file = (header: string) =>
    wordFile({
      body: `${p(r("Inhalt"))}<w:sectPr><w:headerReference r:id="h"/></w:sectPr>`,
      links: { h: ["header", "header1.xml"] },
      parts: { "word/header1.xml": `<w:hdr ${xmlns}>${p(r(header))}</w:hdr>` },
    });
  const { pages, lost } = await readFile(file("Vertraulich"));
  expect(lost).toEqual(MARKED);
  expect(pages[0]?.lost).toEqual({});
  expect((await readFile(file("Beispiel AG"))).lost).toEqual(PLAIN);
});
