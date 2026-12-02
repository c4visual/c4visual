import type { CompanyModel, Diagnostic } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { previewNames } from "../src/model/preview-names.ts";

function model(elements: readonly object[]): CompanyModel {
  return {
    elements: Object.fromEntries(
      elements.map((element) => [(element as { key: string }).key, element]),
    ),
  } as unknown as CompanyModel;
}

const system = (key: string, name: string) => ({ kind: "system", key, name });
const part = (kind: string, key: string, name: string, parent: string) => ({
  kind,
  key,
  name,
  parent,
});
const process = (key: string, name: string, steps: readonly object[]) => ({
  kind: "process",
  key,
  name,
  steps,
});

const NO_CHANGES = { added: [], removed: [], changed: [] };
const EMPTY = model([]);

describe("previewNames", () => {
  test("a first upload: every added element by its name, sorted by key", () => {
    const after = model([
      { kind: "department", key: "org:vertrieb", name: "Vertrieb" },
      system("element:erp", "ERP"),
      { kind: "capability", key: "capability:beschaffung", name: "Beschaffung" },
      system("element:crm", "CRM"),
    ]);
    const result = previewNames(
      EMPTY,
      after,
      {
        added: ["org:vertrieb", "element:erp", "capability:beschaffung", "element:crm"],
        removed: [],
        changed: [],
      },
      [],
    );
    expect(result).toEqual({
      names: {
        "capability:beschaffung": "Beschaffung",
        "element:crm": "CRM",
        "element:erp": "ERP",
        "org:vertrieb": "Vertrieb",
      },
      parents: {},
      steps: {},
    });
    // compareElementKeys, whatever order the model and the diff have.
    expect(Object.keys(result.names)).toEqual([
      "capability:beschaffung",
      "element:crm",
      "element:erp",
      "org:vertrieb",
    ]);
  });

  test("added and changed are named as staged, removed as on the branch", () => {
    const before = model([system("element:erp", "ERP"), system("element:crm", "CRM")]);
    const after = model([system("element:erp", "ERP (neu)"), system("element:dms", "DMS")]);
    const result = previewNames(
      before,
      after,
      { added: ["element:dms"], removed: ["element:crm"], changed: ["element:erp"] },
      [],
    );
    expect(result.names).toEqual({
      "element:crm": "CRM",
      "element:dms": "DMS",
      "element:erp": "ERP (neu)",
    });
  });

  test("parts bring their parents along, up to the system", () => {
    const after = model([
      system("element:erp", "ERP"),
      part("container", "element:erp.app", "ERP-Applikationsserver", "element:erp"),
      part("component", "element:erp.app.api", "REST-API", "element:erp.app"),
      part("module", "element:erp.pps", "PPS", "element:erp"),
      { kind: "masterData", key: "data:material", name: "Materialstamm" },
      part("attributeGroup", "data:material.dispo", "Dispo", "data:material"),
      { kind: "capability", key: "capability:a", name: "A" },
      { kind: "capability", key: "capability:a.b", name: "B", parent: "capability:a" },
    ]);
    const result = previewNames(
      EMPTY,
      after,
      {
        added: ["element:erp.app.api", "element:erp.pps", "data:material.dispo", "capability:a.b"],
        removed: [],
        changed: [],
      },
      [],
    );
    expect(result.names).toEqual({
      "element:erp": "ERP",
      "element:erp.app": "ERP-Applikationsserver",
      "element:erp.app.api": "REST-API",
      "element:erp.pps": "PPS",
      "data:material": "Materialstamm",
      "data:material.dispo": "Dispo",
      "capability:a.b": "B",
    });
    // Capabilities are not parts: the views name them without their parent.
    expect(result.parents).toEqual({
      "element:erp.app": "element:erp",
      "element:erp.app.api": "element:erp.app",
      "element:erp.pps": "element:erp",
      "data:material.dispo": "data:material",
    });
  });

  test("a column brings its table along, a table not its schema", () => {
    const before = model([
      { kind: "schema", key: "schema:erp_dbo", name: "dbo" },
      part("table", "schema:erp_dbo.kopf", "RECHNUNGSKOPF", "schema:erp_dbo"),
      part("column", "schema:erp_dbo.kopf.nummer", "RECHNUNG_NR", "schema:erp_dbo.kopf"),
    ]);
    const result = previewNames(
      before,
      EMPTY,
      { added: [], removed: ["schema:erp_dbo.kopf.nummer"], changed: [] },
      [],
    );
    expect(result.names).toEqual({
      "schema:erp_dbo.kopf": "RECHNUNGSKOPF",
      "schema:erp_dbo.kopf.nummer": "RECHNUNG_NR",
    });
    expect(result.parents).toEqual({ "schema:erp_dbo.kopf.nummer": "schema:erp_dbo.kopf" });
  });

  test("diagnostics: targets and key params, single or listed; text params, numbers and dangling keys are left out", () => {
    const after = model([
      system("element:erp", "ERP"),
      system("element:sap", "SAP"),
      system("element:crm", "CRM"),
      { kind: "masterData", key: "data:kunde", name: "Kundenstamm" },
      { kind: "department", key: "org:einkauf", name: "Einkauf" },
      { kind: "department", key: "org:vertrieb", name: "Vertrieb" },
      system("element:einkauf.bewertung", "Bewertung.xlsx"),
    ]);
    const diagnostics: Diagnostic[] = [
      {
        code: "C4V-MD-002",
        severity: "error",
        params: { data: "data:kunde", systems: ["element:erp", "element:sap"] },
        target: "data:kunde",
      },
      {
        code: "C4V-ORG-001",
        severity: "error",
        params: { cycle: ["org:einkauf", "org:vertrieb", "org:einkauf"] },
        target: "org:einkauf",
      },
      // `id` and `reference` are source text, even when they look like keys.
      { code: "C4V-ID-001", severity: "error", params: { id: "element:crm", file: "a.c4v" } },
      { code: "C4V-REF-001", severity: "error", params: { reference: "element:crm" } },
      { code: "C4V-ORG-002", severity: "info", params: { companies: 0 } },
      {
        code: "C4V-LOC-001",
        severity: "warning",
        params: { element: "element:einkauf.bewertung", department: "org:einkauf" },
        target: "element:einkauf.bewertung",
      },
      // Never declared: no name to give.
      { code: "C4V-FILE-003", severity: "error", params: { department: "org:qs" } },
    ];
    expect(previewNames(EMPTY, after, NO_CHANGES, diagnostics).names).toEqual({
      "org:einkauf": "Einkauf",
      "org:vertrieb": "Vertrieb",
      "element:einkauf.bewertung": "Bewertung.xlsx",
      "element:erp": "ERP",
      "element:sap": "SAP",
      "data:kunde": "Kundenstamm",
    });
  });

  test("steps: the named steps of named processes, from the staged model", () => {
    const before = model([
      process("process:o2c", "Order-to-Cash", [{ id: "Task_Alt", name: "Alt" }]),
    ]);
    const after = model([
      process("process:o2c", "Order-to-Cash", [
        { id: "Task_Angebot", name: "Angebot erstellen" },
        { id: "Task_Ohne" },
        { id: "Task_Auftrag", name: "Auftrag erfassen" },
        { id: "Task_Angebot", name: "Zweite Deklaration" },
      ]),
      process("process:p2p", "Procure-to-Pay", [{ id: "bestellen" }]),
      process("process:unbeteiligt", "Unbeteiligt", [{ id: "a", name: "A" }]),
    ]);
    const result = previewNames(
      before,
      after,
      { added: ["process:p2p"], removed: [], changed: ["process:o2c"] },
      [],
    );
    expect(result.steps).toEqual({
      "process:o2c": { Task_Angebot: "Angebot erstellen", Task_Auftrag: "Auftrag erfassen" },
    });
    expect(Object.keys(result.steps["process:o2c"] ?? {})).toEqual([
      "Task_Angebot",
      "Task_Auftrag",
    ]);
  });

  test("a removed process has no steps to name", () => {
    const before = model([process("process:alt", "Alt", [{ id: "a", name: "A" }])]);
    const result = previewNames(
      before,
      EMPTY,
      { added: [], removed: ["process:alt"], changed: [] },
      [],
    );
    expect(result).toEqual({ names: { "process:alt": "Alt" }, parents: {}, steps: {} });
  });
});

test("metadata references carry before/after names without a client model or arbitrary property scanning", () => {
  const refs = [
    { kind: "department", key: "org:old", name: "Alte Leitung" },
    { kind: "department", key: "org:new", name: "Neue Leitung" },
    { kind: "site", key: "org:north", name: "Nord" },
    { kind: "site", key: "org:south", name: "Süd" },
    { kind: "capability", key: "capability:old", name: "Alt" },
    { kind: "capability", key: "capability:new", name: "Neu" },
    { kind: "department", key: "org:secret", name: "Nicht angefordert" },
  ];
  const before = model([
    ...refs,
    {
      kind: "department",
      key: "org:d",
      name: "D",
      partOf: "org:old",
      sites: ["org:north"],
      properties: { note: "org:secret" },
    },
    { kind: "process", key: "process:p", name: "P", steps: [], capabilities: ["capability:old"] },
  ]);
  const after = model([
    ...refs,
    {
      kind: "department",
      key: "org:d",
      name: "D",
      partOf: "org:new",
      sites: ["org:south"],
      properties: { note: "org:secret" },
    },
    { kind: "process", key: "process:p", name: "P", steps: [], capabilities: ["capability:new"] },
  ]);
  const names = previewNames(
    before,
    after,
    { added: [], removed: [], changed: ["org:d", "process:p"] },
    [],
  ).names;
  expect(names).toMatchObject({
    "org:old": "Alte Leitung",
    "org:new": "Neue Leitung",
    "org:north": "Nord",
    "org:south": "Süd",
    "capability:old": "Alt",
    "capability:new": "Neu",
    "org:d": "D",
    "process:p": "P",
  });
  expect(names).not.toHaveProperty("org:secret");
});
