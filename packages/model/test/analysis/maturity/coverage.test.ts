import { describe, expect, test } from "vitest";
import { counts, dimensionOf, proc, withStream } from "./fixture";

// Coverage (#396): stages with a process (C4V-VS-005), the core processes of the stream's
// departments placed on a value stream (C4V-VS-006), the stream's processes with a BPMN diagram.

describe("maturity: coverage", () => {
  test("counts stages with a process, placed core processes and BPMN diagrams", () => {
    const coverage = dimensionOf(
      withStream(
        proc("anbieten", { stages: ["o2c.angebot"], bpmnFile: "anbieten.bpmn" }),
        proc("erfassen", { stages: ["o2c.auftrag"] }),
        // A core process of the same department on no stream, a support process that is not core.
        proc("pflegen"),
        proc("berichten", { category: "support" }),
        // Another department's process on no stream does not count.
        proc("buchen", { department: "finanzen" }),
      ),
      "coverage",
    );
    expect(counts(coverage)).toEqual([
      ["stagesWithProcess", 2, 3],
      ["coreProcessesPlaced", 2, 3],
      ["processesWithBpmn", 1, 2],
    ]);
    expect(coverage.losses).toEqual([
      { reason: "stageWithoutProcess", key: "stage:o2c.versand" },
      { reason: "processOffStream", key: "process:pflegen" },
      { reason: "processWithoutBpmn", key: "process:erfassen" },
    ]);
    // (2/3 + 2/3 + 1/2) / 3
    expect(coverage.score).toBe(0.611);
    expect(coverage.weight).toBe(20);
    expect(coverage.lossCount).toBe(3);
  });

  test("full coverage scores 1", () => {
    const coverage = dimensionOf(
      withStream(
        proc("anbieten", { stages: ["o2c.angebot"], bpmnFile: "a.bpmn" }),
        proc("erfassen", { stages: ["o2c.auftrag"], bpmnFile: "e.bpmn" }),
        proc("liefern", { stages: ["o2c.versand"], bpmnFile: "l.bpmn" }),
      ),
      "coverage",
    );
    expect(coverage.score).toBe(1);
    expect(coverage.losses).toEqual([]);
  });
});
