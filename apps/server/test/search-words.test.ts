import { describe, expect, test } from "vitest";
import { namesOf } from "../src/search/knowledge-search.ts";
import { passagesOf } from "../src/search/passages.ts";
import { codesOf, isGerman, partsOf, spellingsOf, wordsOf } from "../src/search/words.ts";

describe("passages of a text (#665)", () => {
  test("a new one at every heading, however short, with the headings above it", () => {
    const text =
      "Vorweg.\n\n## Anlegen\n\nEins.\n\nZwei.\n\n### Felder\n\nDrei.\n\n## Löschen\n\nVier.";
    expect(passagesOf("Bestellung", text)).toEqual([
      { path: ["Bestellung"], heading: 0, text: "Vorweg." },
      { path: ["Bestellung", "Anlegen"], heading: 1, text: "Eins.\n\nZwei." },
      { path: ["Bestellung", "Anlegen", "Felder"], heading: 2, text: "Drei." },
      { path: ["Bestellung", "Löschen"], heading: 3, text: "Vier." },
    ]);
  });

  test("the title is not said twice, and another one of the first level is", () => {
    expect(
      passagesOf("Lager", "# Lager\n\nEins.\n\n# Anhang\n\nZwei.").map(({ path }) => path),
    ).toEqual([["Lager"], ["Lager", "Anhang"]]);
  });

  test("a heading with nothing below it is found, and an underlined line is one", () => {
    const text =
      "## Meldung EK-2140\n## Drucker\n### Papier\n\nNachlegen.\n\nToner\n-----\n\nTauschen.\n\n# Ende";
    expect(
      passagesOf("Hilfe", text).map(({ path, heading }) => [heading, ...path.slice(1)]),
    ).toEqual([
      [1, "Meldung EK-2140"],
      [3, "Drucker", "Papier"],
      [4, "Toner"],
      [5, "Ende"],
    ]);
  });

  test("a heading as long as a page is not repeated with every passage, and nothing of it is lost", () => {
    const long = Array.from({ length: 60_000 }, (_, at) => `wort${at}`).join(" ");
    const started = performance.now();
    const passages = passagesOf(long, `# ${long}x\n\n${"## a\n\nb\n\n".repeat(1000)}`);
    expect(performance.now() - started).toBeLessThan(700);
    const lengths = passages.map(({ path, text }) => path.join("").length + text.length);
    expect(Math.max(...lengths)).toBeLessThan(2500);
    expect(passages.map(({ text }) => text).join(" ")).toContain("wort59999x");
  });

  test("what looks like a heading in a code block is none", () => {
    const text = "```\n# kein Titel\n\nZeile\n```";
    expect(passagesOf("Skript", text)).toHaveLength(1);
  });

  test("a long table is cut between its rows, and every part has its head", () => {
    const rows = Array.from({ length: 60 }, (_, at) => `| EK-${2000 + at} | ${"x".repeat(60)} |`);
    const parts = passagesOf("Meldungen", ["| Nummer | Text |", "|---|---|", ...rows].join("\n"));
    expect(parts.length).toBeGreaterThan(2);
    for (const { text } of parts) {
      expect(text.startsWith("| Nummer | Text |")).toBe(true);
      expect(text.length).toBeLessThan(1700);
    }
    for (const row of rows) expect(parts.filter(({ text }) => text.includes(row))).toHaveLength(1);
  });

  test("nothing of a text without spaces or sentences is lost, and a page without a text is its title", () => {
    const text = "ä".repeat(5000);
    expect(
      passagesOf("Lang", text)
        .map((one) => one.text)
        .join(""),
    ).toBe(text);
    expect(passagesOf("Leer", " \n\n")).toEqual([{ path: ["Leer"], heading: 0, text: "" }]);
  });

  test("a text of nothing but headings makes no more than some thousand passages, quickly", () => {
    const started = performance.now();
    expect(passagesOf("Viel", "# a\nb\n".repeat(150_000)).length).toBeLessThan(2000);
    passagesOf("Lang", `# ${" ".repeat(500_000)}#`);
    expect(performance.now() - started).toBeLessThan(700);
  });
});

describe("words of the search (#665)", () => {
  test("codes stay whole, and signs around a word do not belong to it", () => {
    expect(wordsOf("Meldung EK-2140 (VBAK.VBELN, C_ORDER_ID)! „E‑Mail“ a/b.")).toEqual([
      "meldung",
      "ek-2140",
      "vbak.vbeln",
      "c_order_id",
      "e-mail",
      "a/b",
    ]);
  });

  test.each([
    ["Was heißt EK-2140?", ["ek-2140"]],
    ["Wo steht FAUF.STAT_KZ und wo MES-731?", ["fauf.stat_kz", "mes-731"]],
    ["Feld TERMINGERECHT in der Tabelle", ["termingerecht"]],
    ["Q9 klemmt", ["q9"]],
    // A bare number would put every page that has it in front.
    ["Rechnung über 300 Euro vom 12.03.2026", []],
    ["Zähler 5.000 Stück", []],
    // Everything in capitals names nothing.
    ["WARUM GEHT DAS HIER NICHT", []],
    ["WARUM KOMMT DA EK-2140 RAUS", ["ek-2140"]],
  ])("codes and names of a question: %s", (question, codes) => {
    expect(codesOf(question)).toEqual(codes);
  });

  test("a word with signs is also found by its parts, one of letters also in one word", () => {
    expect(partsOf("vbak.vbeln")).toEqual(["vbak", "vbeln"]);
    expect(partsOf("e-mail")).toEqual(["mail", "email"]);
    expect(partsOf("c_order_id")).toEqual(["order", "id"]);
    expect(partsOf("bestellung")).toBeUndefined();
  });

  test("umlauts in both spellings, and the language of a text by its small words", () => {
    expect(spellingsOf("stückliste")).toEqual(["stueckliste"]);
    expect(spellingsOf("stueckliste")).toEqual(["stückliste"]);
    expect(spellingsOf("lager")).toEqual([]);
    expect(isGerman(wordsOf("Die Bestellung ist mit dem Beleg im Lager"))).toBe(true);
    expect(isGerman(wordsOf("The order is in the list for a day"))).toBe(false);
  });
});

test("of several searches each has a name looked up in the dictionaries before one has a second", () => {
  expect(namesOf(["Was ist A_1, A_2, A_3 und A_4?"])).toEqual(["a_1", "a_2", "a_3"]);
  const long = "wie gebe ich eine große Bestellung heute noch selbst frei";
  expect(namesOf(["Was ist EK_1 und EK_2?", long, "Auftrag", "A_1", "B_2"])).toEqual([
    "ek_1",
    "Auftrag",
    "a_1",
    "b_2",
    "ek_2",
  ]);
  expect(namesOf([long])).toEqual([]);
});
