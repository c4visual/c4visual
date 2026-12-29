// Random tables and pages with a known truth, printed by headless Chromium and read by our own reader (#661): is every value of a table in the
// row and below the head it belongs to, and is no sentence mixed with its neighbour? After an independent review, which found with such tables what no
// written sample had shown.
//
//   node --import ./apps/server/src/resolve-hooks.ts examples/knowledge-material/measure/random-tables.ts [--seed 1] [--count 200] [--tagged] [--shape pages] [--keep <folder>]
//
// `--shape`: `pages`, running text in columns with lists and small tables; `faults`, a list whose first column is long texts, without lines; `parts`, a list over
// several pages that says the same in every row. `--keep`: writes the files that went wrong. A file that is read wrong and says so on its page
// (`layout-doubtful`) counts as marked.

import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { type PdfPageText, readPdf } from "../../../packages/import/src/pdf/index.ts";

const { values: options } = parseArgs({
  options: {
    seed: { type: "string", default: "1" },
    count: { type: "string", default: "200" },
    tagged: { type: "boolean", default: false },
    shape: { type: "string", default: "table" },
    keep: { type: "string" },
  },
});
const { chromium } = createRequire(new URL("../../../apps/web/package.json", import.meta.url))(
  "@playwright/test",
) as typeof import("@playwright/test");

// Mulberry32: every seed its own numbers. A simpler one soon gave the same tables again.
let state = Number(options.seed) * 0x9e3779b9;
const random = () => {
  state = (state + 0x6d2b79f5) | 0;
  let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
  mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
  return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
};
const pick = <T>(all: readonly T[]): T => all[Math.floor(random() * all.length)] as T;
const chance = (part: number) => random() < part;
const between = (from: number, to: number) => from + Math.floor(random() * (to - from + 1));
const WORDS =
  "Druck zu niedrig Klappe offen Motor steht Ventil defekt bitte Meister rufen und warten bis Licht aus".split(
    " ",
  );
const some = (count: number) => Array.from({ length: count }, () => pick(WORDS)).join(" ");

interface Case {
  readonly html: string;
  readonly margin: string;
  check(pages: readonly PdfPageText[]): string | undefined;
  /** Whether it came out as a table. */
  isTable(pages: readonly PdfPageText[]): boolean;
}

const textOf = (pages: readonly PdfPageText[]) => pages.map(({ text }) => text).join("\n\n");

/** A table whose cells name their row and column: `V3x1`, heads `H0x1`. */
function table(id: number): Case {
  const columns = between(2, 6);
  const rows = chance(0.15) ? between(45, 80) : between(3, 12);
  interface Cell {
    readonly name: string;
    readonly empty: boolean;
  }
  const grid: (Cell | undefined)[][] = Array.from({ length: rows }, () => []);
  const look = {
    border: pick(["all", "all", "row", "none", "none", "group", "head", "box", "box"]),
    padding: pick([0, 1, 2, 4, 8]),
    side: pick([2, 4, 6, 12]),
    vertical: pick(["top", "middle", "bottom", "baseline"]),
    size: pick([8, 9, 10, 11]),
    align: Array.from({ length: columns }, () => pick(["left", "left", "right", "center"])),
    head: pick(["left", "center", "right", ""]),
    weight: pick([700, 700, 400]),
    spans: chance(0.4),
    empty: pick([0, 0.1, 0.25]),
    long: pick([0, 0, 0.2, 0.5]),
    longHead: pick([0, 0, 0.3, 0.7]),
    // As a spreadsheet does: numbers on the right, words on the left, in one column.
    mixed: chance(0.15),
    line: pick([1.1, 1.3, 1.6]),
    width: pick(["100%", "auto", "60%"]),
    // As in a spreadsheet: columns as wide as somebody made them.
    fixed: chance(0.3)
      ? Array.from({ length: columns }, () => between(62, 110)).map(
          (width) => `<col style="width:${width}px">`,
        )
      : [],
  };
  let body = "";
  for (let row = 0; row < rows; row++) {
    let cells = "";
    for (let column = 0; column < columns; column++) {
      if (grid[row]?.[column] !== undefined) continue;
      let [down, across] = [1, 1];
      if (row > 0 && look.spans) {
        if (chance(0.12)) down = Math.min(rows - row, chance(0.3) ? 3 : 2);
        else if (chance(0.08)) across = Math.min(columns - column, 2);
      }
      for (let one = 1; one < across; one++)
        if (grid[row]?.[column + one] !== undefined) across = one;
      const isEmpty = row > 0 && column > 0 && down === 1 && across === 1 && chance(look.empty);
      const name = `${row === 0 ? "H" : "V"}${row}x${column}`;
      const longer = row > 0 ? look.long : look.longHead;
      const long = !isEmpty && chance(longer) ? ` ${some(between(1, row > 0 ? 7 : 2))}` : "";
      const cell = { name, empty: isEmpty };
      for (let a = 0; a < down; a++)
        for (let b = 0; b < across; b++) (grid[row + a] as (Cell | undefined)[])[column + b] = cell;
      const own = look.mixed ? (long === "" ? "right" : "left") : look.align[column];
      const align = row === 0 && look.head !== "" ? look.head : own;
      cells += `<${row === 0 ? "th" : "td"} rowspan=${down} colspan=${across} style="text-align:${align}">${isEmpty ? "" : name + long}</${row === 0 ? "th" : "td"}>`;
    }
    body += row === 0 ? `<thead><tr>${cells}</tr></thead><tbody>` : `<tr>${cells}</tr>`;
  }
  const lines = {
    all: "td,th{border:1px solid #777}",
    row: "td,th{border-bottom:1px solid #777}",
    group: `tr:nth-child(3n+1) td{padding-top:${look.padding + 10}px}`,
    head: "th{border-bottom:1px solid #333}",
    // Drawn around groups of three rows.
    box: "table{border:1px solid}td,th{border-left:1px solid;border-right:1px solid}tr:nth-child(3n+1) td,th{border-top:1px solid}",
    none: "",
  }[look.border];
  const html = `<style>body{font:${look.size}pt Arial;line-height:${look.line}}table{border-collapse:collapse;width:${look.width}}${look.fixed.length > 0 ? "table{table-layout:fixed;width:0}" : ""}
td,th{vertical-align:${look.vertical};padding:${look.padding}px ${look.side}px}th{font-weight:${look.weight}}${lines}</style>
<h2>Titel ${id}</h2><p>Ein Satz davor.</p><table>${look.fixed.join("")}${body}</tbody></table><p>Ein Satz danach.</p>`;

  const places = new Map<string, (readonly [number, number])[]>();
  for (const [row, cells] of grid.entries())
    for (const [column, cell] of cells.entries())
      if (cell !== undefined && !cell.empty)
        places.set(cell.name, [...(places.get(cell.name) ?? []), [row, column]]);
  const tables = (pages: readonly PdfPageText[]) =>
    textOf(pages)
      .split(/\n(?!\|)/)
      .map((block) =>
        block
          .split("\n")
          .filter((line) => line.startsWith("|") && !/^\|(?: --- \|)+$/.test(line))
          .map((line) => line.slice(1, -1).split(/(?<!\\)\|/)),
      )
      .filter((block) => block.length > 0);
  /** In the first rows, which stand on one page: the last value of the first column, the first one of the others. */
  const rowOf = (name: string) => places.get(name)?.[0]?.[0] ?? 0;
  const isOne = (name: string) => places.get(name)?.length === 1;
  const near = [...places.keys()].filter(
    (name) => rowOf(name) > 0 && rowOf(name) <= 12 && isOne(name),
  );
  const lastName = near.filter((name) => name.endsWith("x0")).at(-1);
  const firstValue = near.find((name) => !name.endsWith("x0"));
  return {
    html,
    margin: pick(["10mm", "15mm", "20mm"]),
    isTable: (pages) => tables(pages).length > 0,
    check(pages) {
      const text = textOf(pages);
      for (const name of places.keys())
        if (!new RegExp(`\\b${name}\\b`).test(text)) return `missing ${name}`;
      for (const read of tables(pages)) {
        // The heads stand in the first row, or below an empty one when the file does not write them as heads. A page that goes on with a
        // table may have none: then each column has to hold one column of the original.
        const own = read.slice(0, 2).find((row) => row.some((cell) => /H0x\d/.test(cell)));
        const heads = (own ?? []).map((cell) => /H0x(\d)/.exec(cell)?.[1]);
        const isNameless = own === undefined && (read[0] ?? []).every((cell) => cell.trim() === "");
        for (const row of read) {
          const names = row.map((cell) => cell.match(/[HV]\d+x\d/g) ?? []);
          const all = [...new Set(names.flat())];
          const rowsOf = (name: string) => new Set(places.get(name)?.map(([one]) => one));
          for (const [at, a] of all.entries())
            for (const b of all.slice(at + 1))
              if (![...rowsOf(a)].some((one) => rowsOf(b).has(one)))
                return `row: ${a} beside ${b}: ${row.join("|")}`;
          for (const [column, some] of names.entries())
            for (const name of some) {
              if (isNameless) heads[column] ??= String(places.get(name)?.[0]?.[1]);
              if (!places.get(name)?.some(([, own]) => String(own) === heads[column]))
                return `column: ${name} below ${heads[column] ?? "nothing"}: ${row.join("|")}`;
            }
        }
      }
      // Read down one column and then the next one: every value far from its name.
      const placeOf = (name: string) => text.search(new RegExp(`\\b${name}\\b`));
      if (
        lastName !== undefined &&
        firstValue !== undefined &&
        rowOf(lastName) > rowOf(firstValue) + 1
      )
        if (placeOf(lastName) < placeOf(firstValue))
          return `column by column: ${lastName} before ${firstValue}`;
      // Columns no further apart than two words, without a line between them: on paper nobody sees them either.
      if (look.border !== "all" && look.side < 3) return undefined;
      // A line of text outside a table must not hold values of two cells without their gaps.
      for (const block of text.split("\n\n")) {
        if (block.startsWith("|") || block.startsWith("```")) continue;
        const names = [...new Set(block.match(/[HV]\d+x\d/g) ?? [])];
        if (names.length > 1) return `sentence: ${block.slice(0, 80)}`;
      }
      return undefined;
    },
  };
}

/** A page of running text whose words count on, `q3z7`, in one to three columns, with lists and small tables. */
function page(): Case {
  let id = 0;
  const paragraph = (count: number) => {
    const own = id++;
    return `<p>${Array.from({ length: count }, (_, at) => `${pick(WORDS)} q${own}z${at}`).join(" ")}.</p>`;
  };
  const columns = pick([1, 2, 2, 2, 3]);
  let body = "";
  for (let one = between(2, 9); one > 0; one--) {
    const kind = random();
    if (kind < 0.6) body += paragraph(between(3, 40));
    else if (kind < 0.75) body += `<h2>Titel h${id++}</h2>`;
    else if (kind < 0.85)
      body += `<ul>${Array.from({ length: between(2, 4) }, () => `<li>${pick(WORDS)} q${id++}z0 ${pick(WORDS)}</li>`).join("")}</ul>`;
    else {
      body += `<table>${Array.from({ length: between(2, 5) }, (_, row) => `<tr><td>T${id}r${row}a</td><td>T${id}r${row}b</td></tr>`).join("")}</table>`;
      id++;
    }
  }
  const foot = chance(0.4)
    ? `<div style="font-size:7pt;border-top:1px solid">${paragraph(between(3, 20))}</div>`
    : "";
  const html = `<style>body{font:${pick([8, 9, 10, 11])}pt ${pick(["Arial", "Times New Roman"])};line-height:${pick([1.15, 1.3, 1.5])};text-align:${pick(["left", "justify"])}}
p{margin:${pick([3, 6, 10])}px 0}table{border-collapse:collapse}td{padding:2px 26px 2px 0}</style>
<h1>Kapitel</h1>${chance(0.4) ? paragraph(20) : ""}<div style="columns:${columns};column-gap:${pick([20, 26, 32])}px">${body}</div>${foot}`;
  const names = [...html.matchAll(/q\d+z\d+|T\d+r\d[ab]/g)].map(([name]) => name);
  const ends = new Set([...html.matchAll(/(q\d+z\d+)\./g)].map(([, name]) => name));
  return {
    html,
    margin: "20mm",
    isTable: (pages) => textOf(pages).includes("| --- |"),
    check(pages) {
      const text = textOf(pages).replaceAll("\\", "");
      for (const name of names)
        if (!new RegExp(`\\b${name}\\b`).test(text)) return `missing ${name}`;
      for (const block of text.split("\n\n")) {
        if (block.startsWith("```")) continue;
        for (const line of block.split("\n")) {
          const words = [...line.matchAll(/q(\d+)z(\d+)/g)];
          for (const [at, [name, own, count]] of words.entries()) {
            const before = words[at - 1];
            if (before === undefined) continue;
            const goesOn = before[1] === own && Number(before[2]) + 1 === Number(count);
            const isNext = count === "0" && (ends.has(before[0]) || before[2] === "0");
            if (!goesOn && (line.startsWith("|") || !isNext))
              return `mixed: ${before[0]} then ${name}`;
          }
          const rows = new Set([...line.matchAll(/T(\d+r\d)[ab]/g)].map(([, row]) => row));
          if (rows.size > 1) return `rows in one line: ${line.slice(0, 80)}`;
        }
      }
      return undefined;
    },
  };
}

/** Faults and what to do about them, `N3x` and `V3x`: read one column after the other, a remedy stands beside the wrong fault. */
function faults(): Case {
  const [long, short] = [pick([10, 18, 30]), pick([1, 3, 8, 16])];
  const empty = pick([0, 0.2, 0.4]);
  const rows = Array.from({ length: pick([6, 10, 20, 35]) }, (_, row) => ({
    row,
    isEmpty: row > 0 && chance(empty),
  }));
  const body = rows.map(
    ({ row, isEmpty }) =>
      `<tr><td>N${row}x ${some(between(long / 2, long))}.</td><td>${isEmpty ? "" : `V${row}x ${some(between(1, short))}`}</td></tr>`,
  );
  const html = `<style>body{font:${pick([8, 9, 10, 11])}pt Arial;line-height:${pick([1.1, 1.3])}}td{padding:${pick([0, 2, 4, 8])}px 10px;vertical-align:${pick(["top", "top", "middle"])}}
td:first-child{width:${pick([40, 50, 60, 70])}%}table{border-collapse:collapse;width:100%}</style><h2>Meldungen</h2><p>Meldung und Abhilfe.</p><table>${body.join("")}</table>`;
  return {
    ...{ html, margin: "20mm" },
    isTable: (pages) => textOf(pages).includes("| --- |"),
    check(pages) {
      const names = [...textOf(pages).matchAll(/[NV]\d+x/g)].map(([name]) => name);
      if (names.length < rows.length) return "missing";
      const away = rows.filter(
        ({ row, isEmpty }) =>
          !isEmpty && Math.abs(names.indexOf(`N${row}x`) - names.indexOf(`V${row}x`)) > 2,
      );
      return away.length > 1 ? `column by column: ${away.length} of ${rows.length}` : undefined;
    },
  };
}

/** A list of parts over several pages. What stands at the edge of each page is a value and no footer. */
function parts(): Case {
  const count = pick([90, 130]);
  const lines = pick([1, 1, 2, 3]);
  const text = Array.from({ length: lines }, () => "Dichtung aus Gummi").join("<br>");
  const [padding, head] = [pick([1, 3, 6, 10, 14]), chance(0.5)];
  const body = Array.from(
    { length: count },
    (_, row) => `<tr><td>P${1000 + row}</td><td>${text}</td><td>1</td><td>Stk</td></tr>`,
  );
  const html = `<style>body{font:${pick([8, 9, 10])}pt Arial}table{border-collapse:collapse;width:100%}tr{break-inside:avoid}td,th{padding:${padding}px 8px;text-align:left;vertical-align:${pick(["top", "middle", "bottom"])}}
${pick(["", "td{border-bottom:1px solid}", "td,th{border:1px solid}"])}</style><table>${head ? "<thead><tr><th>Teil<th>Name<th>Menge<th>Einheit</tr></thead>" : ""}<tbody>${body.join("")}</table>`;
  return {
    ...{ html, margin: pick(["8mm", "12mm", "18mm"]) },
    isTable: (pages) => textOf(pages).includes("| --- |"),
    check(pages) {
      const all = textOf(pages);
      const units = all.match(/\bStk\b/g)?.length ?? 0;
      const texts = all.match(/Dichtung/g)?.length ?? 0;
      if (units === count && texts === count * lines) return undefined;
      return `vanished: ${units} of ${count} units, ${texts} of ${count * lines} texts`;
    },
  };
}

const SHAPES: Readonly<Record<string, (id: number) => Case>> = {
  table,
  pages: page,
  faults,
  parts,
};
const make = SHAPES[options.shape];
if (make === undefined) throw new Error(`No such shape: ${options.shape}`);
const cases = Array.from({ length: Number(options.count) }, (_, id) => make(id));
const browser = await chromium.launch({ headless: true });
const tab = await browser.newPage();
let [tables, wrong, marked] = [0, 0, 0];
for (const [at, one] of cases.entries()) {
  await tab.setContent(one.html);
  const { margin } = one;
  const file = await tab.pdf({
    format: "A4",
    tagged: options.tagged,
    margin: { top: margin, bottom: margin, left: margin, right: margin },
  });
  const pages: PdfPageText[] = [];
  await readPdf(new Uint8Array(file), {
    ...{ pages: 100, copyAllowed: false, clean: (text) => text },
    page: async (read) => void pages.push(read),
  });
  if (one.isTable(pages)) tables++;
  const problem = one.check(pages);
  if (problem === undefined) continue;
  if (pages.some(({ lost }) => lost["layout-doubtful"])) {
    marked++;
    continue;
  }
  wrong++;
  if (wrong <= 12) console.log(at, problem);
  if (options.keep === undefined) continue;
  mkdirSync(options.keep, { recursive: true });
  const name = `${options.shape}-${options.seed}-${at}`;
  writeFileSync(join(options.keep, `${name}.pdf`), file);
  writeFileSync(
    join(options.keep, `${name}.md`),
    pages.map(({ text }) => text).join("\n\n---\n\n"),
  );
}
await browser.close();
console.log(
  JSON.stringify({
    ...{ seed: options.seed, tagged: options.tagged, shape: options.shape },
    ...{ files: cases.length, asTable: tables, wrong, marked },
  }),
);
