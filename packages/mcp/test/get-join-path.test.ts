import { GetJoinPathOutputSchema } from "@c4visual/mcp";
import { joinPaths } from "@c4visual/model";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { compiledExample, compiledModel, connect, exampleContext } from "./helpers";

// get_join_path (ADR-0013 update 2026-11-29, ADR-0042 §3–§6): the physical joins
// of a fact per role and system, `joinPaths` of @c4visual/model. The example is compiled once for
// the file before the first test: no test gets a higher timeout.

// A CRM without a container, so its schema has no dialect (C4V-SRC-020): pairs, no SQL text.
const CRM = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/systems.c4v", 'system crm "CRM" {\n  category crm\n}\n'],
  [
    "catalog/data.c4v",
    [
      'masterData kunde "Kunde" {',
      "  leading crm",
      '  field nummer "Kundennummer" { key }',
      "}",
      'transactionData besuch "Kundenbesuch" {',
      "  origin crm",
      '  field nummer "Besuchsnummer" { key }',
      '  field kunde "Kunde" { references kunde }',
      '  field datum "Besuchsdatum" { type date }',
      "}",
      "",
    ].join("\n"),
  ],
  [
    "catalog/schemas/crm.c4v",
    [
      'schema crm_dbo "dbo" {',
      "  system crm",
      '  table konto "ACCOUNT" {',
      "    holds kunde",
      '    column nummer "ACCOUNT_NO" { key  maps kunde.nummer }',
      "  }",
      '  table besuch "VISIT" {',
      "    holds besuch",
      '    column nummer "VISIT_NO" { key  maps besuch.nummer }',
      '    column kunde "ACCOUNT_NO" { maps besuch.kunde }',
      '    column datum "VISIT_DATE" { datatype "DATE"  maps besuch.datum }',
      "  }",
      "}",
      "",
    ].join("\n"),
  ],
]);

beforeAll(async () => {
  await Promise.all([compiledExample(), compiledModel(CRM)]);
});

const session = await connect();
afterAll(() => session.close());

/** Every page of `get_join_path` for `args`, checked against the public schema. */
async function allJoins(args: Record<string, unknown>) {
  const first = GetJoinPathOutputSchema.parse(
    (await session.call("get_join_path", { ...args, limit: 50 })).json,
  );
  expect(first.nextCursor).toBeUndefined();
  return first;
}

describe("get_join_path", () => {
  test("every golden fact × role in the ERP's source tables and the DWH: the ON fragment where derivable, else why not", async () => {
    const { model } = await compiledExample();
    for (const fact of ["data:rechnung", "data:rechnungsposition"]) {
      const json = await allJoins({ fact });
      const expected = joinPaths(model, { fact: fact as `data:${string}` }).joins;
      expect(json.total, fact).toBe(expected.length);
      expect(json.joins.map((join) => [join.factTable, join.role, join.table])).toEqual(
        expected.map((join) => [join.factTable, join.role, join.table]),
      );
      for (const join of json.joins) {
        expect(join.system).toBe("element:erp");
        expect(join.dialect).toBe("tsql");
        if (join.derivable) {
          // Every step of a derivable path in a schema with a dialect has its SQL text.
          expect(join.blocked).toBeUndefined();
          for (const step of join.steps) expect(step.fragment).toMatch(/^ON /);
        } else {
          expect(join.blocked).toBeDefined();
          for (const step of join.steps) expect(step.fragment).toBeUndefined();
        }
      }
    }
    const json = await allJoins({ fact: "rechnungsposition" });
    const of = (table: string, role: string) =>
      json.joins.find(
        (join) => join.factTable === `schema:${table}` && join.role.join(" ") === `field:${role}`,
      );
    // The DWH: the customer and the date through their surrogates, no validity condition.
    expect(of("erp_report.umsatz", "rechnung.kunde")).toEqual({
      role: ["field:rechnung.kunde"],
      dimension: "data:kunde",
      factTable: "schema:erp_report.umsatz",
      system: "element:erp",
      layer: "dwh",
      table: "schema:erp_report.dim_kunde",
      derivable: true,
      dialect: "tsql",
      steps: [
        {
          kind: "references",
          from: "schema:erp_report.umsatz",
          fromAlias: "f",
          to: "schema:erp_report.dim_kunde",
          alias: "d",
          pairs: [
            {
              from: "schema:erp_report.umsatz.kunde_key",
              to: "schema:erp_report.dim_kunde.kunde_key",
            },
          ],
          fragment: "ON f.KUNDE_KEY = d.KUNDE_KEY",
        },
      ],
    });
    expect(of("erp_report.umsatz", "rechnung.datum")).toMatchObject({
      dimension: "date",
      table: "schema:erp_report.dim_datum",
      derivable: true,
      steps: [{ kind: "references", fragment: "ON f.DATUM_KEY = d.DATUM_KEY" }],
    });
    // The source: the plant through the header is not derivable (no column for the Lieferwerk),
    // never guessed; the warehouse has no plant table.
    expect(of("erp_dbo.rechnungsposition", "rechnung.werk")).toMatchObject({
      layer: "source",
      table: "schema:erp_dbo.werk",
      blocked: "missingPair",
      missing: ["field:rechnung.werk"],
      steps: [
        { kind: "header", alias: "h" },
        { kind: "org", fromAlias: "h" },
      ],
    });
    expect(of("erp_report.umsatz", "rechnung.werk")).toMatchObject({
      blocked: "noDimensionTable",
      steps: [],
    });
    // The line's source table joins its header on the invoice number.
    expect(json.headerJoins).toEqual([
      {
        header: "data:rechnung",
        factTable: "schema:erp_dbo.rechnungsposition",
        headerTable: "schema:erp_dbo.rechnungskopf",
        system: "element:erp",
        layer: "source",
        derivable: true,
        dialect: "tsql",
        step: {
          kind: "header",
          from: "schema:erp_dbo.rechnungsposition",
          fromAlias: "f",
          to: "schema:erp_dbo.rechnungskopf",
          alias: "h",
          pairs: [
            {
              from: "schema:erp_dbo.rechnungsposition.rechnung",
              to: "schema:erp_dbo.rechnungskopf.nummer",
              field: "field:rechnung.nummer",
            },
          ],
          fragment: "ON f.RECHNUNG_NR = h.RECHNUNG_NR",
        },
      },
      // UMSATZ_TAG holds the invoice but keeps no invoice number (C4V-SRC-007): no pair.
      {
        header: "data:rechnung",
        factTable: "schema:erp_report.umsatz",
        headerTable: "schema:erp_report.umsatz_tag",
        system: "element:erp",
        layer: "dwh",
        blocked: "missingPair",
        missing: ["field:rechnung.nummer"],
        dialect: "tsql",
        step: {
          kind: "header",
          from: "schema:erp_report.umsatz",
          fromAlias: "f",
          to: "schema:erp_report.umsatz_tag",
          alias: "h",
          pairs: [],
        },
      },
    ]);
    // The tables with their qualified names for FROM and JOIN, and the columns' physical names.
    expect(json.tables).toContainEqual({
      table: "schema:erp_report.umsatz",
      physicalName: "ERPDB.report.UMSATZ",
      sql: "ERPDB.report.UMSATZ",
    });
    expect(json.names).toMatchObject({
      "schema:erp_report.umsatz.kunde_key": "KUNDE_KEY",
      "data:kunde": "Kundenstamm",
      "field:rechnung.kunde": "Rechnungsempfänger",
    });
  });

  test("narrowed by role, dimension and system; a role or dimension the fact lacks is not_found", async () => {
    const byRole = await allJoins({ fact: "rechnungsposition", role: ["rechnung.kunde"] });
    expect(byRole.joins.map((join) => [join.factTable, join.layer])).toEqual([
      ["schema:erp_dbo.rechnungsposition", "source"],
      ["schema:erp_report.umsatz", "dwh"],
    ]);
    const byDimension = await allJoins({ fact: "rechnungsposition", dimension: "date" });
    expect(byDimension.joins.map((join) => join.dimension)).toEqual(["date"]);
    const site = await allJoins({ fact: "rechnungsposition", dimension: "site" });
    expect(site.joins).toHaveLength(2);
    const bySystem = await allJoins({ fact: "rechnungsposition", system: "erp.db" });
    expect(bySystem.total).toBe((await allJoins({ fact: "rechnungsposition" })).total);
    const elsewhere = await allJoins({ fact: "rechnungsposition", system: "crm" });
    expect(elsewhere).toMatchObject({ total: 0, joins: [], tables: [] });
    expect(elsewhere).not.toHaveProperty("headerJoins");

    const notARole = await session.call("get_join_path", {
      fact: "rechnungsposition",
      role: ["kunde.branche"],
    });
    expect(notARole.json.error).toEqual({
      code: "not_found",
      message:
        'field:kunde.branche is no role of "data:rechnungsposition": call get_fact for its roles (dimensions[].roles) and date fields (timeRoles).',
    });
    const notADimension = await session.call("get_join_path", {
      fact: "rechnungsposition",
      dimension: "lieferant",
    });
    expect(notADimension.json.error.code).toBe("not_found");
    expect(notADimension.json.error.message).toMatch(/reaches "data:lieferant"/);
    const german = await connect(exampleContext({ locale: "de" }));
    const localized = await german.call("get_join_path", {
      fact: "rechnungsposition",
      dimension: "lieferant",
    });
    await german.close();
    expect(localized.json.error.message).toBe(
      "Keine Rolle von „data:rechnungsposition“ erreicht „data:lieferant“: get_fact nennt ihre Dimensionen.",
    );
    expect((await session.call("get_join_path", { fact: "angebot" })).json.error.code).toBe(
      "not_found",
    );
    expect((await session.call("get_join_path", { fact: "kunde" })).json.error.code).toBe(
      "wrong_kind",
    );
  });

  test("pages the joins; the header joins come with the first page", async () => {
    const first = await session.call("get_join_path", { fact: "rechnungsposition", limit: 2 });
    expect(first.json.joins).toHaveLength(2);
    expect(first.json.headerJoins).toHaveLength(2);
    const second = await session.call("get_join_path", {
      fact: "rechnungsposition",
      limit: 2,
      cursor: first.json.nextCursor,
    });
    expect(second.json.joins).toHaveLength(2);
    expect(second.json).not.toHaveProperty("headerJoins");
    expect(second.json.joins[0]).not.toEqual(first.json.joins[0]);
  });

  test("a schema without a dialect: the column pairs, no SQL text (C4V-SRC-020)", async () => {
    const crm = await connect(exampleContext({ model: CRM }));
    const outcome = await crm.call("get_join_path", { fact: "besuch" });
    await crm.close();
    expect(outcome.isError, outcome.text).toBe(false);
    const json = GetJoinPathOutputSchema.parse(outcome.json);
    expect(json.joins).toEqual([
      {
        role: ["field:besuch.kunde"],
        dimension: "data:kunde",
        factTable: "schema:crm_dbo.besuch",
        system: "element:crm",
        layer: "source",
        table: "schema:crm_dbo.konto",
        derivable: true,
        steps: [
          {
            kind: "businessKey",
            from: "schema:crm_dbo.besuch",
            fromAlias: "f",
            to: "schema:crm_dbo.konto",
            alias: "d",
            pairs: [
              {
                from: "schema:crm_dbo.besuch.kunde",
                to: "schema:crm_dbo.konto.nummer",
                field: "field:kunde.nummer",
              },
            ],
          },
        ],
      },
    ]);
    expect(json.tables).toEqual([
      { table: "schema:crm_dbo.besuch", physicalName: "dbo.VISIT" },
      { table: "schema:crm_dbo.konto", physicalName: "dbo.ACCOUNT" },
    ]);
    expect(outcome.text).not.toMatch(/"ON |"sql"|"dialect"/);
    expect(json.names["schema:crm_dbo.besuch.kunde"]).toBe("ACCOUNT_NO");
  });
});
