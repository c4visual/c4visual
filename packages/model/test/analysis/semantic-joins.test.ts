import {
  type CompanyModel,
  type JoinPath,
  joinPaths,
  type ModelElement,
  type SqlDialect,
  trueLiteral,
} from "@c4visual/model";
import { describe, expect, test } from "vitest";
import {
  MAX_HEADER_DEPTH,
  MAX_HEADER_JOINS,
  MAX_JOIN_FACT_TABLES,
  MAX_JOIN_PATHS,
  MAX_JOIN_PATHS_PER_ROLE,
} from "../../src/analysis/semantic-joins";
import {
  column,
  container,
  field,
  masterData,
  measure,
  model,
  schema,
  system,
  table,
  transactionData,
} from "../builders";

// The physical join paths (spec 1.2, ADR-0042 §3–§6): invoices with lines in the ERP's
// database (source tables) and a warehouse in the BI system's database that loads them: a
// surrogate-keyed customer dimension (historized, joined by `references`), a business-keyed
// material dimension with a composite key and a validity interval, a customer group with only a
// current flag (a snowflake from the customer), a plant (org) dimension and a date dimension.
// Each model is built once for the file.
function invoiceElements(options: { readonly dialect?: SqlDialect } = {}): ModelElement[] {
  return [
    system("erp"),
    system("bi"),
    container("erp.db", { technology: "Microsoft SQL Server" }),
    container("bi.dwh", { technology: "Microsoft SQL Server" }),
    masterData("kunde", { leading: "erp" }),
    field("kunde.nummer", { key: true }),
    field("kunde.kundengruppe", { references: "kundengruppe" }),
    masterData("kundengruppe", { leading: "erp" }),
    field("kundengruppe.nummer", { key: true }),
    // A composite key: number and variant.
    masterData("material", { leading: "erp" }),
    field("material.nummer", { key: true }),
    field("material.variante", { key: true }),
    transactionData("rechnung", { origin: "erp" }),
    field("rechnung.nummer", { key: true }),
    field("rechnung.datum", { type: "date" }),
    field("rechnung.kunde", { references: "kunde" }),
    field("rechnung.werk", { type: "site" }),
    transactionData("rechnungsposition", { partOf: "rechnung" }),
    field("rechnungsposition.position", { key: true }),
    field("rechnungsposition.material", { references: "material" }),
    field("rechnungsposition.nettowert", { type: "amount" }),
    measure("nettoumsatz", {
      department: "controlling",
      from: "field:rechnungsposition.nettowert",
      aggregation: "sum",
      time: "rechnung.datum",
    }),
    // The ERP's source tables: a header, its lines (with only half of the material's key) and
    // the customers.
    schema("erp_dbo", { system: "erp.db" }),
    table("erp_dbo.kopf", { holds: ["rechnung"] }),
    column("erp_dbo.kopf.nummer", { name: "RECHNUNG_NR", key: true, maps: "rechnung.nummer" }),
    column("erp_dbo.kopf.datum", {
      name: "RECHNUNGSDATUM",
      datatype: "DATE",
      maps: "rechnung.datum",
    }),
    column("erp_dbo.kopf.kunde", { name: "KUNDEN_NR", maps: "rechnung.kunde" }),
    table("erp_dbo.pos", { holds: ["rechnungsposition"] }),
    column("erp_dbo.pos.rechnung", { name: "RECHNUNG_NR", key: true, maps: "rechnung.nummer" }),
    column("erp_dbo.pos.position", {
      name: "POS_NR",
      key: true,
      maps: "rechnungsposition.position",
    }),
    column("erp_dbo.pos.material", {
      name: "MATNR",
      maps: ["rechnungsposition.material", "material.nummer"],
    }),
    table("erp_dbo.kunde", { holds: ["kunde"] }),
    column("erp_dbo.kunde.nummer", { name: "KUNDEN_NR", key: true, maps: "kunde.nummer" }),
    table("erp_dbo.material", { holds: ["material"] }),
    column("erp_dbo.material.nummer", { name: "MATNR", key: true, maps: "material.nummer" }),
    column("erp_dbo.material.variante", { name: "VARIANTE", key: true, maps: "material.variante" }),
    // The warehouse.
    schema("bi_mart", {
      system: "bi.dwh",
      ...(options.dialect === undefined ? {} : { dialect: options.dialect }),
    }),
    table("bi_mart.fact_sales", {
      holds: ["rechnungsposition"],
      loadsFrom: ["erp_dbo.pos", "erp_dbo.kopf"],
    }),
    column("bi_mart.fact_sales.rechnung", {
      name: "INVOICE_NO",
      key: true,
      maps: "rechnung.nummer",
    }),
    column("bi_mart.fact_sales.position", {
      name: "LINE_NO",
      key: true,
      maps: "rechnungsposition.position",
    }),
    column("bi_mart.fact_sales.kunde_key", {
      name: "CUSTOMER_KEY",
      references: "bi_mart.dim_kunde.kunde_key",
      maps: "rechnung.kunde",
    }),
    // A business key beside the surrogate: the explicit `references` wins.
    column("bi_mart.fact_sales.kunde_nr", { name: "CUSTOMER_NO", maps: "rechnung.kunde" }),
    column("bi_mart.fact_sales.datum_key", {
      name: "DATE_KEY",
      references: "bi_mart.dim_datum.datum_key",
      maps: "rechnung.datum",
    }),
    column("bi_mart.fact_sales.datum", {
      name: "INVOICE_DATE",
      datatype: "DATE",
      maps: "rechnung.datum",
    }),
    column("bi_mart.fact_sales.material", {
      name: "MATERIAL_NO",
      maps: ["rechnungsposition.material", "material.nummer"],
    }),
    column("bi_mart.fact_sales.variante", {
      name: "MATERIAL_VARIANT",
      maps: ["rechnungsposition.material", "material.variante"],
    }),
    column("bi_mart.fact_sales.werk", { name: "PLANT", maps: "rechnung.werk" }),
    column("bi_mart.fact_sales.nettowert", {
      name: "NET_AMOUNT",
      maps: "rechnungsposition.nettowert",
    }),
    table("bi_mart.dim_kunde", { holds: ["kunde"], loadsFrom: ["erp_dbo.kunde"] }),
    column("bi_mart.dim_kunde.kunde_key", { name: "CUSTOMER_KEY", key: true, surrogate: true }),
    column("bi_mart.dim_kunde.nummer", { name: "CUSTOMER_NO", maps: "kunde.nummer" }),
    column("bi_mart.dim_kunde.gruppe", { name: "CUSTOMER_GROUP", maps: "kunde.kundengruppe" }),
    column("bi_mart.dim_kunde.ab", { name: "VALID_FROM", datatype: "DATE", history: "from" }),
    column("bi_mart.dim_kunde.bis", { name: "VALID_TO", datatype: "DATE", history: "to" }),
    table("bi_mart.dim_gruppe", { holds: ["kundengruppe"], loadsFrom: ["erp_dbo.kunde"] }),
    column("bi_mart.dim_gruppe.nummer", {
      name: "GROUP_NO",
      key: true,
      maps: "kundengruppe.nummer",
    }),
    column("bi_mart.dim_gruppe.aktuell", { name: "IS_CURRENT", history: "current" }),
    table("bi_mart.dim_material", { holds: ["material"], loadsFrom: ["erp_dbo.material"] }),
    column("bi_mart.dim_material.nummer", {
      name: "MATERIAL_NO",
      key: true,
      maps: "material.nummer",
    }),
    column("bi_mart.dim_material.variante", {
      name: "MATERIAL_VARIANT",
      key: true,
      maps: "material.variante",
    }),
    column("bi_mart.dim_material.ab", { name: "VALID_FROM", datatype: "DATE", history: "from" }),
    column("bi_mart.dim_material.bis", { name: "VALID_TO", datatype: "DATE", history: "to" }),
    table("bi_mart.dim_werk", { holdsOrg: ["site"] }),
    column("bi_mart.dim_werk.code", { name: "PLANT_CODE", key: true }),
    table("bi_mart.dim_datum", { kind: "date" }),
    column("bi_mart.dim_datum.datum_key", { name: "DATE_KEY", key: true, surrogate: true }),
    column("bi_mart.dim_datum.datum", { name: "CALENDAR_DATE", datatype: "DATE" }),
  ];
}

function invoices(options: { readonly dialect?: SqlDialect } = {}): CompanyModel {
  return model(...invoiceElements(options));
}

const tsql = joinPaths(invoices());

function joinOf(
  joins: readonly JoinPath[],
  factTable: string,
  role: readonly string[],
  target?: string,
): JoinPath {
  const keys = role.map((segment) => `field:${segment}`);
  const found = joins.filter(
    (join) =>
      join.factTable === `schema:${factTable}` &&
      join.role.join(" ") === keys.join(" ") &&
      (target === undefined || join.target === target),
  );
  if (found.length !== 1) throw new Error(`${found.length} joins for ${factTable} ${role}`);
  return found[0] as JoinPath;
}

const fragments = (join: JoinPath) => join.steps.map((step) => step.fragment);

describe("joinPaths: physical join paths per fact and role", () => {
  test("a references join to a surrogate: no validity condition, though the dimension has one", () => {
    const join = joinOf(tsql.joins, "bi_mart.fact_sales", ["rechnung.kunde"], "data:kunde");
    expect(join).toMatchObject({
      fact: "data:rechnungsposition",
      system: "element:bi",
      layer: "dwh",
      table: "schema:bi_mart.dim_kunde",
      derivable: true,
      missing: [],
      dialect: "tsql",
    });
    expect(join.steps).toStrictEqual([
      {
        kind: "references",
        from: "schema:bi_mart.fact_sales",
        fromAlias: "f",
        to: "schema:bi_mart.dim_kunde",
        alias: "d",
        pairs: [
          { from: "schema:bi_mart.fact_sales.kunde_key", to: "schema:bi_mart.dim_kunde.kunde_key" },
        ],
        fragment: "ON f.CUSTOMER_KEY = d.CUSTOMER_KEY",
      },
    ]);
  });

  test("a business-keyed composite key with the half-open, NULL-safe condition from the measure's time", () => {
    const join = joinOf(tsql.joins, "bi_mart.fact_sales", ["rechnungsposition.material"]);
    expect(join.derivable).toBe(true);
    expect(join.steps).toStrictEqual([
      {
        kind: "businessKey",
        from: "schema:bi_mart.fact_sales",
        fromAlias: "f",
        to: "schema:bi_mart.dim_material",
        alias: "d",
        pairs: [
          {
            from: "schema:bi_mart.fact_sales.material",
            to: "schema:bi_mart.dim_material.nummer",
            field: "field:material.nummer",
          },
          {
            from: "schema:bi_mart.fact_sales.variante",
            to: "schema:bi_mart.dim_material.variante",
            field: "field:material.variante",
          },
        ],
        // The fact date is INVOICE_DATE: it maps the measure's time without `references`
        // (DATE_KEY maps the same field and is left out).
        history: {
          kind: "validity",
          factDate: "schema:bi_mart.fact_sales.datum",
          factAlias: "f",
          from: "schema:bi_mart.dim_material.ab",
          to: "schema:bi_mart.dim_material.bis",
        },
        fragment:
          "ON f.MATERIAL_NO = d.MATERIAL_NO AND f.MATERIAL_VARIANT = d.MATERIAL_VARIANT" +
          " AND f.INVOICE_DATE >= d.VALID_FROM" +
          " AND (d.VALID_TO IS NULL OR f.INVOICE_DATE < d.VALID_TO)",
      },
    ]);
  });

  test("history current takes the dialect's true literal, through a snowflake from the customer", () => {
    const join = joinOf(tsql.joins, "bi_mart.fact_sales", ["rechnung.kunde", "kunde.kundengruppe"]);
    expect(join).toMatchObject({
      target: "data:kundengruppe",
      table: "schema:bi_mart.dim_gruppe",
      derivable: true,
    });
    expect(join.steps.map((s) => [s.kind, s.fromAlias, s.alias])).toEqual([
      ["references", "f", "d1"],
      ["businessKey", "d1", "d"],
    ]);
    expect(fragments(join)).toEqual([
      "ON f.CUSTOMER_KEY = d1.CUSTOMER_KEY",
      "ON d1.CUSTOMER_GROUP = d.GROUP_NO AND d.IS_CURRENT = 1",
    ]);
    const postgres = joinPaths(invoices({ dialect: "postgres" }));
    expect(
      fragments(
        joinOf(postgres.joins, "bi_mart.fact_sales", ["rechnung.kunde", "kunde.kundengruppe"]),
      ),
    ).toEqual([
      'ON f."CUSTOMER_KEY" = d1."CUSTOMER_KEY"',
      'ON d1."CUSTOMER_GROUP" = d."GROUP_NO" AND d."IS_CURRENT" = TRUE',
    ]);
    expect([trueLiteral("tsql"), trueLiteral("postgres"), trueLiteral(undefined)]).toEqual([
      "1",
      "TRUE",
      undefined,
    ]);
  });

  test("an org dimension joins the plant code; the date dimension by references from DATE_KEY", () => {
    const plant = joinOf(tsql.joins, "bi_mart.fact_sales", ["rechnung.werk"], "site");
    expect(plant.steps.map((s) => [s.kind, s.to, s.fragment])).toEqual([
      ["org", "schema:bi_mart.dim_werk", "ON f.PLANT = d.PLANT_CODE"],
    ]);
    const date = joinOf(tsql.joins, "bi_mart.fact_sales", ["rechnung.datum"], "date");
    expect(date.steps.map((s) => [s.kind, s.to, s.fragment])).toEqual([
      ["references", "schema:bi_mart.dim_datum", "ON f.DATE_KEY = d.DATE_KEY"],
    ]);
  });

  test("a date column joins the date dimension by value", () => {
    const result = joinPaths(
      model(
        ...invoiceElements(),
        schema("mart", { system: "bi.dwh" }),
        table("mart.fact", { holds: ["rechnung"], loadsFrom: ["erp_dbo.kopf"] }),
        column("mart.fact.datum", {
          name: "INVOICE_DATE",
          datatype: "DATE",
          maps: "rechnung.datum",
        }),
      ),
    );
    const join = joinOf(result.joins, "mart.fact", ["rechnung.datum"], "date");
    expect(join.steps.map((s) => [s.kind, s.to, s.fragment])).toEqual([
      ["date", "schema:bi_mart.dim_datum", "ON f.INVOICE_DATE = d.CALENDAR_DATE"],
    ]);
  });

  test("a line's table joins its header on the header's key, and the header's roles through it", () => {
    expect(tsql.headerJoins).toStrictEqual([
      {
        fact: "data:rechnungsposition",
        header: "data:rechnung",
        factTable: "schema:erp_dbo.pos",
        headerTable: "schema:erp_dbo.kopf",
        system: "element:erp",
        layer: "source",
        step: {
          kind: "header",
          from: "schema:erp_dbo.pos",
          fromAlias: "f",
          to: "schema:erp_dbo.kopf",
          alias: "h",
          pairs: [
            {
              from: "schema:erp_dbo.pos.rechnung",
              to: "schema:erp_dbo.kopf.nummer",
              field: "field:rechnung.nummer",
            },
          ],
          fragment: "ON f.RECHNUNG_NR = h.RECHNUNG_NR",
        },
        derivable: true,
        missing: [],
        dialect: "tsql",
      },
    ]);
    // In the ERP the customer is reached from the line through the header table.
    const join = joinOf(tsql.joins, "erp_dbo.pos", ["rechnung.kunde"]);
    expect(join).toMatchObject({ layer: "source", table: "schema:erp_dbo.kunde", derivable: true });
    expect(join.steps.map((s) => [s.kind, s.fromAlias, s.alias, s.fragment])).toEqual([
      ["header", "f", "h", "ON f.RECHNUNG_NR = h.RECHNUNG_NR"],
      ["businessKey", "h", "d", "ON h.KUNDEN_NR = d.KUNDEN_NR"],
    ]);
  });

  test("a missing pair is not derivable: reported, never guessed", () => {
    // The ERP's line carries only the material number, not its variant.
    const join = joinOf(tsql.joins, "erp_dbo.pos", ["rechnungsposition.material"]);
    expect(join).toMatchObject({
      table: "schema:erp_dbo.material",
      derivable: false,
      blocked: "missingPair",
      missing: ["field:material.variante"],
    });
    expect(join.steps).toStrictEqual([
      {
        kind: "businessKey",
        from: "schema:erp_dbo.pos",
        fromAlias: "f",
        to: "schema:erp_dbo.material",
        alias: "d",
        pairs: [
          {
            from: "schema:erp_dbo.pos.material",
            to: "schema:erp_dbo.material.nummer",
            field: "field:material.nummer",
          },
        ],
      },
    ]);
    // Joins stay in their layer: the ERP has no plant table, the source tables no group table.
    expect(joinOf(tsql.joins, "erp_dbo.pos", ["rechnung.werk"])).toMatchObject({
      derivable: false,
      blocked: "noDimensionTable",
      steps: [],
    });
  });

  test("a validity condition without a fact date is not derivable", () => {
    // A second measure over the lines with another time field: the fact date is ambiguous.
    const ambiguous = joinPaths(
      model(
        ...invoiceElements(),
        field("rechnung.lieferdatum", { type: "date" }),
        measure("menge", {
          department: "controlling",
          from: "field:rechnungsposition.nettowert",
          aggregation: "sum",
          time: "rechnung.lieferdatum",
        }),
      ),
    );
    expect(
      joinOf(ambiguous.joins, "bi_mart.fact_sales", ["rechnungsposition.material"]),
    ).toMatchObject({ derivable: false, blocked: "factDate", missing: [] });
    // The surrogate-keyed join needs no fact date.
    expect(
      joinOf(ambiguous.joins, "bi_mart.fact_sales", ["rechnung.kunde"], "data:kunde").derivable,
    ).toBe(true);
  });

  test("quoting follows the dialect's folded case; no SQL text without a dialect", () => {
    // A plant table with a lower-case code column beside the fact's upper-case PLANT.
    const plants = (dialect?: SqlDialect) =>
      joinPaths(
        model(
          ...invoiceElements(),
          schema("org", {
            system: dialect === undefined ? "bi" : "bi.dwh",
            ...(dialect ? { dialect } : {}),
          }),
          table("org.fact", { holds: ["rechnung"], loadsFrom: ["erp_dbo.kopf"] }),
          column("org.fact.werk", { name: "PLANT", maps: "rechnung.werk" }),
          table("org.werk", { holdsOrg: ["site"] }),
          column("org.werk.code", { name: "plant_code", key: true }),
        ),
      ).joins.find(
        (join) => join.factTable === "schema:org.fact" && join.table === "schema:org.werk",
      );
    // SQL Server compares case-insensitively: both plain. PostgreSQL folds plain names to lower
    // case, so the upper-case name is quoted; Oracle folds to upper case, so the lower-case one is.
    expect(plants("tsql")?.steps[0]?.fragment).toBe("ON f.PLANT = d.plant_code");
    expect(plants("postgres")?.steps[0]?.fragment).toBe('ON f."PLANT" = d.plant_code');
    expect(plants("oracle")?.steps[0]?.fragment).toBe('ON f.PLANT = d."plant_code"');
    // A schema on a system (no container) and without `dialect` has no dialect: the structured
    // pairs only, no SQL text (C4V-SRC-020).
    const none = plants();
    expect(none).toMatchObject({ derivable: true, table: "schema:org.werk" });
    expect(none?.dialect).toBeUndefined();
    expect(none?.steps).toStrictEqual([
      {
        kind: "org",
        from: "schema:org.fact",
        fromAlias: "f",
        to: "schema:org.werk",
        alias: "d",
        pairs: [{ from: "schema:org.fact.werk", to: "schema:org.werk.code" }],
      },
    ]);
  });
});

describe("joinPaths: queries, determinism and limits", () => {
  test("a query narrows to a fact, a target, a role and a system (a container counts as its system)", () => {
    const model = invoices();
    const erp = joinPaths(model, { fact: "data:rechnungsposition", system: "element:erp.db" });
    expect(new Set(erp.joins.map((join) => join.factTable))).toEqual(
      new Set(["schema:erp_dbo.pos"]),
    );
    expect(erp.headerJoins).toHaveLength(1);
    const material = joinPaths(model, {
      target: "data:material",
      role: ["field:rechnungsposition.material"],
    });
    expect(material.joins.map((join) => [join.factTable, join.derivable])).toEqual([
      ["schema:bi_mart.fact_sales", true],
      ["schema:erp_dbo.pos", false],
    ]);
    // Computed once per model.
    expect(joinPaths(model)).toBe(joinPaths(model));
  });

  test("sorted, plain JSON and the same for a reordered model", () => {
    const reordered = joinPaths(model(...invoiceElements().reverse()));
    expect(reordered.joins).toStrictEqual(tsql.joins);
    expect(reordered.headerJoins).toStrictEqual(tsql.headerJoins);
    expect(JSON.parse(JSON.stringify(tsql.joins))).toStrictEqual(tsql.joins);
    const order = tsql.joins.map((join) => `${join.fact} ${join.factTable}`);
    expect(order).toEqual([...order].sort());
  });

  test("incomplete validity columns and an org table without a code column are not derivable", () => {
    const result = joinPaths(
      model(
        ...invoiceElements().filter(
          (element) =>
            element.key !== "schema:bi_mart.dim_material.bis" &&
            element.key !== "schema:bi_mart.dim_werk.code",
        ),
        column("bi_mart.dim_werk.code", { name: "PLANT_CODE", key: true, maps: "rechnung.werk" }),
      ),
    );
    expect(
      joinOf(result.joins, "bi_mart.fact_sales", ["rechnungsposition.material"]),
    ).toMatchObject({ derivable: false, blocked: "history" });
    expect(joinOf(result.joins, "bi_mart.fact_sales", ["rechnung.werk"], "site")).toMatchObject({
      derivable: false,
      blocked: "noKey",
    });
  });

  test("a historized org table joined by its code gets the validity condition", () => {
    const result = joinPaths(
      model(
        ...invoiceElements(),
        column("bi_mart.dim_werk.ab", { name: "VALID_FROM", datatype: "DATE", history: "from" }),
        column("bi_mart.dim_werk.bis", { name: "VALID_TO", datatype: "DATE", history: "to" }),
      ),
    );
    const plant = joinOf(result.joins, "bi_mart.fact_sales", ["rechnung.werk"], "site");
    expect(plant.derivable).toBe(true);
    expect(plant.steps[0]?.history).toBeDefined();
  });

  const pad = (at: number) => String(at).padStart(3, "0");

  test("at most MAX_JOIN_FACT_TABLES tables per fact, MAX_JOIN_PATHS_PER_ROLE paths per role", () => {
    const result = joinPaths(
      model(
        system("erp"),
        masterData("kunde"),
        field("kunde.nummer", { key: true }),
        transactionData("t", { origin: "erp" }),
        field("t.kunde", { references: "kunde" }),
        schema("s", { system: "erp" }),
        ...Array.from({ length: MAX_JOIN_FACT_TABLES + 3 }, (_, at) => [
          table(`s.f${pad(at)}`, { holds: ["t"] }),
          column(`s.f${pad(at)}.kunde`, { maps: "t.kunde" }),
        ]).flat(),
        ...Array.from({ length: MAX_JOIN_PATHS_PER_ROLE + 4 }, (_, at) => [
          table(`s.k${pad(at)}`, { holds: ["kunde"] }),
          column(`s.k${pad(at)}.nummer`, { key: true, maps: "kunde.nummer" }),
        ]).flat(),
      ),
    );
    const tables = new Set(result.joins.map((join) => join.factTable));
    expect(tables.size).toBe(MAX_JOIN_FACT_TABLES);
    expect(result.joins.filter((join) => join.factTable === "schema:s.f000")).toHaveLength(
      MAX_JOIN_PATHS_PER_ROLE,
    );
    expect(result.joins.every((join) => join.derivable)).toBe(true);
  });

  test("at most MAX_JOIN_PATHS paths in a model", () => {
    // 64 fact tables × 16 customer tables × 10 roles: more than the cap.
    const roles = 10;
    const result = joinPaths(
      model(
        system("erp"),
        masterData("kunde"),
        field("kunde.nummer", { key: true }),
        transactionData("t", { origin: "erp" }),
        ...Array.from({ length: roles }, (_, at) => field(`t.k${at}`, { references: "kunde" })),
        schema("s", { system: "erp" }),
        ...Array.from({ length: MAX_JOIN_FACT_TABLES }, (_, at) => [
          table(`s.f${pad(at)}`, { holds: ["t"] }),
          ...Array.from({ length: roles }, (_, role) =>
            column(`s.f${pad(at)}.k${role}`, { maps: `t.k${role}` }),
          ),
        ]).flat(),
        ...Array.from({ length: MAX_JOIN_PATHS_PER_ROLE }, (_, at) => [
          table(`s.k${pad(at)}`, { holds: ["kunde"] }),
          column(`s.k${pad(at)}.nummer`, { key: true, maps: "kunde.nummer" }),
        ]).flat(),
      ),
    );
    expect(MAX_JOIN_FACT_TABLES * MAX_JOIN_PATHS_PER_ROLE * roles).toBeGreaterThan(MAX_JOIN_PATHS);
    expect(result.joins).toHaveLength(MAX_JOIN_PATHS);
  });

  test("a long partOf chain: header joins reach MAX_HEADER_DEPTH headers and stop at MAX_HEADER_JOINS", () => {
    const objects = 20;
    const copies = 16;
    const result = joinPaths(
      model(
        system("erp"),
        masterData("kunde"),
        field("kunde.nummer", { key: true }),
        schema("s", { system: "erp" }),
        ...Array.from({ length: objects }, (_, at) => [
          transactionData(`t${pad(at)}`, {
            origin: "erp",
            ...(at === 0 ? {} : { partOf: `t${pad(at - 1)}` }),
          }),
          field(`t${pad(at)}.nr`, { key: true }),
          field(`t${pad(at)}.wert`, { type: "amount" }),
          measure(`m${pad(at)}`, {
            department: "controlling",
            from: `field:t${pad(at)}.wert`,
            aggregation: "sum",
          }),
          ...Array.from({ length: copies }, (_, copy) => [
            table(`s.t${pad(at)}c${pad(copy)}`, { holds: [`t${pad(at)}`] }),
            column(`s.t${pad(at)}c${pad(copy)}.nr`, { key: true, maps: `t${pad(at)}.nr` }),
          ]).flat(),
        ]).flat(),
      ),
    );
    // A fact reaches its nearest MAX_HEADER_DEPTH headers; the total cap stops the later facts.
    const deep = result.headerJoins.filter(
      (join) => join.fact === `data:t${pad(MAX_HEADER_DEPTH + 1)}`,
    );
    expect(new Set(deep.map((join) => join.header)).size).toBe(MAX_HEADER_DEPTH);
    expect(result.headerJoins).toHaveLength(MAX_HEADER_JOINS);
  });

  test("a date column joins the date dimension by value, a DATE_KEY without references does not", () => {
    const base = (withDate: boolean) =>
      joinPaths(
        model(
          system("erp"),
          transactionData("t", { origin: "erp" }),
          field("t.nr", { key: true }),
          field("t.datum", { type: "date" }),
          field("t.wert", { type: "amount" }),
          measure("umsatz", {
            department: "controlling",
            from: "field:t.wert",
            aggregation: "sum",
            time: "t.datum",
          }),
          schema("s", { system: "erp" }),
          table("s.f", { holds: ["t"] }),
          column("s.f.nr", { name: "NR", key: true, maps: "t.nr" }),
          column("s.f.a", { name: "DATE_KEY", datatype: "INT", maps: "t.datum" }),
          ...(withDate
            ? [column("s.f.z", { name: "T_DATE", datatype: "DATE", maps: "t.datum" })]
            : []),
          table("s.d", { kind: "date" }),
          column("s.d.d", { name: "CALENDAR_DATE", datatype: "DATE", key: true }),
        ),
      ).joins.filter((join) => join.target === "date");
    expect(base(false)).toMatchObject([{ derivable: false, blocked: "missingPair" }]);
    const dated = base(true);
    expect(dated).toHaveLength(1);
    expect(dated[0]?.derivable).toBe(true);
    expect(JSON.stringify(dated[0]?.steps[0]?.pairs)).toContain("s.f.z");
  });
});

describe("joinPaths: org codes and days, never a surrogate or a timestamp", () => {
  test("beside a surrogate key the org dimension joins its plain key column, never the surrogate", () => {
    const elements = invoiceElements().filter(
      (element) => element.key !== "schema:bi_mart.dim_werk.code",
    );
    const surrogate = column("bi_mart.dim_werk.sk", {
      name: "PLANT_KEY",
      key: true,
      surrogate: true,
    });
    const withCode = joinPaths(
      model(
        ...elements,
        surrogate,
        column("bi_mart.dim_werk.code", { name: "PLANT_CODE", key: true, datatype: "NCHAR(4)" }),
      ),
    );
    const plant = joinOf(withCode.joins, "bi_mart.fact_sales", ["rechnung.werk"], "site");
    expect(plant.steps.map((s) => [s.kind, s.fragment])).toEqual([
      ["org", "ON f.PLANT = d.PLANT_CODE"],
    ]);
    // A code column that is no key is never picked by elimination: not derivable.
    for (const extra of [[], [column("bi_mart.dim_werk.code", { name: "PLANT_CODE" })]]) {
      const result = joinPaths(model(...elements, surrogate, ...extra));
      expect(joinOf(result.joins, "bi_mart.fact_sales", ["rechnung.werk"], "site")).toMatchObject({
        derivable: false,
        blocked: "noKey",
      });
    }
  });

  test("a mixed dimension's mapped customer key does not keep its plant key from being the code", () => {
    const mixed = joinPaths(
      model(
        ...invoiceElements().filter(
          (element) =>
            element.key !== "schema:bi_mart.dim_werk" &&
            element.key !== "schema:bi_mart.dim_werk.code",
        ),
        table("bi_mart.dim_werk", { holds: ["kunde"], holdsOrg: ["site"] }),
        column("bi_mart.dim_werk.sk", { name: "SK", key: true, surrogate: true }),
        column("bi_mart.dim_werk.kunde", { name: "CUSTOMER_NO", key: true, maps: "kunde.nummer" }),
        column("bi_mart.dim_werk.code", { name: "PLANT_CODE", key: true }),
      ),
    );
    const plant = joinOf(mixed.joins, "bi_mart.fact_sales", ["rechnung.werk"], "site");
    expect(plant.derivable).toBe(true);
    expect(plant.steps.map((s) => [s.kind, s.fragment])).toEqual([
      ["org", "ON f.PLANT = d.PLANT_CODE"],
    ]);
  });

  test("per role the join names its own column: a KPI's customer role and its site on one table", () => {
    // A table holding both customers and sites: the customer role joins on the customer key, the
    // site role on the plant code (a consumer such as the lineage diagram asks per role).
    const m = model(
      system("bi"),
      masterData("kunde", { leading: "bi" }),
      field("kunde.nummer", { key: true }),
      transactionData("rechnung", { origin: "bi" }),
      field("rechnung.nummer", { key: true }),
      field("rechnung.kunde", { references: "kunde" }),
      field("rechnung.werk", { type: "site" }),
      schema("s", { system: "bi", dialect: "tsql" }),
      table("s.quelle", {}),
      table("s.fakt", { holds: ["rechnung"], loadsFrom: ["s.quelle"] }),
      column("s.fakt.nr", { name: "NR", key: true, maps: "rechnung.nummer" }),
      column("s.fakt.kunde", { name: "CUSTOMER_KEY", maps: "rechnung.kunde" }),
      column("s.fakt.werk", { name: "PLANT", maps: "rechnung.werk" }),
      table("s.dim", { holds: ["kunde"], holdsOrg: ["site"], loadsFrom: ["s.quelle"] }),
      column("s.dim.sk", { name: "SK", key: true, surrogate: true }),
      column("s.dim.kunde", { name: "CUSTOMER_KEY", key: true, maps: "kunde.nummer" }),
      column("s.dim.werk", { name: "PLANT_CODE", key: true }),
    );
    const joinFor = (role: string) => {
      const [join, ...rest] = joinPaths(m, {
        fact: "data:rechnung",
        role: [`field:${role}`],
      }).joins.filter((j) => j.factTable === "schema:s.fakt");
      expect(rest).toEqual([]);
      return join;
    };
    expect(joinFor("rechnung.kunde")?.steps.map((s) => [s.kind, s.to, s.pairs])).toEqual([
      [
        "businessKey",
        "schema:s.dim",
        [{ from: "schema:s.fakt.kunde", to: "schema:s.dim.kunde", field: "field:kunde.nummer" }],
      ],
    ]);
    expect(joinFor("rechnung.werk")?.steps.map((s) => [s.kind, s.to, s.pairs])).toEqual([
      ["org", "schema:s.dim", [{ from: "schema:s.fakt.werk", to: "schema:s.dim.werk" }]],
    ]);
  });

  const timed = (fieldType: "date" | "datetime", datatype?: string, dialect?: SqlDialect) =>
    joinPaths(
      model(
        system("erp"),
        transactionData("t", { origin: "erp" }),
        field("t.nr", { key: true }),
        field("t.zeit", { type: fieldType }),
        schema("s", { system: "erp", ...(dialect === undefined ? {} : { dialect }) }),
        table("s.f", { holds: ["t"] }),
        column("s.f.nr", { name: "NR", key: true, maps: "t.nr" }),
        column("s.f.zeit", {
          name: "CREATED_AT",
          ...(datatype === undefined ? {} : { datatype }),
          maps: "t.zeit",
        }),
        table("s.d", { kind: "date" }),
        column("s.d.d", { name: "CALENDAR_DATE", datatype: "DATE", key: true }),
      ),
    ).joins.filter((join) => join.target === "date");

  test("a datetime or timestamp column never joins the date dimension by value", () => {
    for (const [type, datatype, dialect] of [
      ["datetime", "DATETIME2", "tsql"],
      ["datetime", "TIMESTAMP", "postgres"],
      ["date", "TIMESTAMP_NTZ", "snowflake"],
      ["datetime", undefined, "tsql"],
      ["datetime", "DATE", "oracle"],
    ] as const) {
      expect(timed(type, datatype, dialect)).toMatchObject([
        { derivable: false, blocked: "missingPair", missing: ["field:t.zeit"] },
      ]);
    }
  });

  test("a column holding days joins the date dimension by value", () => {
    for (const [type, datatype, dialect] of [
      ["date", "DATE", "tsql"],
      ["datetime", "date", "postgres"],
      ["date", undefined, "tsql"],
      ["date", "DATE", "oracle"],
    ] as const) {
      const [join, ...rest] = timed(type, datatype, dialect);
      expect(rest).toEqual([]);
      expect(join?.derivable).toBe(true);
      expect(join?.steps.map((s) => [s.kind, s.pairs])).toEqual([
        ["date", [{ from: "schema:s.f.zeit", to: "schema:s.d.d" }]],
      ]);
    }
  });
});
