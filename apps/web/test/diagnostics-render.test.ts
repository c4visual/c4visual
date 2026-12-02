import type { CompanyModel, Diagnostic } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import {
  countSeverities,
  departmentOptions,
  diagnosticLabels,
  diagnosticMessage,
  type PreviewNames,
  sourceText,
} from "../src/features/diagnostics/render";
import { dslPath } from "../src/features/views/text";
import { DIAGNOSTICS, GAP, MEDIENBRUCH, MODEL, NO_COMPANY, REF_ERROR } from "./review-fixtures";

describe("labels per audience (packages/i18n: render a diagnostic in three steps)", () => {
  test("Management and KeyUsers read display names, Experts DSL paths", () => {
    const names = diagnosticLabels(MODEL, "management");
    const paths = diagnosticLabels(MODEL, "expert");

    expect(names.element("element:einkauf.lieferantenbewertung")).toBe("Lieferantenbewertung.xlsx");
    expect(diagnosticLabels(MODEL, "keyuser").element("org:vertrieb")).toBe("Vertrieb");
    expect(paths.element("element:einkauf.lieferantenbewertung")).toBe(
      "einkauf.lieferantenbewertung",
    );
    expect(names.technical).toBe(false);
    expect(paths.technical).toBe(true);
  });

  test("parts carry their system, as the views name them", () => {
    const model = {
      elements: {
        ...MODEL.elements,
        "element:erp.vertrieb": {
          kind: "module",
          key: "element:erp.vertrieb",
          id: "vertrieb",
          name: "Vertrieb",
          parent: "element:erp",
          tags: [],
          properties: {},
        },
      },
    } as unknown as CompanyModel;

    expect(diagnosticLabels(model, "management").element("element:erp.vertrieb")).toBe(
      "ERP · Vertrieb",
    );
    expect(diagnosticLabels(model, "expert").element("element:erp.vertrieb")).toBe("erp.vertrieb");
  });

  test("unresolved keys and a missing model fall back to the DSL path", () => {
    expect(diagnosticLabels(MODEL, "management").element("element:gibt_es_nicht")).toBe(
      "gibt_es_nicht",
    );
    expect(diagnosticLabels(undefined, "management").element("element:erp")).toBe("erp");
    expect(dslPath("not a key")).toBe("not a key");
  });

  test("an upload preview's names come first, then the model, then the DSL path", () => {
    const preview: PreviewNames = {
      names: {
        "element:erp": "ERP (neu)",
        "element:erp.app": "Applikationsserver",
        "element:erp.app.api": "REST-API",
        "element:vertrieb.messeleads": "Messeleads",
      },
      parents: { "element:erp.app": "element:erp", "element:erp.app.api": "element:erp.app" },
      steps: { "process:o2c": { Task_Angebot: "Angebot anlegen", Task_Neu: "Neuer Schritt" } },
    };
    const labels = diagnosticLabels(MODEL, "management", preview);

    // Staged names win over the ref's model (a rename in the upload); new keys resolve too.
    expect(labels.element("element:erp")).toBe("ERP (neu)");
    expect(labels.element("element:vertrieb.messeleads")).toBe("Messeleads");
    expect(labels.element("element:erp.app.api")).toBe("ERP (neu) · Applikationsserver · REST-API");
    expect(labels.element("element:crm")).toBe("CRM");
    expect(labels.element("element:gibt_es_nicht")).toBe("gibt_es_nicht");
    expect(diagnosticLabels(undefined, "keyuser", preview).element("element:crm")).toBe("crm");
    expect(labels.step("process:o2c", "Task_Angebot")).toBe("Angebot anlegen");
    expect(labels.step("process:o2c", "Task_Neu")).toBe("Neuer Schritt");
    expect(labels.step("process:o2c", "Task_Auftrag")).toBe("Auftrag erfassen");
    expect(labels.step("process:o2c", "Task_X")).toBe("Task_X");
    // Experts read ids, whatever the preview names.
    const expert = diagnosticLabels(MODEL, "expert", preview);
    expect(expert.element("element:erp.app.api")).toBe("erp.app.api");
    expect(expert.step("process:o2c", "Task_Angebot")).toBe("Task_Angebot");
  });

  test("preview names are looked up as own keys only, and a parent cycle ends", () => {
    const preview: PreviewNames = {
      names: { "element:a.b": "B", "element:a": "A" },
      parents: { "element:a.b": "element:a", "element:a": "element:a.b" },
      steps: { "process:p": { s: "S" } },
    };
    const labels = diagnosticLabels(undefined, "management", preview);
    expect(labels.element("element:a.b")).toBe("A · B");
    expect(labels.step("process:p", "constructor")).toBe("constructor");
    expect(labels.step("process:toString", "s")).toBe("s");
  });

  test("step ids read as the step names of their process, except for Experts", () => {
    expect(diagnosticLabels(MODEL, "management").step("process:o2c", "Task_Angebot")).toBe(
      "Angebot erstellen",
    );
    expect(diagnosticLabels(MODEL, "management").step("process:o2c", "Task_X")).toBe("Task_X");
    expect(diagnosticLabels(MODEL, "expert").step("process:o2c", "Task_Angebot")).toBe(
      "Task_Angebot",
    );
  });
});

describe("diagnosticMessage (rendered by @c4visual/diagnostic-text)", () => {
  test("key and step params read as the audience reads them", () => {
    const named = diagnosticMessage("de", MEDIENBRUCH, diagnosticLabels(MODEL, "management"));
    for (const text of [
      "Order-to-Cash",
      "Angebot",
      "Angebot erstellen",
      "CRM",
      "Auftrag erfassen",
    ]) {
      expect(named).toContain(`„${text}“`);
    }
    const technical = diagnosticMessage("en", MEDIENBRUCH, diagnosticLabels(MODEL, "expert"));
    for (const text of ["o2c", "angebot", "Task_Angebot", "crm", "Task_Auftrag", "erp"]) {
      expect(technical).toContain(`“${text}”`);
    }
  });

  test("step ids without a process param belong to the target process", () => {
    const stepOnly: Diagnostic = {
      code: "C4V-PR-006",
      severity: "warning",
      params: { step: "Task_Auftrag" },
      target: "process:o2c",
    };
    expect(diagnosticMessage("de", stepOnly, diagnosticLabels(MODEL, "keyuser"))).toContain(
      "„Auftrag erfassen“",
    );
  });

  test("lists are joined with commas, a cycle with arrows", () => {
    const labels = diagnosticLabels(MODEL, "management");
    const twoLeaders: Diagnostic = {
      code: "C4V-MD-002",
      severity: "error",
      params: { data: "data:angebot", systems: ["element:crm", "element:erp"] },
    };
    const cycle: Diagnostic = {
      code: "C4V-ORG-001",
      severity: "error",
      params: { cycle: ["org:vertrieb", "org:einkauf", "org:vertrieb"] },
    };
    expect(diagnosticMessage("en", twoLeaders, labels)).toContain("CRM, ERP");
    expect(diagnosticMessage("de", cycle, labels)).toContain("Vertrieb → Einkauf → Vertrieb");
  });

  test("a documented manual handover (C4V-PR-003) is appended", () => {
    const documented: Diagnostic = {
      ...MEDIENBRUCH,
      params: { ...MEDIENBRUCH.params, manualInterfaces: ["interface:crm_erp_angebot"] },
    };
    expect(diagnosticMessage("en", documented, diagnosticLabels(MODEL, "expert"))).toMatch(
      / The handover is documented as the manual interface “crm_erp_angebot”.$/,
    );
  });

  test("interpolates the localized message", () => {
    expect(diagnosticMessage("de", GAP, diagnosticLabels(MODEL, "management"))).toBe(
      "Die Fähigkeit „Qualitätsprüfung“ wird von keinem System und keinem Modul unterstützt (Lücke).",
    );
    expect(diagnosticMessage("en", GAP, diagnosticLabels(MODEL, "expert"))).toBe(
      "No system or module supports the capability “qualitaetspruefung” (gap).",
    );
  });

  test("appends “did you mean” when the diagnostic suggests something", () => {
    expect(diagnosticMessage("de", REF_ERROR, diagnosticLabels(MODEL, "expert"))).toBe(
      "Unbekannter Verweis: „erp.vertreib“ wurde nicht gefunden. Meinten Sie „erp.vertrieb“?",
    );
    expect(diagnosticMessage("en", REF_ERROR, diagnosticLabels(MODEL, "expert"))).toBe(
      "Unknown reference: “erp.vertreib” was not found. Did you mean “erp.vertrieb”?",
    );
  });

  test("an unreadable BPMN file (C4V-PR-007) names the parser's reason", () => {
    const unreadable: Diagnostic = {
      code: "C4V-PR-007",
      severity: "error",
      target: "process:o2c",
      params: { process: "process:o2c", file: "departments/vertrieb/o2c.bpmn", reason: "doctype" },
    };
    expect(diagnosticMessage("de", unreadable, diagnosticLabels(MODEL, "keyuser"))).toContain(
      "des Prozesses „Order-to-Cash“ lässt sich nicht lesen: Sie enthält eine DOCTYPE-Angabe",
    );
    expect(diagnosticMessage("en", unreadable, diagnosticLabels(MODEL, "expert"))).toContain(
      "of the process “o2c” cannot be read: it declares a DOCTYPE",
    );
  });

  test("an unknown code shows the code instead of nothing", () => {
    const unknown: Diagnostic = { code: "C4V-NEW-999", severity: "info", params: {} };
    expect(diagnosticMessage("de", unknown, diagnosticLabels(MODEL, "expert"))).toBe("C4V-NEW-999");
  });
});

describe("helpers", () => {
  test("countSeverities counts per severity", () => {
    expect(countSeverities(DIAGNOSTICS)).toEqual({ error: 1, warning: 2, info: 2 });
    expect(countSeverities([])).toEqual({ error: 0, warning: 0, info: 0 });
  });

  test("departmentOptions lists the model's departments sorted by label", () => {
    expect(departmentOptions(MODEL, diagnosticLabels(MODEL, "management"), "de")).toEqual([
      { key: "org:einkauf", label: "Einkauf" },
      { key: "org:vertrieb", label: "Vertrieb" },
    ]);
    expect(departmentOptions(undefined, diagnosticLabels(undefined, "expert"), "de")).toEqual([]);
  });

  test("sourceText is file and 1-based line; none for workspace-level findings", () => {
    expect(sourceText(REF_ERROR)).toBe("departments/vertrieb/vertrieb.c4v:11");
    expect(sourceText(NO_COMPANY)).toBeUndefined();
  });
});
