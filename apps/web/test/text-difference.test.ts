// What changed between two versions of a document's text (#570): nothing of either version is lost, and what stayed is
// not marked.
import { globSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { type Block, type Inline, parseMarkdown } from "../src/features/documents/markdown-tree";
import {
  type BlockDifference,
  type LineDifference,
  saysSomethingElse,
  textDifference,
} from "../src/features/documents/text-difference";

const [A, B] = ["a", "b"].map((letter) => letter.repeat(64)) as [string, string];

function difference(before: string, after: string): readonly BlockDifference[] {
  const parts = textDifference(parseMarkdown(before), parseMarkdown(after));
  if (parts === undefined) throw new Error("too long");
  return parts;
}

const words = (nodes: readonly Inline[]): string =>
  nodes
    .map((node) =>
      "children" in node
        ? words(node.children) || (node.kind === "link" ? node.href : "")
        : node.kind === "picture"
          ? `<${node.hash.slice(0, 1)}>`
          : node.kind === "break"
            ? "/"
            : node.text,
    )
    .join("");
const line = ({ pieces, pictures }: LineDifference) =>
  [
    ...pieces.map(({ state, nodes }) => {
      const mark = { same: "", added: "+", removed: "-" }[state];
      return mark === "" ? words(nodes) : `[${mark}${words(nodes)}]`;
    }),
    ...pictures.map(({ before, after }) => `{${before.hash[0]}→${after.hash[0]}}`),
  ].join("");
const plain = (block: Block): string =>
  block.kind === "heading" || block.kind === "paragraph" ? words(block.children) : block.kind;

/** One line for each part, as a person would write it down. */
function told(parts: readonly BlockDifference[]): string[] {
  return parts.flatMap((part): string[] => {
    if (part.state !== "rewritten") return [`${part.state} ${plain(part.block)}`];
    if (part.kind === "line") return [`line ${line(part.line)}`];
    if (part.kind === "quote") return told(part.blocks).map((text) => `quote ${text}`);
    if (part.kind === "table") {
      return [part.head, ...part.rows].map((row) =>
        row.state === "rewritten"
          ? `row ${row.cells.map(line).join("|")}`
          : `row ${row.state} ${row.cells.map(words).join("|")}`,
      );
    }
    return part.items.map(({ state, item, blocks, number }) =>
      state === "rewritten"
        ? `${number}. ${told(blocks).join("; ")}`
        : `${number}. ${state} ${item.blocks.map(plain).join("; ")}`,
    );
  });
}

describe("what is told", () => {
  test.each<[string, string, string, string[]]>([
    [
      "words of a paragraph, one after the other as one change",
      "Bestellung in ADempiere öffnen und sichern.",
      "Bestellung in SAP S/4 öffnen und **sofort** sichern.",
      ["line Bestellung in [-ADempiere][+SAP S/4] öffnen und [+sofort ]sichern."],
    ],
    [
      "a new, a removed and a rewritten step, with their numbers",
      "1. Licht an\n2. Tor öffnen\n3. Lieferschein scannen",
      "1. Licht an\n2. Lieferschein zweimal scannen\n3. Tor schließen und verriegeln",
      [
        "1. same Licht an",
        "2. removed Tor öffnen",
        "2. line Lieferschein [+zweimal ]scannen",
        "3. added Tor schließen und verriegeln",
      ],
    ],
    [
      "another text altogether: not mixed word by word",
      "Der Fahrer meldet sich an der Pforte.",
      "Ware wird am Tor geprüft.",
      ["removed Der Fahrer meldet sich an der Pforte.", "added Ware wird am Tor geprüft."],
    ],
    [
      "a cell of a table and a new row",
      "| Feld | Wert |\n|---|---|\n| Werk | 1000 |\n| Lager | 1 |",
      "| Feld | Wert |\n|---|---|\n| Werk | 2000 |\n| Lager | 1 |\n| Platz | A |",
      ["row same Feld|Wert", "row Werk|[-1000][+2000]", "row same Lager|1", "row added Platz|A"],
    ],
    [
      "a picture that took another one's place, also inside a step",
      `![Maske](picture:${A})\n\n1. Öffnen\n\n   ![Knopf](picture:${A})`,
      `![Maske](picture:${B})\n\n1. Öffnen\n\n   ![Knopf](picture:${B})`,
      ["line {a→b}", "1. same Öffnen; line {a→b}"],
    ],
    [
      "a new picture alone",
      "Öffnen",
      `Öffnen\n\n![Maske](picture:${B})`,
      ["same Öffnen", "added <b>"],
    ],
    [
      "a word that is bold now",
      "Ware sofort prüfen und einlagern.",
      "Ware **sofort** prüfen und einlagern.",
      ["line Ware [-sofort][+sofort] prüfen und einlagern."],
    ],
    ["a heading of another level", "# Ablauf", "## Ablauf", ["removed Ablauf", "added Ablauf"]],
    ["the whole text new", "", "# Neu\n\nText", ["added Neu", "added Text"]],
  ])("%s", (_name, before, after, expected) => {
    expect(told(difference(before, after))).toEqual(expected);
  });

  test("another form of the same text, and what no page shows, is no change", () => {
    const parts = difference(
      '* eins\n* __zwei__\n\n~~~sql\nSELECT 1\n~~~\n\n[x](https://a.example "alt")',
      "- eins\n\n- **zwei**\n\n```\nSELECT 1\n```\n\n[x](https://a.example)",
    );
    expect(saysSomethingElse(parts)).toBe(false);
  });
});

describe("nothing of either version is lost", () => {
  const joined = (parts: readonly BlockDifference[], side: "added" | "removed"): string => {
    const has = (state: string) => state === "same" || state === side;
    const ofLine = ({ pieces, pictures }: LineDifference) =>
      pieces
        .filter(({ state }) => has(state))
        .map(({ nodes }) => words(nodes))
        .join("") +
      pictures.map((pair) => words([side === "added" ? pair.after : pair.before])).join("");
    return parts
      .flatMap((part): string[] => {
        if (part.state !== "rewritten") return has(part.state) ? [all([part.block])] : [];
        if (part.kind === "line") return [ofLine(part.line)];
        if (part.kind === "quote") return [joined(part.blocks, side)];
        if (part.kind === "table") {
          return [part.head, ...part.rows].flatMap((row) =>
            row.state === "rewritten"
              ? row.cells.map(ofLine)
              : has(row.state)
                ? row.cells.map(words)
                : [],
          );
        }
        return part.items.map((item) =>
          item.state === "rewritten"
            ? joined(item.blocks, side)
            : has(item.state)
              ? all(item.item.blocks)
              : "",
        );
      })
      .join("");
  };
  const all = (blocks: readonly Block[]): string =>
    blocks
      .map((block): string => {
        if (block.kind === "heading" || block.kind === "paragraph") return words(block.children);
        if (block.kind === "list") return block.items.map((item) => all(item.blocks)).join("");
        if (block.kind === "table") return [block.head, ...block.rows].flat().map(words).join("");
        if (block.kind === "quote") return all(block.blocks);
        return block.kind === "code" ? block.text : "";
      })
      .join("");
  /** Pictures that changed stand behind their line, so the order of the characters is not compared. */
  const letters = (text: string) => [...text.replace(/\s+/g, "")].sort().join("");

  const examples = resolve(import.meta.dirname, "../../../examples");
  const texts = globSync("*/{departments/*,catalog}/*/*.md", { cwd: examples }).map((file) =>
    readFileSync(resolve(examples, file), "utf8").replaceAll("\r\n", "\n"),
  );
  /** Leaves out, doubles, swaps and rewrites lines and words, the same way each time. */
  const edited = (text: string, seed: number) => {
    let state = seed;
    const next = (below: number) => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return Math.floor((state / 2147483648) * below);
    };
    return text
      .split("\n")
      .flatMap((one) => {
        const what = next(9);
        if (what === 0) return [];
        if (what === 1) return [one, one];
        if (what === 2) return [one.replace(/\p{L}{4,}/u, "geändert")];
        if (what === 3) return [`${one} und mehr`];
        return [one];
      })
      .join("\n");
  };

  test("the examples' texts, changed in many places and against each other", () => {
    expect(texts.length).toBeGreaterThan(10);
    for (const [index, text] of texts.entries()) {
      for (const other of [
        edited(text, index),
        edited(text, index + 570),
        texts[(index + 1) % texts.length] as string,
      ]) {
        const [before, after] = [parseMarkdown(text), parseMarkdown(other)];
        const parts = textDifference(before, after);
        expect(parts).toBeDefined();
        expect(letters(joined(parts ?? [], "removed"))).toBe(letters(all(before)));
        expect(letters(joined(parts ?? [], "added"))).toBe(letters(all(after)));
      }
    }
  });
});

test("long texts: words of what fits, then whole parts, then none; never a page that stands still", () => {
  const long = (word: string, count: number) =>
    Array.from({ length: count }, (_, at) => `Absatz ${at} ${word} mit etwas Text dazu.`).join(
      "\n\n",
    );
  const parts = difference(long("alt", 900), long("neu", 900));
  expect(told(parts)[0]).toBe("line Absatz 0 [-alt][+neu] mit etwas Text dazu.");
  expect(
    textDifference(parseMarkdown(long("alt", 4000)), parseMarkdown(long("neu", 4000))),
  ).toBeUndefined();
});

test("texts that have nothing in common are compared in a moment", () => {
  // Each new part would be held against each removed one.
  let seed = 7;
  const word = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return `w${(seed % 90_000).toString(36)}`;
  };
  const paragraph = () => Array.from({ length: 20 }, word).join(" ");
  const text = (count: number) => Array.from({ length: count }, paragraph).join("\n\n");
  const table = (rows: number) =>
    `| A | B | C |\n|---|---|---|\n${Array.from({ length: rows }, () => `| ${paragraph()} | ${word()} | ${paragraph()} |`).join("\n")}`;
  for (const make of [() => text(1000), () => text(2500), () => table(800)]) {
    const [before, after] = [parseMarkdown(make()), parseMarkdown(make())];
    const start = performance.now();
    textDifference(before, after);
    // Seconds before the budget counted every attempt; far above what it takes now, so that a busy machine passes.
    expect(performance.now() - start).toBeLessThan(1500);
  }
});
