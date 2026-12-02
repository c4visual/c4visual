/**
 * The example workspace (examples/muster-fertigung), hand-built as partial models: merge and
 * this story's rules must give exactly the findings its README expects for these codes. The
 * engine's golden test covers the real files and all rules.
 */

import { merge, RULES, runRules } from "@c4visual/model";
import { expect, test } from "vitest";
import {
  actor,
  asset,
  company,
  department,
  iface,
  legalEntity,
  masterData,
  module,
  partialModel,
  process,
  role,
  site,
  system,
  transactionData,
} from "../builders";

const CODES = ["IF", "LOC", "ORG", "SYS"].map((area) => `C4V-${area}-`);
const rules = RULES.filter((rule) => CODES.some((prefix) => rule.code.startsWith(prefix)));

const steps = (...systems: readonly string[]) =>
  systems.map((system, i) => ({ id: `s${i}`, system }));

const partials = [
  partialModel(
    "catalog/organization.c4v",
    company("muster"),
    legalEntity("mf_gmbh", { line: 1 }),
    legalEntity("mf_service", { line: 2 }),
    site("werk_a", { line: 3, legalEntity: "mf_gmbh" }),
    site("werk_b", { line: 4, legalEntity: "mf_gmbh" }),
  ),
  partialModel(
    "catalog/actors.c4v",
    actor("kunde", { uses: ["webshop"] }),
    actor("lieferant", { line: 1 }),
    actor("spediteur", { line: 2, uses: ["speditionsportal"] }),
  ),
  partialModel(
    "catalog/systems.c4v",
    system("erp", { name: "ERP", category: "erp", owner: "it" }),
    ["vertrieb", "einkauf", "pps", "fibu"].map((id, i) => module(`erp.${id}`, { line: i + 1 })),
    system("crm", { line: 10, name: "CRM", category: "crm", owner: "vertrieb" }),
    system("plm", { line: 11, name: "PLM", category: "plm", owner: "konstruktion" }),
    system("cad", { line: 12, name: "CAD", category: "cad", owner: "konstruktion" }),
    system("mes", { line: 13, name: "MES", category: "mes", owner: "produktion" }),
    system("wms", { line: 14, name: "Lagerverwaltung (LVS)", category: "wms", owner: "logistik" }),
    system("dms", { line: 15, name: "DMS", category: "dms", owner: "it" }),
    system("edi", { line: 16, name: "EDI-Konverter", category: "edi", owner: "it" }),
    system("webshop", { line: 17, name: "Ersatzteil-Webshop", owner: "vertrieb" }),
    system("speditionsportal", { line: 18, name: "Speditionsportal", external: true }),
  ),
  partialModel(
    "catalog/masterdata.c4v",
    masterData("material", { name: "Materialstamm" }),
    masterData("lieferant", { line: 1, name: "Lieferantenstamm", leading: "erp" }),
    transactionData("bestellung", { line: 2, name: "Bestellung", origin: "erp.einkauf" }),
  ),
  partialModel(
    "catalog/interfaces.c4v",
    (
      [
        ["crm_erp_kunde", "crm", "erp"],
        ["erp_crm_kunde", "erp", "crm"],
        ["plm_erp_freigabe", "plm", "erp"],
        ["erp_mes_fa", "erp", "mes"],
        ["mes_erp_rm", "mes", "erp"],
        ["erp_wms", "erp", "wms"],
        ["wms_erp", "wms", "erp"],
        ["erp_edi_bestellung", "erp", "edi"],
        ["edi_lieferant_bestellung", "edi", "lieferant"],
        ["wms_spedition", "wms", "speditionsportal"],
        ["erp_dms_belege", "erp", "dms"],
      ] as const
    ).map(([id, source, target], line) =>
      iface(id, source, target, { line, protocol: "rest", carries: ["bestellung"] }),
    ),
    iface("cad_plm", "cad", "plm", { line: 20, bidirectional: true, carries: ["material"] }),
    iface("erp_kunde_lieferavis", "erp", "kunde", { line: 21, middleware: "edi", carries: ["x"] }),
    iface("erp_webshop_preise", "erp", "webshop", {
      line: 22,
      name: "Artikel und Preise (Excel-Export)",
      protocol: "manual",
      trigger: "manual",
      carries: ["material.vertrieb"],
      owner: "vertrieb",
    }),
  ),
  partialModel(
    "catalog/ot.c4v",
    asset("bde_werk_a", { kind: "terminal" }),
    asset("sps_montage", { line: 1, kind: "plc" }),
    asset("edge_werk_b", { line: 2, kind: "gateway" }),
    iface("edge_mes", "edge_werk_b", "mes", { line: 3, protocol: "mqtt", carries: ["m"] }),
    iface("bde_mes", "bde_werk_a", "mes", { line: 4, protocol: "rest", carries: ["r"] }),
    iface("sps_erp_direkt", "sps_montage", "erp", { line: 5, protocol: "db", carries: ["m"] }),
  ),
  partialModel(
    "departments/geschaeftsfuehrung/geschaeftsfuehrung.c4v",
    department("geschaeftsfuehrung", { sites: ["werk_a"] }),
    role("geschaeftsfuehrung.gf", { line: 1 }),
  ),
  partialModel(
    "departments/it/it.c4v",
    department("it", { partOf: "geschaeftsfuehrung" }),
    role("it.administrator", { line: 1 }),
  ),
  partialModel(
    "departments/einkauf/einkauf.c4v",
    department("einkauf", { partOf: "geschaeftsfuehrung", sites: ["werk_a", "werk_b"] }),
    role("einkauf.einkaeufer", {
      line: 1,
      uses: ["erp.einkauf", "dms", "einkauf.lieferantenbewertung"],
    }),
    system("einkauf.lieferantenbewertung", {
      line: 2,
      local: true,
      name: "Lieferantenbewertung.xlsx",
      category: "spreadsheet",
    }),
    iface("einkauf.erp_bewertung", "erp", "einkauf.lieferantenbewertung", {
      line: 3,
      local: true,
      name: "Umsätze je Lieferant",
      protocol: "manual",
      trigger: "manual",
      carries: ["lieferant"],
    }),
    process("p2p", {
      department: "einkauf",
      line: 4,
      steps: steps("erp.pps", "erp.einkauf", "edi", "wms", "erp.fibu"),
    }),
  ),
  partialModel(
    "departments/konstruktion/konstruktion.c4v",
    department("konstruktion", { partOf: "geschaeftsfuehrung" }),
    role("konstruktion.konstrukteur", { line: 1, uses: ["cad", "plm"] }),
  ),
  partialModel(
    "departments/logistik/logistik.c4v",
    department("logistik", { partOf: "geschaeftsfuehrung" }),
    role("logistik.lager", { line: 1, uses: ["wms"] }),
    role("logistik.versand", { line: 2, uses: ["wms", "speditionsportal"] }),
  ),
  partialModel(
    "departments/produktion/produktion.c4v",
    department("produktion", { partOf: "geschaeftsfuehrung", sites: ["werk_a", "werk_b"] }),
    role("produktion.fertigungsplaner", {
      line: 1,
      uses: ["erp.pps", "mes", "produktion.schichtplan"],
    }),
    role("produktion.maschinenbediener", { line: 2, uses: ["mes", "bde_werk_a"] }),
    system("produktion.schichtplan", {
      line: 3,
      local: true,
      name: "Schichtplan.xlsx",
      category: "spreadsheet",
    }),
    process("plan_to_produce", {
      department: "produktion",
      line: 4,
      steps: steps("erp.pps", "mes", "mes", "erp.pps"),
    }),
  ),
  partialModel(
    "departments/vertrieb/vertrieb.c4v",
    department("vertrieb", {
      partOf: "geschaeftsfuehrung",
      uses: [{ target: "dms", purpose: "Angebote und Auftragsbestätigungen ablegen" }],
    }),
    role("vertrieb.aussendienst", { line: 1, uses: ["crm"] }),
    role("vertrieb.innendienst", { line: 2, uses: ["crm", "erp.vertrieb", "erp.fibu", "dms"] }),
    process("o2c", {
      department: "vertrieb",
      line: 3,
      steps: steps("crm", "erp.vertrieb", "erp.vertrieb", "wms", "wms", "erp.fibu"),
    }),
  ),
];

test("the example merges cleanly and gives exactly the expected IF/LOC/ORG/SYS findings", () => {
  const { model, diagnostics } = merge(partials);
  expect(diagnostics).toEqual([]);
  expect(
    runRules(model, rules).map((d) => [d.severity, d.code, d.target, d.params.department]),
  ).toEqual([
    ["info", "C4V-IF-002", "interface:erp_webshop_preise", undefined],
    ["warning", "C4V-LOC-001", "element:einkauf.lieferantenbewertung", "org:einkauf"],
    ["info", "C4V-IF-002", "interface:einkauf.erp_bewertung", undefined],
    ["warning", "C4V-LOC-001", "interface:einkauf.erp_bewertung", "org:einkauf"],
    ["warning", "C4V-LOC-001", "element:produktion.schichtplan", "org:produktion"],
  ]);
});
