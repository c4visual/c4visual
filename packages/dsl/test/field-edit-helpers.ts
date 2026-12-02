// What the field and record structure planner tests share: a small catalog with fields in
// named groups, an implicit group and transaction data (a header with a line, a periodic
// snapshot), a department with `local` data, a plan that throws on a refusal, and the compiled
// model's elements and findings.

import {
  type CompanyModel,
  type DataField,
  type EditOperation,
  type FieldKey,
  merge,
  runRules,
} from "@c4visual/model";
import {
  buildPartialModels,
  isEditFailure,
  type LinkedWorkspace,
  planOperation,
} from "../src/index.js";
import type { SyncPlan } from "./edit-helpers.js";

export const SYSTEMS = "catalog/systems.c4v";
export const DATA = "catalog/masterdata.c4v";
export const VERTRIEB = "departments/vertrieb/vertrieb.c4v";

export const FILES: Readonly<Record<string, string>> = {
  [SYSTEMS]: ['system erp "ERP" {}', 'system crm "CRM" {}', ""].join("\n"),
  [DATA]: [
    'masterData kunde "Kundenstamm" {',
    '  key "Kundennummer"',
    "",
    '  group kontakt "Kontaktdaten" {',
    "    leading crm",
    "    maintainedBy vertrieb",
    '    attributes "Kundennummer", "Branche", "Branche", "Losgröße" // aus dem Altsystem',
    '    field nummer "Kundennummer" { key }',
    "  }",
    '  group kaufmaennisch "Kaufmännische Daten" {',
    "    leading erp",
    "  }",
    "}",
    "",
    'masterData arbeitsplan "Arbeitsplan" {',
    "  leading erp",
    '  attributes "Kapazität", "Kostenstelle"',
    "}",
    "",
    'masterData branche "Branchen" { leading erp }',
    "",
    'transactionData rechnung "Rechnung" {',
    "  origin erp",
    '  field nummer "Rechnungsnummer" { key }',
    '  field waehrung "Währung" { type code }',
    '  field datum "Rechnungsdatum" {',
    "    type date",
    '    value "X" "Alt"',
    "  }",
    "}",
    "",
    'transactionData rechnungsposition "Rechnungsposition" {',
    "  origin erp",
    "  partOf rechnung",
    '  field nettowert "Nettowert" {',
    "    type amount",
    '    unit "EUR"',
    "  }",
    "}",
    "",
    'transactionData gutschrift "Gutschrift" {',
    "  origin erp // aus der Faktura",
    "}",
    "",
    'transactionData lagerbestand "Lagerbestand"',
    "",
  ].join("\n"),
  [VERTRIEB]: [
    'department vertrieb "Vertrieb" {',
    '  local masterData liste "Kundenliste" {',
    "    leading erp",
    '    field nr "Nr." { key }',
    "  }",
    '  local transactionData besuch "Besuchsbericht" {',
    '    field datum "Datum" { type date }',
    "  }",
    "}",
    "",
  ].join("\n"),
};

/** A plan of one operation; throws on a refusal. */
export function planned(operation: EditOperation): SyncPlan {
  return (linked) => {
    const result = planOperation(linked, operation);
    if (isEditFailure(result)) {
      throw new Error(`${operation.op}: ${result.reason} ${JSON.stringify(result.params)}`);
    }
    return result;
  };
}

/** The merged model of a linked workspace. */
export function modelOf(linked: LinkedWorkspace): CompanyModel {
  return merge(buildPartialModels(linked)).model;
}

/** The compiled field, without its provenance. */
export function fieldOf(linked: LinkedWorkspace, key: FieldKey): Omit<DataField, "provenance"> {
  const element = modelOf(linked).elements[key];
  if (element?.kind !== "field") throw new Error(`no field ${key}`);
  const { provenance: _, ...rest } = element;
  return rest;
}

/** Every finding of the workspace (link, merge and rules) as `<code> <element>`, sorted. */
export function findings(linked: LinkedWorkspace): string[] {
  const { model, diagnostics } = merge(buildPartialModels(linked));
  return [...linked.diagnostics, ...diagnostics, ...runRules(model)]
    .map((diagnostic) => `${diagnostic.code} ${diagnostic.target ?? ""}`.trim())
    .sort();
}
