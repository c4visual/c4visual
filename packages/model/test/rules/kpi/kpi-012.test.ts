import type { ModelElement } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { kpi012 } from "../../../src/rules/kpi/kpi-012";
import {
  container,
  field,
  iface,
  measure,
  model,
  module,
  range,
  report,
  schema,
  system,
  table,
  transactionData,
} from "../../builders";

const systems = [system("erp"), system("bi"), system("hub"), module("bi.planung")];
const rechnung = [
  transactionData("rechnung", { origin: "erp" }),
  field("rechnung.nummer", { key: true }),
  field("rechnung.betrag", { type: "amount" }),
];
const umsatz = measure("umsatz", {
  department: "controlling",
  from: "field:rechnung.betrag",
  aggregation: "sum",
});

describe("C4V-KPI-012: a report's tool gets none of its KPIs' facts", () => {
  test("a tool no interface delivers the fact to is a warning at the report", () => {
    const found = kpi012.check(
      model(
        ...systems,
        ...rechnung,
        umsatz,
        report("monatsbericht", {
          department: "controlling",
          system: "bi",
          measures: ["umsatz"],
          line: 4,
        }),
      ),
    );
    expect(found).toStrictEqual([
      {
        code: "C4V-KPI-012",
        severity: "warning",
        params: { report: "report:monatsbericht", system: "element:bi", data: "data:rechnung" },
        target: "report:monatsbericht",
        source: { file: "departments/controlling/controlling.c4v", range: range(4) },
      },
    ]);
  });

  test("an interface's target, a bidirectional source, a middleware or the origin delivers it", () => {
    const at = (tool: string, ...extra: readonly ModelElement[]) =>
      kpi012.check(
        model(
          ...systems,
          ...rechnung,
          umsatz,
          report("r", { department: "controlling", system: tool, measures: ["umsatz"] }),
          ...extra,
        ),
      );
    expect(at("bi", iface("erp_bi", "erp", "bi", { carries: ["rechnung"] }))).toEqual([]);
    expect(
      at("bi", iface("bi_erp", "bi", "erp", { carries: ["rechnung"], bidirectional: true })),
    ).toEqual([]);
    expect(
      at("bi", iface("erp_x", "erp", "hub", { carries: ["rechnung"], middleware: "bi" })),
    ).toEqual([]);
    // A manual interface counts (C4V-IF-002 is its own finding); a module collapses to its system.
    expect(
      at("bi.planung", iface("erp_bi", "erp", "bi", { carries: ["rechnung"], protocol: "manual" })),
    ).toEqual([]);
    expect(at("erp")).toEqual([]);
    // Not to the tool: the source of a one-way interface, or other data.
    expect(at("bi", iface("bi_erp", "bi", "erp", { carries: ["rechnung"] }))).toHaveLength(1);
    expect(at("bi", iface("erp_bi", "erp", "bi", { carries: ["auftrag"] }))).toHaveLength(1);
  });

  test("a line's fact is delivered with its header, and created where its header is", () => {
    const facts = [
      ...rechnung,
      transactionData("position", { partOf: "rechnung" }),
      field("position.wert", { type: "amount" }),
      measure("positionswert", {
        department: "controlling",
        from: "field:position.wert",
        aggregation: "sum",
      }),
    ];
    const check = (tool: string, ...extra: readonly ModelElement[]) =>
      kpi012.check(
        model(
          ...systems,
          ...facts,
          report("r", { department: "controlling", system: tool, measures: ["positionswert"] }),
          ...extra,
        ),
      );
    expect(check("erp")).toEqual([]);
    expect(check("bi", iface("erp_bi", "erp", "bi", { carries: ["rechnung"] }))).toEqual([]);
    expect(check("bi").map((d) => d.params.data)).toEqual(["data:position"]);
  });

  // Spec 1.2, ADR-0042: a DWH on the tool that holds the fact covers it.
  test("a DWH fact table on the tool that holds the fact covers it", () => {
    const facts = [
      ...rechnung,
      transactionData("position", { partOf: "rechnung" }),
      field("position.wert", { type: "amount" }),
      measure("positionswert", {
        department: "controlling",
        from: "field:position.wert",
        aggregation: "sum",
      }),
    ];
    const check = (tables: readonly ModelElement[], measures = ["umsatz"]) =>
      kpi012.check(
        model(
          ...systems,
          container("bi.dwh"),
          ...facts,
          umsatz,
          schema("erp_dbo", { name: "dbo", system: "erp" }),
          table("erp_dbo.kopf", { name: "KOPF", holds: ["rechnung"] }),
          table("erp_dbo.pos", { name: "POS", holds: ["position"] }),
          schema("bi_mart", { name: "mart", system: "bi.dwh" }),
          ...tables,
          report("r", { department: "controlling", system: "bi.planung", measures }),
        ),
      );
    // A fact table on the tool's system (its container, the tool a module) holding the fact.
    const fakt = table("bi_mart.fakt", {
      name: "FAKT",
      holds: ["rechnung"],
      loadsFrom: ["erp_dbo.kopf"],
    });
    expect(check([fakt])).toEqual([]);
    expect(check([])).toHaveLength(1);
    // A source table on the tool, or a fact table of another fact, does not cover it.
    expect(check([table("bi_mart.kopf", { name: "KOPF", holds: ["rechnung"] })])).toHaveLength(1);
    // A header's fact table does not cover its lines, nor a line's its header.
    expect(check([fakt], ["positionswert"]).map((d) => d.params.data)).toEqual(["data:position"]);
    const lines = table("bi_mart.pos", {
      name: "POS",
      holds: ["position"],
      loadsFrom: ["erp_dbo.pos"],
    });
    expect(check([lines]).map((d) => d.params.data)).toEqual(["data:rechnung"]);
  });

  test("a formula's facts are its operands', one finding per fact", () => {
    const found = kpi012.check(
      model(
        ...systems,
        ...rechnung,
        umsatz,
        transactionData("gutschrift", { origin: "erp" }),
        field("gutschrift.betrag", { type: "amount" }),
        measure("gutschriften", {
          department: "controlling",
          from: "field:gutschrift.betrag",
          aggregation: "sum",
        }),
        measure("quote", {
          department: "controlling",
          formula: {
            operands: [{ measure: "measure:gutschriften" }, { measure: "measure:umsatz" }],
            operators: ["/"],
          },
        }),
        report("r", { department: "controlling", system: "bi", measures: ["quote", "umsatz"] }),
      ),
    );
    expect(found.map((d) => d.params.data)).toEqual(["data:gutschrift", "data:rechnung"]);
  });

  test("no system, a dangling one, KPIs without a fact or dangling KPIs: no finding", () => {
    const found = kpi012.check(
      model(
        ...systems,
        ...rechnung,
        umsatz,
        measure("ohne", { department: "controlling" }),
        report("a", { department: "controlling", measures: ["umsatz"] }),
        report("b", { department: "controlling", system: "fehlt", measures: ["umsatz"] }),
        report("c", { department: "controlling", system: "bi", measures: ["ohne", "fehlt"] }),
      ),
    );
    expect(found).toEqual([]);
  });

  test("findings are sorted by source", () => {
    const of = (id: string, line: number) =>
      report(id, { department: "controlling", system: "bi", measures: ["umsatz"], line });
    const found = kpi012.check(
      model(...systems, ...rechnung, umsatz, of("z", 1), of("x", 3), of("y", 2)),
    );
    expect(found.map((d) => d.target)).toEqual(["report:z", "report:y", "report:x"]);
  });
});
