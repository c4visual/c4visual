import { expect, test } from "vitest";
import { type PdfPageText, readPdf } from "../src/pdf/index";
import { line, pdfFile } from "./pdf-fixtures";

// A small fixed set of random tables whose cells name their row and column: V3x1 belongs into row 3 below H0x1. The large run prints such tables with a
// browser: examples/knowledge-material/measure/random-tables.ts.

let state = 661;
const random = () => {
  state = (state + 0x6d2b79f5) | 0;
  let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
  mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
  return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
};
const pick = <T>(all: readonly T[]): T => all[Math.floor(random() * all.length)] as T;
const between = (from: number, to: number) => from + Math.floor(random() * (to - from + 1));

const SIZE = 8;
/** The width of a text in Helvetica, for the signs these tables use. */
const widthOf = (text: string) =>
  [...text].reduce(
    (sum, sign) => sum + (/[A-Z]/.test(sign) ? 0.7 : /[ fijlrt]/.test(sign) ? 0.28 : 0.556),
    0,
  ) * SIZE;

/** A table as the operations of a page. */
function table(): { readonly draw: string; readonly cells: ReadonlySet<string> } {
  const [columns, rows] = [between(2, 5), between(3, 9)];
  const look = {
    lines: pick(["all", "rows", "head", "groups", "none", "none"]),
    head: pick(["F1", "F2", "F2"]),
    align: Array.from({ length: columns }, () => pick(["left", "left", "right", "middle"])),
    headAlign: pick(["left", "right", "middle"]),
    side: pick([2, 4, 8]),
    step: between(10, 18),
    empty: pick([0, 0.15, 0.3]),
    long: pick([0, 0, 0.3]),
  };
  const texts = Array.from({ length: rows }, (_, row) =>
    Array.from({ length: columns }, (_, column) => {
      if (row > 0 && column > 0 && random() < look.empty) return "";
      const more = random() < look.long ? pick([" zu", " offen", " aus bis"]) : "";
      return `${row === 0 ? "H" : "V"}${row}x${column}${more}`;
    }),
  );
  const room = pick([0, 0, 15, 40]);
  let x = 20;
  const edges = texts[0]?.map((_, column) => {
    const from = x;
    x += Math.max(...texts.map((row) => widthOf(row[column] ?? ""))) + 2 * look.side + room;
    return [from, x] as const;
  }) as (readonly [number, number])[];
  const top = 180;
  let draw = "";
  for (const [row, own] of texts.entries())
    for (const [column, text] of own.entries()) {
      if (text === "") continue;
      const [from, to] = edges[column] as readonly [number, number];
      const align = row === 0 ? look.headAlign : look.align[column];
      const [left, right] = [from + look.side, to - look.side - widthOf(text)];
      const at = align === "left" ? left : align === "right" ? right : (left + right) / 2;
      draw += line(text, at, top - look.step * row, SIZE, row === 0 ? look.head : "F1");
    }
  const isDrawn = (row: number) =>
    ({ all: true, rows: true, head: row === 1, groups: row % 3 === 1, none: false })[look.lines];
  for (let row = 0; row <= rows; row++)
    if (isDrawn(row)) draw += `20 ${top + look.step - 3 - look.step * row} ${x - 20} 0.5 re f `;
  if (look.lines === "all")
    for (const place of [20, ...edges.map(([, to]) => to)])
      draw += `${place} ${top + look.step - 3 - look.step * rows} 0.5 ${look.step * rows} re f `;
  return { draw, cells: new Set(texts.flat().flatMap((text) => text.match(/^[HV]\d+x\d/) ?? [])) };
}

test("no value of a random table stands in another row or below another head", async () => {
  const cases = Array.from({ length: 100 }, table);
  const pages: PdfPageText[] = [];
  await readPdf(pdfFile(cases.map(({ draw }) => ({ draw, box: "0 0 700 200" }))), {
    ...{ pages: 200, copyAllowed: false, clean: (text) => text },
    page: async (page) => void pages.push(page),
  });
  let tables = 0;
  for (const [at, { text }] of pages.entries()) {
    const seen = new Set(text.match(/[HV]\d+x\d/g));
    expect({
      at,
      missing: [...(cases[at]?.cells ?? [])].filter((cell) => !seen.has(cell)),
    }).toEqual({
      ...{ at, missing: [] },
    });
    const lines = text.split("\n").filter((one) => one.startsWith("|") && !one.includes("---"));
    if (lines.length > 0) tables++;
    // An empty row stands above a table whose head is not certain.
    const rows = lines
      .map((one) => one.slice(1, -1).split("|"))
      .filter((own) => own.some((cell) => cell.trim() !== ""));
    const wrong = rows.flatMap((own) => {
      const [row] = own.join().match(/\d+(?=x)/) ?? [];
      return own.filter(
        (cell, column) =>
          cell.trim() !== "" && !new RegExp(`^ [HV]${row}x${column}(?!.*[HV]\\d)`).test(cell),
      );
    });
    expect({ at, wrong }).toEqual({ at, wrong: [] });
    // What is no table: no line runs on from one row to the next.
    for (const one of text.split("\n")) {
      if (one.startsWith("|")) continue;
      expect(new Set(one.match(/(?<=[HV])\d+(?=x)/g)).size, `page ${at}: ${one}`).toBeLessThan(2);
    }
  }
  // Not by calling none of them a table: about one in six has lines around every cell.
  expect(tables).toBeGreaterThan(10);
});
