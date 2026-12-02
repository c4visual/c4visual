import { parseBpmn } from "@c4visual/bpmn";
import { describe, expect, test } from "vitest";
import { pr004 } from "../../src/rules/pr-004";
import { fixture, O2C_STEPS, process } from "../helpers";

const FILE = "departments/vertrieb/processes/order-to-cash.bpmn";

describe("C4V-PR-004: BPMN tasks without a step (coverage below 100 %)", () => {
  test("reports one info per process with the unmapped and total task counts", async () => {
    const p = process("o2c", {
      bpmnFile: FILE,
      steps: ["Task_Angebot", "Task_Auftrag", "StartEvent_Anfrage"],
    });
    const bpmn = await parseBpmn(fixture("order-to-cash.bpmn"));
    expect(pr004.check({ process: p, file: FILE, bpmn })).toEqual([
      {
        code: "C4V-PR-004",
        severity: "info",
        params: { process: "process:o2c", unmapped: 4, total: 6 },
        target: "process:o2c",
        source: {
          file: "departments/vertrieb/vertrieb.c4v",
          range: { start: { line: 0, character: 5 }, end: { line: 0, character: 8 } },
        },
      },
    ]);
  });

  test("is silent at 100 % coverage", async () => {
    const p = process("o2c", { bpmnFile: FILE, steps: [...O2C_STEPS] });
    const bpmn = await parseBpmn(fixture("order-to-cash.bpmn"));
    expect(pr004.check({ process: p, file: FILE, bpmn })).toEqual([]);
  });

  test("is silent when the file is missing or does not parse", () => {
    const p = process("o2c", { bpmnFile: FILE });
    expect(pr004.check({ process: p, file: FILE, bpmn: undefined })).toEqual([]);
    const broken = { ok: false, error: { reason: "doctype", message: "x" }, warnings: [] } as const;
    expect(pr004.check({ process: p, file: FILE, bpmn: broken })).toEqual([]);
  });
});
