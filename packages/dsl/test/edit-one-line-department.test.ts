import type { EditOperation } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  buildPartialModels,
  isEditFailure,
  type LinkedWorkspace,
  linkWorkspace,
  planOperation,
} from "../src/index.js";
import { roundTrip } from "./edit-helpers.js";

const PATH = "departments/d/d.c4v";
const CATALOG = 'system erp "ERP" {}\nsystem dms "DMS" {}\n';
const OPERATIONS: EditOperation[] = [
  { op: "addRole", department: "org:d", id: "reviewer", name: "Prüfer" },
  { op: "addLocalSystem", department: "org:d", id: "table", name: "Tabelle" },
  {
    op: "addLocalInterface",
    department: "org:d",
    id: "export",
    name: "Export",
    source: "element:erp",
    target: "element:dms",
  },
];
/** Round-trips `operation` on `files`; `linked` is their link when the test has it. */
async function run(
  files: Readonly<Record<string, string>>,
  operation: EditOperation,
  linked?: LinkedWorkspace,
) {
  return roundTrip(
    files,
    (workspace) => {
      const plan = planOperation(workspace, operation);
      if (isEditFailure(plan)) throw Error(JSON.stringify(plan));
      return plan;
    },
    { idempotent: false, ...(linked === undefined ? {} : { linked }) },
  );
}

for (const body of [
  "",
  'description "Keep" /* note */ role old "Old" local system sheet "Sheet" {} process p "P" {}',
]) {
  const content = body === "" ? "no" : "existing";
  describe(`a one-line department with ${content} content`, () => {
    const prefix = "// before Ä 🌍\n";
    const suffix = " // trailing\n// after\n";
    const files = {
      "catalog/systems.c4v": CATALOG,
      [PATH]: `${prefix}department d "D" { ${body} }${suffix}`,
    };
    // The operations share their input: it is linked once, in `beforeAll`, where the cold start is
    // paid.
    let linked: LinkedWorkspace;
    beforeAll(async () => {
      linked = await linkWorkspace(Object.entries(files));
    });

    test.each(OPERATIONS)(
      `$op opens a one-line department with ${content} content`,
      async (operation) => {
        const result = await run(files, operation, linked);
        const text = result.files[PATH] ?? "";
        expect(text.startsWith(`${prefix}department d "D" {\n`)).toBe(true);
        expect(text.endsWith(`\n}${suffix}`)).toBe(true);
        const keyword =
          operation.op === "addRole"
            ? "role reviewer"
            : operation.op === "addLocalSystem"
              ? "local system table"
              : "local interface export";
        expect(text).toContain(`\n  ${keyword}`);
        if (body !== "") {
          expect(text).toContain('description "Keep" /* note */');
          expect(text).toContain('\n  role old "Old"');
          expect(text).toContain('\n  local system sheet "Sheet" {}');
          expect(text).toContain('\n  process p "P" {}');
        }
        expect(result.edit.files.map(({ file }) => file)).toEqual([PATH]);
      },
    );
  });
}

test("uses the file's CRLF/tabs and keeps another block, trailing comment and all other files", async () => {
  const prefix = "// before\r\n";
  const suffix = " // trailing\r\ndepartment d {\r\n\tuses erp\r\n}\r\n";
  for (const operation of OPERATIONS) {
    const result = await run(
      { "catalog/systems.c4v": CATALOG, [PATH]: `${prefix}department d "D" {}${suffix}` },
      operation,
    );
    const text = result.files[PATH] ?? "";
    expect(text.startsWith(`${prefix}department d "D" {\r\n\t`)).toBe(true);
    expect(text.endsWith(`\r\n}${suffix}`)).toBe(true);
    expect(text.replaceAll("\r\n", "")).not.toMatch(/[\r\n]/);
  }
});

test("keeps an interior comment and a department uses insertion when opening the same block", async () => {
  const result = await run(
    {
      "catalog/systems.c4v": CATALOG,
      [PATH]: 'department d "D" { description "Keep" /* note */ role old "Old" } // tail\n',
    },
    { op: "addLocalSystem", department: "org:d", id: "table", name: "Tabelle", usedBy: ["org:d"] },
  );
  const text = result.files[PATH] ?? "";
  expect(text).toContain('description "Keep" uses table /* note */');
  expect(text).toContain('\n  role old "Old"');
  expect(text).toContain('\n  local system table "Tabelle" {}\n} // tail\n');
});

test("repeated interview batches keep each declaration on its own line without accumulating formatting", async () => {
  const created = await run(
    { "catalog/systems.c4v": CATALOG },
    { op: "ensureDepartment", department: "org:d", name: "D" },
  );
  let files = created.files;
  for (const operation of OPERATIONS) files = (await run(files, operation)).files;
  files = (
    await run(files, { op: "addRole", department: "org:d", id: "second", name: "Zweite Rolle" })
  ).files;
  const text = files[PATH] ?? "";
  for (const header of [
    'role reviewer "Prüfer"',
    'role second "Zweite Rolle"',
    'local system table "Tabelle" {}',
    'local interface export erp -> dms "Export"',
  ])
    expect(text).toContain(`\n  ${header}`);
  expect(text.startsWith('department d "D" {\n')).toBe(true);
  expect(text.endsWith("\n}\n")).toBe(true);
  expect(text).not.toContain("\n\n\n");
  const linked = await run(files, { op: "setDescription", element: "org:d", description: "Final" });
  const elements = buildPartialModels(linked.linked).flatMap(({ elements }) => elements);
  expect(elements.map(({ key }) => key)).toEqual(
    expect.arrayContaining([
      "role:d.reviewer",
      "role:d.second",
      "element:d.table",
      "interface:d.export",
    ]),
  );
});

test.each(OPERATIONS)(
  "$op retains comment-only contents when opening an empty department",
  async (operation) => {
    const result = await run(
      {
        "catalog/systems.c4v": CATALOG,
        [PATH]: 'department d "D" { /* Ä keep */ /* second */ } // tail\n',
      },
      operation,
    );
    const text = result.files[PATH] ?? "";
    expect(text.startsWith('department d "D" {\n  /* Ä keep */ /* second */\n')).toBe(true);
    expect(text.endsWith("\n} // tail\n")).toBe(true);
  },
);

test("opening before the first nested declaration keeps its leading inline comment", async () => {
  const result = await run(
    {
      "catalog/systems.c4v": CATALOG,
      [PATH]: 'department d "D" { /* sheet note */ local system sheet "Sheet" {} }\n',
    },
    OPERATIONS[0] as EditOperation,
  );
  expect(result.files[PATH]).toBe(
    'department d "D" {\n  role reviewer "Prüfer"\n  /* sheet note */ local system sheet "Sheet" {}\n}\n',
  );
});

test("ordinary metadata statements keep a one-line department inline", async () => {
  const result = await run(
    { [PATH]: 'department d "D" {}\n' },
    { op: "setDescription", element: "org:d", description: "Keep inline" },
  );
  expect(result.files[PATH]).toBe('department d "D" { description "Keep inline" }\n');
});

for (const body of [
  'role reviewer "Reviewer"',
  'description "Keep" /* between */ role reviewer "Reviewer"',
  'uses erp /* department */ role reviewer "Reviewer" { uses dms /* role */ }',
  'uses erp "Department purpose" /* department */ role reviewer "Reviewer" { uses dms "Role purpose" /* role */ }',
]) {
  test.each([["org:d", "role:d.reviewer"] as const, ["role:d.reviewer", "org:d"] as const])(
    `both usedBy holders survive opening compact contents: ${body} (%s first)`,
    async (...usedBy) => {
      const prefix = "// outside before\n";
      const suffix = " // outside after\n";
      const result = await run(
        {
          "catalog/systems.c4v": CATALOG,
          [PATH]: `${prefix}department d "D" { ${body} }${suffix}`,
        },
        {
          op: "addLocalSystem",
          department: "org:d",
          id: "table",
          name: "Table",
          usedBy,
        },
      );
      const text = result.files[PATH] ?? "";
      expect(text.startsWith(`${prefix}department d "D" {\n`)).toBe(true);
      expect(text.endsWith(`\n}${suffix}`)).toBe(true);
      expect(text).toContain('\n  role reviewer "Reviewer"');
      if (!body.includes("{ uses"))
        expect(text).toContain('role reviewer "Reviewer" {\n    uses table\n  }');
      expect(text).toContain('\n  local system table "Table" {}');
      for (const comment of body.match(/\/\*.*?\*\//g) ?? []) expect(text).toContain(comment);
      const elements = buildPartialModels(result.linked).flatMap(({ elements }) => elements);
      for (const key of ["org:d", "role:d.reviewer"]) {
        const element = elements.find((candidate) => candidate.key === key);
        expect(
          element !== undefined && "uses" in element
            ? element.uses.map(({ target }) => target)
            : [],
        ).toContain("element:d.table");
      }
      if (body.includes("uses erp")) {
        expect(text).toContain("uses erp");
        expect(text).toContain("uses dms");
      }
    },
  );
}
