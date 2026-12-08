import type { ImportSheetKind } from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import { locales } from "@c4visual/i18n";
import { strFromU8 } from "fflate";
import { describe, expect, test } from "vitest";
import {
  cellValue,
  DEFAULT_IMPORT_READ_LIMITS,
  guardFormula,
  importRows,
  importTemplate,
  readCsv,
  readImportFile,
  unguardFormula,
  writeCsv,
} from "../src/index";

// The formula guard inside a cell (ADR-0032, update of 2026-12-08): an Excel whose list separator
// is `,` splits the `;` file at commas and takes a quote in the middle of a line as plain text, so
// a cell of Excel can start after every `,`, tab and line break of a field. The `.csv` puts an
// apostrophe before a formula character there too, quotes a field that holds `,` or a tab, and the
// import drops the apostrophes again for every format: the template still plans zero operations.

const BOM = String.fromCharCode(0xfeff);

/** The file's text without the byte order mark. */
function csvText(rows: readonly (readonly string[])[]): string {
  const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(writeCsv(rows));
  expect(text.startsWith(BOM)).toBe(true);
  return text.slice(1);
}

/** Every text of up to `length` characters of `alphabet`, in a fixed order. */
function texts(alphabet: readonly string[], length: number): string[] {
  const all = [""];
  let last = [""];
  for (let round = 0; round < length; round++) {
    last = last.flatMap((text) => alphabet.map((ch) => text + ch));
    all.push(...last);
  }
  return all;
}

const ALPHABET = [",", ";", "'", '"', "=", "+", "-", "@", "a", " ", "\t", "\n", "\r"];

/**
 * The cells an Excel that splits at `,` or at tabs could start in a written field: its pieces
 * between `,`, tab, CR and LF, each without the whitespace and quotes in front.
 */
function cellStarts(written: string): string[] {
  return written.split(/[,\t\r\n]/u).map((piece) => piece.replace(/^[\s"]+/u, ""));
}

/** What `cellValue` gives for a text the template wrote unguarded: trimmed, empty is no value. */
function trimmed(text: string): string | undefined {
  return text.trim() === "" ? undefined : text.trim();
}

describe("guardFormula inside a cell", () => {
  test("formula characters after a comma, a tab, a line break, with spaces and quotes", () => {
    expect(guardFormula("x,=cmd|'/c calc'!A1,y", "csv")).toBe("x,'=cmd|'/c calc'!A1,y");
    expect(guardFormula("x\t=1+1", "csv")).toBe("x\t'=1+1");
    expect(guardFormula("line one\n=1+1", "csv")).toBe("line one\n'=1+1");
    expect(guardFormula("line one\r\n@SUM(A1)", "csv")).toBe("line one\r\n'@SUM(A1)");
    expect(guardFormula("a,   +b", "csv")).toBe("a,   '+b");
    expect(guardFormula('a,"=1+1"', "csv")).toBe('a,"\'=1+1"');
    expect(guardFormula("a, -b, c, -d", "csv")).toBe("a, '-b, c, '-d");
    // After apostrophes too, as at the start: the import's drop leaves the value's own one.
    expect(guardFormula("a,'=b", "csv")).toBe("a,''=b");
    // The start, also behind spaces and a quote.
    expect(guardFormula("=1+1", "csv")).toBe("'=1+1");
    expect(guardFormula(" =1+1", "csv")).toBe(" '=1+1");
    expect(guardFormula('"=1+1"', "csv")).toBe('"\'=1+1"');
    // Nothing to guard: `;` is this file's own delimiter, and a formula character elsewhere.
    expect(guardFormula("a;=b", "csv")).toBe("a;=b");
    expect(guardFormula("a=b, c-d, e@f", "csv")).toBe("a=b, c-d, e@f");
    expect(guardFormula("a, 'b", "csv")).toBe("a, 'b");
  });

  test("a long run of tabs, line breaks or apostrophes is read in one pass", () => {
    // Tabs and line breaks are a cell break and whitespace at once: each run is passed once.
    const run = "\t\r\n ".repeat(100_000);
    const apostrophes = "'".repeat(400_000);
    for (const format of ["csv", "xlsx"] as const) {
      expect(guardFormula(`${run}x`, format)).toBe(`${run}x`);
      expect(guardFormula(`a,${apostrophes}x`, format)).toBe(`a,${apostrophes}x`);
      expect(guardFormula(`a,${apostrophes}=x`, format)).toBe(`a,'${apostrophes}=x`);
    }
    expect(guardFormula(`${run}=x`, "csv")).toBe(`${run}'=x`);
    expect(guardFormula(`${run}=x`, "xlsx")).toBe(`${run}=x`);
    expect(unguardFormula(`${run}'=x`)).toBe(`${run}=x`);
    expect(unguardFormula(`${run}x`)).toBe(`${run}x`);
    expect(unguardFormula(`a,'${apostrophes}=x`)).toBe(`a,${apostrophes}=x`);
  });

  test("an .xlsx guards only a place that already has an apostrophe", () => {
    expect(guardFormula("x,=1+1", "xlsx")).toBe("x,=1+1");
    expect(guardFormula("a, -b", "xlsx")).toBe("a, -b");
    expect(guardFormula("a, '-b", "xlsx")).toBe("a, ''-b");
    expect(guardFormula("'=x\n'+y", "xlsx")).toBe("''=x\n''+y");
  });

  test("the import drops the guard inside a cell", () => {
    expect(unguardFormula("x,'=cmd,y")).toBe("x,=cmd,y");
    expect(unguardFormula("a, '-b, c, ''-d")).toBe("a, -b, c, '-d");
    expect(cellValue("  kern, '-kritisch ")).toBe("kern, -kritisch");
    expect(cellValue("line one\n'=1+1")).toBe("line one\n=1+1");
    expect(cellValue("a, 'b")).toBe("a, 'b");
  });

  test("every text of up to four of the characters round-trips, and no cell starts a formula", () => {
    const all = texts(ALPHABET, 4);
    expect(all).toHaveLength(1 + 13 + 13 ** 2 + 13 ** 3 + 13 ** 4);
    const failed: unknown[] = [];
    for (const text of all) {
      const csv = guardFormula(text, "csv");
      const xlsx = guardFormula(text, "xlsx");
      const ok =
        unguardFormula(csv) === text &&
        unguardFormula(xlsx) === text &&
        cellValue(csv) === trimmed(text) &&
        cellValue(xlsx) === trimmed(text) &&
        // A reader that trims first and one that trims last agree.
        unguardFormula(csv).trim() === unguardFormula(csv.trim()) &&
        cellStarts(csv).every((start) => !/^[=+\-@]/u.test(start));
      // The first few, named: a count alone would not say which rule broke.
      if (!ok && failed.length < 5) failed.push({ text, csv, xlsx });
    }
    expect(failed).toEqual([]);
  });
});

describe("the .csv writer", () => {
  test("quotes a field with a comma or a tab, and guards inside it", () => {
    expect(csvText([["plain", "a, b", "a\tb", "x,=1+1", "a, -b", "two\n=lines"]])).toBe(
      'plain;"a, b";"a\tb";"x,\'=1+1";"a, \'-b";"two\n\'=lines"\r\n',
    );
  });

  test("the reader gives every written cell back, its guard dropped by cellValue", () => {
    // Up to three characters: one record per text, the last cell closes the record; in files of
    // 900 records, below the reader's row limit.
    const all = texts(ALPHABET, 3).filter((text) => text !== "");
    const failed: unknown[] = [];
    for (let from = 0; from < all.length; from += 900) {
      const part = all.slice(from, from + 900);
      const rows = [["text", "end"], ...part.map((text) => [text, "end"])];
      const { sheet, delimiter } = readCsv(writeCsv(rows), "texts.csv");
      expect(delimiter).toBe(";");
      expect(sheet.rows).toHaveLength(rows.length);
      for (const [index, text] of part.entries()) {
        const cells = sheet.rows[index + 1]?.cells;
        // A quoted field's CRLF is read as LF, as a workbook stores it.
        const expected = trimmed(text.replaceAll("\r\n", "\n"));
        if ((cells?.[1] !== "end" || cellValue(cells[0]) !== expected) && failed.length < 5) {
          failed.push({ text, cells });
        }
      }
    }
    expect(failed).toEqual([]);
  });
});

const TAGS = ["a, =b", "-x", "'=q", "x,'-y", "+49, @home", 'say "=1"', "kern"];
const ATTRIBUTES = ["Länge, -Breite", "=Gewicht", "Höhe"];

/** A DSL string list: `"a", "b"`, quotes and backslashes escaped. */
function strings(items: readonly string[]): string {
  return items.map((item) => JSON.stringify(item)).join(", ");
}

const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/organization.c4v", 'company acme "Acme" {\n}\n'],
  [
    "catalog/systems.c4v",
    [
      'system erp "Lager, +Versand" {',
      "  description \"x,=cmd|'/c calc'!A1,y\"",
      '  vendor "Muster, @AG"',
      `  tags ${strings(TAGS)}`,
      "}",
      "",
    ].join("\n"),
  ],
  [
    "catalog/masterdata.c4v",
    [
      'masterData material "Material, -stamm" {',
      '  group basis "Grunddaten" {',
      "    leading erp",
      `    attributes ${strings(ATTRIBUTES)}`,
      "  }",
      "}",
      "",
    ].join("\n"),
  ],
]);

const KINDS: readonly ImportSheetKind[] = ["systems", "masterData"];

type Query = Parameters<typeof importTemplate>[2];

describe("the template of a catalog whose texts hold formula characters after a comma", () => {
  test("the model holds the texts as the DSL declares them", async () => {
    const { model, diagnostics } = await compile(FILES);
    expect(diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    expect(model.elements["element:erp"]).toMatchObject({
      name: "Lager, +Versand",
      description: "x,=cmd|'/c calc'!A1,y",
      tags: TAGS,
    });
    expect(model.elements["data:material.basis"]).toMatchObject({ attributes: ATTRIBUTES });
  });

  test("the systems .csv guards every cell an Excel that splits at commas could start", async () => {
    const { model } = await compile(FILES);
    const file = importTemplate(model, "main", { format: "csv", content: "systems", locale: "en" });
    const text = strFromU8(file.data);
    expect(text).toContain(';"Lager, \'+Versand";');
    expect(text).toContain(";\"x,'=cmd|'/c calc'!A1,y\";");
    expect(text).toContain(';"Muster, \'@AG";');
    for (const line of text.slice(1).split("\r\n")) {
      for (const cell of line.split(/[;,\t]/u)) {
        expect(cell.replace(/^[\s"]+/u, ""), line).not.toMatch(/^[=+\-@]/u);
      }
    }
  });

  test("the .xlsx and each .csv re-import with zero operations, in both languages", async () => {
    const { model } = await compile(FILES);
    const queries: Query[] = locales.flatMap((locale) => [
      { format: "xlsx", locale } as const,
      ...KINDS.map((content) => ({ format: "csv", content, locale }) as const),
    ]);
    for (const query of queries) {
      const file = importTemplate(model, "main", query);
      const rows = importRows({
        model,
        workbook: readImportFile(
          { name: file.fileName, data: file.data },
          DEFAULT_IMPORT_READ_LIMITS,
        ),
        content: query.format === "csv" ? query.content : undefined,
        excluded: new Set(),
        failed: new Map(),
      });
      expect(rows.operations, JSON.stringify(query)).toEqual([]);
      expect(rows.rows.filter((row) => row.action !== "unchanged")).toEqual([]);
      expect(rows.rows.length).toBeGreaterThan(0);
    }
  });
});
