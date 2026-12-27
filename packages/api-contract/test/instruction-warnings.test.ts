import {
  DiffSummarySchema,
  SetInstructionWarningsRequest,
  WorkspaceSettingChangeSchema,
} from "@c4visual/api-contract";
import { expect, test } from "vitest";
import { z } from "zod";

// Who is told about missing work instructions (ADR-0050): the request and the line in a comparison.

test("a save names at least one change, each department once, with one of the three words", () => {
  const accepts = (body: unknown) => SetInstructionWarningsRequest.safeParse(body).success;
  const lager = { department: "org:lager", choice: "never" };
  expect(SetInstructionWarningsRequest.parse({ company: "always" })).toEqual({
    company: "always",
    departments: [],
  });
  expect(accepts({ departments: [lager, { department: "org:vertrieb", choice: null }] })).toBe(
    true,
  );
  for (const body of [
    {},
    { departments: [] },
    { company: null },
    { company: "Always" },
    { departments: [lager, { ...lager, choice: "always" }] },
    { departments: [{ department: "lager", choice: "never" }] },
    { company: "always", ref: "scenario/x" },
  ])
    expect(accepts(body), JSON.stringify(body)).toBe(false);
});

test("a comparison names the company's choice or one department's, null is the company's", () => {
  const setting = "workInstructionWarnings";
  const company = { setting, before: "automatic", after: "always" };
  const department = {
    setting,
    department: "org:lager",
    name: "Lager",
    before: null,
    after: "never",
  };
  for (const change of [company, department]) {
    expect(WorkspaceSettingChangeSchema.parse(change)).toEqual(change);
    const line = { change: "workspaceSettingChanged", ...change };
    expect(DiffSummarySchema.parse(line)).toEqual(line);
  }
  expect(
    WorkspaceSettingChangeSchema.safeParse({ ...department, department: "lager" }).success,
  ).toBe(false);
  // MCP's compare_refs publishes this schema: JSON Schema must be able to say it.
  expect(() => z.toJSONSchema(WorkspaceSettingChangeSchema)).not.toThrow();
});
