import { describe, expect, test } from "vitest";
import { isSameType } from "../../src/analysis/dictionary-match";
import {
  type CompanyModel,
  describedTables,
  type LandscapeKey,
  type ListedColumn,
  type ListedTable,
  matchDictionary,
} from "../../src/index";
import { column, container, model, module, schema, system, table } from "../builders";

const ERP = "element:erp" as LandscapeKey;

const listed = (path: string, columns: readonly ListedColumn[] = []): ListedTable => {
  const [name = "", of = null, database = null] = path.split(".").reverse();
  return { key: path, database, schema: of, name, columns };
};
const cell = (name: string, type: string | null = null, key: boolean | null = null) => ({
  name,
  type,
  key,
});

/** One table `KOPF` of the schema `dbo`, in whatever the options say. */
const erp = (options: Partial<Parameters<typeof schema>[1]> = {}): CompanyModel =>
  model(
    system("erp"),
    container("erp.db", { technology: "Microsoft SQL Server 2019" }),
    schema("s", { name: "dbo", system: "element:erp.db", ...options }),
    table("s.kopf", { name: "KOPF" }),
    column("s.kopf.nr", { name: "NR", key: true, datatype: "NVARCHAR(10)" }),
    column("s.kopf.datum", { name: "DATUM" }),
  );
const found = (of: CompanyModel, ...tables: ListedTable[]) =>
  matchDictionary(of, ERP, tables).map((match) => match.found);

describe("which listed table a table of the model is", () => {
  test("by its name, and by schema and database where both sides name one", () => {
    expect(found(erp(), listed("dbo.KOPF"), listed("archiv.KOPF"), listed("dbo.POS"))).toEqual([
      ["dbo.KOPF"],
    ]);
    expect(found(erp(), listed("KOPF"))).toEqual([["KOPF"]]);
    expect(found(erp(), listed("ERPDB.dbo.KOPF"))).toEqual([["ERPDB.dbo.KOPF"]]);
    const named = erp({ database: "ERPDB" });
    expect(found(named, listed("ERPDB.dbo.KOPF"), listed("TEST.dbo.KOPF"))).toEqual([
      ["ERPDB.dbo.KOPF"],
    ]);
  });

  test("one that fits several is shown with all of them", () => {
    const [match] = matchDictionary(erp(), ERP, [
      listed("ERPDB.dbo.KOPF", [cell("NR")]),
      listed("TEST.dbo.KOPF", [cell("NR")]),
    ]);
    expect(match).toEqual({
      table: "schema:s.kopf",
      found: ["ERPDB.dbo.KOPF", "TEST.dbo.KOPF"],
      columns: [],
    });
  });

  test("one the list does not have is found nowhere", () => {
    expect(matchDictionary(erp(), ERP, [])).toEqual([
      { table: "schema:s.kopf", found: [], columns: [] },
    ]);
  });

  test("in the case rule of the schema's dialect", () => {
    expect(found(erp(), listed("DBO.kopf"))).toEqual([["DBO.kopf"]]);
    const postgres = erp({ dialect: "postgres" });
    expect(found(postgres, listed("dbo.kopf"))).toEqual([[]]);
    expect(found(postgres, listed("dbo.kopf"), listed("dbo.KOPF"))).toEqual([["dbo.KOPF"]]);
  });
});

test("the tables of a system are those of its modules and containers, and of no other system", () => {
  const of = model(
    system("erp"),
    module("erp.pps"),
    container("erp.db"),
    system("mes"),
    schema("a", { system: "element:erp" }),
    schema("b", { system: "element:erp.pps" }),
    schema("c", { system: "element:erp.db" }),
    schema("d", { system: "element:mes" }),
    schema("e"),
    ...["a.t", "b.t", "c.t", "d.t", "e.t"].map((path) => table(path)),
  );
  expect(describedTables(of, ERP).map(({ key }) => key)).toEqual([
    "schema:a.t",
    "schema:b.t",
    "schema:c.t",
  ]);
});

describe("what a matched table says about its columns", () => {
  const columns = (...cells: ListedColumn[]) =>
    matchDictionary(erp(), ERP, [listed("dbo.KOPF", cells)])[0]?.columns;

  test("the same, in whatever case and with or without a length", () => {
    expect(columns(cell("nr", "nvarchar", true), cell("DATUM", "date", false))).toEqual([
      { column: "schema:s.kopf.datum", found: ["DATUM"] },
      { column: "schema:s.kopf.nr", found: ["nr"] },
    ]);
  });

  test("another type or key is shown with both sides", () => {
    expect(columns(cell("NR", "int", false))).toEqual([
      { column: "schema:s.kopf.datum", found: [] },
      {
        column: "schema:s.kopf.nr",
        found: ["NR"],
        type: { model: "NVARCHAR(10)", list: "int" },
        key: { model: true, list: false },
      },
    ]);
  });

  test("a list that does not say anything about type or key says nothing against them", () => {
    expect(columns(cell("NR"), cell("DATUM"))).toEqual([
      { column: "schema:s.kopf.datum", found: ["DATUM"] },
      { column: "schema:s.kopf.nr", found: ["NR"] },
    ]);
  });

  test("two columns that differ in case only are both named where the dialect takes them alike", () => {
    expect(columns(cell("NR"), cell("Nr"))?.[1]).toEqual({
      column: "schema:s.kopf.nr",
      found: ["NR", "Nr"],
    });
  });
});

test.each([
  ["NVARCHAR(10)", "nvarchar (10)", true],
  ["NVARCHAR(10)", "nvarchar", true],
  ["DECIMAL(10, 2)", "decimal(10,2)", true],
  ["DECIMAL(10,2)", "decimal(12,2)", false],
  ["timestamp(6) with time zone", "TIMESTAMP WITH TIME ZONE", true],
  ["timestamp(6) with time zone", "timestamp(6)", false],
  ["int", "integer", false],
])("%s and %s are the same type: %s", (one, other, isSame) => {
  expect(isSameType(one, other)).toBe(isSame);
  expect(isSameType(other, one)).toBe(isSame);
});
