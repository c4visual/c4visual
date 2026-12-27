// The pure parts of features/edit (web-edit-plumbing): form operations checked by
// EditOperationSchema, the field a refusal marks, the submit modes and request bodies, the
// plain-language preview, every summary and every planner reason in German and English, and the
// error mapping of the edit routes.
import { type EditPreview, REFUSAL_REASONS } from "@c4visual/api-contract";
import { summarizeOperation } from "@c4visual/engine";
import { getResources, type Locale, locales } from "@c4visual/i18n";
import {
  EDIT_FAILURE_REASONS,
  EDIT_OPERATION_KINDS,
  type EditFailure,
  type EditOperation,
  type OperationSummary,
} from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { type EditProblemContext, editProblem, editProblemText } from "../src/features/edit/errors";
import type { EditTextOptions } from "../src/features/edit/labels";
import { checkOperations, failedField } from "../src/features/edit/operations";
import {
  editPreviewText,
  MAX_FOOTER_SUMMARIES,
  MAX_PANEL_SUMMARIES,
  sectionChangeLine,
  shownSummaries,
  suggestedTitle,
  summaryKey,
  summaryText,
} from "../src/features/edit/preview-text";
import {
  appendOperationsRequest,
  commitEditsRequest,
  editSubmitModes,
  operationsProposalRequest,
  submitBlocker,
  submittedText,
} from "../src/features/edit/submit";
import { createI18n } from "../src/i18n";
import { ApiRequestError } from "../src/lib/api";
import {
  BASE_COMMIT,
  MEDIENBRUCH,
  MODEL,
  NEW_COMMIT,
  REF_ERROR,
  SHADOW_IT,
} from "./review-fixtures";

const I18N = { de: createI18n("de"), en: createI18n("en") } as const;

function options(locale: Locale = "de", extra: Partial<EditTextOptions> = {}): EditTextOptions {
  return { t: I18N[locale].t, locale, audience: "keyuser", model: MODEL, ...extra };
}

const NAMES = {
  names: {
    "capability:beschaffung": "Beschaffung",
    "capability:supply_chain": "Supply Chain",
    "data:kundenauftrag": "Kundenauftrag",
    "data:material": "Materialstamm",
    "element:crm": "CRM",
    "interface:auftrag": "Fertigungsauftrag",
    "element:vertrieb.angebotsliste": "Angebotsliste",
    "org:vertrieb": "Vertrieb",
    "org:leitung": "Geschäftsführung",
    "capability:vertrieb": "Vertrieb & Service",
    "org:werk_a": "Werk A",
    "org:werk_b": "Werk B",
    "role:vertrieb.innendienst": "Innendienst",
    "measure:nettoumsatz": "Nettoumsatz",
    "measure:umsatz": "Umsatz",
    "report:monatsbericht": "Monatsbericht",
    "field:kundenauftrag.nummer": "Auftragsnummer",
    "field:kundenauftrag.waehrung": "Währung",
    "schema:erp_dbo": "dbo",
    "schema:erp_dbo.kopf": "RECHNUNGSKOPF",
    "schema:erp_dbo.kopf.nummer": "RECHNUNG_NR",
    "process:auftrag": "Auftrag erfassen",
    "process:versand": "Versand planen",
    "valueStream:o2c": "Order-to-Cash",
    "stage:o2c.auftrag": "Auftrag",
    "stage:o2c.versand": "Versand",
  },
  parents: {},
  steps: {},
} as const;

const OPERATION: EditOperation = {
  op: "setDescription",
  element: "element:crm",
  description: "Kundenbeziehungen und Angebote",
};

const PREVIEW: EditPreview = {
  baseCommit: BASE_COMMIT,
  planHash: "planhash-0001",
  files: [{ path: "departments/vertrieb/vertrieb.c4v", change: "modified" }],
  changes: {
    added: [{ key: "element:vertrieb.angebotsliste", kind: "system", department: "org:vertrieb" }],
    removed: [],
    changed: [
      {
        key: "element:crm",
        kind: "system",
        fields: [{ type: "value", path: ["description"], after: "Kundenbeziehungen" }],
      },
    ],
  },
  renamedKeys: {},
  introduced: [SHADOW_IT],
  resolved: [MEDIENBRUCH],
  names: NAMES.names,
  parents: {},
  steps: {},
  summaries: [
    { op: "setDescription", params: { description: "x", element: "element:crm" } },
    { op: "addLocalSystem", params: { department: "org:vertrieb", name: "Angebotsliste" } },
  ],
  canSubmit: true,
};

/** A sample: the summary engine's `summarizeOperation` writes for a typed operation. */
function sample(operation: EditOperation, german: string): readonly [OperationSummary, string] {
  return [summarizeOperation(operation), german];
}

/** One summary per kind and variant, built from typed operations as the server builds them. */
const SUMMARIES: readonly (readonly [OperationSummary, string])[] = [
  sample(
    { op: "setDescription", element: "element:crm", description: "Neu" },
    "Beschreibung von CRM ändern",
  ),
  sample(
    { op: "setDescription", element: "element:crm", description: null },
    "Beschreibung von CRM entfernen",
  ),
  sample(
    { op: "ensureDepartment", department: "org:vertrieb", name: "Vertrieb" },
    "Abteilung „Vertrieb“ anlegen, falls es sie noch nicht gibt",
  ),
  sample(
    { op: "addRole", department: "org:vertrieb", name: "Innendienst" },
    "Rolle „Innendienst“ in Vertrieb anlegen",
  ),
  sample(
    {
      op: "addRole",
      department: "org:vertrieb",
      name: "Innendienst",
      uses: [{ target: "element:crm" }, { target: "element:erp", purpose: "Aufträge" }],
    },
    "Rolle „Innendienst“ in Vertrieb anlegen; sie nutzt CRM, ERP",
  ),
  sample(
    { op: "updateRole", role: "role:vertrieb.innendienst", name: "Innendienst Nord", count: 4 },
    "Rolle Innendienst: Name „Innendienst Nord“, Anzahl 4",
  ),
  sample(
    { op: "updateRole", role: "role:vertrieb.innendienst", name: "Innendienst Nord" },
    "Rolle Innendienst umbenennen in „Innendienst Nord“",
  ),
  sample(
    { op: "updateRole", role: "role:vertrieb.innendienst", count: 1 },
    "Anzahl der Rolle Innendienst auf 1 setzen",
  ),
  sample(
    { op: "updateRole", role: "role:vertrieb.innendienst", count: null },
    "Anzahl der Rolle Innendienst entfernen",
  ),
  sample(
    { op: "updateRole", role: "role:vertrieb.innendienst", name: "Innendienst Nord", count: null },
    "Rolle Innendienst umbenennen in „Innendienst Nord“ und die Anzahl entfernen",
  ),
  sample(
    { op: "addUsage", by: "org:vertrieb", target: "element:crm" },
    "Vertrieb nutzt künftig CRM",
  ),
  sample(
    { op: "addUsage", by: "org:vertrieb", target: "element:crm", purpose: "Angebote" },
    "Vertrieb nutzt künftig CRM (Angebote)",
  ),
  sample(
    { op: "removeUsage", by: "org:vertrieb", target: "element:crm" },
    "Vertrieb nutzt CRM nicht mehr",
  ),
  sample(
    { op: "addLocalSystem", department: "org:vertrieb", name: "Angebotsliste" },
    "Eigenes Werkzeug „Angebotsliste“ für Vertrieb erfassen",
  ),
  // The users of a new tool are named, so the preview says which role uses it.
  sample(
    {
      op: "addLocalSystem",
      department: "org:vertrieb",
      name: "Angebotsliste",
      usedBy: ["role:vertrieb.innendienst"],
    },
    "Eigenes Werkzeug „Angebotsliste“ für Vertrieb erfassen, genutzt von Innendienst",
  ),
  sample(
    {
      op: "addLocalInterface",
      department: "org:vertrieb",
      name: "Angebot CRM → ERP",
      source: "element:crm",
      target: "element:erp",
    },
    "Schnittstelle „Angebot CRM → ERP“ von CRM nach ERP erfassen",
  ),
  sample(
    {
      op: "addLocalInterface",
      department: "org:vertrieb",
      name: "Angebot CRM → ERP",
      source: "element:crm",
      target: "element:erp",
      protocol: "manual",
      carries: ["data:angebot"],
    },
    "Manuelle Übergabe „Angebot CRM → ERP“ von CRM nach ERP dokumentieren",
  ),
  sample(
    { op: "addSystem", name: "MES", id: "mes", category: "mes", sites: ["org:werk_a"] },
    "System „MES“ in den Katalog aufnehmen",
  ),
  sample(
    {
      op: "addInterface",
      name: "Angebote",
      source: "element:crm",
      target: "element:erp",
      carries: ["data:angebot"],
    },
    "Schnittstelle „Angebote“ von CRM nach ERP in den Katalog aufnehmen",
  ),
  sample(
    {
      op: "addInterface",
      name: "Angebote",
      source: "element:crm",
      target: "element:erp",
      protocol: "manual",
    },
    "Manuelle Übergabe „Angebote“ von CRM nach ERP in den Katalog aufnehmen",
  ),
  sample(
    { op: "addMasterData", name: "Materialstamm", key: "Materialnummer", owner: "org:vertrieb" },
    "Stammdatenobjekt „Materialstamm“ in den Katalog aufnehmen",
  ),
  sample(
    {
      op: "addMasterDataGroup",
      object: "data:material",
      name: "Vertriebsdaten",
      leading: "element:crm",
      maintainedBy: ["org:vertrieb"],
      consumers: ["element:erp"],
    },
    "Datengruppe „Vertriebsdaten“ mit dem führenden System CRM zu Materialstamm hinzufügen",
  ),
  sample(
    { op: "addMasterDataGroup", object: "data:material", leading: "element:erp" },
    "ERP als führendes System von Materialstamm festlegen",
  ),
  // One text per field of setElementField, and setProperty.
  sample(
    { op: "setElementField", element: "element:erp", name: "SAP S/4HANA" },
    "ERP in „SAP S/4HANA“ umbenennen",
  ),
  sample(
    { op: "setElementField", element: "element:erp", category: "spreadsheet" },
    "Kategorie von ERP auf Tabellenkalkulation setzen",
  ),
  sample(
    { op: "setElementField", element: "element:erp", vendor: "SAP" },
    "Hersteller von ERP auf „SAP“ setzen",
  ),
  sample(
    { op: "setElementField", element: "element:erp", owner: "org:vertrieb" },
    "Vertrieb als verantwortliche Abteilung von ERP festlegen",
  ),
  sample(
    { op: "setElementField", element: "element:erp", level: 3 },
    "ISA-95-Ebene von ERP auf 3 setzen",
  ),
  sample(
    { op: "setElementField", element: "element:erp", sites: ["org:werk_a", "org:werk_b"] },
    "Standorte von ERP auf Werk A, Werk B setzen",
  ),
  sample(
    { op: "setElementField", element: "element:erp", external: true },
    "ERP als extern betrieben kennzeichnen",
  ),
  sample(
    { op: "setElementField", element: "element:erp", external: false },
    "ERP nicht mehr als extern betrieben kennzeichnen",
  ),
  sample(
    { op: "setElementField", element: "element:erp", url: "https://erp.example" },
    "URL von ERP auf https://erp.example setzen",
  ),
  sample(
    { op: "setElementField", element: "element:erp", tags: ["kritisch", "cloud"] },
    "Tags von ERP auf kritisch, cloud setzen",
  ),
  sample(
    { op: "setElementField", element: "element:erp", description: "Auftragsabwicklung" },
    "Beschreibung von ERP ändern",
  ),
  sample(
    { op: "setElementField", element: "interface:auftrag", protocol: "file" },
    "Protokoll von Fertigungsauftrag auf Dateiaustausch setzen",
  ),
  sample(
    { op: "setElementField", element: "interface:auftrag", format: "xml" },
    "Format von Fertigungsauftrag auf XML setzen",
  ),
  sample(
    { op: "setElementField", element: "interface:auftrag", trigger: { kind: "ondemand" } },
    "Auslöser von Fertigungsauftrag auf Bei Bedarf setzen",
  ),
  sample(
    {
      op: "setElementField",
      element: "interface:auftrag",
      trigger: { kind: "schedule", schedule: "stündlich" },
    },
    "Fertigungsauftrag zeitgesteuert auslösen (stündlich)",
  ),
  sample(
    { op: "setElementField", element: "interface:auftrag", middleware: "element:crm" },
    "Fertigungsauftrag über CRM laufen lassen",
  ),
  sample(
    { op: "setElementField", element: "interface:auftrag", carries: ["data:angebot"] },
    "Daten von Fertigungsauftrag auf Angebot setzen",
  ),
  sample(
    { op: "setElementField", element: "data:material", key: "Materialnummer" },
    "Schlüssel von Materialstamm auf „Materialnummer“ setzen",
  ),
  sample(
    { op: "setElementField", element: "data:material", consumers: ["element:erp", "element:crm"] },
    "Konsumenten von Materialstamm auf ERP, CRM setzen",
  ),
  sample(
    { op: "setElementField", element: "data:material", attributes: ["Benennung", "Gewicht"] },
    "Attribute von Materialstamm auf Benennung, Gewicht setzen",
  ),
  sample(
    { op: "setProperty", element: "element:erp", key: "lifecycle", value: "active" },
    "Eigenschaft „lifecycle“ von ERP auf „active“ setzen",
  ),
  // A cleared field (null, an empty list) and a removed property.
  sample(
    { op: "setElementField", element: "element:erp", category: null },
    "Kategorie von ERP entfernen",
  ),
  sample(
    { op: "setElementField", element: "element:erp", vendor: null },
    "Hersteller von ERP entfernen",
  ),
  sample(
    { op: "setElementField", element: "element:erp", owner: null },
    "Verantwortliche Abteilung von ERP entfernen",
  ),
  sample(
    { op: "setElementField", element: "element:erp", level: null },
    "ISA-95-Ebene von ERP entfernen",
  ),
  sample(
    { op: "setElementField", element: "element:erp", sites: [] },
    "Standorte von ERP entfernen",
  ),
  sample({ op: "setElementField", element: "element:erp", url: null }, "URL von ERP entfernen"),
  sample({ op: "setElementField", element: "element:erp", tags: [] }, "Tags von ERP entfernen"),
  sample(
    { op: "setElementField", element: "element:erp", description: null },
    "Beschreibung von ERP entfernen",
  ),
  sample(
    { op: "setElementField", element: "interface:auftrag", protocol: null },
    "Protokoll von Fertigungsauftrag entfernen",
  ),
  sample(
    { op: "setElementField", element: "interface:auftrag", format: null },
    "Format von Fertigungsauftrag entfernen",
  ),
  sample(
    { op: "setElementField", element: "interface:auftrag", trigger: null },
    "Auslöser von Fertigungsauftrag entfernen",
  ),
  sample(
    { op: "setElementField", element: "interface:auftrag", middleware: null },
    "Middleware von Fertigungsauftrag entfernen",
  ),
  sample(
    { op: "setElementField", element: "interface:auftrag", carries: [] },
    "Daten von Fertigungsauftrag entfernen",
  ),
  sample(
    { op: "setElementField", element: "data:material", key: null },
    "Schlüssel von Materialstamm entfernen",
  ),
  sample(
    { op: "setElementField", element: "data:material", consumers: [] },
    "Konsumenten von Materialstamm entfernen",
  ),
  sample(
    { op: "setElementField", element: "data:material", attributes: [] },
    "Attribute von Materialstamm entfernen",
  ),
  sample(
    { op: "setProperty", element: "capability:vertrieb", key: "criticality", value: null },
    "Eigenschaft „criticality“ von Vertrieb & Service entfernen",
  ),
  sample(
    { op: "addTransactionData", name: "Kundenauftrag" },
    "Bewegungsdaten „Kundenauftrag“ in den Katalog aufnehmen",
  ),
  sample(
    { op: "addTransactionData", name: "Kundenauftrag", origin: "element:crm" },
    "Bewegungsdaten „Kundenauftrag“ mit dem Ursprung CRM in den Katalog aufnehmen",
  ),
  sample(
    { op: "setOrigin", data: "data:kundenauftrag", origin: "element:crm" },
    "CRM als Ursprung von Kundenauftrag festlegen",
  ),
  // The sites an inventory names, the capability map and its support.
  sample({ op: "addSite", name: "Werk A" }, "Standort „Werk A“ anlegen"),
  sample(
    { op: "addCapability", name: "Beschaffung" },
    "Fähigkeit „Beschaffung“ in den Katalog aufnehmen",
  ),
  sample(
    { op: "addCapability", name: "Beschaffung", parent: "capability:supply_chain" },
    "Fähigkeit „Beschaffung“ unter Supply Chain in den Katalog aufnehmen",
  ),
  sample(
    { op: "supportCapability", element: "element:crm", capability: "capability:beschaffung" },
    "CRM unterstützt künftig Beschaffung",
  ),
  sample(
    { op: "addProcess", department: "org:vertrieb", name: "Reklamation" },
    "Prozess „Reklamation“ in Vertrieb anlegen",
  ),
  sample(
    {
      op: "addProcess",
      department: "org:vertrieb",
      name: "Reklamation",
      steps: [{ name: "Aufnehmen" }, { name: "Prüfen", system: "element:crm" }],
    },
    "Prozess „Reklamation“ in Vertrieb anlegen, mit den Schritten Aufnehmen, Prüfen",
  ),
  sample(
    { op: "removeDeclaration", element: "element:vertrieb.angebotsliste" },
    "Angebotsliste entfernen",
  ),
  sample(
    { op: "linkStep", process: "process:o2c", step: "Task_Angebot" },
    "Schritt Angebot erstellen in Order-to-Cash verknüpfen",
  ),
  sample(
    { op: "linkStep", process: "process:o2c", step: "Task_Angebot", system: "element:crm" },
    "Schritt Angebot erstellen in Order-to-Cash mit CRM verknüpfen",
  ),
  sample(
    { op: "linkStep", process: "process:o2c", step: "Task_Auftrag", manual: true },
    "Schritt Auftrag erfassen in Order-to-Cash als Handarbeit kennzeichnen",
  ),
  sample(
    { op: "linkStep", process: "process:o2c", step: "Task_Angebot", calls: "process:versand" },
    "Schritt Angebot erstellen in Order-to-Cash mit dem Prozess Versand planen verknüpfen",
  ),
  sample(
    { op: "linkStep", process: "process:o2c", step: "Task_Angebot", calls: null },
    "Verknüpfung des Schritts Angebot erstellen in Order-to-Cash mit einem Prozess entfernen",
  ),
  // One operation may set the system (or manual work) and the called process: both are said.
  sample(
    {
      op: "linkStep",
      process: "process:o2c",
      step: "Task_Angebot",
      system: "element:crm",
      calls: "process:versand",
    },
    "Schritt Angebot erstellen in Order-to-Cash mit CRM verknüpfen; Schritt Angebot erstellen in Order-to-Cash mit dem Prozess Versand planen verknüpfen",
  ),
  sample(
    { op: "linkStep", process: "process:o2c", step: "Task_Angebot", manual: true, calls: null },
    "Schritt Angebot erstellen in Order-to-Cash als Handarbeit kennzeichnen; Verknüpfung des Schritts Angebot erstellen in Order-to-Cash mit einem Prozess entfernen",
  ),
  sample(
    {
      op: "setLanePerformer",
      process: "process:o2c",
      lane: "Lane_Innendienst",
      performer: "org:vertrieb",
    },
    // Without the drawing's name only Experts read the lane's id (live run of 2026-11-17).
    "Vertrieb übernimmt eine Lane in Order-to-Cash",
  ),
  sample(
    { op: "setLanePerformer", process: "process:o2c", lane: "Lane_Innendienst", performer: null },
    "Zuordnung einer Lane in Order-to-Cash entfernen",
  ),
  sample(
    { op: "removeStep", process: "process:o2c", step: "Task_Auftrag" },
    "Schritt Auftrag erfassen aus Order-to-Cash entfernen",
  ),
  sample(
    {
      op: "setProcessBpmn",
      process: "process:o2c",
      bpmn: "departments/vertrieb/processes/o2c.bpmn",
    },
    "Order-to-Cash mit einem BPMN-Diagramm verbinden",
  ),
  sample(
    { op: "setProcessBpmn", process: "process:o2c", bpmn: null },
    "BPMN-Diagramm von Order-to-Cash lösen",
  ),
  sample(
    { op: "mapLocal", local: "element:vertrieb.angebotsliste", target: "element:crm" },
    "Angebotsliste dem vorhandenen Element CRM zuordnen",
  ),
  sample(
    { op: "promoteLocal", local: "element:vertrieb.angebotsliste" },
    "Angebotsliste in den Katalog übernehmen",
  ),
  sample(
    { op: "setMaintainedBy", group: "data:angebot", department: "org:vertrieb", maintains: true },
    "Vertrieb pflegt Angebot",
  ),
  sample(
    { op: "setMaintainedBy", group: "data:angebot", department: "org:vertrieb", maintains: false },
    "Vertrieb pflegt Angebot nicht mehr",
  ),
  sample(
    { op: "setDepartmentPartOf", department: "org:vertrieb", partOf: "org:leitung" },
    "Vertrieb der Abteilung Geschäftsführung zuordnen",
  ),
  sample(
    { op: "setDepartmentPartOf", department: "org:vertrieb", partOf: null },
    "Übergeordnete Abteilung von Vertrieb entfernen",
  ),
  sample(
    { op: "setDepartmentSites", department: "org:vertrieb", sites: ["org:werk_a", "org:werk_b"] },
    "Standorte von Vertrieb auf Werk A, Werk B setzen",
  ),
  sample(
    { op: "setDepartmentSites", department: "org:vertrieb", sites: [] },
    "Standortzuordnungen von Vertrieb entfernen",
  ),
  sample(
    { op: "setProcessCategory", process: "process:o2c", category: "support" },
    "Prozess Order-to-Cash als Unterstützungsprozess einordnen",
  ),
  sample(
    { op: "setProcessCategory", process: "process:o2c", category: null },
    "Kategorie von Prozess Order-to-Cash entfernen",
  ),
  sample(
    {
      op: "setProcessCapabilities",
      process: "process:o2c",
      capabilities: ["capability:qualitaetspruefung"],
    },
    "Prozess Order-to-Cash mit Qualitätsprüfung verknüpfen",
  ),
  sample(
    { op: "setProcessCapabilities", process: "process:o2c", capabilities: [] },
    "Fähigkeitsverknüpfungen von Prozess Order-to-Cash entfernen",
  ),
  sample(
    { op: "renameProcess", process: "process:o2c", name: "Auftrag bis Zahlung" },
    "Prozess Order-to-Cash umbenennen in „Auftrag bis Zahlung“",
  ),
  // The KPI and report operations.
  sample(
    { op: "addMeasure", department: "org:vertrieb", name: "Auftragseingang", target: "≥ 95 %" },
    "Kennzahl „Auftragseingang“ in Vertrieb anlegen",
  ),
  sample(
    { op: "addReport", department: "org:leitung", name: "Monatsbericht", schedule: "monatlich" },
    "Bericht „Monatsbericht“ in Geschäftsführung anlegen",
  ),
  sample(
    { op: "setMeasureField", measure: "measure:nettoumsatz", target: "≥ 95 %" },
    "Ziel von Nettoumsatz auf „≥ 95 %“ setzen",
  ),
  sample(
    { op: "setMeasureField", measure: "measure:nettoumsatz", direction: "down" },
    "Richtung von Nettoumsatz festlegen: Niedriger ist besser",
  ),
  sample(
    { op: "setMeasureField", measure: "measure:nettoumsatz", caveats: [] },
    "Hinweise von Nettoumsatz entfernen",
  ),
  sample(
    { op: "setMeasureField", measure: "measure:nettoumsatz", unit: null },
    "Einheit von Nettoumsatz entfernen",
  ),
  // A KPI's data links: paths by the field they end at, a formula by its operands.
  sample(
    { op: "setMeasureField", measure: "measure:nettoumsatz", from: "field:kundenauftrag.nummer" },
    "Nettoumsatz aus Auftragsnummer berechnen",
  ),
  sample(
    { op: "setMeasureField", measure: "measure:nettoumsatz", aggregation: "sum" },
    "Aggregation von Nettoumsatz festlegen: Summe",
  ),
  sample(
    { op: "setMeasureField", measure: "measure:nettoumsatz", overTime: "last" },
    "Verhalten von Nettoumsatz über die Zeit festlegen: Letzter Wert der Periode",
  ),
  sample(
    { op: "setMeasureField", measure: "measure:nettoumsatz", time: null },
    "Zeitfeld von Nettoumsatz entfernen",
  ),
  sample(
    {
      op: "setMeasureField",
      measure: "measure:nettoumsatz",
      by: [["field:kundenauftrag.nummer"], ["field:kundenauftrag.waehrung"]],
    },
    "Aufgliederungen von Nettoumsatz auf Auftragsnummer, Währung setzen",
  ),
  sample(
    {
      op: "setMeasureField",
      measure: "measure:nettoumsatz",
      where: [{ path: ["field:kundenauftrag.waehrung"], operator: "in", values: ["EUR"] }],
    },
    "Filter von Nettoumsatz auf Währung setzen",
  ),
  sample(
    {
      op: "setMeasureField",
      measure: "measure:nettoumsatz",
      formula: { operands: [{ measure: "measure:umsatz" }, { number: "0.9" }], operators: ["*"] },
    },
    "Nettoumsatz per Formel aus Umsatz berechnen",
  ),
  sample(
    {
      op: "setReportField",
      report: "report:monatsbericht",
      recipients: ["org:vertrieb", "role:vertrieb.innendienst"],
    },
    "Monatsbericht an Vertrieb, Innendienst senden",
  ),
  sample(
    { op: "setReportField", report: "report:monatsbericht", system: "element:crm" },
    "Monatsbericht auf CRM erstellen",
  ),
  sample(
    { op: "setReportField", report: "report:monatsbericht", schedule: null },
    "Rhythmus von Monatsbericht entfernen",
  ),
  // Fields and the record structure.
  sample(
    { op: "addField", data: "data:kundenauftrag", name: "Auftragsnummer", keyField: true },
    "Feld „Auftragsnummer“ zu Kundenauftrag hinzufügen",
  ),
  sample(
    { op: "attributesToFields", data: "data:material" },
    "Attribute von Materialstamm in Felder umwandeln",
  ),
  sample(
    { op: "setGrain", data: "data:kundenauftrag", grain: "Ein Auftrag" },
    "Körnung von Kundenauftrag auf „Ein Auftrag“ setzen",
  ),
  sample(
    { op: "setGrain", data: "data:kundenauftrag", grain: null },
    "Körnung von Kundenauftrag entfernen",
  ),
  sample(
    { op: "setPartOf", data: "data:kundenauftrag", partOf: "data:angebot" },
    "Angebot als Kopf von Kundenauftrag festlegen",
  ),
  sample(
    { op: "setPartOf", data: "data:kundenauftrag", partOf: null },
    "Kopf von Kundenauftrag entfernen",
  ),
  sample(
    { op: "setSnapshot", data: "data:kundenauftrag", snapshot: "periodic" },
    "Kundenauftrag als periodischen Stichtagsbestand führen",
  ),
  sample(
    { op: "setSnapshot", data: "data:kundenauftrag", snapshot: null },
    "Kundenauftrag nicht mehr als Stichtagsbestand führen",
  ),
  sample(
    { op: "setElementField", element: "field:kundenauftrag.waehrung", type: "code" },
    "Typ von Währung auf Code setzen",
  ),
  sample(
    { op: "setElementField", element: "field:kundenauftrag.waehrung", type: null },
    "Typ von Währung entfernen",
  ),
  sample(
    { op: "setElementField", element: "field:kundenauftrag.nummer", keyField: true },
    "Auftragsnummer als Schlüsselfeld festlegen",
  ),
  sample(
    { op: "setElementField", element: "field:kundenauftrag.nummer", keyField: false },
    "Auftragsnummer ist kein Schlüsselfeld mehr",
  ),
  sample(
    { op: "setElementField", element: "field:kundenauftrag.waehrung", unit: "EUR" },
    "Einheit von Währung auf „EUR“ setzen",
  ),
  sample(
    {
      op: "setElementField",
      element: "field:kundenauftrag.nummer",
      unitField: "field:kundenauftrag.waehrung",
    },
    "Einheit von Auftragsnummer aus Währung lesen",
  ),
  sample(
    {
      op: "setElementField",
      element: "field:kundenauftrag.waehrung",
      values: [{ code: "EUR", label: "Euro" }, { code: "USD" }],
    },
    "Werte von Währung auf EUR, USD setzen",
  ),
  sample(
    { op: "setElementField", element: "field:kundenauftrag.waehrung", values: [] },
    "Werteliste von Währung entfernen",
  ),
  sample(
    { op: "setElementField", element: "field:kundenauftrag.nummer", references: "data:material" },
    "Auftragsnummer verweist auf Materialstamm",
  ),
  sample(
    { op: "setElementField", element: "field:kundenauftrag.nummer", aliases: ["Belegnummer"] },
    "Andere Namen von Auftragsnummer auf Belegnummer setzen",
  ),
  sample(
    { op: "setElementField", element: "field:kundenauftrag.nummer", caveats: [] },
    "Hinweise von Auftragsnummer entfernen",
  ),
  // Physical schemas, tables and columns.
  sample(
    { op: "addSchema", name: "report", system: "element:crm" },
    "Schema „report“ von CRM in den Katalog aufnehmen",
  ),
  sample(
    { op: "addTable", schema: "schema:erp_dbo", name: "RECHNUNGSPOS" },
    "Tabelle „RECHNUNGSPOS“ zum Schema dbo hinzufügen",
  ),
  sample(
    {
      op: "addTable",
      schema: "schema:erp_dbo",
      name: "RECHNUNGSPOS",
      columns: [{ name: "RECHNUNG_NR" }, { name: "POS_NR" }],
    },
    "Tabelle „RECHNUNGSPOS“ mit den Spalten RECHNUNG_NR, POS_NR zum Schema dbo hinzufügen",
  ),
  sample(
    { op: "addColumn", table: "schema:erp_dbo.kopf", name: "WAEHRUNG" },
    "Spalte „WAEHRUNG“ zur Tabelle RECHNUNGSKOPF hinzufügen",
  ),
  sample(
    {
      op: "setSchemaField",
      schema: "schema:erp_dbo",
      landing: { database: "BIDW", schema: "raw" },
    },
    "Ladungen von dbo in Datenbank und Schema BIDW, raw ablegen",
  ),
  sample(
    { op: "setSchemaField", schema: "schema:erp_dbo", dialect: null },
    "SQL-Dialekt von dbo entfernen",
  ),
  sample(
    { op: "setTableField", table: "schema:erp_dbo.kopf", holds: ["data:kundenauftrag"] },
    "Inhalt von RECHNUNGSKOPF auf Kundenauftrag setzen",
  ),
  sample(
    { op: "setTableField", table: "schema:erp_dbo.kopf", loadsFrom: [] },
    "Ladequellen von RECHNUNGSKOPF entfernen",
  ),
  sample(
    { op: "setColumnField", column: "schema:erp_dbo.kopf.nummer", key: true },
    "RECHNUNG_NR als Schlüsselspalte festlegen",
  ),
  sample(
    { op: "setColumnField", column: "schema:erp_dbo.kopf.nummer", key: false },
    "RECHNUNG_NR ist keine Schlüsselspalte mehr",
  ),
  sample(
    {
      op: "setColumnField",
      column: "schema:erp_dbo.kopf.nummer",
      maps: ["field:kundenauftrag.nummer"],
    },
    "RECHNUNG_NR speichert Auftragsnummer",
  ),
  // Value streams, stages and hand-offs (ADR-0043).
  sample(
    { op: "addValueStream", name: "Order-to-Cash" },
    "Wertstrom „Order-to-Cash“ in den Katalog aufnehmen",
  ),
  sample(
    {
      op: "addValueStream",
      name: "Order-to-Cash",
      stages: [{ name: "Auftrag" }, { name: "Versand" }],
    },
    "Wertstrom „Order-to-Cash“ in den Katalog aufnehmen, mit den Abschnitten Auftrag, Versand",
  ),
  sample(
    { op: "addStage", valueStream: "valueStream:o2c", name: "Fertigung" },
    "Abschnitt „Fertigung“ im Wertstrom Order-to-Cash anlegen",
  ),
  sample(
    {
      op: "addStage",
      valueStream: "valueStream:o2c",
      name: "Fertigung",
      before: "stage:o2c.versand",
    },
    "Abschnitt „Fertigung“ im Wertstrom Order-to-Cash vor Versand anlegen",
  ),
  sample(
    {
      op: "setProcessStage",
      process: "process:auftrag",
      valueStream: "valueStream:o2c",
      stage: "stage:o2c.auftrag",
    },
    "Prozess Auftrag erfassen dem Abschnitt Auftrag zuordnen",
  ),
  sample(
    {
      op: "setProcessStage",
      process: "process:auftrag",
      valueStream: "valueStream:o2c",
      stage: null,
    },
    "Prozess Auftrag erfassen aus dem Wertstrom Order-to-Cash nehmen",
  ),
  sample(
    { op: "addFollowUp", process: "process:auftrag", followUp: "process:versand" },
    "Versand planen als Nachfolger von Prozess Auftrag erfassen eintragen",
  ),
  sample(
    { op: "removeFollowUp", process: "process:auftrag", followUp: "process:versand" },
    "Versand planen ist kein Nachfolger von Prozess Auftrag erfassen mehr",
  ),
  sample(
    { op: "declineHandOff", process: "process:auftrag", followUp: "process:versand" },
    "Übergabehinweis von Prozess Auftrag erfassen an Versand planen ablehnen",
  ),
  sample({ op: "removeProcess", process: "process:auftrag" }, "Prozess Auftrag erfassen löschen"),
  sample(
    { op: "removeProcess", process: "process:auftrag", removeReferences: true },
    "Prozess Auftrag erfassen löschen, mit den Verweisen der eigenen Abteilung auf ihn",
  ),
  sample(
    { op: "archiveProcess", process: "process:auftrag" },
    "Prozess Auftrag erfassen archivieren",
  ),
  sample(
    { op: "restoreProcess", process: "process:auftrag" },
    "Prozess Auftrag erfassen wiederherstellen",
  ),
  sample(
    { op: "setProcessReviewStatus", process: "process:auftrag", status: "approved" },
    "Status von Prozess Auftrag erfassen auf „Abgestimmt“ setzen",
  ),
  sample(
    { op: "setProcessReviewStatus", process: "process:auftrag", status: null },
    "Status von Prozess Auftrag erfassen entfernen",
  ),
  // The document operations (#562).
  sample(
    {
      op: "addDocument",
      department: "org:vertrieb",
      name: "Angebot schreiben",
      kind: "work_instruction",
      url: "https://dms.example/1",
      describes: [{ target: "process:o2c", step: "Task_Auftrag" }],
    },
    "Dokument „Angebot schreiben“ (Arbeitsanweisung) für Order-to-Cash anlegen",
  ),
  sample(
    {
      op: "addDocument",
      department: "org:vertrieb",
      name: "Hausordnung",
      kind: "test_case",
      url: "https://dms.example/1",
    },
    "Dokument „Hausordnung“ (Testfall) in Vertrieb anlegen",
  ),
  sample(
    { op: "addDocument", name: "Neustart", kind: "system_guide", file: "catalog/neustart.md" },
    "Dokument „Neustart“ (Systemanleitung) im Katalog anlegen",
  ),
  sample(
    { op: "renameDocument", document: "document:vertrieb.angebot", name: "Angebote" },
    "Dokument vertrieb.angebot umbenennen in „Angebote“",
  ),
  sample(
    { op: "setDocumentField", document: "document:vertrieb.angebot", kind: "test_case" },
    "Art des Dokuments vertrieb.angebot auf „Testfall“ setzen",
  ),
  sample(
    { op: "setDocumentField", document: "document:vertrieb.angebot", url: "https://dms.example/2" },
    "Adresse des Dokuments vertrieb.angebot ändern",
  ),
  sample(
    {
      op: "setDocumentField",
      document: "document:vertrieb.angebot",
      describes: [{ target: "process:o2c" }],
    },
    "Dokument vertrieb.angebot gehört zu Order-to-Cash",
  ),
  sample(
    { op: "setDocumentField", document: "document:vertrieb.angebot", describes: [] },
    "Dokument vertrieb.angebot keinem Prozess oder System mehr zuordnen",
  ),
  sample(
    { op: "removeDocument", document: "document:vertrieb.angebot" },
    "Dokument vertrieb.angebot löschen",
  ),
  sample(
    {
      op: "removeStep",
      process: "process:o2c",
      step: "Task_Auftrag",
      keepDocuments: ["document:vertrieb.a", "document:vertrieb.b"],
      removeDocuments: ["document:vertrieb.c"],
    },
    "Schritt Auftrag erfassen aus Order-to-Cash entfernen; bleibt für die Abteilung: vertrieb.a, vertrieb.b; wird gelöscht: vertrieb.c",
  ),
];

/** A text with every placeholder filled and no key left raw. */
function expectRendered(text: string, label: string): void {
  expect(text, label).not.toMatch(/\{\{|\}\}|^edit\./);
  expect(text.trim(), label).not.toBe("");
}

describe("texts for every operation kind and planner reason (ADR-0022, invariant 9)", () => {
  test.each(locales)("%s: every kind has edit.summary.<op>, every reason a message", (locale) => {
    const edit = getResources(locale, "ui").edit;
    for (const kind of EDIT_OPERATION_KINDS) {
      expect(typeof edit.summary[kind], `${locale}: edit.summary.${kind}`).toBe("string");
    }
    for (const reason of EDIT_FAILURE_REASONS) {
      expect(typeof edit.errors.invalid[reason], `${locale}: edit.errors.invalid.${reason}`).toBe(
        "string",
      );
    }
  });

  test("the samples cover every kind", () => {
    const kinds = new Set(SUMMARIES.map(([summary]) => summary.op));
    expect([...kinds].sort()).toEqual([...EDIT_OPERATION_KINDS].sort());
  });

  test.each(SUMMARIES)("%j reads as a sentence", (summary, german) => {
    expect(summaryText(summary, NAMES, options("de"))).toBe(german);
    const english = summaryText(summary, NAMES, options("en"));
    expectRendered(english, `en ${summaryKey(summary)}`);
    expect(english).not.toBe(german);
  });

  test("Experts read DSL paths; new elements are named by the preview", () => {
    const [summary] = SUMMARIES[0] ?? [];
    if (summary === undefined) throw new Error("no sample");
    expect(summaryText(summary, NAMES, options("de", { audience: "expert" }))).toBe(
      "Beschreibung von crm ändern",
    );
    const added: OperationSummary = {
      op: "setDescription",
      params: { description: "x", element: "element:vertrieb.angebotsliste" },
    };
    expect(summaryText(added, NAMES, options("de"))).toBe("Beschreibung von Angebotsliste ändern");
  });

  test("an attribute group reads with its object, as ADR-0026 shows it", () => {
    const summary: OperationSummary = {
      op: "setMaintainedBy",
      params: { department: "org:vertrieb", group: "data:kunde.vertrieb", maintains: true },
    };
    const names = {
      names: {
        "data:kunde": "Kundenstamm",
        "data:kunde.vertrieb": "Kontakt- und Vertriebsdaten",
        "org:vertrieb": "Vertrieb",
      },
      parents: { "data:kunde.vertrieb": "data:kunde" },
      steps: {},
    } as const;
    expect(summaryText(summary, names, options("de"))).toBe(
      "Vertrieb pflegt Kontakt- und Vertriebsdaten (Kundenstamm)",
    );
  });

  test("setElementField: a group reads with its object; Experts read values as written", () => {
    const names = {
      names: {
        "data:kunde": "Kundenstamm",
        "data:kunde.vertrieb": "Kontakt- und Vertriebsdaten",
        "element:crm": "CRM",
      },
      parents: { "data:kunde.vertrieb": "data:kunde" },
      steps: {},
    } as const;
    const consumers = summarizeOperation({
      op: "setElementField",
      element: "data:kunde.vertrieb",
      consumers: ["element:crm"],
    });
    expect(summaryText(consumers, names, options("de"))).toBe(
      "Konsumenten von Kontakt- und Vertriebsdaten (Kundenstamm) auf CRM setzen",
    );
    expect(summaryText(consumers, names, options("en"))).toBe(
      "Set the consumers of Kontakt- und Vertriebsdaten (Kundenstamm) to CRM",
    );
    const category = summarizeOperation({
      op: "setElementField",
      element: "element:crm",
      category: "spreadsheet",
    });
    expect(summaryText(category, names, options("de", { audience: "expert" }))).toBe(
      "Kategorie von crm auf spreadsheet setzen",
    );
    // An unknown category reads as it is written.
    const custom = summarizeOperation({
      op: "setElementField",
      element: "element:crm",
      category: "cpq",
    });
    expect(summaryText(custom, names, options("de"))).toBe("Kategorie von CRM auf cpq setzen");
  });

  test("a lane reads by the name the page gives it", () => {
    const summary: OperationSummary = {
      op: "setLanePerformer",
      params: { lane: "Lane_1", performer: "org:vertrieb", process: "process:o2c" },
    };
    const laneName = (_process: string, lane: string) => (lane === "Lane_1" ? "Innendienst" : lane);
    expect(summaryText(summary, NAMES, options("de", { laneName }))).toBe(
      "Vertrieb übernimmt die Lane Innendienst in Order-to-Cash",
    );
  });

  test("a step or lane without a name the page knows reads without it; Experts read the id", () => {
    const lane: OperationSummary = {
      op: "setLanePerformer",
      params: { lane: "Lane_9", performer: "org:vertrieb", process: "process:o2c" },
    };
    const step: OperationSummary = {
      op: "removeStep",
      params: { process: "process:o2c", step: "Task_Gone" },
    };
    const unknown = () => undefined;
    expect(summaryText(lane, NAMES, options("de", { laneName: unknown }))).toBe(
      "Vertrieb übernimmt eine Lane in Order-to-Cash",
    );
    expect(summaryText(lane, NAMES, options("en", { audience: "management" }))).toBe(
      "Vertrieb takes over a lane in Order-to-Cash",
    );
    expect(summaryText(step, NAMES, options("de"))).toBe(
      "Einen Schritt aus Order-to-Cash entfernen",
    );
    expect(summaryText(step, NAMES, options("de", { audience: "expert" }))).toBe(
      "Schritt Task_Gone aus o2c entfernen",
    );
    expect(summaryText(lane, NAMES, options("de", { audience: "expert" }))).toBe(
      "vertrieb übernimmt die Lane Lane_9 in o2c",
    );
  });

  test("a step's called process: English, a nameless step and the Expert's ids (#488)", () => {
    const link = { op: "linkStep", process: "process:o2c", step: "Task_Angebot" } as const;
    const set = summarizeOperation({ ...link, calls: "process:versand" });
    const cleared = summarizeOperation({ ...link, calls: null });
    expect(summaryText(set, NAMES, options("en"))).toBe(
      "Link the step Angebot erstellen in Order-to-Cash to the process Versand planen",
    );
    expect(summaryText(cleared, NAMES, options("en"))).toBe(
      "Remove the link of the step Angebot erstellen in Order-to-Cash to a process",
    );
    expect(summaryText(set, NAMES, options("de", { audience: "expert" }))).toBe(
      "Schritt Task_Angebot in o2c mit dem Prozess versand verknüpfen",
    );
    const gone = { ...link, step: "Task_Gone" } as const;
    const unnamed = (fields: Partial<EditOperation>, locale: Locale = "de") =>
      summaryText(
        summarizeOperation({ ...gone, ...fields } as EditOperation),
        NAMES,
        options(locale),
      );
    expect(unnamed({ calls: "process:versand" })).toBe(
      "Einen Schritt in Order-to-Cash mit dem Prozess Versand planen verknüpfen",
    );
    expect(unnamed({ calls: null })).toBe(
      "Verknüpfung eines Schritts in Order-to-Cash mit einem Prozess entfernen",
    );
    expect(unnamed({ system: "element:crm", calls: "process:versand" }, "en")).toBe(
      "Link a step in Order-to-Cash to CRM; Link a step in Order-to-Cash to the process Versand planen",
    );
  });
});

describe("checkOperations (form state → EditOperationSchema)", () => {
  const description: EditOperation = {
    op: "setDescription",
    element: "element:crm",
    description: "Kundenbeziehungen und Angebote",
  };

  test("valid operations pass, parsed", () => {
    const checked = checkOperations([description]);
    expect(checked).toEqual({ ok: true, operations: [description] });
  });

  test("an empty batch has nothing to check", () => {
    expect(checkOperations([])).toEqual({ ok: false, issues: [] });
  });

  test("refused fields are named per operation", () => {
    const checked = checkOperations([
      description,
      { op: "addRole", department: "org:vertrieb", name: "  " },
      { op: "addUsage", by: "element:crm" as never, target: "element:erp" },
    ]);
    expect(checked).toEqual({
      ok: false,
      issues: [
        { index: 1, field: "name" },
        { index: 2, field: "by" },
      ],
    });
  });
});

describe("failedField (the field an invalid_edit marks)", () => {
  const cases: readonly (readonly [EditOperation, EditFailure, string | undefined])[] = [
    [
      { op: "addRole", department: "org:vertrieb", name: "System", id: "system" },
      { reason: "invalid_id", params: { id: "system", suggestion: "system_2" } },
      "id",
    ],
    [
      { op: "addProcess", department: "org:vertrieb", name: "Neu", steps: [{ name: " " }] },
      { reason: "name_required", params: { process: "process:neu", step: 0 } },
      "steps",
    ],
    [
      { op: "linkStep", process: "process:o2c", step: "new_step" },
      { reason: "name_required", params: { process: "process:o2c", step: "new_step" } },
      "name",
    ],
    [
      { op: "addUsage", by: "org:vertrieb", target: "element:alt" },
      { reason: "not_found", params: { element: "element:alt" } },
      "target",
    ],
    [
      { op: "removeUsage", by: "org:vertrieb", target: "element:crm" },
      { reason: "not_found", params: { element: "org:vertrieb", target: "element:crm" } },
      "target",
    ],
    [
      { op: "linkStep", process: "process:o2c", step: "Task_X", reads: ["data:alt"] },
      { reason: "not_found", params: { process: "process:o2c", step: "Task_X" } },
      "step",
    ],
    [
      { op: "linkStep", process: "process:o2c", step: "Task_Angebot", reads: ["data:alt"] },
      { reason: "wrong_kind", params: { element: "data:alt" } },
      "reads",
    ],
    [
      { op: "linkStep", process: "process:o2c", step: "Task_Angebot", calls: "process:alt" },
      { reason: "not_found", params: { element: "process:alt" } },
      "calls",
    ],
    [
      { op: "addRole", department: "org:vertrieb", name: "Innendienst" },
      { reason: "id_taken", params: { id: "innendienst", suggestion: "innendienst_2" } },
      "name",
    ],
    [
      { op: "addRole", department: "org:vertrieb", name: "Innendienst", id: "innen" },
      { reason: "id_taken", params: { id: "innen" } },
      "id",
    ],
    [
      { op: "addLocalSystem", department: "org:vertrieb", name: "Liste", category: "if" },
      { reason: "wrong_kind", params: { category: "if" } },
      "category",
    ],
    [
      { op: "addProcess", department: "org:vertrieb", name: "Neu", steps: [{ name: " " }] },
      { reason: "not_found", params: { process: "process:neu", step: 0 } },
      "steps",
    ],
    [
      { op: "addRole", department: "org:vertrieb", name: "Innendienst" },
      { reason: "file_has_errors", params: { file: "departments/vertrieb/vertrieb.c4v" } },
      undefined,
    ],
  ];

  test.each(cases)("%j refused with %j marks %s", (operation, failure, field) => {
    expect(failedField(operation, failure)).toBe(field);
  });
});

describe("submit modes and request bodies", () => {
  test.each([
    ["keyuser", "main", { primary: "propose" }],
    ["keyuser", "scenario/erp-2027", { primary: "propose" }],
    ["expert", "main", { primary: "commit", alternative: "propose" }],
    ["admin", "scenario/erp-2027", { primary: "commit", alternative: "propose" }],
    ["expert", "proposal/12", { primary: "commit" }],
    ["keyuser", "proposal/12", { primary: "append" }],
    ["viewer", "main", undefined],
    ["expert", "snapshot/ist-2026-q4", undefined],
    ["expert", BASE_COMMIT, undefined],
  ] as const)("%s at %s", (role, ref, modes) => {
    expect(editSubmitModes(role, ref)).toEqual(modes);
  });

  test("commitEdits sends the previewed plan: expectedHead and planHash", () => {
    expect(
      commitEditsRequest({ operations: [OPERATION], preview: PREVIEW, message: "  Pflege  " }),
    ).toEqual({
      operations: [OPERATION],
      expectedHead: BASE_COMMIT,
      planHash: "planhash-0001",
      message: "Pflege",
    });
    expect(commitEditsRequest({ operations: [OPERATION], preview: PREVIEW })).not.toHaveProperty(
      "message",
    );
  });

  test("an operation proposal: the typed title, else the suggested one, and the note", () => {
    expect(
      operationsProposalRequest({
        target: "main",
        operations: [OPERATION],
        preview: PREVIEW,
        title: "  ",
        suggested: "Beschreibung von CRM ändern",
        note: " Bitte bis Freitag ",
      }),
    ).toEqual({
      source: "operations",
      title: "Beschreibung von CRM ändern",
      target: "main",
      base: BASE_COMMIT,
      operations: [OPERATION],
      note: "Bitte bis Freitag",
    });
    const typed = operationsProposalRequest({
      target: "scenario/erp-2027",
      operations: [OPERATION],
      preview: PREVIEW,
      title: "CRM\nbeschreiben",
      suggested: "x",
    });
    expect(typed.title).toBe("CRM beschreiben");
    expect(typed).not.toHaveProperty("note");
  });

  test("buttons wait for the preview and for a plan the gate accepts", () => {
    expect(submitBlocker(undefined)).toBe("edit.submit.waitForPreview");
    expect(submitBlocker({ ...PREVIEW, canSubmit: false })).toBe("edit.submit.fixError");
    expect(submitBlocker(PREVIEW)).toBeUndefined();
  });

  test("commitToProposal from operations: the preview's head, the operations, no origin", () => {
    expect(appendOperationsRequest({ operations: [OPERATION], preview: PREVIEW })).toEqual({
      source: "operations",
      expectedHead: PREVIEW.baseCommit,
      operations: [OPERATION],
    });
  });

  test("the sent state", () => {
    const t = I18N.de.t;
    expect(
      submittedText(
        { kind: "commit", commit: { ref: "main", commit: NEW_COMMIT, parent: BASE_COMMIT } },
        t,
      ),
    ).toEqual({ chip: "Gespeichert", description: "main steht jetzt auf 89abcde." });
    expect(submittedText({ kind: "proposal", proposal: {} as never }, t)).toEqual({
      chip: "Vorschlag gesendet",
    });
    const appended = { kind: "appended", proposal: { number: 12, title: "Messeleads" } } as const;
    expect(submittedText(appended as never, t)).toEqual({
      chip: "Zum Vorschlag hinzugefügt",
      description:
        "Die Änderung ist jetzt ein weiterer Stand von #12 „Messeleads“. Danach geht die Prüfung weiter.",
    });
    expect(submittedText(appended as never, I18N.en.t)).toEqual({
      chip: "Added to proposal",
      description:
        "The change is now another commit of #12 “Messeleads”. The review then continues.",
    });
  });
});

describe("editPreviewText (the plain-language preview)", () => {
  test("base line, delta chips, summaries, elements, findings and the title", () => {
    const text = editPreviewText(PREVIEW, "main", options("de"));
    expect(text.base).toBe("Geprüft gegen main, Stand 0123456");
    expect(text.chips).toEqual([
      { text: "Keine neuen Fehler", tone: "ok" },
      { text: "1 neu", tone: "neutral" },
      { text: "1 behoben", tone: "ok" },
    ]);
    expect(text.summaries).toEqual([
      "Beschreibung von CRM ändern",
      "Eigenes Werkzeug „Angebotsliste“ für Vertrieb erfassen",
    ]);
    expect(text.elements).toEqual(["Neu: Angebotsliste", "Geändert: CRM"]);
    expect(text.findings.map(({ state, diagnostic }) => [state, diagnostic.code])).toEqual([
      ["introduced", "C4V-LOC-001"],
      ["resolved", "C4V-PR-003"],
    ]);
    for (const finding of text.findings) expectRendered(finding.message, finding.diagnostic.code);
    expect(text.resolvedCount).toBe(1);
    expect(text.introducedErrors).toBe(0);
    expect(text.nothing).toBeUndefined();
    expect(text.title).toBe("Beschreibung von CRM ändern und 1 weitere Änderung");
  });

  test("an introduced error, a plan that writes nothing, English", () => {
    const blocked = { ...PREVIEW, introduced: [REF_ERROR], resolved: [], files: [] };
    const text = editPreviewText(blocked, "scenario/erp-2027", options("en"));
    expect(text.base).toBe("Checked against scenario/erp-2027 at 0123456");
    expect(text.chips).toEqual([
      { text: "1 new error", tone: "error" },
      { text: "1 new", tone: "neutral" },
    ]);
    expect(text.introducedErrors).toBe(1);
    expect(text.nothing).toBe("The change has no effect.");
  });

  test("many elements are counted; long titles are cut to 120 characters", () => {
    const many = Array.from({ length: 30 }, (_, index) => ({
      key: `element:system_${index}` as const,
      kind: "system" as const,
    }));
    const text = editPreviewText(
      { ...PREVIEW, changes: { added: many, removed: [], changed: [] } },
      "main",
      options("de"),
    );
    expect(text.elements[0]).toMatch(/, und 6 weitere$/);
    const title = suggestedTitle(["x".repeat(200)], options("de"));
    expect(title).toHaveLength(120);
    expect(title.endsWith("…")).toBe(true);
    expect(suggestedTitle([], options("de"))).toBe("");
  });

  test("what changes: the summaries ÄNDERUNGEN lists and the section footer's change line", () => {
    const text = editPreviewText(PREVIEW, "main", options("de"));
    expect(shownSummaries(text, MAX_PANEL_SUMMARIES, options("de"))).toEqual({
      shown: [
        "Beschreibung von CRM ändern",
        "Eigenes Werkzeug „Angebotsliste“ für Vertrieb erfassen",
      ],
    });
    expect(sectionChangeLine(text, options("de"))).toBe(
      "Beschreibung von CRM ändern; Eigenes Werkzeug „Angebotsliste“ für Vertrieb erfassen",
    );
    // More than the line names are counted, in both languages.
    const many = {
      summaries: Array.from(
        { length: MAX_FOOTER_SUMMARIES + 2 },
        (_, index) => `Änderung ${index}`,
      ),
    };
    expect(sectionChangeLine(many, options("de"))).toBe(
      "Änderung 0; Änderung 1; Änderung 2 und 2 weitere Änderungen",
    );
    expect(sectionChangeLine({ summaries: ["a", "b", "c", "d"] }, options("en"))).toBe(
      "a; b; c and 1 more change",
    );
    expect(shownSummaries(many, 2, options("de"))).toEqual({
      shown: ["Änderung 0", "Änderung 1"],
      more: "und 3 weitere Änderungen",
    });
    // A plan that writes nothing names no change ("Die Änderung ändert nichts." says so).
    const nothing = editPreviewText({ ...PREVIEW, files: [] }, "main", options("de"));
    expect(shownSummaries(nothing, MAX_PANEL_SUMMARIES, options("de"))).toEqual({ shown: [] });
    expect(sectionChangeLine(nothing, options("de"))).toBeUndefined();
    expect(sectionChangeLine({ summaries: [] }, options("de"))).toBeUndefined();
  });
});

function apiError(code: string, status: number, details?: unknown): ApiRequestError {
  return new ApiRequestError(code as never, status, code, details);
}

const CONTEXT: EditProblemContext = {
  ref: "main",
  operations: [OPERATION],
  role: "keyuser",
  department: "org:vertrieb",
  technical: false,
};

function textOf(
  error: unknown,
  context: EditProblemContext = CONTEXT,
  locale: Locale = "de",
): string {
  return editProblemText(
    editProblem(error, context),
    options(locale, {
      audience: context.technical ? "expert" : "keyuser",
    }),
    NAMES,
  );
}

describe("editProblem (errors of the edit routes)", () => {
  test("forbidden names the department and the role, or the ref", () => {
    expect(textOf(apiError("forbidden", 403, { reason: "department", paths: [] }))).toBe(
      "Sie dürfen für Vertrieb keine Vorschläge senden. Ihre Rolle: Key-User.",
    );
    const { department: _, ...withoutDepartment } = CONTEXT;
    expect(textOf(apiError("forbidden", 403), withoutDepartment)).toBe(
      "Sie dürfen in main nichts ändern. Ihre Rolle: Key-User.",
    );
    const across = apiError("forbidden", 403, {
      reason: "department",
      paths: ["departments/einkauf/einkauf.c4v", "departments/vertrieb/vertrieb.c4v"],
    });
    expect(editProblem(across, CONTEXT).key).toBe("edit.errors.forbiddenDepartments");
    // The form's own department refused: the form's sentence; beyond it (the catalog beside one
    // other department), the scope's.
    const own = apiError("forbidden", 403, {
      reason: "department",
      paths: ["departments/vertrieb/vertrieb.c4v"],
    });
    expect(editProblem(own, CONTEXT).key).toBe("edit.errors.forbidden");
    const catalogBeside = apiError("forbidden", 403, {
      reason: "department",
      paths: ["catalog/masterdata.c4v", "departments/einkauf/einkauf.c4v"],
    });
    expect(textOf(catalogBeside)).toBe(
      "Die Änderung reicht über Ihre Abteilungen hinaus. Als Key-User ändern Sie nur, was zu Ihren Abteilungen gehört.",
    );
  });

  // Every refusal reason of the contract has its own text, in the upload dialog's words.
  test("every refusal reason of the contract names itself, in German and English", () => {
    const paths = ["departments/einkauf/einkauf.c4v"];
    const refused = (reason: string, extra: object = {}) =>
      apiError("forbidden", 403, { reason, paths, ...extra });
    const texts = (error: unknown, context = CONTEXT) => [
      textOf(error, context, "de"),
      textOf(error, context, "en"),
    ];
    expect(texts(refused("role"))).toEqual([
      "Sie dürfen für Vertrieb keine Vorschläge senden. Ihre Rolle: Key-User.",
      "You may not send proposals for Vertrieb. Your role: Key user.",
    ]);
    expect(texts(refused("role"), { ...CONTEXT, ref: "proposal/4" })).toEqual([
      "Änderungen zu proposal/4 fügen nur die Autorin oder der Autor des Vorschlags und die IT hinzu.",
      "Only the proposal's author and IT add changes to proposal/4.",
    ]);
    expect(texts(refused("department"))).toEqual([
      "Die Änderung reicht über Ihre Abteilungen hinaus. Als Key-User ändern Sie nur, was zu Ihren Abteilungen gehört.",
      "The change reaches beyond your departments. As a key user you change only what belongs to your departments.",
    ]);
    expect(texts(refused("token-scope", { scope: "propose" }))).toEqual([
      "Ihrem API-Token fehlt dafür die Berechtigung „Vorschlagen“.",
      "Your API token lacks the permission “Propose” for this.",
    ]);
    // The access hook names the scope alone.
    expect(editProblem(apiError("forbidden", 403, { scope: "commit" }), CONTEXT)).toMatchObject({
      key: "edit.errors.forbiddenTokenScope",
      params: { scope: "commit" },
    });
    expect(texts(refused("ref"), { ...CONTEXT, ref: "snapshot/v1" })).toEqual([
      "snapshot/v1 nimmt diese Änderung nicht an. Änderungen gehen nach main, in ein Szenario oder als weiterer Stand in einen offenen Vorschlag.",
      "snapshot/v1 does not take this change. Changes go to main, to a scenario or, as one more version, to an open proposal.",
    ]);
    expect(texts(refused("path"))).toEqual([
      "Ein Pfad der Änderung liegt außerhalb des Workspace.",
      "A path of the change lies outside the workspace.",
    ]);
    expect(texts(refused("transport"))).toEqual([
      "Über diesen Zugang ist die Änderung nicht erlaubt.",
      "The change is not allowed over this access.",
    ]);
    const keys = REFUSAL_REASONS.map((reason) => editProblem(refused(reason), CONTEXT).key);
    expect(new Set(keys).size).toBe(REFUSAL_REASONS.length);
    // A reason outside the contract is still a refusal, never one across departments.
    expect(
      editProblem(apiError("forbidden", 403, { reason: "something-new", paths }), CONTEXT).key,
    ).toBe("edit.errors.forbidden");
  });

  test("invalid_changes not-unicode names the file for Experts, plainly for Key-Users", () => {
    const error = apiError("invalid_changes", 422, {
      reason: "not-unicode",
      path: "departments/vertrieb/vertrieb.c4v",
    });
    expect(textOf(error)).toBe(
      "Eine Datei dieser Änderung enthält Zeichen, die kein gültiger Unicode-Text sind, und lässt sich so nicht speichern.",
    );
    expect(textOf(error, { ...CONTEXT, technical: true }, "en")).toBe(
      "departments/vertrieb/vertrieb.c4v contains characters that are not valid Unicode text, so it cannot be saved as UTF-8.",
    );
  });

  /** Each reason with params as the planners send them, and the German text. */
  const reasons: [EditFailure, string, boolean?][] = [
    [
      { reason: "file_exists", params: { file: "departments/vertrieb/notes.c4v" } },
      "Die Datei departments/vertrieb/notes.c4v wurde nicht in diesem Entwurf angelegt. Ergänzen Sie sie, statt sie neu anzulegen.",
      true,
    ],
    [
      { reason: "invalid_text", params: { file: "departments/vertrieb/notes.c4v" } },
      "Der Freitext für departments/vertrieb/notes.c4v ist leer, zu lang oder lässt sich nicht lesen. Prüfen Sie den Text.",
      true,
    ],
    [
      { reason: "invalid_id", params: { id: "system" } },
      "Die Kennung system ist kein gültiger Bezeichner oder ein reserviertes Wort. Verwenden Sie Buchstaben, Ziffern und _, beginnend mit einem Buchstaben oder _.",
    ],
    [
      { reason: "invalid_id", params: { id: "system", suggestion: "system_2" } },
      "Die Kennung system ist kein gültiger Bezeichner oder ein reserviertes Wort. Verwenden Sie zum Beispiel system_2.",
    ],
    [
      { reason: "name_required", params: { process: "process:o2c", step: "new" } },
      "Der neue Schritt braucht einen Namen.",
    ],
    [
      { reason: "name_required", params: { process: "process:neu", step: 1 } },
      "Schritt 2 braucht einen Namen.",
    ],
    [
      { reason: "not_found", params: { element: "element:crm" } },
      "CRM gibt es in main nicht (mehr).",
    ],
    [
      { reason: "not_found", params: { file: "departments/vertrieb/processes/o2c.bpmn" } },
      "Die Datei gibt es in main nicht (mehr).",
    ],
    [
      { reason: "not_found", params: { file: "departments/vertrieb/processes/o2c.bpmn" } },
      "departments/vertrieb/processes/o2c.bpmn gibt es in main nicht (mehr).",
      true,
    ],
    [
      { reason: "not_found", params: { process: "process:o2c", step: "Task_Angebot" } },
      "Den Schritt Angebot erstellen gibt es in Order-to-Cash nicht (mehr).",
    ],
    [
      { reason: "not_found", params: { process: "process:neu", step: 1 } },
      "Schritt 2 braucht einen Namen.",
    ],
    [
      { reason: "not_found", params: { element: "org:vertrieb", target: "element:crm" } },
      "Vertrieb nutzt CRM nicht; da gibt es nichts zu entfernen.",
    ],
    [{ reason: "wrong_kind", params: { element: "data:angebot" } }, "Angebot passt hier nicht."],
    [{ reason: "wrong_kind", params: { protocol: "if" } }, "„if“ ist hier kein gültiger Wert."],
    [
      { reason: "not_department_owned", params: { element: "element:crm" } },
      "CRM gehört nicht als lokales Element zu einer Abteilung; das ändert die IT im Katalog.",
    ],
    [
      { reason: "id_taken", params: { id: "crm", suggestion: "crm_2" } },
      "Es gibt schon ein Element mit diesem Namen. Wählen Sie einen anderen Namen.",
    ],
    [
      { reason: "id_taken", params: { id: "crm", suggestion: "crm_2" } },
      "Die Kennung crm ist schon vergeben. Frei wäre crm_2.",
      true,
    ],
    [
      { reason: "file_has_errors", params: { file: "departments/vertrieb/vertrieb.c4v" } },
      "Die Datei von Vertrieb enthält einen Fehler, deshalb lässt sie sich hier nicht ändern. Die IT behebt ihn im Editor.",
    ],
    [
      { reason: "file_has_errors", params: { file: "catalog/systems.c4v" } },
      "Eine Datei des Katalogs enthält einen Fehler, deshalb lässt sie sich hier nicht ändern. Die IT behebt ihn im Editor.",
    ],
    [
      { reason: "file_has_errors", params: { file: "departments/vertrieb/vertrieb.c4v" } },
      "departments/vertrieb/vertrieb.c4v enthält einen Syntaxfehler. Beheben Sie ihn im Editor, dann lässt sich die Datei hier ändern.",
      true,
    ],
    [
      {
        reason: "depends_on_local",
        params: {
          element: "element:vertrieb.angebotsliste",
          local: "element:einkauf.lieferantenbewertung",
        },
      },
      "Angebotsliste lässt sich noch nicht in den Katalog übernehmen: Es hängt von Lieferantenbewertung.xlsx ab, das noch lokal ist.",
    ],
    [
      {
        reason: "part_references",
        params: {
          element: "element:vertrieb.angebotsliste",
          part: "element:crm",
          file: "departments/vertrieb/vertrieb.c4v",
        },
      },
      "Angebotsliste lässt sich so nicht zuordnen: CRM wird noch verwendet.",
    ],
    [
      { reason: "shadowed_reference", params: { element: "element:crm" } },
      "CRM lässt sich hier nicht eindeutig benennen: Ein anderes Element heißt genauso.",
    ],
    [
      {
        reason: "duplicate_declaration",
        params: { element: "element:crm", file: "departments/vertrieb/zweite.c4v" },
      },
      "CRM ist mehrfach deklariert. Entfernen Sie zuerst die übrigen Deklarationen, dann lässt es sich zuordnen oder in den Katalog übernehmen.",
    ],
    [
      { reason: "archived_process", params: { process: "process:auftrag" } },
      "Auftrag erfassen ist archiviert. Ein archivierter Prozess bekommt keinen Status; stellen Sie ihn zuerst wieder her.",
    ],
    [
      { reason: "own_review_scale", params: { process: "process:auftrag" } },
      "Dieser Arbeitsbereich legt eigene Status fest (propertyScale review_status). Ändern Sie den Status im Editor.",
    ],
    [
      { reason: "documents_unanswered", params: { documents: ["document:vertrieb.a"] } },
      "Entscheiden Sie zuerst, was mit diesen Dokumenten geschieht: vertrieb.a. Sie gehören danach zu keinem Prozess mehr. Sie können für die Abteilung bleiben oder gelöscht werden.",
    ],
    [
      { reason: "unsupported_operation", params: { op: "setDescription" } },
      "Diese Änderung ist hier noch nicht möglich.",
    ],
  ];

  test("the samples cover every reason", () => {
    expect([...new Set(reasons.map(([failure]) => failure.reason))].sort()).toEqual(
      [...EDIT_FAILURE_REASONS].sort(),
    );
  });

  test.each<[EditFailure, string, boolean?]>(reasons)(
    "invalid_edit %j",
    (failure, german, technical = false) => {
      const error = apiError("invalid_edit", 422, { index: 0, ...failure });
      const context = { ...CONTEXT, technical };
      const found = editProblem(error, context);
      expect(found.invalid).toEqual({ index: 0, ...failure });
      expect(found.fields[0]?.index).toBe(0);
      expect(textOf(error, context)).toBe(german);
      expectRendered(textOf(error, context, "en"), `en ${found.key}`);
    },
  );

  test("invalid_edit marks the refused operation's field", () => {
    const error = apiError("invalid_edit", 422, {
      index: 1,
      reason: "not_found",
      params: { element: "element:alt" },
    });
    const operations: EditOperation[] = [
      OPERATION,
      { op: "addUsage", by: "org:vertrieb", target: "element:alt" },
    ];
    expect(editProblem(error, { ...CONTEXT, operations }).fields).toEqual([
      { index: 1, field: "target" },
    ]);
  });

  test("compile_errors carries the introduced errors", () => {
    const found = editProblem(
      apiError("compile_errors", 422, { introduced: [REF_ERROR] }),
      CONTEXT,
    );
    expect(found.key).toBe("edit.errors.compileErrors");
    expect(found.introduced).toEqual([REF_ERROR]);
  });

  test("ref_changed carries the new preview; a reset target asks for one", () => {
    const moved = { ...PREVIEW, baseCommit: NEW_COMMIT, planHash: "planhash-0002" };
    const found = editProblem(apiError("ref_changed", 409, { preview: moved }), CONTEXT);
    expect(found).toMatchObject({ key: "edit.errors.refChanged", stale: true, preview: moved });
    expect(textOf(apiError("ref_changed", 409, { preview: moved }))).toBe(
      "main wurde inzwischen geändert. Prüfen Sie die neue Vorschau und bestätigen Sie erneut.",
    );
    const reset = editProblem(
      apiError("invalid_changes", 422, { reason: "base-not-on-target" }),
      CONTEXT,
    );
    expect(reset).toMatchObject({ key: "edit.errors.refChanged", stale: true });
    expect(reset.preview).toBeUndefined();
  });

  test("bad_request marks the operation fields the schema refuses", () => {
    const error = apiError("bad_request", 400, {
      issues: [
        { part: "body", path: ["operations", 0, "description"], message: "Too big" },
        { part: "body", path: ["title"], message: "Required" },
      ],
    });
    expect(editProblem(error, CONTEXT)).toMatchObject({
      key: "edit.errors.badRequest",
      fields: [{ index: 0, field: "description" }],
    });
  });

  test.each([
    ["no-changes", "Die Änderung ändert nichts an main."],
    ["duplicate-path", "Das hat nicht geklappt. Versuchen Sie es erneut."],
  ])("invalid_changes %s", (reason, german) => {
    expect(textOf(apiError("invalid_changes", 422, { reason }))).toBe(german);
  });

  test("the rest: network, server, unknown, proposal refs", () => {
    expect(editProblem(apiError("network_error", 0), CONTEXT)).toMatchObject({
      key: "edit.errors.network",
      retry: true,
    });
    expect(editProblem(apiError("internal_error", 500), CONTEXT)).toMatchObject({
      key: "edit.errors.failed",
      retry: true,
    });
    expect(editProblem(new Error("boom"), CONTEXT).key).toBe("edit.errors.failed");
    expect(editProblem(apiError("payload_too_large", 413), CONTEXT).key).toBe(
      "edit.errors.tooLarge",
    );
    expect(editProblem(apiError("ref_not_found", 404), CONTEXT).key).toBe(
      "edit.errors.refNotFound",
    );
    const proposal = { ...CONTEXT, ref: "proposal/12" };
    expect(editProblem(apiError("proposal_not_open", 409), proposal).key).toBe(
      "edit.errors.proposalNotOpen",
    );
    // `commitToProposal` on a number the server does not know.
    expect(editProblem(apiError("proposal_not_found", 404), proposal).key).toBe(
      "edit.errors.proposalNotOpen",
    );
    expect(editProblem(apiError("proposal_changed", 409), proposal)).toMatchObject({
      key: "edit.errors.proposalChanged",
      stale: true,
    });
  });

  test("a proposal whose head commit is gone: the review page's text with the admin restore", () => {
    // `commitToProposal` after a partial restore: no new preview or retry helps.
    const proposal = { ...CONTEXT, ref: "proposal/12" };
    const found = editProblem(apiError("proposal_head_missing", 404), proposal);
    expect(found).toEqual({ key: "proposals.review.headMissingRestore", params: {}, fields: [] });
    expect(textOf(apiError("proposal_head_missing", 404), proposal)).toBe(
      "Der Stand dieses Vorschlags fehlt im Repository (unvollständige Wiederherstellung). Ein Admin muss das Backup einspielen.",
    );
    expect(textOf(apiError("proposal_head_missing", 404), proposal, "en")).toBe(
      "This proposal's state is missing from the repository (incomplete restore). An admin must restore the backup.",
    );
  });

  test("the error texts render in both languages", () => {
    for (const code of [
      "forbidden",
      "compile_errors",
      "ref_changed",
      "proposal_changed",
      "proposal_not_open",
      "ref_not_found",
      "payload_too_large",
      "bad_request",
      "network_error",
      "internal_error",
    ]) {
      for (const locale of locales)
        expectRendered(textOf(apiError(code, 400), CONTEXT, locale), code);
    }
  });
});

test.each(locales)(
  "%s: interview summaries visibly mark free text and its mode without echoing source",
  (locale) => {
    const summary = {
      op: "writeDepartmentText" as const,
      params: { path: "departments/vertrieb/notes.c4v", mode: "create", lines: 2 },
    };
    expect(summaryKey(summary)).toBe("edit.summary.writeDepartmentText_create");
    const template = getResources(locale, "ui").edit.summary.writeDepartmentText_create;
    expect(template).toMatch(locale === "de" ? /Freitext/ : /[Ff]ree text/);
    expect(template).toContain("{{path}}");
    expect(template).toContain("{{lines}}");
    expect(summaryKey({ ...summary, params: { ...summary.params, mode: "append" } })).toBe(
      "edit.summary.writeDepartmentText_append",
    );
  },
);

test.each(locales)(
  "%s: fallback summaries and errors keep paths for Experts and hide them for other audiences",
  (locale) => {
    const path = "departments/vertrieb/notes.c4v";
    for (const audience of ["management", "keyuser", "expert"] as const) {
      const context = { ...CONTEXT, technical: audience === "expert" };
      for (const mode of ["create", "append"] as const) {
        const summary = { op: "writeDepartmentText" as const, params: { path, mode, lines: 2 } };
        const rendered = summaryText(summary, NAMES, options(locale, { audience }));
        expectRendered(rendered, locale + audience + mode);
        expect(rendered).toMatch(locale === "de" ? /Freitext/ : /[Ff]ree text/);
        expect(rendered).toContain("2");
        expect(rendered.includes(path)).toBe(audience === "expert");
      }
      for (const reason of ["invalid_text", "file_exists"] as const) {
        const problem = editProblem(
          apiError("invalid_edit", 422, { index: 0, reason, params: { file: path } }),
          context,
        );
        const rendered = editProblemText(problem, options(locale, { audience }));
        expectRendered(rendered, locale + audience + reason);
        expect(rendered.includes(path)).toBe(audience === "expert");
      }
    }
  },
);

test.each(locales)(
  "%s: metadata summaries use preview names when the client has no company model",
  (locale) => {
    const names = {
      ...NAMES,
      names: {
        ...NAMES.names,
        "process:o2c": "Order-to-Cash",
        "capability:qualitaetspruefung": "Qualitätsprüfung",
      },
    };
    const summaries = [
      { op: "setDepartmentPartOf", params: { department: "org:vertrieb", partOf: "org:leitung" } },
      { op: "setDepartmentSites", params: { department: "org:vertrieb", sites: ["org:werk_a"] } },
      {
        op: "setProcessCapabilities",
        params: { process: "process:o2c", capabilities: ["capability:qualitaetspruefung"] },
      },
    ] as const;
    for (const summary of summaries) {
      const text = summaryText(summary, names, options(locale, { model: undefined }));
      expectRendered(text, locale + summary.op);
      expect(text).not.toMatch(/org:|process:|capability:/);
      expect(text).toMatch(/Geschäftsführung|Werk A|Qualitätsprüfung/);
    }
  },
);
