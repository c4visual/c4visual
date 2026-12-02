import { AstUtils } from "langium";
import { expect, test } from "vitest";
import {
  declarationKeyword,
  declarationPath,
  elementKeyOf,
  namespaceOf,
  scopingDepartment,
} from "../src/index.js";
import { parseValid } from "./helpers.js";

// Element keys of declarations (spec §4), as `@c4visual/model` uses them. The builder (#6) gives
// every element this key, so references resolve to exactly the key of their target.

const file = parseValid(`
company muster "Muster" {
  legalEntity mf_gmbh "Muster GmbH"
  site werk_a "Werk A"
}
actor kunde "Kunde"
system erp "ERP" {
  module pps "PPS"
  container app "App" { component api "API" }
}
masterData material "Material" { group dispo "Dispo" }
transactionData auftrag "Auftrag"
interface erp_mes erp -> mes "I"
capability supply_chain "Supply Chain" { capability beschaffung "Beschaffung" }
zone ot_werk_b "OT Süd"
asset cnc_01 "CNC"
department einkauf "Einkauf" {
  role einkaeufer "Einkäufer/in"
  local system bewertung "Bewertung" { module m "M"  container c "C" { component k "K" } }
  local interface erp_bewertung erp -> bewertung "I"
  local masterData liste "Liste" { group g "G" }
  local transactionData beleg "Beleg"
  process p2p "Procure-to-Pay" {
    lane L { role einkaeufer }
    step bestellen "Bestellen"
  }
}`);

const nodes = AstUtils.streamAst(file).toArray();

test("every keyed declaration has its key; steps, lanes and statements have none", () => {
  expect(nodes.map(elementKeyOf).filter((key) => key !== undefined)).toEqual([
    "org:muster",
    "org:mf_gmbh",
    "org:werk_a",
    "element:kunde",
    "element:erp",
    "element:erp.pps",
    "element:erp.app",
    "element:erp.app.api",
    "data:material",
    "data:material.dispo",
    "data:auftrag",
    "interface:erp_mes",
    "capability:supply_chain",
    "capability:beschaffung",
    "element:ot_werk_b",
    "element:cnc_01",
    "org:einkauf",
    "role:einkauf.einkaeufer",
    "element:einkauf.bewertung",
    "element:einkauf.bewertung.m",
    "element:einkauf.bewertung.c",
    "element:einkauf.bewertung.c.k",
    "interface:einkauf.erp_bewertung",
    "data:einkauf.liste",
    "data:einkauf.liste.g",
    "data:einkauf.beleg",
    "process:p2p",
  ]);
});

test("paths, namespaces and keywords agree with the keys", () => {
  for (const node of nodes) {
    const key = elementKeyOf(node);
    if (key === undefined) {
      expect([declarationPath(node), namespaceOf(node), declarationKeyword(node)]).toEqual([
        undefined,
        undefined,
        undefined,
      ]);
    } else {
      expect(`${namespaceOf(node)}:${declarationPath(node)}`).toBe(key);
      expect(declarationKeyword(node)).toBeTypeOf("string");
    }
  }
  const group = nodes.find((node) => elementKeyOf(node) === "data:material.dispo");
  expect(group && declarationKeyword(group)).toBe("group");
});

test("roles and local declarations with their parts are scoped by their department", () => {
  const scoped = nodes
    .filter((node) => scopingDepartment(node) !== undefined)
    .map((node) => [elementKeyOf(node), scopingDepartment(node)?.name]);
  expect(scoped).toEqual([
    ["role:einkauf.einkaeufer", "einkauf"],
    ["element:einkauf.bewertung", "einkauf"],
    ["element:einkauf.bewertung.m", "einkauf"],
    ["element:einkauf.bewertung.c", "einkauf"],
    ["element:einkauf.bewertung.c.k", "einkauf"],
    ["interface:einkauf.erp_bewertung", "einkauf"],
    ["data:einkauf.liste", "einkauf"],
    ["data:einkauf.liste.g", "einkauf"],
    ["data:einkauf.beleg", "einkauf"],
  ]);
});
