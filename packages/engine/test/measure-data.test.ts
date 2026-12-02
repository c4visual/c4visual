import { type CompileResult, compile } from "@c4visual/engine";
import { fiscalYearStartOf } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { workspaceFiscalYearStart, workspaceSettings } from "../src/workspace-config";
import { fileSet } from "./helpers";

// A measure's data in the compile (spec 1.1): the default `time` after the merge, the
// fiscal year from `c4visual.json` and the KPI rules on a linked workspace.

const DATA = `transactionData rechnung "Ausgangsrechnung" {
  field nummer "Rechnungsnummer" { key }
  field datum "Rechnungsdatum" { type date }
  field nettowert "Nettowert" { type amount }
}
transactionData auftrag "Kundenauftrag" {
  field nummer "Auftragsnummer" { key }
}
transactionData lagerbestand "Lagerbestand" {
  snapshot periodic
  field stichtag "Stichtag" { key  type date }
  field wert "Bestandswert" { type amount }
}
`;

const CONTROLLING = `department controlling "Controlling" {
  measure umsatz "Umsatz" {
    description "Fakturierter Nettowert."
    from rechnung.nettowert
    aggregation sum
  }
  measure auftraege "Aufträge" {
    description "Anzahl der Kundenaufträge."
    from auftrag
    aggregation count
  }
  measure bestandswert "Bestandswert" {
    description "Wert des Lagers am Monatsende."
    from lagerbestand.wert
    aggregation sum
  }
  measure rechnungsdatum "Rechnungsdatum" {
    description "Ein Datum lässt sich nicht summieren."
    from rechnung.datum
    aggregation sum
  }
  measure liefertreue "Liefertreue" {
    description "Anteil pünktlich gelieferter Positionen."
  }
}
`;

describe("measures on data in a compile", () => {
  let result: CompileResult;
  beforeAll(async () => {
    result = await compile(
      fileSet({
        "catalog/data.c4v": DATA,
        "departments/controlling/controlling.c4v": CONTROLLING,
      }),
    );
  });

  test("a measure without `time` gets its fact's only date field, declared in another file", () => {
    expect(result.model.elements["measure:umsatz"]).toMatchObject({
      from: "field:rechnung.nettowert",
      aggregation: "sum",
      time: ["field:rechnung.datum"],
    });
    expect(result.model.elements["measure:bestandswert"]?.time).toEqual([
      "field:lagerbestand.stichtag",
    ]);
    expect(result.model.elements["measure:auftraege"]).not.toHaveProperty("time");
  });

  test("the KPI rules report what the data says", () => {
    expect(
      result.diagnostics
        .filter((d) => d.code.startsWith("C4V-KPI"))
        .map((d) => `${d.severity} ${d.code} ${d.target}`),
    ).toEqual([
      "warning C4V-KPI-007 measure:auftraege",
      "warning C4V-KPI-006 measure:bestandswert",
      "error C4V-KPI-003 measure:rechnungsdatum",
      "info C4V-KPI-002 measure:liefertreue",
    ]);
  });
});

describe("fiscalYearStart (spec §3)", () => {
  const files = { "catalog/data.c4v": DATA };

  test("a month from c4visual.json is the model's fiscal year start", async () => {
    const { model } = await compile(fileSet(files, `{ "dslVersion": "0", "fiscalYearStart": 4 }`));
    expect(model.fiscalYearStart).toBe(4);
    expect(fiscalYearStartOf(model)).toBe(4);
  });

  test("without it, or with no month from 1 to 12, the fiscal year starts in January", async () => {
    const { model } = await compile(fileSet(files));
    expect(model).not.toHaveProperty("fiscalYearStart");
    expect(fiscalYearStartOf(model)).toBe(1);
    for (const value of ['"4"', "0", "13", "4.5", '"april"', "null"]) {
      expect(
        workspaceFiscalYearStart(`{ "dslVersion": "0", "fiscalYearStart": ${value} }`),
        value,
      ).toBeUndefined();
    }
    expect(workspaceFiscalYearStart(undefined)).toBeUndefined();
    expect(workspaceFiscalYearStart("not json")).toBeUndefined();
  });

  test("currency and fiscal year are read together", () => {
    expect(
      workspaceSettings(`﻿{ "dslVersion": "0", "currency": "chf", "fiscalYearStart": 10 }`),
    ).toEqual({ currency: "CHF", fiscalYearStart: 10 });
    expect(workspaceSettings(`{ "dslVersion": "0" }`)).toEqual({});
  });
});
