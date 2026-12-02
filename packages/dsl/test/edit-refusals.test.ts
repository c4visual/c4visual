import type { EditOperation } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { isEditFailure, type LinkedWorkspace, planOperation } from "../src/index.js";
import { link } from "./link-helpers.js";

let linked: LinkedWorkspace;
beforeAll(async () => {
  linked = await link({
    "departments/d/d.c4v":
      'department d "D" { role taken "Taken" local system tool "Tool" {} process p "P" { step existing "Existing" } }',
    "catalog/systems.c4v": 'system existing "Existing" {}',
  });
});
const declarations: EditOperation[] = [
  { op: "addRole", department: "org:d", name: "New" },
  { op: "addLocalSystem", department: "org:d", name: "New" },
  {
    op: "addLocalInterface",
    department: "org:d",
    name: "New",
    source: "element:existing",
    target: "element:existing",
  },
  { op: "addProcess", department: "org:d", name: "New" },
  { op: "promoteLocal", local: "element:d.tool" },
];
describe("actionable edit refusals", () => {
  test.each(declarations)(
    "$op distinguishes invalid identifiers from occupied ids",
    (operation) => {
      for (const id of ["system", "count", "manual", "bad-id", "2bad"]) {
        const refused = planOperation(linked, { ...operation, id } as EditOperation);
        expect(refused).toMatchObject({
          reason: "invalid_id",
          params: { id, suggestion: expect.any(String) },
        });
        if (isEditFailure(refused)) {
          const suggestion = refused.params.suggestion;
          expect(typeof suggestion).toBe("string");
          expect(
            planOperation(linked, { ...operation, id: suggestion } as EditOperation),
          ).not.toHaveProperty("reason");
        }
      }
    },
  );
  test("ensureDepartment reports a reserved identifier rather than a collision", () => {
    expect(
      planOperation(linked, { op: "ensureDepartment", department: "org:system", name: "New" }),
    ).toEqual({ reason: "invalid_id", params: { id: "system" } });
  });
  test.each(["org:bad-id", "org:2bad"] as const)(
    "ensureDepartment reports malformed identifiers: %s",
    (department) => {
      expect(planOperation(linked, { op: "ensureDepartment", department, name: "New" })).toEqual({
        reason: "invalid_id",
        params: { id: department.slice(4) },
      });
    },
  );
  test.each([undefined, null, "", "   "])(
    "a missing non-BPMN step needs a nonblank name: %s",
    (name) => {
      expect(
        planOperation(linked, {
          op: "linkStep",
          process: "process:p",
          step: "new_step",
          ...(name === undefined ? {} : { name }),
        }),
      ).toEqual({ reason: "name_required", params: { process: "process:p", step: "new_step" } });
    },
  );
  test("a blank addProcess step needs a name", () => {
    expect(
      planOperation(linked, {
        op: "addProcess",
        department: "org:d",
        name: "New",
        steps: [{ name: " " }],
      }),
    ).toMatchObject({ reason: "name_required", params: { step: 0 } });
  });
  test("existing valid ids remain collisions; existing step name removal is unchanged", () => {
    expect(
      planOperation(linked, { op: "addRole", department: "org:d", name: "New", id: "taken" }),
    ).toMatchObject({ reason: "id_taken" });
    expect(
      planOperation(linked, { op: "linkStep", process: "process:p", step: "existing", name: null }),
    ).not.toHaveProperty("reason");
  });
});
