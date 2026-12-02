import {
  CorrectInterviewDraftRequest,
  InterviewOperationsSchema,
  PreviewEditsRequest,
  ProcessDraftOpenPointSchema,
  ProcessDraftSummarySchema,
} from "@c4visual/api-contract";
import type { ProcessDraftOpenPoint, ProcessDraftSummary } from "@c4visual/model";
import { expect, expectTypeOf, test } from "vitest";
import type { z } from "zod";

const operation = { op: "ensureDepartment", department: "org:sales", name: "Sales" };
test("trusted whole-history200 contract does not widen ordinary50 requests", () => {
  expect(
    InterviewOperationsSchema.safeParse(Array.from({ length: 200 }, () => operation)).success,
  ).toBe(true);
  expect(
    InterviewOperationsSchema.safeParse(Array.from({ length: 201 }, () => operation)).success,
  ).toBe(false);
  expect(InterviewOperationsSchema.safeParse([]).success).toBe(false);
  expect(
    PreviewEditsRequest.safeParse({ operations: Array.from({ length: 51 }, () => operation) })
      .success,
  ).toBe(false);
  expect(
    PreviewEditsRequest.safeParse({
      operations: [
        {
          op: "writeDepartmentText",
          path: "departments/sales/new.c4v",
          mode: "create",
          text: 'department sales "Sales" {}',
        },
      ],
    }).success,
  ).toBe(false);
});
test("manual corrections cannot supply trusted department, extras, provider blocks or ownership", () => {
  const body = {
    writer: { token: "a".repeat(43), generation: 1 },
    revision: 0,
    requestId: "10000000-0000-4000-8000-000000000001",
    operations: [operation],
  };
  expect(CorrectInterviewDraftRequest.safeParse(body).success).toBe(true);
  for (const field of ["interview", "extraChanges", "createdPaths", "providerHistory", "draft"])
    expect(
      CorrectInterviewDraftRequest.safeParse({ ...body, [field]: { department: "org:other" } })
        .success,
    ).toBe(false);
  expect(
    CorrectInterviewDraftRequest.safeParse({
      ...body,
      operations: [{ ...operation, interview: { department: "org:sales" } }],
    }).success,
  ).toBe(false);
});
test("manual corrections carry 1-50 ordinary operations and never free text", () => {
  const body = {
    writer: { token: "a".repeat(43), generation: 1 },
    revision: 0,
    requestId: "10000000-0000-4000-8000-000000000001",
  };
  const parse = (operations: readonly unknown[]) =>
    CorrectInterviewDraftRequest.safeParse({ ...body, operations }).success;
  const freeText = {
    op: "writeDepartmentText",
    path: "departments/sales/human.c4v",
    mode: "create",
    text: 'department sales "Sales" {}',
  };
  expect(parse(Array.from({ length: 50 }, () => operation))).toBe(true);
  expect(parse(Array.from({ length: 51 }, () => operation))).toBe(false);
  expect(parse([])).toBe(false);
  expect(parse([freeText])).toBe(false);
  expect(parse([...Array.from({ length: 49 }, () => operation), freeText])).toBe(false);
  // The trusted draft tools' vocabulary still carries the free-text fallback.
  expect(InterviewOperationsSchema.safeParse([freeText]).success).toBe(true);
});
test("model-owned process metadata roundtrips exact approximation evidence without hidden fields", () => {
  expectTypeOf<
    z.output<typeof ProcessDraftOpenPointSchema>
  >().toEqualTypeOf<ProcessDraftOpenPoint>();
  expectTypeOf<z.output<typeof ProcessDraftSummarySchema>>().toEqualTypeOf<ProcessDraftSummary>();
  const point: ProcessDraftOpenPoint = {
    kind: "approximation",
    reason: "multiple_branch_writers",
    process: "process:order",
    split: "Choose",
    join: "Join",
    data: "data:order",
    writers: ["A", "B"],
  };
  const summary: ProcessDraftSummary = {
    process: "process:order",
    tasks: 2,
    lanes: 1,
    approximate: true,
    openPoints: [
      point,
      { kind: "unsupported", reason: "loop", statement: "Repeat until confirmed" },
    ],
  };
  expect(ProcessDraftSummarySchema.parse(summary)).toEqual(summary);
  expect(ProcessDraftOpenPointSchema.safeParse({ ...point, source: "private" }).success).toBe(
    false,
  );
  expect(ProcessDraftOpenPointSchema.safeParse({ ...point, writers: undefined }).success).toBe(
    false,
  );
});
test("drafted lane labels are optional, strict and bounded", () => {
  const summary: ProcessDraftSummary = {
    process: "process:order",
    tasks: 1,
    lanes: 2,
    laneNames: [
      { id: "Lane", name: "Vertriebsinnendienst" },
      { id: "Ship", name: "Versand: Zuständigkeit klären" },
    ],
    approximate: false,
    openPoints: [],
  };
  expect(ProcessDraftSummarySchema.parse(summary)).toEqual(summary);
  const { laneNames: _, ...legacy } = summary;
  expect(ProcessDraftSummarySchema.parse(legacy)).toEqual(legacy);
  for (const laneNames of [
    [{ id: "Lane", name: "" }],
    [{ id: "", name: "Lane" }],
    [{ id: "Lane", name: "x".repeat(201) }],
    [{ id: "x".repeat(101), name: "Lane" }],
    [{ id: "Lane", name: "Lane", xml: "<bpmn:lane/>" }],
    Array.from({ length: 33 }, (_, index) => ({ id: `Lane_${index}`, name: "Lane" })),
  ])
    expect(ProcessDraftSummarySchema.safeParse({ ...summary, laneNames }).success).toBe(false);
});
