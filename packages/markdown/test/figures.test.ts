// Which sentences with a number a revision changed (#837): on the revisions that were measured, and rule by rule.
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { changedFigures } from "../src/figures";
import { readMarkdown } from "../src/parse";
import { ORDER, RELEASE, REVISIONS } from "./revisions";

const read = (text: string) => readMarkdown(text) ?? [];
const found = (before: string, after: string) => changedFigures(read(before), read(after)) ?? [];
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
  ["bis zu 5 Tage", "höchstens 5 Tage", undefined],
  ["mehr als 5 Tage", "mindestens 5 Tage", "number"],
  ["nicht mehr als 5 Tage", "mehr als 5 Tage", "number"],
  ["5 Tage oder mehr", "5 Tage oder weniger", "number"],
  ["at least 5 days", "at most 5 days", "number"],
  ["within 5 days", "within five days", undefined],
  ["10–20 Tage", "10 bis 20 Tage", undefined],
  ["1.5 days", "1,5 days", undefined],
  ["1.500 Stück", "1,5 Stück", "number"],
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

describe("what a review tried (2026-12-30)", () => {
  const LEAD = "Ab 5.000 EUR unterschreibt die Leitung.";
  test.each([
    // What is added behind a rule, or before it, makes it another one.
    ["Ab 80 °C läuft die Pumpe.", "Ab 80 °C läuft die Pumpe nicht."],
    [LEAD, "Ab 5.000 EUR unterschreibt die Leitung nur auf Anfrage."],
    [LEAD, "Ab 5.000 EUR unterschreibt die Leitung, außer bei Rahmenverträgen."],
    [LEAD, "Ab 5.000 EUR unterschreibt die Leitung oder der Einkauf."],
    [LEAD, "Bisher galt: Ab 5.000 EUR unterschreibt die Leitung."],
    [
      "Parts above 25 kg may be lifted by hand.",
      "Parts above 25 kg may be lifted by hand only with a second person.",
    ],
    // Who does what, with all words there.
    [
      "Ab 6 bar Ventil A schließen und Ventil B öffnen.",
      "Ab 6 bar Ventil A öffnen und Ventil B schließen.",
    ],
    [
      "Ab 5.000 EUR unterschreibt die Leitung, nicht der Einkauf.",
      "Ab 5.000 EUR unterschreibt der Einkauf, nicht die Leitung.",
    ],
    [
      "Teile unter 5 mm sind gut, größere Ausschuss.",
      "Teile unter 5 mm sind Ausschuss, größere gut.",
    ],
    // Ways to write a number.
    ["Es kostet von 1.000–5.000 EUR.", "Es kostet von 1.000–8.000 EUR."],
    ["Der Spalt ist 0.5–0.8 mm.", "Der Spalt ist 0.5–1.8 mm."],
    ["Den Ofen auf 180° C heizen.", "Den Ofen auf 220° C heizen."],
    ["Im Winkel von 45° biegen.", "Im Winkel von 60° biegen."],
    ["Mit 5bar prüfen.", "Mit 8bar prüfen."],
    ["Mit 16A absichern.", "Mit 32A absichern."],
    ["Call before 3pm.", "Call before 5pm."],
    ["Run at 1500rpm.", "Run at 1800rpm."],
    ["Eine Fläche von 5m² reinigen.", "Eine Fläche von 8m² reinigen."],
    ["Das Teil 3x spülen.", "Das Teil 5x spülen."],
    ["Es gilt eine 5-tägige Frist.", "Es gilt eine 8-tägige Frist."],
    ["Die 24-Stunden-Prüfung starten.", "Die 48-Stunden-Prüfung starten."],
    ["Platte 100x200x5 nehmen.", "Platte 100x200x8 nehmen."],
    ["Schraube M8x20 nehmen.", "Schraube M8x30 nehmen."],
    ["Bohrer Ø8 nehmen.", "Bohrer Ø10 nehmen."],
    ["Je Seite 5 kg auflegen.", "Je Seite 8 kg auflegen."],
    ["In Schritten 5 °C heizen.", "In Schritten 10 °C heizen."],
    ["Bestellungen über 1000000 EUR melden.", "Bestellungen über 2000000 EUR melden."],
    ["Fünf Proben pro Schicht ziehen.", "Drei Proben pro Schicht ziehen."],
    ["Nach einer Stunde prüfen.", "Nach zwei Stunden prüfen."],
    ["Mindestens eine Person bleibt dort.", "Mindestens zwei Personen bleiben dort."],
    ["Fünfzehn Minuten warten.", "Dreißig Minuten warten."],
    ["Offen: 8 bis 16 Uhr.", "Offen: 9 bis 17 Uhr."],
    // Signs and marks.
    ["Bei -18 °C lagern.", "Bei 18 °C lagern."],
    ["Bei −18 °C lagern.", "Bei 18 °C lagern."],
    ["Das Maß ist 20 ± 0,1 mm.", "Das Maß ist 20 + 0,1 mm."],
    ["Das Teil wiegt 1,250 kg.", "Das Teil wiegt 1.250 kg."],
    ["Die Welle ist 1,250 mm dick.", "Die Welle ist 1250 mm dick."],
    // Wrapped as in a file somebody wrote by hand.
    [
      "Ab 5.000 EUR Nettowert\nunterschreibt die Leitung.",
      "Ab 5.000 EUR Nettowert unterschreibt der Einkauf.",
    ],
  ])("„%s“ → „%s“ is shown", (before, after) => {
    expect(found(before, after)).toHaveLength(1);
  });

  test.each([
    ["Die Leitung unterschreibt ab\n5.000 EUR.", "Die Leitung unterschreibt ab 5.000 EUR."],
    [
      "Aus jeder Palette mindestens 5 Teile entnehmen.",
      "Entnehmen Sie aus jeder Palette mindestens 5 Teile.",
    ],
    ["Max. 5 Kartons stapeln.", "Höchstens 5 Kartons stapeln."],
    ["Mind. 5 Teile prüfen.", "Mindestens 5 Teile prüfen."],
    ["Bis 14 Uhr melden.", "Bis 14:00 Uhr melden."],
    ["Um 14.30 Uhr beginnen.", "Um 14:30 Uhr beginnen."],
    ["Es gilt seit dem 01.03.2025.", "Es gilt seit dem 1.3.2025."],
    ["2 Exemplare drucken.", "Zwei Exemplare drucken."],
    ["Zwischen 5 °C und 10 °C lagern.", "Zwischen 5 und 10 °C lagern."],
    ["Die Schritte 3 bis 5 wiederholen.", "Die Schritte 4 bis 6 wiederholen."],
    ["Repeat steps 3 to 5.", "Repeat steps 4 to 6."],
    ["## 2.1 Waage einschalten", "## 3.1 Waage einschalten"],
    ["Siehe Abb. 3 und Kap. 3.", "Siehe Abb. 4 und Kap. 5."],
    ["Teile bei 180 °C 20 Minuten trocknen.", "Teile 20 Minuten bei 180 °C trocknen."],
  ])("„%s“ → „%s“ is no change", (before, after) => {
    expect(found(before, after)).toEqual([]);
  });

  test("of two that say the same one may be gone", () => {
    const wait = "Mindestens 5 Minuten warten.";
    const before = ["Kleber auftragen.", wait, "Lack auftragen.", wait].join("\n\n");
    expect(found(before, before.slice(0, -wait.length))).toEqual([
      { kind: "missing", before: wait },
    ]);
  });

  test("a text spoken to somebody instead of in short form shows few of its rules", () => {
    const before = `1. Die Lieferung bis 14 Uhr annehmen.
2. Aus jeder Palette mindestens 5 Teile entnehmen.
3. Die Teile bei 20 °C 30 Minuten lagern.
4. Bei mehr als 2 Fehlern die Palette sperren.
5. Den Bericht innerhalb von 3 Tagen ablegen.`;
    const after = `1. Nehmen Sie die Lieferung bis 14:00 Uhr an.
2. Entnehmen Sie aus jeder Palette mindestens 5 Teile.
3. Lagern Sie die Teile 30 Minuten bei 20 °C.
4. Sperren Sie bei mehr als 2 Fehlern die Palette.
5. Legen Sie den Bericht innerhalb von 3 Tagen ab.`;
    // „annehmen“ and „nehmen … an“ are two words here.
    expect(found(before, after).map(({ kind }) => kind)).toEqual(["wording", "wording"]);
  });
});

describe("ways to write a number (#905)", () => {
  const texts = (before: string, after: string) =>
    [
      ["Die Grenze für das Teil ist", "German"],
      ["The limit of the part is", "English"],
    ].map(([start, language]) => [language, kindOf(`${start} ${before}.`, `${start} ${after}.`)]);

  test.each([
    // Without a digit in front.
    [".5 mg", "5 mg"],
    [",5 mg", "5 mg"],
    [",5kg", "5kg"],
    ["-.5 mm", ".5 mm"],
    ["$.50", "$50"],
    [".5–.8 mm", "5–8 mm"],
    // With both marks.
    ["1.200,500 kg", "1200500 kg"],
    ["1.200,500 kg", "1.200.500 kg"],
    ["1,200.500 kg", "1200500 kg"],
    ["1,200.500 kg", "1,200,500 kg"],
    ["1'200,500 kg", "1'200'500 kg"],
    // With one: the language says what it is.
    ["1,200 kg", "1.200 kg"],
    ["0,500 kg", "0.500 kg"],
    ["0.5 mg", "5 mg"],
  ])("„%s“ → „%s“ is another number", (before, after) => {
    expect(texts(before, after)).toEqual([
      ["German", "number"],
      ["English", "number"],
    ]);
  });

  test.each([
    [",5 mg", "0,5 mg"],
    [".5 mg", "0,50 mg"],
    ["-,5 °C", "-0.5 °C"],
    ["(.5–.8 mm)", "(0.5 bis 0.8 mm)"],
    ["1.200,500 kg", "1200,5 kg"],
    ["1,200.500 kg", "1200.5 kg"],
    ["1.200.500 kg", "1200500 kg"],
    ["1,200,500 kg", "1200500 kg"],
    ["1.200.500,50 kg", "1200500,5 kg"],
    ["1'200'500 kg", "1 200 500 kg"],
    // The mark belongs to the text, not to the number.
    ["...5 kg", "5 kg"],
    ["… 5 kg", "5 kg"],
    ["§ .5", "§ 5"],
    ["in Abs.5", "in Abs.5."],
    // Dates and times.
    ["01.03.2025", "1.3.2025"],
    ["14.30 Uhr", "14:30 Uhr"],
  ])("„%s“ → „%s“ is the same one", (before, after) => {
    expect(texts(before, after)).toEqual([
      ["German", undefined],
      ["English", undefined],
    ]);
  });

  test.each([
    // Fractions.
    ["½ l", "5 l"],
    ["½ l", "¼ l"],
    ["1½ l", "1 l"],
    ["1 ½ l", "1 l"],
    ["½–1 l", "1 l"],
    ["1⅛ l", "1125 l"],
    // Signs beside a number.
    ["5 ‰", "5"],
    ["5‰", "5 %"],
    ["5″", "5"],
    ["5″", "5′"],
    ["5 ℃", "5"],
    ["≠ 5 mm", "5 mm"],
    ["¥ 5", "5"],
    ["⌀8", "8"],
    // A space for the thousands.
    ["5 000,50 kg", "5 000 kg"],
    ["1 200,500 kg", "1 200 500 kg"],
    ["1 200.500 kg", "1 200 500 kg"],
  ])("„%s“ → „%s“ is another number (#922)", (before, after) => {
    for (const [, kind] of texts(before, after)) expect(["number", "wording"]).toContain(kind);
  });

  test("„~5 mm“ is about 5 mm", () => {
    expect(kindOf("Der Spalt ist ~5 mm.", "Der Spalt ist 5 mm.")).toBe("wording");
    expect(kindOf("Der Spalt ist ≈ 5 mm.", "Der Spalt ist 5 mm.")).toBe("wording");
    expect(kindOf("Der Spalt ist ~5 mm.", "Der Spalt ist ca. 5 mm.")).toBeUndefined();
  });

  test.each([
    ["½ l", "0,5 l"],
    ["1½ l", "1.5 l"],
    ["1 ½ l", "1½ l"],
    ["1200½ l", "1 200 ½ l"],
    ["5‰", "5 ‰"],
    ["5 ℃", "5 °C"],
    ["≠5 mm", "≠ 5 mm"],
    ["5 000,50 kg", "5000,5 kg"],
    ["5 000.50 kg", "5000.5 kg"],
    ["1 200 500,50 kg", "1200500,5 kg"],
    ["bis 50 000", "bis 50000"],
    // No amount changes with these.
    ["= 5 mm", "5 mm"],
    ["5* mm", "5 mm"],
    ["„Fehler 5“", '"Fehler 5"'],
    ["Einkauf → 5 Teile", "Einkauf 5 Teile"],
  ])("„%s“ → „%s“ is the same one (#922)", (before, after) => {
    expect(texts(before, after)).toEqual([
      ["German", undefined],
      ["English", undefined],
    ]);
  });

  test("a space is read like the point of the language", () => {
    expect(kindOf("Die Grenze ist 5 000,50 EUR.", "Die Grenze ist 5.000,50 EUR.")).toBeUndefined();
    expect(kindOf("Die Grenze ist 50 000.", "Die Grenze ist 50.000.")).toBeUndefined();
    expect(kindOf("The limit is 5 000.50 EUR.", "The limit is 5,000.50 EUR.")).toBeUndefined();
  });

  test("marks that fit neither way of writing: in doubt it is another number", () => {
    expect(kindOf("Die Grenze ist 1234.500 kg.", "Die Grenze ist 1234500 kg.")).toBe("number");
    expect(kindOf("Die Adresse ist 10.0.0.1.", "Die Adresse ist 1.0.0.0.1.")).toBe("number");
  });
});

describe("what a second review tried (#949)", () => {
  const isShown = (before: string, after: string) => found(before, after).length > 0;
  /** A text with these headings, and a line below each. */
  const outline = (...headings: string[]) =>
    headings.map((one) => `## ${one}\n\nText.`).join("\n\n");

  test.each([
    ["5 Minuten warten", "50 Minuten warten"],
    ["2.5 kg einfüllen", "25 kg einfüllen"],
    ["2 000 kg heben", "5 000 kg heben"],
    ["1.000 Schrauben zählen", "10.000 Schrauben zählen"],
    ["5 mW einstellen", "5 MW einstellen"],
    ["3 Schrauben lösen", "5 Schrauben lösen"],
    ["2.1 5 Minuten warten", "2.1 50 Minuten warten"],
  ])("a heading that begins with an amount: „%s“ → „%s“", (before, after) => {
    expect(isShown(outline(before), outline(after))).toBe(true);
  });

  test("an amount among sections that are counted", () => {
    const counted = (one: string) => outline("1 Zweck", "2 Holen", one, "3 Prüfen");
    expect(isShown(counted("3 Minuten warten"), counted("30 Minuten warten"))).toBe(true);
    expect(isShown(counted("8 Schrauben lösen"), counted("6 Schrauben lösen"))).toBe(true);
    // What it cannot tell: here it is the third section, and nobody sees that it was three screws.
    const third = (one: string) => outline("1 Zweck", "2 Holen", one, "4 Prüfen");
    expect(isShown(third("3 Schrauben lösen"), third("5 Schrauben lösen"))).toBe(false);
  });

  test("the number of a heading is none, whatever stands behind it", () => {
    for (const [before, after] of [
      ["2.1 Waage einschalten", "3.1 Waage einschalten"],
      ["2. Waage einschalten", "3. Waage einschalten"],
      ["2.1 5 Minuten warten", "3.1 5 Minuten warten"],
    ] as const)
      expect(isShown(outline(before), outline(after)), before).toBe(false);
    // One more section: the numbers of all behind it change.
    expect(
      isShown(
        outline("1 Zweck", "2 Schrauben lösen", "3 Prüfen"),
        outline("1 Zweck", "2 Vorbereiten", "3 Schrauben lösen", "4 Prüfen"),
      ),
    ).toBe(false);
    expect(
      isShown(
        outline("2.3 Zeiten", "2.4 Stunden erfassen"),
        outline("3.3 Zeiten", "3.4 Stunden erfassen"),
      ),
    ).toBe(false);
  });

  const inSentence = (value: string) => `Der Wert ist ${value} dort.`;

  test.each(
    [
      "mW MW",
      "mPa MPa",
      "mV MV",
      "mA MA",
      "mHz MHz",
      "mΩ MΩ",
      "mWh MWh",
      "mg Mg",
      "mSv MSv",
      "mVar MVar",
      "mNm MNm",
      "mOhm MOhm",
      // Bit and byte, second and siemens, nanometre and newton metre, picoampere and pascal.
      "Mb MB",
      "kb kB",
      "ms mS",
      "µs µS",
      "µs/cm µS/cm",
      "nm Nm",
      "pA Pa",
      "mW/m² MW/m²",
      // Alone behind a number.
      "g G",
      "t T",
      "s S",
    ].map((units) => units.split(" ") as [string, string]),
  )("„5 %s“ and „5 %s“ are two", (small, large) => {
    for (const number of ["5 ", "5", "fünf ", "5 bis 10 "]) {
      // A letter alone is a unit only behind a number.
      if (small.length === 1 && number === "fünf ") continue;
      expect(isShown(inSentence(number + small), inSentence(number + large)), number).toBe(true);
    }
    if (small.length > 1)
      expect(
        isShown(inSentence(`eine 5-${small}-Anlage`), inSentence(`eine 5-${large}-Anlage`)),
      ).toBe(true);
  });

  test.each(
    "mbit/s Mbit/s,ml ML,ml Ml,mbar MBAR,h H,m M,m/min M/MIN,km Kilometer,kW Kilowatt,kg KG,kg Kg,kW KW,kWh KWH,mm MM,cm CM,km KM,min MIN,l L,ml mL,V v,bar Bar,Hz HZ,kPa KPA,MHz MHZ,EUR eur,Stück stück,Tage TAGE,A Ampere,l/min L/min"
      .split(",")
      .map((units) => units.split(" ") as [string, string]),
  )("„5 %s“ and „5 %s“ are one", (one, other) => {
    expect(isShown(inSentence(`5 ${one}`), inSentence(`5 ${other}`))).toBe(false);
  });

  const row = (cell: string) => `| Raum | Wert |\n|---|---|\n| Kühlraum | ${cell} |`;

  test.each([
    ["Bei − 18 °C lagern.", "Bei 18 °C lagern."],
    ["Bei – 18 °C lagern.", "Bei 18 °C lagern."],
    ["Bei - 18 °C lagern.", "Bei 18 °C lagern."],
    ["Von − 18 bis − 5 °C lagern.", "Von 18 bis 5 °C lagern."],
    ["Auf – 5 V stellen.", "Auf 5 V stellen."],
    ["Kühlraum (– 18 °C) schließen.", "Kühlraum (18 °C) schließen."],
    ["Store at – 18 °C.", "Store at 18 °C."],
    [row("-18 °C"), row("18 °C")],
    [row("− 18 °C"), row("18 °C")],
  ])("a minus with a space behind it: „%s“ → „%s“", (before, after) => {
    expect(isShown(before, after)).toBe(true);
    expect(isShown(before, before.replace(/[−–-] (?=\d)/g, "-"))).toBe(false);
  });

  test.each([
    ["Fertig – 5 Minuten warten.", "Fertig, 5 Minuten warten."],
    ["Der Schrank – 3 Fächer – ist voll.", "Der Schrank, 3 Fächer, ist voll."],
    ["Bei 5 – 10 °C lagern.", "Bei 5 bis 10 °C lagern."],
    ["Zwischen 2 °C – 8 °C lagern.", "Zwischen 2 °C - 8 °C lagern."],
    // Many write their lists like that.
    ["– 5 Minuten warten", "5 Minuten warten"],
    [row("18 °C"), "Kühlraum, 18 °C"],
  ])("a dash is none: „%s“ → „%s“", (before, after) => {
    expect(isShown(before, after)).toBe(false);
  });

  test("a row of a table is shown with a dash between its cells", () => {
    expect(found(row("18 °C"), "")).toEqual([{ kind: "missing", before: "Kühlraum – 18 °C" }]);
  });

  test.each([
    ["Transfer 5 kg from tank Red to tank Blue.", "Transfer 5 kg from tank Blue to tank Red."],
    ["Aus Tank Rot 5 kg in Tank Blau pumpen.", "Aus Tank Blau 5 kg in Tank Rot pumpen."],
    // Turned round as well.
    ["Aus Tank Rot 5 kg in Tank Blau pumpen.", "In Tank Rot 5 kg aus Tank Blau pumpen."],
    [
      "5 kg aus dem roten Tank in den blauen Tank pumpen.",
      "5 kg aus dem blauen Tank in den roten Tank pumpen.",
    ],
    [
      "Ab 5.000 EUR das Blatt vom Einkauf an die Leitung geben.",
      "Ab 5.000 EUR das Blatt von der Leitung an den Einkauf geben.",
    ],
  ])("two places changed sides: „%s“ → „%s“", (before, after) => {
    expect(kindOf(before, after)).toBe("wording");
  });

  test.each([
    ["Aus Tank Rot 5 kg in Tank Blau pumpen.", "In Tank Blau 5 kg aus Tank Rot pumpen."],
    ["Aus der Halle 5 kg in den Keller bringen.", "In den Keller 5 kg aus der Halle bringen."],
    [
      "Von der Waage langsam 5 kg in den Eimer schütten.",
      "In den Eimer langsam 5 kg von der Waage schütten.",
    ],
    [
      "In the morning bring 5 parts from the store to the line.",
      "Bring 5 parts from the store to the line in the morning.",
    ],
    [
      "Den Bericht innerhalb von 3 Tagen im Ordner ablegen.",
      "Innerhalb von 3 Tagen den Bericht im Ordner ablegen.",
    ],
  ])("a sentence that was only turned round says nothing: „%s“ → „%s“", (before, after) => {
    expect(isShown(before, after)).toBe(false);
  });

  test("of two copies whose places changed sides in one, that one is shown", () => {
    const [one, other] = [
      "Aus Tank Rot 5 kg in Tank Blau pumpen.",
      "Aus Tank Blau 5 kg in Tank Rot pumpen.",
    ];
    expect(found(`${one}\n\n${one}`, `${other}\n\n${one}`)).toEqual([
      { kind: "wording", before: one, after: other },
    ]);
  });
});

describe("what a third review tried (#949)", () => {
  const isShown = (before: string, after: string) => found(before, after).length > 0;
  const outline = (all: string) =>
    all
      .split(" | ")
      .map((one) => `## ${one}\n\nText.`)
      .join("\n\n");

  test.each([
    // A day is no section.
    ["10. 12. 2025 Inventur", "11. 12. 2025 Inventur"],
    ["24. 12. geschlossen", "31. 12. geschlossen"],
    ["15. 1. bis 31. 1. Inventur", "10. 1. bis 31. 1. Inventur"],
    ["24. Dezember geschlossen", "31. Dezember geschlossen"],
    // A unit in small letters is no title.
    ["2.4 Prüfen | 2.5 kg einfüllen", "2.4 Prüfen | 25 kg einfüllen"],
    ["1 Zweck | 2 mm fräsen | 3 Ende", "1 Zweck | 20 mm fräsen | 3 Ende"],
    ["1.5 Zoll Rohr", "2.5 Zoll Rohr"],
    ["1.5 Umdrehungen drehen", "2.5 Umdrehungen drehen"],
    ["5 % Zuschlag", "8 % Zuschlag"],
    ["3 x drücken", "5 x drücken"],
  ])("the headings „%s“ → „%s“ are shown", (before, after) => {
    expect(isShown(outline(before), outline(after))).toBe(true);
  });

  test.each([
    [
      "1 Zweck | 2 „Not-Aus“ drücken | 3 Schrauben lösen | 4 Haube öffnen",
      "1 Zweck | 2 Vorbereiten | 3 „Not-Aus“ drücken | 4 Schrauben lösen | 5 Haube öffnen",
    ],
    [
      "1 Zweck | 2 (Optional) Filter tauschen | 3 Ende",
      "1 Zweck | 2 (Optional) Filter tauschen | 3 Neu | 4 Ende",
    ],
    ["1 Zweck | 2 – Vorbereitung | 3 Ende", "1 Zweck | 2 – Vorbereitung | 3 Neu | 4 Ende"],
    ["4 Ablauf | 5 Ablage | 6 Archiv", "5 Ablauf | 6 Ablage | 7 Archiv"],
    ["1 Zweck | 2 Teile | 4 Prüfen | 5 Ende", "1 Zweck | 2 Teile | 3 Prüfen | 4 Ende"],
    // A second part counts from the begin again.
    ["1 Zweck | 2 Teile | 1 Zweck | 2 Holen", "1 Zweck | 2 Teile | 1 Neu | 2 Zweck | 3 Holen"],
    ["1 Zweck | 2 Personen einweisen | 3 Ende", "1 Zweck | 2 Neu | 3 Personen einweisen | 4 Ende"],
    [
      "1 Zweck | 2 MS Teams einrichten | 3 Ende",
      "1 Zweck | 2 Neu | 3 MS Teams einrichten | 4 Ende",
    ],
    ["2 Zeiten | 2.1 Stunden erfassen", "3 Zeiten | 3.1 Stunden erfassen"],
    [
      "2.3 Zeiten | 2.3.1 Tage | 2.4 Stunden buchen",
      "3.3 Zeiten | 3.3.1 Tage | 3.4 Stunden buchen",
    ],
  ])("another number before the headings „%s“ is no change", (before, after) => {
    expect(found(outline(before), outline(after))).toEqual([]);
  });

  const row = (...cells: string[]) => `| A | B |\n|---|---|\n| ${cells.join(" | ")} |`;

  test.each([
    ["Bei –18 °C lagern.", "Bei 18 °C lagern."],
    ["Kühlraum: –18 °C", "Kühlraum: 18 °C"],
    ["Bei \u201118 °C lagern.", "Bei 18 °C lagern."],
    ["Zwischen –18 °C und –22 °C lagern.", "Zwischen 18 °C und 22 °C lagern."],
    [row("Raum 3", "–18 °C"), row("Raum 3", "18 °C")],
    ["In Halle 3 bei − 18 °C lagern.", "In Halle 3 bei 18 °C lagern."],
    ["Kühlraum 2 auf − 18 °C stellen.", "Kühlraum 2 auf 18 °C stellen."],
    ["Store in room 3 at – 18 °C.", "Store in room 3 at 18 °C."],
    ["Den Hebel auf –90° drehen.", "Den Hebel auf 90° drehen."],
    // Two places changed sides, and another „nach“, „in“ or „to“ stands before them.
    [
      "Nach der Prüfung 5 kg aus Tank Rot in Tank Blau pumpen.",
      "Nach der Prüfung 5 kg aus Tank Blau in Tank Rot pumpen.",
    ],
    ["Aus Tank A 5 kg in Tank B pumpen.", "Aus Tank B 5 kg in Tank A pumpen."],
    [
      "To start, move 5 parts from the store to the line.",
      "To start, move 5 parts from the line to the store.",
    ],
  ])("„%s“ → „%s“ is shown", (before, after) => {
    expect(isShown(before, after)).toBe(true);
  });

  test.each([
    ["Ofen vorheizen – 180 °C.", "Ofen vorheizen: 180 °C."],
    ["Den Hebel drehen – 90° nach rechts.", "Den Hebel drehen: 90° nach rechts."],
    [row("Ofen", "180 °C"), "Ofen – 180 °C"],
    ["Nachsehen, ob es warm ist – 5 Minuten.", "Nachsehen, ob es warm ist: 5 Minuten."],
    ["10\u201112 mm bohren.", "10-12 mm bohren."],
    [
      "5 Teile vom Lager zur Linie, 3 Kisten von der Linie zum Lager.",
      "3 Kisten von der Linie zum Lager, 5 Teile vom Lager zur Linie.",
    ],
  ])("„%s“ → „%s“ says nothing", (before, after) => {
    expect(isShown(before, after)).toBe(false);
  });
});

describe("at the beginning of a heading (#1005)", () => {
  const outline = (all: string) =>
    all
      .split(" | ")
      .map((one) => `## ${one}\n\nText.`)
      .join("\n\n");

  test.each([
    // A capital letter alone is an amount when no section counts with it.
    ["5.5 A maximum load", "6.5 A maximum load"],
    ["16 A Sicherung einsetzen", "10 A Sicherung einsetzen"],
    ["1 Zweck | 2 Sicherung | 5.5 A einstellen", "1 Zweck | 2 Sicherung | 6.5 A einstellen"],
    ["5.5 K Abstand halten", "6.5 K Abstand halten"],
    ["5.5 kA prüfen", "6.5 kA prüfen"],
    ["5.5 MW einstellen", "5.5 mW einstellen"],
    // A minus with a space behind it.
    ["- 18 °C lagern", "18 °C lagern"],
    ["– 18 °C lagern", "18 °C lagern"],
    ["- 80 °C", "80 °C"],
    ["− 18 °C lagern", "18 °C lagern"],
    ["- 18 °C lagern", "- 28 °C lagern"],
    ["3. - 18 °C lagern", "3. 18 °C lagern"],
  ])("„%s“ → „%s“ is shown", (before, after) => {
    expect(found(outline(before), outline(after)).length).toBeGreaterThan(0);
  });

  test.each([
    // „A“ as a word: a section that counts with its neighbours, with one more before it.
    ["2 Basics | 2.1 A short overview", "3 Basics | 3.1 A short overview"],
    ["2.3 Parts | 2.4 A closer look", "2.4 Parts | 2.5 A closer look"],
    ["2.1 A short overview | 2.2 Parts", "3.1 A short overview | 3.2 Parts"],
    ["1 Purpose | 2 A short overview", "1 Purpose | 2 New | 3 A short overview"],
    ["1. A short overview", "2. A short overview"],
    ["2.3 A-Säule prüfen", "3.3 A-Säule prüfen"],
    // The same amount, written in another way.
    ["- 18 °C lagern", "-18 °C lagern"],
    ["5.5 A maximum load", "5.5 Ampere maximum load"],
    // No degrees, no minus.
    ["– 5 Minuten warten", "5 Minuten warten"],
    ["Ofen vorheizen – 180 °C", "Ofen vorheizen: 180 °C"],
  ])("„%s“ → „%s“ says nothing", (before, after) => {
    expect(found(outline(before), outline(after))).toEqual([]);
  });

  test("a line of the text may begin with a dash as the sign of a list", () => {
    expect(found("– 18 °C prüfen", "18 °C prüfen")).toEqual([]);
  });
});

describe("two sentences are quoted together only when they stand beside each other (#906)", () => {
  const ONE = "Ab 5.000 EUR das Blatt drucken und der Einkaufsleitung geben.";
  const [FIRST, SECOND] = ["Ab 5.000 EUR das Blatt drucken.", "Es der Einkaufsleitung geben."];
  const BETWEEN = "Warten, bis die Leitung freigibt.";
  const quoted = (before: string, after: string) => found(before, after).map((one) => one.after);

  test.each([
    ["in one paragraph", `${FIRST} ${SECOND}`],
    ["in two paragraphs", `${FIRST}\n\n${SECOND}`],
    ["as two steps of a list", `1. ${FIRST}\n2. ${SECOND}`],
  ])("one that became two, %s", (_, after) => {
    expect(quoted(ONE, after)).toEqual([`${FIRST} ${SECOND}`]);
  });

  test.each([
    ["a sentence that stood there before", BETWEEN],
    ["what is left open", "**Offen:** Wer gibt frei?"],
    ["a heading", "## Danach"],
  ])("not across %s", (_, between) => {
    const before = between === BETWEEN ? `${ONE}\n\n${between}` : ONE;
    expect(quoted(before, `${FIRST}\n\n${between}\n\n${SECOND}`)).toEqual([FIRST]);
  });

  test("a heading is no half of one", () => {
    expect(quoted(ONE, `## Blatt der Einkaufsleitung geben\n\n${FIRST}`)).toEqual([FIRST]);
  });

  test("with another number, both halves are still quoted when nothing stands between them", () => {
    const [first, before] = [FIRST.replace("5.000", "6.000"), `${ONE}\n\n${BETWEEN}`];
    const after = `${first} ${SECOND}`;
    expect(found(before, `${after}\n\n${BETWEEN}`)).toEqual([
      { kind: "number", before: ONE, after },
    ]);
  });

  test("across a gap the half with the number is shown", () => {
    const before = `Print the release form above 5000 EUR and send it for signature.\n\n${BETWEEN}`;
    const after = `Print the release form above 6000 EUR.\n\n${BETWEEN}\n\nThen send it for signature.`;
    expect(found(before, after)).toEqual([
      {
        kind: "number",
        before: "Print the release form above 5000 EUR and send it for signature.",
        after: "Print the release form above 6000 EUR.",
      },
    ]);
  });
});

describe("a long text holds up nobody", () => {
  const many = (count: number, line: (at: number) => string) =>
    read(Array.from({ length: count }, (_, at) => line(at)).join("\n"));
  const took = (before: ReturnType<typeof read>, after: ReturnType<typeof read>) => {
    const start = performance.now();
    const count = changedFigures(before, after)?.length;
    return { count, ms: performance.now() - start };
  };

  test("every step has one word more", () => {
    const text = (more: string) =>
      many(
        400,
        (at) => `- Bei Teil Alpha${at} gilt ab ${at + 10} EUR die Regel${more} für alle Lager.`,
      );
    const { count, ms } = took(text(""), text(" nicht"));
    expect(count).toBe(400);
    expect(ms).toBeLessThan(1500);
  });

  test("a table whose rows are alike: each is held against the one in its place", () => {
    const table = (more: number) =>
      read(
        `| Teil | Menge |\n|---|---|\n${Array.from({ length: 400 }, (_, at) => `| Teil | ${at + more} kg |`).join("\n")}`,
      );
    const [before, after] = [table(1000), table(5000)];
    const { count, ms } = took(before, after);
    expect(count).toBe(400);
    expect(ms).toBeLessThan(1500);
    expect(changedFigures(before, after)?.[399]).toMatchObject({ after: "Teil – 5399 kg" });
  });

  test("the same step many times, with its two places changed", () => {
    const step = (from: string, to: string) =>
      many(2000, () => `- Aus Tank ${from} 5 kg in Tank ${to} pumpen.`);
    const { count, ms } = took(step("Rot", "Blau"), step("Blau", "Rot"));
    expect(count).toBe(2000);
    expect(ms).toBeLessThan(1500);
  });

  test("signs without end, and more sentences than anybody reads", () => {
    const { ms } = took(read(`a${".".repeat(64_000)}b 5 kg`), read("c"));
    expect(ms).toBeLessThan(500);
    for (const sign of ["–", "!", "−", ".", "a/"]) {
      const heading = read(`## 3 a${sign.repeat(30_000)}a`);
      expect(took(heading, read("c")).ms, sign).toBeLessThan(500);
    }
    const block = (text: string) => ({
      kind: "paragraph" as const,
      children: [{ kind: "text" as const, text }],
    });
    expect(
      changedFigures(
        Array.from({ length: 4001 }, (_, at) => block(`Teil ${at} wiegt 5 kg.`)),
        [],
      ),
    ).toBeUndefined();
  });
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
