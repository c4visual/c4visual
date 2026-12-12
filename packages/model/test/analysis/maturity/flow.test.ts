import { describe, expect, test } from "vitest";
import { counts, dimensionOf, proc, withStream } from "./fixture";

// Flow continuity (#396): follow-ups and declined hints against open hand-off hints (C4V-VS-004),
// processes without predecessor or follow-up apart from the first and last stage, archived
// follow-ups (C4V-VS-009).

describe("maturity: flow continuity", () => {
  test("an open hint, an unconnected middle process and an archived follow-up lose points", () => {
    const flow = dimensionOf(
      withStream(
        proc("anbieten", {
          stages: ["o2c.angebot"],
          writes: ["angebot"],
          triggers: ["erfassen", "alt"],
        }),
        proc("erfassen", {
          stages: ["o2c.auftrag"],
          reads: ["angebot"],
          writes: ["kundenauftrag"],
        }),
        // Reads what erfassen writes, a stage later: a hint, since nothing declares it.
        proc("liefern", { stages: ["o2c.versand"], reads: ["kundenauftrag"] }),
        proc("alt", { properties: { lifecycle: "end_of_life" } }),
      ),
      "flow",
    );
    expect(counts(flow)).toEqual([
      // anbieten → erfassen declared; erfassen → liefern an open hint.
      ["handOffsResolved", 1, 2],
      // erfassen has no follow-up; liefern (last stage) no predecessor.
      ["processesConnected", 1, 3],
      // anbieten names erfassen and the archived alt.
      ["followUpsActive", 1, 2],
    ]);
    expect(flow.losses).toEqual([
      {
        reason: "openHandOffHint",
        key: "process:erfassen",
        related: ["process:liefern", "data:kundenauftrag"],
      },
      { reason: "processWithoutFollowUp", key: "process:erfassen" },
      { reason: "processWithoutPredecessor", key: "process:liefern" },
      { reason: "archivedFollowUp", key: "process:anbieten", related: ["process:alt"] },
    ]);
  });

  test("a declined hint counts as resolved", () => {
    const flow = dimensionOf(
      withStream(
        proc("erfassen", {
          stages: ["o2c.auftrag"],
          writes: ["kundenauftrag"],
          notTriggers: ["liefern"],
        }),
        proc("liefern", { stages: ["o2c.versand"], reads: ["kundenauftrag"] }),
      ),
      "flow",
    );
    expect(counts(flow)[0]).toEqual(["handOffsResolved", 1, 1]);
    expect(flow.losses.map((loss) => loss.reason)).not.toContain("openHandOffHint");
  });

  test("the first and the last stage with a process need only one side", () => {
    const flow = dimensionOf(
      withStream(
        proc("anbieten", { stages: ["o2c.angebot"], triggers: ["erfassen"] }),
        proc("erfassen", { stages: ["o2c.auftrag"] }),
      ),
      "flow",
    );
    // auftrag is the last stage with a process: erfassen needs no follow-up.
    expect(counts(flow)).toEqual([
      ["handOffsResolved", 1, 1],
      ["processesConnected", 2, 2],
      ["followUpsActive", 1, 1],
    ]);
    expect(flow.score).toBe(1);
  });
});
