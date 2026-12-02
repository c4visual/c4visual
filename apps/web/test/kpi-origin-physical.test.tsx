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

// A field's DWH column whose nearest source lies two loads away: the staging table between
// stores no column of the field, so the column lineage skips it. The way's interfaces and its
// uncovered load are those of each direct load on it.
const STAGED: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", JSON.stringify({ dslVersion: "0", defaultLocale: "de" })],
  [
    "catalog/systems.c4v",
    `system erp "ERP" {
  container db "ERP-Datenbank" { technology "Microsoft SQL Server" }
}
system bi "Berichtsplattform" {
  container dwh "DWH" { technology "Microsoft SQL Server" }
}
transactionData rechnung "Rechnung" {
  origin erp
  field nummer "Rechnungsnummer" { key }
  field betrag "Betrag" { type decimal }
}
`,
  ],
  [
    "catalog/schemas.c4v",
    `schema erp_dbo "dbo" {
  system erp.db
  table rechnung "RECHNUNG" {
    holds rechnung
    column nr "RECHNUNG_NR" { key  maps rechnung.nummer }
    column betrag "BETRAG" { maps rechnung.betrag }
  }
}
schema bi_stage "stage" {
  system bi.dwh
  table rechnung "STG_RECHNUNG" {
    holds rechnung
    loadsFrom erp_dbo.rechnung
    column nr "RECHNUNG_NR" { key  maps rechnung.nummer }
  }
}
schema bi_mart "mart" {
  system bi.dwh
  table fakt "FACT_INVOICE" {
    holds rechnung
    loadsFrom bi_stage.rechnung
    column nr "RECHNUNG_NR" { key  maps rechnung.nummer }
    column betrag "BETRAG" { maps rechnung.betrag }
  }
}
`,
  ],
  [
    "departments/controlling/controlling.c4v",
    `department controlling "Controlling" {
  measure umsatz "Umsatz" {
    from rechnung.betrag
    aggregation sum
  }
}
`,
  ],
]);

async function stagedPlace(files: ReadonlyMap<string, string>) {
  const compiled = await compile(files);
  const derived = semanticModel(compiled.model);
  const measure = derived.measures.find((m) => m.measure === "measure:umsatz");
  if (measure === undefined) throw new Error("no measure");
  const dwh = originChain(compiled.model, measure, [], derived.physical).hops.find(
    (hop) => hop.kind === "dwh",
  );
  if (dwh?.kind !== "dwh") throw new Error("no DWH hop");
  return dwh.places;
}

describe("originChain: a DWH column two loads from its source", () => {
  test("at the 256-source limit the two-step load still shows its missing interface", async () => {
    const schema = "catalog/schemas.c4v";
    const original = STAGED.get(schema);
    if (original === undefined) throw new Error("Missing schema fixture");
    const others = Array.from({ length: 254 }, (_, index) => `extra_${index}`);
    const files = new Map(STAGED);
    files.set(
      schema,
      original
        .replace(
          "  table fakt",
          `${others
            .map(
              (id) => `  table ${id} "${id}" { column id "ID" { key } }
`,
            )
            .join("")}  table fakt`,
        )
        .replace(
          "loadsFrom bi_stage.rechnung",
          `loadsFrom bi_stage.rechnung, ${others.map((id) => `bi_mart.${id}`).join(", ")}`,
        ),
    );
    const places = await stagedPlace(files);
    expect(places[0]?.from.map((place) => place.column)).toContain(
      "schema:erp_dbo.rechnung.betrag",
    );
    expect(places[0]?.withoutInterface).toBe(true);
  });

  test("the interface that carries the staging load is on the way", async () => {
    const places = await stagedPlace(
      new Map([
        ...STAGED,
        [
          "catalog/interfaces.c4v",
          `interface erp_bi erp -> bi "Rechnungen" {
  trigger schedule "nächtlich"
  carries rechnung
}
`,
        ],
      ]),
    );
    expect(places.map((place) => place.column)).toEqual(["schema:bi_mart.fakt.betrag"]);
    expect(places[0]?.from.map((place) => place.column)).toEqual([
      "schema:erp_dbo.rechnung.betrag",
    ]);
    expect(places[0]?.interfaces.map((entry) => entry.interface)).toEqual(["interface:erp_bi"]);
    expect(places[0]?.withoutInterface).toBe(false);
  });

  test("without an interface the way says „ohne Schnittstelle“", async () => {
    const places = await stagedPlace(STAGED);
    expect(places[0]?.interfaces).toEqual([]);
    expect(places[0]?.withoutInterface).toBe(true);
  });
});

// Two ways from the fact table to the invoice table: only the way the column lineage takes (the
// fewest loads) is counted, never an alternative way through a staging lake.
const INTERFACE = `interface erp_bi erp -> bi "Rechnungen" {
  trigger schedule "nächtlich"
  carries rechnung
}
`;

function twoWays(schemas: string): ReadonlyMap<string, string> {
  return new Map([
    ...STAGED,
    [
      "catalog/systems.c4v",
      `${STAGED.get("catalog/systems.c4v") as string}system lake "Datensee" {
  container store "Ablage" { technology "Microsoft SQL Server" }
}
`,
    ],
    ["catalog/schemas.c4v", schemas],
    ["catalog/interfaces.c4v", INTERFACE],
  ]);
}

const ERP_SCHEMA = `schema erp_dbo "dbo" {
  system erp.db
  table rechnung "RECHNUNG" {
    holds rechnung
    column nr "RECHNUNG_NR" { key  maps rechnung.nummer }
    column betrag "BETRAG" { maps rechnung.betrag }
  }
}
`;

describe("originChain: a DWH column with two ways to its source", () => {
  test("a direct load carried by an interface is the way; the uncovered lake way is not counted", async () => {
    const places = await stagedPlace(
      twoWays(`${ERP_SCHEMA}schema lake_raw "raw" {
  system lake.store
  table rechnung "RAW_RECHNUNG" {
    holds rechnung
    loadsFrom erp_dbo.rechnung
    column nr "RECHNUNG_NR" { key  maps rechnung.nummer }
  }
}
schema bi_mart "mart" {
  system bi.dwh
  table fakt "FACT_INVOICE" {
    holds rechnung
    loadsFrom erp_dbo.rechnung, lake_raw.rechnung
    column nr "RECHNUNG_NR" { key  maps rechnung.nummer }
    column betrag "BETRAG" { maps rechnung.betrag }
  }
}
`),
    );
    expect(places[0]?.from.map((place) => place.column)).toEqual([
      "schema:erp_dbo.rechnung.betrag",
    ]);
    expect(places[0]?.interfaces.map((entry) => entry.interface)).toEqual(["interface:erp_bi"]);
    expect(places[0]?.withoutInterface).toBe(false);
  });

  test("of two staged ways only the shorter one, which the lineage takes, is counted", async () => {
    const places = await stagedPlace(
      twoWays(`${ERP_SCHEMA}schema bi_stage "stage" {
  system bi.dwh
  table rechnung "STG_RECHNUNG" {
    holds rechnung
    loadsFrom erp_dbo.rechnung
    column nr "RECHNUNG_NR" { key  maps rechnung.nummer }
  }
}
schema lake_raw "raw" {
  system lake.store
  table rechnung "RAW_RECHNUNG" {
    holds rechnung
    loadsFrom erp_dbo.rechnung
    column nr "RECHNUNG_NR" { key  maps rechnung.nummer }
  }
  table bereinigt "CLEAN_RECHNUNG" {
    holds rechnung
    loadsFrom lake_raw.rechnung
    column nr "RECHNUNG_NR" { key  maps rechnung.nummer }
  }
}
schema bi_mart "mart" {
  system bi.dwh
  table fakt "FACT_INVOICE" {
    holds rechnung
    loadsFrom bi_stage.rechnung, lake_raw.bereinigt
    column nr "RECHNUNG_NR" { key  maps rechnung.nummer }
    column betrag "BETRAG" { maps rechnung.betrag }
  }
}
`),
    );
    expect(places[0]?.from.map((place) => place.column)).toEqual([
      "schema:erp_dbo.rechnung.betrag",
    ]);
    expect(places[0]?.interfaces.map((entry) => entry.interface)).toEqual(["interface:erp_bi"]);
    expect(places[0]?.withoutInterface).toBe(false);
  });
});
