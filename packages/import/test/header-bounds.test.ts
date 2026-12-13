import { IMPORT_SHEET_KINDS } from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import { getResources, locales } from "@c4visual/i18n";
import { WELL_KNOWN_PROPERTIES } from "@c4visual/model";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  columnOf,
  detectKind,
  ImportError,
  type ImportWorkbook,
  importRows,
  MAX_HEADER_LENGTH,
  workbookLocale,
} from "../src/index";

// The header row's bounds: a cell's text has no length limit of its own and a row holds up to
// 16384 cells, each of which a file may fill with the same text at no cost (a shared string, a
// repeated `.ods` cell). A header longer than `MAX_HEADER_LENGTH` is never normalised and names no
// column, a header text is keyed once for all kinds, and no header leaves the reader unclipped.
// The cases are the crafted files' header rows, scaled down; they count work and output, never
// time.

const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/organization.c4v", 'company acme "Acme" {\n}\n'],
  ["catalog/systems.c4v", 'system erp "ERP" {\n}\n'],
]);

function workbook(...sheets: (readonly (readonly string[])[])[]): ImportWorkbook {
  return {
    format: "xlsx",
    hiddenSheets: [],
    sheets: sheets.map((rows, sheet) => ({
      name: `Sheet${sheet + 1}`,
      rows: rows.map((cells, index) => ({ number: index + 1, cells })),
      overLimit: false,
    })),
  };
}

/** The lengths of the texts `String.prototype.normalize` ran on while `run` ran. */
function normalised(run: () => void): number[] {
  const lengths: number[] = [];
  const original = String.prototype.normalize;
  vi.spyOn(String.prototype, "normalize").mockImplementation(function (
    this: string,
    form?: string,
  ) {
    lengths.push(this.length);
    return original.call(this, form);
  });
  try {
    run();
  } finally {
    vi.restoreAllMocks();
  }
  return lengths;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the work on a header row", () => {
  test("a text repeated over the whole row is keyed once, not per cell and kind", () => {
    const filler = "x".repeat(300);
    const headers = ["ID", "Name", ...Array.from({ length: 16382 }, () => filler)];
    let kind: string | undefined;
    const lengths = normalised(() => {
      kind = detectKind(headers);
    });
    expect(kind).toBe("systems");
    // Three distinct texts; it was 7 kinds × 16384 cells, twice for two of the kinds.
    expect(lengths.length).toBeLessThanOrEqual(3 * IMPORT_SHEET_KINDS.length);
  });

  test("a header longer than the limit is not normalised and names no column", () => {
    const long = "a".repeat(200_000);
    const padded = `N a m e${" ".repeat(200_000)}`;
    const headers = ["Name", ...Array.from({ length: 2000 }, () => long), padded];
    const sheet = [headers, ["ERP"]];
    let rows: ReturnType<typeof importRows> | undefined;
    const lengths = normalised(() => {
      expect(detectKind(headers)).toBe("systems");
      expect(columnOf("systems", padded)).toEqual({ type: "unknown" });
      expect(workbookLocale(workbook(sheet))).toBe("de");
      rows = importRows({
        model: { elements: {} } as never,
        workbook: workbook(sheet),
        excluded: new Set(),
        failed: new Map(),
      });
    });
    expect(Math.max(...lengths)).toBeLessThanOrEqual(MAX_HEADER_LENGTH);
    expect(rows?.rows).toHaveLength(1);
  });

  test("a name header padded past the limit is no name column: the sheet has no known headers", () => {
    const padded = `N a m e${" ".repeat(MAX_HEADER_LENGTH)}`;
    expect(detectKind([padded])).toBeUndefined();
    expect(detectKind([`  N a m e${" ".repeat(100)}`])).toBe("systems");
    expect(() =>
      importRows({
        model: { elements: {} } as never,
        workbook: workbook([[padded], ["ERP"]]),
        excluded: new Set(),
        failed: new Map(),
      }),
    ).toThrow(ImportError);
  });
});

describe("what leaves the reader", () => {
  test("an overlong unknown header is clipped in its note, and the preview stays small", async () => {
    const { model } = await compile(FILES);
    const long = `Spalte  ${"b".repeat(100_000)}`;
    const headers = ["ID", "Name", ...Array.from({ length: 50 }, () => long)];
    const rows = importRows({
      model,
      workbook: workbook([headers, ["crm", "CRM", ...Array.from({ length: 50 }, () => "x")]]),
      excluded: new Set(),
      failed: new Map(),
    });
    const notes = rows.infos.filter((info) => info.code === "unknown_column");
    expect(notes).toHaveLength(50);
    expect(notes[0]?.column).toBe(`Spalte ${"b".repeat(72)}…`);
    expect(rows.rows.map((row) => [row.action, row.issues])).toEqual([["new", []]]);
    // It was 50 × 100 008 characters of header text.
    expect(JSON.stringify(rows).length).toBeLessThan(20_000);
  });

  test("an overlong header of a Stammdaten sheet is no system column", async () => {
    const { model } = await compile(FILES);
    const long = "c".repeat(MAX_HEADER_LENGTH + 1);
    const rows = importRows({
      model,
      workbook: workbook([
        ["Name", "maintainedBy", "erp", long],
        ["Kunde", "", "L", "C"],
      ]),
      excluded: new Set(),
      failed: new Map(),
    });
    expect(rows.infos).toEqual([
      { code: "unknown_column", sheet: "Sheet1", column: `${"c".repeat(79)}…`, params: {} },
    ]);
    expect(rows.rows.map((row) => [row.action, row.issues])).toEqual([["new", []]]);
  });

  test("a sheet notes its first 200 unknown columns", async () => {
    const { model } = await compile(FILES);
    const headers = ["Name", ...Array.from({ length: 1000 }, (_, index) => `Spalte ${index}`)];
    const rows = importRows({
      model,
      workbook: workbook([headers, ["CRM"]]),
      excluded: new Set(),
      failed: new Map(),
    });
    const notes = rows.infos.filter((info) => info.code === "unknown_column");
    expect(notes).toHaveLength(200);
    expect(notes.at(-1)?.column).toBe("Spalte 199");
  });
});

describe("the headers the import knows", () => {
  test("every label, keyword and property header is far below the limit and still names its column", () => {
    let longest = 0;
    for (const kind of IMPORT_SHEET_KINDS) {
      for (const locale of locales) {
        const labels = getResources(locale, "ui").import.column[kind] as Record<string, string>;
        for (const [column, label] of Object.entries(labels)) {
          longest = Math.max(longest, label.length);
          expect(columnOf(kind, label), `${kind} ${label}`).toEqual({ type: "field", column });
        }
      }
    }
    // The systems sheet's well-known columns: the keys well-known on a system (#424).
    for (const { key, kinds } of WELL_KNOWN_PROPERTIES) {
      if (!(kinds as readonly string[]).includes("system")) continue;
      for (const locale of locales) {
        const label = getResources(locale, "enums").wellKnownProperty[key];
        longest = Math.max(longest, label.length);
        expect(columnOf("systems", label), label).toEqual({ type: "property", key });
      }
    }
    expect(longest).toBeLessThan(MAX_HEADER_LENGTH / 4);
    // A property column of the longest key the edit schemas take, and a matrix column headed by
    // the longest display name.
    const key = "k".repeat(100);
    for (const locale of locales) {
      const prefix = getResources(locale, "ui").import.column.property;
      const header = `  ${prefix}: ${key}  `;
      expect(header.length).toBeLessThan(MAX_HEADER_LENGTH / 2);
      expect(columnOf("systems", header)).toEqual({ type: "property", key });
    }
    expect(columnOf("systems", `Property: ${"k".repeat(MAX_HEADER_LENGTH - 10)}`)).toEqual({
      type: "property",
      key: "k".repeat(MAX_HEADER_LENGTH - 10),
    });
    expect(columnOf("systems", `Property: ${"k".repeat(MAX_HEADER_LENGTH - 9)}`)).toEqual({
      type: "unknown",
    });
  });
});
