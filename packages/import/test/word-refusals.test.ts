import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { readWordFile, WordFileError, type WordReadLimits } from "../src/index";
import { xlsxParts, zip } from "./import-fixtures";
import {
  drawing,
  inList,
  list,
  markdownOf,
  NAMESPACES,
  numbering,
  p,
  png,
  r,
  TEST_LIMITS,
  tbl,
  tc,
  tr,
  type WordInput,
  wordFile,
  wordParts,
  zipped,
} from "./word-fixtures";

// Every file that is refused, each for its own reason, and files made to cost a server dearly.

const fixture = (name: string): Uint8Array =>
  new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));

/** Why a file is refused. */
function refusal(data: Uint8Array, limits: WordReadLimits = TEST_LIMITS): string {
  try {
    readWordFile(data, limits);
  } catch (error) {
    if (error instanceof WordFileError) return error.reason;
    throw error;
  }
  return "read";
}

/** How many columns each line of a table has. */
const columnsOf = (body: string) =>
  markdownOf(body)
    .trimEnd()
    .split("\n")
    .map((line) => line.split("|").length - 2);

const refused = (input: WordInput, limits?: WordReadLimits) => refusal(wordFile(input), limits);

/** The sizes a zip declares for its parts, overwritten with `size`: its directory and local headers. */
function declaring(data: Uint8Array, name: string, size: number): Uint8Array {
  const out = Buffer.from(data);
  const wanted = Buffer.from(name);
  for (const [signature, sizeAt, lengthAt, nameAt] of [
    [0x04034b50, 22, 26, 30],
    [0x02014b50, 24, 28, 46],
  ] as const) {
    for (let at = 0; at + nameAt < out.length; at++) {
      if (out.readUInt32LE(at) !== signature) continue;
      const length = out.readUInt16LE(at + lengthAt);
      if (out.subarray(at + nameAt, at + nameAt + length).equals(wanted))
        out.writeUInt32LE(size, at + sizeAt);
    }
  }
  return new Uint8Array(out);
}

describe("what is no .docx file is told by its content", () => {
  test("a .doc file of Word 97 to 2003 is recognised", () => {
    expect(refusal(fixture("word-97.doc"))).toBe("old_format");
  });

  test("a file with a password", () => {
    expect(refusal(fixture("word-encrypted.docx"))).toBe("encrypted");
    const locked = Buffer.from(wordFile({ body: p("x") }));
    for (let at = 0; at + 46 < locked.length; at++)
      if (locked.readUInt32LE(at) === 0x02014b50) locked.writeUInt16LE(1, at + 8);
    expect(refusal(new Uint8Array(locked))).toBe("encrypted");
  });

  test("other files", () => {
    for (const data of [
      new Uint8Array(),
      new TextEncoder().encode("Nur Text"),
      new TextEncoder().encode("{\\rtf1 Text}"),
      png(1),
      fixture("excel.xls"),
      fixture("excel.xlsx"),
      fixture("libreoffice.ods"),
      zip(xlsxParts([])),
      zipped({ "text.txt": "x" }),
    ])
      expect(refusal(data)).toBe("not_word");
  });

  test("a template is no document", () => {
    const type = "application/vnd.openxmlformats-officedocument.wordprocessingml.template.main+xml";
    expect(refused({ body: p("x"), type })).toBe("not_word");
  });

  test("macros, by the type of the file, by a part and by the type of a part", () => {
    const type = "application/vnd.ms-word.document.macroEnabled.main+xml";
    expect(refused({ body: p("x"), type })).toBe("macros");
    expect(refused({ body: p("x"), parts: { "word/vbaProject.bin": "x" } })).toBe("macros");
    const parts = wordParts({ body: p("x") });
    const types = String(parts["[Content_Types].xml"]).replace(
      "</Types>",
      '<Override PartName="/word/harmlos.bin" ContentType="application/vnd.ms-office.vbaProject"/></Types>',
    );
    expect(refusal(zipped({ ...parts, "[Content_Types].xml": types }))).toBe("macros");
  });

  test("a file without a text or a picture", () => {
    expect(refused({ body: p("") + p(r("geheim", "<w:vanish/>")) })).toBe("empty");
  });
});

describe("damaged files are never read in part", () => {
  const whole = wordFile({ body: p("Text") });

  test("cut off anywhere", () => {
    for (let end = 4; end < whole.length; end += 97)
      expect(["damaged", "not_word"]).toContain(refusal(whole.subarray(0, end)));
  });

  test("a changed byte", () => {
    const parts = wordParts({ body: p("Text") });
    const stored = Buffer.from(zip({ ...parts }));
    const at = stored.indexOf("PK\x01\x02", 0, "latin1");
    // The checksum of the first part, as the directory names it.
    stored.writeUInt8(stored.readUInt8(at + 16) ^ 1, at + 16);
    expect(refusal(new Uint8Array(stored))).toBe("damaged");
  });

  test.each([
    ["an open element", "<w:p>"],
    ["a paragraph in a paragraph", `<w:p>${p("x")}</w:p>`],
    ["a table in a paragraph", `<w:p>${tbl(tr(tc(p("x"))))}</w:p>`],
    ["a cell without a row", tc(p("x"))],
    ["a row without a table", tr()],
    ["a row in a row", tbl(`<w:tr>${tc(p("weg"))}${tr(tc(p("x")))}</w:tr>`)],
    [
      "a field without an end that would swallow the rest",
      `<w:p><w:r><w:fldChar w:fldCharType="begin"/><w:instrText>TOC</w:instrText><w:fldChar w:fldCharType="separate"/></w:r></w:p>${p("x")}`,
    ],
  ])("%s", (_, body) => {
    expect(refused({ body })).toBe("damaged");
  });

  test.each(["w:pPr", "w:rPr", "w:trPr"])("a stray cell in %s ends no other cell", (properties) => {
    const stray = `<${properties}><w:tc/><${properties}/><w:tbl/><w:tr/><w:p/></${properties}>`;
    const inRow = properties === "w:trPr" ? stray : "";
    const inParagraph = properties === "w:pPr" ? stray : "";
    const inRun = properties === "w:rPr" ? stray : "";
    const text = (content: string) =>
      `<w:p>${inParagraph}<w:r>${inRun}<w:t>${content}</w:t></w:r></w:p>`;
    const body =
      text("davor") +
      tbl(`<w:tr>${inRow}${tc(text("a"))}${tc(text("b"))}</w:tr>`, tr(tc(p("c")), tc(p("d")))) +
      p("danach");
    expect(markdownOf(body)).toBe("davor\n\n| a | b |\n| --- | --- |\n| c | d |\n\ndanach\n");
  });

  test("a missing or unreadable text part", () => {
    const { "word/document.xml": _, ...without } = wordParts({ body: p("x") });
    expect(refusal(zipped(without))).toBe("damaged");
    expect(
      refused({ body: "", parts: { "word/document.xml": new Uint8Array([0xff, 0xfe, 0x3c]) } }),
    ).toBe("damaged");
  });
});

describe("hostile files", () => {
  test("entities are not read, neither expanded nor from outside", () => {
    for (const declared of [
      '<!DOCTYPE x [<!ENTITY a "aaaa"><!ENTITY b "&a;&a;&a;&a;">]>',
      '<!DOCTYPE x SYSTEM "https://example.com/x.dtd">',
      '<!doctype x [<!ENTITY a SYSTEM "file:///etc/passwd">]>',
    ]) {
      const document = `<?xml version="1.0"?>${declared}<w:document ${NAMESPACES}><w:body>${p("<w:r><w:t>&b;</w:t></w:r>")}</w:body></w:document>`;
      expect(refused({ body: "", parts: { "word/document.xml": document } })).toBe("damaged");
      const styles = `${declared}<w:styles ${NAMESPACES}/>`;
      expect(refused({ body: p("x"), styles: "", parts: { "word/styles.xml": styles } })).toBe(
        "damaged",
      );
    }
  });

  test("a file over the limit is refused before anything else", () => {
    const limits = { ...TEST_LIMITS, maxBytes: 100 };
    expect(refusal(fixture("word.docx"), limits)).toBe("too_large");
  });

  test("a small file that unpacks to a huge size, also in a part nobody reads", () => {
    const bomb = { "word/media/leer.bin": new Uint8Array(TEST_LIMITS.maxUnpackedBytes) };
    const data = wordFile({ body: p("x"), parts: bomb });
    expect(data.length).toBeLessThan(TEST_LIMITS.maxBytes);
    expect(refusal(data)).toBe("unpacked_too_large");
    const limits = { ...TEST_LIMITS, maxXmlBytes: 10_000 };
    expect(refused({ body: p("x".repeat(20_000)) }, limits)).toBe("unpacked_too_large");
  });

  test("a part that hides its size is unpacked no further than it says", () => {
    const parts = { "word/media/a.png": new Uint8Array(4 * 1024 * 1024) };
    const body = p(r("x") + drawing("a"));
    const data = wordFile({ body, links: { a: ["image", "media/a.png"] }, parts });
    expect(refusal(declaring(data, "word/media/a.png", 100))).toBe("damaged");
    expect(refusal(declaring(data, "word/document.xml", 10))).toBe("damaged");
  });

  test("a text longer than a document may be, before and after it is written", () => {
    const limits = { ...TEST_LIMITS, maxTextBytes: 1000 };
    expect(refused({ body: p("x".repeat(990)) }, limits)).toBe("read");
    expect(refused({ body: p("x".repeat(1001)) }, limits)).toBe("text_too_long");
    // Two bytes per letter, and a backslash per star.
    expect(refused({ body: p("ü".repeat(600)) }, limits)).toBe("text_too_long");
    expect(refused({ body: p("*".repeat(600)) }, limits)).toBe("text_too_long");
  });

  test("cells that a few bytes claim by the million", () => {
    const wide = tc(p("x"), '<w:gridSpan w:val="999999999"/>');
    // A cell spans 63 columns at most, as in Word.
    expect(columnsOf(tbl(tr(wide), tr(wide)))).toEqual([63, 63, 63]);
    expect(refused({ body: tbl(tr(...Array.from({ length: 100 }, () => wide))) })).toBe("damaged");
    // Refused at the 501st column, not once all thirty million are there.
    const empty = tc("", '<w:gridSpan w:val="63"/>');
    expect(refused({ body: tbl(tr(empty.repeat(500_000))) })).toBe("damaged");
    const skipped = '<w:tr><w:trPr><w:gridBefore w:val="63"/></w:trPr>';
    expect(columnsOf(tbl(`${skipped}${tc(p("x")).repeat(437)}</w:tr>`))).toEqual([500, 500]);
    expect(refused({ body: tbl(`${skipped}${tc(p("x")).repeat(438)}</w:tr>`) })).toBe("damaged");
    const rows = Array.from({ length: 20_000 }, () => tr(tc("")));
    const row = tr(...Array.from({ length: 7 }, () => wide), tc(p("x")));
    expect(refused({ body: tbl(row, ...rows) })).toBe("text_too_long");
  });

  test("tables in tables, lists and styles without end", () => {
    let nested = p("x");
    for (let depth = 0; depth < 50; depth++) nested = tbl(tr(tc(nested)));
    expect(refused({ body: nested })).toBe("damaged");
    const styles = Array.from(
      { length: 5000 },
      (_, at) =>
        `<w:style w:type="paragraph" w:styleId="s${at}"><w:basedOn w:val="s${at + 1}"/></w:style>`,
    ).join("");
    expect(markdownOf(p("x", '<w:pStyle w:val="s0"/>'), { styles })).toBe("x\n");
    const lists = numbering(
      list(1, [["decimal", "%1."]], {
        1: '<w:lvlOverride w:ilvl="0"><w:startOverride w:val="999999999"/></w:lvlOverride>',
      }),
    );
    const body = p("a", inList(1)) + p("b", inList(1)) + p("c", inList(1, 8));
    // Nine digits are what Markdown takes for the number of a list.
    expect(markdownOf(body, { numbering: lists })).toBe("999999999. a\n999999999) b\n\nc\n");
  });

  // Together about half a second; the square of any of them would be minutes, past the test's timeout.
  test("texts whose cost would grow with the square of their length", () => {
    const long = 300_000;
    const heading = '<w:outlineLvl w:val="0"/>';
    const mixed = Array.from({ length: 40_000 }, (_, at) => r("ab", at % 2 ? "<w:b/>" : "<w:i/>"));
    expect(refused({ body: p(`a${" ".repeat(long)}b`) })).toBe("read");
    expect(refused({ body: p(`${"#".repeat(long)}b`, heading) })).toBe("read");
    expect(refused({ body: p(mixed.join("")) })).toBe("read");
    const open = '<w:fldChar w:fldCharType="begin"/>'.repeat(8000);
    expect(refused({ body: p(`<w:r>${open}</w:r>`) })).toBe("damaged");
  });

  // Half a second; asking every content control around each text would be past the test's timeout.
  test("links to one address, each with a password of its own", () => {
    const count = 5000;
    const links = Object.fromEntries(
      Array.from({ length: count }, (_, at) => [
        `l${at}`,
        ["hyperlink", `https://u:p${at}@example.com/`] as const,
      ]),
    );
    const body = p(
      Object.entries(links)
        .map(([id, [, target]]) => `<w:hyperlink r:id="${id}">${r(target)}</w:hyperlink>`)
        .join(""),
    );
    const text = markdownOf(body, { links });
    expect(text).not.toContain("u:p");
    expect(text).toContain("https://example.com/");
  });

  test("texts in content controls without end", () => {
    const depth = 300_000;
    const nested = `<w:sdtContent>${r("a")}`.repeat(depth) + "</w:sdtContent>".repeat(depth);
    expect(refused({ body: p(nested) })).toBe("read");
  });
});
