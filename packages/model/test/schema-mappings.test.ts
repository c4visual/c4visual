import { describe, expect, test } from "vitest";
import {
  canonicalMapping,
  type DataPath,
  dateDimensionColumn,
  isCanonicalMapping,
  isDateDatatype,
  orgCodeColumn,
  type PhysicalTable,
  tableColumns,
  tableHeldGroups,
  tableHeldObjects,
} from "../src/index";
import {
  column,
  field,
  group,
  masterData,
  model,
  schema,
  table,
  transactionData,
} from "./builders";

// What a table holds and what its columns map (spec 1.2, ADR-0042 §2, §5, §6).

const DATA = [
  masterData("kunde"),
  group("kunde.kontakt"),
  group("kunde.kaufmaennisch"),
  field("kunde.nummer", { group: "kontakt", key: true }),
  field("kunde.branche", { group: "kontakt" }),
  field("kunde.kreditlimit", { group: "kaufmaennisch" }),
  masterData("material"),
  field("material.nummer", { key: true }),
  field("material.gruppe"),
  transactionData("rechnung"),
  field("rechnung.nummer", { key: true }),
  field("rechnung.datum", { type: "date" }),
  field("rechnung.kunde", { references: "kunde" }),
  transactionData("rechnungsposition", { partOf: "rechnung" }),
  field("rechnungsposition.position", { key: true }),
  field("rechnungsposition.material", { references: "material" }),
  field("rechnungsposition.rechnung", { references: "rechnungsposition" }),
  schema("erp_dbo", { name: "dbo" }),
];

const keys = (...fields: string[]): DataPath => fields.map((f) => `field:${f}` as const);

function tableOf(m: ReturnType<typeof model>, key: string): PhysicalTable {
  const element = m.elements[key as `schema:${string}`];
  if (element?.kind !== "table") throw new Error(`no table ${key}`);
  return element;
}

describe("canonicalMapping: the identity of a `maps` path", () => {
  const m = model(...DATA);

  test("a trailing hop to the single key field of the referenced object is dropped", () => {
    expect(canonicalMapping(m, keys("rechnung.kunde", "kunde.nummer"))).toEqual(
      keys("rechnung.kunde"),
    );
    expect(canonicalMapping(m, keys("rechnungsposition.material", "material.nummer"))).toEqual(
      keys("rechnungsposition.material"),
    );
  });

  test("any other end stays: a non-key field, a field alone, a key of several fields", () => {
    expect(canonicalMapping(m, keys("rechnung.kunde", "kunde.branche"))).toEqual(
      keys("rechnung.kunde", "kunde.branche"),
    );
    expect(canonicalMapping(m, keys("kunde.nummer"))).toEqual(keys("kunde.nummer"));
    // A line's key is its own key field plus its header's: no single key field.
    expect(
      canonicalMapping(m, keys("rechnungsposition.rechnung", "rechnungsposition.position")),
    ).toEqual(keys("rechnungsposition.rechnung", "rechnungsposition.position"));
    // A path that does not resolve keeps its end.
    expect(canonicalMapping(m, keys("rechnung.kunde", "kunde.fehlt"))).toEqual(
      keys("rechnung.kunde", "kunde.fehlt"),
    );
  });

  test("a column is canonical without a header hop and without a dropped hop", () => {
    const at = (options: Parameters<typeof column>[1]) => column("erp_dbo.t.c", options);
    expect(isCanonicalMapping(m, at({ maps: "rechnung.datum" }))).toBe(true);
    expect(isCanonicalMapping(m, at({}))).toBe(true);
    expect(isCanonicalMapping(m, at({ maps: ["rechnung.kunde", "kunde.nummer"] }))).toBe(false);
    expect(
      isCanonicalMapping(m, at({ maps: "rechnung.datum", mapsLine: "rechnungsposition" })),
    ).toBe(false);
  });
});

describe("what a table holds", () => {
  test("an object its key group, a group that group, plus the groups of the mapped fields", () => {
    const m = model(
      ...DATA,
      table("erp_dbo.kunde", { name: "KUNDE", holds: ["kunde"] }),
      column("erp_dbo.kunde.limit", { name: "LIMIT", maps: "kunde.kreditlimit" }),
      table("erp_dbo.kontakt", { name: "KONTAKT", holds: ["kunde.kaufmaennisch"] }),
      table("erp_dbo.pos", { name: "POS", holds: ["rechnungsposition"] }),
      column("erp_dbo.pos.rechnung", { name: "NR", maps: "rechnung.nummer" }),
      column("erp_dbo.pos.gruppe", {
        name: "GRUPPE",
        maps: ["rechnungsposition.material", "material.gruppe"],
      }),
      // Its canonical end is the reference field, of the line itself.
      column("erp_dbo.pos.material", {
        name: "MAT",
        maps: ["rechnungsposition.material", "material.nummer"],
      }),
      column("erp_dbo.pos.fehlt", { name: "F", maps: "rechnung.fehlt" }),
    );
    expect(tableHeldGroups(m, tableOf(m, "schema:erp_dbo.kunde"))).toEqual([
      "data:kunde.kaufmaennisch",
      "data:kunde.kontakt",
    ]);
    expect(tableHeldGroups(m, tableOf(m, "schema:erp_dbo.kontakt"))).toEqual([
      "data:kunde.kaufmaennisch",
    ]);
    expect(tableHeldGroups(m, tableOf(m, "schema:erp_dbo.pos"))).toEqual([
      "data:material",
      "data:rechnung",
      "data:rechnungsposition",
    ]);
  });

  test("the objects its paths may start at: held objects and the headers of held lines", () => {
    const m = model(
      ...DATA,
      table("erp_dbo.pos", { name: "POS", holds: ["rechnungsposition", "kunde.kontakt"] }),
      table("erp_dbo.werk", { name: "WERK", holdsOrg: ["site"], holds: ["fehlt"] }),
    );
    expect(tableHeldObjects(m, tableOf(m, "schema:erp_dbo.pos"))).toEqual([
      "data:kunde",
      "data:rechnung",
      "data:rechnungsposition",
    ]);
    expect(tableHeldObjects(m, tableOf(m, "schema:erp_dbo.werk"))).toEqual([]);
    expect(tableHeldGroups(m, tableOf(m, "schema:erp_dbo.werk"))).toEqual([]);
  });

  test("an org dimension table's single key column, mapping nothing, is the org code", () => {
    const m = model(
      ...DATA,
      table("erp_dbo.werk", { name: "WERK", holdsOrg: ["site"] }),
      column("erp_dbo.werk.nummer", { name: "WERK_NR", key: true }),
      column("erp_dbo.werk.name", { name: "WERK_NAME" }),
      table("erp_dbo.zwei", { name: "ZWEI", holdsOrg: ["legalEntity"] }),
      column("erp_dbo.zwei.a", { name: "A", key: true }),
      column("erp_dbo.zwei.b", { name: "B", key: true }),
      table("erp_dbo.kopf", { name: "KOPF", holds: ["rechnung"] }),
      column("erp_dbo.kopf.nummer", { name: "NR", key: true }),
    );
    expect(orgCodeColumn(m, tableOf(m, "schema:erp_dbo.werk"))?.key).toBe(
      "schema:erp_dbo.werk.nummer",
    );
    expect(orgCodeColumn(m, tableOf(m, "schema:erp_dbo.zwei"))).toBeUndefined();
    expect(orgCodeColumn(m, tableOf(m, "schema:erp_dbo.kopf"))).toBeUndefined();
    expect(tableColumns(m, tableOf(m, "schema:erp_dbo.werk")).map((c) => c.id)).toEqual([
      "name",
      "nummer",
    ]);
  });

  test("a surrogate key is never the org code: beside it only a single plain key column is", () => {
    const m = model(
      ...DATA,
      // A surrogate and a non-surrogate key column that maps nothing: that one is the code.
      table("bi.werk", { name: "DIM_PLANT", holdsOrg: ["site"] }),
      column("bi.werk.sk", { name: "PLANT_KEY", key: true, surrogate: true, datatype: "INT" }),
      column("bi.werk.code", { name: "PLANT_CODE", key: true, datatype: "NCHAR(4)" }),
      column("bi.werk.von", { name: "VALID_FROM", history: "from" }),
      // Only a surrogate key: no code.
      table("bi.nur", { name: "DIM_PLANT_SK", holdsOrg: ["site"] }),
      column("bi.nur.sk", { name: "PLANT_KEY", key: true, surrogate: true }),
      // A surrogate key and a plain column that is no key: no code, never picked by elimination.
      table("bi.frei", { name: "DIM_PLANT_FREE", holdsOrg: ["site"] }),
      column("bi.frei.sk", { name: "PLANT_KEY", key: true, surrogate: true }),
      column("bi.frei.code", { name: "PLANT_CODE" }),
      // Two non-surrogate key columns beside the surrogate: no code.
      table("bi.zwei", { name: "DIM_PLANT_2", holdsOrg: ["site"] }),
      column("bi.zwei.sk", { name: "PLANT_KEY", key: true, surrogate: true }),
      column("bi.zwei.code", { name: "PLANT_CODE", key: true }),
      column("bi.zwei.name", { name: "PLANT_NAME", key: true }),
    );
    expect(orgCodeColumn(m, tableOf(m, "schema:bi.werk"))?.key).toBe("schema:bi.werk.code");
    expect(orgCodeColumn(m, tableOf(m, "schema:bi.nur"))).toBeUndefined();
    expect(orgCodeColumn(m, tableOf(m, "schema:bi.frei"))).toBeUndefined();
    expect(orgCodeColumn(m, tableOf(m, "schema:bi.zwei"))).toBeUndefined();
  });

  test("a mapped key column neither counts nor competes: the one unmapped plant key is the code", () => {
    const m = model(
      ...DATA,
      // A mixed dimension: a surrogate, the customer's mapped key and the plant's unmapped key.
      table("bi.gemischt", { name: "DIM_MIXED", holds: ["kunde"], holdsOrg: ["site"] }),
      column("bi.gemischt.sk", { name: "SK", key: true, surrogate: true }),
      column("bi.gemischt.kunde", { name: "CUSTOMER_NO", key: true, maps: "kunde.nummer" }),
      column("bi.gemischt.werk", { name: "PLANT", key: true }),
      // Without a surrogate too.
      table("erp_dbo.gemischt", { name: "MIXED", holds: ["kunde"], holdsOrg: ["site"] }),
      column("erp_dbo.gemischt.kunde", { name: "KUNDE", key: true, maps: "kunde.nummer" }),
      column("erp_dbo.gemischt.werk", { name: "WERK", key: true }),
    );
    expect(orgCodeColumn(m, tableOf(m, "schema:bi.gemischt"))?.key).toBe("schema:bi.gemischt.werk");
    expect(orgCodeColumn(m, tableOf(m, "schema:erp_dbo.gemischt"))?.key).toBe(
      "schema:erp_dbo.gemischt.werk",
    );
  });
});

describe("the date dimension (ADR-0042 §6)", () => {
  test("a date datatype names a date type, case-insensitively, before its arguments", () => {
    const dates = ["DATE", "date", "DATETIME2(3)", "SmallDateTime", "TIMESTAMP WITH TIME ZONE"];
    expect(dates.filter(isDateDatatype)).toEqual(dates);
    expect(["TIMESTAMP_NTZ", "timestamptz", " date "].every(isDateDatatype)).toBe(true);
    const others = ["INT", "NVARCHAR(10)", "DATENAME", "UPDATE", "", undefined];
    expect(others.filter(isDateDatatype)).toEqual([]);
  });

  test("its key column with a date datatype, or the dated column beside a surrogate key", () => {
    const m = model(
      ...DATA,
      table("bi.natuerlich", { name: "DIM_DATE", kind: "date" }),
      column("bi.natuerlich.datum", { name: "CALENDAR_DATE", key: true, datatype: "DATE" }),
      column("bi.natuerlich.jahr", { name: "YEAR", datatype: "INT" }),
      table("bi.ersatz", { name: "DIM_DATE_SK", kind: "date" }),
      column("bi.ersatz.sk", { name: "DATE_KEY", key: true, surrogate: true, datatype: "INT" }),
      column("bi.ersatz.datum", { name: "CALENDAR_DATE", datatype: "date" }),
      column("bi.ersatz.geladen", { name: "LOADED", datatype: "DATE", maps: "rechnung.datum" }),
    );
    expect(dateDimensionColumn(m, tableOf(m, "schema:bi.natuerlich"))?.key).toBe(
      "schema:bi.natuerlich.datum",
    );
    expect(dateDimensionColumn(m, tableOf(m, "schema:bi.ersatz"))?.key).toBe(
      "schema:bi.ersatz.datum",
    );
  });

  test("none for another table, a natural key without a date, or two candidates", () => {
    const m = model(
      ...DATA,
      table("bi.kein", { name: "NOT_DATE" }),
      column("bi.kein.datum", { name: "D", key: true, datatype: "DATE" }),
      table("bi.int", { name: "DIM_DATE", kind: "date" }),
      column("bi.int.nr", { name: "NR", key: true, datatype: "INT" }),
      column("bi.int.datum", { name: "D", datatype: "DATE" }),
      table("bi.zwei", { name: "DIM_DATE2", kind: "date" }),
      column("bi.zwei.sk", { name: "SK", key: true, surrogate: true }),
      column("bi.zwei.a", { name: "A", datatype: "DATE" }),
      column("bi.zwei.b", { name: "B", datatype: "DATE" }),
    );
    for (const key of ["schema:bi.kein", "schema:bi.int", "schema:bi.zwei"] as const) {
      expect(dateDimensionColumn(m, tableOf(m, key))).toBeUndefined();
    }
  });
});
