import { expect, test } from "vitest";
import { line } from "./pdf-fixtures";
import { gaps, head, only, read, row } from "./pdf-reading";

// What an independent review found with tables printed by a browser: each of these came out as a table with a value below a wrong head, as one sentence, or
// without some of its texts.

const numbers = Array.from({ length: 13 }, (_, at) => at);

test("the same values in the rows at the edge of each page are no running header", async () => {
  const { pages } = await read(
    [0, 1, 2, 3].map(
      (page) =>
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
  for (const { text } of pages) expect(text).toContain("| Code | Druck | Temp |");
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
  for (const { text } of headers.pages) expect(text.startsWith("| Code | Druck |")).toBe(true);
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
