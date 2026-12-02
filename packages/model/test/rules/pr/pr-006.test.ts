import { describe, expect, test } from "vitest";
import { pr006 } from "../../../src/rules/pr/pr-006";
import { model, process, range } from "../../builders";
import { musterMaschinenbau } from "../../fixtures/muster-fertigung";

describe("C4V-PR-006 step of a process without BPMN has no name", () => {
  test("is an error", () => {
    expect(pr006.code).toBe("C4V-PR-006");
    expect(pr006.severity).toBe("error");
  });

  test("is silent for the example: p2p and plan_to_produce name every step, o2c has BPMN", () => {
    expect(pr006.check(musterMaschinenbau())).toEqual([]);
  });

  test("reports nameless and blank steps without BPMN, at the step", () => {
    const m = model(
      process("p2p", {
        department: "einkauf",
        steps: [
          { id: "bedarf", name: "Bedarf ermitteln", line: 3 },
          { id: "bestellen", line: 5 },
          { id: "freigabe", name: "  ", line: 7 },
        ],
      }),
    );
    expect(pr006.check(m)).toEqual([
      {
        code: "C4V-PR-006",
        severity: "error",
        params: { process: "process:p2p", step: "bestellen" },
        target: "process:p2p",
        source: { file: "departments/einkauf/einkauf.c4v", range: range(5) },
      },
      {
        code: "C4V-PR-006",
        severity: "error",
        params: { process: "process:p2p", step: "freigabe" },
        target: "process:p2p",
        source: { file: "departments/einkauf/einkauf.c4v", range: range(7) },
      },
    ]);
  });

  test("steps of a BPMN process take their names from the BPMN file", () => {
    const m = model(
      process("o2c", {
        department: "vertrieb",
        bpmnFile: "departments/vertrieb/processes/order-to-cash.bpmn",
        steps: [{ id: "Task_Angebot" }],
      }),
    );
    expect(pr006.check(m)).toEqual([]);
  });
});
