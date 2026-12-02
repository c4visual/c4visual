import { describe, expect, test } from "vitest";
import { pr009 } from "../../../src/rules/pr/pr-009";
import { model, process, range } from "../../builders";
import { musterMaschinenbau } from "../../fixtures/muster-fertigung";

describe("C4V-PR-009 a process describes a step id or a lane id more than once", () => {
  test("is an error", () => {
    expect(pr009.code).toBe("C4V-PR-009");
    expect(pr009.severity).toBe("error");
  });

  test("is silent for the example: every step and lane id is used once per process", () => {
    expect(pr009.check(musterMaschinenbau())).toEqual([]);
  });

  test("reports every copy after the first, at the copy, steps and lanes alike", () => {
    const m = model(
      process("p2p", {
        department: "einkauf",
        bpmnFile: "departments/einkauf/processes/p2p.bpmn",
        lanes: [
          { id: "Lane_1", role: "einkaeufer", line: 2 },
          { id: "Lane_1", role: "disponent", line: 3 },
        ],
        steps: [
          { id: "bestellen", name: "Bestellung anlegen", line: 5 },
          { id: "pruefen", name: "Prüfen", line: 6 },
          { id: "bestellen", name: "Noch einmal bestellen", line: 7 },
          { id: "bestellen", line: 9 },
        ],
      }),
    );
    const finding = (kind: string, id: string, line: number) => ({
      code: "C4V-PR-009",
      severity: "error",
      params: { process: "process:p2p", kind, id },
      target: "process:p2p",
      source: { file: "departments/einkauf/einkauf.c4v", range: range(line) },
    });
    expect(pr009.check(m)).toEqual([
      finding("lane", "Lane_1", 3),
      finding("step", "bestellen", 7),
      finding("step", "bestellen", 9),
    ]);
  });

  test("an id is compared within one process, and a step may share its id with a lane", () => {
    const m = model(
      process("p2p", {
        department: "einkauf",
        lanes: [{ id: "bestellen", role: "einkaeufer", line: 2 }],
        steps: [{ id: "bestellen", name: "Bestellen", line: 3 }],
      }),
      process("o2c", {
        department: "vertrieb",
        steps: [{ id: "bestellen", name: "Bestellung annehmen", line: 3 }],
      }),
    );
    expect(pr009.check(m)).toEqual([]);
  });

  test("ids are compared as written: case and quoted BPMN ids count", () => {
    const m = model(
      process("p2p", {
        department: "einkauf",
        steps: [
          { id: "Task 1", name: "A", line: 2 },
          { id: "task 1", name: "B", line: 3 },
          { id: "Task 1", name: "C", line: 4 },
        ],
      }),
    );
    expect(pr009.check(m).map((d) => [d.params, d.source?.range.start.line])).toEqual([
      [{ process: "process:p2p", kind: "step", id: "Task 1" }, 4],
    ]);
  });
});
