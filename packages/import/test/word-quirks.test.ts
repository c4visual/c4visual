import { describe, expect, test } from "vitest";
import {
  drawing,
  inList,
  list,
  lostOf,
  markdownOf,
  numbering,
  p,
  png,
  r,
  read,
  styled,
  tbl,
  tc,
  tr,
  type WordInput,
} from "./word-fixtures";

// What Word, Google Docs, LibreOffice and pandoc write in ways of their own.

const field = (instruction: string, result?: string, begin = "") =>
  [
    `<w:r><w:fldChar w:fldCharType="begin">${begin}</w:fldChar></w:r>`,
    `<w:r><w:instrText>${instruction}</w:instrText></w:r>`,
    result === undefined ? "" : `<w:r><w:fldChar w:fldCharType="separate"/></w:r>${r(result)}`,
    '<w:r><w:fldChar w:fldCharType="end"/></w:r>',
  ].join("");

/** The Markdown and what was lost. */
const both = (input: WordInput) => [read(input).markdown, lostOf(input)];

test("Google Docs names its heading styles and says nothing else", () => {
  const styles = [1, 2]
    .map(
      (level) =>
        `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:pPr><w:keepNext/></w:pPr></w:style>`,
    )
    .join("");
  const body = p("Kapitel", styled("Heading1")) + p("Abschnitt", styled("Heading2"));
  expect(markdownOf(body, { styles })).toBe("# Kapitel\n\n## Abschnitt\n");
});

describe("content controls", () => {
  const control = (properties: string, content: string) =>
    `<w:sdt><w:sdtPr>${properties}</w:sdtPr><w:sdtContent>${content}</w:sdtContent></w:sdt>`;

  test("around a cell: what is left out leaves its cell in place", () => {
    const body = tbl(
      tr(tc(p("Name")), tc(p("Datum")), tc(p("Stand"))),
      `<w:tr>${control("<w:showingPlcHdr/>", tc(p("Klicken")))}${tc(p("1.2."))}${tc(p("offen"))}</w:tr>`,
      `<w:tr>${control('<w:dataBinding w:xpath="/ns1:coreProperties[1]/ns0:creator[1]"/>', tc(p("Erika Beispiel")))}${control("", tc(p("2.2.")))}${tc(p("fertig"))}</w:tr>`,
    );
    expect(both({ body })).toEqual([
      "| Name | Datum | Stand |\n| --- | --- | --- |\n|  | 1.2. | offen |\n|  | 2.2. | fertig |\n",
      { property_field: 1 },
    ]);
  });

  test("one without a content does not speak for the next", () => {
    const empty = "<w:sdt><w:sdtPr><w:showingPlcHdr/></w:sdtPr></w:sdt>";
    const next = `<w:sdt><w:sdtContent>${p("Text")}</w:sdtContent></w:sdt>`;
    expect(both({ body: empty + next })).toEqual(["Text\n", {}]);
  });

  test("a field keeps what somebody has filled in, and only a hint is left out", () => {
    const field = (properties: string) =>
      both({ body: control(properties, p("Halle 7")) + p("danach") });
    const said = (value: string) => `<w:showingPlcHdr w:val="${value}"/>`;
    for (const filled of ["", said("0"), said("false"), said("off")])
      expect([filled, field(filled)]).toEqual([filled, ["Halle 7\n\ndanach\n", {}]]);
    for (const hint of ["<w:showingPlcHdr/>", said("1"), said("true"), said("on")])
      expect([hint, field(hint)]).toEqual([hint, ["danach\n", {}]]);
  });

  test("in one that is left out, and the text behind them", () => {
    const inner = control("", p("innen")) + control("<w:showingPlcHdr/>", p("Klicken"));
    const body = control("<w:showingPlcHdr/>", inner + p("Klicken")) + p("danach");
    expect(both({ body })).toEqual(["danach\n", {}]);
  });
});

describe("numbers", () => {
  const LEVELS = [
    ["decimal", "%1."],
    ["decimal", "%2."],
    ["decimal", "%3."],
  ] as const;

  test("pandoc starts every list anew on every level it does not use", () => {
    const starts = [0, 1, 2]
      .map(
        (level) => `<w:lvlOverride w:ilvl="${level}"><w:startOverride w:val="1"/></w:lvlOverride>`,
      )
      .join("");
    const lists = numbering(list(1, LEVELS, { 1: starts, 2: starts, 3: starts }));
    const body = [
      p("A", inList(1)),
      p("a", inList(2, 1)),
      p("b", inList(2, 1)),
      p("B", inList(1)),
      p("C", inList(1)),
      p("X", inList(3)),
    ].join("");
    expect(markdownOf(body, { numbering: lists })).toBe(
      "1. A\n   1. a\n   2. b\n2. B\n3. C\n1) X\n",
    );
  });

  test("a level that never starts anew, or only after a higher one", () => {
    const [abstract, nums] = list(1, LEVELS);
    const body = [
      p("A", inList(1)),
      p("a", inList(1, 1)),
      p("B", inList(1)),
      p("b", inList(1, 1)),
      p("x", inList(1, 2)),
      p("c", inList(1, 1)),
      p("y", inList(1, 2)),
    ].join("");
    const restarting = (level: number, value: number) =>
      abstract.replace(`<w:lvlText w:val="%${level}."/>`, `$&<w:lvlRestart w:val="${value}"/>`);
    expect(markdownOf(body, { numbering: restarting(2, 0) + nums })).toBe(
      "1. A\n   1. a\n\n2. B\n\n   2. b\n      1. x\n   3. c\n      1. y\n",
    );
    expect(markdownOf(body, { numbering: restarting(3, 1) + nums })).toBe(
      "1. A\n   1. a\n2. B\n   1. b\n      1. x\n\n   2. c\n\n      2. y\n",
    );
  });

  test("a format of its own, which Word writes beside a plain one", () => {
    const [abstract, nums] = list(1, [["decimal", "%1."]]);
    const own = abstract.replace(
      '<w:numFmt w:val="decimal"/>',
      '<mc:AlternateContent><mc:Choice Requires="w14"><w:numFmt w:val="custom" w:format="001, 002"/></mc:Choice><mc:Fallback>$&</mc:Fallback></mc:AlternateContent>',
    );
    expect(both({ body: p("A", inList(1)), numbering: own + nums })).toEqual([
      "1. A\n",
      { numbering: 1 },
    ]);
  });
});

describe("two ways to say the same", () => {
  test("an emoji stands in the older one, and one without it is counted", () => {
    const emoji = `<w:r><mc:AlternateContent><mc:Choice Requires="w16se"><w16se:symEx xmlns:w16se="x"/></mc:Choice><mc:Fallback><w:t>😊</w:t></mc:Fallback></mc:AlternateContent></w:r>`;
    const model = `<w:r><mc:AlternateContent><mc:Choice Requires="am3d"><w:drawing/></mc:Choice></mc:AlternateContent></w:r>`;
    expect(both({ body: p(r("Gut ") + emoji + model) })).toEqual(["Gut 😊\n", { shape: 1 }]);
  });

  test("also inside the formats of a run, without unsettling what is around it", () => {
    const formatted =
      '<w:r><w:rPr><mc:AlternateContent><mc:Choice Requires="w16se"/><mc:Fallback><w:b/></mc:Fallback></mc:AlternateContent></w:rPr><w:t>fett</w:t></w:r>';
    const body = p(
      `<mc:AlternateContent><mc:Choice Requires="w14">${formatted}</mc:Choice><mc:Fallback>${r("doppelt")}</mc:Fallback></mc:AlternateContent>`,
    );
    expect(markdownOf(body)).toBe("**fett**\n");
    const hidden = r(
      "geheim",
      `${/<mc:AlternateContent>.*?<\/mc:AlternateContent>/.exec(formatted)?.[0]}<w:vanish/>`,
    );
    expect(both({ body: p(r("sichtbar") + hidden) })).toEqual(["sichtbar\n", { hidden_text: 1 }]);
  });
});

describe("fields", () => {
  test("boxes to tick and lists to choose from, of older forms", () => {
    const box = (state: string) =>
      field(" FORMCHECKBOX ", undefined, `<w:ffData><w:checkBox>${state}</w:checkBox></w:ffData>`);
    const choice = (chosen: string) =>
      field(
        " FORMDROPDOWN ",
        undefined,
        `<w:ffData><w:ddList>${chosen}<w:default w:val="0"/><w:listEntry w:val="rot"/><w:listEntry w:val="blau"/></w:ddList></w:ffData>`,
      );
    const body = [
      p(box('<w:default w:val="0"/><w:checked/>') + r(" geprüft")),
      p(box('<w:default w:val="1"/><w:checked w:val="0"/>') + r(" offen")),
      p(box('<w:default w:val="1"/>') + r(" vorbelegt")),
      p(r("Farbe: ") + choice('<w:result w:val="1"/>') + r(", ") + choice("")),
      p(r("Text: ") + field(" FORMTEXT ", "eingetragen")),
    ].join("");
    expect(both({ body })).toEqual([
      "☒ geprüft\n\n☐ offen\n\n☒ vorbelegt\n\nFarbe: blau, rot\n\nText: eingetragen\n",
      {},
    ]);
  });

  test("without a result in the file", () => {
    const body = p(
      [
        r("a"),
        field(' SYMBOL 252 \\f "Wingdings" \\s 11 '),
        field(' SYMBOL 252 \\f "Webdings" '),
        field(" EQ \\f(1;2) "),
        field(" MACROBUTTON Ohne [Namen eintragen] "),
        field(' XE "Stichwort" '),
        field(" PAGE "),
      ].join(""),
    );
    expect(both({ body })).toEqual([
      "a✓\\[Namen eintragen\\]\n",
      { equation: 1, symbol: 1, field: 1 },
    ]);
  });

  test("persons and paths from the properties, whichever field shows them", () => {
    const NAME = "Erika Beispiel";
    const body = p(
      [
        r("Von "),
        field(" DOCPROPERTY  Author  \\* MERGEFORMAT ", NAME),
        field(' DOCPROPERTY "Manager" ', NAME),
        field(" INFO  LastSavedBy ", NAME),
        field(" LASTSAVEDBY ", NAME),
        field(" FILENAME \\p ", "C:\\Users\\ebeispiel\\x.docx"),
        field(" TEMPLATE \\p ", "C:\\Users\\ebeispiel\\Vorlagen\\x.dotx"),
        field(' DOCPROPERTY "Version" ', "1.4"),
      ].join(""),
    );
    expect(both({ body })).toEqual(["Von 1.4\n", { property_field: 6 }]);
  });

  test("a paragraph of very many pieces that a tracked change joins with the next one", () => {
    const deleted = '<w:rPr><w:del w:id="1" w:author="x" w:date="2026-01-01T00:00:00Z"/></w:rPr>';
    const pieces = "<w:r><w:rPr><w:b/></w:rPr><w:t>a</w:t></w:r><w:r><w:t>b</w:t></w:r>".repeat(
      70_000,
    );
    const text = markdownOf(
      `<w:p><w:pPr>${deleted}</w:pPr>${pieces}</w:p><w:p><w:r><w:t>Ende</w:t></w:r></w:p>`,
    );
    expect(text.endsWith("bEnde\n")).toBe(true);
  });

  test("the end of a link in a text that was deleted", () => {
    const body =
      p(
        `<w:r><w:fldChar w:fldCharType="begin"/><w:instrText> HYPERLINK "https://example.com/a" \\l "teil" </w:instrText><w:fldChar w:fldCharType="separate"/></w:r>${r("hier")}<w:del><w:r><w:delText>weg</w:delText><w:fldChar w:fldCharType="end"/></w:r></w:del>${r(" weiter")}`,
      ) + p("Text");
    expect(markdownOf(body)).toBe("[hier](https://example.com/a#teil) weiter\n\nText\n");
  });
});

describe("pictures", () => {
  const files = { links: { a: ["image", "a.png"] }, parts: { "word/a.png": png(1) } } as const;
  const box = (content: string) =>
    `<w:r><w:drawing><wp:inline><a:graphic><wps:wsp><wps:txbx><w:txbxContent>${content}</w:txbxContent></wps:txbx></wps:wsp></a:graphic></wp:inline></w:drawing></w:r>`;

  test("in a text box come out, with or without its caption", () => {
    const body = p(r("x ") + box(p(drawing("a", { alt: "Maske" }))));
    expect(both({ body, ...files })).toEqual([
      expect.stringMatching(/^x !\[Maske]\(picture:[0-9a-f]{64}\)\n$/),
      {},
    ]);
    const captioned = p(r("x ") + box(p(drawing("a")) + p("Bild 1")) + r(" y"));
    expect(both({ body: captioned, ...files })).toEqual([
      expect.stringMatching(/^x !\[]\(picture:[0-9a-f]{64}\) y\n$/),
      { text_box: 1 },
    ]);
  });

  test("in a hidden run of a text box stay hidden", () => {
    const hidden = drawing("a").replace("<w:r>", "<w:r><w:rPr><w:vanish/></w:rPr>");
    const body = p(r("x ") + box(p(hidden) + p(r("geheim", "<w:vanish/>"))));
    expect(both({ body, ...files })).toEqual(["x\n", { hidden_text: 1 }]);
  });

  test("lose a link around them, and that is said", () => {
    const links = { ...files.links, l: ["hyperlink", "https://example.com/"] } as const;
    const body = p(`<w:hyperlink r:id="l">${drawing("a")}</w:hyperlink>`);
    expect(lostOf({ body, parts: files.parts, links })).toEqual({ link: 1 });
  });
});

describe("text", () => {
  test("behind characters with a reading aid, in the same run", () => {
    const ruby = `<w:ruby><w:rt>${r("とう")}</w:rt><w:rubyBase>${r("東", "<w:b/>")}</w:rubyBase></w:ruby>`;
    const body = p(`<w:r><w:rPr><w:i/></w:rPr>${ruby}<w:t>京</w:t></w:r>`);
    // The bold sign, then the italic one of the run around it.
    expect(markdownOf(body)).toBe("**東***京*\n");
  });

  test("words stay apart at a page break and at a tab to the margin", () => {
    const body = p(
      `${r("Ende")}<w:r><w:br w:type="page"/></w:r>${r("Anfang")}<w:r><w:ptab/></w:r>${r("rechts")}`,
    );
    expect(markdownOf(body)).toBe("Ende Anfang rechts\n");
  });

  test("letters of a symbol font are signs", () => {
    const wingdings = '<w:rFonts w:ascii="Wingdings" w:hAnsi="Wingdings"/>';
    const body = p(
      `${r("ü \uf0e0 q", wingdings)}${r(" ü", '<w:rFonts w:ascii="Arial"/>')}${r("\uf0fc")}`,
    );
    expect(both({ body })).toEqual(["✓ → ü\n", { symbol: 1 }]);
  });

  test("a heading in a frame stays one, and in a table it is a text", () => {
    const heading = p("Achtung", '<w:outlineLvl w:val="1"/>');
    expect(markdownOf(tbl(tr(tc(heading + p("heiß")))))).toBe("## Achtung\n\nheiß\n");
    expect(markdownOf(tbl(tr(tc(heading), tc(p("x")))))).toBe("| Achtung | x |\n| --- | --- |\n");
  });

  test("the font Symbol: letters are Greek, digits and brackets stay, a sign is looked up once", () => {
    const symbol = '<w:rFonts w:ascii="Symbol"/>';
    const times = `<w:r><w:rPr>${symbol}</w:rPr><w:sym w:font="Symbol" w:char="F0B4"/></w:r>`;
    const body = p(r("(10 + 5)", symbol) + times + r("2 = 30 mW", symbol));
    expect(both({ body })).toEqual(["(10 + 5)×2 = 30 μΩ\n", {}]);
  });

  test("a numbered heading keeps its number in a table and loses it in a frame", () => {
    const lists = numbering(list(1, [["decimal", "%1."]]));
    const heading = p("Achtung", `${inList(1)}<w:outlineLvl w:val="1"/>`);
    expect(both({ body: tbl(tr(tc(heading), tc(p("x")))), numbering: lists })).toEqual([
      "| 1. Achtung | x |\n| --- | --- |\n",
      {},
    ]);
    expect(both({ body: tbl(tr(tc(heading))), numbering: lists })).toEqual([
      "## Achtung\n",
      { numbering: 1 },
    ]);
  });

  test("a hidden row is hidden", () => {
    const body = tbl(
      tr(tc(p("a")), tc(p("b"))),
      `<w:tr><w:trPr><w:hidden/></w:trPr>${tc(p("geheim"))}${tc(p("geheim"))}</w:tr>`,
    );
    expect(both({ body })).toEqual(["| a | b |\n| --- | --- |\n", { hidden_text: 1 }]);
  });
});

test("one line and two lines through a text are two switches, and one that is off leaves the other", () => {
  const lost = (format: string, styles = "") => both({ body: p(r("Text", format)), styles })[1];
  for (const struck of [
    "<w:strike/>",
    "<w:dstrike/>",
    '<w:strike/><w:dstrike w:val="0"/>',
    '<w:dstrike/><w:strike w:val="false"/>',
  ])
    expect([struck, lost(struck)]).toEqual([struck, { strikethrough: 1 }]);
  expect(lost('<w:strike w:val="0"/><w:dstrike w:val="0"/>')).toEqual({});
  // A run takes back what its style says, with the same switch only.
  const style = `<w:style w:type="character" w:styleId="Gone"><w:name w:val="gone"/><w:rPr><w:strike/></w:rPr></w:style>`;
  expect(lost('<w:rStyle w:val="Gone"/><w:dstrike w:val="0"/>', style)).toEqual({
    strikethrough: 1,
  });
  expect(lost('<w:rStyle w:val="Gone"/><w:strike w:val="0"/>', style)).toEqual({});
});
