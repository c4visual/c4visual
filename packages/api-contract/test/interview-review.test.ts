import { InterviewProposalReview, ROUTES } from "@c4visual/api-contract";
import { expect, test } from "vitest";

const value = {
  initialCommit: null,
  evidence: null,
  names: {},
  parents: {},
  steps: {},
  freeTextFiles: [],
  transcript: { state: "restricted" },
};
test("interview review has an explicit identity-only session boundary and strict private projection", () => {
  expect(ROUTES.proposalInterview).toMatchObject({
    role: "authenticated",
    tokenScope: "none",
    method: "GET",
    path: "/api/v1/proposals/:number/interview",
  });
  expect(InterviewProposalReview.parse(value)).toEqual(value);
  for (const key of [
    "providerHistory",
    "thinking",
    "operations",
    "xml",
    "leaseHash",
    "loginSessionHash",
  ])
    expect(InterviewProposalReview.safeParse({ ...value, [key]: "private" }).success).toBe(false);
  expect(
    InterviewProposalReview.safeParse({
      ...value,
      transcript: { state: "restricted", messages: [{ text: "private" }] },
    }).success,
  ).toBe(false);
});
test("large transcript and free-text snapshots have explicit finite bounds", () => {
  expect(
    InterviewProposalReview.safeParse({
      ...value,
      freeTextFiles: [
        { path: "departments/sales/notes.c4v", text: "x".repeat(64001), truncated: false },
      ],
    }).success,
  ).toBe(false);
});
