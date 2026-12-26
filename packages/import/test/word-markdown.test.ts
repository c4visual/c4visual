import { describe, expect, test } from "vitest";
import type { Block, Inline, Paragraph, TextInline } from "../src/word/blocks";
import { writeMarkdown } from "../src/word/markdown";
import { htmlOf } from "./word-fixtures";

// What stands in a Word file must come out as the same text, whatever Markdown would read into it. The
// Markdown is read back by a strict CommonMark reader with GitHub's extensions.

const text = (value: string, format: Partial<TextInline> = {}): TextInline => ({
  kind: "text",
  text: value,
  bold: false,
  italic: false,
  ...format,
});

const paragraph = (inlines: readonly Inline[], more: Partial<Paragraph> = {}): Paragraph => ({
  kind: "paragraph",
  inlines,
  heading: 0,
  quote: false,
  ...more,
});

const item = (value: string, number?: number, level = 0, list = "1"): Paragraph =>
  paragraph([text(value)], { list: { list, level, number, plain: true } });

const decoded = (html: string) =>
  html
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");

/** The text between the tags. In it `<` is always written `&lt;`, so each one starts a tag. */
const betweenTags = (html: string) =>
  html
    .split("<")
    .map((part) => part.slice(part.indexOf(">") + 1))
    .join("");

/** The text a reader sees. */
const shown = (blocks: readonly Block[]) =>
  decoded(betweenTags(htmlOf(writeMarkdown(blocks))))
    .replace(/\s+/g, " ")
    .trim();

/** Numbers that look random and are the same in every run. */
function numbers(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return (state >>> 8) % below;
  };
}

describe("a text stays the same text", () => {
  const LINES = [
    "# keine Überschrift",
    "- kein Punkt",
    "+ kein Punkt",
    "* kein Punkt",
    "1. keine Liste",
    "12) keine Liste",
    "> kein Zitat",
    "---",
    "===",
    "***",
    "___",
    ":--",
    "| kein | Tisch |",
    "```",
    "~~~",
    "    kein Code",
    "<div>kein HTML</div>",
    "<!-- kein Kommentar -->",
    "<https://example.com>",
    "https://example.com/~user/a_b*c",
    "www.example.com/~user",
    "![kein Bild](picture:1)",
    "[kein Link](https://example.com)",
    "[kein]: https://example.com",
    "[^1]",
    "[ ] kein Haken",
    "&amp; &#65; &copy;",
    "C:\\Daten\\_neu\\*.* und \\\\server\\freigabe",
    "a*b*c _d_ e_f_g __h__ ~i~ ~~j~~",
    "`kein Code`",
    "5 < 6 > 4 & 3",
    "Preis: 5 * 3 = 15",
    "Achtung!",
  ];

  test.each(LINES)("%s", (value) => {
    const expected = value.trim();
    expect(shown([paragraph([text(value)])])).toBe(expected);
    expect(shown([paragraph([text(value)], { heading: 2 })])).toBe(expected);
    expect(shown([item(value, 1)])).toBe(expected);
    expect(shown([paragraph([text("davor"), { kind: "break" }, text(value)])])).toBe(
      `davor ${expected}`,
    );
    const cell = [paragraph([text(value)])];
    expect(shown([{ kind: "table", rows: [[cell, cell], [cell]] }])).toBe(
      `${expected} ${expected} ${expected}`,
    );
    const address = `picture:${"a".repeat(64)}`;
    const picture = writeMarkdown([paragraph([{ kind: "picture", address, alt: expected }])]);
    expect(decoded(htmlOf(picture))).toBe(`<p><img src="${address}" alt="${expected}" /></p>\n`);
  });

  test("any mix of marks, addresses, spaces, links and formats", () => {
    const next = numbers(7);
    const PIECES = [
      ..."ab ü1.*_-#>|~`[]()!<&\\:=+;^",
      " ",
      "wort",
      "1. ",
      "amp;",
      "http://a.b/",
      "www.a.b/",
      "a@b.de",
    ];
    for (let round = 0; round < 3000; round++) {
      const inlines = Array.from({ length: 1 + next(6) }, (): Inline => {
        if (next(8) === 0) return { kind: "break" };
        const value = Array.from({ length: 1 + next(4) }, () => PIECES[next(PIECES.length)]);
        return text(value.join(""), {
          bold: next(3) === 0,
          italic: next(3) === 0,
          ...(next(6) === 0 ? { link: "https://e.x/" } : {}),
        });
      });
      const all = inlines
        .map((inline) => (inline.kind === "text" ? inline.text : " "))
        .join("")
        .replace(/\s+/g, " ")
        .trim();
      const content = paragraph(inlines, { quote: next(4) === 0 });
      const list = { list: "1", level: 0, number: next(2) === 0 ? 3 : undefined, plain: true };
      const blocks: Block[][] = [
        [content],
        [{ ...content, quote: false, list }],
        [{ kind: "table", rows: [[[content]], [[]]] }],
      ];
      const written = blocks[next(blocks.length)] ?? [];
      expect(shown(written), writeMarkdown(written)).toBe(all);
    }
  });
});

describe("formats", () => {
  const html = (...inlines: Inline[]) =>
    htmlOf(writeMarkdown([paragraph(inlines)])).replace(/^<p>|<\/p>\n$/g, "");
  const bold = (value: string) => text(value, { bold: true });
  const italic = (value: string) => text(value, { italic: true });

  test("bold and italic beside, around and in each other", () => {
    const both = (value: string) => text(value, { bold: true, italic: true });
    expect(html(bold("a"), italic("b"), bold("c"))).toBe(
      "<strong>a</strong><em>b</em><strong>c</strong>",
    );
    expect(html(text("x"), both("a"), text("y"))).toMatch(
      /^x(<em><strong>|<strong><em>)a(<\/strong><\/em>|<\/em><\/strong>)y$/,
    );
    expect(html(both("a"), italic("b"))).toBe("<em><strong>a</strong>b</em>");
    expect(html(bold("a "), both("b"), bold(" c"))).toBe("<strong>a <em>b</em> c</strong>");
    expect(html(italic("a "), both("b"), italic(" c"))).toBe("<em>a <strong>b</strong> c</em>");
    // Crossing each other, which Markdown cannot say: the longer part of the italic text stays italic.
    expect(html(bold("aa"), both("b"), italic("ccc"))).toBe("<strong>aab</strong><em>ccc</em>");
  });

  test("spaces and touching punctuation stand outside the marks", () => {
    expect(html(bold("Hinweis: "), text("weiter"))).toBe("<strong>Hinweis:</strong> weiter");
    expect(html(bold("Hinweis:"), text("weiter"))).toBe("<strong>Hinweis</strong>:weiter");
    expect(html(text("vor"), italic(" (nur) "), text("nach"))).toBe("vor <em>(nur)</em> nach");
    expect(html(text("vor"), bold(" "), text("nach"))).toBe("vor nach");
  });

  test("links keep their address and their format", () => {
    const link = { link: "https://example.com/a?b=1&c=%28x%29" };
    expect(html(text("Siehe!"), text(" das ", link), bold("Ende"))).toBe(
      'Siehe! <a href="https://example.com/a?b=1&amp;c=%28x%29">das</a> <strong>Ende</strong>',
    );
    expect(html(text("Los!"), text("hier", { ...link, bold: true }))).toBe(
      'Los!<a href="https://example.com/a?b=1&amp;c=%28x%29"><strong>hier</strong></a>',
    );
  });
});

describe("lists", () => {
  const lines = (...blocks: Block[]) => writeMarkdown(blocks).split("\n").slice(0, -1);
  const picture = paragraph([{ kind: "picture", address: "picture:1", alt: "" }]);

  test("a picture between two steps belongs to the step before it", () => {
    expect(
      lines(item("A", 1), picture, item("B", 2), item("C", 3), paragraph([text("D")])),
    ).toEqual(["1. A", "", "   ![](picture:1)", "", "2. B", "3. C", "", "D"]);
  });

  test("a heading ends a list, and the numbers go on behind it", () => {
    expect(
      lines(item("A", 1), paragraph([text("H")], { heading: 1 }), item("B", 2), item("C", 3)),
    ).toEqual(["1. A", "", "# H", "", "2. B", "3. C"]);
  });

  test("a list that starts anew right behind another one does not count on", () => {
    const html = htmlOf(
      writeMarkdown([item("A", 1), item("B", 2), item("C", 1, 0, "2"), item("D", 5, 0, "3")]),
    );
    expect(html.match(/<ol[^>]*>/g)).toEqual(["<ol>", "<ol>", '<ol start="5">']);
  });

  test("levels, also when one is left out, and other lists inside a step", () => {
    const html = htmlOf(
      writeMarkdown([
        item("A", 1),
        item("a", 1, 1),
        item("x", 4, 2),
        item("B", 2),
        item("p", undefined, 0, "9"),
        item("q", undefined, 2, "9"),
        item("C", 3),
      ]),
    ).replace(/\s*\n\s*/g, "");
    expect(html.replace(/<\/?p>/g, "")).toBe(
      '<ol><li>A<ol><li>a<ol start="4"><li>x</li></ol></li></ol></li><li>B<ul><li>p<ul><li>q</li></ul></li></ul></li><li>C</li></ol>',
    );
  });

  test("bullets pages apart do not swallow what stands between them", () => {
    expect(lines(item("A"), paragraph([text("Text")]), item("B"))).toEqual([
      "- A",
      "",
      "Text",
      "",
      "- B",
    ]);
  });

  test("lists in lists without end stay a text", () => {
    const deep = Array.from({ length: 2000 }, (_, at) => item(`${at}`, 1, 0, `${at}`));
    const blocks = [...deep, ...deep.map((_, at) => item("z", 2, 0, `${1999 - at}`))];
    expect(writeMarkdown(blocks).length).toBeLessThan(400_000);
  });
});

test("cells hold one line, and every row is as long as the longest", () => {
  const cell = (...blocks: Block[]) => blocks;
  expect(
    writeMarkdown([
      {
        kind: "table",
        rows: [
          [cell(paragraph([text("Nr.", { bold: true })]))],
          [
            cell(item("eins", 1), item("zwei", 2)),
            cell(paragraph([text("a"), { kind: "break" }, text("b")]), item("c")),
            cell({
              kind: "table",
              rows: [[cell(paragraph([text("x")])), cell(paragraph([text("y")]))]],
            }),
          ],
        ],
      },
    ]),
  ).toBe("| Nr. |  |  |\n| --- | --- | --- |\n| 1. eins 2. zwei | a b • c | x – y |\n");
});
