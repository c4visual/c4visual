import {
  ConfirmInterviewRequest,
  InterviewConfirmation,
  InterviewProposalEvidence,
  InterviewProposalEvidenceRecord,
  InterviewSubmission,
  PrepareInterviewConfirmationRequest,
  ReopenInterviewRequest,
  SubmitInterviewRequest,
} from "@c4visual/api-contract";
import { expect, test } from "vitest";

const id = "00000000-0000-4000-8000-000000000018";
const writer = { token: "a".repeat(43), generation: 1 };
const version = { writer, revision: 2 };
const consent = { ...version, confirmationId: id, confirmationHash: "1".repeat(64) };
test("confirmation and submit identify a server-owned version and require explicit affirmative consent", () => {
  expect(PrepareInterviewConfirmationRequest.parse(version)).toEqual(version);
  expect(ReopenInterviewRequest.parse(version)).toEqual(version);
  expect(ConfirmInterviewRequest.parse({ ...consent, accepted: true })).toEqual({
    ...consent,
    accepted: true,
  });
  expect(SubmitInterviewRequest.parse(consent)).toEqual(consent);
  expect(ConfirmInterviewRequest.safeParse(consent).success).toBe(false);
  expect(ConfirmInterviewRequest.safeParse({ ...consent, accepted: false }).success).toBe(false);
  for (const { schema, body } of [
    { schema: PrepareInterviewConfirmationRequest, body: version },
    { schema: ConfirmInterviewRequest, body: { ...consent, accepted: true } },
    { schema: ReopenInterviewRequest, body: version },
    { schema: SubmitInterviewRequest, body: consent },
  ]) {
    expect(schema.safeParse(body).success).toBe(true);
    for (const field of [
      "operations",
      "files",
      "interview",
      "extraChanges",
      "batchLimit",
      "providerHistory",
      "loginSessionHash",
    ])
      expect(schema.safeParse({ ...body, [field]: { trusted: true } }).success).toBe(false);
  }
});
test("a frozen review carries actual raw text and complete typed approximation evidence without private bindings", () => {
  const point = {
    kind: "approximation",
    reason: "multiple_branch_writers",
    process: "process:order",
    split: "Split",
    join: "Join",
    data: "data:order",
    writers: ["A", "B"],
  };
  const raw = {
    op: "writeDepartmentText",
    path: "departments/sales/new.c4v",
    mode: "create",
    text: "// authored detail\n",
  };
  const review = {
    id,
    revision: 2,
    baseCommit: "a".repeat(40),
    planHash: "2".repeat(64),
    confirmationHash: consent.confirmationHash,
    createdAt: "2026-11-09T00:00:00Z",
    confirmedAt: null,
    summaries: [
      { op: "writeDepartmentText", params: { path: raw.path, mode: "create", lines: 1 } },
    ],
    openPoints: [point],
    processSummaries: [
      { process: "process:order", tasks: 2, lanes: 1, approximate: true, openPoints: [point] },
    ],
    freeText: [{ operationIndex: 0, operation: raw }],
    preview: {
      baseCommit: "a".repeat(40),
      planHash: "2".repeat(64),
      department: "org:sales",
      elements: [],
      catalog: [],
      stepSequences: {},
      diagnostics: [],
      bpmn: [],
    },
  };
  expect(InterviewConfirmation.parse(review)).toEqual(review);
  const carrier = {
    confirmationHash: review.confirmationHash,
    planHash: review.planHash,
    resultHash: "3".repeat(64),
    summaries: review.summaries,
    openPoints: review.openPoints,
    processSummaries: review.processSummaries,
  };
  expect(InterviewProposalEvidence.parse(carrier)).toEqual(carrier);
  expect(InterviewProposalEvidenceRecord.parse(carrier)).toEqual(carrier);
  for (const field of ["operations", "files", "transcript", "providerHistory", "loginSessionHash"])
    expect(
      InterviewProposalEvidenceRecord.safeParse({ ...carrier, [field]: "private" }).success,
    ).toBe(false);
  const unavailable = {
    state: "unavailable",
    reason: "evidence_unavailable",
    confirmationHash: carrier.confirmationHash,
    planHash: carrier.planHash,
    resultHash: carrier.resultHash,
  };
  expect(InterviewProposalEvidenceRecord.parse(unavailable)).toEqual(unavailable);
  expect(
    InterviewProposalEvidenceRecord.safeParse({ ...unavailable, processSummaries: [] }).success,
  ).toBe(false);
  expect(InterviewProposalEvidence.safeParse(unavailable).success).toBe(false);
  expect(InterviewConfirmation.safeParse({ ...review, loginSessionHash: "private" }).success).toBe(
    false,
  );
  expect(
    InterviewConfirmation.safeParse({ ...review, openPoints: [{ ...point, writers: undefined }] })
      .success,
  ).toBe(false);
});
test("an attempt identifier cannot masquerade as completed submission or accept caller-supplied content", () => {
  const unresolved = {
    state: "unresolved",
    attemptId: id,
    reason: "recovery_evidence_unavailable",
  };
  expect(InterviewSubmission.parse(unresolved)).toEqual(unresolved);
  expect(InterviewSubmission.safeParse({ ...unresolved, proposalNumber: 7 }).success).toBe(false);
  expect(InterviewSubmission.safeParse({ state: "unresolved", attemptId: id }).success).toBe(false);
  expect(InterviewSubmission.parse({ state: "submitting", attemptId: id })).toEqual({
    state: "submitting",
    attemptId: id,
  });
  expect(
    InterviewSubmission.parse({
      state: "submitted",
      attemptId: id,
      proposalNumber: 7,
      commit: "a".repeat(40),
    }).state,
  ).toBe("submitted");
  expect(InterviewSubmission.safeParse({ state: "submitted", attemptId: id }).success).toBe(false);
  expect(
    InterviewSubmission.safeParse({ state: "submitting", attemptId: id, proposalNumber: 7 })
      .success,
  ).toBe(false);
});
