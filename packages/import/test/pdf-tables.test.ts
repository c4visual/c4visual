import { expect, test } from "vitest";
import { line } from "./pdf-fixtures";
import { box, gaps, head, only, read, row } from "./pdf-reading";

// What an independent review found with tables printed by a browser: each of these came out as a table with a value below a wrong head, as one sentence, or
// without some of its texts.

const numbers = Array.from({ length: 13 }, (_, at) => at);

test("the same values in the rows at the edge of each page are no running header", async () => {
  const { pages } = await read(
    [0, 1, 2, 3].map(
      (page) =>
        box(
          [...numbers, 13]
            .map((at) => 184 - 14 * at)
            .concat(200)
            .sort((a, b) => b - a),
          [15, 85, 135, 180],
        ) +
        head(190, [20, "Artikel"], [90, "Menge"], [140, "Einheit"]) +
        numbers
          .map((at) =>
            row(174 - 14 * at, [20, `P-${100 + 13 * page + at}`], [90, "1"], [140, "Stk"]),
          )
          .join(""),
    ),
  );
  for (const [page, { text }] of pages.entries()) {
    const lines = text.split("\n");
    expect(lines[0]).toBe("| Artikel | Menge | Einheit |");
    expect(lines.slice(2)).toEqual(numbers.map((at) => `| P-${100 + 13 * page + at} | 1 | Stk |`));
  }
});

test("a head that stands apart from its rows on each page stays, a header above a table does not", async () => {
  const table = (page: number) =>
    head(190, [20, "Code"], [80, "Druck"], [140, "Temp"]) +
    [0, 1, 2, 3]
      .map((at) => row(166 - 12 * at, [20, `E${4 * page + at}`], [80, "5 bar"], [140, "50 C"]))
      .join("");
  const { pages } = await read([0, 1, 2, 3].map(table));
  for (const { text } of pages) expect(gaps(text)).toContain("Code … Druck … Temp");
  const headers = await read(
    [0, 1, 2, 3].map(
      (page) =>
        row(190, [20, "Quellwerk"], [140, `Seite ${page + 1}`]) +
        head(160, [20, "Code"], [80, "Druck"], [140, "Temp"]) +
        [0, 1, 2, 3]
          .map((at) => row(148 - 12 * at, [20, `E${4 * page + at}`], [80, "5 bar"], [140, "50 C"]))
          .join(""),
    ),
  );
  for (const { text } of headers.pages)
    expect(gaps(text).startsWith("```\nCode … Druck")).toBe(true);
});

test("columns with narrow gaps are neither one sentence nor two values in one cell", async () => {
  const narrow = [
    ["Nr", "Soll", "Ist"],
    ["701", "100", "120"],
    ["702", "", "140"],
    ["703", "110", "130"],
    ["704", "150", ""],
  ].map((cells, at) =>
    row(
      180 - 14 * at,
      ...cells.flatMap((text, column) => (text === "" ? [] : [[20 + 21 * column, text] as const])),
    ),
  );
  // A word beside them shows that the file has signs for its spaces.
  const { text } = await only(
    line("Die Werte der Pumpen sind geprueft.", 20, 100, 8) + narrow.join(""),
  );
  expect(gaps(text)).toBe(
    "```\nNr … Soll … Ist\n701 … 100 … 120\n702 … 140\n703 … 110 … 130\n704 … 150\n```\n\nDie Werte der Pumpen sind geprueft.",
  );
  const [, , , second = "", third = ""] = text.split("\n");
  expect(second.indexOf("140")).toBe(third.indexOf("130"));
});

test("heads in the middle above values on the left are not brought together by their order", async () => {
  const page = await only(
    head(180, [20, "Code"], [84, "Soll"], [150, "Ist"]) +
      row(168, [20, "E1"], [60, "10"], [120, "12"]) +
      row(156, [20, "E2"], [120, "14"]) +
      row(144, [20, "E3"], [60, "11"], [120, "13"]),
  );
  expect(gaps(page.text)).toBe("```\nCode … Soll … Ist\nE1 … 10 … 12\nE2 … 14\nE3 … 11 … 13\n```");
  expect(page.lost).toEqual({ "table-printed": 1 });
});

test("a head in two lines whose first one stands above one column is not cut", async () => {
  const { text } = await only(
    head(180, [20, "Druck"]) +
      head(170, [20, "Motor"], [80, "Code"], [140, "Folge"]) +
      row(158, [20, "5 bar"], [80, "E1"], [140, "Halt"]) +
      row(146, [20, "7 bar"], [80, "E2"], [140, "Halt"]),
  );
  expect(gaps(text)).toBe(
    "```\nDruck\nMotor … Code … Folge\n5 bar … E1 … Halt\n7 bar … E2 … Halt\n```",
  );
});

test("spaces in a row are the gap between two columns", async () => {
  // As a program prints a list: every column begins at the same letter.
  const printed = ["Code      Druck", "E1        5 bar", "E2        7 bar"];
  const { text } = await only(
    printed.map((words, at) => `BT /F3 8 Tf 20 ${180 - 12 * at} Td (${words}) Tj ET `).join(""),
    {
      fonts: "/F3 5 0 R",
      objects: ["<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>"],
    },
  );
  expect(gaps(text)).toBe("```\nCode … Druck\nE1 … 5 bar\nE2 … 7 bar\n```");
});

test("sentences in two short columns are never mixed", async () => {
  const left = [
    "Vor dem Start die Haube",
    "oeffnen und den Filter",
    "einsetzen. Das Ventil 1",
    "bleibt geschlossen.",
  ];
  const right = [
    "Nach dem Stopp warten.",
    "Erst dann das Ventil 2",
    "von Hand oeffnen und",
    "den Druck ablassen.",
  ];
  const { text } = await only(
    left.map((words, at) => row(180 - 10 * at, [10, words], [106, right[at] ?? ""])).join(""),
  );
  // Few and short lines: a table, two columns, nobody can say. They stay as they stand.
  expect(gaps(text).split("\n").slice(1, 3)).toEqual([
    "Vor dem Start die Haube … Nach dem Stopp warten.",
    "oeffnen und den Filter … Erst dann das Ventil 2",
  ]);
});

test.each([
  ["a value is missing", ["MES-101", ""], ["MES-102", "7 bar"]],
  ["both have a value", ["MES-101", "5 bar"], ["MES-102", "7 bar"]],
  ["names in small letters", ["gvl01", "offen"], ["gvl02", "zu"]],
  ["each has another one", ["MES-101", ""], ["", "7 bar"]],
])("lines around a group of rows do not make one row of it: %s", async (_, one, two) => {
  const rows = [one, two, ["MES-201", "9 bar"], ["MES-202", ""]];
  const { text, lost } = await only(
    box([190, 172, 146, 120], [15, 80, 150]) +
      head(177, [20, "Code"], [85, "Druck"]) +
      rows
        .map(([code = "", value = ""], at) =>
          row(
            162 - 12 * at - (at > 1 ? 2 : 0),
            ...(code === "" ? [] : [[20, code] as const]),
            ...(value === "" ? [] : [[85, value] as const]),
          ),
        )
        .join(""),
  );
  expect(lost).toEqual({ "table-printed": 1 });
  const lines = text.split("\n");
  for (const [code = "", value = ""] of rows)
    if (code !== "")
      expect(gaps(lines.find((line) => line.startsWith(code)) ?? "")).toBe(
        value === "" ? code : `${code} … ${value}`,
      );
});

test("a cell whose words say that they go on is one text, one that only may is not", async () => {
  const drawn = (above: string, below: string) =>
    only(
      box([190, 172, 146, 128], [15, 60, 134]) +
        head(177, [20, "Code"], [65, "Ursache"]) +
        row(162, [20, "E1"], [65, above]) +
        row(151, [65, below]) +
        row(133, [20, "E2"], [65, "Not-Aus"]),
    );
  for (const [above, below] of [
    ["Klappe und der", "Motor klemmen"],
    ["Sicherheits-", "ventil klemmt"],
  ] as const)
    expect((await drawn(above, below)).text).toContain("| E1 | ");
  for (const [above, below] of [
    ["Druck niedrig", "Motor klemmt"],
    ["druck niedrig", "motor klemmt"],
    ["Druck am Eingang", "ist zu niedrig"],
    ["Lampe blinkt", "aus"],
    ["24 V +", "0 V"],
    ["Pumpe A", "Pumpe B"],
    ["24V-", "PE"],
    ["Dichtung,", "Feder"],
    ["Druck von", "bis"],
  ] as const)
    expect((await drawn(above, below)).lost).toEqual({ "table-printed": 1 });
});

test("values of rows with two lines stay at the edge of each page", async () => {
  const { pages } = await read(
    [0, 1, 2, 3].map((page) =>
      numbers
        .slice(0, 7)
        .map(
          (at) =>
            row(
              192 - 30 * at,
              [20, `P-${100 + 7 * page + at}`],
              [70, "Dichtung"],
              [130, "1"],
              [160, "Stk"],
            ) + row(182 - 30 * at, [70, "aus Gummi"]),
        )
        .join(""),
    ),
  );
  for (const { text } of pages)
    for (const value of ["Dichtung", "aus Gummi", " 1 ", "Stk", "P-1"])
      expect(text.split(value)).toHaveLength(8);
});

test("a cell that is not closed by lines on all four sides makes no table", async () => {
  const levels = [190, 172, 154, 136];
  const texts =
    head(177, [20, "Code"], [85, "Druck"]) +
    row(159, [20, "E1"], [85, "5 bar"]) +
    row(141, [20, "E2"], [85, "7 bar"]);
  const closed = await only(box(levels, [15, 80, 150]) + texts);
  expect(closed.text).toBe("| Code | Druck |\n| --- | --- |\n| E1 | 5 bar |\n| E2 | 7 bar |");
  expect(closed.lost).toEqual({});
  // A cell over two rows, one over two columns, level lines alone, no lines at all.
  for (const lines of [
    `${box([190, 172, 136], [15, 80, 150])}80 154 m 150 154 l S `,
    `${box(levels, [15, 150])}80 154 m 80 190 l S `,
    box(levels, [15, 150]),
    "",
  ]) {
    const page = await only(lines + texts);
    expect(page.lost).toEqual({ "table-printed": 1 });
    expect(gaps(page.text)).toContain("Code … Druck\nE1 … 5 bar\nE2 … 7 bar");
  }
});

test("marks on the left and on the right of closed cells are two columns nobody has drawn a line between", async () => {
  const cells = (second: number) =>
    box([190, 172, 154, 136], [15, 80, 180]) +
    head(177, [20, "Test"], [100, "Ergebnis"]) +
    row(159, [20, "Druck"], [100, "x"]) +
    row(141, [20, "Strom"], [second, "x"]);
  expect((await only(cells(100))).lost).toEqual({});
  expect((await only(cells(150))).lost).toEqual({ "table-printed": 1 });
});

test("two columns below one head are not told apart without lines", async () => {
  const page = await only(
    head(180, [20, "Pr\\374fung"], [95, "Ergebnis ja und nein"]) +
      row(165, [20, "Druck"], [100, "x"]) +
      row(150, [20, "Strom"], [160, "x"]) +
      row(135, [20, "Zug"], [100, "x"]),
  );
  expect(page.lost).toEqual({ "table-printed": 1 });
  const lines = page.text.split("\n");
  const place = (name: string) => lines.find((one) => one.startsWith(name))?.indexOf("x") ?? 0;
  expect(place("Druck")).toBe(place("Zug"));
  expect(place("Strom")).toBeGreaterThan(place("Druck") + 5);
});

const SENTENCES = [
  "Der Terminal zeigt den Auftrag an der",
  "Maschine und meldet jede Unterbrechung",
  "sofort an die Leitung der Schicht weiter",
];
/** Lines of text, 7 points large, from the top of the page down. */
const column = (x: number, tops: readonly number[], from = 180) =>
  tops.map((y, at) => line(SENTENCES[at % 3] ?? "", x, from - y, 5)).join("");

test("columns are read one after the other when nothing speaks for rows, and quietly", async () => {
  const tops = Array.from({ length: 12 }, (_, at) => 8 * at);
  const { text, lost } = await only(column(7, tops) + column(107, tops, 176));
  expect(text.replace(/\s+/g, " ").match(/Der Terminal/g)).toHaveLength(8);
  expect(text).not.toContain("```");
  expect(lost).toEqual({});
});

test("columns of entries stay in their lines, however full they are, and the page says so", async () => {
  const tops = Array.from({ length: 12 }, (_, at) => 8 * at);
  for (const mark of ["\\225 ", "3. ", "4.2 ", "- "]) {
    // One entry on one side is enough.
    const { lost } = await only(
      column(7, tops) +
        column(107, tops.slice(1), 176) +
        line(`${mark}Der Terminal zeigt den Auftrag`, 107, 176, 5),
    );
    expect(lost).toEqual({ "layout-doubtful": 1, "table-printed": 1 });
  }
});

test("a list of faults whose remedies leave holes stays in its lines, and the page says so", async () => {
  // Each fault has three lines, each remedy one or two, and the second fault has none.
  const faults = Array.from({ length: 15 }, (_, at) => 8 * at + 6 * Math.floor(at / 3));
  const remedies = [0, 8, 60, 90, 98, 120];
  const page = await only(column(7, faults) + column(107, remedies));
  expect(page.lost).toEqual({ "layout-doubtful": 1, "table-printed": 1 });
  const lines = page.text.split("\n").slice(1, -1);
  // One line for each line of the page, and beside a remedy stands its fault.
  expect(lines).toHaveLength(15);
  expect(lines.flatMap((one, at) => (one.length > 60 ? [at] : []))).toEqual([0, 1, 6, 9, 10, 12]);
});

test("a table wider than the page, or open at its sides, never loses a column to a sentence behind it", async () => {
  const cells = (y: number, ...texts: readonly string[]) =>
    row(y, ...texts.map((text, at) => [18 + 60 * at, text] as const));
  const texts =
    head(182, [18, "Code"], [78, "Ort"], [138, "Wert"]) +
    cells(162, "E1", "Halle", "5 bar") +
    cells(142, "E2", "Lager", "7 bar");
  const levels = (from: number, to: number) =>
    [196, 176, 156, 136].map((y) => `${from} ${y} m ${to} ${y} l S `).join("");
  const uprights = (...xs: readonly number[]) => xs.map((x) => `${x} 136 m ${x} 196 l S `).join("");
  // Its last line is cut off with the edge of the page, or was never drawn.
  for (const lines of [
    levels(12, 260) + uprights(12, 72, 132),
    levels(12, 192) + uprights(12, 72, 132),
  ]) {
    const page = await only(lines + texts);
    expect(page.lost).toEqual({ "table-printed": 1 });
    expect(gaps(page.text)).toContain("Code … Ort … Wert\nE1 … Halle … 5 bar\nE2 … Lager … 7 bar");
  }
  // Lines that are drawn a little too long lead nowhere.
  const long = await only(levels(12, 196) + uprights(12, 72, 132, 192) + texts);
  expect(long).toMatchObject({ lost: {} });
  expect(long.text).toContain("| E1 | Halle | 5 bar |");
});

test("a word with a hyphen of its own below another one is no end of it", async () => {
  const lines = box([196, 176, 146], [12, 90, 180]);
  const cell = (first: string, second: string) =>
    only(
      lines +
        head(182, [18, "Taste"], [96, "Wert"]) +
        row(164, [18, first], [96, "1"]) +
        row(154, [18, second]),
    );
  const both = await cell("ein-", "aus-");
  expect(both.text).not.toContain("einaus");
  expect(both.lost).toEqual({ "table-printed": 1 });
  // A word that is cut in front of another one with a hyphen is still one word.
  const { text } = await only(
    `${row(180, [12, "Hier gelten die Vorschriften der Arbeitssicher-"])}${row(170, [12, "heits- und Gesundheitsschutzunterweisung."])}`,
  );
  expect(text).toContain("Arbeitssicherheits- und");
});

test("rows of long texts in two equal columns stay rows when their texts stand in the middle or at the bottom", async () => {
  const text = "Der Terminal zeigt den Auftrag an der";
  const cell = (count: number) => Array.from({ length: count }, () => text);
  // Half of the free place above a text, or all of it, and so many lines on the left and on the right of each row.
  const cases = [
    { part: 0.5, rows: ["7 5", "5 7", "7 6"] },
    { part: 1, rows: ["8 6", "5 4", "7 7"] },
  ].map(({ part, rows }) => ({ part, rows: rows.map((row) => row.split(" ").map(Number)) }));
  for (const { part, rows } of cases) {
    let [top, draw] = [280, ""];
    for (const [row, counts] of rows.entries()) {
      const high = 10 * Math.max(...counts);
      for (const [side, count] of counts.entries())
        for (const [at, one] of cell(count).entries()) {
          const own =
            at === 0 ? `${side === 0 ? "Fehler" : "Abhilfe"} ${row} ${one.slice(12)}` : one;
          const words = at === count - 1 ? `${own.slice(0, -1)}.` : own;
          draw += line(words, 10 + 160 * side, top - part * (high - 10 * count) - 10 * at, 8);
        }
      top -= high;
    }
    const page = (await read([{ draw, box: "0 0 320 300" }])).pages[0];
    expect(page?.lost).toEqual({ "layout-doubtful": 1, "table-printed": 1 });
  }
});

test("two cells no further apart than two words stay two where the file writes a sign for each space", async () => {
  const prose =
    line("Dieser Satz geht von einem Rand zum anderen und hat Zeichen.", 10, 190, 6) +
    line("Der zweite Satz ist genauso lang und hat sie an jeder Stelle.", 10, 182, 6);
  // "Druck zu" is about 32 points wide in Helvetica 8, so that 2 points are left.
  const cells = (y: number, one: string, x: number, other: string) =>
    line(one, 20, y, 8) + line(other, x, y, 8);
  const rows = prose + cells(150, "Druck zu", 54.6, "hoch 5 bar") + cells(138, "Zug", 54.6, "aus");
  expect((await only(rows)).text).toContain("Druck zu  hoch 5 bar\nZug       aus");
  // Two rows whose cells stand nowhere below each other: each may be a sentence.
  const two = cells(150, "Druck zu", 54.6, "hoch 5 bar") + cells(138, "Zug aus Halle", 73, "offen");
  expect((await only(prose + two)).lost).toEqual({ "layout-doubtful": 1 });
  // Alone, or beside a sign, a gap is the air around a word in another font, and so is one in a program's file that leaves signs out here and there.
  const alone = await only(prose + cells(150, "Druck zu", 54.6, "hoch 5 bar"));
  const code = cells(150, "Strg", 37, "+ S speichert") + cells(138, "Mit port", 53, "geht es los.");
  const loose = `${line("Dieser Satz geht von einem", 10, 190, 6)}${line("Rand zum anderen und hat wenige.", 86, 190, 6)}`;
  for (const { lost } of [alone, await only(prose + code), await only(loose + two)])
    expect(lost).toEqual({});
});
