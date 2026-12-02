import { EditOperationSchema, type InterviewOperationSchema } from "@c4visual/api-contract";
import type { EditOperation, InterviewOperation } from "@c4visual/model";
import { expect, expectTypeOf, test } from "vitest";
import type { z } from "zod";

const accepted = [
  { op: "setDepartmentPartOf", department: "org:d", partOf: "org:parent" },
  { op: "setDepartmentPartOf", department: "org:d", partOf: null },
  { op: "setDepartmentSites", department: "org:d", sites: [] },
  { op: "setProcessCategory", process: "process:p", category: "support" },
  { op: "setProcessCategory", process: "process:p", category: null },
  { op: "setProcessCapabilities", process: "process:p", capabilities: ["capability:sales"] },
  { op: "setDescription", element: "process:p", description: "Text" },
];
test.each(accepted)("accepts the additive operation $op", (op) =>
  expect(EditOperationSchema.safeParse(op).success).toBe(true),
);
test("strict schemas retain exact model identity and reject bad keys/lists/closed values and ownership movement", () => {
  expectTypeOf<z.output<typeof EditOperationSchema>>().toEqualTypeOf<EditOperation>();
  expectTypeOf<z.output<typeof InterviewOperationSchema>>().toEqualTypeOf<InterviewOperation>();
  for (const op of [
    { op: "setDepartmentPartOf", department: "org:d", partOf: "element:erp" },
    { op: "setDepartmentSites", department: "org:d", sites: null },
    { op: "setDepartmentSites", department: "org:d", sites: ["org:north", "org:north"] },
    { op: "setProcessCategory", process: "process:p", category: "event" },
    { op: "setProcessCategory", process: "process:p", category: "core", department: "org:other" },
    { op: "setProcessCapabilities", process: "process:p", capabilities: ["element:erp"] },
    {
      op: "setProcessCapabilities",
      process: "process:p",
      capabilities: ["capability:sales"],
      create: true,
    },
    { op: "setProcessTrigger", process: "process:p", trigger: { kind: "ondemand" } },
  ])
    expect(EditOperationSchema.safeParse(op).success, JSON.stringify(op)).toBe(false);
});
test("triggers remain interface-only structured values; invalid inputs get fields/allowed-value feedback", () => {
  const base = {
    op: "addLocalInterface",
    department: "org:d",
    name: "Flow",
    source: "element:a",
    target: "element:b",
  };
  expect(EditOperationSchema.safeParse({ ...base, trigger: { kind: "ondemand" } }).success).toBe(
    true,
  );
  const invalid = EditOperationSchema.safeParse({ ...base, trigger: { kind: "onDemand" } });
  expect(invalid.success).toBe(false);
  if (!invalid.success)
    expect(invalid.error.issues).toContainEqual(
      expect.objectContaining({
        path: ["trigger", "kind"],
        message: expect.stringContaining("ondemand"),
      }),
    );
});
