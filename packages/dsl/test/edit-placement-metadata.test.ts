import type { EditOperation } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { buildPartialModels, isEditFailure, planOperation } from "../src/index.js";
import { roundTrip } from "./edit-helpers.js";
import { link } from "./link-helpers.js";

const PATH = "departments/d/d.c4v";
const FILES = {
  "catalog/org.c4v": 'company c "C" { site north "Nord" site south "Süd" }',
  "catalog/caps.c4v": 'capability sales "Vertrieb" { capability quote "Angebote" }',
  "departments/parent/parent.c4v": 'department parent "Leitung" {}',
  [PATH]:
    '// Ä 🌍\r\ndepartment d "D" {\r\n\tdescription "Keep" // note\r\n\trole r "R"\r\n\tprocess p "P" {\r\n\t\tstep first "First"\r\n\t}\r\n} // tail',
};
const operations: EditOperation[] = [
  { op: "setDepartmentPartOf", department: "org:d", partOf: "org:parent" },
  { op: "setDepartmentSites", department: "org:d", sites: ["org:north", "org:south"] },
  { op: "setProcessCategory", process: "process:p", category: "support" },
  {
    op: "setProcessCapabilities",
    process: "process:p",
    capabilities: ["capability:sales", "capability:quote"],
  },
];
async function run(files: Record<string, string>, operation: EditOperation) {
  return roundTrip(files, (linked) => {
    const plan = planOperation(linked, operation);
    if (isEditFailure(plan)) throw Error(JSON.stringify(plan));
    return plan;
  });
}
describe("department placement and process metadata", () => {
  test.each(operations)(
    "$op inserts minimal text, round trips and is idempotent",
    async (operation) => {
      const result = await run(FILES, operation);
      expect(result.edit.files.map(({ file }) => file)).toEqual([PATH]);
      expect(result.edit.creates).toEqual([]);
      const elements = buildPartialModels(result.linked).flatMap(({ elements }) => elements);
      const department = elements.find(({ key }) => key === "org:d");
      const process = elements.find(({ key }) => key === "process:p");
      switch (operation.op) {
        case "setDepartmentPartOf":
          expect(department).toMatchObject({ partOf: "org:parent" });
          break;
        case "setDepartmentSites":
          expect(department).toMatchObject({ sites: ["org:north", "org:south"] });
          break;
        case "setProcessCategory":
          expect(process).toMatchObject({ category: "support" });
          break;
        case "setProcessCapabilities":
          expect(process).toMatchObject({ capabilities: ["capability:sales", "capability:quote"] });
          break;
      }
      expect(result.files[PATH]).toContain("// note\r\n");
      expect(result.files[PATH]).toContain("} // tail");
    },
  );
  test("scalar null and empty lists remove every repeated statement, without a fallback taking over", async () => {
    const files = {
      ...FILES,
      [PATH]:
        'department d "D" { partOf parent partOf parent sites north sites south process p "P" { category core category support capabilities sales capabilities quote } }',
    };
    for (const operation of [
      { op: "setDepartmentPartOf", department: "org:d", partOf: null },
      { op: "setDepartmentSites", department: "org:d", sites: [] },
      { op: "setProcessCategory", process: "process:p", category: null },
      { op: "setProcessCapabilities", process: "process:p", capabilities: [] },
    ] as const) {
      const result = await run(files, operation);
      const keyword = {
        setDepartmentPartOf: "partOf",
        setDepartmentSites: "sites",
        setProcessCategory: "category",
        setProcessCapabilities: "capabilities",
      }[operation.op];
      expect(result.files[PATH]).not.toContain(keyword);
    }
  });
  test("list replacement preserves surviving spelling/comments and removes repeated statements", async () => {
    const files = {
      ...FILES,
      [PATH]:
        'department d "D" {\n  sites north, // north stays\n    south\n  sites north\n  process p "P" {}\n}',
    };
    const result = await run(files, {
      op: "setDepartmentSites",
      department: "org:d",
      sites: ["org:north"],
    });
    expect(result.files[PATH]).toContain("sites north // north stays");
    expect(result.files[PATH]?.match(/sites/g)).toHaveLength(1);
  });
  test("department metadata edits its declaration, never its contribution", async () => {
    const files = { ...FILES, "departments/d/aaa.c4v": 'department d { role extra "Extra" }' };
    const result = await run(files, operations[0] as EditOperation);
    expect(result.files["departments/d/aaa.c4v"]).toBe(files["departments/d/aaa.c4v"]);
    expect(result.files[PATH]).toContain("partOf parent");
  });
  test("existing setDescription changes a department process with null removal semantics", async () => {
    const added = await run(FILES, {
      op: "setDescription",
      element: "process:p",
      description: "Zum Angebot",
    });
    expect(added.files[PATH]).toContain('description "Zum Angebot"');
    const removed = await run(
      { ...FILES, ...added.files },
      { op: "setDescription", element: "process:p", description: null },
    );
    expect(removed.files[PATH]).not.toContain("Zum Angebot");
  });
  test("unknown/wrong-kind parents, sites and capabilities are explicit refusals", async () => {
    const linked = await link(FILES);
    const cases: [EditOperation, string, string][] = [
      [
        { op: "setDepartmentPartOf", department: "org:d", partOf: "org:nope" },
        "not_found",
        "org:nope",
      ],
      [
        { op: "setDepartmentPartOf", department: "org:d", partOf: "org:north" },
        "wrong_kind",
        "org:north",
      ],
      [
        { op: "setDepartmentSites", department: "org:d", sites: ["org:parent"] },
        "wrong_kind",
        "org:parent",
      ],
      [
        { op: "setProcessCapabilities", process: "process:p", capabilities: ["capability:nope"] },
        "not_found",
        "capability:nope",
      ],
    ];
    for (const [operation, reason, element] of cases)
      expect(planOperation(linked, operation)).toMatchObject({ reason, params: { element } });
  });
  test("metadata refuses declarations stored in the wrong department folder", async () => {
    const files: Record<string, string> = { ...FILES, "departments/other/wrong.c4v": FILES[PATH] };
    delete files[PATH];
    const linked = await link(files);
    for (const operation of operations)
      expect(planOperation(linked, operation)).toMatchObject({ reason: "not_department_owned" });
  });
  test("capabilities must come from the catalog; none are created by the planner", async () => {
    const files: Record<string, string> = {
      ...FILES,
      "departments/d/caps.c4v": FILES["catalog/caps.c4v"],
    };
    delete files["catalog/caps.c4v"];
    const linked = await link(files);
    expect(planOperation(linked, operations[3] as EditOperation)).toMatchObject({
      reason: "not_found",
      params: { element: "capability:sales" },
    });
  });
  test("broken syntax refuses before unsafe CST edits; category uses the closed set", async () => {
    const broken = await link({ ...FILES, [PATH]: 'department d "D" { sites' });
    expect(planOperation(broken, operations[1] as EditOperation)).toMatchObject({
      reason: "file_has_errors",
    });
    expect(
      planOperation(await link(FILES), {
        op: "setProcessCategory",
        process: "process:p",
        category: "event",
      } as unknown as EditOperation),
    ).toMatchObject({ reason: "wrong_kind", params: { category: "event" } });
  });
});

test("invalid DSL category text still reports C4V-VAL-001, not a new diagnostic", async () => {
  const linked = await link({
    ...FILES,
    [PATH]: 'department d "D" { process p "P" { category event } }',
  });
  expect(linked.diagnostics).toContainEqual(expect.objectContaining({ code: "C4V-VAL-001" }));
});

test("renameProcess replaces only the display name, keeps the key and is idempotent", async () => {
  const operation: EditOperation = {
    op: "renameProcess",
    process: "process:p",
    name: "Sonderbedarf „kurzfristig“ bestellen",
  };
  const result = await run(FILES, operation);
  expect(result.edit.files.map(({ file }) => file)).toEqual([PATH]);
  expect(result.files[PATH]).toContain('process p "Sonderbedarf „kurzfristig“ bestellen" {');
  expect(result.files[PATH]).toContain("// note\r\n");
  const process = buildPartialModels(result.linked)
    .flatMap(({ elements }) => elements)
    .find(({ key }) => key === "process:p");
  expect(process).toMatchObject({ name: "Sonderbedarf „kurzfristig“ bestellen" });
  const again = planOperation(result.linked, operation);
  expect(isEditFailure(again) ? again : again.files.flatMap(({ edits }) => edits)).toEqual([]);
  expect(
    planOperation(await link(FILES), { op: "renameProcess", process: "process:q", name: "Q" }),
  ).toMatchObject({ reason: "not_found" });
});
