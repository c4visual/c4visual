// What changed between two versions of a document's text (#570): nothing of either version is lost, and what stayed is
// not marked.
import { globSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { type Block, hasContent, type Inline } from "@c4visual/markdown";
import { parseMarkdown } from "@c4visual/markdown/parse";
import { describe, expect, test } from "vitest";
import { differingBlocks } from "../src/features/documents/differing-blocks";
import { saysTheSame } from "../src/features/documents/same-text";
import {
  type BlockDifference,
  type LineDifference,
  saysSomethingElse,
  textDifference,
} from "../src/features/documents/text-difference";
import { writeMarkdown } from "../src/features/documents/write-markdown";
import { randomMarkdown } from "./random-markdown";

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
        ? node.kind === "link" && !hasContent(node.children)
          ? node.href
          : words(node.children)
        : node.kind === "picture"
          ? `<${node.hash.slice(0, 1)}>`
          : node.kind === "break"
            ? "⏎"
            : node.kind === "code"
              ? `\`${node.text}\``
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
    [
      "a tick that was set: the entry stands there twice",
      "1. [ ] Menge prüfen\n2. [ ] Buchen",
      "1. [x] Menge prüfen\n2. [ ] Buchen",
      ["1. removed Menge prüfen", "1. added Menge prüfen", "2. same Buchen"],
    ],
    [
      "another start of a list: every step has another number",
      "5. Prüfen\n6. Buchen",
      "1. Prüfen\n2. Buchen",
      ["removed list", "added list"],
    ],
    ["numbers that became dots", "1. Prüfen", "- Prüfen", ["removed list", "added list"]],
    [
      "words inside a quote",
      "> Bei Fragen den Leiter rufen.\n>\n> Nichts buchen.",
      "> Bei Fragen den Schichtleiter rufen.\n>\n> Nichts buchen.",
      ["quote line Bei Fragen den [-Leiter][+Schichtleiter] rufen.", "quote same Nichts buchen."],
    ],
    [
      "a name in the head of a table",
      "| Feld | Wert |\n|---|---|\n| Werk | 1000 |",
      "| Feld | Inhalt |\n|---|---|\n| Werk | 1000 |",
      ["row Feld|[-Wert][+Inhalt]", "row same Werk|1000"],
    ],
    [
      "a table with another head altogether",
      "| Feld | Wert |\n|---|---|\n| Werk | 1000 |",
      "| Rolle | Aufgabe |\n|---|---|\n| Werk | 1000 |",
      ["removed table", "added table"],
    ],
    [
      "a row that got another number of cells",
      "| A | B | C |\n|---|---|---|\n| Werk | 1000 |\n| Lager | 1 | x |",
      "| A | B | C |\n|---|---|---|\n| Werk | 1000 | Süd |\n| Lager | 1 | x |",
      ["row same A|B|C", "row removed Werk|1000", "row added Werk|1000|Süd", "row same Lager|1|x"],
    ],
    [
      "one word in a paragraph that is also wrapped otherwise and marked in another order",
      "Ware ***sofort***\nprüfen und\neinlagern.",
      "Ware **_sofort_** genau prüfen und einlagern.",
      ["line Ware sofort [+genau ]prüfen und einlagern."],
    ],
  ])("%s", (_name, before, after, expected) => {
    expect(told(difference(before, after))).toEqual(expected);
  });

  // A digit struck right before the rest of the new number reads as one number: ~~5~~ 6.000 as 56.000.
  test.each([
    ["Ab 5.000 EUR prüfen.", "Ab 6.000 EUR prüfen.", "Ab [-5.000][+6.000] EUR prüfen."],
    ["Freigabe erst ab 5.000.", "Freigabe erst ab 5.500.", "Freigabe erst ab [-5.000][+5.500]."],
    ["Maß (2,5 mm) prüfen", "Maß (2,8 mm) prüfen", "Maß ([-2,5][+2,8] mm) prüfen"],
    ["Bis zum 24.12. melden", "Bis zum 27.12. melden", "Bis zum [-24.12][+27.12]. melden"],
    ["Um 14:30, dann Pause", "Um 15:30, dann Pause", "Um [-14:30][+15:30], dann Pause"],
    ["Das Teil „LA-01“ holen", "Das Teil „LA-02“ holen", "Das Teil „[-LA-01][+LA-02]“ holen"],
    ["Bei -18 °C lagern", "Bei 18 °C lagern", "Bei [--18][+18] °C lagern"],
    ["Rund 5% abziehen", "Rund 6% abziehen", "Rund [-5%][+6%] abziehen"],
    ["Ab 5 000 EUR prüfen.", "Ab 6 000 EUR prüfen.", "Ab [-5 000][+6 000] EUR prüfen."],
    ["Von 8–12 Uhr offen", "Von 8–14 Uhr offen", "Von [-8–12][+8–14] Uhr offen"],
    // Without a digit words and signs stay apart, as before.
    ["Der Ein-/Ausgang ist zu", "Der Ein-/Umgang ist zu", "Der Ein-/[-Ausgang][+Umgang] ist zu"],
  ])("a number changes as a whole: „%s“", (before, after, expected) => {
    expect(told(difference(before, after))).toEqual([`line ${expected}`]);
  });

  test("another space inside a number is not seen", () => {
    expect(saysSomethingElse(difference("Ab 5 000 EUR.", "Ab 5\u00a0000 EUR."))).toBe(false);
  });

  test("another form of the same text, and what no page shows, is no change", () => {
    const parts = difference(
      '* eins\n* __zwei__\n\n~~~sql\nSELECT 1\n~~~\n\n[x](https://a.example "alt")',
      "- eins\n\n- **zwei**\n\n```\nSELECT 1\n```\n\n[x](https://a.example)",
    );
    expect(saysSomethingElse(parts)).toBe(false);
  });

  test("a picture that got a link, or stands elsewhere, is gone and new, not described anew", () => {
    const linked = `[![Maske](picture:${A})](https://a.example)`;
    expect(told(difference(`![Maske](picture:${A})`, linked))).toEqual([
      "removed <a>",
      "added <a>",
    ]);
    expect(
      told(
        difference(
          `Die Maske ![Maske](picture:${A}) öffnen`,
          `![Maske](picture:${A}) Die Maske öffnen`,
        ),
      ),
    ).toEqual(["line [+<a> ]Die Maske [-<a> ]öffnen"]);
  });

  test("the description of a picture alone", () => {
    const [part] = difference(`![Maske](picture:${A})`, `![Knopf](picture:${A})`);
    if (part?.state !== "rewritten" || part.kind !== "line") throw new Error("no line");
    expect(part.line.pictures.map(({ before, after }) => [before.alt, after.alt])).toEqual([
      ["Maske", "Knopf"],
    ]);
  });
});

/** What reads the same, wherever it stands: a comparison that shows it as changed has nothing to mark in it. */
const SAME: [string, string, string][] = [
  ["a paragraph with other line ends", "Ware sofort\nprüfen.", "Ware\nsofort prüfen."],
  ["marks in another order", "***x***", "**_x_**"],
  ["a space that does not break", "100\u00a0% prüfen", "100 % prüfen"],
  ["a description with other line ends", `![a\nb](picture:${A})`, `![a b](picture:${A})`],
  ["a break in bold", "**a\\\nb**", "**a**\\\n**b**"],
  ["a picture in bold", `**![a](picture:${A})**`, `![a](picture:${A})`],
  ["the title of a link", '[x](https://a.example "alt")', "[x](https://a.example)"],
  ["a short row", "| A | B |\n|---|---|\n| 1 |", "| A | B |\n|---|---|\n| 1 | |"],
  ["the side of a column", "| A |\n|---|\n| 1 |", "| A |\n|--:|\n| 1 |"],
  ["an empty column", "| A |\n|---|\n| 1 |", "| A | |\n|---|---|\n| 1 | |"],
  ["an empty heading", "Text", "#\n\nText"],
];
const inside = (first: string, rest: string) => (text: string) =>
  `${first}${text.replaceAll("\n", `\n${rest}`)}`;

describe.each<[string, (text: string) => string]>([
  ["alone", (text) => text],
  ["in a step", inside("1. Schritt\n\n   ", "   ")],
  ["in a quote", inside("> Hinweis\n>\n> ", "> ")],
])("what reads the same is marked by neither comparison: %s", (_name, put) => {
  test.each(SAME)("%s", (_what, before, after) => {
    const [old, now] = [parseMarkdown(put(before)), parseMarkdown(put(after))];
    expect(saysSomethingElse(textDifference(old, now) ?? [])).toBe(false);
    const marks = differingBlocks(old, now);
    expect([marks?.before.size, marks?.after.size]).toEqual([0, 0]);
  });
});

describe("side by side", () => {
  const marks = (before: string, after: string) => {
    const found = differingBlocks(parseMarkdown(before), parseMarkdown(after));
    return [[...(found?.before ?? [])], [...(found?.after ?? [])]];
  };

  test("a list of another kind or with other numbers is marked, entry by entry", () => {
    const both = [
      ["0.0", "0.1"],
      ["0.0", "0.1"],
    ];
    expect(marks("1. Prüfen\n2. Buchen", "- Prüfen\n- Buchen")).toEqual(both);
    expect(marks("5. Prüfen\n6. Buchen", "1. Prüfen\n2. Buchen")).toEqual(both);
    expect(marks("- [ ] Prüfen", "- [x] Prüfen")).toEqual([["0.0"], ["0.0"]]);
  });

  test("a new first step marks itself, not the ones after it", () => {
    expect(marks("1. Prüfen\n2. Buchen", "1. Öffnen\n2. Prüfen\n3. Buchen")).toEqual([[], ["0.0"]]);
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
        // A break at the edge of a line breaks nothing.
        if (block.kind === "heading" || block.kind === "paragraph")
          return words(block.children).replace(/^[\s⏎]+|[\s⏎]+$/g, "");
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

  /** Whether each part that is said to be rewritten has something in it that is marked. */
  const marked = (part: BlockDifference): boolean => {
    const inLine = ({ pieces, pictures }: LineDifference) =>
      pictures.length > 0 || pieces.some(({ state }) => state !== "same");
    if (part.state !== "rewritten") return part.state !== "same";
    const every = (parts: readonly BlockDifference[]) =>
      parts.some(marked) && parts.every((one) => one.state === "same" || marked(one));
    if (part.kind === "line") return inLine(part.line);
    if (part.kind === "quote") return every(part.blocks);
    if (part.kind === "table") {
      const rows = [part.head, ...part.rows].filter(({ state }) => state !== "same");
      return (
        rows.length > 0 &&
        rows.every((row) => (row.state === "rewritten" ? row.cells.some(inLine) : true))
      );
    }
    const items = part.items.filter(({ state }) => state !== "same");
    return (
      items.length > 0 &&
      items.every(({ state, blocks }) => (state === "rewritten" ? every(blocks) : true))
    );
  };
  const check = (text: string, other: string) => {
    const [before, after] = [parseMarkdown(text), parseMarkdown(other)];
    const parts = textDifference(before, after);
    const message = `${text}\n→\n${other}`;
    expect(parts, message).toBeDefined();
    expect(letters(joined(parts ?? [], "removed")), message).toBe(letters(all(before)));
    expect(letters(joined(parts ?? [], "added")), message).toBe(letters(all(after)));
    expect(
      (parts ?? []).filter((part) => part.state !== "same" && !marked(part)),
      message,
    ).toEqual([]);
    // Both comparisons and the editor agree on whether anything changed.
    const sides = differingBlocks(before, after);
    const differs = (sides?.before.size ?? 0) + (sides?.after.size ?? 0) > 0;
    expect(saysSomethingElse(parts ?? []), message).toBe(differs);
    if (saysTheSame(before, after)) expect(differs, message).toBe(false);
  };

  test("the examples' texts, changed in many places and against each other", () => {
    expect(texts.length).toBeGreaterThan(10);
    for (const [index, text] of texts.entries()) {
      check(text, edited(text, index));
      check(text, edited(text, index + 570));
      check(text, texts[(index + 1) % texts.length] as string);
    }
  });

  // A quarter of them in each test, so that none takes its whole time on a slow machine.
  test.each([0, 20, 40, 60])(
    "random texts of everything there is, from number %i on: changed, written anew and against each other",
    (from) => {
      const all = Array.from({ length: from + 21 }, randomMarkdown(629));
      let last = all[from] as string;
      for (let round = from; round < from + 20; round++) {
        const text = all[round + 1] as string;
        check(text, edited(text, round));
        check(text, last);
        const again = writeMarkdown(parseMarkdown(text));
        check(text, again);
        const [tree, written] = [parseMarkdown(text), parseMarkdown(again)];
        expect(saysSomethingElse(textDifference(tree, written) ?? []), text).toBe(false);
        last = text;
      }
    },
  );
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

test("texts that have nothing in common: each attempt to pair two parts counts, so the work ends", () => {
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
  const [paragraphs, rows] = [500, 200];
  for (const [make, whole, attempt] of [
    // 20 words and the 19 spaces between them on each side; the lines themselves are never aligned.
    [() => text(paragraphs), paragraphs ** 2, 2 * 39 * 20],
    // Two cells of 39 and one of 1.
    [() => table(rows), rows ** 2 + 1, 2 * 39 ** 2 + 1],
  ] as const) {
    const [before, after] = [parseMarkdown(make()), parseMarkdown(make())];
    const [enough, little] = [{ left: 1e9 }, { left: whole + 10 * attempt }];
    expect(textDifference(before, after, enough)).toBeDefined();
    // So many attempts for each removed part, except near the end.
    const attempts = (1e9 - enough.left - whole) / attempt;
    expect(attempts).toBeGreaterThan(20 * rows);
    textDifference(before, after, little);
    expect(little.left).toBeGreaterThanOrEqual(0);
    expect(little.left).toBeLessThan(attempt);
  }
});

test("a long label with a long address, and more empty entries than a call takes", () => {
  const link = `[${"wort ".repeat(5000)}x](https://a.example/${"b".repeat(50_000)})`;
  const [old, now] = [parseMarkdown(`${link} alt`), parseMarkdown(`${link} neu`)];
  // With the address in the key of every word the keys alone would be 500 MB.
  expect(differingBlocks(old, now)?.after.size).toBe(1);
  const entries = (count: number, text: string): Block => ({
    kind: "list",
    ordered: false,
    start: 1,
    tight: true,
    items: [
      { blocks: parseMarkdown(text) },
      ...Array.from({ length: count }, () => ({ blocks: [] })),
    ],
  });
  expect(textDifference([entries(0, "a")], [entries(200_000, "a")])).toHaveLength(1);
});
