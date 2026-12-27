import { EDIT_OPERATION_KINDS, type EditOperation } from "@c4visual/model";
import { expect, test } from "vitest";
import { summarizeOperation } from "../src/operation-summary";

// The summaries of `applyOperations` (ADR-0022): `{ op, params }` with keys and plain
// values that `packages/i18n` renders (`edit.summary.<op>`).

/** One operation of every kind (`null` where a field removes). */
const SAMPLES: readonly EditOperation[] = [
  { op: "setDescription", element: "element:erp", description: null },
  { op: "ensureDepartment", department: "org:qs", name: "Qualität" },
  {
    op: "addRole",
    department: "org:einkauf",
    name: "Disponent",
    id: "disponent",
    count: 3,
    description: "Disposition",
    uses: [{ target: "element:erp", purpose: "Bestellungen" }, { target: "element:dms" }],
  },
  { op: "updateRole", role: "role:einkauf.disponent", name: "Disposition", count: null },
  { op: "addUsage", by: "org:einkauf", target: "element:dms", purpose: "Ablage" },
  { op: "removeUsage", by: "role:einkauf.disponent", target: "element:dms" },
  {
    op: "addLocalSystem",
    department: "org:einkauf",
    name: "Lieferantenliste",
    category: "spreadsheet",
    usedBy: ["org:einkauf", "role:einkauf.disponent"],
  },
  {
    op: "addLocalInterface",
    department: "org:einkauf",
    name: "Export",
    source: "element:erp",
    target: "element:einkauf.liste",
    bidirectional: false,
    protocol: "file",
    trigger: { kind: "schedule", schedule: "täglich" },
    carries: ["data:lieferant"],
  },
  {
    op: "addProcess",
    department: "org:einkauf",
    name: "Bestellung",
    bpmn: "departments/einkauf/bestellung.bpmn",
    steps: [{ name: "Bedarf melden", system: "element:erp" }, { name: "Bestellen" }],
  },
  { op: "removeDeclaration", element: "element:einkauf.liste" },
  {
    op: "linkStep",
    process: "process:o2c",
    step: "Task_Angebot",
    system: null,
    reads: ["data:kunde"],
    manual: true,
  },
  { op: "setLanePerformer", process: "process:o2c", lane: "Lane_Versand", performer: null },
  { op: "removeStep", process: "process:o2c", step: "Task_Alt" },
  { op: "setProcessBpmn", process: "process:o2c", bpmn: null },
  { op: "mapLocal", local: "element:einkauf.liste", target: "element:erp" },
  { op: "promoteLocal", local: "element:einkauf.liste", file: "catalog/systems.c4v" },
  {
    op: "setMaintainedBy",
    group: "data:kunde.kontakt",
    department: "org:vertrieb",
    maintains: false,
  },
  { op: "setDepartmentPartOf", department: "org:d", partOf: "org:parent" },
  { op: "setDepartmentSites", department: "org:d", sites: ["org:north"] },
  { op: "setProcessCategory", process: "process:p", category: "support" },
  { op: "setProcessCapabilities", process: "process:p", capabilities: ["capability:sales"] },
  {
    op: "addSystem",
    name: "MES",
    id: "mes",
    category: "mes",
    owner: "org:it",
    level: 3,
    sites: ["org:werk_a", "org:werk_b"],
    external: false,
    tags: ["geschäftskritisch"],
  },
  {
    op: "addInterface",
    name: "Fertigungsaufträge",
    source: "element:erp",
    target: "element:mes",
    trigger: { kind: "schedule", schedule: "alle 15 Minuten" },
    carries: ["data:fertigungsauftrag"],
    middleware: "element:edi",
  },
  {
    op: "addMasterData",
    name: "Materialstamm",
    id: "material",
    key: "Materialnummer",
    owner: "org:produktion",
  },
  {
    op: "addMasterDataGroup",
    object: "data:material",
    name: "Dispositionsdaten",
    leading: "element:erp",
    maintainedBy: ["org:produktion"],
    consumers: ["element:mes", "element:wms"],
    attributes: ["Losgröße"],
  },
  {
    op: "setElementField",
    element: "interface:auftrag",
    trigger: { kind: "schedule", schedule: "stündlich" },
  },
  { op: "setProperty", element: "element:erp", key: "lifecycle", value: "active" },
  { op: "addTransactionData", name: "Kundenauftrag", id: "kundenauftrag", origin: "element:erp" },
  { op: "setOrigin", data: "data:kundenauftrag", origin: "element:erp.sd" },
  { op: "addSite", name: "Werk A", id: "werk_a", city: "Musterstadt" },
  { op: "addCapability", name: "Beschaffung", parent: "capability:supply_chain" },
  { op: "supportCapability", element: "element:erp.pps", capability: "capability:planung" },
  { op: "renameProcess", process: "process:p", name: "Sonderbedarf bestellen" },
  {
    op: "addMeasure",
    department: "org:controlling",
    name: "Nettoumsatz",
    unit: "EUR",
    direction: "up",
    aliases: ["Umsatz"],
  },
  {
    op: "addReport",
    department: "org:controlling",
    name: "Monatsbericht",
    system: "element:bi",
    measures: ["measure:nettoumsatz"],
    recipients: ["org:geschaeftsfuehrung"],
    schedule: "monatlich",
  },
  { op: "setMeasureField", measure: "measure:nettoumsatz", target: null },
  { op: "setReportField", report: "report:monatsbericht", recipients: [] },
  {
    op: "addField",
    data: "data:kunde.allgemein",
    name: "Branche",
    type: "code",
    values: [{ code: "MB", label: "Maschinenbau" }, { code: "AU" }],
    aliases: ["Industry"],
  },
  { op: "attributesToFields", data: "data:material.dispo" },
  { op: "setGrain", data: "data:rechnungsposition", grain: null },
  { op: "setPartOf", data: "data:rechnungsposition", partOf: "data:rechnung" },
  { op: "setSnapshot", data: "data:lagerbestand", snapshot: "periodic" },
  {
    op: "addSchema",
    name: "dbo",
    system: "element:erp.db",
    landing: { database: "BIDW", schema: "raw_erp" },
  },
  {
    op: "addTable",
    schema: "schema:erp_dbo",
    name: "RECHNUNGSKOPF",
    holds: ["data:rechnung", "site"],
    columns: [
      { name: "RECHNUNG_NR", key: true, maps: ["field:rechnung.nummer"] },
      { name: "DATUM" },
    ],
  },
  {
    op: "addColumn",
    table: "schema:erp_dbo.rechnungskopf",
    name: "KUNDEN_NR",
    maps: ["field:rechnung.kunde", "field:kunde.nummer"],
  },
  { op: "setSchemaField", schema: "schema:erp_dbo", database: null },
  { op: "setTableField", table: "schema:erp_dbo.rechnungskopf", loadsFrom: [] },
  { op: "setColumnField", column: "schema:erp_dbo.rechnungskopf.nummer", key: false },
  {
    op: "addValueStream",
    name: "Order-to-Cash",
    id: "o2c",
    stages: [{ name: "Auftrag" }, { name: "Versand", id: "versand" }],
  },
  { op: "addStage", valueStream: "valueStream:o2c", name: "Rechnung", before: "stage:o2c.versand" },
  { op: "setProcessStage", process: "process:o2c", valueStream: "valueStream:o2c", stage: null },
  { op: "addFollowUp", process: "process:o2c", followUp: "process:versand" },
  { op: "removeFollowUp", process: "process:o2c", followUp: "process:versand" },
  { op: "declineHandOff", process: "process:o2c", followUp: "process:reklamation" },
  { op: "removeProcess", process: "process:o2c", removeReferences: true },
  { op: "archiveProcess", process: "process:o2c" },
  { op: "restoreProcess", process: "process:o2c" },
  { op: "setProcessReviewStatus", process: "process:o2c", status: "approved" },
  {
    op: "addDocument",
    department: "org:vertrieb",
    name: "Angebot schreiben",
    kind: "work_instruction",
    url: "https://dms.example/1",
    describes: [
      { target: "process:o2c", step: "Task_Angebot" },
      { target: "process:o2c" },
      { target: "process:mahnung" },
    ],
  },
  { op: "renameDocument", document: "document:vertrieb.angebot", name: "Angebote" },
  { op: "setDocumentField", document: "document:vertrieb.angebot", describes: [] },
  { op: "removeDocument", document: "document:vertrieb.angebot" },
];

/** The summary of the sample of `op`. */
function summaryOf(op: EditOperation["op"]) {
  const operation = SAMPLES.find((sample) => sample.op === op);
  if (operation === undefined) throw new Error(`no sample of ${op}`);
  return summarizeOperation(operation);
}

test("every kind has a sample", () => {
  expect(SAMPLES.map(({ op }) => op)).toEqual([...EDIT_OPERATION_KINDS]);
});

test("params are keys and plain values, by name", () => {
  for (const operation of SAMPLES) {
    const { op, params } = summarizeOperation(operation);
    expect(op).toBe(operation.op);
    const names = Object.keys(params);
    expect(names, op).toEqual([...names].sort());
    for (const value of Object.values(params)) {
      const plain =
        ["string", "number", "boolean"].includes(typeof value) ||
        (Array.isArray(value) && value.every((item) => typeof item === "string"));
      expect(plain, `${op}: ${JSON.stringify(value)}`).toBe(true);
    }
  }
});

test("lists flatten to keys or names, and removed fields are named", () => {
  const [setDescription, , addRole, updateRole, , , , addLocalInterface, addProcess, , linkStep] =
    SAMPLES.map(summarizeOperation);
  expect(setDescription?.params).toEqual({ element: "element:erp", removed: ["description"] });
  expect(addRole?.params).toEqual({
    count: 3,
    department: "org:einkauf",
    description: "Disposition",
    id: "disponent",
    name: "Disponent",
    uses: ["element:erp", "element:dms"],
  });
  expect(updateRole?.params).toEqual({
    name: "Disposition",
    removed: ["count"],
    role: "role:einkauf.disponent",
  });
  expect(addLocalInterface?.params).toMatchObject({ schedule: "täglich", trigger: "schedule" });
  expect(addProcess?.params.steps).toEqual(["Bedarf melden", "Bestellen"]);
  expect(linkStep?.params).toEqual({
    manual: true,
    process: "process:o2c",
    reads: ["data:kunde"],
    removed: ["system"],
    step: "Task_Angebot",
  });
});

test("a document names what it belongs to, each process once (#562)", () => {
  expect(summaryOf("addDocument").params).toEqual({
    department: "org:vertrieb",
    describes: ["process:o2c", "process:mahnung"],
    kind: "work_instruction",
    name: "Angebot schreiben",
    url: "https://dms.example/1",
  });
});

test("linkStep names the called process, or that its link goes (#488)", () => {
  const link = { op: "linkStep", process: "process:o2c", step: "Task_Angebot" } as const;
  expect(summarizeOperation({ ...link, calls: "process:ware_pruefen" }).params).toEqual({
    calls: "process:ware_pruefen",
    process: "process:o2c",
    step: "Task_Angebot",
  });
  expect(summarizeOperation({ ...link, calls: null }).params).toEqual({
    process: "process:o2c",
    removed: ["calls"],
    step: "Task_Angebot",
  });
});

test("setMaintainedBy summarizes as { group, department, maintains } (ADR-0026)", () => {
  expect(
    summarizeOperation(SAMPLES.find(({ op }) => op === "setMaintainedBy") as EditOperation),
  ).toEqual({
    op: "setMaintainedBy",
    params: { department: "org:vertrieb", group: "data:kunde.kontakt", maintains: false },
  });
});

test("catalog operations (ADR-0032): plain fields, key lists and the flattened trigger", () => {
  const [addSystem, addInterface] = [summaryOf("addSystem"), summaryOf("addInterface")];
  expect(addSystem?.params).toEqual({
    category: "mes",
    external: false,
    id: "mes",
    level: 3,
    name: "MES",
    owner: "org:it",
    sites: ["org:werk_a", "org:werk_b"],
    tags: ["geschäftskritisch"],
  });
  expect(addInterface?.params).toEqual({
    carries: ["data:fertigungsauftrag"],
    middleware: "element:edi",
    name: "Fertigungsaufträge",
    schedule: "alle 15 Minuten",
    source: "element:erp",
    target: "element:mes",
    trigger: "schedule",
  });
});

test("Stammdaten operations (ADR-0032): the object, the leading system and key lists", () => {
  expect(summaryOf("addMasterData").params).toEqual({
    id: "material",
    key: "Materialnummer",
    name: "Materialstamm",
    owner: "org:produktion",
  });
  expect(summaryOf("addMasterDataGroup").params).toEqual({
    attributes: ["Losgröße"],
    consumers: ["element:mes", "element:wms"],
    leading: "element:erp",
    maintainedBy: ["org:produktion"],
    name: "Dispositionsdaten",
    object: "data:material",
  });
});

test("transaction data operations (ADR-0032 update 2026-11-14): the object and its origin", () => {
  expect(summaryOf("addTransactionData").params).toEqual({
    id: "kundenauftrag",
    name: "Kundenauftrag",
    origin: "element:erp",
  });
  expect(summaryOf("setOrigin").params).toEqual({
    data: "data:kundenauftrag",
    origin: "element:erp.sd",
  });
});

test("site and capability operations (ADR-0032 update 2026-11-14)", () => {
  expect(summaryOf("addSite").params).toEqual({
    city: "Musterstadt",
    id: "werk_a",
    name: "Werk A",
  });
  expect(summaryOf("addCapability").params).toEqual({
    name: "Beschaffung",
    parent: "capability:supply_chain",
  });
  expect(summaryOf("supportCapability").params).toEqual({
    capability: "capability:planung",
    element: "element:erp.pps",
  });
});

test("the import's field operations (ADR-0032): the element and its one field, or the property", () => {
  expect(summaryOf("setElementField").params).toEqual({
    element: "interface:auftrag",
    schedule: "stündlich",
    trigger: "schedule",
  });
  expect(
    summarizeOperation({
      op: "setElementField",
      element: "data:material.dispo",
      consumers: ["element:mes", "element:wms"],
    }).params,
  ).toEqual({ consumers: ["element:mes", "element:wms"], element: "data:material.dispo" });
  expect(
    summarizeOperation({ op: "setElementField", element: "element:erp", external: false }).params,
  ).toEqual({ element: "element:erp", external: false });
  expect(summaryOf("setProperty").params).toEqual({
    element: "element:erp",
    key: "lifecycle",
    value: "active",
  });
  // A cleared field is in `removed`, an empty list stays the field's value.
  expect(
    summarizeOperation({ op: "setElementField", element: "element:erp", vendor: null }).params,
  ).toEqual({ element: "element:erp", removed: ["vendor"] });
  expect(
    summarizeOperation({ op: "setElementField", element: "element:erp", sites: [] }).params,
  ).toEqual({ element: "element:erp", sites: [] });
  expect(
    summarizeOperation({ op: "setProperty", element: "org:werk_a", key: "cost", value: null })
      .params,
  ).toEqual({ element: "org:werk_a", key: "cost", removed: ["value"] });
});

test("the KPI and report operations: plain fields, key lists and removed fields", () => {
  expect(summaryOf("addReport").params).toEqual({
    department: "org:controlling",
    measures: ["measure:nettoumsatz"],
    name: "Monatsbericht",
    recipients: ["org:geschaeftsfuehrung"],
    schedule: "monatlich",
    system: "element:bi",
  });
  expect(summaryOf("setMeasureField").params).toEqual({
    measure: "measure:nettoumsatz",
    removed: ["target"],
  });
  expect(summaryOf("setReportField").params).toEqual({
    recipients: [],
    report: "report:monatsbericht",
  });
});

test("the field operations: a code list summarizes as its codes", () => {
  expect(summaryOf("addField").params).toEqual({
    aliases: ["Industry"],
    data: "data:kunde.allgemein",
    name: "Branche",
    type: "code",
    values: ["MB", "AU"],
  });
  expect(summaryOf("setGrain").params).toEqual({
    data: "data:rechnungsposition",
    removed: ["grain"],
  });
  expect(
    summarizeOperation({
      op: "setElementField",
      element: "field:kunde.branche",
      values: [{ code: "MB" }],
    }).params,
  ).toEqual({ element: "field:kunde.branche", values: ["MB"] });
});

test("the schema operations: columns by their names, maps by the field it ends at", () => {
  expect(summaryOf("addSchema").params).toEqual({
    landing: ["BIDW", "raw_erp"],
    name: "dbo",
    system: "element:erp.db",
  });
  expect(summaryOf("addTable").params).toEqual({
    columns: ["RECHNUNG_NR", "DATUM"],
    holds: ["data:rechnung", "site"],
    name: "RECHNUNGSKOPF",
    schema: "schema:erp_dbo",
  });
  expect(summaryOf("addColumn").params).toEqual({
    maps: "field:kunde.nummer",
    name: "KUNDEN_NR",
    table: "schema:erp_dbo.rechnungskopf",
  });
  expect(summaryOf("setSchemaField").params).toEqual({
    removed: ["database"],
    schema: "schema:erp_dbo",
  });
  expect(summaryOf("setColumnField").params).toEqual({
    column: "schema:erp_dbo.rechnungskopf.nummer",
    key: false,
  });
  expect(
    summarizeOperation({
      op: "setColumnField",
      column: "schema:erp_dbo.rechnungskopf.nummer",
      maps: ["field:rechnung.nummer"],
    }).params,
  ).toEqual({ column: "schema:erp_dbo.rechnungskopf.nummer", maps: "field:rechnung.nummer" });
});

test("the value stream operations: stages by their names, a cleared place as removed", () => {
  expect(summaryOf("addValueStream").params).toEqual({
    id: "o2c",
    name: "Order-to-Cash",
    stages: ["Auftrag", "Versand"],
  });
  expect(summaryOf("setProcessStage").params).toEqual({
    process: "process:o2c",
    removed: ["stage"],
    valueStream: "valueStream:o2c",
  });
  expect(summaryOf("declineHandOff").params).toEqual({
    followUp: "process:reklamation",
    process: "process:o2c",
  });
});

test("a measure's data links: paths by the field they end at, a formula by its operands", () => {
  const summary = (fields: Record<string, unknown>) =>
    summarizeOperation({
      op: "setMeasureField",
      measure: "measure:nettoumsatz",
      ...fields,
    } as EditOperation).params;
  expect(summary({ from: "field:rechnungsposition.nettowert" })).toEqual({
    from: "field:rechnungsposition.nettowert",
    measure: "measure:nettoumsatz",
  });
  expect(summary({ time: ["field:rechnung.kunde", "field:kunde.datum"] })).toEqual({
    measure: "measure:nettoumsatz",
    time: "field:kunde.datum",
  });
  expect(
    summary({ by: [["field:rechnung.kunde", "field:kunde.branche"], ["field:rechnung.werk"]] }),
  ).toEqual({ by: ["field:kunde.branche", "field:rechnung.werk"], measure: "measure:nettoumsatz" });
  expect(
    summary({ where: [{ path: ["field:rechnung.art"], operator: "notIn", values: ["IC"] }] }),
  ).toEqual({ measure: "measure:nettoumsatz", where: ["field:rechnung.art"] });
  expect(
    summary({
      formula: {
        operands: [{ measure: "measure:umsatz" }, { measure: "measure:storno" }, { number: "2" }],
        operators: ["-", "-"],
      },
    }),
  ).toEqual({ formula: ["measure:umsatz", "measure:storno"], measure: "measure:nettoumsatz" });
  expect(summary({ by: [] })).toEqual({ by: [], measure: "measure:nettoumsatz" });
  expect(summary({ formula: null })).toEqual({
    measure: "measure:nettoumsatz",
    removed: ["formula"],
  });
});
