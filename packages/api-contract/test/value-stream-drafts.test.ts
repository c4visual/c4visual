import { describe, expect, test } from "vitest";
import {
  CreateValueStreamIdeaDraftRequest,
  EditOperationSchema,
  ORIGINS,
  PROPOSAL_ORIGINS,
  VALUE_STREAM_DRAFT_OPERATIONS,
  ValueStreamDraftRefusal,
  ValueStreamImpact,
} from "../src";

// A draft change proposal from an idea of a value stream's AI review report (#399).
describe("value stream drafts", () => {
  test("the agreed operations are operations of the vocabulary, and nothing more", () => {
    const examples = [
      {
        op: "setProcessStage",
        process: "process:a",
        valueStream: "valueStream:s",
        stage: null,
      },
      { op: "addStage", valueStream: "valueStream:s", name: "Neu" },
      { op: "addFollowUp", process: "process:a", followUp: "process:b" },
      { op: "removeFollowUp", process: "process:a", followUp: "process:b" },
      { op: "declineHandOff", process: "process:a", followUp: "process:b" },
      { op: "linkStep", process: "process:a", step: "s1", system: "element:erp" },
      { op: "setLanePerformer", process: "process:a", lane: "l1", performer: null },
      { op: "removeStep", process: "process:a", step: "s1" },
    ];
    expect(examples.map((example) => example.op)).toEqual([...VALUE_STREAM_DRAFT_OPERATIONS]);
    for (const example of examples)
      expect(EditOperationSchema.safeParse(example).success, example.op).toBe(true);
    expect(VALUE_STREAM_DRAFT_OPERATIONS).toEqual([
      "setProcessStage",
      "addStage",
      "addFollowUp",
      "removeFollowUp",
      "declineHandOff",
      "linkStep",
      "setLanePerformer",
      "removeStep",
    ]);
  });

  test("a proposal of origin ai; the server sets it", () => {
    expect(ORIGINS).toContain("ai");
    expect(PROPOSAL_ORIGINS).toContain("ai");
  });

  test("an idea is a position in the report, a refusal names its reason", () => {
    expect(CreateValueStreamIdeaDraftRequest.safeParse({ idea: 0, locale: "de" }).success).toBe(
      true,
    );
    expect(CreateValueStreamIdeaDraftRequest.safeParse({ idea: 12, locale: "de" }).success).toBe(
      false,
    );
    expect(ValueStreamDraftRefusal.safeParse({ reason: "made_up" }).success).toBe(false);
    expect(
      ValueStreamImpact.parse({
        valueStream: "valueStream:o2c",
        primary: true,
        before: 5,
        after: null,
        followUps: { added: [{ from: "process:a", to: "process:b" }], removed: [], cut: 0 },
        hints: { added: [], removed: [], cut: 0 },
      }).after,
    ).toBeNull();
  });
});
