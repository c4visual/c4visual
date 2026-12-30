// A Word file as pages of a source (#661): one for each main chapter, for reading and not for going on writing.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { pictureName, readFile, refusal, webPicture } from "./document-reading";
import { drawing, p, r, styled, tbl, tc, tr, wordFile, wordParts, zipped } from "./word-fixtures";

const h = (level: number, text: string) => p(r(text), styled(`Heading${level}`));
const styles = [1, 2, 3]
  .map(
    (level) =>
      `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:pPr><w:outlineLvl w:val="${level - 1}"/></w:pPr></w:style>`,
  )
  .join("");
const chapters = async (body: string, more = {}) => {
  const { pages } = await readFile(wordFile({ body, styles, ...more }));
  return pages.map(({ title, text }) => [title, text]);
};

test("cut at the highest headings there are several of; the title of the whole keeps what stands before", async () => {
  expect(
    await chapters(
      h(1, "Handbuch") +
        p(r("Vorwort")) +
        h(2, "Eins") +
        h(3, "Teil") +
        p(r("a")) +
        h(2, "Zwei") +
        p(r("b")),
    ),
  ).toEqual([
    ["Handbuch", "Vorwort"],
    ["Eins", "### Teil\n\na"],
    ["Zwei", "b"],
  ]);
  expect(await chapters(p(r("Davor")) + h(1, "A") + h(1, "B") + h(2, "b1") + h(2, "b2"))).toEqual([
    [null, "Davor"],
    ["A", ""],
    ["B", "## b1\n\n## b2"],
  ]);
});

test("without several headings a file is one page", async () => {
  expect(await chapters(p(r("Nur Text")))).toEqual([[null, "Nur Text"]]);
  expect(await chapters(h(1, "Eine") + p(r("x")))).toEqual([["Eine", "x"]]);
});

test("merged cells repeat what stands in them, and raised figures are written as such", async () => {
  const wide = (text: string) => tc(p(r(text)), '<w:gridSpan w:val="2"/>');
  const table = tbl(
    tr(wide("Halle"), tc(p(r("Last")))),
    tr(tc(p(r("Nord")), '<w:vMerge w:val="restart"/>'), tc(p(r("A"))), tc(p(r("1")))),
    tr(tc(p(""), "<w:vMerge/>"), tc(p(r("B"))), tc(p(r("2")))),
  );
  const figure = p(
    `${r("2·10")}${r("3", '<w:vertAlign w:val="superscript"/>')}${r(" CO")}${r("2", '<w:vertAlign w:val="subscript"/>')}`,
  );
  expect(await chapters(table + figure)).toEqual([
    [
      null,
      "| Halle | Halle | Last |\n| --- | --- | --- |\n| Nord | A | 1 |\n| Nord | B | 2 |\n\n2·10³ CO₂",
    ],
  ]);
});

test("a picture goes with the chapter that shows it, and what is missing is said of the file", async () => {
  const hidden = p(r("geheim", "<w:vanish/>"));
  const { pages, pictures, lost } = await readFile(
    wordFile({
      ...{ body: h(1, "A") + p(drawing("i1", { alt: "Maske" })) + hidden + h(1, "B") + p(r("b")) },
      ...{ styles, links: { i1: ["image", "media/a.png"] } },
      parts: { "word/media/a.png": webPicture(1) },
    }),
  );
  expect(pages.map(({ text }) => text)).toEqual([`![Maske](picture:${pictureName(1)})`, "b"]);
  expect(pictures).toEqual([webPicture(1)]);
  expect(lost).toEqual({ "unseen-text": 1 });
});

test.each([
  ["word.docx", "read"],
  ["word-strict.docx", "read"],
  ["word-97.doc", "old-word"],
  ["word-encrypted.docx", "encrypted"],
  ["excel.xlsx", "type"],
  ["excel.xls", "type"],
  ["libreoffice.ods", "type"],
  ["excel-unicode.txt", "type"],
])("%s, told by its content: %s", async (name, reason) => {
  const file = readFileSync(new URL(`./fixtures/${name}`, import.meta.url));
  expect(await refusal(new Uint8Array(file))).toBe(reason);
});

test("a file whose list of links is damaged says so", async () => {
  const parts = wordParts({ body: p(r("x")) });
  parts["word/_rels/document.xml.rels"] = "<Relationships";
  expect(await refusal(zipped(parts))).toBe("damaged");
});

test("a file without a word in it is empty", async () => {
  expect(await refusal(wordFile({ body: p("") }))).toBe("empty");
});

test("a form field keeps what somebody has filled in, and only a hint is left out", async () => {
  const textOf = async (properties: string) => {
    const { pages, lost } = await readFile(
      wordFile({
        body: `${p(r("Davor"))}<w:sdt><w:sdtPr>${properties}</w:sdtPr><w:sdtContent>${p(r("Halle 7"))}</w:sdtContent></w:sdt>`,
      }),
    );
    expect(lost).toEqual({});
    return pages.map(({ text }) => text);
  };
  const said = (value: string) => `<w:showingPlcHdr w:val="${value}"/>`;
  for (const filled of ["", said("0"), said("false"), said("off")])
    expect([filled, await textOf(filled)]).toEqual([filled, ["Davor\n\nHalle 7"]]);
  for (const hint of ["<w:showingPlcHdr/>", said("1"), said("true"), said("on")])
    expect([hint, await textOf(hint)]).toEqual([hint, ["Davor"]]);
});
