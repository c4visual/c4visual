import { EDIT_LIMITS, IMPORT_SHEET_KINDS, type ImportSheetKind } from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import { getResources } from "@c4visual/i18n";
import { DSL_RESERVED_WORDS, SOFT_KEYWORDS } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  DEFAULT_IMPORT_READ_LIMITS,
  importRows,
  isImportId,
  readImportFile,
  SHEET_COLUMNS,
  writeXlsx,
} from "../src/index";
import { openValue } from "../src/values";

// What an ID cell must hold (ADR-0032): a DSL identifier that is no reserved word (spec §2).

test("an ID cell takes an identifier, never a reserved word", () => {
  expect(isImportId("erp_2")).toBe(true);
  expect(isImportId("_intern")).toBe(true);
  for (const value of ["2erp", "mein-erp", "Stückliste", ""]) {
    expect(isImportId(value), value).toBe(false);
  }
  for (const word of DSL_RESERVED_WORDS) expect(isImportId(word), word).toBe(false);
});

test("the soft keywords of spec 1.1 and 1.2 are ids", () => {
  for (const word of SOFT_KEYWORDS) expect(isImportId(word), word).toBe(true);
});

test("open values take the keywords of the grammar's Value", () => {
  for (const word of ["manual", "count", "site", "legalEntity"]) {
    expect(openValue("systemCategory", word), word).toBe(word);
  }
});

describe("the ID cells of every sheet", () => {
  /** The ID columns of each sheet, and the other cells of a row that gets as far as its ID. */
  const SHEETS: Readonly<
    Record<
      ImportSheetKind,
      { readonly ids: readonly string[]; readonly cells: Readonly<Record<string, string>> }
    >
  > = {
    systems: { ids: ["id"], cells: { name: "Neu" } },
    interfaces: { ids: ["id"], cells: { name: "Neu", source: "erp", target: "shop" } },
    masterData: { ids: ["id", "groupId"], cells: { name: "Neu", group: "Kontakt" } },
    capabilities: { ids: ["id"], cells: { name: "Neu" } },
    measures: { ids: ["id"], cells: { name: "Neu", department: "vertrieb" } },
    fields: { ids: ["id"], cells: { object: "kunde", name: "Neu" } },
    tables: {
      ids: ["id", "tableId", "columnId"],
      cells: { system: "erp", schema: "dbo", table: "NEU", column: "ID", key: "ja" },
    },
  };
  const CASES = IMPORT_SHEET_KINDS.flatMap((kind) =>
    SHEETS[kind].ids.map((column) => [kind, column] as const),
  );

  let model: Awaited<ReturnType<typeof compile>>["model"];
  beforeAll(async () => {
    ({ model } = await compile(
      new Map([
        ["c4visual.json", '{ "dslVersion": "0" }\n'],
        ["catalog/organization.c4v", 'company acme "Acme" {\n}\n'],
        [
          "catalog/systems.c4v",
          'system erp "ERP" {\n  category erp\n}\nsystem shop "Shop" {\n  category other\n}\n',
        ],
        ["catalog/masterdata.c4v", 'masterData kunde "Kundenstamm" {\n  leading erp\n}\n'],
        ["departments/vertrieb/vertrieb.c4v", 'department vertrieb "Vertrieb" {\n}\n'],
      ]),
    ));
  });

  const label = (kind: ImportSheetKind, column: string) =>
    (getResources("de", "ui").import.column[kind] as Record<string, string>)[column] as string;

  /** The issues and operations of one row of the German sheet with `id` in the ID column. */
  function planned(kind: ImportSheetKind, column: string, id: string) {
    const cells: Readonly<Record<string, string>> = { ...SHEETS[kind].cells, [column]: id };
    const columns = SHEET_COLUMNS[kind];
    const data = writeXlsx([
      {
        name: "Blatt",
        // The last column is the ERP's in the Stammdaten matrix (a new group needs its leading
        // system), an unknown one on the other sheets.
        rows: [
          [...columns.map((name) => label(kind, name)), "erp"],
          [...columns.map((name) => cells[name] ?? ""), kind === "masterData" ? "L" : ""],
        ],
        header: true,
      },
    ]);
    const workbook = readImportFile({ name: "ids.xlsx", data }, DEFAULT_IMPORT_READ_LIMITS);
    const rows = importRows({ model, workbook, excluded: new Set(), failed: new Map() });
    return {
      kinds: rows.sheets.map((sheet) => sheet.kind),
      issues: rows.rows.flatMap((row) =>
        row.issues.map(({ code, column: header, params }) => ({ code, column: header, params })),
      ),
      operations: rows.operations.length,
    };
  }

  test.each(CASES)("%s, %s: too_long and invalid_id in the ID column", (kind, column) => {
    const header = label(kind, column);
    const longest = "a".repeat(EDIT_LIMITS.identifier);
    // Too long comes first, also for a text that is no identifier.
    for (const id of [`${longest}a`, `9${longest}`]) {
      expect(planned(kind, column, id), id).toEqual({
        kinds: [kind],
        issues: [{ code: "too_long", column: header, params: { max: EDIT_LIMITS.identifier } }],
        operations: 0,
      });
    }
    for (const id of ["9neu", "mein-id", "process"]) {
      expect(planned(kind, column, id), id).toEqual({
        kinds: [kind],
        issues: [{ code: "invalid_id", column: header, params: { value: id } }],
        operations: 0,
      });
    }
    // The longest ID is taken: the refusals above are the ID's, not another cell's.
    const taken = planned(kind, column, longest);
    expect(taken.issues).toEqual([]);
    expect(taken.operations).toBeGreaterThan(0);
  });
});
