import { type Block, type Inline, picturesIn, safeHref } from "@c4visual/markdown";
import { parseMarkdown, readMarkdown } from "@c4visual/markdown/parse";
import { picturesOf } from "@c4visual/model";
import { expect, test } from "vitest";

const HASH = "ab".repeat(32);
const text = (value: string): Inline => ({ kind: "text", text: value });
const paragraph = (...children: Inline[]): Block => ({ kind: "paragraph", children });

test("reads the closed subset", () => {
  expect(
    parseMarkdown(
      [
        "# Bestellen",
        "**Fett**, _kursiv_ und `Code`\\",
        "neue Zeile",
        "",
        "3. Schritt\n   - Teil\n4. Schritt",
        "",
        "- [x] erledigt\n- [ ] offen",
        "",
        "| Schritt | Ergebnis |\n| :-- | --: |\n| 1 | **gut** |",
        "",
        "> Achtung",
        "",
        "```\n<b>x</b>\n```",
        "",
        "---",
      ].join("\n"),
    ),
  ).toEqual([
    { kind: "heading", level: 1, children: [text("Bestellen")] },
    paragraph(
      { kind: "strong", children: [text("Fett")] },
      text(", "),
      { kind: "emphasis", children: [text("kursiv")] },
      text(" und "),
      { kind: "code", text: "Code" },
      { kind: "break" },
      text("neue Zeile"),
    ),
    {
      kind: "list",
      ordered: true,
      start: 3,
      tight: true,
      items: [
        {
          blocks: [
            paragraph(text("Schritt")),
            {
              kind: "list",
              ordered: false,
              start: 1,
              tight: true,
              items: [{ blocks: [paragraph(text("Teil"))] }],
            },
          ],
        },
        { blocks: [paragraph(text("Schritt"))] },
      ],
    },
    {
      kind: "list",
      ordered: false,
      start: 1,
      tight: true,
      items: [
        { checked: true, blocks: [paragraph(text("erledigt"))] },
        { checked: false, blocks: [paragraph(text("offen"))] },
      ],
    },
    {
      kind: "table",
      align: ["left", "right"],
      head: [[text("Schritt")], [text("Ergebnis")]],
      rows: [[[text("1")], [{ kind: "strong", children: [text("gut")] }]]],
    },
    { kind: "quote", blocks: [paragraph(text("Achtung"))] },
    { kind: "code", text: "<b>x</b>" },
    { kind: "rule" },
  ]);
});

test.each([
  ["https://example.com/a?b=1", "https://example.com/a?b=1"],
  ["HTTP://Example.com", "http://example.com/"],
  ["mailto:it@example.com", "mailto:it@example.com"],
  ["javascript:alert(1)", undefined],
  ["java\nscript:alert(1)", undefined],
  [" javascript:alert(1)", undefined],
  ["data:text/html,<script>alert(1)</script>", undefined],
  ["vbscript:x", undefined],
  ["file:///etc/passwd", undefined],
  ["blob:https://example.com/1", undefined],
  ["//example.com", undefined],
  ["/r/main/landscape", undefined],
  ["#oben", undefined],
  ["bild.png", undefined],
  ["", undefined],
])("a link to %j opens %j", (address, href) => {
  expect(safeHref(address)).toBe(href);
});

test("a link that may not open, and a picture from elsewhere, stay the text they are written as", () => {
  for (const written of [
    "[Klick](javascript:alert(1))",
    "[Klick](&#106;avascript:alert(1))",
    "<javascript:alert(1)>",
    "[Klick](/r/main)",
    "![Bild](https://example.com/a.png)",
    "![Bild](data:image/png;base64,AAAA)",
    "![Bild](picture:abc)",
    `![Bild](${HASH})`,
  ]) {
    expect(parseMarkdown(written), written).toEqual([paragraph(text(written))]);
  }
});

test("HTML and definitions of link targets are text", () => {
  const plain = (source: string) =>
    JSON.stringify(parseMarkdown(source)).includes('"kind":"link"') === false;
  expect(parseMarkdown("<b>fett</b>")).toEqual([paragraph(text("<b>fett</b>"))]);
  expect(parseMarkdown("<script>\nalert(1)\n</script>")).toEqual([
    paragraph(text("<script>\nalert(1)\n</script>")),
  ]);
  expect(parseMarkdown("<!-- Notiz -->")).toEqual([paragraph(text("<!-- Notiz -->"))]);
  expect(plain("[Klick][ziel]\n\n[ziel]: https://example.com")).toBe(true);
  expect(JSON.stringify(parseMarkdown("[ziel]: https://example.com"))).toContain("[ziel]: https");
});

test("shows exactly the pictures the server lists for a text", () => {
  const other = "CD".repeat(32);
  for (const source of [
    `![Maske](picture:${HASH})`,
    `Text ![Maske](picture:${other} "Titel") und \`![x](picture:${HASH})\``,
    `| a | b |\n|---|---|\n| ![x](picture:${HASH}) | 1 |`,
    `1. Schritt\n\n   ![x](picture:${HASH})\n\n> ![y](picture:${other})`,
    `\`\`\`\n![x](picture:${HASH})\n\`\`\``,
    `[![x](picture:${HASH})](https://example.com)`,
    `<div>![x](picture:${HASH})</div>`,
    `![x][bild]\n\n[bild]: picture:${HASH}`,
    `![x](PICTURE:${HASH})`,
    `ein \` allein\n===\n![x](picture:${HASH}) \``,
    `ein \` allein\n***\n![x](picture:${HASH}) \``,
    `Text\n\n    ![x](picture:${HASH})\n\n![y](picture:${other})`,
    `- a\n\n      ![x](picture:${HASH})\n\n    ![y](picture:${other})`,
    `Text\n    ![x](picture:${HASH})`,
    // The line below goes on with the paragraph of the quote.
    `> Hinweis\n    ![x](picture:${HASH})`,
    // No underline, since nothing stands above it.
    `===\n    ![x](picture:${HASH})`,
    `--\n    ![x](picture:${HASH})`,
  ]) {
    expect(picturesIn(parseMarkdown(source)), source).toEqual(picturesOf(source));
  }
});

test("what nests deeper than a page can show stays text", () => {
  const deep = JSON.stringify(parseMarkdown(`${"> ".repeat(200)}tief`));
  expect(deep.match(/"quote"/g)).toHaveLength(20);
  expect(deep).toContain("tief");
});

test("a text with more parts than a page can draw is none", () => {
  const wide = 1000;
  const row = `${"|a".repeat(wide)}|\n`;
  const table = (rows: number) => `${row}${"|-".repeat(wide)}|\n${row.repeat(rows)}`;
  expect(readMarkdown(table(10))).toHaveLength(1);
  expect(readMarkdown(table(60))).toBeNull();
  // Cells a row does not have are none: they are drawn as one.
  expect(readMarkdown(`${row}${"|-".repeat(wide)}|\n${"b\n".repeat(wide)}`)).toHaveLength(1);
});

test("an address inside a link's label is text, and a second byte order mark costs no character", () => {
  expect(parseMarkdown("[a <https://x.de> b](https://y.de)")).toEqual([
    paragraph({
      kind: "link",
      href: "https://y.de/",
      children: [text("a "), text("<https://x.de>"), text(" b")],
    }),
  ]);
  expect(JSON.stringify(parseMarkdown("\uFEFF\uFEFF[a](javascript:1) z"))).toContain(
    "[a](javascript:1)",
  );
});
