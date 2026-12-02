import type { Measure } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { field, masterData, measure, model, transactionData } from "../builders";
import { musterKpis } from "../fixtures/muster-kpis";
import { expectAgreesWithAdditivity, metricFlowShape } from "./metricflow-shape";

// The MetricFlow shape test (ADR-0040 §8): every measure form, and every measure of the
// golden example, projects onto a MetricFlow-shaped metric, and the projection agrees with the
// derived additivity.

const over = (options: Partial<Parameters<typeof measure>[1]>): Measure =>
  measure("m", { department: "controlling", name: "M", ...options });

describe("MetricFlow shape: one fixture per measure form", () => {
  test("each aggregation maps onto `agg`, `distinct` onto `count_distinct`", () => {
    const aggs = (["sum", "count", "distinct", "average", "min", "max"] as const).map(
      (aggregation) =>
        metricFlowShape(over({ from: "field:rechnung.betrag", aggregation }))?.measure?.agg,
    );
    expect(aggs).toEqual(["sum", "count", "count_distinct", "average", "min", "max"]);
  });

  test("a sum over a field with its time: a simple metric", () => {
    expect(
      metricFlowShape(
        over({
          description: "Summe.",
          from: "field:rechnung.betrag",
          aggregation: "sum",
          time: "rechnung.datum",
        }),
      ),
    ).toStrictEqual({
      name: "m",
      label: "M",
      description: "Summe.",
      type: "simple",
      measure: {
        name: "m",
        agg: "sum",
        expr: "rechnung.betrag",
        agg_time_dimension: "rechnung.datum",
      },
      meta: { owner: "org:controlling" },
    });
  });

  test("a count of whole records sums 1 at the grain (ADR-0040 §8, update 2026-11-29)", () => {
    expect(
      metricFlowShape(over({ from: "kundenauftrag", aggregation: "count" }))?.measure,
    ).toStrictEqual({ name: "m", agg: "sum", expr: "1" });
  });

  test("`overTime last` and `first`: a non-additive time dimension; `sum` none; `average` no form", () => {
    const shape = (overTime: Measure["overTime"]) =>
      metricFlowShape(
        over({
          from: "field:bestand.menge",
          aggregation: "sum",
          time: "bestand.stichtag",
          ...(overTime === undefined ? {} : { overTime }),
        }),
      );
    expect(shape("last")?.measure?.non_additive_dimension).toEqual({
      name: "bestand.stichtag",
      window_choice: "max",
    });
    expect(shape("first")?.measure?.non_additive_dimension).toEqual({
      name: "bestand.stichtag",
      window_choice: "min",
    });
    expect(shape("sum")?.measure).not.toHaveProperty("non_additive_dimension");
    // `overTime average` has no MetricFlow form: the export skips it (ADR-0040 §8's update).
    expect(shape("average")).toBeUndefined();
    // A window needs the time dimension: without one, no MetricFlow form (C4V-KPI-007).
    expect(
      metricFlowShape(over({ from: "field:bestand.menge", aggregation: "sum", overTime: "last" })),
    ).toBeUndefined();
  });

  test("`where` → `filter`; `by` and the descriptive statements → `meta`", () => {
    const shape = metricFlowShape(
      over({
        from: "field:rechnung.betrag",
        aggregation: "sum",
        by: [["rechnung.kunde", "kunde.branche"], "rechnung.werk"],
        where: [
          { path: "rechnung.art", operator: "notIn", values: ["IC"] },
          { path: "rechnung.storniert", values: ["false"] },
        ],
        unit: "EUR",
        direction: "up",
        targetValue: "≥ 95 %",
        aliases: ["Umsatz"],
        caveats: ["Ohne Intercompany."],
      }),
    );
    expect(shape?.filter).toEqual(['rechnung.art not in "IC"', 'rechnung.storniert in "false"']);
    expect(shape?.meta).toStrictEqual({
      owner: "org:controlling",
      by: ["rechnung.kunde -> branche", "rechnung.werk"],
      unit: "EUR",
      direction: "up",
      target: "≥ 95 %",
      aliases: ["Umsatz"],
      caveats: ["Ohne Intercompany."],
    });
    // A row-level unit is its field path.
    expect(
      metricFlowShape(
        over({ from: "field:rechnung.betrag", aggregation: "sum", unitPath: "rechnung.waehrung" }),
      )?.meta.unit,
    ).toBe("rechnung.waehrung");
  });

  test("a formula: a derived metric with its expression and input metrics", () => {
    expect(
      metricFlowShape(
        over({
          formula: {
            operands: [
              { measure: "measure:offene_posten" },
              { measure: "measure:umsatz" },
              { number: "90" },
            ],
            operators: ["/", "*"],
          },
        }),
      ),
    ).toStrictEqual({
      name: "m",
      label: "M",
      type: "derived",
      type_params: { expr: "offene_posten / umsatz * 90", metrics: ["offene_posten", "umsatz"] },
      meta: { owner: "org:controlling" },
    });
  });

  test("not linked to data, or `from` without aggregation: no MetricFlow form yet", () => {
    expect(metricFlowShape(over({}))).toBeUndefined();
    expect(metricFlowShape(over({ from: "field:rechnung.betrag" }))).toBeUndefined();
  });

  test("every form agrees with the derived additivity", () => {
    const forms: Measure[] = [
      ...(["sum", "count", "distinct", "average", "min", "max"] as const).flatMap((aggregation) =>
        ([undefined, "sum", "last", "first", "average"] as const).map((overTime) =>
          over({
            from: "field:bestand.menge",
            aggregation,
            time: "bestand.stichtag",
            ...(overTime === undefined ? {} : { overTime }),
          }),
        ),
      ),
      over({ formula: { number: "1" } }),
      over({}),
    ];
    for (const form of forms) expectAgreesWithAdditivity(form);
  });
});

describe("MetricFlow shape: the golden example's measures", () => {
  const kpis = musterKpis();

  test("every linked measure projects; the one without data has no form yet", () => {
    expect(kpis.map((m) => [m.id, metricFlowShape(m)?.type ?? null])).toEqual([
      ["nettoumsatz", "simple"],
      ["gutschriftenquote", "derived"],
      ["umsatz", null],
      ["bestandsmenge", "simple"],
    ]);
    for (const kpi of kpis) expectAgreesWithAdditivity(kpi);
  });

  test("Nettoumsatz, the Gutschriftenquote and the Lagerbestand", () => {
    const [nettoumsatz, quote, , bestand] = kpis.map((kpi) => metricFlowShape(kpi));
    expect(nettoumsatz).toStrictEqual({
      name: "nettoumsatz",
      label: "Nettoumsatz",
      description: "Fakturierter Nettowert nach Gutschriften.",
      type: "simple",
      measure: {
        name: "nettoumsatz",
        agg: "sum",
        expr: "rechnungsposition.nettowert",
        agg_time_dimension: "rechnung.datum",
      },
      filter: ['rechnung.kunde -> branche not in "SO"'],
      meta: {
        owner: "org:geschaeftsfuehrung",
        by: ["rechnung.kunde -> branche", "rechnungsposition.material", "rechnung.waehrung"],
        unit: "EUR",
        direction: "up",
        target: "+5 % gegenüber dem Vorjahr",
        aliases: ["Umsatz", "Net sales"],
        caveats: ["Gutschriften mindern den Monat, in dem sie gebucht werden."],
      },
    });
    expect(quote).toMatchObject({
      type: "derived",
      type_params: {
        expr: "(umsatz - nettoumsatz) / umsatz * 100",
        metrics: ["umsatz", "nettoumsatz"],
      },
    });
    expect(bestand?.measure).toStrictEqual({
      name: "bestandsmenge",
      agg: "sum",
      expr: "lagerbestand.menge",
      agg_time_dimension: "lagerbestand.stichtag",
      non_additive_dimension: { name: "lagerbestand.stichtag", window_choice: "max" },
    });
  });
});

describe("MetricFlow shape on a fact table (ADR-0040 §8 update 2026-11-29)", () => {
  const invoices = model(
    transactionData("rechnung"),
    field("rechnung.nummer", { key: true }),
    field("rechnung.kunde", { references: "kunde" }),
    transactionData("rechnungsposition", { partOf: "rechnung" }),
    field("rechnungsposition.position", { key: true }),
    transactionData("lieferung"),
    field("lieferung.werk", { key: true }),
    field("lieferung.nummer", { key: true }),
    transactionData("lieferposition", { partOf: "lieferung" }),
    masterData("kunde"),
    field("kunde.nummer", { key: true }),
  );
  const on = (fact: string, options: Partial<Parameters<typeof measure>[1]>, role?: string) =>
    metricFlowShape(over(options), {
      model: invoices,
      fact: `data:${fact}`,
      ...(role === undefined ? {} : { role: [`field:${role}` as const] }),
    })?.measure;

  test("a record count of the fact itself sums 1", () => {
    expect(on("rechnung", { from: "rechnung", aggregation: "count" })).toStrictEqual({
      name: "m",
      agg: "sum",
      expr: "1",
    });
  });

  test("the count of a `partOf` ancestor over a line's table counts its distinct key", () => {
    expect(on("rechnungsposition", { from: "rechnung", aggregation: "count" })).toStrictEqual({
      name: "m",
      agg: "count_distinct",
      expr: "rechnung.nummer",
    });
    // A composite key has no single column to count: no form, the export skips it.
    expect(on("lieferposition", { from: "lieferung", aggregation: "count" })).toBeUndefined();
    // Data that is no ancestor of the fact is not counted on its table.
    expect(on("rechnung", { from: "lieferung", aggregation: "count" })).toBeUndefined();
  });

  test("distinct values: a field's column, a record's key, master data through its role", () => {
    expect(on("rechnung", { from: "field:rechnung.kunde", aggregation: "distinct" })).toEqual({
      name: "m",
      agg: "count_distinct",
      expr: "rechnung.kunde",
    });
    expect(on("rechnungsposition", { from: "rechnung", aggregation: "distinct" })?.expr).toBe(
      "rechnung.nummer",
    );
    expect(on("rechnung", { from: "kunde", aggregation: "distinct" }, "rechnung.kunde")).toEqual({
      name: "m",
      agg: "count_distinct",
      expr: "rechnung.kunde",
    });
    // Without the role the master data's key cannot be placed.
    expect(on("rechnung", { from: "kunde", aggregation: "distinct" })).toBeUndefined();
  });
});
