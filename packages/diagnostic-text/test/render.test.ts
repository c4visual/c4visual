import {
  type DiagnosticTexts,
  diagnosticTexts,
  dslPath,
  messageParams,
  renderDiagnostic,
  renderDiagnosticWith,
  STEP_PARAMS,
} from "@c4visual/diagnostic-text";
import type { Diagnostic } from "@c4visual/model";
import { describe, expect, test } from "vitest";

const NAMES: Readonly<Record<string, string>> = {
  "element:crm": "CRM",
  "element:erp": "ERP",
  "element:erp.pps": "ERP · PPS",
  "data:angebot": "Angebot",
  "data:material.dispo": "Material · Disposition",
  "interface:crm_erp_angebot": "Angebot per E-Mail",
  "interface:crm_erp_fax": "Angebot per Fax",
  "org:einkauf": "Einkauf",
  "org:vertrieb": "Vertrieb",
  "process:o2c": "Order-to-Cash",
};

/** Display names as Management and KeyUsers read them; DSL paths for unknown keys. */
const byName = (key: string): string => NAMES[key] ?? dslPath(key);

const STEPS: Readonly<Record<string, string>> = {
  Task_Angebot: "Angebot erstellen",
  Task_Auftrag: "Auftrag erfassen",
};
const stepName = (process: string | undefined, step: string): string =>
  process === "process:o2c" ? (STEPS[step] ?? step) : step;

const MEDIENBRUCH: Diagnostic = {
  code: "C4V-PR-003",
  severity: "warning",
  target: "process:o2c",
  params: {
    process: "process:o2c",
    data: "data:angebot",
    fromStep: "Task_Angebot",
    fromSystem: "element:crm",
    toStep: "Task_Auftrag",
    toSystem: "element:erp",
  },
};

describe("dslPath", () => {
  test("an element key becomes its DSL path; other text stays", () => {
    expect(dslPath("element:erp.pps")).toBe("erp.pps");
    expect(dslPath("data:material.dispo")).toBe("material.dispo");
    expect(dslPath("erp.vertreib")).toBe("erp.vertreib");
    expect(dslPath("nope:x")).toBe("nope:x");
  });
});

describe("messageParams", () => {
  test("resolves key params with resolveKey and step params with resolveStep", () => {
    expect(messageParams(MEDIENBRUCH, byName, { resolveStep: stepName })).toEqual({
      process: "Order-to-Cash",
      data: "Angebot",
      fromStep: "Angebot erstellen",
      fromSystem: "CRM",
      toStep: "Auftrag erfassen",
      toSystem: "ERP",
    });
  });

  test("without resolveStep, step ids stay as they are", () => {
    const values = messageParams(MEDIENBRUCH, dslPath);
    expect(values.fromStep).toBe("Task_Angebot");
    expect(values.fromSystem).toBe("crm");
    expect(STEP_PARAMS).toEqual(["fromStep", "step", "toStep"]);
  });

  test("step ids without a process param belong to the target process", () => {
    const stepOnly: Diagnostic = {
      code: "C4V-PR-006",
      severity: "warning",
      params: { step: "Task_Auftrag" },
      target: "process:o2c",
    };
    expect(messageParams(stepOnly, byName, { resolveStep: stepName }).step).toBe(
      "Auftrag erfassen",
    );
  });

  test("text params and numbers are kept as they are; text is never resolved", () => {
    const ref: Diagnostic = {
      code: "C4V-REF-001",
      severity: "error",
      params: { reference: "element:crm", suggestion: "erp" },
    };
    expect(messageParams(ref, byName)).toEqual({ reference: "element:crm", suggestion: "erp" });
    const none: Diagnostic = { code: "C4V-ORG-002", severity: "error", params: { companies: 0 } };
    expect(messageParams(none, byName)).toEqual({ companies: "0" });
  });

  test("`id` is the identifier: a key becomes its DSL path for every reader, never a name", () => {
    const duplicate: Diagnostic = {
      code: "C4V-ID-001",
      severity: "error",
      params: { id: "element:erp", file: "catalog/systems.c4v" },
    };
    for (const resolveKey of [byName, dslPath]) {
      expect(messageParams(duplicate, resolveKey).id).toBe("erp");
      expect(renderDiagnostic(duplicate, "en", resolveKey)).toBe(
        "The ID “erp” is used twice: it is already declared in “catalog/systems.c4v”.",
      );
      expect(renderDiagnostic(duplicate, "de", resolveKey)).toBe(
        "Die ID „erp“ ist doppelt vergeben: Sie ist bereits in „catalog/systems.c4v“ deklariert.",
      );
    }
    // An id as written (C4V-ID-002, C4V-FILE-002) stays as it is.
    const badId: Diagnostic = { code: "C4V-ID-002", severity: "warning", params: { id: "Bad_Id" } };
    expect(messageParams(badId, byName).id).toBe("Bad_Id");
  });

  test("C4V-PR-003 names the finding as the English UI does: manual handover", () => {
    expect(renderDiagnostic(MEDIENBRUCH, "en", byName, { resolveStep: stepName })).toBe(
      "Manual handover (Medienbruch) in the process “Order-to-Cash”: “Angebot” passes from “CRM” " +
        "(step “Angebot erstellen”) to “ERP” (step “Auftrag erfassen”), but no interface carries " +
        "it. The data is handed over by hand.",
    );
    expect(renderDiagnostic(MEDIENBRUCH, "de", byName)).toMatch(/^Medienbruch im Prozess/);
  });

  test("joins lists with commas and a cycle with arrows", () => {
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
    expect(messageParams(twoLeaders, byName).systems).toBe("CRM, ERP");
    expect(messageParams(cycle, byName).cycle).toBe("Vertrieb → Einkauf → Vertrieb");
    expect(messageParams(cycle, dslPath).cycle).toBe("vertrieb → einkauf → vertrieb");
    // A path cut at the cap does not end where it starts: it ends with an ellipsis.
    const cut: Diagnostic = { ...cycle, params: { cycle: ["org:vertrieb", "org:einkauf"] } };
    expect(messageParams(cut, byName).cycle).toBe("Vertrieb → Einkauf → …");
    const alone: Diagnostic = { ...cycle, params: { cycle: ["org:vertrieb"] } };
    expect(messageParams(alone, dslPath).cycle).toBe("vertrieb → …");
  });
});

describe("renderDiagnostic", () => {
  test("interpolates diagnostics:<code> in the locale with resolved params", () => {
    const consumer: Diagnostic = {
      code: "C4V-MD-003",
      severity: "warning",
      params: { consumer: "element:erp.pps", data: "data:material.dispo" },
    };
    expect(renderDiagnostic(consumer, "en", dslPath)).toBe(
      "“erp.pps” consumes the master data “material.dispo”, but no interface delivers it.",
    );
    expect(renderDiagnostic(consumer, "de", byName)).toContain("„ERP · PPS“");
    expect(renderDiagnostic(MEDIENBRUCH, "de", byName, { resolveStep: stepName })).toContain(
      "„Angebot erstellen“",
    );
  });

  test("lists are joined, cycles with arrows", () => {
    expect(
      renderDiagnostic(
        { code: "C4V-ORG-001", params: { cycle: ["org:a", "org:b", "org:a"] } },
        "de",
        dslPath,
      ),
    ).toBe("Zirkelbezug in der Abteilungshierarchie (partOf): a → b → a.");
  });

  test("a cycle cut at the cap ends with an ellipsis, in German and English", () => {
    const cut = { code: "C4V-KPI-005", params: { cycle: ["measure:a", "measure:b"] } } as const;
    expect(renderDiagnostic(cut, "en", dslPath)).toBe(
      "Cycle in the formulas of the KPIs: a → b → …. A KPI cannot be computed from itself.",
    );
    expect(renderDiagnostic(cut, "de", dslPath)).toBe(
      "Zirkelbezug in den Formeln der Kennzahlen: a → b → …. Eine Kennzahl kann nicht aus sich " +
        "selbst berechnet werden.",
    );
  });

  test("C4V-PR-010 shows the loop, C4V-PR-011 the archived process, by name or path (spec 1.5)", () => {
    const loop: Diagnostic = {
      code: "C4V-PR-010",
      severity: "warning",
      target: "process:o2c",
      params: { process: "process:o2c", cycle: ["process:o2c", "process:p2p", "process:o2c"] },
    };
    expect(renderDiagnostic(loop, "de", byName)).toBe(
      "Der Prozess „Order-to-Cash“ ruft sich über seine Schritte selbst auf: Order-to-Cash → p2p " +
        "→ Order-to-Cash. Ein Prozess kann nicht Teil seines eigenen Schritts sein. Einen der " +
        "Aufrufe („calls“) entfernen; startet der Prozess danach erneut, „triggers“ verwenden.",
    );
    expect(renderDiagnostic(loop, "en", dslPath)).toBe(
      "The process “o2c” calls itself through its steps: o2c → p2p → o2c. A process cannot be " +
        "part of its own step. Remove one of the calls; if the process starts again afterwards, " +
        "use “triggers”.",
    );
    const cut = { ...loop, params: { process: "process:o2c", cycle: ["process:o2c"] } };
    expect(renderDiagnostic(cut, "en", dslPath)).toContain(": o2c → …. A process cannot");

    const archived: Diagnostic = {
      code: "C4V-PR-011",
      severity: "warning",
      target: "process:p2p",
      params: { process: "process:p2p", calledProcess: "process:o2c" },
    };
    expect(renderDiagnostic(archived, "de", byName)).toBe(
      "Ein Schritt des Prozesses „p2p“ ruft den archivierten Prozess „Order-to-Cash“ auf. Ein " +
        "archivierter Prozess läuft nicht mehr, der Schritt ist damit nirgends beschrieben. Den " +
        "Schritt mit einem anderen Prozess verknüpfen, die Verknüpfung entfernen oder " +
        "„Order-to-Cash“ wiederherstellen.",
    );
    expect(renderDiagnostic(archived, "en", dslPath)).toBe(
      "A step of the process “p2p” calls the archived process “o2c”. An archived process no longer " +
        "runs, so nothing describes the step. Link the step to another process, remove the link, " +
        "or restore “o2c”.",
    );
  });

  test("a suggestion appends ui:diagnostics.didYouMean", () => {
    const ref: Diagnostic = {
      code: "C4V-REF-001",
      severity: "error",
      params: { reference: "erp.vertreib", suggestion: "erp.vertrieb" },
    };
    expect(renderDiagnostic(ref, "de", byName)).toBe(
      "Unbekannter Verweis: „erp.vertreib“ wurde nicht gefunden. Meinten Sie „erp.vertrieb“?",
    );
    expect(renderDiagnostic(ref, "en", byName)).toBe(
      "Unknown reference: “erp.vertreib” was not found. Did you mean “erp.vertrieb”?",
    );
  });

  test("manualInterfaces (C4V-PR-003) appends ui:diagnostics.manualHandover, or manualHandoverMany for several, resolved", () => {
    const documented: Diagnostic = {
      ...MEDIENBRUCH,
      params: { ...MEDIENBRUCH.params, manualInterfaces: ["interface:crm_erp_angebot"] },
    };
    const plain = renderDiagnostic(MEDIENBRUCH, "de", byName, { resolveStep: stepName });
    expect(renderDiagnostic(documented, "de", byName, { resolveStep: stepName })).toBe(
      `${plain} Die Übergabe ist als manuelle Schnittstelle „Angebot per E-Mail“ dokumentiert.`,
    );
    const two: Diagnostic = {
      ...MEDIENBRUCH,
      params: {
        ...MEDIENBRUCH.params,
        manualInterfaces: ["interface:crm_erp_angebot", "interface:crm_erp_fax"],
      },
    };
    // Two or more: the plural text, each name in its own quotation marks.
    expect(renderDiagnostic(two, "en", dslPath)).toMatch(
      / The handover is documented as the manual interfaces “crm_erp_angebot”, “crm_erp_fax”\.$/,
    );
    expect(renderDiagnostic(two, "de", byName, { resolveStep: stepName })).toBe(
      `${plain} Die Übergabe ist als manuelle Schnittstellen „Angebot per E-Mail“, „Angebot per Fax“ dokumentiert.`,
    );
    const one: Diagnostic = {
      ...MEDIENBRUCH,
      params: { ...MEDIENBRUCH.params, manualInterfaces: "interface:crm_erp_fax" },
    };
    expect(renderDiagnostic(one, "en", byName)).toMatch(
      / The handover is documented as the manual interface “Angebot per Fax”\.$/,
    );
    const empty: Diagnostic = {
      ...MEDIENBRUCH,
      params: { ...MEDIENBRUCH.params, manualInterfaces: [] },
    };
    expect(renderDiagnostic(empty, "en", dslPath)).toBe(
      renderDiagnostic(MEDIENBRUCH, "en", dslPath),
    );
  });

  test("an unknown code renders as the code; a placeholder without its param stays", () => {
    expect(renderDiagnostic({ code: "C4V-XYZ-999", params: {} }, "en", dslPath)).toBe(
      "C4V-XYZ-999",
    );
    expect(renderDiagnostic({ code: "C4V-MD-003", params: {} }, "en", dslPath)).toContain(
      "{{consumer}}",
    );
  });

  test("no param is looked up on the prototype", () => {
    const tricky: Diagnostic = {
      code: "C4V-REF-001",
      severity: "error",
      params: { reference: "constructor" },
    };
    expect(renderDiagnostic(tricky, "en", dslPath)).toBe(
      "Unknown reference: “constructor” was not found.",
    );
    expect(renderDiagnostic({ code: "C4V-toString", params: {} }, "en", dslPath)).toBe(
      "C4V-toString",
    );
  });

  test("renderDiagnosticWith renders over texts the caller holds, also as plain data", () => {
    const documented: Diagnostic = {
      ...MEDIENBRUCH,
      params: { ...MEDIENBRUCH.params, manualInterfaces: ["interface:crm_erp_angebot"] },
    };
    for (const locale of ["de", "en"] as const) {
      const texts: DiagnosticTexts = JSON.parse(JSON.stringify(diagnosticTexts(locale)));
      expect(renderDiagnosticWith(documented, texts, byName, { resolveStep: stepName })).toBe(
        renderDiagnostic(documented, locale, byName, { resolveStep: stepName }),
      );
      const unreadable = unreadableBpmn("doctype");
      expect(renderDiagnosticWith(unreadable, texts, byName)).toBe(
        renderDiagnostic(unreadable, locale, byName),
      );
    }
    const texts = {
      diagnostics: { "C4V-REF-001": "Missing {{reference}}.", "C4V-PR-007": "No: {{reason}}." },
      didYouMean: "Try {{suggestion}}.",
      manualHandover: "Manual: {{manualInterfaces}}.",
      manualHandoverMany: "Manuals: {{manualInterfaces}}.",
      manualHandoverName: "<{{manualInterface}}>",
      enums: { bpmnParseError: { invalid: "broken" } },
    };
    expect(
      renderDiagnosticWith(
        { code: "C4V-REF-001", params: { reference: "erp.x", manualInterfaces: ["a", "b"] } },
        texts,
        dslPath,
      ),
    ).toBe("Missing erp.x. Manuals: <a>, <b>.");
    expect(
      renderDiagnosticWith(
        { code: "C4V-REF-001", params: { reference: "erp.x", suggestion: "erp.y" } },
        texts,
        dslPath,
      ),
    ).toBe("Missing erp.x. Try erp.y.");
    expect(renderDiagnosticWith(unreadableBpmn("invalid"), texts, dslPath)).toBe("No: broken.");
  });
});

/** C4V-PR-007 as `packages/bpmn` reports it, with the parser's `reason`. */
function unreadableBpmn(reason: string): Diagnostic {
  return {
    code: "C4V-PR-007",
    severity: "error",
    target: "process:o2c",
    params: { process: "process:o2c", file: "departments/vertrieb/o2c.bpmn", reason },
  };
}

describe("enum params (diagnosticEnumParams)", () => {
  test("C4V-PR-007 names the parser's reason in the locale", () => {
    expect(renderDiagnostic(unreadableBpmn("notBpmn"), "de", byName)).toBe(
      "Die BPMN-Datei „departments/vertrieb/o2c.bpmn“ des Prozesses „Order-to-Cash“ lässt sich " +
        "nicht lesen: Sie ist XML, aber kein BPMN 2.0. Bis sie korrigiert ist, gilt die " +
        "Reihenfolge der Schritte im Prozess.",
    );
    expect(renderDiagnostic(unreadableBpmn("notBpmn"), "en", dslPath)).toBe(
      "The BPMN file “departments/vertrieb/o2c.bpmn” of the process “o2c” cannot be read: it is " +
        "XML, but not BPMN 2.0. Until it is fixed, the steps run in the order they are written.",
    );
    expect(renderDiagnostic(unreadableBpmn("doctype"), "de", byName)).toContain(
      "lässt sich nicht lesen: Sie enthält eine DOCTYPE-Angabe, die in BPMN-Dateien nicht erlaubt ist.",
    );
    expect(renderDiagnostic(unreadableBpmn("doctype"), "en", byName)).toContain(
      "cannot be read: it declares a DOCTYPE, which BPMN files must not do.",
    );
    expect(renderDiagnostic(unreadableBpmn("invalid"), "de", byName)).toContain(
      "lässt sich nicht lesen: Sie ist kein gültiges XML (leer, abgeschnitten oder beschädigt).",
    );
    expect(renderDiagnostic(unreadableBpmn("invalid"), "en", byName)).toContain(
      "cannot be read: it is not valid XML (empty, cut off or damaged).",
    );
  });

  test("messageParams keeps the value; an unknown value renders as it is, never from the prototype", () => {
    expect(messageParams(unreadableBpmn("doctype"), dslPath).reason).toBe("doctype");
    expect(renderDiagnostic(unreadableBpmn("somethingNew"), "en", dslPath)).toContain(
      "cannot be read: somethingNew.",
    );
    expect(renderDiagnostic(unreadableBpmn("constructor"), "en", dslPath)).toContain(
      "cannot be read: constructor.",
    );
  });

  test("C4V-VAL-005 names what the well-known property holds, in the locale", () => {
    const malformed = (valueFormat: string, value: string, property: string) => ({
      code: "C4V-VAL-005" as const,
      params: { value, property, valueFormat },
      target: "element:erp" as const,
    });
    expect(renderDiagnostic(malformed("date", "31.12.2028", "contract_end"), "de", byName)).toBe(
      "Die Eigenschaft „contract_end“ erwartet ein Datum als JJJJ-MM-TT (etwa 2027-12-31); " +
        "„31.12.2028“ ist das nicht.",
    );
    expect(renderDiagnostic(malformed("integer", "drei", "users"), "en", dslPath)).toBe(
      "The property “users” expects a whole number (such as 12); “drei” is not.",
    );
    expect(renderDiagnostic(malformed("number", "viel", "cost_per_year"), "en", dslPath)).toBe(
      "The property “cost_per_year” expects a number with a point as the decimal separator " +
        "(such as 48000 or 1250.50); “viel” is not.",
    );
  });

  test("the findings of the well-known properties name the system and the dates", () => {
    expect(
      renderDiagnostic(
        {
          code: "C4V-VAL-006",
          params: {
            value: "activ",
            property: "lifecycle",
            expected: ["planned", "active", "phase_out", "end_of_life"],
            suggestion: "active",
          },
          target: "element:erp",
        },
        "en",
        dslPath,
      ),
    ).toBe(
      "“activ” is not a known value of the property “lifecycle”. Known values: planned, active, " +
        "phase_out, end_of_life. A value scale (propertyScale) declares your own values. " +
        "Did you mean “active”?",
    );
    const contract = {
      element: "element:erp",
      date: "2027-03-31",
      months: 6,
      lastDay: "2026-09-30",
    };
    const notice = (state: "open" | "missed", locale: "de" | "en") =>
      renderDiagnostic(
        { code: "C4V-VAL-009", params: { ...contract, notice: state } },
        locale,
        dslPath,
      );
    expect(notice("open", "en")).toBe(
      "The contract for “erp” ends on 2027-03-31. You can give notice until 2026-09-30.",
    );
    expect(notice("missed", "en")).toContain("The time to give notice ended on 2026-09-30.");
    expect(notice("open", "de")).toBe(
      "Der Vertrag für „erp“ endet am 2027-03-31. Kündigen können Sie bis zum 2026-09-30.",
    );
    expect(notice("missed", "de")).toContain(
      "Die Frist zum Kündigen ist am 2026-09-30 abgelaufen.",
    );
  });

  test("C4V-SRC-017 names the table's role, C4V-SRC-018 the dbt name's problem (spec 1.2)", () => {
    const meaningless: Diagnostic = {
      code: "C4V-SRC-017",
      severity: "warning",
      target: "schema:erp_dbo.kopf",
      params: { element: "schema:erp_dbo.kopf", keyword: "dbt", tableRole: "source" },
    };
    expect(renderDiagnostic(meaningless, "en", dslPath)).toMatch(
      /^“dbt” has no meaning on “erp_dbo\.kopf” \(the table’s role: Source table\)\. /,
    );
    expect(renderDiagnostic(meaningless, "de", dslPath)).toMatch(
      /^„dbt“ hat bei „erp_dbo\.kopf“ keine Bedeutung \(Rolle der Tabelle: Quelltabelle\)\. /,
    );
    const duplicate: Diagnostic = {
      code: "C4V-SRC-018",
      severity: "warning",
      target: "schema:bi_mart.b",
      params: { table: "schema:bi_mart.b", dbt: "fct_sales", dbtProblem: "duplicate" },
    };
    expect(renderDiagnostic(duplicate, "en", dslPath)).toMatch(
      /^The dbt name “fct_sales” of the table “bi_mart\.b” is the dbt name of another table of the same system too\. /,
    );
    expect(renderDiagnostic(duplicate, "de", dslPath)).toMatch(
      /^Der dbt-Name „fct_sales“ der Tabelle „bi_mart\.b“ ist auch der dbt-Name einer anderen Tabelle desselben Systems\. /,
    );
  });

  test("C4V-KPI-015 names the field's type in the locale", () => {
    const overAmount: Diagnostic = {
      code: "C4V-KPI-015",
      severity: "warning",
      target: "measure:grosse_rechnungen",
      params: {
        measure: "measure:grosse_rechnungen",
        field: "field:rechnung.betrag",
        fieldType: "amount",
      },
    };
    expect(renderDiagnostic(overAmount, "en", dslPath)).toMatch(
      /^The KPI “grosse_rechnungen” filters with “where” on “rechnung\.betrag”, a field of the type “Amount”\. /,
    );
    expect(renderDiagnostic(overAmount, "de", dslPath)).toMatch(
      /^Die Kennzahl „grosse_rechnungen“ filtert mit „where“ auf „rechnung\.betrag“, ein Feld vom Typ „Betrag“\. /,
    );
  });

  test("a label interpolates a param of its own: the file of C4V-DOC-001, one text per case", () => {
    const render = (locale: "de" | "en", params: Diagnostic["params"]) =>
      renderDiagnostic(
        { code: "C4V-DOC-001", params: { document: "document:einkauf.anlegen", ...params } },
        locale,
        dslPath,
      );
    const file = "departments/einkauf/Anlegen.md";
    expect(render("de", { textProblem: "missing", file })).toBe(
      `Das Dokument „einkauf.anlegen“ hat keinen gültigen Text: Die Datei „${file}“ gibt es nicht.`,
    );
    const suggestion = "departments/einkauf/anlegen.md";
    expect(render("en", { textProblem: "missing", file, suggestion })).toBe(
      `The document “einkauf.anlegen” has no valid text: the file “${file}” does not exist. Did you mean “${suggestion}”?`,
    );
    const texts = ["outside", "neither", "both"].map((textProblem) =>
      render("en", { textProblem, ...(textProblem === "outside" ? { file: "README.md" } : {}) }),
    );
    expect(texts[0]).toContain("“README.md” is not a .md file in the folder of its own area");
    expect(texts[1]).toContain("it names neither “file” nor “url”");
    expect(texts[2]).toContain("it names both “file” and “url”");
    for (const text of texts) expect(text).not.toContain("{{");
  });

  test("diagnosticTexts carries only the enums sets the enum params name", () => {
    for (const locale of ["de", "en"] as const) {
      const { enums } = diagnosticTexts(locale);
      expect(Object.keys(enums)).toEqual([
        "bpmnParseError",
        "dbtNameProblem",
        "documentTextProblem",
        "documentUnreadable",
        "fieldType",
        "noticeDay",
        "propertyFormat",
        "tableRole",
        "targetMiss",
      ]);
      expect(Object.keys(enums.tableRole ?? {}).sort()).toEqual([
        "dimension",
        "dwh",
        "fact",
        "source",
      ]);
      expect(Object.keys(enums.dbtNameProblem ?? {}).sort()).toEqual(["duplicate", "invalid"]);
      expect(Object.keys(enums.propertyFormat ?? {}).sort()).toEqual(["date", "integer", "number"]);
      expect(Object.keys(enums.bpmnParseError ?? {}).sort()).toEqual([
        "doctype",
        "invalid",
        "notBpmn",
        "tooDeep",
        "unsupportedElement",
        "unsupportedId",
      ]);
    }
  });
});

describe("C4V-VS-010 (spec 1.4): the target miss as an enum label, the targets as keys and text", () => {
  const miss = (targetMiss: string, targets: readonly string[]): Diagnostic => ({
    code: "C4V-VS-010",
    severity: "info",
    params: {
      process: "process:o2c",
      step: "Task_Angebot",
      stage: "stage:o2c.auftrag",
      system: "element:excel",
      targetMiss,
      targets,
    },
    target: "process:o2c",
  });
  const names: Record<string, string> = {
    "process:o2c": "Order-to-Cash",
    "stage:o2c.auftrag": "Auftrag",
    "element:excel": "Excel",
    "element:erp": "ERP",
  };
  // A category is no key: a reader's fallback shows it as written.
  const byName = (key: string) => names[key] ?? dslPath(key);

  test("outside: the expected categories and systems", () => {
    expect(renderDiagnostic(miss("outside", ["crm", "element:erp"]), "en", byName)).toBe(
      "The step “Task_Angebot” of the process “Order-to-Cash” on the stage “Auftrag” runs in “Excel”, against the target of its value stream (expected: crm, ERP). Link the step to an expected system, or adjust the target if it no longer holds.",
    );
  });

  test("avoided: what the system matches, in German", () => {
    expect(renderDiagnostic(miss("avoided", ["spreadsheet"]), "de", byName)).toContain(
      "abweichend vom Zielbild des Wertstroms (gemieden: spreadsheet)",
    );
  });
});
