import { checkMarkdown, MAX_PARTS, parseMarkdown } from "@c4visual/markdown/parse";
import { expect, test } from "vitest";

const HASH = "ab".repeat(32);
const check = (text: string, maxParts = MAX_PARTS) => checkMarkdown(text, { maxParts });

test("a text in the subset has no problem, and its tree is the one a page shows", () => {
  const text = [
    "# Titel",
    `![Maske](picture:${HASH} "Titel") und [Hilfe](https://example.com)`,
    "- [x] erledigt\n  1. Teil",
    "| a | b |\n|---|---|\n| 1 | `<b>` |",
    "> Achtung &amp; Vorsicht",
    "```sql\nselect 1\n```",
    "می\u200Cخواهم ⚠\uFE0F",
  ].join("\n\n");
  expect(check(text)).toEqual({ tree: parseMarkdown(text), problems: [] });
});

test("HTML and definitions are text, so they are no problem", () => {
  const text = "<script>alert(1)</script>\n\n[ziel]: javascript:alert(1)\n\n<!-- x -->";
  expect(check(text).problems).toEqual([]);
});

test.each([
  ["a link that may not open", "a\n\n[Klick](javascript:alert(1))", [["link", 3]]],
  ["a link inside the app", "[Klick](/r/main)", [["link", 1]]],
  ["an address in a link's label", "[a <https://x.de> b](https://y.de)", [["link", 1]]],
  ["a picture from elsewhere", "![Bild](https://example.com/a.png)", [["picture", 1]]],
  ["a picture in a table", "| a |\n|---|\n| ![x](data:image/png;base64,AA) |", [["picture", 3]]],
  ["quotes too deep", `${">".repeat(30)} x`, [["depth", 1]]],
  ["lists too deep", `${"- ".repeat(30)}x`, [["depth", 1]]],
  ["an unseen character", "a\r\n\r\nText\u200B", [["unseen", 3]]],
  ["one written as a number", "a\n\nText&#8203;", [["unseen", 3]]],
  ["one in a later line of a paragraph", "a\nb\r\nc&#8203;", [["unseen", 3]]],
  ["one in the second line of a link", '[a](https://x.de\n"b&#8203;")', [["unseen", 1]]],
  ["one written as a name", "a&rlm;b", [["unseen", 1]]],
  ["one in a description", `![a&#xE0041;b](picture:${HASH})`, [["unseen", 1]]],
  ["one in a title", '[a](https://example.com "b&#8203;")', [["unseen", 1]]],
  ["one in the kind of a code", "```a&#8203;\nx\n```", [["unseen", 1]]],
  [
    "each problem once, at its first place",
    "[a](x)\n\n![b](y)\n\n[c](z) d&#8203;",
    [
      ["link", 1],
      ["picture", 3],
      ["unseen", 5],
    ],
  ],
])("names %s", (_, text, found) => {
  expect(check(text).problems.map(({ code, line }) => [code, line])).toEqual(found);
});

test("a link to another page of a source is one only where the caller says so", () => {
  const key = "0123456789abcdef".repeat(2);
  const text = `[Bestellung](page:${key})`;
  expect(checkMarkdown(text, { maxParts: 10, pageLinks: true })).toMatchObject({
    tree: [{ children: [{ kind: "link", href: `page:${key}` }] }],
    problems: [],
  });
  expect(
    checkMarkdown(`${text} [x](page:../a)`, { maxParts: 10, pageLinks: true }).problems,
  ).toEqual([{ code: "link", line: 1 }]);
  // In a document it reads as it always did.
  expect(check(text).problems).toEqual([{ code: "link", line: 1 }]);
  expect(parseMarkdown(text)).toEqual([{ kind: "paragraph", children: [{ kind: "text", text }] }]);
});

test("a reference in code is shown as it is written", () => {
  expect(check("`&#8203;`\n\n```\n&#8203;\n```").problems).toEqual([]);
});

test("more parts than the caller allows are no tree", () => {
  expect(check("a\n\nb", 4).problems).toEqual([]);
  expect(check("a\n\nb", 3)).toEqual({ tree: null, problems: [{ code: "parts" }] });
});

// The parser's own tree is as deep as the text: following it without a limit would overflow the stack.
test.each([
  ["quotes", `${">".repeat(8000)} x`],
  ["lists", `${"- ".repeat(700)}x`],
  ["marks", `${"*".repeat(3000)}a${"*".repeat(3000)}`],
  ["marks in a description", `![${"*".repeat(3000)}a${"*".repeat(3000)}](picture:${HASH})`],
  ["brackets", `${"[".repeat(20_000)}a${"](https://example.com)".repeat(20_000)}`],
])("deeply nested %s neither break the check nor give a deep tree", (_, text) => {
  const { tree } = check(text);
  expect(JSON.stringify(tree).split('":[').length).toBeLessThan(60);
});
