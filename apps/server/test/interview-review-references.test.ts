import { expect, test } from "vitest";
import { interviewReviewReferences } from "../src/ai/interview-review.ts";

// The keys an interview's review names (#426): every element key of every operation, not a
// hand-kept list of parameter names, so follow-ups, stages and KPIs are named too.

test("every element key of an operation is named: follow-ups, stages, KPIs", () => {
  const references = interviewReviewReferences("process:order", {
    summaries: [
      { op: "addFollowUp", params: { process: "process:order", followUp: "process:versand" } },
      {
        op: "setProcessStage",
        params: {
          process: "process:order",
          valueStream: "valueStream:o2c",
          stage: "stage:o2c.auftrag",
        },
      },
      { op: "addMeasure", params: { department: "org:sales", measure: "measure:umsatz" } },
      { op: "linkStep", params: { process: "process:order", step: "pruefen", reads: ["data:a"] } },
    ],
    processSummaries: [],
  });
  expect(references.sort()).toEqual(
    [
      "data:a",
      "measure:umsatz",
      "org:sales",
      "process:order",
      "process:versand",
      "stage:o2c.auftrag",
      "valueStream:o2c",
    ].sort(),
  );
});

test("without evidence the interview's process is still named", () => {
  expect(interviewReviewReferences("process:order", null)).toEqual(["process:order"]);
  expect(interviewReviewReferences(null, null)).toEqual([]);
});
