// The Markdown the app writes (#568): nothing of the closed subset is lost, whatever form the text came in, and there
// is one form: writing what was written changes nothing.
import { globSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { docOf, treeOf } from "../src/features/document-editor/schema";
import { parseMarkdown } from "../src/features/documents/markdown-tree";
import { saysTheSame, writeMarkdown } from "../src/features/documents/write-markdown";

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

test("random texts of everything there is", () => {
  // A generator of its own, so that a failure names a text that fails again.
  let seed = 568;
  const next = (below: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return Math.floor((seed / 2147483648) * below);
  };
  const pick = <T>(all: readonly T[]): T => all[next(all.length)] as T;
  const words = [
    "Bestellung",
    "a",
    "*",
    "**",
    "_x_",
    "#",
    "1.",
    "-",
    "|",
    "`",
    "[",
    "](",
    "!",
    "<b>",
    "&amp;",
    "\\",
    "„x“",
    "100 %",
    "+",
    "~",
    ":",
    ">",
    "=",
    "---",
  ];
  const inline = (depth: number): string => {
    const parts = Array.from({ length: 1 + next(4) }, () => {
      const kind = depth > 2 ? 0 : next(9);
      if (kind === 1) return `**${inline(depth + 1)}**`;
      if (kind === 2) return `*${inline(depth + 1)}*`;
      if (kind === 3) return `[${inline(depth + 1)}](https://example.com/a_b?c=${next(9)})`;
      if (kind === 4) return `![${pick(words)} Bild](picture:${HASH})`;
      if (kind === 5) return `\`${pick(["x", "a|b", "a`b", " "])}\``;
      if (kind === 6) return `${pick(words)}\\\n${pick(words)}`;
      if (kind === 7) return `${pick(words)}\n${pick(words)}`;
      return pick(words);
    });
    return parts.join(pick([" ", "", " "]));
  };
  const indented = (text: string, by: string) => text.replace(/\n(?=[^\n])/g, `\n${by}`);
  const block = (depth: number): string => {
    const kind = depth > 2 ? next(3) : next(9);
    const line = () => inline(0).replaceAll("\n", " ");
    if (kind === 0) return `${"#".repeat(1 + next(6))} ${line()}`;
    if (kind === 3 || kind === 4) {
      const gap = pick(["\n", "\n\n"]);
      const start = next(3) * 4;
      return Array.from({ length: 1 + next(3) }, (_, at) => {
        const mark = kind === 3 ? pick(["-", "- [ ]", "- [x]"]) : `${start + at}.`;
        return `${mark} ${indented(blocks(depth + 1, gap), " ".repeat(kind === 3 ? 2 : `${start + at}. `.length))}`;
      }).join(gap);
    }
    if (kind === 5) return blocks(depth + 1, "\n\n").replace(/^/gm, "> ");
    if (kind === 6) {
      const row = () => `| ${line()} | ${line()} |`;
      return [
        row(),
        pick(["|---|---|", "|:-:|--:|"]),
        ...Array.from({ length: next(3) }, row),
      ].join("\n");
    }
    if (kind === 7)
      return `\`\`\`${pick(["", "sql", "js x=1"])}\n${pick(["a\n  b", "", "``` "])}\n\`\`\``;
    if (kind === 8) return `${line()}\n${pick(["===", "---"])}`;
    return inline(0);
  };
  const blocks = (depth: number, gap: string): string =>
    Array.from({ length: 1 + next(depth === 0 ? 5 : 2) }, () => block(depth)).join(gap);
  for (let round = 0; round < 300; round++) written(blocks(0, "\n\n"));
});
