// The Markdown the app writes (#568): nothing of the closed subset is lost, whatever form the text came in, and there
// is one form: writing what was written changes nothing.
import { globSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Block } from "@c4visual/markdown";
import { MAX_PARTS, parseMarkdown } from "@c4visual/markdown/parse";
import { describe, expect, test } from "vitest";
import { docOf, treeOf } from "../src/features/document-editor/schema";
import { saysTheSame } from "../src/features/documents/same-text";
import { settledText, writeMarkdown } from "../src/features/documents/write-markdown";
import { randomMarkdown } from "./random-markdown";

const HASH = "0123456789abcdef".repeat(4);

/** The text as the app writes it, after checking that it says the same, is written only once and passes the editor. */
function written(text: string): string {
  const tree = parseMarkdown(text);
  const once = writeMarkdown(tree);
  const again = parseMarkdown(once);
  expect(saysTheSame(tree, again), `${text}\n→\n${once}`).toBe(true);
  expect(writeMarkdown(again)).toBe(once);
  const doc = docOf(tree);
  doc.check();
  expect(writeMarkdown(treeOf(doc)), text).toBe(once);
  return once;
}

describe("the texts of the example companies", () => {
  const examples = resolve(import.meta.dirname, "../../../examples");
  const files = globSync("*/{departments/*,catalog}/*/*.md", { cwd: examples });
  test("there are some", () => expect(files.length).toBeGreaterThan(10));
  test.each(files)("%s changes in its tables' second line at most", (file) => {
    const text = readFileSync(resolve(examples, file), "utf8").replaceAll("\r\n", "\n");
    expect(written(text)).toBe(
      text.replace(/^\|(?:---\|)+$/gm, (line) => `| ${line.slice(1, -1).split("|").join(" | ")} |`),
    );
  });
});

describe("one form", () => {
  test.each([
    [
      "marks and lists",
      "* eins\n* __zwei__\n\n1) a\n2) _b_\n",
      "- eins\n- **zwei**\n\n1. a\n2. *b*\n",
    ],
    ["a line broken in the file", "Ein Satz\nauf zwei Zeilen.\n", "Ein Satz auf zwei Zeilen.\n"],
    ["a break somebody wanted", "eins  \nzwei\n", "eins\\\nzwei\n"],
    ["a heading with a line under it", "Titel\n=====\n", "# Titel\n"],
    [
      "a table with padding",
      "|A  |  B|\n|:--|--:|\n|1|2|\n",
      "| A | B |\n| :-- | --: |\n| 1 | 2 |\n",
    ],
    [
      "a table's short row",
      "| A | B |\n|---|---|\n| 1 |\n",
      "| A | B |\n| --- | --- |\n| 1 |  |\n",
    ],
    ["a list that starts at 4", "4. vier\n5. fünf\n", "4. vier\n5. fünf\n"],
    ["a task list", "* [x] fertig\n* [ ] offen\n", "- [x] fertig\n- [ ] offen\n"],
    [
      "a picture in a step",
      `1. Maske öffnen\n\n   ![Maske](picture:${HASH})\n2. Sichern\n`,
      `1. Maske öffnen\n\n   ![Maske](picture:${HASH})\n\n2. Sichern\n`,
    ],
    [
      "a code block with its language",
      "~~~sql title\nSELECT *\n~~~\n",
      "```sql title\nSELECT *\n```\n",
    ],
    ["a line across", "a\n\n---\n\nb\n", "a\n\n***\n\nb\n"],
    [
      "the title of a link",
      "[x](https://a.example/b 'Titel')\n",
      '[x](https://a.example/b "Titel")\n',
    ],
    ["nothing", " \n\n", ""],
  ])("%s", (_name, text, form) => {
    expect(written(text)).toBe(form);
  });
});

test("what is no part of the subset stays the text it is written as", () => {
  for (const text of [
    "Zeile<br>zwei und <script>alert(1)</script>",
    "![fremd](https://example.com/x.png)",
    "[x](javascript:alert(1))",
    "[a]: https://example.com",
    "Feld C_ORDER_ID, 5 * 3 = 15, 2_000 und &nbsp;",
    "<div>\n\nText\n\n</div>",
  ])
    written(text);
});

// A third of them in each test, so that none takes its whole time on a slow machine.
test.each([0, 100, 200])("random texts of everything there is, from number %i on", (from) => {
  const next = randomMarkdown(568);
  const texts = Array.from({ length: from + 100 }, next).slice(from);
  expect(texts).toHaveLength(100);
  for (const text of texts) written(text);
});

test("a link whose label shows nothing keeps its address, as the page shows it", () => {
  expect(written("[` `](https://a.example/b)\n")).toBe("<https://a.example/b>\n");
});

test("a space that is left of a link when its label is deleted in the editor is no link", () => {
  const left: Block = {
    kind: "paragraph",
    children: [
      { kind: "text", text: "Siehe" },
      { kind: "link", href: "https://a.example/b", children: [{ kind: "text", text: " " }] },
      { kind: "text", text: "an" },
    ],
  };
  expect(writeMarkdown([left])).toBe("Siehe an\n");
  expect(writeMarkdown(treeOf(docOf([left])))).toBe("Siehe an\n");
});

test("a picture's description that goes on in the next line is one line", () => {
  expect(written(`![Maske\nmit Knopf](picture:${HASH})\n`)).toBe(
    `![Maske mit Knopf](picture:${HASH})\n`,
  );
});

describe("what the visual editor would lose keeps a text out of it", () => {
  const same = (a: string, b: string) => saysTheSame(parseMarkdown(a), parseMarkdown(b));
  const other = HASH.replace("0", "f");

  test.each([
    ["bold is gone", "Ware **sofort** prüfen", "Ware sofort prüfen"],
    ["italic is bold", "*sofort*", "**sofort**"],
    ["a link leads somewhere else", "[x](https://a.example)", "[x](https://b.example)"],
    ["a link is gone", "[x](https://a.example)", "x"],
    ["the title of a link is gone", '[x](https://a.example "alt")', "[x](https://a.example)"],
    ["a tick is flipped", "- [ ] geprüft", "- [x] geprüft"],
    ["a box is gone", "- [ ] geprüft", "- geprüft"],
    ["another picture", `![Maske](picture:${HASH})`, `![Maske](picture:${other})`],
    ["another description", `![Maske](picture:${HASH})`, `![Knopf](picture:${HASH})`],
    ["a list starts elsewhere", "4. vier\n5. fünf", "1. vier\n2. fünf"],
    ["numbers became dots", "1. eins\n2. zwei", "- eins\n- zwei"],
    ["a step is deeper", "- a\n- b", "- a\n  - b"],
    ["a heading of another level", "# Ablauf", "## Ablauf"],
    ["another cell", "| A |\n|---|\n| 1 |", "| A |\n|---|\n| 2 |"],
    ["a column is aligned otherwise", "| A |\n|---|\n| 1 |", "| A |\n|--:|\n| 1 |"],
    ["a break is gone", "eins\\\nzwei", "eins zwei"],
    ["a space in a code is gone", "`a  b`", "`a b`"],
    ["the language of a code is gone", "```sql\nx\n```", "```\nx\n```"],
    ["a quote is none", "> Achtung", "Achtung"],
    ["a line across is gone", "a\n\n***\n\nb", "a\n\nb"],
  ])("%s", (_name, before, after) => {
    expect(same(before, after)).toBe(false);
    expect(same(before, before)).toBe(true);
  });

  test.each([
    ["the space between entries", "- a\n- b", "- a\n\n- b"],
    ["lines broken elsewhere", "Ein Satz\nauf zwei Zeilen.", "Ein Satz auf\nzwei Zeilen."],
    ["marks in another order", "***x***", "**_x_**"],
    ["a short row", "| A | B |\n|---|---|\n| 1 |", "| A | B |\n|---|---|\n| 1 | |"],
  ])("not %s", (_name, before, after) => expect(same(before, after)).toBe(true));

  test("a text goes into it with its tree and its one form, and not when it has too many parts", () => {
    expect(settledText("* a\n* __b__")).toEqual({
      tree: parseMarkdown("* a\n* __b__"),
      written: "- a\n- **b**\n",
    });
    // Each piece of code and each space after it is a part: the quickest text to read that has more than all that are allowed.
    expect(settledText("`a` ".repeat(MAX_PARTS / 2 + 1))).toBeNull();
  });
});
