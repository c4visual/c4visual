// Which sentences with a number a revision changed (#837): on the revisions that were measured, and rule by rule.
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { changedFigures } from "../src/figures";
import { readMarkdown } from "../src/parse";
import { ORDER, RELEASE, REVISIONS } from "./revisions";

const read = (text: string) => readMarkdown(text) ?? [];
const found = (before: string, after: string) => changedFigures(read(before), read(after));
/** Of one sentence that became another one: its kind, `undefined` when nothing is said. */
const kindOf = (before: string, after: string) => found(before, after)[0]?.kind;

describe("the revisions that were measured", () => {
  test.each(REVISIONS)("$name", ({ before, after, wanted, extra = [] }) => {
    const all = found(before, after);
    const shown = all.map(({ kind, before: text }) => {
      const [, name] = wanted.find(([, start]) => text.startsWith(start)) ?? [
        "",
        extra.find((start) => text.startsWith(start)) ?? text,
      ];
      return [kind, name];
    });
    const expected = [...wanted, ...extra.map((start) => ["wording", start])];
    expect(new Set(shown.map(String))).toEqual(new Set(expected.map(String)));
    expect(shown).toHaveLength(expected.length);
  });

  test("a text against itself says nothing", () => {
    for (const { before, after } of REVISIONS)
      for (const text of [before, after]) expect(found(text, text)).toEqual([]);
  });

  test("the sentence the AI changed without need is shown as it was and as it is", () => {
    expect(found(ORDER, REVISIONS[0]?.after ?? "")).toEqual([
      {
        kind: "wording",
        before: "Ab 5.000 EUR Nettowert das Freigabeblatt drucken und zur Unterschrift geben.",
        after:
          "Ab 5.000 EUR Nettowert das Freigabeblatt drucken und der Einkaufsleitung zur Unterschrift geben.",
      },
    ]);
  });
});

const LIMIT = "Ab 5.000 EUR unterschreibt die Einkaufsleitung.";

test.each([
  ["bold, spaces and signs", "**Ab  5.000 EUR** unterschreibt die „Einkaufsleitung“"],
  ["the sign of a currency", "Ab 5.000 € unterschreibt die Einkaufsleitung."],
  ["another way to write the number", "Ab 5000,00 Euro unterschreibt die Einkaufsleitung."],
  ["the order of the words", "Die Einkaufsleitung unterschreibt ab 5.000 EUR."],
  ["an article and an ending", "Ab 5.000 EUR unterschreiben Einkaufsleitungen."],
  ["another place in the text", `Etwas Neues.\n\n- Zuerst.\n- ${LIMIT}`],
  ["a sentence it was joined to", `Den Nettowert vergleichen. ${LIMIT} Danach ablegen.`],
])("no change: %s", (_, after) => {
  expect(found(LIMIT, after)).toEqual([]);
});

test.each([
  ["another amount", "Ab 50.000 EUR unterschreibt die Einkaufsleitung."],
  ["another currency", "Ab 5.000 USD unterschreibt die Einkaufsleitung."],
  ["another limit", "Über 5.000 EUR unterschreibt die Einkaufsleitung."],
  ["no limit any more", "Bei 5.000 EUR unterschreibt die Einkaufsleitung."],
  ["no number any more", "Bei hohen Beträgen unterschreibt die Einkaufsleitung."],
])("the number is another one: %s", (_, after) => {
  expect(kindOf(LIMIT, after)).toBe("number");
});

test.each([
  ["bis zu 5 Tage", "höchstens 5 Tage", "wording"],
  ["mehr als 5 Tage", "mindestens 5 Tage", "number"],
  ["nicht mehr als 5 Tage", "mehr als 5 Tage", "number"],
  ["5 Tage oder mehr", "5 Tage oder weniger", "number"],
  ["at least 5 days", "at most 5 days", "number"],
  ["within 5 days", "within five days", undefined],
  ["10–20 Tage", "10 bis 20 Tage", undefined],
  ["1.5 days", "1,5 days", undefined],
  ["1,500 pieces", "1.5 pieces", "number"],
  ["bis 14:30 Uhr", "bis 15:30 Uhr", "number"],
  ["seit 01.03.2025", "seit 01.04.2025", "number"],
] as const)("„%s“ became „%s“: %s", (before, after, kind) => {
  const sentence = (words: string) => `Die Lieferung der Firma dauert dort immer ${words}.`;
  expect(kindOf(sentence(before), sentence(after))).toBe(kind);
});

test.each([
  ["a code", "Die Meldung EK-2140 in der Transaktion EK21 prüfen."],
  ["the number of an order", "Die Bestellung 4500012866 öffnen."],
  ["a place in the text", "Weiter mit Schritt 3 auf Seite 12."],
  [
    "a picture and an address",
    `![5.000 EUR](picture:${"a1".repeat(32)}) [Preise](https://a.example/5000)`,
  ],
  ["a number in words without a unit", "Die zwei Bildschirme anschalten."],
])("no number: %s", (_, before) => {
  expect(found(`${before}\n\nEtwas anderes.`, "Etwas anderes.")).toEqual([]);
});

test("the entries of a list may move, and its numbers with them", () => {
  const [first, ...rest] = RELEASE.split("\n1. ")[1]?.split("\n") ?? [];
  expect(first).toBeDefined();
  expect(found(RELEASE, RELEASE.replace("\n1. ", "\n1. Zuerst anmelden.\n1. "))).toEqual([]);
  expect(rest.length).toBeGreaterThan(3);
});

test("two numbers that changed places are a change, though all words are there", () => {
  const before = "Ab 5.000 EUR unterschreibt die Leitung, ab 50.000 EUR die Geschäftsführung.";
  const after = "Ab 50.000 EUR unterschreibt die Leitung, ab 5.000 EUR die Geschäftsführung.";
  expect(kindOf(before, after)).toBe("wording");
});

test("a sentence that hangs on the limit before it counts with it, any other one without a number does not", () => {
  const before = `${LIMIT} Darunter geht die Bestellung sofort hinaus. Das Blatt ablegen.`;
  expect(found(before, LIMIT)).toEqual([
    { kind: "missing", before: "Darunter geht die Bestellung sofort hinaus." },
  ]);
});

test("what the new text leaves open is no rule", () => {
  expect(
    kindOf(LIMIT, "**Offen:** Gilt noch, dass ab 5.000 EUR die Einkaufsleitung unterschreibt?"),
  ).toBe("missing");
});

test("one sentence that became two is found with both", () => {
  const after = "Ab 5.000 EUR das Blatt drucken. Es danach der Einkaufsleitung geben.";
  expect(found("Ab 5.000 EUR das Blatt drucken und der Einkaufsleitung geben.", after)).toEqual([
    {
      kind: "wording",
      before: "Ab 5.000 EUR das Blatt drucken und der Einkaufsleitung geben.",
      after,
    },
  ]);
});

test("a point behind an abbreviation or a day ends no sentence", () => {
  const text = "Ca. 5 Teile, z. B. am 1. Januar, max. 3 Std. warten. Danach 7 Teile holen.";
  expect(found(text, "Nichts.").map(({ before }) => before)).toEqual([
    "Ca. 5 Teile, z. B. am 1. Januar, max. 3 Std. warten.",
    "Danach 7 Teile holen.",
  ]);
});

test("a long text in which every number changed takes no time anybody notices", () => {
  const line = (at: number, more: string) =>
    `- Bei Teil Nummer Alpha${at} gilt ab ${at + 10} EUR die Regel${more} für alle Lager.`;
  const text = (more: string) => Array.from({ length: 400 }, (_, at) => line(at, more)).join("\n");
  const [before, after] = [read(text("")), read(text(" nicht"))];
  const start = performance.now();
  expect(changedFigures(before, after)).toHaveLength(400);
  expect(performance.now() - start).toBeLessThan(2000);
});

test("no text of the examples makes it fail", () => {
  const all = [
    "catalog/anleitungen/erp-fehlermeldungen.md",
    "departments/logistik/testfaelle/teillieferung.md",
  ];
  for (const path of all) {
    const text = readFileSync(
      new URL(`../../../examples/demo-company/${path}`, import.meta.url),
      "utf8",
    );
    expect(found(text, "")).not.toBeUndefined();
    expect(found(text, text)).toEqual([]);
  }
});
