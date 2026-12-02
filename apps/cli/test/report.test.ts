import { renderMessage } from "@c4visual/cli";
import type { Diagnostic } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { messagesFor } from "../src/messages";
import { outcomeOf, reportLines, summaryLine } from "../src/report";

const range = { start: { line: 4, character: 2 }, end: { line: 4, character: 9 } };

describe("renderMessage (Expert view: element keys as DSL paths)", () => {
  test("key params become DSL paths", () => {
    const diagnostic: Diagnostic = {
      code: "C4V-MD-003",
      severity: "warning",
      params: { consumer: "element:erp.pps", data: "data:material.dispo" },
    };
    expect(renderMessage(diagnostic, "en")).toBe(
      "“erp.pps” consumes the master data “material.dispo”, but no interface delivers it.",
    );
  });

  test("lists are joined; cycles with arrows", () => {
    expect(
      renderMessage(
        { code: "C4V-ORG-001", severity: "error", params: { cycle: ["org:a", "org:b", "org:a"] } },
        "de",
      ),
    ).toBe("Zirkelbezug in der Abteilungshierarchie (partOf): a → b → a.");
    expect(
      renderMessage(
        {
          code: "C4V-MD-002",
          severity: "error",
          params: { data: "data:kunde", systems: ["element:crm", "element:erp"] },
        },
        "en",
      ),
    ).toContain("(crm, erp)");
  });

  test("a suggestion appends “did you mean”; unknown codes print the code", () => {
    expect(
      renderMessage(
        { code: "C4V-REF-001", severity: "error", params: { reference: "epr", suggestion: "erp" } },
        "en",
      ),
    ).toBe("Unknown reference: “epr” was not found. Did you mean “erp”?");
    expect(renderMessage({ code: "C4V-XYZ-999", severity: "info", params: {} }, "en")).toBe(
      "C4V-XYZ-999",
    );
  });

  test("a documented manual handover (C4V-PR-003) is appended with DSL paths", () => {
    const documented: Diagnostic = {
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
        manualInterfaces: ["interface:crm_erp_angebot"],
      },
    };
    const message = renderMessage(documented, "de");
    expect(message).toContain("„Task_Angebot“");
    expect(message).toMatch(
      / Die Übergabe ist als manuelle Schnittstelle „crm_erp_angebot“ dokumentiert\.$/,
    );
  });

  test("an unreadable BPMN file (C4V-PR-007) names the parser's reason", () => {
    const unreadable = (reason: string): Diagnostic => ({
      code: "C4V-PR-007",
      severity: "error",
      target: "process:o2c",
      params: { process: "process:o2c", file: "departments/vertrieb/o2c.bpmn", reason },
    });
    expect(renderMessage(unreadable("doctype"), "en")).toContain(
      "The BPMN file “departments/vertrieb/o2c.bpmn” of the process “o2c” cannot be read: it " +
        "declares a DOCTYPE, which BPMN files must not do.",
    );
    expect(renderMessage(unreadable("invalid"), "de")).toContain(
      "lässt sich nicht lesen: Sie ist kein gültiges XML (leer, abgeschnitten oder beschädigt).",
    );
  });
});

describe("reportLines", () => {
  const diagnostics: Diagnostic[] = [
    {
      code: "C4V-SYS-001",
      severity: "warning",
      target: "element:erp",
      params: { system: "element:erp" },
      source: { file: "catalog/systems.c4v", range },
    },
    { code: "C4V-ORG-002", severity: "error", params: { companies: [] } },
  ];

  test("`path:line:column  severity  code  message`, then the summary", () => {
    const outcome = outcomeOf(diagnostics);
    expect(outcome).toMatchObject({ valid: false, exitCode: 1 });
    expect(
      reportLines(diagnostics, outcome, messagesFor("en"), (file) => `ws/${file ?? ""}`),
    ).toEqual([
      "ws/catalog/systems.c4v:5:3  Warning  C4V-SYS-001  The system “erp” has no accountable department (owner).",
      "ws/  Error  C4V-ORG-002  Exactly one company must be declared; found: .",
      "",
      "1 error, 1 warning, 0 infos",
    ]);
  });

  test("plural forms in both languages", () => {
    const counts = { error: 1, warning: 2, info: 1 };
    expect(summaryLine(counts, messagesFor("en"))).toBe("1 error, 2 warnings, 1 info");
    expect(summaryLine(counts, messagesFor("de"))).toBe("1 Fehler, 2 Warnungen, 1 Hinweis");
  });

  test("exit codes: errors or too many warnings give 1", () => {
    const warning = diagnostics.slice(0, 1);
    expect(outcomeOf([]).exitCode).toBe(0);
    expect(outcomeOf(warning).exitCode).toBe(0);
    expect(outcomeOf(warning, 1).exitCode).toBe(0);
    expect(outcomeOf(warning, 0)).toMatchObject({
      exitCode: 1,
      valid: true,
      tooManyWarnings: true,
    });
  });
});
