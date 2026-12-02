/**
 * A small scenario for the change overlay, after the Scenario design: the scenario adds
 * the department Qualität with its CAQ and an interface to the MES, moves shift planning into the
 * MES (a new module, so the MES counts as changed where its modules are not drawn) and drops
 * Produktion's local Schichtplan.xlsx with its interface, drops the ERP module Einkauf, renames
 * the CRM to Kundenportal (one changed element) and renames the MES → ERP interface. The PLM
 * stays as it is.
 */

import { type CompanyModel, diff, type ModelElement } from "@c4visual/model";
import type { ViewChanges } from "@c4visual/views";
import { department, iface, model, module, system } from "./builders";

export const SCENARIO_RENAMES = { "element:crm": "element:kundenportal" } as const;

function common(): ModelElement[] {
  return [
    department("produktion", { name: "Produktion" }),
    department("it", { name: "IT" }),
    system("erp", { name: "ERP", category: "erp", owner: "it" }),
    module("erp.vertrieb", { name: "Vertrieb" }),
    system("mes", { name: "MES", category: "mes", owner: "produktion" }),
    system("plm", { name: "PLM", category: "plm", owner: "it" }),
  ];
}

/** `main` at the branch point. */
export function scenarioBase(reversed = false): CompanyModel {
  const elements = [
    ...common(),
    module("erp.einkauf", { name: "Einkauf" }),
    system("produktion.schichtplan", {
      name: "Schichtplan.xlsx",
      category: "spreadsheet",
      local: true,
    }),
    system("crm", { name: "CRM", category: "crm", owner: "it" }),
    iface("mes_erp", "mes", "erp", { name: "Auftragsdaten" }),
    iface("produktion.schichtplan_mes", "produktion.schichtplan", "mes", {
      name: "Schichten",
      local: true,
    }),
    iface("crm_erp", "crm", "erp", { name: "Kundenstamm" }),
  ];
  return build(elements, reversed);
}

/** The scenario. */
export function scenarioHead(reversed = false): CompanyModel {
  const elements = [
    ...common(),
    department("qualitaet", { name: "Qualität" }),
    module("mes.schichtplanung", { name: "Schichtplanung" }),
    system("caq", { name: "CAQ", category: "qms", owner: "qualitaet" }),
    system("kundenportal", { name: "Kundenportal", category: "crm", owner: "it" }),
    iface("mes_erp", "mes", "erp", { name: "Rückmeldungen" }),
    iface("caq_mes", "caq", "mes", { name: "Prüfergebnisse" }),
    iface("crm_erp", "kundenportal", "erp", { name: "Kundenstamm" }),
  ];
  return build(elements, reversed);
}

/**
 * The model of `elements`; `reversed` inserts them in reverse key order, so a test shows that
 * nothing depends on the order of the model's elements.
 */
function build(elements: readonly ModelElement[], reversed: boolean): CompanyModel {
  const sorted = model(...elements);
  if (!reversed) return sorted;
  const index: Record<string, ModelElement> = {};
  for (const element of Object.values(sorted.elements).reverse()) index[element.key] = element;
  return { elements: index as CompanyModel["elements"] };
}

/** The comparison from the branch point to the scenario, the rename included. */
export function scenarioChanges(reversed = false): ViewChanges {
  const base = scenarioBase(reversed);
  return { base, diff: diff(base, scenarioHead(reversed), { renamedKeys: SCENARIO_RENAMES }) };
}
