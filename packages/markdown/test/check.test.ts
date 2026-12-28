import { checkMarkdown, MAX_PARTS, parseMarkdown } from "@c4visual/markdown/parse";
import { expect, test } from "vitest";

const HASH = "ab".repeat(32);
const problems = (text: string) => [...checkMarkdown(text).problems].sort();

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
  expect(problems(text)).toEqual([]);
  expect(checkMarkdown(text).tree).toEqual(parseMarkdown(text));
});

test("HTML and definitions are text, so they are no problem", () => {
  expect(
    problems("<script>alert(1)</script>\n\n[ziel]: javascript:alert(1)\n\n<!-- x -->"),
  ).toEqual([]);
});

test.each([
  ["a link that may not open", "[Klick](javascript:alert(1))", ["link"]],
  ["a link inside the app", "[Klick](/r/main)", ["link"]],
  ["an address in a link's label", "[a <https://example.com> b](https://example.org)", ["link"]],
  ["a picture from elsewhere", "![Bild](https://example.com/a.png)", ["picture"]],
  ["a picture in a table", "| a |\n|---|\n| ![x](data:image/png;base64,AA) |", ["picture"]],
  ["quotes too deep", `${">".repeat(30)} x`, ["depth"]],
  ["lists too deep", `${"- ".repeat(30)}x`, ["depth"]],
  ["an unseen character", "Text\u200B", ["unseen"]],
  ["one written as a number", "Text&#8203;", ["unseen"]],
  ["one written as a name", "a&rlm;b", ["unseen"]],
  ["one in a description", `![a&#xE0041;b](picture:${HASH})`, ["unseen"]],
  ["one in a title", '[a](https://example.com "b&#8203;")', ["unseen"]],
  ["several", "[a](x) ![b](y) c&#8203;", ["link", "picture", "unseen"]],
])("names %s", (_, text, found) => {
  expect(problems(text)).toEqual(found);
});

test("a reference in code is shown as it is written", () => {
  expect(problems("`&#8203;`\n\n```\n&#8203;\n```")).toEqual([]);
});

test("more parts than a page can draw are no tree", () => {
  const columns = 1000;
  const row = `${"|a".repeat(columns)}|\n`;
  const text = `${row}${"|-".repeat(columns)}|\n${row.repeat(MAX_PARTS / columns)}`;
  expect(checkMarkdown(text)).toEqual({ tree: null, problems: new Set(["parts"]) });
});
