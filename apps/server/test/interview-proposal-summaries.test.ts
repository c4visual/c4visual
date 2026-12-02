import { OperationSummarySchema } from "@c4visual/api-contract";
import type { OperationSummary, ProcessDraftSummary } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { interviewProposalSummaries } from "../src/ai/interview-proposal-summaries.ts";

const summary: OperationSummary = {
  op: "setLanePerformer",
  params: { process: "process:sales.order", lane: "Lane_Sales", performer: "role:sales.clerk" },
};
const processes: readonly ProcessDraftSummary[] = [
  {
    process: "process:sales.other",
    tasks: 1,
    lanes: 1,
    approximate: false,
    openPoints: [],
    laneNames: [{ id: "Lane_Sales", name: "Other process lane" }],
  },
  {
    process: "process:sales.order",
    tasks: 1,
    lanes: 1,
    approximate: false,
    openPoints: [],
    laneNames: [{ id: "Lane_Sales", name: "Sales team" }],
  },
];

describe("interview proposal summary display hints", () => {
  test("copies verified architecture names while preserving semantic keys and original intent", () => {
    const original = structuredClone(summary);
    const params = Object.freeze({ ...summary.params });
    const input = Object.freeze({ ...summary, params });
    const [result] = interviewProposalSummaries(
      [input],
      { "process:sales.order": "Check orders", "role:sales.clerk": "Clerk" },
      processes,
    );
    expect(result).toEqual({
      ...summary,
      params: {
        ...summary.params,
        processName: "Check orders",
        performerName: "Clerk",
        laneName: "Sales team",
      },
    });
    expect(input).toEqual(original);
    expect(result?.params).not.toBe(input.params);
    expect(OperationSummarySchema.parse(result)).toEqual(result);
  });
  test("never borrows another process's lane, inherited object names or missing evidence", () => {
    const names = Object.create({ "process:sales.order": "Inherited" });
    expect(interviewProposalSummaries([summary], names, processes.slice(0, 1))).toEqual([summary]);
    expect(interviewProposalSummaries([summary], {}, [])).toEqual([summary]);
  });
  test("legacy carriers use only an explicit hash-bound addProcess id matching a retained process", () => {
    const added: OperationSummary = {
      op: "addProcess",
      params: { id: "order", name: "Check orders" },
    };
    const assigned: OperationSummary = {
      ...summary,
      params: { ...summary.params, process: "process:order" },
    };
    const inputs = [added, assigned];
    const summaries: readonly ProcessDraftSummary[] = [
      { process: "process:order", tasks: 1, lanes: 1, approximate: false, openPoints: [] },
    ];
    expect(interviewProposalSummaries(inputs, {}, summaries)[1]?.params.processName).toBe(
      "Check orders",
    );
    expect(
      interviewProposalSummaries(inputs, {}, processes)[1]?.params.processName,
    ).toBeUndefined();
    expect(
      interviewProposalSummaries(
        [{ ...added, params: { name: "Check orders" } }, assigned],
        {},
        summaries,
      )[1]?.params.processName,
    ).toBeUndefined();
  });

  test("bounds display names without changing the retained key", () => {
    const [result] = interviewProposalSummaries(
      [summary],
      { "process:sales.order": "x".repeat(201) },
      [],
    );
    expect(result?.params.processName).toBe("x".repeat(200));
    expect(result?.params.process).toBe(summary.params.process);
  });
});
