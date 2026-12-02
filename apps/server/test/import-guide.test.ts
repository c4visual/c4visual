import { readFileSync } from "node:fs";
import { IMPORT_SHEET_KINDS, type ImportSheetKind } from "@c4visual/api-contract";
import { getResources } from "@c4visual/i18n";
import {
  booleanValue,
  columnOf,
  INFORMATION_SCHEMA_ALIASES,
  LIST_FORM_COLUMNS,
  matrixMarker,
  SHEET_COLUMNS,
  triggerValue,
} from "@c4visual/import";
import { describe, expect, test } from "vitest";

// The import guide names the columns and values an Expert types; each one must be
// what the import reads. The guide marks its tables with `<!-- import-guide: <table> -->`, and the
// test reads the backticked texts of their cells: every header the guide names maps to its column
// (`columnOf`, the header aliases of columns.ts), every column of a sheet is named, and the guide's
// markers, yes/no words and trigger forms are accepted by values.ts.

const GUIDE = readFileSync(new URL("../../../docs/model/import.md", import.meta.url), "utf8");

/** The body rows of the table after the marker `<!-- import-guide: <name> -->`, cell by cell. */
function table(name: string): string[][] {
  const lines = GUIDE.split("\n");
  const start = lines.indexOf(`<!-- import-guide: ${name} -->`);
  if (start < 0) throw new Error(`docs/model/import.md lacks the table marker ${name}`);
  const rows: string[][] = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.startsWith("|")) break;
    rows.push(
      line
        .slice(1, -1)
        .split("|")
        .map((cell) => cell.trim()),
    );
  }
  // The header row and the separator row.
  return rows.slice(2);
}

/** The backticked texts of a cell. */
const codes = (cell: string | undefined): string[] =>
  [...(cell ?? "").matchAll(/`([^`]+)`/g)].map((match) => match[1] ?? "");

describe("the import guide", () => {
  test.each(IMPORT_SHEET_KINDS)(
    "%s: every header it names is accepted, every column named",
    (kind) => {
      const rows = table(`columns ${kind}`);
      const columns = rows.map(([english, german, field]) => {
        // The field name or DSL keyword (`masterData` for the Stammdaten name) names the column.
        const named = columnOf(kind, codes(field)[0] ?? "");
        expect(named.type, `a field name in ${field}`).toBe("field");
        const column = named.type === "field" ? named.column : "";
        for (const header of [...codes(english), ...codes(german)]) {
          expect(columnOf(kind, header), header).toEqual({ type: "field", column });
        }
        // The English and German headers are the ones the template writes (import.column.*).
        const label = (locale: "de" | "en") =>
          (getResources(locale, "ui").import.column[kind] as Record<string, string>)[column];
        expect(codes(english)).toEqual([label("en")]);
        expect(codes(german)).toEqual([label("de")]);
        return column;
      });
      expect(columns).toEqual([...SHEET_COLUMNS[kind]]);
    },
  );

  test("masterData: the list form's columns are accepted, every one named", () => {
    const rows = table("columns masterData list");
    const columns = rows.map(([english, german, field]) => {
      const named = columnOf("masterData", codes(field)[0] ?? "");
      expect(named.type, `a field name in ${field}`).toBe("field");
      const column = named.type === "field" ? named.column : "";
      for (const header of [...codes(english), ...codes(german)]) {
        expect(columnOf("masterData", header), header).toEqual({ type: "field", column });
      }
      const label = (locale: "de" | "en") =>
        (getResources(locale, "ui").import.column.masterData as Record<string, string>)[column];
      expect(codes(english)).toEqual([label("en")]);
      expect(codes(german)).toEqual([label("de")]);
      return column;
    });
    expect(columns).toEqual([...LIST_FORM_COLUMNS.masterData]);
  });

  test("property columns as the guide writes them", () => {
    const headers = ["Property: lifecycle", "Eigenschaft: contract_end"];
    expect(GUIDE).toContain("**`Property: <key>`** (`Eigenschaft: <key>`)");
    for (const kind of IMPORT_SHEET_KINDS as readonly ImportSheetKind[]) {
      // The Kennzahlenhandbuch, the fields sheet and the tables sheet
      // have no property columns: such a header is unknown there.
      const type = ["measures", "fields", "tables"].includes(kind) ? "unknown" : "property";
      for (const header of headers) expect(columnOf(kind, header).type, header).toBe(type);
    }
  });

  test("tables: a database's catalog columns the guide lists are read as the sheet's", () => {
    const rows = table("aliases tables");
    expect(rows.map(([column]) => codes(column)[0])).toEqual(
      Object.keys(INFORMATION_SCHEMA_ALIASES),
    );
    for (const [column, from] of rows) {
      const field = codes(column)[0] ?? "";
      expect(codes(from)).toEqual([
        ...INFORMATION_SCHEMA_ALIASES[field as keyof typeof INFORMATION_SCHEMA_ALIASES],
      ]);
      for (const alias of codes(from)) {
        expect(columnOf("tables", alias), alias).toEqual({ type: "field", column: field });
      }
    }
    // Every filter query names the columns the sheet reads, and the key flag.
    const queries = [...GUIDE.matchAll(/```sql\n([\s\S]*?)```/g)].map((match) => match[1] ?? "");
    expect(queries).toHaveLength(4);
    for (const query of queries) {
      for (const alias of ["TABLE_SCHEMA", "TABLE_NAME", "COLUMN_NAME", "DATA_TYPE", "IS_KEY"]) {
        expect(query, alias).toContain(alias);
      }
    }
  });

  test("the matrix markers", () => {
    const meaning = { L: "leading", C: "consumer" } as const;
    const rows = table("markers");
    expect(rows.map(([marker]) => codes(marker))).toEqual([["L"], ["C"]]);
    for (const [marker, also] of rows) {
      const expected = meaning[codes(marker)[0] as keyof typeof meaning];
      for (const word of [...codes(marker), ...codes(also)]) {
        expect(matrixMarker(word), word).toBe(expected);
        expect(matrixMarker(word.toLowerCase()), word).toBe(expected);
      }
    }
  });

  test("the yes/no words", () => {
    const [yes, no] = table("yes-no");
    expect(codes(yes?.[1]).length).toBeGreaterThan(0);
    for (const word of codes(yes?.[1])) expect(booleanValue(word), word).toBe(true);
    for (const word of codes(no?.[1])) expect(booleanValue(word), word).toBe(false);
  });

  test("the trigger forms of the interfaces table", () => {
    const row = table("columns interfaces").find(([, , field]) => field === "`trigger`");
    const forms = codes(row?.[3]).map((form) => form.replace("<text>", "täglich 6 Uhr"));
    expect(forms.length).toBeGreaterThan(4);
    for (const form of forms) expect(triggerValue(form), form).toBeDefined();
  });
});
