// „Woher kommt die Zahl?“ for a KPI that counts whole records: the chain reads
// tables instead of columns, and a load that no interface covers says „ohne Schnittstelle“.
// A small inline workspace: the demo company has no such KPI with physical storage.
import { compile } from "@c4visual/engine";
import { type SemanticMeasure, semanticModel } from "@c4visual/model";
import { screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { originChain } from "../src/features/kpis/origin";
import { renderApp, session } from "./helpers";

const FILES: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", JSON.stringify({ dslVersion: "0", defaultLocale: "de" })],
  [
    "catalog/systems.c4v",
    `system erp "ERP" {
  container db "ERP-Datenbank" { technology "Microsoft SQL Server" }
}
system bi "Berichtsplattform" {
  container dwh "DWH" { technology "Microsoft SQL Server" }
}
transactionData rechnung "Rechnung" { origin erp }
`,
  ],
  [
    "catalog/schemas.c4v",
    `schema erp_dbo "dbo" {
  system erp.db
  table rechnung "RECHNUNG" { holds rechnung }
}
schema bi_mart "mart" {
  system bi.dwh
  table fakt "FACT_INVOICE" {
    holds rechnung
    loadsFrom erp_dbo.rechnung
  }
}
`,
  ],
  [
    "departments/controlling/controlling.c4v",
    `department controlling "Controlling" {
  measure rechnungen "Rechnungen" {
    from rechnung
    aggregation count
  }
}
`,
  ],
]);

const result = await compile(FILES);
const workspace = { result, files: FILES, commit: "3".repeat(40) };
const model = result.model;
if (model === undefined) throw new Error("the workspace did not compile");

function rechnungen(): SemanticMeasure {
  const found = semanticModel(model).measures.find((m) => m.measure === "measure:rechnungen");
  if (found === undefined) throw new Error("no measure");
  return found;
}

describe("originChain: a KPI that counts whole records", () => {
  test("stored and dwh places are tables, from lists the source table, no interface covers the load", () => {
    const derived = semanticModel(model);
    const chain = originChain(model, rechnungen(), [], derived.physical);
    const stored = chain.hops.find((hop) => hop.kind === "stored");
    const dwh = chain.hops.find((hop) => hop.kind === "dwh");
    if (stored?.kind !== "stored" || dwh?.kind !== "dwh") throw new Error("no physical hops");
    expect(stored.places.map((place) => [place.table, place.column])).toEqual([
      ["schema:erp_dbo.rechnung", undefined],
    ]);
    expect(dwh.places).toHaveLength(1);
    const place = dwh.places[0];
    expect(place?.table).toBe("schema:bi_mart.fakt");
    expect(place?.column).toBeUndefined();
    expect(place?.from.map((entry) => entry.table)).toEqual(["schema:erp_dbo.rechnung"]);
    expect(place?.withoutInterface).toBe(true);
    expect(place?.interfaces).toEqual([]);
  });

  test("Expert mode shows „ohne Schnittstelle“ on the KPI page", async () => {
    await renderApp({
      url: "/r/main/kpis/measure%3Arechnungen",
      session: session({ role: "expert" }),
      workspace,
    });
    await screen.findByRole("region", { name: "Woher kommt die Zahl?" });
    expect(document.body.textContent).toContain("ohne Schnittstelle");
  });
});
