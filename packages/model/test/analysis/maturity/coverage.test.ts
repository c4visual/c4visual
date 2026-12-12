import { describe, expect, test } from "vitest";
import { counts, dimensionOf, proc, withStream } from "./fixture";

// Coverage (#396): stages with a process (C4V-VS-005), the core processes of the stream's
// departments placed on a value stream (C4V-VS-006), the stream's processes with a BPMN diagram,
// the stream's processes whose review status is approved (#402).

describe("maturity: coverage", () => {
  test("counts stages with a process, placed core processes and BPMN diagrams", () => {
    const coverage = dimensionOf(
      withStream(
        proc("anbieten", {
          stages: ["o2c.angebot"],
          bpmnFile: "anbieten.bpmn",
          properties: { review_status: "approved" },
        }),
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
      ["processesApproved", 1, 2],
    ]);
    expect(coverage.losses).toEqual([
      { reason: "stageWithoutProcess", key: "stage:o2c.versand" },
      { reason: "processOffStream", key: "process:pflegen" },
      { reason: "processWithoutBpmn", key: "process:erfassen" },
      { reason: "processNotApproved", key: "process:erfassen" },
    ]);
    // (2/3 + 2/3 + 1/2 + 1/2) / 4
    expect(coverage.score).toBe(0.583);
    expect(coverage.weight).toBe(20);
    expect(coverage.lossCount).toBe(4);
  });

  test("only approved counts: a draft, a process in review, one to rework and none without a status", () => {
    const coverage = dimensionOf(
      withStream(
        proc("anbieten", { stages: ["o2c.angebot"], properties: { review_status: "approved" } }),
        proc("erfassen", { stages: ["o2c.auftrag"], properties: { review_status: "in_review" } }),
        proc("liefern", { stages: ["o2c.versand"], properties: { review_status: "draft" } }),
        proc("pruefen", { stages: ["o2c.versand"], properties: { review_status: "rework" } }),
        proc("packen", { stages: ["o2c.versand"] }),
      ),
      "coverage",
    );
    expect(counts(coverage).find(([criterion]) => criterion === "processesApproved")).toEqual([
      "processesApproved",
      1,
      5,
    ]);
    expect(
      coverage.losses
        .filter((loss) => loss.reason === "processNotApproved")
        .map((loss) => loss.key),
    ).toEqual(["process:erfassen", "process:liefern", "process:packen", "process:pruefen"]);
  });

  test("full coverage scores 1", () => {
    const coverage = dimensionOf(
      withStream(
        ...["anbieten:angebot", "erfassen:auftrag", "liefern:versand"].map((entry) => {
          const [id, stage] = entry.split(":") as [string, string];
          return proc(id, {
            stages: [`o2c.${stage}`],
            bpmnFile: `${id}.bpmn`,
            properties: { review_status: "approved" },
          });
        }),
      ),
      "coverage",
    );
    expect(coverage.score).toBe(1);
    expect(coverage.losses).toEqual([]);
  });
});
