// Makes the import sample of the English demo company (#1027): `node scripts/demo-import-sample.mjs`. The German one (`examples/demo-company-layer/import/`) was saved by Excel; on the English company it would
// rename elements to German and add a second warehouse system, since one row is found by its name. This one has the same rows with English names, written by the product's own writer, so
// that a test can make it again and find no difference (scripts/demo-import-sample.test.mjs). What each row does is the README's table beside the German one.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const TARGET = fileURLToPath(
  new URL("../examples/demo-company-layer/translations/en/import/", import.meta.url),
);

const SYSTEMS = [
  {
    ...{
      id: "erp",
      name: "ERP",
      category: "erp",
      vendor: "Example ERP AG",
      owner: "it",
      level: "4",
    },
    ...{ url: "https://erp.muster.example", tags: "business-critical", lifecycle: "active" },
  },
  {
    id: "crm",
    name: "CRM",
    category: "crm",
    vendor: "Example CRM SE",
    owner: "vertrieb",
    level: "4",
  },
  { id: "plm", name: "PLM", category: "plm", owner: "konstruktion", level: "4" },
  {
    ...{ name: "Warehouse Management (WMS)", category: "wms", vendor: "Example WMS AG" },
    owner: "logistik",
  },
  {
    ...{ id: "caq", name: "CAQ System", category: "qms", vendor: "Example CAQ GmbH" },
    ...{
      owner: "produktion",
      description: "Inspection planning, inspection orders and complaints",
    },
    lifecycle: "active",
  },
  {
    ...{ id: "pmv", name: "Measuring Equipment Management", category: "qms" },
    ...{ vendor: "Example CAQ GmbH", owner: "produktion", lifecycle: "active" },
    description: "Calibration and monitoring of the measuring equipment",
  },
  {
    ...{ id: "etikettendruck", name: "Label Printing", category: "other" },
    ...{
      vendor: "Example Label GmbH",
      owner: "versand",
      description: "Shipping labels for packages",
    },
  },
];

const INTERFACES = [
  {
    ...{ id: "erp_mes_fa", name: "Production orders", source: "erp", target: "mes" },
    ...{ protocol: "rest", format: "json", owner: "it" },
    carries: "fertigungsauftrag, material, arbeitsplan, stueckliste.fertigung",
  },
  {
    ...{ id: "erp_dms_belege", name: "Archiving of business documents", source: "erp" },
    ...{ target: "dms", protocol: "file", format: "pdf", owner: "it" },
    description: "Invoices, purchase orders and supplier documents as PDF into the archive",
  },
  {
    ...{ id: "erp_caq_pruefauftrag", name: "Inspection orders", source: "erp", target: "caq" },
    ...{ protocol: "rest", format: "json", trigger: "event", owner: "it" },
    carries: "material, arbeitsplan",
  },
  {
    ...{ id: "caq_mes_merkmale", name: "Inspection characteristics", source: "caq", target: "mes" },
    ...{ protocol: "rest", format: "json", trigger: "event", carries: "pruefmerkmal", owner: "it" },
  },
  {
    ...{ id: "etikettendruck_wms", name: "Label data", source: "etikettendruck", target: "wms" },
    ...{ protocol: "file", format: "csv", trigger: "event", carries: "lieferschein" },
    owner: "logistik",
  },
];

/** The systems at the end: L leads, C uses. */
const MASTER_DATA = [
  {
    ...{ id: "lieferant", name: "Supplier master", key: "Supplier number" },
    ...{ maintainedBy: "einkauf", erp: "L", dms: "C" },
  },
  {
    ...{ id: "pruefmerkmal", name: "Inspection characteristic", key: "Characteristic number" },
    ...{ owner: "produktion", maintainedBy: "produktion", mes: "C", caq: "L" },
  },
  { id: "arbeitsplan", name: "Routing", maintainedBy: "produktion", erp: "L", mes: "C", caq: "C" },
];

/** The columns in the order of the import's template. */
const COLUMNS = {
  systems:
    "id name category vendor owner level sites external url tags description lifecycle".split(" "),
  interfaces:
    "id name source target bidirectional protocol format trigger middleware carries owner description".split(
      " ",
    ),
  masterData: "id name group groupId key owner maintainedBy erp mes dms caq".split(" "),
};

/** The two files by their names. */
export async function importSample() {
  await import("../apps/server/src/resolve-hooks.ts");
  const { writeCsv, writeXlsx } = await import("../packages/import/src/index.ts");
  const { getResources } = await import("../packages/i18n/src/index.ts");
  const { sheet, column } = getResources("en", "ui").import;
  const rowsOf = (kind, items) => [
    COLUMNS[kind].map((field) =>
      field === "lifecycle" ? `${column.property}: lifecycle` : (column[kind][field] ?? field),
    ),
    ...items.map((item) => COLUMNS[kind].map((field) => item[field] ?? "")),
  ];
  const systems = rowsOf("systems", SYSTEMS);
  return {
    "system-inventory.xlsx": writeXlsx([
      { name: sheet.systems, rows: systems },
      { name: sheet.interfaces, rows: rowsOf("interfaces", INTERFACES) },
      { name: sheet.masterData, rows: rowsOf("masterData", MASTER_DATA) },
    ]),
    "systems.csv": writeCsv(systems),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(TARGET, { recursive: true });
  for (const [name, data] of Object.entries(await importSample())) {
    writeFileSync(path.join(TARGET, name), data);
    console.log(`${name}  ${data.length} bytes`);
  }
}
