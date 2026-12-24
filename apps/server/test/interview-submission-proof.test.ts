import type { InterviewOperation } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { draftIntentHash } from "../src/ai/interview-draft-plan.ts";
import {
  expectedBatch,
  holdsExecution,
  isCreatedEvent,
  leaseExpired,
  ownsExecution,
  proposalEvidenceOf,
} from "../src/ai/interview-submission-proof.ts";
import type { InterviewSubmissionIntent } from "../src/ai/interview-submit-types.ts";
import { hashToken } from "../src/auth/sessions.ts";

const NOW = new Date("2026-12-24T10:00:00.000Z");
const COMMIT = "a".repeat(40);
const execution = { attemptId: "attempt", version: 3, token: "token" };
const attempt = {
  executionVersion: 3,
  executionTokenHash: hashToken("token"),
  executionExpiresAt: new Date(NOW.getTime() + 1),
};

const operations: InterviewOperation[] = [
  { op: "addRole", department: "org:sales", id: "planner", name: "Planner" },
];
const summaries = [{ op: "addRole", params: { name: "Planner", id: "planner" } }];
/** An accepted intent with the frozen fields the proof reads. */
function intentWith(frozen: Record<string, unknown> = {}): InterviewSubmissionIntent {
  return {
    plan: {
      intent: {
        operations,
        summaries,
        openPoints: [],
        generatedBpmn: [{ path: "departments/sales/b.bpmn" }, { path: "departments/sales/a.bpmn" }],
        draft: null,
        ...frozen,
      },
    },
  } as unknown as InterviewSubmissionIntent;
}

describe("an execution's claim", () => {
  test.each([
    ["the latest claim, its lease running", attempt, true, true],
    ["another version", { ...attempt, executionVersion: 4 }, false, false],
    ["another token", { ...attempt, executionTokenHash: hashToken("other") }, false, false],
    ["a released token", { ...attempt, executionTokenHash: null }, false, false],
    ["a lease that ends exactly now", { ...attempt, executionExpiresAt: NOW }, true, false],
    ["a released lease", { ...attempt, executionExpiresAt: null }, true, false],
  ])("%s", (_name, row, holds, owns) => {
    expect(holdsExecution(row, execution)).toBe(holds);
    expect(ownsExecution(row, execution, NOW)).toBe(owns);
  });

  test("a lease ends at its time, not before", () => {
    expect(leaseExpired(attempt, NOW)).toBe(false);
    expect(leaseExpired(attempt, new Date(NOW.getTime() + 1))).toBe(true);
    expect(leaseExpired({ executionExpiresAt: null }, NOW)).toBe(true);
  });
});

test("the expected batch has the commit, the plan's operations and summaries and its generated files sorted", () => {
  const intent = intentWith();
  const batch = expectedBatch(intent, COMMIT);
  expect(batch).toEqual({
    commit: COMMIT,
    operations,
    summaries,
    extraPaths: ["departments/sales/a.bpmn", "departments/sales/b.bpmn"],
  });
  // The intent keeps its own order; a stored batch compares whatever its key order (jsonb).
  expect(intent.plan.intent.generatedBpmn[0]?.path).toBe("departments/sales/b.bpmn");
  const stored = {
    extraPaths: batch.extraPaths,
    summaries: [{ params: { id: "planner", name: "Planner" }, op: "addRole" }],
    operations: batch.operations,
    commit: COMMIT,
  };
  expect(draftIntentHash(stored)).toBe(draftIntentHash(batch));
  expect(draftIntentHash({ ...stored, commit: "b".repeat(40) })).not.toBe(draftIntentHash(batch));
});

test.each([
  [
    "the owner's at the commit",
    { type: "created", actor: "owner", data: { commit: COMMIT } },
    true,
  ],
  ["another person's", { type: "created", actor: "other", data: { commit: COMMIT } }, false],
  ["the server's", { type: "created", actor: null, data: { commit: COMMIT } }, false],
  ["another commit's", { type: "created", actor: "owner", data: { commit: "b" } }, false],
  ["without a commit", { type: "created", actor: "owner", data: {} }, false],
  ["another type", { type: "committed", actor: "owner", data: { commit: COMMIT } }, false],
  ["none", undefined, false],
])("a created event: %s", (_name, event, expected) => {
  expect(isCreatedEvent(event, "owner", COMMIT)).toBe(expected);
});

describe("the evidence", () => {
  const hashes = {
    confirmationHash: "1".repeat(64),
    planHash: "2".repeat(64),
    resultHash: "3".repeat(64),
  };

  test("holds the attempt's hashes and the plan's summaries and points; no draft, no processes and no findings", () => {
    expect(proposalEvidenceOf(hashes, intentWith())).toEqual({
      ...hashes,
      summaries,
      openPoints: [],
      processSummaries: [],
    });
  });

  test("holds the draft's findings when its preview has them", () => {
    const findings = { current: [], introduced: [], resolved: [], names: {}, steps: {} };
    const draft = { processSummaries: [], preview: { findings } };
    expect(proposalEvidenceOf(hashes, intentWith({ draft }))).toMatchObject({ findings });
    const without = proposalEvidenceOf(
      hashes,
      intentWith({ draft: { processSummaries: [], preview: {} } }),
    );
    expect("findings" in without).toBe(false);
  });

  test("refuses hashes that are none", () => {
    expect(() => proposalEvidenceOf({ ...hashes, planHash: "x" }, intentWith())).toThrow();
  });
});
