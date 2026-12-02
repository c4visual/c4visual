import { describe, expect, test } from "vitest";
import { src012 } from "../../../src/rules/src/src-012";
import {
  column,
  field,
  group,
  masterData,
  model,
  range,
  schema,
  table,
  transactionData,
} from "../../builders";
import { musterMasterData } from "../../fixtures/muster-master-data";

const DATA = [
  masterData("kunde"),
  group("kunde.vertrieb"),
  field("kunde.nummer", { key: true, group: "vertrieb" }),
  field("kunde.branche", { group: "vertrieb" }),
  transactionData("rechnung"),
  field("rechnung.nummer", { key: true }),
  field("rechnung.kunde", { references: "kunde" }),
  schema("bi_mart", { name: "mart" }),
  // A table that loads (incrementally, from itself) makes bi_mart's tables DWH tables.
  table("bi_mart.lader", { name: "LADER", loadsFrom: ["bi_mart.lader"] }),
];

/** A dimension of `kunde` with a surrogate key, plus `columns`. */
function dimension(...columns: ReturnType<typeof column>[]) {
  return model(
    ...DATA,
    table("bi_mart.dim_kunde", { name: "DIM_KUNDE", holds: ["kunde"], line: 2 }),
    column("bi_mart.dim_kunde.sk", { name: "SK", key: true, surrogate: true, line: 3 }),
    ...columns,
  );
}

describe("C4V-SRC-012 a dimension with a surrogate key and no business-key column", () => {
  test("is an info", () => {
    expect(src012.code).toBe("C4V-SRC-012");
    expect(src012.severity).toBe("info");
  });

  test("reports the table, with its key", () => {
    const m = dimension(
      column("bi_mart.dim_kunde.branche", { name: "BRANCHE", maps: "kunde.branche" }),
      column("bi_mart.dim_kunde.von", { name: "VON", history: "from" }),
    );
    expect(src012.check(m)).toEqual([
      {
        code: "C4V-SRC-012",
        severity: "info",
        params: { table: "schema:bi_mart.dim_kunde" },
        target: "schema:bi_mart.dim_kunde",
        source: { file: "catalog/schemas.c4v", range: range(2) },
      },
    ]);
  });

  test("a column that maps the held object's key field is the business key", () => {
    const direct = dimension(
      column("bi_mart.dim_kunde.nummer", { name: "NR", maps: "kunde.nummer" }),
    );
    expect(src012.check(direct)).toEqual([]);
    // Also held through a group, and through a hop to the key field (its canonical end).
    const grouped = model(
      ...DATA,
      table("bi_mart.dim_vertrieb", { name: "DIM_VERTRIEB", holds: ["kunde.vertrieb"] }),
      column("bi_mart.dim_vertrieb.sk", { name: "SK", key: true, surrogate: true }),
      column("bi_mart.dim_vertrieb.nummer", { name: "NR", maps: "kunde.nummer" }),
    );
    expect(src012.check(grouped)).toEqual([]);
  });

  test("a `references` column or a surrogate that maps the key is no business key", () => {
    const m = dimension(
      column("bi_mart.dim_kunde.ref", {
        name: "REF",
        maps: "kunde.nummer",
        references: "bi_mart.dim_kunde.sk",
      }),
      column("bi_mart.dim_kunde.sk2", { name: "SK2", surrogate: true, maps: "kunde.nummer" }),
    );
    expect(src012.check(m).map((d) => d.target)).toEqual(["schema:bi_mart.dim_kunde"]);
  });

  test("an org dimension's business key is its org code: the single non-surrogate key column", () => {
    const plant = (...columns: ReturnType<typeof column>[]) =>
      src012
        .check(
          model(
            ...DATA,
            table("bi_mart.dim_werk", { name: "DIM_WERK", holdsOrg: ["site"] }),
            column("bi_mart.dim_werk.sk", { name: "SK", key: true, surrogate: true }),
            ...columns,
          ),
        )
        .map((d) => d.target);
    // A key column that maps nothing beside the surrogate: the org code (ADR-0042 §5).
    expect(plant(column("bi_mart.dim_werk.werk", { name: "WERK_NR", key: true }))).toEqual([]);
    // A plain column that is no key, a name or a code alike, is no org code: the org join is not
    // derivable, so the dimension is reported.
    expect(plant(column("bi_mart.dim_werk.werk", { name: "WERK_NR" }))).toEqual([
      "schema:bi_mart.dim_werk",
    ]);
    expect(plant(column("bi_mart.dim_werk.name", { name: "PLANT_NAME" }))).toEqual([
      "schema:bi_mart.dim_werk",
    ]);
    expect(plant(column("bi_mart.dim_werk.von", { name: "VON", history: "from" }))).toEqual([
      "schema:bi_mart.dim_werk",
    ]);
    // A mixed dimension: the customer's mapped key beside one unmapped plant key, the org code.
    const mixed = (...columns: ReturnType<typeof column>[]) =>
      src012
        .check(
          model(
            ...DATA,
            table("bi_mart.dim_werk", { name: "DIM_WERK", holds: ["kunde"], holdsOrg: ["site"] }),
            column("bi_mart.dim_werk.sk", { name: "SK", key: true, surrogate: true }),
            ...columns,
          ),
        )
        .map((d) => d.target);
    const customerKey = column("bi_mart.dim_werk.kunde", {
      name: "KNR",
      key: true,
      maps: "kunde.nummer",
    });
    expect(
      mixed(customerKey, column("bi_mart.dim_werk.werk", { name: "WERK_NR", key: true })),
    ).toEqual([]);
    // The customer's mapped key does not stand in for the org code: with no eligible plant key,
    // or two, the org join is not derivable, and the table is reported.
    expect(mixed(customerKey)).toEqual(["schema:bi_mart.dim_werk"]);
    expect(
      mixed(
        customerKey,
        column("bi_mart.dim_werk.werk", { name: "WERK_NR", key: true }),
        column("bi_mart.dim_werk.werk2", { name: "WERK_ALT", key: true }),
      ),
    ).toEqual(["schema:bi_mart.dim_werk"]);
    // Nor does the org code stand in for the customer's business key.
    expect(mixed(column("bi_mart.dim_werk.werk", { name: "WERK_NR", key: true }))).toEqual([
      "schema:bi_mart.dim_werk",
    ]);
    // Two non-surrogate key columns: no single org code.
    expect(
      plant(
        column("bi_mart.dim_werk.a", { name: "A", key: true }),
        column("bi_mart.dim_werk.b", { name: "B", key: true }),
      ),
    ).toEqual(["schema:bi_mart.dim_werk"]);
  });

  test("no finding for the date dimension, a fact, a natural key or a table that holds nothing", () => {
    const m = model(
      ...DATA,
      table("bi_mart.dim_datum", { name: "DIM_DATUM", kind: "date" }),
      column("bi_mart.dim_datum.sk", { name: "SK", key: true, surrogate: true }),
      column("bi_mart.dim_datum.datum", { name: "DATUM", datatype: "DATE" }),
      table("bi_mart.fakt", { name: "FAKT", holds: ["rechnung", "kunde"] }),
      column("bi_mart.fakt.sk", { name: "SK", key: true, surrogate: true }),
      table("bi_mart.natuerlich", { name: "NATUERLICH", holds: ["kunde"] }),
      column("bi_mart.natuerlich.nummer", { name: "NR", key: true, maps: "kunde.nummer" }),
      table("bi_mart.leer", { name: "LEER" }),
      column("bi_mart.leer.sk", { name: "SK", key: true, surrogate: true }),
      table("bi_mart.fehlt", { name: "FEHLT", holds: ["kunde", "unbekannt"] }),
      column("bi_mart.fehlt.sk", { name: "SK", key: true, surrogate: true }),
    );
    expect(src012.check(m)).toEqual([]);
  });

  test("a source table is no dimension", () => {
    const m = model(
      ...DATA.filter((element) => element.kind !== "table"),
      table("bi_mart.dim_kunde", { name: "DIM_KUNDE", holds: ["kunde"] }),
      column("bi_mart.dim_kunde.sk", { name: "SK", key: true, surrogate: true }),
    );
    expect(src012.check(m)).toEqual([]);
  });

  test("finds nothing in the example", () => {
    expect(src012.check(musterMasterData())).toEqual([]);
  });
});
