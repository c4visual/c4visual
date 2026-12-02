import { describe, expect, test } from "vitest";
import { pr001 } from "../../src/rules/pr-001";
import { O2C_STEPS, parseFixture, process } from "../helpers";

const FILE = "departments/vertrieb/processes/order-to-cash.bpmn";

describe("C4V-PR-001: BPMN file not found", () => {
  test("reports a missing file at the process id", () => {
    const o2c = process("o2c", { bpmnFile: FILE, steps: [...O2C_STEPS] });
    expect(pr001.check({ process: o2c, file: FILE, bpmn: undefined })).toEqual([
      {
        code: "C4V-PR-001",
        severity: "error",
        params: { process: "process:o2c", file: FILE },
        target: "process:o2c",
        source: {
          file: "departments/vertrieb/vertrieb.c4v",
          range: { start: { line: 0, character: 5 }, end: { line: 0, character: 8 } },
        },
      },
    ]);
  });

  test("is silent when the file exists, even if it does not parse", async () => {
    const o2c = process("o2c", { bpmnFile: FILE });
    const document = await parseFixture("order-to-cash.bpmn");
    expect(
      pr001.check({ process: o2c, file: FILE, bpmn: { ok: true, document, warnings: [] } }),
    ).toEqual([]);
    const broken = { ok: false, error: { reason: "invalid", message: "x" }, warnings: [] } as const;
    expect(pr001.check({ process: o2c, file: FILE, bpmn: broken })).toEqual([]);
  });

  test("is registered as an error", () => {
    expect([pr001.code, pr001.severity]).toEqual(["C4V-PR-001", "error"]);
  });
});
