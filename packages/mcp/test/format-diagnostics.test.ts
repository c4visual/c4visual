import { renderDiagnostic } from "@c4visual/diagnostic-text";
import type { Diagnostic } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { diagnosticOutput } from "../src/format/diagnostics";
import { displayName } from "../src/format/names";
import { compiledExample } from "./helpers";

// The example is compiled once for the file before the first test: on a loaded CI
// runner the first case would otherwise pay for it, and no test gets a higher timeout.
beforeAll(async () => {
  await compiledExample();
});

describe("diagnosticOutput (message from @c4visual/diagnostic-text)", () => {
  test("the message is the shared renderer's, with display names", async () => {
    const { model, diagnostics } = await compiledExample();
    const medienbruch = diagnostics.find((diagnostic) => diagnostic.code === "C4V-PR-003");
    if (medienbruch === undefined) throw new Error("no Medienbruch in the example");
    const output = diagnosticOutput(medienbruch, model, "de");
    expect(output.message).toBe(
      renderDiagnostic(medienbruch, "de", (key) => displayName(model, key)),
    );
    expect(output.message).toContain("„CRM“");
  });

  test("a documented manual handover is appended with the interface's name", async () => {
    const { model } = await compiledExample();
    const documented: Diagnostic = {
      code: "C4V-PR-003",
      severity: "warning",
      target: "process:o2c",
      params: {
        process: "process:o2c",
        data: "data:kunde",
        fromStep: "Task_A",
        fromSystem: "element:crm",
        toStep: "Task_B",
        toSystem: "element:erp",
        manualInterfaces: ["interface:crm_erp_kunde"],
      },
    };
    expect(diagnosticOutput(documented, model, "en").message).toMatch(
      / The handover is documented as the manual interface “Kundenkontaktdaten”\.$/,
    );
  });

  test("an unreadable BPMN file (C4V-PR-007) names the parser's reason", async () => {
    const { model } = await compiledExample();
    const unreadable: Diagnostic = {
      code: "C4V-PR-007",
      severity: "error",
      target: "process:o2c",
      params: { process: "process:o2c", file: "departments/vertrieb/o2c.bpmn", reason: "notBpmn" },
    };
    expect(diagnosticOutput(unreadable, model, "de").message).toContain(
      "lässt sich nicht lesen: Sie ist XML, aber kein BPMN 2.0.",
    );
    expect(diagnosticOutput(unreadable, model, "en").message).toContain(
      "cannot be read: it is XML, but not BPMN 2.0.",
    );
  });
});
