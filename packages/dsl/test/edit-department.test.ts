import { readdirSync, readFileSync } from "node:fs";
import type { EditOperation, ElementKey, Usage } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  applyWorkspaceEdit,
  buildPartialModels,
  createWorkspaceEdit,
  isEditFailure,
  type LinkedWorkspace,
  linkWorkspace,
  planOperation,
  type WorkspaceEdit,
} from "../src/index.js";
import { roundTrip, type SyncPlan } from "./edit-helpers.js";
import { link } from "./link-helpers.js";

/** A plan of one or more operations, each planned on its own; throws on a failure. */
function planned(...operations: EditOperation[]): SyncPlan {
  return (linked) => {
    const plans = operations.map((operation) => {
      const result = planOperation(linked, operation);
      if (isEditFailure(result)) {
        throw new Error(`${operation.op}: ${result.reason} ${JSON.stringify(result.params)}`);
      }
      return result;
    });
    if (plans.length === 1 && plans[0] !== undefined) return plans[0];
    return createWorkspaceEdit({
      files: plans.flatMap((plan) => plan.files),
      creates: plans.flatMap((plan) => plan.creates),
      deletes: plans.flatMap((plan) => plan.deletes),
    });
  };
}

const EMPTY: WorkspaceEdit = { files: [], creates: [], deletes: [], renamedKeys: {} };

const SYSTEMS = "catalog/systems.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";
const ROLLEN = "departments/einkauf/rollen.c4v";

/** A catalog and a department split over two files (spec §3). */
const FILES: Readonly<Record<string, string>> = {
  [SYSTEMS]: [
    'system erp "ERP" {',
    '  module einkauf "Einkauf"',
    '  container app "App" {',
    '    component api "API"',
    "  }",
    "}",
    'system dms "DMS" {}',
    'system crm "CRM" {}',
    'actor lieferant "Lieferant"',
    'zone halle "Halle" {}',
    'asset cnc "CNC" { zone halle }',
    "",
  ].join("\n"),
  [EINKAUF]: [
    'department einkauf "Einkauf" {',
    '  description "Einkauf beider Werke"',
    "",
    "  // Schatten-IT",
    '  local system tabelle "Tabelle.xlsx" {',
    "    category spreadsheet",
    "  }",
    "",
    '  process p2p "Procure-to-Pay" {',
    '    step anfragen "Anfragen" {',
    "      role lieferant",
    "    }",
    '    step bestellen "Bestellen" {',
    "      role einkaeufer",
    "    }",
    "  }",
    "}",
    "",
  ].join("\n"),
  [ROLLEN]: [
    "department einkauf {",
    '  role einkaeufer "Einkäufer/in" {',
    "    count 6",
    "    uses erp.einkauf, dms",
    "  }",
    '  role disponent "Disponent/in"',
    "",
    '  uses dms "Verträge ablegen"',
    "}",
    "",
  ].join("\n"),
};

/** Operations that fail or do more when planned again: `roundTrip` skips its second plan. */
const NOT_IDEMPOTENT: ReadonlySet<string> = new Set([
  "addRole",
  "removeUsage",
  "removeDeclaration",
]);

/** Runs the operations through `roundTrip` and returns the files after them. */
async function edit(
  files: Readonly<Record<string, string>>,
  ...operations: EditOperation[]
): Promise<Record<string, string>> {
  const idempotent = !operations.some(({ op }) => NOT_IDEMPOTENT.has(op));
  const result = await roundTrip(files, planned(...operations), { idempotent });
  return { ...result.files };
}

/** Plans on the linked files and returns the result (plan or failure). */
async function plan(files: Readonly<Record<string, string>>, operation: EditOperation) {
  return planOperation(await link(files), operation);
}

/** The model element with `key`, built from the linked files. */
function elementOf(linked: LinkedWorkspace, key: ElementKey): Record<string, unknown> {
  for (const partial of buildPartialModels(linked)) {
    const element = partial.elements.find((candidate) => candidate.key === key);
    if (element !== undefined) return element as unknown as Record<string, unknown>;
  }
  throw new Error(`no element ${key}`);
}

/**
 * The `uses` of a role, or of a department with its contributions' after its own (spec §14), as
 * the merged model has them.
 */
function usesOf(linked: LinkedWorkspace, key: ElementKey): Usage[] {
  const own: Usage[] = [];
  const contributed: Usage[] = [];
  for (const partial of buildPartialModels(linked)) {
    for (const element of partial.elements) {
      if (element.key === key && "uses" in element) own.push(...element.uses);
    }
    for (const contribution of partial.contributions) {
      if (contribution.department === key) contributed.push(...contribution.uses);
    }
  }
  return [...own, ...contributed];
}

describe("ensureDepartment", () => {
  test("creates departments/<id>/<id>.c4v when the department is missing", async () => {
    const result = await roundTrip(
      FILES,
      planned({ op: "ensureDepartment", department: "org:qs", name: 'Qualität "QS"' }),
    );
    expect(result.edit.creates).toEqual([
      { file: "departments/qs/qs.c4v", text: 'department qs "Qualität \\"QS\\"" {}\n' },
    ]);
    expect(elementOf(result.linked, "org:qs").name).toBe('Qualität "QS"');
    expect(result.linked.diagnostics).toEqual([]);
  });

  test("does nothing for a declared department, also one split over two files", async () => {
    const linked = await link(FILES);
    expect(
      planOperation(linked, { op: "ensureDepartment", department: "org:einkauf", name: "Anders" }),
    ).toEqual(EMPTY);
  });

  test("names the first contribution of a department that is only contributed", async () => {
    const files = {
      "departments/qs/a.c4v": 'department qs {\n  role pruefer "Prüfer/in"\n}\n',
      "departments/qs/b.c4v": 'department qs { role auditor "Auditor/in" }\n',
    };
    const after = await edit(files, { op: "ensureDepartment", department: "org:qs", name: "QS" });
    expect(after["departments/qs/a.c4v"]).toBe(
      'department qs "QS" {\n  role pruefer "Prüfer/in"\n}\n',
    );
    expect((await link(after)).diagnostics).toEqual([]);
  });

  test("appends the declaration to an existing <id>.c4v without a block of it", async () => {
    const file = "departments/qs/qs.c4v";
    expect(
      (
        await edit(
          { [file]: "// Qualität\n" },
          { op: "ensureDepartment", department: "org:qs", name: "QS" },
        )
      )[file],
    ).toBe('// Qualität\n\ndepartment qs "QS" {}\n');
    expect(
      (await edit({ [file]: "" }, { op: "ensureDepartment", department: "org:qs", name: "QS" }))[
        file
      ],
    ).toBe('department qs "QS" {}\n');
  });

  test("refuses org keys that are no department, reserved words, element and data ids", async () => {
    const files = {
      ...FILES,
      "catalog/org.c4v": 'company mm "MM" {\n  site werk_a "Werk A"\n}\n',
      "catalog/data.c4v": 'masterData kunde "Kunde" {}\ntransactionData auftrag "Auftrag"\n',
    };
    const linked = await link(files);
    const ensure = (department: `org:${string}`) =>
      planOperation(linked, { op: "ensureDepartment", department, name: "X" });
    expect(ensure("org:werk_a")).toEqual({
      reason: "wrong_kind",
      params: { element: "org:werk_a" },
    });
    expect(ensure("org:a.b")).toEqual({ reason: "wrong_kind", params: { element: "org:a.b" } });
    expect(ensure("org:system")).toEqual({ reason: "invalid_id", params: { id: "system" } });
    expect(ensure("org:erp")).toEqual({
      reason: "id_taken",
      params: { id: "erp", element: "element:erp" },
    });
    expect(ensure("org:kunde")).toEqual({
      reason: "id_taken",
      params: { id: "kunde", element: "data:kunde" },
    });
    expect(ensure("org:auftrag")).toEqual({
      reason: "id_taken",
      params: { id: "auftrag", element: "data:auftrag" },
    });
  });

  test("refuses a new department whose id is a Windows device name", async () => {
    const linked = await link(FILES);
    const ensure = (department: `org:${string}`) =>
      planOperation(linked, { op: "ensureDepartment", department, name: "Controlling" });
    // `departments/con/` cannot be checked out on Windows: git refuses the whole tree there.
    for (const id of ["con", "CON", "prn", "aux", "nul", "com1", "COM9", "lpt1", "Lpt9"]) {
      expect(ensure(`org:${id}`), id).toEqual({ reason: "invalid_id", params: { id } });
    }
    // Names that only start like one are ordinary ids.
    for (const id of ["controlling", "con_2", "com10", "aux_lager", "nullserie"]) {
      const plan = ensure(`org:${id}`);
      expect(isEditFailure(plan), id).toBe(false);
      expect((plan as WorkspaceEdit).creates.map((create) => create.file)).toEqual([
        `departments/${id}/${id}.c4v`,
      ]);
    }
  });

  test("a department that already has a device name as its id stays as it is", async () => {
    const files = { ...FILES, "departments/con/con.c4v": 'department con "Controlling" {}\n' };
    const linked = await link(files);
    // Declared: nothing to do, as for every declared department. Moving it is the Expert's job.
    expect(
      planOperation(linked, { op: "ensureDepartment", department: "org:con", name: "Controlling" }),
    ).toEqual(EMPTY);
  });

  test("refuses a department declared outside its folder", async () => {
    const elsewhere = { "departments/foo/x.c4v": 'department qs "QS" {}\n' };
    const refused = { reason: "not_department_owned", params: { element: "org:qs" } };
    const ensure = { op: "ensureDepartment", department: "org:qs", name: "QS" } as const;
    expect(await plan(elsewhere, ensure)).toEqual(refused);
    expect(await plan({ "catalog/org.c4v": 'department qs "QS" {}\n' }, ensure)).toEqual(refused);
    // Declared in the catalog, contributed in its folder: naming the contribution would also
    // declare it twice.
    const contributed = {
      "catalog/org.c4v": 'department qs "QS" {}\n',
      "departments/qs/rollen.c4v": 'department qs {\n  role pruefer "Prüfer/in"\n}\n',
    };
    expect(await plan(contributed, ensure)).toEqual(refused);
  });
});

describe("addRole", () => {
  test("uses the same-kind ID predecessor without reordering existing roles", async () => {
    const after = await edit(FILES, {
      op: "addRole",
      department: "org:einkauf",
      name: "Strategischer Einkauf",
    });
    expect(after[ROLLEN]).toContain(
      '  }\n  role strategischer_einkauf "Strategischer Einkauf"\n  role disponent "Disponent/in"',
    );
    expect(after[EINKAUF]).toBe(FILES[EINKAUF]);
  });

  test("writes description, count and one uses per purpose with reference texts", async () => {
    const result = await roundTrip(
      FILES,
      planned({
        op: "addRole",
        department: "org:einkauf",
        name: "Einkaufsleitung",
        id: "leitung",
        description: "Führt den Einkauf\nbeider Werke",
        count: 2,
        uses: [
          { target: "element:erp.einkauf" },
          { target: "element:einkauf.tabelle", purpose: "Bewertung" },
          { target: "element:dms" },
          { target: "element:dms" },
          { target: "element:cnc", purpose: "Bewertung" },
        ],
      }),
      { idempotent: false },
    );
    expect(result.files[ROLLEN]).toContain(
      [
        '  role leitung "Einkaufsleitung" {',
        '    description """',
        "      Führt den Einkauf",
        "      beider Werke",
        '      """',
        "    count 2",
        "    uses erp.einkauf, dms",
        '    uses tabelle, cnc "Bewertung"',
        "  }",
        '  role disponent "Disponent/in"',
      ].join("\n"),
    );
    const role = elementOf(result.linked, "role:einkauf.leitung");
    expect(role).toMatchObject({ name: "Einkaufsleitung", count: 2, department: "org:einkauf" });
    expect(role.uses).toEqual([
      { target: "element:erp.einkauf" },
      { target: "element:dms" },
      { target: "element:einkauf.tabelle", purpose: "Bewertung" },
      { target: "element:cnc", purpose: "Bewertung" },
    ]);
  });

  test("goes after the statements of a declaration without roles, before nested declarations", async () => {
    const files = { ...FILES, [ROLLEN]: 'department einkauf {\n  uses dms "Verträge"\n}\n' };
    const after = await edit(files, {
      op: "addRole",
      department: "org:einkauf",
      name: "Disposition",
      count: 3,
    });
    expect(after[EINKAUF]).toContain(
      '  description "Einkauf beider Werke"\n\n  role disposition "Disposition" {\n    count 3\n  }\n  // Schatten-IT\n',
    );
    const empty = { [EINKAUF]: 'department einkauf "Einkauf" {}\n' };
    expect(
      (await edit(empty, { op: "addRole", department: "org:einkauf", name: "Einkäufer" }))[EINKAUF],
    ).toBe('department einkauf "Einkauf" {\n  role einkaeufer "Einkäufer"\n}\n');
    const tabs = {
      [EINKAUF]: 'department einkauf "Einkauf" {\n\t// nur Prozesse\n\tprocess p "P" {}\n}\n',
    };
    expect(
      (await edit(tabs, { op: "addRole", department: "org:einkauf", name: "Einkäufer", count: 1 }))[
        EINKAUF
      ],
    ).toBe(
      'department einkauf "Einkauf" {\n\trole einkaeufer "Einkäufer" {\n\t\tcount 1\n\t}\n\t// nur Prozesse\n\tprocess p "P" {}\n}\n',
    );
  });

  test("suggests a free id: roles, locals and captured performer names are taken", async () => {
    const linked = await link(FILES);
    const idOf = (name: string) => {
      const result = planOperation(linked, { op: "addRole", department: "org:einkauf", name });
      if (isEditFailure(result)) throw new Error(result.reason);
      return /role (\w+)/.exec(result.files[0]?.edits[0]?.newText ?? "")?.[1];
    };
    expect(idOf("Einkäufer")).toBe("einkaeufer_2");
    expect(idOf("Tabelle")).toBe("tabelle_2");
    // `role lieferant` in a step names the actor today; a role `lieferant` would capture it.
    expect(idOf("Lieferant")).toBe("lieferant_2");
    expect(idOf("System")).toBe("system_2");
    expect(idOf("3D-Druck")).toBe("role_3d_druck");
  });

  test("refuses a taken or reserved id with a suggestion", async () => {
    const linked = await link(FILES);
    const add = (id: string) =>
      planOperation(linked, { op: "addRole", department: "org:einkauf", name: "X", id });
    expect(add("disponent")).toEqual({
      reason: "id_taken",
      params: { id: "disponent", suggestion: "disponent_2" },
    });
    expect(add("tabelle")).toMatchObject({ reason: "id_taken" });
    expect(add("count")).toEqual({
      reason: "invalid_id",
      params: { id: "count", suggestion: "count_2" },
    });
  });

  test("refuses usage targets of other kinds and unknown departments", async () => {
    const files = { ...FILES, "catalog/org.c4v": 'company mm "MM" {\n  site werk_a "Werk A"\n}\n' };
    const linked = await link(files);
    const add = (operation: Partial<Extract<EditOperation, { op: "addRole" }>>) =>
      planOperation(linked, { op: "addRole", department: "org:einkauf", name: "X", ...operation });
    for (const target of ["element:lieferant", "element:halle", "element:erp.app.api"] as const) {
      expect(add({ uses: [{ target }] }), target).toEqual({
        reason: "wrong_kind",
        params: { element: target },
      });
    }
    expect(add({ uses: [{ target: "element:nope" }] })).toEqual({
      reason: "not_found",
      params: { element: "element:nope" },
    });
    expect(add({ uses: [{ target: "element:erp.app" }] })).not.toHaveProperty("reason");
    expect(add({ department: "org:qs" })).toEqual({
      reason: "not_found",
      params: { element: "org:qs" },
    });
    expect(add({ department: "org:werk_a" })).toEqual({
      reason: "wrong_kind",
      params: { element: "org:werk_a" },
    });
  });
});

describe("updateRole", () => {
  test("changes the name and replaces the first count", async () => {
    const result = await roundTrip(
      FILES,
      planned({ op: "updateRole", role: "role:einkauf.einkaeufer", name: "Einkauf", count: 7 }),
    );
    expect(result.files[ROLLEN]).toContain('  role einkaeufer "Einkauf" {\n    count 7\n');
    expect(elementOf(result.linked, "role:einkauf.einkaeufer")).toMatchObject({
      name: "Einkauf",
      count: 7,
    });
  });

  test("inserts a missing count, expanding a brace-less role", async () => {
    const after = await edit(FILES, { op: "updateRole", role: "role:einkauf.disponent", count: 2 });
    expect(after[ROLLEN]).toContain('  role disponent "Disponent/in" {\n    count 2\n  }\n');
    const oneLine = { [EINKAUF]: 'department einkauf "Einkauf" {\n  role a "A" { uses x }\n}\n' };
    expect(
      (await edit(oneLine, { op: "updateRole", role: "role:einkauf.a", count: 1 }))[EINKAUF],
    ).toContain('role a "A" { uses x count 1 }');
  });

  test("null removes every count; the same values change nothing", async () => {
    const files = {
      [EINKAUF]:
        'department einkauf "Einkauf" {\n  role a "A" {\n    count 1 // eins\n    count 2\n  }\n}\n',
    };
    expect(
      (await edit(files, { op: "updateRole", role: "role:einkauf.a", count: null }))[EINKAUF],
    ).toBe('department einkauf "Einkauf" {\n  role a "A" {\n  }\n}\n');
    const oneLine = {
      [EINKAUF]:
        'department einkauf "Einkauf" {\n  role a "A" {\n    count 1 count 2\n    description "A"\n  }\n}\n',
    };
    expect(
      (await edit(oneLine, { op: "updateRole", role: "role:einkauf.a", count: null }))[EINKAUF],
    ).toBe('department einkauf "Einkauf" {\n  role a "A" {\n    description "A"\n  }\n}\n');
    expect(
      await plan(files, { op: "updateRole", role: "role:einkauf.a", name: "A", count: 1 }),
    ).toEqual(EMPTY);
    expect(
      await plan(FILES, { op: "updateRole", role: "role:einkauf.disponent", count: null }),
    ).toEqual(EMPTY);
  });

  test("fails with not_found for an undeclared role", async () => {
    expect(await plan(FILES, { op: "updateRole", role: "role:einkauf.nope", count: 1 })).toEqual({
      reason: "not_found",
      params: { element: "role:einkauf.nope" },
    });
  });
});

describe("addUsage", () => {
  test("appends to a statement without purpose, with the author's separator", async () => {
    const after = await edit(FILES, {
      op: "addUsage",
      by: "role:einkauf.einkaeufer",
      target: "element:crm",
    });
    expect(after[ROLLEN]).toContain("    uses erp.einkauf, dms, crm\n");
  });

  test("appends to the department's statement with the same purpose, in another file", async () => {
    const result = await roundTrip(
      FILES,
      planned({
        op: "addUsage",
        by: "org:einkauf",
        target: "element:einkauf.tabelle",
        purpose: "Verträge ablegen",
      }),
    );
    expect(result.files[ROLLEN]).toContain('  uses dms, tabelle "Verträge ablegen"\n');
    expect(usesOf(result.linked, "org:einkauf")).toEqual([
      { target: "element:dms", purpose: "Verträge ablegen" },
      { target: "element:einkauf.tabelle", purpose: "Verträge ablegen" },
    ]);
  });

  test("a new purpose is a new statement after the last uses", async () => {
    const after = await edit(FILES, {
      op: "addUsage",
      by: "org:einkauf",
      target: "element:crm",
      purpose: "Lieferanten pflegen",
    });
    expect(after[ROLLEN]).toContain(
      '  uses dms "Verträge ablegen"\n  uses crm "Lieferanten pflegen"\n}\n',
    );
  });

  test("without a uses, a new statement after the last statement; a brace-less role is expanded", async () => {
    const files = {
      ...FILES,
      [ROLLEN]: 'department einkauf {\n  role disponent "Disponent/in"\n}\n',
    };
    const department = await edit(files, {
      op: "addUsage",
      by: "org:einkauf",
      target: "element:dms",
    });
    expect(department[EINKAUF]).toContain('  description "Einkauf beider Werke"\n  uses dms\n\n');
    const role = await edit(files, {
      op: "addUsage",
      by: "role:einkauf.disponent",
      target: "element:erp.app",
      purpose: "Planung",
    });
    expect(role[ROLLEN]).toContain(
      '  role disponent "Disponent/in" {\n    uses erp.app "Planung"\n  }\n',
    );
  });

  test("is idempotent: no edit when the target is used already", async () => {
    const linked = await link(FILES);
    const add = (
      by: "org:einkauf" | "role:einkauf.einkaeufer",
      target: ElementKey,
      purpose?: string,
    ) =>
      planOperation(linked, {
        op: "addUsage",
        by,
        target: target as `element:${string}`,
        ...(purpose === undefined ? {} : { purpose }),
      });
    expect(add("role:einkauf.einkaeufer", "element:dms")).toEqual(EMPTY);
    expect(add("org:einkauf", "element:dms")).toEqual(EMPTY);
    expect(add("org:einkauf", "element:dms", "Verträge ablegen")).toEqual(EMPTY);
  });

  test("a purpose for a usage without one: set on its statement, or the target moves", async () => {
    const single = { ...FILES, [ROLLEN]: "department einkauf {\n  uses dms // Ablage\n}\n" };
    expect(
      (
        await edit(single, {
          op: "addUsage",
          by: "org:einkauf",
          target: "element:dms",
          purpose: "Ablage",
        })
      )[ROLLEN],
    ).toBe('department einkauf {\n  uses dms "Ablage" // Ablage\n}\n');
    const result = await roundTrip(
      FILES,
      planned({
        op: "addUsage",
        by: "role:einkauf.einkaeufer",
        target: "element:dms",
        purpose: "Ablage",
      }),
    );
    expect(result.files[ROLLEN]).toContain('    uses erp.einkauf\n    uses dms "Ablage"\n  }\n');
    expect(usesOf(result.linked, "role:einkauf.einkaeufer")).toEqual([
      { target: "element:erp.einkauf" },
      { target: "element:dms", purpose: "Ablage" },
    ]);
  });

  test("refuses other kinds, shadowed targets and holders that are no department or role", async () => {
    const files = {
      ...FILES,
      "catalog/org.c4v": 'company mm "MM" {\n  site werk_a "Werk A"\n}\n',
      "departments/vertrieb/vertrieb.c4v":
        'department vertrieb "Vertrieb" {\n  local system dms "Eigenes DMS" {}\n}\n',
    };
    const linked = await link(files);
    const add = (by: `org:${string}` | `role:${string}`, target: `element:${string}`) =>
      planOperation(linked, { op: "addUsage", by, target });
    expect(add("org:einkauf", "element:lieferant")).toEqual({
      reason: "wrong_kind",
      params: { element: "element:lieferant" },
    });
    expect(add("org:vertrieb", "element:dms")).toEqual({
      reason: "shadowed_reference",
      params: { element: "element:dms" },
    });
    expect(add("org:vertrieb", "element:vertrieb.dms")).not.toHaveProperty("reason");
    expect(add("org:werk_a", "element:dms")).toEqual({
      reason: "wrong_kind",
      params: { element: "org:werk_a" },
    });
    expect(add("role:einkauf.nope", "element:dms")).toEqual({
      reason: "not_found",
      params: { element: "role:einkauf.nope" },
    });
    expect(add("org:einkauf", "element:nope")).toEqual({
      reason: "not_found",
      params: { element: "element:nope" },
    });
  });
});

describe("removeUsage", () => {
  test("removes the item with its separator, or the statement with its only item", async () => {
    const role = await edit(FILES, {
      op: "removeUsage",
      by: "role:einkauf.einkaeufer",
      target: "element:dms",
    });
    expect(role[ROLLEN]).toContain("    count 6\n    uses erp.einkauf\n  }\n");
    const department = await edit(FILES, {
      op: "removeUsage",
      by: "org:einkauf",
      target: "element:dms",
    });
    expect(department[ROLLEN]).toBe(
      'department einkauf {\n  role einkaeufer "Einkäufer/in" {\n    count 6\n    uses erp.einkauf, dms\n  }\n  role disponent "Disponent/in"\n\n}\n',
    );
  });

  test("removes every occurrence in every file of the department, not from its roles", async () => {
    const files = {
      ...FILES,
      [EINKAUF]: FILES[EINKAUF]?.replace(
        '  description "Einkauf beider Werke"\n',
        '  description "Einkauf beider Werke"\n  uses dms, crm, dms // doppelt\n  uses crm\n',
      ) as string,
    };
    const result = await roundTrip(
      files,
      planned({ op: "removeUsage", by: "org:einkauf", target: "element:dms" }),
      { idempotent: false },
    );
    expect(result.files[EINKAUF]).toContain("  uses crm // doppelt\n  uses crm\n");
    expect(result.files[ROLLEN]).not.toContain('uses dms "Verträge ablegen"');
    expect(usesOf(result.linked, "org:einkauf")).toEqual([
      { target: "element:crm" },
      { target: "element:crm" },
    ]);
    expect(usesOf(result.linked, "role:einkauf.einkaeufer")).toContainEqual({
      target: "element:dms",
    });
    expect(
      planOperation(result.linked, { op: "removeUsage", by: "org:einkauf", target: "element:dms" }),
    ).toEqual({
      reason: "not_found",
      params: { element: "org:einkauf", target: "element:dms" },
    });
  });

  test("removes an unresolved target by its dangling key", async () => {
    const files = {
      [EINKAUF]: 'department einkauf "Einkauf" {\n  uses dms, dmss\n}\n',
      [SYSTEMS]: FILES[SYSTEMS] ?? "",
    };
    const after = await edit(files, {
      op: "removeUsage",
      by: "org:einkauf",
      target: "element:dmss",
    });
    expect(after[EINKAUF]).toBe('department einkauf "Einkauf" {\n  uses dms\n}\n');
    expect((await link(after)).diagnostics).toEqual([]);
  });
});

describe("removeDeclaration", () => {
  test("removes a role with its comments and one adjacent blank line", async () => {
    const files = {
      ...FILES,
      [ROLLEN]: [
        "department einkauf {",
        '  role einkaeufer "Einkäufer/in"',
        "",
        "  // Disposition",
        "  // beider Werke",
        '  role disponent "Disponent/in" { // alt',
        "    count 2",
        "  }",
        "",
        '  uses dms "Verträge ablegen"',
        "}",
        "",
      ].join("\n"),
    };
    const after = await edit(files, { op: "removeDeclaration", element: "role:einkauf.disponent" });
    expect(after[ROLLEN]).toBe(
      'department einkauf {\n  role einkaeufer "Einkäufer/in"\n\n  uses dms "Verträge ablegen"\n}\n',
    );
  });

  test("takes no blank line from between code; one after { and before }", async () => {
    const at = (text: string) => ({ ...FILES, [ROLLEN]: text });
    const remove = async (text: string, element: `role:${string}`) =>
      (await edit(at(text), { op: "removeDeclaration", element }))[ROLLEN];
    expect(
      await remove(
        'department einkauf {\n  role a "A"\n  role b "B"\n  role c "C"\n}\n',
        "role:einkauf.b",
      ),
    ).toBe('department einkauf {\n  role a "A"\n  role c "C"\n}\n');
    expect(
      await remove('department einkauf {\n\n  role a "A"\n\n  role b "B"\n}\n', "role:einkauf.a"),
    ).toBe('department einkauf {\n\n  role b "B"\n}\n');
    expect(
      await remove('department einkauf {\n  role a "A"\n\n  role b "B"\n}\n', "role:einkauf.a"),
    ).toBe('department einkauf {\n  role b "B"\n}\n');
    expect(
      await remove('department einkauf {\n  role a "A"\n\n  role b "B"\n}\n', "role:einkauf.b"),
    ).toBe('department einkauf {\n  role a "A"\n}\n');
    expect(await remove('department einkauf { role a "A" role b "B" }\n', "role:einkauf.a")).toBe(
      'department einkauf { role b "B" }\n',
    );
  });

  test("removes a local declaration with its parts from its local keyword", async () => {
    const files = {
      ...FILES,
      [EINKAUF]: FILES[EINKAUF]?.replace(
        "    category spreadsheet\n",
        '    category spreadsheet\n    module blatt "Blatt"\n',
      ) as string,
    };
    const after = await edit(files, {
      op: "removeDeclaration",
      element: "element:einkauf.tabelle",
    });
    expect(after[EINKAUF]).toContain('  description "Einkauf beider Werke"\n\n  process p2p');
    expect(after[EINKAUF]).not.toContain("Schatten-IT");
  });

  test("leaves references alone, so they break and the gate blocks the removal", async () => {
    const linked = await link(FILES);
    const result = planOperation(linked, {
      op: "removeDeclaration",
      element: "role:einkauf.einkaeufer",
    });
    if (isEditFailure(result)) throw new Error(result.reason);
    expect(result.files.map(({ file }) => file)).toEqual([ROLLEN]);
    const after = await linkWorkspace([...applyWorkspaceEdit(Object.entries(FILES), result)]);
    expect(after.diagnostics.map(({ code, source }) => `${code} ${source.file}`)).toEqual([
      `C4V-REF-001 ${EINKAUF}`,
    ]);
    expect(
      planOperation(after, { op: "removeDeclaration", element: "role:einkauf.einkaeufer" }),
    ).toEqual({
      reason: "not_found",
      params: { element: "role:einkauf.einkaeufer" },
    });
  });

  test("removes every copy of a duplicated role", async () => {
    const files = {
      [EINKAUF]: 'department einkauf "Einkauf" {\n  role a "A"\n\n  role a "A2"\n  role b "B"\n}\n',
    };
    expect(
      (await edit(files, { op: "removeDeclaration", element: "role:einkauf.a" }))[EINKAUF],
    ).toBe('department einkauf "Einkauf" {\n  role b "B"\n}\n');
    const oneLine = {
      [EINKAUF]: 'department einkauf "Einkauf" {\n  role a "A" role a "A2"\n  role b "B"\n}\n',
    };
    expect(
      (await edit(oneLine, { op: "removeDeclaration", element: "role:einkauf.a" }))[EINKAUF],
    ).toBe('department einkauf "Einkauf" {\n  role b "B"\n}\n');
  });

  test("refuses catalog elements, parts, processes and the department", async () => {
    const files = {
      ...FILES,
      [EINKAUF]: FILES[EINKAUF]?.replace(
        "    category spreadsheet\n",
        '    category spreadsheet\n    module blatt "Blatt"\n',
      ) as string,
    };
    const linked = await link(files);
    const remove = (element: string) =>
      planOperation(linked, { op: "removeDeclaration", element } as EditOperation);
    expect(remove("element:erp")).toEqual({
      reason: "not_department_owned",
      params: { element: "element:erp" },
    });
    expect(remove("element:erp.einkauf")).toMatchObject({ reason: "not_department_owned" });
    expect(remove("element:einkauf.tabelle.blatt")).toMatchObject({ reason: "wrong_kind" });
    expect(remove("process:p2p")).toMatchObject({ reason: "wrong_kind" });
    expect(remove("org:einkauf")).toMatchObject({ reason: "wrong_kind" });
    expect(remove("role:einkauf.nope")).toMatchObject({ reason: "not_found" });
  });
});

describe("a department file with a syntax error", () => {
  test("is not edited by any department operation", async () => {
    const files = { ...FILES, [ROLLEN]: `${FILES[ROLLEN]}department einkauf { role }\n` };
    const linked = await link(files);
    const operations: EditOperation[] = [
      { op: "addRole", department: "org:einkauf", name: "Neu" },
      { op: "updateRole", role: "role:einkauf.einkaeufer", count: 1 },
      { op: "addUsage", by: "role:einkauf.einkaeufer", target: "element:crm" },
      { op: "removeUsage", by: "org:einkauf", target: "element:dms" },
      { op: "removeDeclaration", element: "role:einkauf.disponent" },
    ];
    for (const operation of operations) {
      expect(planOperation(linked, operation), operation.op).toEqual({
        reason: "file_has_errors",
        params: { file: ROLLEN },
      });
    }
  });
});

describe("examples/muster-fertigung: department operations", () => {
  const workspace = new URL("../../../examples/muster-fertigung/", import.meta.url);
  const sources: Record<string, string> = Object.fromEntries(
    readdirSync(workspace, { recursive: true, encoding: "utf8" })
      .map((name) => name.replaceAll("\\", "/"))
      .filter((name) => name.endsWith(".c4v"))
      .sort()
      .map((name) => [name, readFileSync(new URL(name, workspace), "utf8")]),
  );
  // Linked in `beforeAll`: a link at collection time would fail the whole file, outside
  // every test and hook timeout.
  let example: LinkedWorkspace;
  let departments: `org:${string}`[] = [];
  let roles: `role:${string}`[] = [];
  beforeAll(async () => {
    example = await linkWorkspace(Object.entries(sources));
    const elements = buildPartialModels(example).flatMap((partial) => partial.elements);
    departments = elements
      .filter((element) => element.kind === "department")
      .map((element) => element.key as `org:${string}`);
    roles = elements
      .filter((element) => element.kind === "role")
      .map((element) => element.key as `role:${string}`);
  });

  test("has departments and roles to edit", () => {
    expect(departments.length).toBeGreaterThanOrEqual(7);
    expect(roles.length).toBeGreaterThanOrEqual(8);
  });

  test("every role: updateRole; every department: addRole with a usage", async () => {
    const operations: EditOperation[] = [];
    for (const role of roles) {
      operations.push({ op: "updateRole", role, name: "Umbenannt", count: 99 });
    }
    for (const department of departments) {
      operations.push({
        op: "addRole",
        department,
        name: "Neue Rolle",
        count: 1,
        uses: [{ target: "element:dms", purpose: "Ablage" }],
      });
    }
    // Each operation edits its own place, so their plans can be joined.
    const result = await roundTrip(sources, planned(...operations), {
      idempotent: false,
      linked: example,
    });
    for (const role of roles) {
      expect(elementOf(result.linked, role), role).toMatchObject({ name: "Umbenannt", count: 99 });
    }
    for (const department of departments) {
      expect(elementOf(result.linked, `role:${department.slice(4)}.neue_rolle`)).toMatchObject({
        count: 1,
        uses: [{ target: "element:dms", purpose: "Ablage" }],
      });
    }
  });

  // Per department file (with the catalog): every holder in it loses its first usage, then gets
  // it back. Holders edit different statements, so their plans can be joined.
  const catalog = Object.fromEntries(
    Object.entries(sources).filter(([file]) => file.startsWith("catalog/")),
  );
  const departmentFiles = Object.keys(sources).filter((file) => file.startsWith("departments/"));

  test.each(departmentFiles)("%s: removeUsage and addUsage of every holder", async (file) => {
    const files = { ...catalog, [file]: sources[file] ?? "" };
    const holders = [...departments, ...roles].filter((key) => {
      const department = key.startsWith("org:") ? key.slice(4) : key.slice(5).split(".")[0];
      return file.startsWith(`departments/${department}/`);
    });
    const first = holders.flatMap((by) => {
      const [usage] = usesOf(example, by);
      return usage === undefined ? [] : [{ by, usage }];
    });
    if (first.length === 0) return;
    const removed = await roundTrip(
      files,
      planned(
        ...first.map(({ by, usage }) => ({ op: "removeUsage", by, target: usage.target }) as const),
      ),
      { idempotent: false },
    );
    const restored = await roundTrip(
      removed.files,
      planned(...first.map(({ by, usage }) => ({ op: "addUsage", by, ...usage }) as const)),
    );
    const sorted = (usages: readonly Usage[]) =>
      usages.map((usage) => JSON.stringify(usage)).sort();
    for (const { by, usage } of first) {
      expect(usesOf(removed.linked, by), by).not.toContainEqual(usage);
      expect(sorted(usesOf(restored.linked, by)), by).toEqual(sorted(usesOf(example, by)));
    }
  });
});
