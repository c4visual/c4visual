// A hit of the search leads to a heading by its number (#665, #666). The server counts the lines of the text, the page the headings it draws: both have to
// come to the same number, or a link opens another place.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type Inline, numberedHeadings } from "@c4visual/markdown";
import { parseMarkdown } from "@c4visual/markdown/parse";
import { expect, test } from "vitest";
import { passagesOf } from "../src/search/passages.ts";

const plain = (nodes: readonly Inline[]): string =>
  nodes
    .map((node) => ("children" in node ? plain(node.children) : "text" in node ? node.text : ""))
    .join("");

/** The headings the page draws as such: those of the text itself (`arrive-at-heading.ts` of the web app). */
const drawn = (text: string) =>
  parseMarkdown(text).flatMap((block) => (block.kind === "heading" ? [plain(block.children)] : []));

/** Each heading a passage names, by its number, against the one drawn with this number. */
function pairsOf(text: string) {
  const headings = drawn(text);
  return passagesOf("Titel", text).flatMap(({ heading, path }) =>
    heading === 0 || path.length < 2 ? [] : [[path.at(-1), headings[heading - 1]] as const],
  );
}

const COMPANY = join(import.meta.dirname, "../../../examples/demo-company");
const texts = readdirSync(COMPANY, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".md"))
  .map((file) => [file, readFileSync(join(COMPANY, file), "utf8")] as const);

test("every document and page of the demo company counts the same on both sides", () => {
  const pairs = texts.flatMap(([, text]) => pairsOf(text));
  expect(pairs.length).toBeGreaterThan(50);
  expect(pairs.filter(([searched, shown]) => searched !== shown)).toEqual([]);
});

test.each([
  ["code", "# A\n\n```sh\n# kein Titel\n```\n\n## B\n\nText."],
  ["a quotation and a list", "# A\n\n> # Zitat\n\n- # Punkt\n\n## B\n\nText."],
  ["an underlined one", "A\n===\n\nText.\n\nB\n---\n\nText."],
  ["a line across", "# A\n\nText.\n\n---\n\n## B\n\nText."],
])("%s does not shift the count", (_, text) => {
  expect(pairsOf(text).at(-1)).toEqual(["B", "B"]);
});

test("the page numbers the lines as the search does", () => {
  const odd =
    "# A\n\n1. x\n\n   ### In einer Liste\n\n- Punkt\n---\n\n> Zitat\n---\n\n#\n\nZwei\nZeilen\n---\n\nB\n===\n\n```\n# nein\n```\n\n## C\n\nText.";
  for (const text of [odd, ...texts.map(([, one]) => one)]) {
    const named = numberedHeadings(text);
    for (const { heading, path } of passagesOf("Titel", text))
      if (heading > 0 && path.length > 1)
        expect(named[heading - 1]?.replace(/[`*]/g, "").trim()).toBe(path.at(-1));
  }
});

// A time that grows with the square of the length does not come to its end here.
test("a long line of tabs costs no more than its length", () => {
  expect(passagesOf("Titel", `#${"\t".repeat(500_000)}\rx`)).toEqual([
    { path: ["Titel", "x"], heading: 1, text: "" },
  ]);
});
