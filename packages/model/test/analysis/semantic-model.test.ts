import {
  type CompanyModel,
  findSource,
  type Measure,
  type ModelElement,
  measureAdditivity,
  type SemanticModel,
  semanticModel,
} from "@c4visual/model";
import { describe, expect, test, vi } from "vitest";
import {
  factsOfMeasures,
  MAX_FACT_HEADERS,
  MAX_ROLE_PATH,
  MAX_ROLES_PER_FACT,
} from "../../src/analysis/semantic-model";
import {
  MAX_COLUMNS_PER_TABLE,
  MAX_LINEAGE_DEPTH,
  MAX_LINEAGE_TABLES,
  MAX_TABLES_PER_SCHEMA,
} from "../../src/analysis/semantic-physical";
import {
  column,
  container,
  field,
  group,
  iface,
  masterData,
  measure,
  model,
  process,
  report,
  schema,
  system,
  table,
  transactionData,
} from "../builders";

// The derived business model (ADR-0040 §7): one invoice with lines, an order, a stock
// snapshot and three dimensions, built once for the file.
function invoices(...extra: readonly ModelElement[]): CompanyModel {
  return model(
    system("crm"),
    system("erp"),
    system("wms"),
    system("bi"),
    // Kundenstamm: the key in the CRM's group, which the ERP consumes; a hierarchy level, a
    // parent-child hierarchy and an org dimension.
    masterData("kunde"),
    group("kunde.kontakt", { leading: "crm", consumers: ["erp"] }),
    field("kunde.nummer", { group: "kontakt", key: true }),
    field("kunde.branche", { group: "kontakt", type: "code" }),
    field("kunde.kundengruppe", { group: "kontakt", references: "kundengruppe" }),
    field("kunde.zentrale", { group: "kontakt", references: "kunde" }),
    field("kunde.werk", { group: "kontakt", type: "site" }),
    masterData("kundengruppe", { leading: "erp" }),
    field("kundengruppe.nummer", { key: true }),
    masterData("material", { leading: "erp" }),
    field("material.nummer", { key: true }),
    transactionData("kundenauftrag", { origin: "erp" }),
    field("kundenauftrag.nummer", { key: true }),
    transactionData("rechnung", { origin: "erp", grain: "Eine Ausgangsrechnung" }),
    field("rechnung.nummer", { key: true, description: "Vom ERP vergeben." }),
    field("rechnung.datum", { type: "date" }),
    field("rechnung.kunde", { references: "kunde" }),
    field("rechnung.auftrag", { references: "kundenauftrag" }),
    field("rechnung.werk", { type: "site" }),
    field("rechnung.art", { type: "code", values: [{ code: "RE" }, { code: "IC" }] }),
    field("rechnung.waehrung", { type: "code" }),
    transactionData("rechnungsposition", { partOf: "rechnung" }),
    field("rechnungsposition.position", { key: true }),
    field("rechnungsposition.material", { references: "material" }),
    field("rechnungsposition.nettowert", { type: "amount", unitField: "rechnung.waehrung" }),
    transactionData("lagerbestand", { origin: "wms", snapshot: "periodic" }),
    field("lagerbestand.stichtag", { key: true, type: "date" }),
    field("lagerbestand.material", { key: true, references: "material" }),
    field("lagerbestand.menge", { type: "quantity" }),
    // Transaction data without fields is no fact.
    transactionData("angebot", { origin: "crm" }),
    process("o2c", {
      department: "vertrieb",
      steps: [
        { id: "auftrag", system: "erp", writes: ["kundenauftrag"] },
        { id: "rechnung", system: "erp", writes: ["rechnung"] },
        { id: "nochmal", system: "erp", writes: ["rechnung", "rechnungsposition"] },
      ],
    }),
    measure("nettoumsatz", {
      department: "controlling",
      description: "Fakturierter Nettowert.",
      from: "field:rechnungsposition.nettowert",
      aggregation: "sum",
      time: "rechnung.datum",
      by: [
        ["rechnung.kunde", "kunde.kundengruppe"],
        "rechnungsposition.material",
        "rechnung.werk",
        "rechnung.waehrung",
        ["rechnung.kunde", "kunde.branche"],
      ],
      where: [{ path: "rechnung.art", operator: "notIn", values: ["IC"] }],
    }),
    measure("bestand", {
      department: "logistik",
      from: "field:lagerbestand.menge",
      aggregation: "sum",
      time: "lagerbestand.stichtag",
      overTime: "last",
    }),
    measure("branchen", {
      department: "vertrieb",
      from: "field:kunde.branche",
      aggregation: "distinct",
    }),
    measure("auftraege", {
      department: "vertrieb",
      from: "kundenauftrag",
      aggregation: "count",
    }),
    measure("quote", {
      department: "controlling",
      formula: {
        operands: [{ measure: "measure:bestand" }, { measure: "measure:nettoumsatz" }],
        operators: ["/"],
      },
    }),
    measure("offen", { department: "controlling" }),
    report("monatsbericht", {
      department: "controlling",
      system: "bi",
      measures: ["nettoumsatz", "quote"],
    }),
    ...extra,
  );
}

const base = invoices();
const derived = semanticModel(base);

function factOf(result: SemanticModel, key: string) {
  const fact = result.facts.find((f) => f.fact === key);
  if (fact === undefined) throw new Error(`no fact ${key}`);
  return fact;
}

function dimensionOf(result: SemanticModel, key: string) {
  const dimension = result.dimensions.find((d) => d.dimension === key);
  if (dimension === undefined) throw new Error(`no dimension ${key}`);
  return dimension;
}

describe("semanticModel: facts", () => {
  test("transaction data with fields of its own, by key", () => {
    expect(derived.facts.map((f) => f.fact)).toEqual([
      "data:kundenauftrag",
      "data:lagerbestand",
      "data:rechnung",
      "data:rechnungsposition",
    ]);
  });

  test("a line: its grain, degenerate dimensions, header, inherited origin and writing steps", () => {
    expect(factOf(derived, "data:rechnungsposition")).toStrictEqual({
      fact: "data:rechnungsposition",
      keyFields: ["field:rechnung.nummer", "field:rechnungsposition.position"],
      degenerateDimensions: ["field:rechnung.nummer", "field:rechnungsposition.position"],
      header: "data:rechnung",
      lines: [],
      origin: "element:erp",
      fields: [
        "field:rechnungsposition.material",
        "field:rechnungsposition.nettowert",
        "field:rechnungsposition.position",
      ],
      roles: [
        { dimension: "data:kunde", path: ["field:rechnung.kunde"] },
        { dimension: "data:kunde", path: ["field:rechnung.kunde", "field:kunde.zentrale"] },
        {
          dimension: "data:kundengruppe",
          path: ["field:rechnung.kunde", "field:kunde.kundengruppe"],
        },
        { dimension: "data:material", path: ["field:rechnungsposition.material"] },
        { dimension: "site", path: ["field:rechnung.kunde", "field:kunde.werk"] },
        { dimension: "site", path: ["field:rechnung.werk"] },
      ],
      timeRoles: [["field:rechnung.datum"]],
      relatedFacts: [{ fact: "data:kundenauftrag", path: ["field:rechnung.auftrag"] }],
      // A step writing the header writes its lines; each step once per data it writes.
      writtenBy: [
        { process: "process:o2c", step: "rechnung", system: "element:erp", data: "data:rechnung" },
        { process: "process:o2c", step: "nochmal", system: "element:erp", data: "data:rechnung" },
        {
          process: "process:o2c",
          step: "nochmal",
          system: "element:erp",
          data: "data:rechnungsposition",
        },
      ],
      measures: ["measure:nettoumsatz"],
    });
  });

  test("a header never reaches its lines' dimensions, and lists its lines", () => {
    const rechnung = factOf(derived, "data:rechnung");
    expect(rechnung.lines).toEqual(["data:rechnungsposition"]);
    expect(rechnung).not.toHaveProperty("header");
    expect(rechnung.grain).toBe("Eine Ausgangsrechnung");
    expect(rechnung.keyFields).toEqual(["field:rechnung.nummer"]);
    expect(rechnung.roles.map((r) => r.dimension)).not.toContain("data:material");
    expect(rechnung.writtenBy.map((s) => s.step)).toEqual(["rechnung", "nochmal"]);
    expect(rechnung.measures).toEqual([]);
  });

  test("a reference to transaction data is a related fact, never a dimension", () => {
    expect(factOf(derived, "data:rechnung").relatedFacts).toEqual([
      { fact: "data:kundenauftrag", path: ["field:rechnung.auftrag"] },
    ]);
    expect(derived.dimensions.map((d) => d.dimension)).not.toContain("data:kundenauftrag");
    expect(derived.busMatrix.dimensions).not.toContain("data:kundenauftrag");
  });

  test("a snapshot: keys that are a date or a reference are no degenerate dimensions", () => {
    const stock = factOf(derived, "data:lagerbestand");
    expect(stock.snapshot).toBe("periodic");
    expect(stock.keyFields).toEqual(["field:lagerbestand.material", "field:lagerbestand.stichtag"]);
    expect(stock.degenerateDimensions).toEqual([]);
    expect(stock.timeRoles).toEqual([["field:lagerbestand.stichtag"]]);
    expect(stock.writtenBy).toEqual([]);
    expect(stock.measures).toEqual(["measure:bestand"]);
  });

  test("a key field of type site is an org-dimension role, not a degenerate dimension", () => {
    const result = semanticModel(
      model(
        system("erp"),
        transactionData("bestand", { origin: "erp", snapshot: "periodic" }),
        field("bestand.werk", { key: true, type: "site" }),
        field("bestand.stichtag", { key: true, type: "date" }),
        field("bestand.nummer", { key: true }),
      ),
    );
    const stock = factOf(result, "data:bestand");
    expect(stock.keyFields).toContain("field:bestand.werk");
    expect(stock.degenerateDimensions).toEqual(["field:bestand.nummer"]);
    expect(stock.roles).toContainEqual({ dimension: "site", path: ["field:bestand.werk"] });
  });
});

describe("semanticModel: dimensions and the bus matrix", () => {
  test("a dimension: its key group, hierarchy levels and the facts reaching it", () => {
    expect(dimensionOf(derived, "data:kunde")).toStrictEqual({
      dimension: "data:kunde",
      keyFields: ["field:kunde.nummer"],
      keyGroups: ["data:kunde.kontakt"],
      levels: [
        { field: "field:kunde.kundengruppe", level: "data:kundengruppe", parentChild: false },
        { field: "field:kunde.werk", level: "site", parentChild: false },
        { field: "field:kunde.zentrale", level: "data:kunde", parentChild: true },
      ],
      facts: ["data:rechnung", "data:rechnungsposition"],
      availability: [
        { fact: "data:rechnung", system: "element:erp", available: true },
        { fact: "data:rechnungsposition", system: "element:erp", available: true },
      ],
      // Two facts, and the ERP consumes the CRM's key group.
      conformed: true,
    });
  });

  test("conformed only when the key group is available in each fact's origin system", () => {
    const material = dimensionOf(derived, "data:material");
    expect(material.keyGroups).toEqual(["data:material"]);
    expect(material.availability).toEqual([
      { fact: "data:lagerbestand", system: "element:wms", available: false },
      { fact: "data:rechnungsposition", system: "element:erp", available: true },
    ]);
    expect(material.conformed).toBe(false);
    // An interface delivering the Materialstamm to the WMS conforms it.
    const delivered = semanticModel(
      invoices(iface("erp_wms", "erp", "wms", { carries: ["material"] })),
    );
    expect(dimensionOf(delivered, "data:material").conformed).toBe(true);
    // A header and its line are two facts; one fact alone is never conformed.
    expect(dimensionOf(derived, "data:kundengruppe").conformed).toBe(true);
    const alone = semanticModel(
      model(
        system("erp"),
        masterData("material", { leading: "erp" }),
        transactionData("t", { origin: "erp" }),
        field("t.material", { references: "material" }),
      ),
    );
    expect(dimensionOf(alone, "data:material")).toMatchObject({
      keyGroups: [],
      availability: [{ fact: "data:t", system: "element:erp", available: true }],
      conformed: false,
    });
  });

  test("org dimensions: conformed by construction, the org hierarchy as levels", () => {
    expect(dimensionOf(derived, "site")).toStrictEqual({
      dimension: "site",
      keyFields: [],
      keyGroups: [],
      levels: [
        { level: "legalEntity", parentChild: false },
        { level: "company", parentChild: false },
      ],
      facts: ["data:rechnung", "data:rechnungsposition"],
      availability: [
        { fact: "data:rechnung", system: "element:erp", available: true },
        { fact: "data:rechnungsposition", system: "element:erp", available: true },
      ],
      conformed: true,
    });
  });

  test("the bus matrix: facts × dimensions with roles, master data before org dimensions", () => {
    expect(derived.busMatrix.facts).toEqual(derived.facts.map((f) => f.fact));
    expect(derived.busMatrix.dimensions).toEqual([
      "data:kunde",
      "data:kundengruppe",
      "data:material",
      "site",
    ]);
    expect(
      derived.busMatrix.cells.map((cell) => [cell.fact, cell.dimension, cell.roles.length]),
    ).toEqual([
      ["data:lagerbestand", "data:material", 1],
      ["data:rechnung", "data:kunde", 2],
      ["data:rechnung", "data:kundengruppe", 1],
      ["data:rechnung", "site", 2],
      ["data:rechnungsposition", "data:kunde", 2],
      ["data:rechnungsposition", "data:kundengruppe", 1],
      ["data:rechnungsposition", "data:material", 1],
      ["data:rechnungsposition", "site", 2],
    ]);
  });
});

describe("semanticModel: measures", () => {
  test("additivity per measure form (ADR-0040 §6)", () => {
    const of = (options: Partial<Measure>): string | undefined =>
      measureAdditivity({ ...measure("m", { department: "d" }), ...options });
    expect(of({ from: "field:a.b", aggregation: "sum" })).toBe("additive");
    expect(of({ from: "field:a.b", aggregation: "count", overTime: "sum" })).toBe("additive");
    expect(of({ from: "field:a.b", aggregation: "sum", overTime: "last" })).toBe("semiAdditive");
    expect(of({ from: "field:a.b", aggregation: "count", overTime: "first" })).toBe("semiAdditive");
    expect(of({ from: "field:a.b", aggregation: "sum", overTime: "average" })).toBe("semiAdditive");
    for (const aggregation of ["average", "distinct", "min", "max"] as const) {
      expect(of({ from: "field:a.b", aggregation })).toBe("nonAdditive");
    }
    expect(of({ formula: { number: "1" } })).toBe("nonAdditive");
    expect(of({})).toBeUndefined();
    expect(of({ from: "field:a.b" })).toBeUndefined();
    expect(derived.measures.map((m) => [m.measure, m.additivity ?? null])).toEqual([
      ["measure:auftraege", "additive"],
      ["measure:bestand", "semiAdditive"],
      ["measure:branchen", "nonAdditive"],
      ["measure:nettoumsatz", "additive"],
      ["measure:offen", null],
      ["measure:quote", "nonAdditive"],
    ]);
  });

  test("the origin of a fact's KPI: field → origin → writing steps → reports", () => {
    expect(derived.measures.find((m) => m.measure === "measure:nettoumsatz")).toStrictEqual({
      measure: "measure:nettoumsatz",
      department: "org:controlling",
      additivity: "additive",
      fact: "data:rechnungsposition",
      time: "field:rechnung.datum",
      breakdowns: [
        {
          path: ["field:rechnung.kunde", "field:kunde.kundengruppe"],
          dimension: "data:kundengruppe",
        },
        { path: ["field:rechnungsposition.material"], dimension: "data:material" },
        { path: ["field:rechnung.werk"], dimension: "site" },
        // A field of the fact itself: no dimension.
        { path: ["field:rechnung.waehrung"] },
        // An attribute of a dimension.
        { path: ["field:rechnung.kunde", "field:kunde.branche"], dimension: "data:kunde" },
      ],
      operands: [],
      facts: ["data:rechnungsposition"],
      origin: {
        field: "field:rechnungsposition.nettowert",
        data: "data:rechnungsposition",
        leading: [],
        origin: "element:erp",
        writtenBy: factOf(derived, "data:rechnungsposition").writtenBy,
        reports: ["report:monatsbericht"],
      },
    });
  });

  test("the origin of a master-data KPI: its group and leading system", () => {
    expect(derived.measures.find((m) => m.measure === "measure:branchen")?.origin).toStrictEqual({
      field: "field:kunde.branche",
      data: "data:kunde",
      group: "data:kunde.kontakt",
      leading: ["element:crm"],
      writtenBy: [],
      reports: [],
    });
  });

  test("a formula: its operands, and its facts through them", () => {
    const quote = derived.measures.find((m) => m.measure === "measure:quote");
    expect(quote).toMatchObject({
      additivity: "nonAdditive",
      operands: ["measure:bestand", "measure:nettoumsatz"],
      facts: ["data:lagerbestand", "data:rechnungsposition"],
      origin: { leading: [], writtenBy: [], reports: ["report:monatsbericht"] },
    });
    expect(quote).not.toHaveProperty("fact");
  });
});

describe("semanticModel: coverage", () => {
  test("KPIs with a definition, linked to data, with a time field; fields per fact", () => {
    expect(derived.coverage).toStrictEqual({
      measures: [
        "measure:auftraege",
        "measure:bestand",
        "measure:branchen",
        "measure:nettoumsatz",
        "measure:offen",
        "measure:quote",
      ],
      defined: ["measure:nettoumsatz"],
      linked: [
        "measure:auftraege",
        "measure:bestand",
        "measure:branchen",
        "measure:nettoumsatz",
        "measure:quote",
      ],
      // The formula's operands both have a time field.
      timed: ["measure:bestand", "measure:nettoumsatz", "measure:quote"],
      facts: [
        { fact: "data:kundenauftrag", fields: 1, described: 0 },
        { fact: "data:lagerbestand", fields: 3, described: 0 },
        { fact: "data:rechnung", fields: 7, described: 1 },
        { fact: "data:rechnungsposition", fields: 3, described: 0 },
      ],
    });
  });
});

describe("semanticModel: determinism and limits", () => {
  test("the same model gives the same output twice, as plain JSON", () => {
    const again = semanticModel(invoices());
    expect(again).toStrictEqual(derived);
    expect(JSON.parse(JSON.stringify(derived))).toStrictEqual(derived);
  });

  test("an empty model has an empty business model", () => {
    expect(semanticModel(model())).toStrictEqual({
      facts: [],
      dimensions: [],
      busMatrix: { facts: [], dimensions: [], cells: [] },
      measures: [],
      coverage: { measures: [], defined: [], linked: [], timed: [], facts: [] },
      physical: {
        storage: { objects: [], groups: [], fields: [] },
        tables: [],
        columns: [],
        measures: [],
        coverage: { sourced: [], facts: [], dimensions: [] },
      },
    });
  });

  test("a deep chain of references stops at the path limit, a cycle at the object", () => {
    const chain = Array.from({ length: 20 }, (_, at) => [
      masterData(`m${at}`, { leading: "erp" }),
      field(`m${at}.next`, { references: `m${at + 1}` }),
      // Back to the start: a cycle through every object.
      field(`m${at}.back`, { references: "m0" }),
    ]).flat();
    const result = semanticModel(
      model(
        system("erp"),
        ...chain,
        transactionData("t", { origin: "erp" }),
        field("t.m", { references: "m0" }),
      ),
    );
    const roles = factOf(result, "data:t").roles;
    expect(Math.max(...roles.map((r) => r.path.length))).toBe(MAX_ROLE_PATH);
    expect(roles.length).toBeLessThanOrEqual(MAX_ROLES_PER_FACT);
  });

  test("a wide fan-out stops at the role limit", () => {
    const wide = Array.from({ length: 30 }, (_, at) => [
      masterData(`w${at}`, { leading: "erp" }),
      ...Array.from({ length: 30 }, (_, to) => field(`w${at}.f${to}`, { references: `w${to}` })),
    ]).flat();
    const result = semanticModel(
      model(
        system("erp"),
        ...wide,
        transactionData("t", { origin: "erp" }),
        field("t.w", { references: "w0" }),
      ),
    );
    expect(factOf(result, "data:t").roles).toHaveLength(MAX_ROLES_PER_FACT);
  });
});

// The physical layer (spec 1.2, ADR-0042): the invoices stored in the ERP's database (a
// container), the customers in the CRM (leading) and the ERP (a copy), materials in two systems
// that do not lead them, the stock in the WMS, and a warehouse in the BI system that loads from
// them, directly and through a staging table. Built once for the file.
const warehouseElements: readonly ModelElement[] = [
  container("erp.db", { technology: "Microsoft SQL Server" }),
  schema("erp_dbo", { system: "erp.db" }),
  table("erp_dbo.rechnungskopf", { holds: ["rechnung"] }),
  column("erp_dbo.rechnungskopf.nummer", { key: true, maps: "rechnung.nummer" }),
  column("erp_dbo.rechnungskopf.datum", { maps: "rechnung.datum" }),
  column("erp_dbo.rechnungskopf.kunde", { maps: "rechnung.kunde" }),
  table("erp_dbo.rechnungsposition", { holds: ["rechnungsposition"] }),
  // The line table carries its header's key: the same field as the header table's key column.
  column("erp_dbo.rechnungsposition.rechnung", { key: true, maps: "rechnung.nummer" }),
  column("erp_dbo.rechnungsposition.position", { key: true, maps: "rechnungsposition.position" }),
  column("erp_dbo.rechnungsposition.nettowert", { maps: "rechnungsposition.nettowert" }),
  table("erp_dbo.kunde", { holds: ["kunde"] }),
  column("erp_dbo.kunde.nummer", { key: true, maps: "kunde.nummer" }),
  column("erp_dbo.kunde.branche", { maps: "kunde.branche" }),
  table("erp_dbo.auftrag", { holds: ["kundenauftrag"] }),
  table("erp_dbo.werk", { holdsOrg: ["site"] }),
  column("erp_dbo.werk.werk", { key: true }),
  schema("crm_dbo", { system: "crm" }),
  table("crm_dbo.kunde", { holds: ["kunde"] }),
  column("crm_dbo.kunde.nummer", { key: true, maps: "kunde.nummer" }),
  column("crm_dbo.kunde.branche", { maps: "kunde.branche" }),
  table("crm_dbo.material", { holds: ["material"] }),
  column("crm_dbo.material.nummer", { key: true, maps: "material.nummer" }),
  schema("wms_dbo", { system: "wms" }),
  table("wms_dbo.material", { holds: ["material"] }),
  column("wms_dbo.material.nummer", { key: true, maps: "material.nummer" }),
  table("wms_dbo.bestand", { holds: ["lagerbestand"] }),
  column("wms_dbo.bestand.menge", { maps: "lagerbestand.menge" }),
  schema("bi_mart", { system: "bi" }),
  table("bi_mart.fact_sales", {
    holds: ["rechnungsposition"],
    // An incremental load names the table itself: no lineage of its own.
    loadsFrom: ["erp_dbo.rechnungsposition", "erp_dbo.rechnungskopf", "bi_mart.fact_sales"],
  }),
  column("bi_mart.fact_sales.rechnung", { key: true, maps: "rechnung.nummer" }),
  column("bi_mart.fact_sales.position", { key: true, maps: "rechnungsposition.position" }),
  column("bi_mart.fact_sales.kunde_key", {
    references: "bi_mart.dim_kunde.kunde_key",
    maps: "rechnung.kunde",
  }),
  column("bi_mart.fact_sales.datum", { datatype: "DATE", maps: "rechnung.datum" }),
  column("bi_mart.fact_sales.nettowert", { maps: "rechnungsposition.nettowert" }),
  table("bi_mart.dim_kunde", { holds: ["kunde"], loadsFrom: ["crm_dbo.kunde", "erp_dbo.kunde"] }),
  column("bi_mart.dim_kunde.kunde_key", { key: true, surrogate: true }),
  column("bi_mart.dim_kunde.nummer", { maps: "kunde.nummer" }),
  table("bi_mart.dim_material", {
    holds: ["material"],
    loadsFrom: ["crm_dbo.material", "wms_dbo.material"],
  }),
  column("bi_mart.dim_material.nummer", { maps: "material.nummer" }),
  table("bi_mart.dim_werk", { holdsOrg: ["site"], loadsFrom: ["erp_dbo.werk"] }),
  column("bi_mart.dim_werk.werk", { key: true }),
  table("bi_mart.stg_bestand", { loadsFrom: ["wms_dbo.bestand"] }),
  column("bi_mart.stg_bestand.menge", { maps: "lagerbestand.menge" }),
  table("bi_mart.fact_bestand", { holds: ["lagerbestand"], loadsFrom: ["bi_mart.stg_bestand"] }),
  column("bi_mart.fact_bestand.menge", { maps: "lagerbestand.menge" }),
];
const warehouse = invoices(...warehouseElements);
const physical = semanticModel(warehouse).physical;

function storedColumns(key: string) {
  return physical.storage.fields
    .find((f) => f.field === key)
    ?.columns.map((c) => [c.column, c.system ?? null, c.role, c.leading]);
}

function lineageOf(result: SemanticModel["physical"], key: string) {
  const lineage = result.columns.find((c) => c.column === key);
  if (lineage === undefined) throw new Error(`no lineage ${key}`);
  return lineage;
}

describe("semanticModel: physical storage and lineage", () => {
  test("storage per field: the columns, the leading system's first, at system level", () => {
    // The ERP's container rolls up to the ERP, which creates the invoices.
    expect(storedColumns("field:rechnungsposition.nettowert")).toEqual([
      ["schema:erp_dbo.rechnungsposition.nettowert", "element:erp", "source", true],
      ["schema:bi_mart.fact_sales.nettowert", "element:bi", "fact", false],
    ]);
    // The CRM leads the customer's key group: its column first, then by key.
    expect(storedColumns("field:kunde.nummer")).toEqual([
      ["schema:crm_dbo.kunde.nummer", "element:crm", "source", true],
      ["schema:bi_mart.dim_kunde.nummer", "element:bi", "dimension", false],
      ["schema:erp_dbo.kunde.nummer", "element:erp", "source", false],
    ]);
  });

  test("a references column is never storage: it maps the role, not a value", () => {
    expect(storedColumns("field:rechnung.kunde")).toEqual([
      ["schema:erp_dbo.rechnungskopf.kunde", "element:erp", "source", true],
    ]);
    const columns = physical.storage.fields.flatMap((f) => f.columns.map((c) => c.column));
    expect(columns).not.toContain("schema:bi_mart.fact_sales.kunde_key");
    expect(physical.columns.map((c) => c.column)).not.toContain(
      "schema:bi_mart.fact_sales.kunde_key",
    );
    // Neither the surrogate nor the org code maps a field.
    expect(columns).not.toContain("schema:bi_mart.dim_kunde.kunde_key");
    expect(columns).not.toContain("schema:bi_mart.dim_werk.werk");
    expect(findSource(warehouse, "field:rechnung.kunde")).toStrictEqual({
      field: "field:rechnung.kunde",
      sources: [
        {
          column: "schema:erp_dbo.rechnungskopf.kunde",
          table: "schema:erp_dbo.rechnungskopf",
          system: "element:erp",
          role: "source",
          leading: true,
        },
      ],
      dwh: [],
      lineage: [],
    });
  });

  test("storage per object and group: what a table holds and the groups its columns map", () => {
    const tablesOf = (list: typeof physical.storage.objects, key: string) =>
      list.find((d) => d.data === key)?.tables.map((t) => [t.table, t.leading]);
    // The line table stores the header's key, the fact table the header's fields.
    expect(tablesOf(physical.storage.objects, "data:rechnung")).toEqual([
      ["schema:erp_dbo.rechnungskopf", true],
      ["schema:erp_dbo.rechnungsposition", true],
      ["schema:bi_mart.fact_sales", false],
    ]);
    // An object holds its key group.
    expect(tablesOf(physical.storage.groups, "data:kunde.kontakt")).toEqual([
      ["schema:crm_dbo.kunde", true],
      ["schema:bi_mart.dim_kunde", false],
      ["schema:erp_dbo.kunde", false],
    ]);
    expect(tablesOf(physical.storage.objects, "data:kundenauftrag")).toEqual([
      ["schema:erp_dbo.auftrag", true],
    ]);
    expect(physical.storage.objects.map((d) => d.data)).not.toContain("data:angebot");
  });

  test("table lineage only along loadsFrom, read transitively; a self-load adds nothing", () => {
    const of = (key: string) => physical.tables.find((t) => t.table === key);
    expect(of("schema:bi_mart.fact_sales")).toStrictEqual({
      table: "schema:bi_mart.fact_sales",
      system: "element:bi",
      role: "fact",
      loadsFrom: ["schema:erp_dbo.rechnungskopf", "schema:erp_dbo.rechnungsposition"],
      sources: ["schema:erp_dbo.rechnungskopf", "schema:erp_dbo.rechnungsposition"],
      loadedBy: [],
    });
    expect(of("schema:bi_mart.fact_bestand")).toMatchObject({
      role: "fact",
      loadsFrom: ["schema:bi_mart.stg_bestand"],
      sources: ["schema:bi_mart.stg_bestand", "schema:wms_dbo.bestand"],
    });
    expect(of("schema:bi_mart.stg_bestand")?.role).toBe("dwh");
    expect(of("schema:wms_dbo.bestand")).toMatchObject({
      role: "source",
      loadsFrom: [],
      sources: [],
      loadedBy: ["schema:bi_mart.stg_bestand"],
    });
    // Storing the same field makes no load: only the customer dimension loads the CRM's table.
    expect(of("schema:crm_dbo.kunde")?.loadedBy).toEqual(["schema:bi_mart.dim_kunde"]);
    expect(lineageOf(physical, "schema:bi_mart.fact_sales.nettowert").sources).toEqual([
      "schema:erp_dbo.rechnungsposition.nettowert",
    ]);
  });

  test("column lineage: leading system, then origin, then the table that holds the data", () => {
    // The CRM leads the key group; the ERP's copy is not the source.
    expect(lineageOf(physical, "schema:bi_mart.dim_kunde.nummer")).toStrictEqual({
      column: "schema:bi_mart.dim_kunde.nummer",
      table: "schema:bi_mart.dim_kunde",
      field: "field:kunde.nummer",
      sources: ["schema:crm_dbo.kunde.nummer"],
      ambiguous: false,
      origins: ["schema:crm_dbo.kunde.nummer"],
    });
    // Both invoice tables are of the origin system; the header table holds the invoice.
    expect(lineageOf(physical, "schema:bi_mart.fact_sales.rechnung").sources).toEqual([
      "schema:erp_dbo.rechnungskopf.nummer",
    ]);
    // Neither system leads the material: ambiguous (C4V-SRC-016).
    expect(lineageOf(physical, "schema:bi_mart.dim_material.nummer")).toMatchObject({
      sources: ["schema:crm_dbo.material.nummer", "schema:wms_dbo.material.nummer"],
      ambiguous: true,
    });
    // The nearest load wins, and the origins follow the chain to the source table.
    expect(lineageOf(physical, "schema:bi_mart.fact_bestand.menge")).toMatchObject({
      sources: ["schema:bi_mart.stg_bestand.menge"],
      ambiguous: false,
      origins: ["schema:wms_dbo.bestand.menge"],
    });
    expect(physical.columns.filter((c) => c.ambiguous).map((c) => c.column)).toEqual([
      "schema:bi_mart.dim_material.nummer",
    ]);
  });

  test("Woher kommt die Zahl: the measure's field, its source column, its DWH table and column", () => {
    const nettoumsatz = physical.measures.find((m) => m.measure === "measure:nettoumsatz");
    expect(nettoumsatz).toStrictEqual({
      measure: "measure:nettoumsatz",
      field: "field:rechnungsposition.nettowert",
      data: "data:rechnungsposition",
      sourceColumns: [
        {
          column: "schema:erp_dbo.rechnungsposition.nettowert",
          table: "schema:erp_dbo.rechnungsposition",
          system: "element:erp",
          role: "source",
          leading: true,
        },
      ],
      dwhColumns: [
        {
          column: "schema:bi_mart.fact_sales.nettowert",
          table: "schema:bi_mart.fact_sales",
          system: "element:bi",
          role: "fact",
          leading: false,
        },
      ],
      sourceTables: [
        {
          table: "schema:erp_dbo.rechnungsposition",
          system: "element:erp",
          role: "source",
          leading: true,
        },
      ],
      dwhTables: [
        { table: "schema:bi_mart.fact_sales", system: "element:bi", role: "fact", leading: false },
      ],
    });
    expect(findSource(warehouse, "field:rechnungsposition.nettowert")).toStrictEqual({
      field: "field:rechnungsposition.nettowert",
      sources: nettoumsatz?.sourceColumns,
      dwh: nettoumsatz?.dwhColumns,
      lineage: [lineageOf(physical, "schema:bi_mart.fact_sales.nettowert")],
    });
    // A formula has no field and no data of its own.
    expect(physical.measures.find((m) => m.measure === "measure:quote")).toStrictEqual({
      measure: "measure:quote",
      sourceColumns: [],
      dwhColumns: [],
      sourceTables: [],
      dwhTables: [],
    });
  });

  test("coverage: KPIs reaching a source column, facts with a fact table, dimensions with one", () => {
    expect(physical.coverage).toStrictEqual({
      // A record count reaches its source table, a formula through its operands.
      sourced: [
        "measure:auftraege",
        "measure:bestand",
        "measure:branchen",
        "measure:nettoumsatz",
        "measure:quote",
      ],
      facts: [
        { fact: "data:kundenauftrag", tables: [] },
        { fact: "data:lagerbestand", tables: ["schema:bi_mart.fact_bestand"] },
        { fact: "data:rechnung", tables: [] },
        { fact: "data:rechnungsposition", tables: ["schema:bi_mart.fact_sales"] },
      ],
      dimensions: [
        { dimension: "data:kunde", tables: ["schema:bi_mart.dim_kunde"] },
        { dimension: "data:kundengruppe", tables: [] },
        { dimension: "data:material", tables: ["schema:bi_mart.dim_material"] },
        // The ERP's plant table is a source table, no dimension table.
        { dimension: "site", tables: ["schema:bi_mart.dim_werk"] },
      ],
    });
  });

  test("the physical layer is the same twice, as plain JSON", () => {
    const again = semanticModel(invoices(...warehouseElements)).physical;
    expect(again).toStrictEqual(physical);
    expect(JSON.parse(JSON.stringify(physical))).toStrictEqual(physical);
  });
});

describe("semanticModel: physical caps against hostile files", () => {
  const pad = (at: number) => String(at).padStart(4, "0");

  test("at most MAX_TABLES_PER_SCHEMA tables of a schema, MAX_COLUMNS_PER_TABLE of a table", () => {
    const result = semanticModel(
      model(
        transactionData("t", { origin: "erp" }),
        field("t.wert", { type: "amount" }),
        schema("big"),
        ...Array.from({ length: MAX_TABLES_PER_SCHEMA + 5 }, (_, at) => table(`big.t${pad(at)}`)),
        ...Array.from({ length: MAX_COLUMNS_PER_TABLE + 6 }, (_, at) =>
          column(`big.t0000.c${pad(at)}`, { maps: "t.wert" }),
        ),
      ),
    ).physical;
    expect(result.tables).toHaveLength(MAX_TABLES_PER_SCHEMA);
    expect(result.tables.at(-1)?.table).toBe(`schema:big.t${pad(MAX_TABLES_PER_SCHEMA - 1)}`);
    expect(result.storage.fields[0]?.columns).toHaveLength(MAX_COLUMNS_PER_TABLE);
  });

  test("a long chain of loads stops at MAX_LINEAGE_DEPTH, a wide load at MAX_LINEAGE_TABLES", () => {
    const length = MAX_LINEAGE_DEPTH * 2 + 3;
    const result = semanticModel(
      model(
        transactionData("t", { origin: "erp" }),
        field("t.wert", { type: "amount" }),
        schema("chain"),
        ...Array.from({ length }, (_, at) => [
          table(`chain.c${pad(at)}`, at === 0 ? {} : { loadsFrom: [`chain.c${pad(at - 1)}`] }),
          column(`chain.c${pad(at)}.v`, { maps: "t.wert" }),
        ]).flat(),
        // A cycle of two tables (C4V-SRC-006) ends the walk.
        table("chain.x", { loadsFrom: ["chain.y"] }),
        table("chain.y", { loadsFrom: ["chain.x"] }),
        column("chain.x.v", { maps: "t.wert" }),
        column("chain.y.v", { maps: "t.wert" }),
        schema("wide"),
        ...Array.from({ length: MAX_LINEAGE_TABLES + 10 }, (_, at) => table(`wide.s${pad(at)}`)),
        table("wide.all", {
          loadsFrom: Array.from({ length: MAX_LINEAGE_TABLES + 10 }, (_, at) => `wide.s${pad(at)}`),
        }),
      ),
    ).physical;
    const last = `schema:chain.c${pad(length - 1)}`;
    expect(result.tables.find((t) => t.table === last)?.sources).toHaveLength(MAX_LINEAGE_DEPTH);
    // The origin is in reach from a near column, out of reach from the last one.
    expect(lineageOf(result, `schema:chain.c${pad(5)}.v`).origins).toEqual([
      "schema:chain.c0000.v",
    ]);
    expect(lineageOf(result, `${last}.v`)).toMatchObject({
      sources: [`schema:chain.c${pad(length - 2)}.v`],
      origins: [],
    });
    expect(lineageOf(result, "schema:chain.x.v")).toMatchObject({
      sources: ["schema:chain.y.v"],
      origins: [],
    });
    expect(result.tables.find((t) => t.table === "schema:wide.all")?.sources).toHaveLength(
      MAX_LINEAGE_TABLES,
    );
  });
});

describe("semanticModel: column lineage per mapping (ADR-0042 §2)", () => {
  // Two roles of the invoice end at the customer's industry: the client and the recipient.
  const roles = (dwhColumns: readonly ModelElement[]) =>
    semanticModel(
      model(
        system("erp"),
        system("bi"),
        masterData("kunde", { leading: "erp" }),
        field("kunde.nummer", { key: true }),
        field("kunde.branche", { type: "code" }),
        transactionData("rechnung", { origin: "erp" }),
        field("rechnung.nummer", { key: true }),
        field("rechnung.auftraggeber", { references: "kunde" }),
        field("rechnung.empfaenger", { references: "kunde" }),
        schema("erp_dbo", { system: "erp" }),
        table("erp_dbo.kopf", { holds: ["rechnung"] }),
        column("erp_dbo.kopf.ag", { maps: ["rechnung.auftraggeber", "kunde.branche"] }),
        column("erp_dbo.kopf.re", { maps: ["rechnung.empfaenger", "kunde.branche"] }),
        table("erp_dbo.kunde", { holds: ["kunde"] }),
        column("erp_dbo.kunde.branche", { maps: "kunde.branche" }),
        schema("mart", { system: "bi" }),
        table("mart.fakt", { holds: ["rechnung"], loadsFrom: ["erp_dbo.kopf"] }),
        table("mart.kunde", { holds: ["kunde"], loadsFrom: ["erp_dbo.kunde", "erp_dbo.kopf"] }),
        ...dwhColumns,
      ),
    ).physical;

  test("a column loads from the column of its own role, never the other role's", () => {
    const result = roles([
      column("mart.fakt.ag", { maps: ["rechnung.auftraggeber", "kunde.branche"] }),
      column("mart.fakt.re", { maps: ["rechnung.empfaenger", "kunde.branche"] }),
    ]);
    expect(lineageOf(result, "schema:mart.fakt.ag")).toMatchObject({
      field: "field:kunde.branche",
      sources: ["schema:erp_dbo.kopf.ag"],
      ambiguous: false,
      origins: ["schema:erp_dbo.kopf.ag"],
    });
    expect(lineageOf(result, "schema:mart.fakt.re")).toMatchObject({
      sources: ["schema:erp_dbo.kopf.re"],
      ambiguous: false,
    });
    expect(result.columns.filter((c) => c.ambiguous)).toEqual([]);
  });

  test("one role mapped in the DWH still picks its own role's column", () => {
    const result = roles([
      column("mart.fakt.re", { maps: ["rechnung.empfaenger", "kunde.branche"] }),
    ]);
    expect(lineageOf(result, "schema:mart.fakt.re").sources).toEqual(["schema:erp_dbo.kopf.re"]);
  });

  test("without a column of the same mapping, the columns storing the field stay candidates", () => {
    // The customer's own industry: the role columns and the customer table's column all store it;
    // the customer table holds the customer and wins as before.
    const result = roles([column("mart.kunde.branche", { maps: "kunde.branche" })]);
    expect(lineageOf(result, "schema:mart.kunde.branche").sources).toEqual([
      "schema:erp_dbo.kunde.branche",
    ]);
  });
});

describe("semanticModel: shared per model, blank texts and long chains", () => {
  test("computed once per model: the same result for the same model", () => {
    expect(semanticModel(base)).toBe(derived);
  });

  test("a blank description is no definition, as C4V-KPI-001 reads it", () => {
    const result = semanticModel(
      model(
        transactionData("t", { origin: "erp" }),
        field("t.a", { description: "  " }),
        field("t.b", { description: "Belegnummer" }),
        field("t.c", { description: "" }),
        measure("leer", { department: "controlling", description: " \n " }),
        measure("voll", { department: "controlling", description: "Anzahl" }),
      ),
    );
    expect(result.coverage.defined).toEqual(["measure:voll"]);
    expect(result.coverage.facts).toEqual([{ fact: "data:t", fields: 3, described: 1 }]);
  });

  const pad = (at: number) => String(at).padStart(5, "0");

  test("a long partOf chain: the whole chain up to MAX_FACT_HEADERS headers, marked beyond; the origin the top's", () => {
    // Long enough to pass the bound many times over; each chain is resolved once from its header's.
    const length = 3_000;
    const result = semanticModel(
      model(
        system("erp"),
        ...Array.from({ length }, (_, at) => [
          transactionData(`t${pad(at)}`, {
            ...(at === 0 ? { origin: "erp" } : { partOf: `t${pad(at - 1)}` }),
          }),
          field(`t${pad(at)}.nr`, { key: true }),
        ]).flat(),
      ),
    );
    const last = factOf(result, `data:t${pad(length - 1)}`);
    expect(last.origin).toBe("element:erp");
    expect(last.keyFields).toHaveLength(1 + MAX_FACT_HEADERS);
    expect(last.header).toBe(`data:t${pad(length - 2)}`);
    expect(last.headersTruncated).toBe(true);
    expect(factOf(result, "data:t00000").keyFields).toEqual(["field:t00000.nr"]);
    // A chain within the bound inherits the whole grain, unmarked.
    const deep = factOf(result, `data:t${pad(MAX_FACT_HEADERS)}`);
    expect(deep.keyFields).toHaveLength(1 + MAX_FACT_HEADERS);
    expect(deep.keyFields).toContain("field:t00000.nr");
    expect(deep).not.toHaveProperty("headersTruncated");
    expect(factOf(result, `data:t${pad(MAX_FACT_HEADERS + 1)}`).headersTruncated).toBe(true);
    expect(result.facts.every((fact) => fact.origin === "element:erp")).toBe(true);
  });

  test("a partOf cycle: each record takes the nearest origin along it", () => {
    const result = semanticModel(
      model(
        system("a"),
        system("b"),
        transactionData("x", { partOf: "y" }),
        transactionData("y", { partOf: "z", origin: "a" }),
        transactionData("z", { partOf: "w" }),
        transactionData("w", { partOf: "y", origin: "b" }),
        transactionData("v", { partOf: "z" }),
        ...["v", "w", "x", "y", "z"].map((data) => field(`${data}.nr`, { key: true })),
      ),
    );
    expect(result.facts.map((fact) => [fact.fact, fact.origin])).toEqual([
      ["data:v", "element:b"],
      ["data:w", "element:b"],
      ["data:x", "element:a"],
      ["data:y", "element:a"],
      ["data:z", "element:b"],
    ]);
  });

  // A chain of formulas: each measure the next one plus one, the last one a sum over `t` with a
  // time field and a source column; once in key order, once against it.
  const formulas = (length: number, forwards: boolean) => {
    const id = (at: number) => `m${pad(forwards ? at : length - 1 - at)}`;
    return model(
      system("erp"),
      transactionData("t", { origin: "erp" }),
      field("t.datum", { type: "date" }),
      field("t.wert", { type: "amount" }),
      schema("s", { system: "erp" }),
      table("s.t", { holds: ["t"] }),
      column("s.t.wert", { maps: "t.wert" }),
      ...Array.from({ length }, (_, at) =>
        at === length - 1
          ? measure(id(at), {
              department: "controlling",
              from: "field:t.wert",
              aggregation: "sum",
              time: "t.datum",
            })
          : measure(id(at), {
              department: "controlling",
              formula: {
                operands: [{ measure: `measure:${id(at + 1)}` }, { number: "1" }],
                operators: ["+"],
              },
            }),
      ),
    );
  };

  test("a long formula chain: every measure reaches the fact, is timed and sourced", () => {
    const length = 10_000;
    for (const forwards of [true, false]) {
      const result = semanticModel(formulas(length, forwards));
      expect(result.measures.every((m) => m.facts.length === 1 && m.facts[0] === "data:t")).toBe(
        true,
      );
      expect(result.coverage.timed).toHaveLength(length);
      expect(result.physical.coverage.sourced).toHaveLength(length);
      // One list, shared by every measure of the chain: nothing copied per measure.
      const [first] = result.measures;
      expect(result.measures.every((m) => m.facts === first?.facts)).toBe(true);
    }
  });

  // A cumulative KPI: each measure the next one plus a KPI over a fact of its own, so the facts
  // accumulate down the chain.
  const cumulative = (length: number) =>
    model(
      ...Array.from({ length }, (_, at) => [
        transactionData(`t${pad(at)}`, { origin: "erp" }),
        field(`t${pad(at)}.wert`, { type: "amount" }),
        measure(`x${pad(at)}`, {
          department: "controlling",
          from: `field:t${pad(at)}.wert`,
          aggregation: "sum",
        }),
        measure(`m${pad(at)}`, {
          department: "controlling",
          formula:
            at === length - 1
              ? { operands: [{ measure: `measure:x${pad(at)}` }], operators: [] }
              : {
                  operands: [
                    { measure: `measure:m${pad(at + 1)}` },
                    { measure: `measure:x${pad(at)}` },
                  ],
                  operators: ["+"],
                },
        }),
      ]).flat(),
    );

  test("one cumulative KPI is one walk: work linear in the measures it reaches, not quadratic", () => {
    const length = 2_000;
    const m = cumulative(length);
    const top = m.elements["measure:m00000"];
    if (top?.kind !== "measure") throw new Error("no measure");
    const adds = vi.spyOn(Set.prototype, "add");
    const sorts = vi.spyOn(Array.prototype, "sort");
    let facts: readonly string[];
    let added: number;
    let sorted: number;
    try {
      facts = factsOfMeasures(m, [top]);
      added = adds.mock.calls.length;
      sorted = sorts.mock.calls.length;
    } finally {
      adds.mockRestore();
      sorts.mockRestore();
    }
    expect(facts).toHaveLength(length);
    // The measures reached (2 per step) and their facts, each added a few times at most: about
    // 5 × length; copying each intermediate list would be about length² / 2 = 2,000,000.
    expect(added).toBeGreaterThan(0);
    expect(added).toBeLessThanOrEqual(6 * length);
    expect(sorted).toBe(1);
    // The derived model still lists every measure's own accumulated facts.
    const all = semanticModel(m).measures;
    expect(all.find((x) => x.measure === "measure:m01990")?.facts).toHaveLength(10);
  });

  test("a formula cycle shares its facts, and is neither timed nor sourced", () => {
    const result = semanticModel(
      model(
        transactionData("t", { origin: "erp" }),
        field("t.datum", { type: "date" }),
        field("t.wert", { type: "amount" }),
        transactionData("u", { origin: "erp" }),
        field("u.wert", { type: "amount" }),
        measure("summe", {
          department: "controlling",
          from: "field:t.wert",
          aggregation: "sum",
          time: "t.datum",
        }),
        measure("anders", { department: "controlling", from: "field:u.wert", aggregation: "sum" }),
        measure("a", {
          department: "controlling",
          formula: {
            operands: [{ measure: "measure:b" }, { measure: "measure:summe" }],
            operators: ["+"],
          },
        }),
        measure("b", {
          department: "controlling",
          formula: {
            operands: [{ measure: "measure:a" }, { measure: "measure:anders" }],
            operators: ["+"],
          },
        }),
        measure("c", {
          department: "controlling",
          formula: { operands: [{ measure: "measure:a" }, { number: "2" }], operators: ["*"] },
        }),
      ),
    );
    const factsOf = (key: string) => result.measures.find((m) => m.measure === key)?.facts;
    expect(factsOf("measure:a")).toEqual(["data:t", "data:u"]);
    expect(factsOf("measure:b")).toEqual(["data:t", "data:u"]);
    expect(factsOf("measure:c")).toEqual(["data:t", "data:u"]);
    expect(result.coverage.timed).toEqual(["measure:summe"]);
  });
});
