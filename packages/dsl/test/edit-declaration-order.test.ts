import type { EditOperation } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { isEditFailure, type LinkedWorkspace, linkWorkspace, planOperation } from "../src/index.js";
import { roundTrip } from "./edit-helpers.js";

const PATH = "departments/d/d.c4v";
const CATALOG = 'system erp "ERP" {}\nsystem crm "CRM" {}\n';
const kinds = ["role", "system", "interface", "process"] as const;
type Kind = (typeof kinds)[number];
function declaration(kind: Kind, id: string) {
  return kind === "role"
    ? `role ${id} "${id}"`
    : kind === "system"
      ? `local system ${id} "${id}" {}`
      : kind === "interface"
        ? `local interface ${id} erp -> crm "${id}"`
        : `process ${id} "${id}" {}`;
}
function operation(kind: Kind, id: string): EditOperation {
  const common = { department: "org:d" as const, id, name: id };
  return kind === "role"
    ? { op: "addRole", ...common }
    : kind === "system"
      ? { op: "addLocalSystem", ...common }
      : kind === "interface"
        ? { op: "addLocalInterface", ...common, source: "element:erp", target: "element:crm" }
        : { op: "addProcess", ...common };
}
function filesOf(text: string, more: Readonly<Record<string, string>> = {}) {
  return { "catalog/systems.c4v": CATALOG, [PATH]: text, ...more };
}
/** Round-trips `op` on the department `text`; `linked` is the link of those files when known. */
async function run(
  text: string,
  op: EditOperation,
  more: Readonly<Record<string, string>> = {},
  linked?: LinkedWorkspace,
) {
  return roundTrip(
    filesOf(text, more),
    (workspace) => {
      const edit = planOperation(workspace, op);
      if (isEditFailure(edit)) throw Error(JSON.stringify(edit));
      return edit;
    },
    { idempotent: false, ...(linked === undefined ? {} : { linked }) },
  );
}
function body(lines: readonly string[]) {
  return `// before\ndepartment d "D" {\n${lines.map((line) => `  ${line}`).join("\n")}\n} // after\n`;
}

for (const kind of kinds) {
  describe(`${kind} declarations`, () => {
    const prefix = kind[0] as string;
    const first = declaration(kind, `${prefix}_b`);
    const last = declaration(kind, `${prefix}_y`);
    const text = body([first, "// stays with y", last]);
    // The three letters share their input: it is linked once, in `beforeAll`, where the cold start
    // is paid.
    let linked: LinkedWorkspace;
    beforeAll(async () => {
      linked = await linkWorkspace(Object.entries(filesOf(text)));
    });

    test.each(["a", "m", "z"])(
      `${kind} declaration %s chooses its code-unit ID neighbour`,
      async (letter) => {
        const added = declaration(kind, `${prefix}_${letter}`);
        const result = await run(text, operation(kind, `${prefix}_${letter}`), {}, linked);
        const actual = result.files[PATH] ?? "";
        expect(actual).toContain(`// stays with y\n  ${last}`);
        expect(actual.indexOf(added) < actual.indexOf(first)).toBe(letter === "a");
        expect(actual.indexOf(added) > actual.indexOf(last)).toBe(letter === "z");
        expect(actual.startsWith('// before\ndepartment d "D" {\n')).toBe(true);
        expect(actual.endsWith("\n} // after\n")).toBe(true);
      },
    );
  });
}

const full = [
  declaration("role", "r_m"),
  'uses erp "Keep purpose"',
  declaration("system", "s_m"),
  declaration("interface", "i_m"),
  declaration("process", "p_m"),
];
test.each(kinds)(
  "missing %s kind follows roles/uses/systems/interfaces/processes precedence",
  async (kind) => {
    const excluded = declaration(kind, `${kind[0]}_m`);
    const text = body(['description "Keep"', ...full.filter((line) => line !== excluded)]);
    const added = declaration(kind, `${kind[0]}_new`);
    const actual = (await run(text, operation(kind, `${kind[0]}_new`))).files[PATH] ?? "";
    const preceding = {
      role: 'description "Keep"',
      system: 'uses erp "Keep purpose"',
      interface: declaration("system", "s_m"),
      process: declaration("interface", "i_m"),
    }[kind];
    const following = {
      role: 'uses erp "Keep purpose"',
      system: declaration("interface", "i_m"),
      interface: declaration("process", "p_m"),
      process: undefined,
    }[kind];
    expect(actual.indexOf(added)).toBeGreaterThan(actual.indexOf(preceding));
    if (following !== undefined)
      expect(actual.indexOf(added)).toBeLessThan(actual.indexOf(following));
  },
);

test("skips absent predecessor kinds and never takes a role's nested uses as a department anchor", async () => {
  const role = 'role r_m "Role" { uses erp }';
  const process = declaration("process", "p_m");
  const actual =
    (await run(body([role, process]), operation("interface", "i_new"))).files[PATH] ?? "";
  expect(actual).toContain(role);
  expect(actual.indexOf("local interface i_new")).toBeGreaterThan(actual.indexOf(role));
  expect(actual.indexOf("local interface i_new")).toBeLessThan(actual.indexOf(process));
});

test("does not sort or rewrite existing unsorted author declarations", async () => {
  const z = 'role r_z "Last ID" { count 7 /* keep */ }';
  const a = 'role r_a "First ID"';
  const actual = (await run(body([z, a]), operation("role", "r_m"))).files[PATH] ?? "";
  expect(actual).toContain(z);
  expect(actual.indexOf(z)).toBeLessThan(actual.indexOf(a));
  expect(actual.indexOf(a)).toBeLessThan(actual.indexOf("role r_m"));
});

test("same-kind ID neighbour chooses the correct contribution independently of file order", async () => {
  const named = body(['description "Keep"']);
  const early = 'department d {\n  role r_z "Z"\n}\n';
  const late = 'department d {\n  role r_a "A"\n}\n';
  const result = await run(named, operation("role", "r_m"), {
    "departments/d/a.c4v": early,
    "departments/d/z.c4v": late,
  });
  expect(result.edit.files.map(({ file }) => file)).toEqual(["departments/d/z.c4v"]);
  expect(result.files[PATH]).toBe(named);
  expect(result.files["departments/d/a.c4v"]).toBe(early);
  expect(result.files["departments/d/z.c4v"]).toContain('role r_a "A"\n  role r_m "r_m"');
});

test("compact CRLF/tabs/comments and sequential descending additions preserve old text", async () => {
  const suffix = " // tail\r\ndepartment d {\r\n\tuses crm\r\n}\r\n";
  let files = (await run(`department d "D" { /* keep */ }${suffix}`, operation("role", "r_z")))
    .files;
  for (const id of ["r_m", "r_a"]) {
    const result = await roundTrip(
      files,
      (linked) => {
        const edit = planOperation(linked, operation("role", id));
        if (isEditFailure(edit)) throw Error(JSON.stringify(edit));
        return edit;
      },
      { idempotent: false },
    );
    files = result.files;
  }
  const actual = files[PATH] ?? "";
  expect(actual).toContain("/* keep */");
  expect(actual.endsWith(`\r\n}${suffix}`)).toBe(true);
  expect(actual.indexOf("role r_a")).toBeLessThan(actual.indexOf("role r_m"));
  expect(actual.indexOf("role r_m")).toBeLessThan(actual.indexOf("role r_z"));
  expect(actual.replaceAll("\r\n", "")).not.toMatch(/[\r\n]/);
});
