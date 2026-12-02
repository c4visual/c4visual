import { applyOperations, compile, plannedDeclarations } from "@c4visual/engine";
import type { FileSet, InterviewOperation } from "@c4visual/model";
import { expect, test } from "vitest";

// `plannedDeclarations` answers the keys the planners allocate, the ids derived without an `id`
// included, exactly as `applyOperations` creates them. A tiny fictional fixture.
const BASE: FileSet = new Map([
  ["c4visual.json", '{"dslVersion":"0"}'],
  ["catalog/org.c4v", 'company c "Company" {}'],
  // `sales` is an unused catalog system: a role named Sales still gets the id `sales`.
  ["catalog/systems.c4v", 'system erp "ERP" {} system sales "Sales system" {} system crm "CRM" {}'],
  ["departments/d/d.c4v", 'department d "D" { role staff "Staff" process order "Order" {} }'],
  ["departments/other/other.c4v", 'department other "Other" { process hidden "Hidden" {} }'],
]);
const OPTIONS = { interview: { department: "org:d" as const } };

async function declaredAndCreated(operations: readonly InterviewOperation[]) {
  const planned = await plannedDeclarations(BASE, operations, OPTIONS);
  const applied = await applyOperations(BASE, operations, OPTIONS);
  if (!planned.ok || !applied.ok) throw new Error("expected both to plan");
  const before = await compile(BASE);
  // The keys `applyOperations` adds are exactly the declared ones.
  const added = Object.keys(applied.result.model.elements).filter(
    (key) => !Object.hasOwn(before.model.elements, key),
  );
  expect(added.sort()).toEqual(planned.declared.flat().sort());
  return planned.declared;
}

test("the ids derived from names are the planners' own, per id-less planner", async () => {
  expect(
    await declaredAndCreated([
      { op: "addRole", department: "org:d", name: "Sales" },
      { op: "addRole", department: "org:d", name: "Sales" },
      { op: "addLocalSystem", department: "org:d", name: "ERP" },
      {
        op: "addLocalInterface",
        department: "org:d",
        name: "Export",
        source: "element:erp",
        target: "element:crm",
      },
      { op: "addProcess", department: "org:d", name: "Hidden" },
      { op: "addMeasure", department: "org:d", name: "Liefertreue" },
      { op: "addReport", department: "org:d", name: "Wochenbericht" },
    ]),
  ).toEqual([
    ["role:d.sales"],
    ["role:d.sales_2"],
    ["element:d.erp_2"],
    ["interface:d.export"],
    ["process:hidden_2"],
    ["measure:liefertreue"],
    ["report:wochenbericht"],
  ]);
});

test("an operation that declares nothing declares no key; a refusal names its index", async () => {
  const planned = await plannedDeclarations(
    BASE,
    [
      { op: "setDescription", element: "role:d.staff", description: "x" },
      { op: "addRole", department: "org:d", name: "Staff", id: "staff" },
    ],
    OPTIONS,
  );
  expect(planned).toMatchObject({
    ok: false,
    index: 1,
    failure: { reason: "id_taken" },
    // The keys of the operations before the refused one.
    declared: [[]],
  });
  const described = await plannedDeclarations(
    BASE,
    [{ op: "setDescription", element: "role:d.staff", description: "x" }],
    OPTIONS,
  );
  expect(described).toEqual({ ok: true, declared: [[]] });
});
