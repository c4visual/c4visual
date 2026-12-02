import { compile } from "@c4visual/engine";
import { joinPaths } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { readExample } from "./helpers";

// The physical join paths of the golden example, in a file of their own beside the golden
// test's file.
const result = await compile(readExample());

describe("examples/muster-fertigung: physical join paths", () => {
  test("the physical join paths: UMSATZ by references, RECHNUNGSPOS through its header", () => {
    const { joins, headerJoins } = joinPaths(result.model);
    const of = (table: string, role: string) =>
      joins.find((j) => j.factTable === `schema:${table}` && j.role.join(" ") === `field:${role}`);
    // The customer through the surrogate: no validity condition, though DIM_KUNDE is historized.
    expect(of("erp_report.umsatz", "rechnung.kunde")).toMatchObject({
      fact: "data:rechnungsposition",
      system: "element:erp",
      layer: "dwh",
      table: "schema:erp_report.dim_kunde",
      derivable: true,
      dialect: "tsql",
      steps: [{ kind: "references", fragment: "ON f.KUNDE_KEY = d.KUNDE_KEY" }],
    });
    expect(of("erp_report.umsatz", "rechnung.kunde")?.steps[0]?.history).toBeUndefined();
    expect(of("erp_report.umsatz", "rechnung.datum")).toMatchObject({
      target: "date",
      table: "schema:erp_report.dim_datum",
      steps: [{ kind: "references", fragment: "ON f.DATUM_KEY = d.DATUM_KEY" }],
    });
    // The line's table joins its header on the invoice number. UMSATZ_TAG holds the invoice too,
    // but keeps no invoice number (C4V-SRC-007): UMSATZ's join to it has no pair, so no SQL text.
    expect(headerJoins.map((j) => [j.factTable, j.headerTable, j.step.fragment])).toEqual([
      [
        "schema:erp_dbo.rechnungsposition",
        "schema:erp_dbo.rechnungskopf",
        "ON f.RECHNUNG_NR = h.RECHNUNG_NR",
      ],
      ["schema:erp_report.umsatz", "schema:erp_report.umsatz_tag", undefined],
    ]);
    // The plant through the header: RECHNUNGSKOPF has no column for the Lieferwerk, so the join
    // to the plant table is not derivable (never guessed); the warehouse has no plant table.
    expect(of("erp_dbo.rechnungsposition", "rechnung.werk")).toMatchObject({
      layer: "source",
      table: "schema:erp_dbo.werk",
      derivable: false,
      blocked: "missingPair",
      missing: ["field:rechnung.werk"],
      steps: [
        { kind: "header", alias: "h" },
        { kind: "org", fromAlias: "h" },
      ],
    });
    expect(of("erp_report.umsatz", "rechnung.werk")).toMatchObject({
      derivable: false,
      blocked: "noDimensionTable",
    });
    // No SQL text for a path that is not derivable.
    const texts = joins.filter((j) => !j.derivable).flatMap((j) => j.steps.map((s) => s.fragment));
    expect(texts.every((text) => text === undefined)).toBe(true);
  });
});
