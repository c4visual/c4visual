import {
  type ContextPack,
  type ContextPackChunk,
  contextPack,
  contextPackChunk,
  contextPackChunkJson,
  contextPackJson,
  MAX_PHYSICAL_COLUMNS,
  MAX_PHYSICAL_JOINS,
  MAX_PHYSICAL_MEASURES,
  MAX_PHYSICAL_TABLES,
  type PhysicalData,
  type PhysicalTableData,
  physicalChunkId,
} from "@c4visual/context-pack";
import { compile } from "@c4visual/engine";
import { locales } from "@c4visual/i18n";
import { type CompanyModel, type JoinStep, joinPaths } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { compiledExample } from "./helpers";

// The physical chunks of the context pack (ADR-0013 update 2026-11-29): one chunk per fact and
// system with the dialect-quoted FROM,
// one JOIN line per role from the model's join paths, the columns, the date columns and the KPIs'
// SQL, or the column pairs without a dialect. Byte-identical per commit and locale, bounded by the
// caps. Every workspace is compiled once for the file, in `beforeAll`.

const COMMIT = "0123456789abcdef0123456789abcdef01234567";

// A PostgreSQL warehouse beside a shop without a database container (no dialect): orders with a
// customer whose key is composite (client and number), historized in the warehouse by a validity
// interval, a KPI with a filter through the customer and one on the order itself, a record count,
// and names PostgreSQL must quote.
const FIXTURE = new Map([
  [
    "c4visual.json",
    '{ "dslVersion": "0", "defaultLocale": "de", "currency": "CHF", "fiscalYearStart": 4 }\n',
  ],
  [
    "catalog/systems.c4v",
    `system bi "Data Warehouse" {
  container dwh "DWH-Datenbank" { technology "PostgreSQL 16" }
}
system shop "Webshop" {}
`,
  ],
  [
    "catalog/data.c4v",
    `masterData kunde "Kundenstamm" {
  group stamm "Stammdaten" {
    leading shop
    field mandant "Mandant" { key }
    field nummer "Kundennummer" { key }
    field segment "Segment" {
      type code
      value "A" "Groß"
      value "X'Y"
    }
  }
}
transactionData auftrag "Auftrag" {
  origin shop
  grain "Ein Auftrag"
  caveat "Stornos sind eigene Aufträge."
  field nummer "Auftragsnummer" { key }
  field datum "Auftragsdatum" { type date }
  field kunde "Besteller" { references kunde }
  field betrag "Betrag" {
    type amount
    unit "CHF"
  }
  field art "Art" {
    type code
    value "N"
    value "S"
  }
}
`,
  ],
  [
    "departments/vertrieb/vertrieb.c4v",
    `department vertrieb "Vertrieb" {
  measure auftragswert "Auftragswert" {
    from auftrag.betrag
    aggregation sum
    time auftrag.datum
    where auftrag.kunde -> segment not in "X'Y"
    where auftrag.art in "N"
  }
  measure auftraege "Aufträge" {
    from auftrag
    aggregation count
  }
}
`,
  ],
  [
    "catalog/schemas/schemas.c4v",
    `schema bi_mart "Mart" {
  system bi.dwh
  database "bidw"
  caveat "Täglich um 2 Uhr geladen."
  table fakt "fakt_auftrag" {
    holds auftrag
    loadsFrom shop_db.auftrag
    dbt "fct_auftrag"
    column nummer "auftrag_nr" { key  maps auftrag.nummer }
    column datum "auftrag_datum" { datatype "date"  maps auftrag.datum }
    column mandant "kunde_mandant" { maps auftrag.kunde -> mandant }
    column kunde "kunde_nr" { maps auftrag.kunde -> nummer }
    column betrag "Betrag" { datatype "numeric(15,2)"  maps auftrag.betrag }
    column art "art" {
      maps auftrag.art
      caveat "Leer bei Altdaten."
    }
  }
  table dim_kunde "dim_kunde" {
    holds kunde
    loadsFrom shop_db.kunde
    column mandant "mandant" { maps kunde.mandant }
    column nummer "nummer" { maps kunde.nummer }
    column segment "segment" { maps kunde.segment }
    column ab "gueltig_ab" { datatype "date"  history from }
    column bis "gueltig_bis" { datatype "date"  history to }
  }
}

schema shop_db "public" {
  system shop
  table auftrag "ORDERS" {
    holds auftrag
    column nummer "ORDER_NO" { key  maps auftrag.nummer }
    column datum "ORDER_DATE" { datatype "DATE"  maps auftrag.datum }
    column mandant "CLIENT" { maps auftrag.kunde -> mandant }
    column kunde "CUSTOMER_NO" { maps auftrag.kunde -> nummer }
    column betrag "AMOUNT" { maps auftrag.betrag }
  }
  table kunde "CUSTOMERS" {
    holds kunde
    column mandant "CLIENT" { key  maps kunde.mandant }
    column nummer "CUSTOMER_NO" { key  maps kunde.nummer }
  }
}
`,
  ],
]);

/** More of everything than one chunk shows: tables, roles, columns and KPIs past the caps. */
function hostile(): Map<string, string> {
  const over = (cap: number) => Array.from({ length: cap + 1 }, (_, at) => at + 1);
  const dimensions = over(MAX_PHYSICAL_JOINS);
  const amounts = over(MAX_PHYSICAL_COLUMNS);
  const data = [
    ...dimensions.map((at) => `masterData m${at} "Dimension ${at}" {\n  field id "Id" { key }\n}`),
    'transactionData gross "Groß" {',
    '  field id "Id" { key }',
    ...dimensions.map((at) => `  field r${at} "Rolle ${at}" { references m${at} }`),
    ...amounts.map((at) => `  field b${at} "Betrag ${at}" { type amount }`),
    '  field zz "Zuletzt" { type amount }',
    "}",
  ];
  const measures = over(MAX_PHYSICAL_MEASURES).map(
    (at) => `  measure k${at} "Kennzahl ${at}" {\n    from gross.b${at}\n    aggregation sum\n  }`,
  );
  // `k0` sorts first, so it stays within the KPI cap; its column `zz` sorts past the column cap.
  measures.push(`  measure k0 "Zuletzt" {
    from gross.zz
    aggregation sum
  }`);
  const tables = over(MAX_PHYSICAL_TABLES).map((at) =>
    [
      `  table t${at} "T${at}" {`,
      "    holds gross",
      '    column id "ID" { key  maps gross.id }',
      ...(at === 1 ? amounts.map((n) => `    column b${n} "B${n}" { maps gross.b${n} }`) : []),
      ...(at === 1 ? ['    column zz "ZZ" { maps gross.zz }'] : []),
      "  }",
    ].join("\n"),
  );
  return new Map([
    ["c4visual.json", '{ "dslVersion": "0" }\n'],
    [
      "catalog/systems.c4v",
      'system x "X" {\n  container db "DB" { technology "Microsoft SQL Server" }\n}\n',
    ],
    ["catalog/data.c4v", `${data.join("\n")}\n`],
    ["departments/d/d.c4v", `department d "D" {\n${measures.join("\n")}\n}\n`],
    ["catalog/schemas/x.c4v", `schema x_dbo "dbo" {\n  system x.db\n${tables.join("\n")}\n}\n`],
  ]);
}

let example: CompanyModel;
let fixture: CompanyModel;
let big: CompanyModel;
const packs = new Map<string, ContextPack>();

beforeAll(async () => {
  [{ model: example }, { model: fixture }, { model: big }] = await Promise.all([
    compiledExample(),
    compile(FIXTURE),
    compile(hostile()),
  ]);
  for (const locale of locales) {
    packs.set(`example ${locale}`, contextPack(example, { locale, commit: COMMIT }));
    packs.set(`fixture ${locale}`, contextPack(fixture, { locale, commit: COMMIT }));
  }
  packs.set("big de", contextPack(big, { locale: "de" }));
});

const packOf = (name: string): ContextPack => packs.get(name) as ContextPack;

function physical(pack: ContextPack, id: string): ContextPackChunk & { data: PhysicalData } {
  const chunk = contextPackChunk(pack, id);
  if (chunk?.kind !== "physical") throw new Error(`no physical chunk ${id}`);
  return chunk as ContextPackChunk & { data: PhysicalData };
}

function tableOf(data: PhysicalData, key: string): PhysicalTableData {
  const table = data.tables.find((entry) => entry.table === key);
  if (table === undefined) throw new Error(`no table ${key}`);
  return table;
}

/** The SQL with every alias replaced by `A`: the join paths' aliases and the chunk's differ by design. */
const withoutAliases = (sql: string) => sql.replace(/\b(?:f|h\d*|d\d*)\./g, "A.");

describe("the physical chunks", () => {
  test("one per fact and system, after the KPIs, by fact then system", () => {
    const ids = packOf("example de")
      .chunks.filter((chunk) => chunk.kind === "physical")
      .map((chunk) => chunk.id);
    expect(ids).toEqual([
      "physical:data:lagerbestand@element:erp",
      "physical:data:rechnung@element:erp",
      "physical:data:rechnungsposition@element:erp",
    ]);
    expect(physicalChunkId("data:rechnung", "element:erp")).toBe(ids[1]);
    // Only the documents come after them.
    expect(packOf("example de").chunks.at(-5)?.kind).toBe("measure");
    expect(packOf("example de").chunks.at(-1)?.kind).toBe("documents");
    expect(
      packOf("fixture de")
        .chunks.filter((chunk) => chunk.kind === "physical")
        .map((chunk) => `${chunk.id} ${chunk.title}`),
    ).toEqual([
      "physical:data:auftrag@element:bi Auftrag · Data Warehouse",
      "physical:data:auftrag@element:shop Auftrag · Webshop",
    ]);
  });

  test.each(locales)(
    "%s: byte-identical per commit and locale; de and en share the data",
    (locale) => {
      for (const [name, model] of [
        ["example", example],
        ["fixture", fixture],
      ] as const) {
        const again = contextPack(structuredClone(model), { locale, commit: COMMIT });
        expect(contextPackJson(again)).toBe(contextPackJson(packOf(`${name} ${locale}`)));
        for (const chunk of again.chunks.filter((entry) => entry.kind === "physical")) {
          const other = contextPackChunk(packOf(`${name} de`), chunk.id);
          expect(chunk.data).toEqual(other?.data);
          expect(chunk.markdown.split("\n").length).toBe(other?.markdown.split("\n").length);
        }
      }
    },
  );

  test("the chunk names the fact, the system, grain, currency, fiscal year and the DWH to prefer", () => {
    const { data, markdown } = physical(packOf("fixture en"), "physical:data:auftrag@element:shop");
    expect(data).toMatchObject({
      fact: "data:auftrag",
      system: "element:shop",
      grain: "Ein Auftrag",
      keyFields: ["field:auftrag.nummer"],
      currency: "CHF",
      fiscalYearStart: 4,
      caveats: ["Stornos sind eigene Aufträge."],
      dwh: ["schema:bi_mart.fakt"],
    });
    expect(markdown).toMatch(
      /^## Physical tables: Auftrag · Webshop\n\n`physical:data:auftrag@element:shop`\n/,
    );
    expect(markdown).toContain("- **Fiscal year starts in:** April\n");
    expect(markdown).toContain(
      "- **For analytics prefer the data warehouse:** fakt_auftrag (`schema:bi_mart.fakt`)\n",
    );
  });
});

describe("FROM and JOIN", () => {
  test("every JOIN line is the join path's fragment with the chunk's aliases, each alias once per FROM", () => {
    for (const [model, pack] of [
      [example, packOf("example en")],
      [fixture, packOf("fixture en")],
    ] as const) {
      const { joins, headerJoins } = joinPaths(model);
      for (const chunk of pack.chunks.filter((entry) => entry.kind === "physical")) {
        const data = chunk.data as PhysicalData;
        for (const table of data.tables) {
          const aliases = table.from.map((entry) => entry.alias);
          expect(new Set(aliases).size, table.table).toBe(aliases.length);
          const modelSteps: JoinStep[] = [
            ...headerJoins
              .filter((join) => join.fact === data.fact && join.factTable === table.table)
              .map((join) => join.step),
            ...joins
              .filter((join) => join.fact === data.fact && join.factTable === table.table)
              .flatMap((join) => join.steps),
          ].filter((step) => step.fragment !== undefined);
          const fragments = new Set(modelSteps.map((step) => withoutAliases(step.fragment ?? "")));
          const lines = table.joins.flatMap((line) => line.steps ?? []);
          for (const step of lines) {
            // Without a dialect `joinPaths` writes no fragment and the chunk no ON text.
            expect(step.on === undefined, `${table.table} ${step.alias}`).toBe(
              table.dialect === undefined,
            );
            if (step.on === undefined) continue;
            expect(fragments.has(withoutAliases(step.on ?? "")), step.on).toBe(true);
            // The line in the Markdown: the joined table's SQL name, the alias, the ON text.
            const target = table.from.find((entry) => entry.alias === step.alias);
            expect(chunk.markdown).toContain(`LEFT JOIN ${target?.sql} ${step.alias} ${step.on}`);
          }
          // Every fragment `joinPaths` derives for the table appears (a shared header join once).
          const written = lines.filter((step) => step.on !== undefined);
          expect(new Set(written.map((step) => withoutAliases(step.on ?? ""))).size).toBe(
            fragments.size,
          );
        }
      }
    }
  });

  test("a references join to a surrogate, the role as a comment, the skip cases not derivable", () => {
    const { data, markdown } = physical(
      packOf("example de"),
      "physical:data:rechnungsposition@element:erp",
    );
    expect(data.tables.map((table) => `${table.table} ${table.role}`)).toEqual([
      "schema:erp_report.umsatz fact",
      "schema:erp_dbo.rechnungsposition source",
    ]);
    expect(markdown).toContain(
      [
        "```sql",
        "FROM ERPDB.report.UMSATZ f",
        "-- Kopf Ausgangsrechnung (data:rechnung): nicht ableitbar: kein Spaltenpaar für Rechnungsnummer (field:rechnung.nummer)",
        "LEFT JOIN ERPDB.report.DIM_KUNDE d1 ON f.KUNDE_KEY = d1.KUNDE_KEY -- Rechnungsempfänger (field:rechnung.kunde) → Kundenstamm (data:kunde)",
        "-- Artikel (field:rechnungsposition.material) → Materialstamm (data:material): nicht ableitbar: keine Tabelle dieses Systems und dieser Schicht hält die Dimension",
        "-- Lieferwerk (field:rechnung.werk) → Standort: nicht ableitbar: keine Tabelle dieses Systems und dieser Schicht hält die Dimension",
        "LEFT JOIN ERPDB.report.DIM_DATUM d2 ON f.DATUM_KEY = d2.DATUM_KEY -- Rechnungsdatum (field:rechnung.datum) → Datumsdimension",
        "```",
      ].join("\n"),
    );
    // The source table joins its header once; the header holds the date.
    const source = tableOf(data, "schema:erp_dbo.rechnungsposition");
    expect(source.joins[0]).toMatchObject({ kind: "header", header: "data:rechnung", alias: "h" });
    expect(source.timeColumns).toEqual([
      {
        role: ["field:rechnung.datum"],
        column: "schema:erp_dbo.rechnungskopf.datum",
        alias: "h",
      },
    ]);
    // Nettoumsatz filters through the customer's industry, which the customer dimension holds.
    expect(tableOf(data, "schema:erp_report.umsatz").measures).toEqual([
      expect.objectContaining({
        measure: "measure:nettoumsatz",
        column: "schema:erp_report.umsatz.nettowert",
        derivable: true,
        where: [
          expect.objectContaining({
            alias: "d1",
            sql: "(d1.BRANCHE IS NULL OR d1.BRANCHE NOT IN ('SO'))",
          }),
        ],
      }),
    ]);
    expect(markdown).toContain("`WHERE (d1.BRANCHE IS NULL OR d1.BRANCHE NOT IN ('SO'))`");
    expect(markdown).toContain("- **Vorsicht:** Gutschriften sind negative Zeilen.\n");
    expect(markdown).toContain(
      "    - Vorsicht: In der Belegwährung der Rechnung, nicht umgerechnet.\n",
    );
    // The month-end stock has a date key only: its time is not derivable.
    const stock = physical(packOf("example en"), "physical:data:lagerbestand@element:erp");
    expect(stock.data.tables[0]?.measures?.[0]).toMatchObject({ blocked: "time" });
    expect(stock.markdown).toContain(
      "- Lagerbestand (`measure:bestandsmenge`): not derivable: no date column for the time field Stichtag (`field:lagerbestand.stichtag`)\n",
    );
  });

  test("a business-keyed composite key gets the half-open, NULL-safe validity condition; PostgreSQL quotes", () => {
    const { data, markdown } = physical(packOf("fixture en"), "physical:data:auftrag@element:bi");
    const table = tableOf(data, "schema:bi_mart.fakt");
    expect(table).toMatchObject({ dialect: "postgres", dbt: "fct_auftrag" });
    expect(table.loadsFrom).toEqual(["schema:shop_db.auftrag"]);
    expect(table.caveats).toEqual(["Täglich um 2 Uhr geladen."]);
    const on =
      "ON f.kunde_mandant = d1.mandant AND f.kunde_nr = d1.nummer AND f.auftrag_datum >= d1.gueltig_ab AND (d1.gueltig_bis IS NULL OR f.auftrag_datum < d1.gueltig_bis)";
    expect(markdown).toContain(
      `FROM bidw."Mart".fakt_auftrag f\nLEFT JOIN bidw."Mart".dim_kunde d1 ${on} -- Besteller (field:auftrag.kunde) → Kundenstamm (data:kunde)\n`,
    );
    expect(table.timeColumns).toEqual([
      { role: ["field:auftrag.datum"], column: "schema:bi_mart.fakt.datum", alias: "f" },
    ]);
    // The aggregate, its date column and the WHERE: through the customer's role, NULL-safe `not in`.
    expect(table.measures).toEqual([
      {
        measure: "measure:auftraege",
        aggregation: "count",
        additivity: "additive",
        expression: "COUNT(*)",
        time: {
          path: ["field:auftrag.datum"],
          column: "schema:bi_mart.fakt.datum",
          alias: "f",
        },
        derivable: true,
      },
      expect.objectContaining({
        measure: "measure:auftragswert",
        expression: 'SUM(f."Betrag")',
        derivable: true,
      }),
    ]);
    expect(markdown).toContain(
      '- Auftragswert (`measure:auftragswert`): `SUM(f."Betrag")` · time column `f.auftrag_datum`\n' +
        "  - `WHERE (d1.segment IS NULL OR d1.segment NOT IN ('X''Y')) AND f.art IN ('N')`\n" +
        "  - additive: may be summed over every dimension, time included\n",
    );
    expect(markdown).toContain(
      '  - `f."Betrag"` (`schema:bi_mart.fakt.betrag`) · `numeric(15,2)` · Betrag (`field:auftrag.betrag`) · Amount · unit CHF\n',
    );
    expect(markdown).toContain("    - Values: `A` Groß, `X'Y`\n");
    expect(markdown).toContain("- **Caveats:** LEFT JOIN keeps every row of the table");
  });

  test("without a dialect: the column pairs, no SQL text", () => {
    const { data, markdown } = physical(packOf("fixture de"), "physical:data:auftrag@element:shop");
    const table = tableOf(data, "schema:shop_db.auftrag");
    expect(table.dialect).toBeUndefined();
    const json = contextPackChunkJson(
      physical(packOf("fixture de"), "physical:data:auftrag@element:shop"),
    );
    expect(json).not.toMatch(/"(?:sql|on|expression)":/);
    expect(markdown).not.toContain("```");
    expect(markdown).toContain(
      "- **SQL-Dialekt:** keiner: Spaltenpaare statt SQL-Text (C4V-SRC-020)\n",
    );
    expect(markdown).toContain(
      "- Besteller (`field:auftrag.kunde`) → Kundenstamm (`data:kunde`): `public.CUSTOMERS` als `d1`: `f.CLIENT` = `d1.CLIENT`, `f.CUSTOMER_NO` = `d1.CUSTOMER_NO`\n",
    );
    // The shop's table has no column for the order type: Auftragswert is not derivable there.
    expect(table.measures?.map((measure) => measure.blocked ?? "derivable")).toEqual([
      "derivable",
      "where",
    ]);
    expect(markdown).toContain(
      "- Aufträge (`measure:auftraege`): Anzahl · Zeitspalte `f.ORDER_DATE`\n",
    );
  });
});

describe("bounded", () => {
  test("tables, JOIN lines, columns and KPIs stop at their caps and say so", () => {
    const pack = packOf("big de");
    const { data, markdown } = physical(pack, "physical:data:gross@element:x");
    expect(data.tables).toHaveLength(MAX_PHYSICAL_TABLES);
    expect(data.truncated).toBe(true);
    const first = tableOf(data, "schema:x_dbo.t1");
    expect(first.joins).toHaveLength(MAX_PHYSICAL_JOINS);
    // The first 64 by key plus the one column a KPI reads, which sorts past them.
    expect(first.from[0]?.columns).toHaveLength(MAX_PHYSICAL_COLUMNS + 1);
    expect(first.from[0]?.truncated).toBe(true);
    const last = first.measures?.find((measure) => measure.measure === "measure:k0");
    expect(last?.blocked).toBeUndefined();
    expect(last?.derivable).toBe(true);
    expect(first.from[0]?.columns.some((column) => column.column === last?.column)).toBe(true);
    expect(first.measures).toHaveLength(MAX_PHYSICAL_MEASURES);
    expect(first.truncated).toBe(true);
    expect(markdown).toContain("Gekürzt: Weitere Tabellen");
    // Every other kind of chunk is unchanged by the caps: one chunk per fact and system.
    expect(pack.chunks.filter((chunk) => chunk.kind === "physical")).toHaveLength(1);
  });
});
