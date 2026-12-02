import * as contract from "@c4visual/api-contract";
import type { EditOperation, InterviewOperation } from "@c4visual/model";
import { expect, expectTypeOf, test } from "vitest";
import type { z } from "zod";
import { OperationSummarySchema as LeafSummary } from "../src/edit-summaries";

const operation = {
  op: "writeDepartmentText",
  path: "departments/d/new.c4v",
  mode: "create",
  text: 'department d { role r "R" }',
};
test("the strict interview schema is separate from ordinary operations", () => {
  expect(typeof contract.InterviewOperationSchema).toBe("object");
  expect(contract.InterviewOperationSchema.parse(operation)).toStrictEqual(operation);
  expect(
    contract.InterviewOperationSchema.safeParse({ ...operation, text: `//${" ".repeat(19_998)}` })
      .success,
  ).toBe(true);
  expect(contract.EditOperationSchema.safeParse(operation).success).toBe(false);
  expect(
    contract.PreviewEditsRequest.safeParse({
      operations: [operation],
      interview: { department: "org:d" },
    }).success,
  ).toBe(false);
  expect(
    contract.PreviewEditsRequest.safeParse({
      operations: [{ op: "addRole", department: "org:d", name: "R" }],
      interview: { department: "org:d" },
    }).success,
  ).toBe(false);
  expectTypeOf<
    z.output<typeof contract.InterviewOperationSchema>
  >().toEqualTypeOf<InterviewOperation>();
  expectTypeOf<z.output<typeof contract.EditOperationSchema>>().toEqualTypeOf<EditOperation>();
});
test("fallback schema refuses unknown fields, unsafe/non-department paths, modes and unbounded text", () => {
  for (const extra of [
    { mode: "overwrite" },
    { text: " " },
    { text: "x".repeat(20_001) },
    { transport: "interview" },
    { path: "catalog/x.c4v" },
    { path: "departments/d/../other/x.c4v" },
    { path: "departments/d/new.bpmn" },
  ])
    expect(contract.InterviewOperationSchema.safeParse({ ...operation, ...extra }).success).toBe(
      false,
    );
});

test("interview validation keeps actionable per-field errors for ordinary and fallback operations", () => {
  const reserved = contract.InterviewOperationSchema.safeParse({
    op: "addRole",
    department: "org:d",
    name: "R",
    id: "system",
  });
  expect(reserved.success).toBe(false);
  if (!reserved.success)
    expect(reserved.error.issues).toContainEqual(
      expect.objectContaining({ path: ["id"], message: expect.stringContaining("Reserved") }),
    );
  const mode = contract.InterviewOperationSchema.safeParse({ ...operation, mode: "overwrite" });
  expect(mode.success).toBe(false);
  if (!mode.success)
    expect(mode.error.issues).toContainEqual(
      expect.objectContaining({ path: ["mode"], message: expect.stringContaining("append") }),
    );
});

test("fallback schema refuses lone surrogates before UTF-8 storage", () => {
  const malformed = String.fromCharCode(0xd800);
  expect(
    contract.InterviewOperationSchema.safeParse({
      ...operation,
      text: `department d { role bad "${malformed}" }`,
    }).success,
  ).toBe(false);
  expect(
    contract.InterviewOperationSchema.safeParse({
      ...operation,
      path: `departments/d/${malformed}.c4v`,
    }).success,
  ).toBe(false);
});

test("the shared leaf/public summary contract and proposal DTO accept only summary metadata", () => {
  expect(contract.OperationSummarySchema).toBe(LeafSummary);
  const summary = {
    op: "writeDepartmentText",
    params: { path: operation.path, mode: "create", lines: 1 },
  };
  const batch = { commit: "a".repeat(40), summaries: [summary], extraPaths: [] };
  expect(contract.ProposalOperationBatch.parse(batch)).toStrictEqual(batch);
  expect(
    contract.ProposalOperationBatch.safeParse({ ...batch, operations: [operation] }).success,
  ).toBe(false);
});
