// What a review before 0.6.7 found that the hint about changed numbers did not see (#1021): values in the wrong column, the unit in the head of a table, and amounts in words.
import { describe, expect, test } from "vitest";
import { changedFigures } from "../src/figures";
import { readMarkdown } from "../src/parse";

const read = (text: string) => readMarkdown(text) ?? [];
const found = (before: string, after: string) => changedFigures(read(before), read(after)) ?? [];
const isShown = (before: string, after: string) => found(before, after).length > 0;
/** The head and the rows, each „a | b | c“. */
const table = (head: string, ...rows: string[]) =>
  [head, head.replace(/[^|]+/g, "---"), ...rows].map((row) => `| ${row} |`).join("\n");
const PUMP = "Pumpe | Druck min. | Druck max.";

describe("which value stands in which column", () => {
  test("minimum and maximum swapped", () => {
    expect(found(table(PUMP, "P1 | 2 bar | 6 bar"), table(PUMP, "P1 | 6 bar | 2 bar"))).toEqual([
      { kind: "wording", before: "P1 – 2 bar – 6 bar", after: "P1 – 6 bar – 2 bar" },
    ]);
  });

  test("a value that went beside an empty cell is shown with its column, since it reads the same", () => {
    expect(found(table(PUMP, "P1 | 2 bar | "), table(PUMP, "P1 | | 2 bar"))).toEqual([
      {
        kind: "wording",
        before: "Pumpe: P1 – Druck min.: 2 bar",
        after: "Pumpe: P1 – Druck max.: 2 bar",
      },
    ]);
  });

  test.each([
    ["written in another way", "P1 | 2 bar | 6 bar", "P1 | 6,0 bar | 2,0 bar"],
    ["beside a dash", "P1 | 2 bar | –", "P1 | – | 2 bar"],
    ["numbers without a unit", "P1 | 2 | 6", "P1 | 6 | 2"],
    ["words beside a number", "P1 | auf | zu, 5 s", "P1 | zu, 5 s | auf"],
    [
      "with an abbreviation before it",
      "P1 Nr. 5. Neu. | 2 bar | 6 bar",
      "P1 Nr. 5. Neu. | 6 bar | 2 bar",
    ],
  ])("swapped: %s", (_, before, after) => {
    expect(found(table(PUMP, before), table(PUMP, after))).toHaveLength(1);
  });

  test("of a hundred rows only the one that was changed", () => {
    const rows = Array.from({ length: 100 }, (_, at) => `P${at} | 2 bar | 6 bar`);
    const after = rows.with(40, "P40 | 6 bar | 2 bar");
    expect(found(table(PUMP, ...rows), table(PUMP, ...after))).toHaveLength(1);
  });

  test("the heads swapped and not the values", () => {
    const rows = ["P1 | 2 bar | 6 bar", "P2 | 3 bar | 7 bar"];
    const swapped = "Pumpe | Druck max. | Druck min.";
    expect(found(table(PUMP, ...rows), table(swapped, ...rows))).toHaveLength(2);
  });
});

describe("no change in a table", () => {
  const rows = ["P1 | 2 bar | 6 bar", "P2 | 3 bar | ", "P3 | | 7 bar"];
  const before = table(PUMP, ...rows);
  test.each([
    ["its rows sorted anew", table(PUMP, ...rows.toReversed())],
    ["a row more", table(PUMP, "P0 | 1 bar | 9 bar", ...rows)],
    [
      "a column moved with its head",
      table(
        "Druck max. | Pumpe | Druck min.",
        "6 bar | P1 | 2 bar",
        " | P2 | 3 bar",
        "7 bar | P3 | ",
      ),
    ],
    ["a head with another name", table("Pumpe | Mindestdruck | Höchstdruck", ...rows)],
    ["its heads in capitals", table(PUMP.toUpperCase(), ...rows)],
    [
      "an empty column more",
      table(
        "Pumpe | Ort | Druck min. | Druck max.",
        ...rows.map((row) => row.replace(" |", " | |")),
      ),
    ],
    [
      "an empty column more, and a head with another name",
      table(
        "Pumpe | Ort | Mindestdruck | Druck max.",
        ...rows.map((row) => row.replace(" |", " | |")),
      ),
    ],
    [
      "two tables of one",
      `${table(PUMP, ...rows.slice(0, 1))}\n\nUnd:\n\n${table(PUMP, ...rows.slice(1))}`,
    ],
  ])("%s", (_, after) => {
    expect(found(before, after)).toEqual([]);
    expect(found(after, before).filter(({ before: text }) => !text.startsWith("P0"))).toEqual([]);
  });

  test("columns without a head: nobody knows which one is which", () => {
    expect(found(table(" | ", "P1 | 5 kg"), table(" | | ", "P1 | | 5 kg"))).toEqual([]);
  });

  test("a row that became a sentence", () => {
    expect(found(table(PUMP, "P1 | 2 bar | 6 bar"), "P1, 2 bar, 6 bar.")).toEqual([]);
  });
});

describe("the unit in the head of a table", () => {
  const with_ = (head: string) => table(`Pumpe | ${head}`, "P1 | 2", "P2 | 3");
  test("is said once and not for each row", () => {
    expect(found(with_("Druck in bar"), with_("Druck in mbar"))).toEqual([
      { kind: "number", before: "Pumpe – Druck in bar", after: "Pumpe – Druck in mbar" },
    ]);
  });

  test.each([
    ["Druck (bar)", "Druck (mbar)"],
    ["Druck [bar]", "Druck [mbar]"],
    ["Gewicht kg", "Gewicht g/l"],
    ["Leistung in mW", "Leistung in MW"],
    ["Dauer in Tagen", "Dauer in Wochen"],
    ["Druck in bar", "Druck"],
    ["Pressure (bar)", "Pressure (psi)"],
  ])("„%s“ → „%s“", (before, after) => {
    expect(found(with_(before), with_(after))).toHaveLength(1);
  });

  test("two units that were swapped", () => {
    const row = "P1 | 2 | 3";
    const [one, other] = ["Pumpe | Druck in bar | Weg in mm", "Pumpe | Druck in mm | Weg in bar"];
    expect(found(table(one, row), table(other, row))).toHaveLength(1);
  });

  test.each([
    ["Druck in bar", "Druck (bar)"],
    ["Druck in bar", "Betriebsdruck [bar]"],
    ["Größe M", "Größe L"],
    ["Druck min.", "Druck mind."],
    ["Name", "Unterschrift"],
  ])("no other unit: „%s“ → „%s“", (before, after) => {
    expect(found(with_(before), with_(after))).toEqual([]);
  });
});

describe("amounts in words", () => {
  test.each([
    ["Eine halbe Stunde abkühlen lassen.", "Eine Stunde abkühlen lassen."],
    ["Eine Stunde abkühlen lassen.", "Eine halbe Stunde abkühlen lassen."],
    ["Eine Viertelstunde abkühlen lassen.", "Eine Stunde abkühlen lassen."],
    ["Eine viertel Stunde abkühlen lassen.", "Eine halbe Stunde abkühlen lassen."],
    ["Eine Dreiviertelstunde warten.", "Eine Viertelstunde warten."],
    ["Nach anderthalb Stunden prüfen.", "Nach zweieinhalb Stunden prüfen."],
    ["Einen halben Liter zugeben.", "Einen Liter zugeben."],
    ["Let it cool for half an hour.", "Let it cool for an hour."],
    ["Wait a quarter of an hour.", "Wait three quarters of an hour."],
    ["Wait an hour and a half.", "Wait an hour."],
    ["Wait two and a half hours.", "Wait three and a half hours."],
    ["Dreizehn Teile prüfen.", "Achtzehn Teile prüfen."],
    ["Fünfundzwanzig Teile prüfen.", "Fünfunddreißig Teile prüfen."],
    ["Zweihundert Teile prüfen.", "Dreihundert Teile prüfen."],
    ["Check thirteen parts.", "Check eighteen parts."],
    ["Check twenty-five parts.", "Check thirty-five parts."],
    ["Zweimal täglich schmieren.", "Einmal täglich schmieren."],
    ["Einmal täglich schmieren.", "Zweimal täglich schmieren."],
    ["Dreimal rühren.", "Viermal rühren."],
    ["Grease it twice a day.", "Grease it once a day."],
    ["Grease it once a day.", "Grease it twice a day."],
    ["Grease it at least once a day.", "Grease it at most once a day."],
  ])("another one: „%s“ → „%s“", (before, after) => {
    expect(isShown(before, after)).toBe(true);
  });

  test.each([
    ["Eine halbe Stunde warten.", "0,5 Stunden warten."],
    ["Eine Viertelstunde warten.", "Eine viertel Stunde warten."],
    ["Eine Dreiviertelstunde warten.", "Eine drei viertel Stunde warten."],
    ["Anderthalb Stunden warten.", "1,5 Stunden warten."],
    ["Wait half an hour.", "Wait 0.5 hours."],
    ["Wait an hour and a half.", "Wait one and a half hours."],
    ["Dreizehn Teile prüfen.", "13 Teile prüfen."],
    ["Zweimal täglich schmieren.", "2 Mal täglich schmieren."],
    ["Grease it twice a day.", "Grease it two times a day."],
    ["Bei 25 °C lagern.", "Bei 25 Grad Celsius lagern."],
    ["Store at 25 °C.", "Store at 25 degrees Celsius."],
    ["Bei -18 °C lagern.", "Bei minus 18 °C lagern."],
    ["1 Schraube lösen.", "Eine Schraube lösen."],
  ])("the same: „%s“ → „%s“", (before, after) => {
    expect(found(before, after)).toEqual([]);
    expect(found(after, before)).toEqual([]);
  });

  test("one that is there no more, or one of many, is a change", () => {
    expect(isShown("1 Schraube lösen.", "Die Schraube lösen.")).toBe(true);
    expect(isShown("1 Schraube lösen.", "Schrauben lösen.")).toBe(true);
  });

  test("„einmal täglich“ alone is no rule: it is said only when it became another number", () => {
    const before = "Die Pumpe höchstens einmal pro Woche schmieren.";
    expect(found(before, "Die Pumpe und das Lager höchstens einmal pro Woche schmieren.")).toEqual(
      [],
    );
    expect(found(before, "Etwas anderes.")).toEqual([]);
    expect(found(before, before.replace("einmal", "dreimal"))).toHaveLength(1);
  });

  test.each([
    "Den Tank halb voll machen.",
    "Noch einmal im Lager prüfen.",
    "Once a part is finished, stop.",
    "Der Entwurf ist zur Hälfte fertig.",
    "Manchmal klemmt die Tür.",
    "Mit zwei Schrauben befestigen.",
  ])("no amount: „%s“", (before) => {
    expect(found(before, "Etwas anderes.")).toEqual([]);
  });
});
