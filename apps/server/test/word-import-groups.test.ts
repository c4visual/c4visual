import type { WordImportRow } from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import type { InterviewOperation } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { groupsOf, joinedBy, partsOf } from "../src/word-imports/groups.ts";

// Which files of a Word import share a proposal (`word-imports/groups.ts`): git merges two changes only when a line lies
// between them that neither changes. The layouts are the ones a fuzz against real git found (#564).

const DEPARTMENT = "departments/a/a.c4v";
const CATALOG = "catalog/s.c4v";

async function base(files: Readonly<Record<string, string>>, rewritten: readonly string[] = []) {
  const all = new Map([
    ["c4visual.json", '{ "dslVersion": "0" }\n'],
    ["catalog/organization.c4v", 'company m "M" {\n}\n'],
    ...Object.entries(files),
  ]);
  const result = await compile(all);
  expect(result.diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
  return { compiled: { files: all, result }, rewritten: new Set(rewritten) };
}

const current = (...operations: InterviewOperation[]) => ({ operations, isCurrent: true });
const added = (process?: string): WordImportRow => ({
  file: `new ${process}`,
  name: "Neu",
  kind: "work_instruction",
  department: "org:a",
  ...(process === undefined ? {} : { process: `process:${process}` }),
});
const replaced = (id: string): WordImportRow => ({
  file: `old ${id}`,
  replace: `document:a.${id}`,
});
const guide = (system?: string): WordImportRow => ({
  file: `guide ${system}`,
  name: "Neu",
  kind: "system_guide",
  ...(system === undefined ? {} : { system: `element:${system}` }),
});

const LONG = (id: string, process: string) =>
  `document ${id} "${id}" {\n    kind work_instruction\n    url "https://a.example"\n    describes ${process}\n  }`;
const SHORT = (id: string, process: string) =>
  `document ${id} "${id}" { kind work_instruction url "https://a.example" describes ${process} }`;

describe("the proposals of a department", () => {
  test.each([
    [
      "an ordinary layout: each on its own",
      `department a "A" {\n  process p "P" {\n  }\n\n  ${LONG("x", "q")}\n\n  process q "Q" {\n  }\n}\n`,
      [added("p"), replaced("x"), added()],
      3,
    ],
    [
      "one line directly below a process",
      `department a "A" {\n  process p "P" {\n  }\n  ${SHORT("x", "q")}\n\n  process q "Q" {\n  }\n}\n`,
      [added("p"), replaced("x")],
      1,
    ],
    [
      "one line below a blank line: git sees the new block behind it",
      `department a "A" {\n  process p "P" {\n  }\n\n  ${SHORT("x", "q")}\n\n  process q "Q" {\n  }\n}\n`,
      [added("p"), replaced("x")],
      1,
    ],
    [
      "one line below the other",
      `department a "A" {\n  process p "P" {\n  }\n\n  process q "Q" {\n  }\n\n  role r "R"\n  ${SHORT("x", "p")}\n  ${SHORT("y", "q")}\n}\n`,
      [replaced("x"), replaced("y")],
      1,
    ],
    [
      "two processes on one line",
      `department a "A" {\n  process p "P" { }\n  process q "Q" { } process r "R" { }\n}\n`,
      [added("p"), added("q")],
      1,
    ],
    [
      "the first declaration on the line of the brace",
      `department a "A" { process p "P" { }\n}\n`,
      [added("p"), added()],
      1,
    ],
    [
      "the block that carries the name is not the first",
      `department a {\n  role r "R"\n}\ndepartment a "A" {\n  ${SHORT("x", "p")}\n  role s "S"\n\n  process p "P" {\n  }\n}\n`,
      [added(), replaced("x")],
      1,
    ],
  ])("%s", async (_, text, rows, expected) => {
    expect(groupsOf(rows, await base({ [DEPARTMENT]: text }))).toHaveLength(expected);
  });

  test("a file with Windows line endings is written anew by each: one proposal", async () => {
    const text = `department a "A" {\n  process p "P" {\n  }\n\n  process q "Q" {\n  }\n}\n`;
    const rows = [added("p"), added("q")];
    expect(groupsOf(rows, await base({ [DEPARTMENT]: text }))).toHaveLength(2);
    const [one, ...others] = groupsOf(rows, await base({ [DEPARTMENT]: text }, [DEPARTMENT]));
    expect([one?.about, others]).toEqual(["org:a", []]);
  });
});

test("systems: apart, unless the file ends with one on its last line", async () => {
  const rows = [guide("x"), guide("y")];
  const text = 'system x "X" {\n  category erp\n}\nsystem y "Y" { category mes }';
  expect(groupsOf(rows, await base({ [CATALOG]: `${text}\n` }))).toHaveLength(2);
  const joined = groupsOf(rows, await base({ [CATALOG]: text }));
  expect(joined.map(({ about }) => about)).toEqual([undefined]);
});

test("what is gone meanwhile takes no other file along", async () => {
  const groups = groupsOf(
    [added("weg"), guide(), guide("weg")],
    await base({ [CATALOG]: 'system x "X" {\n  category erp\n}\n' }),
  );
  expect(groups.map(({ rows }) => rows.length)).toEqual([1, 1, 1]);
});

test("a later group belongs to the proposal that writes to its place already", async () => {
  const text = `department a "A" {\n  process p "P" {\n  }\n\n  process q "Q" {\n  }\n}\n`;
  const on = await base({ [DEPARTMENT]: text });
  const [group] = groupsOf([added("p")], on);
  if (group === undefined) throw new Error("no group");
  const operation = (process: string) =>
    ({
      op: "addDocument",
      department: "org:a",
      name: "Vorher",
      kind: "work_instruction",
      url: "https://a.example",
      describes: [{ target: `process:${process}` }],
    }) as const;
  expect(joinedBy(group, [current(operation("p"))], on)).toBe(0);
  expect(joinedBy(group, [current(operation("q"))], on)).toBe(undefined);
  expect(joinedBy(group, [current({ op: "addRole", department: "org:a", name: "R" })], on)).toBe(
    undefined,
  );
});

test("a corrected text belongs to the proposal that replaces the same one (#603)", async () => {
  const own = (id: string, process: string) =>
    `  document ${id} "${id}" {\n    kind work_instruction\n    file "${id}.md"\n    describes ${process}\n  }\n`;
  const processes = ["p", "q"].map((id) => `  process ${id} "${id}" {\n  }\n\n`).join("");
  const at = async (about: string) =>
    base({
      [DEPARTMENT]: `department a "A" {\n${processes}${own("x", about)}\n${own("y", "q")}}\n`,
      "departments/a/x.md": "x\n",
      "departments/a/y.md": "y\n",
    });
  const replaces = (id: string) =>
    ({
      op: "setDocumentField",
      document: `document:a.${id}`,
      file: `departments/a/${id}.md`,
    }) as const;
  const on = await at("p");
  const [group] = groupsOf([replaced("x")], on);
  if (group === undefined) throw new Error("no group");
  expect(joinedBy(group, [current(replaces("x"))], on)).toBe(0);
  expect(joinedBy(group, [current(replaces("y"))], on)).toBe(undefined);
  // A document that is gone says nothing about what its proposal is about.
  expect(joinedBy({ about: undefined, rows: [guide()] }, [current(replaces("weg"))], on)).toBe(
    undefined,
  );
  // Two texts of one process go together, as when they are sent at once.
  expect(joinedBy(group, [current(replaces("y"))], await at("q"))).toBe(0);
});

test("texts that two open proposals replace go to theirs, also when their places touch (#603)", async () => {
  const text = `department a "A" {\n  process p "P" {\n  }\n\n  process q "Q" {\n  }\n\n  role r "R"\n  ${SHORT("x", "p")}\n  ${SHORT("y", "q")}\n  ${SHORT("z", "q")}\n}\n`;
  const on = await base({ [DEPARTMENT]: text });
  const replaces = (id: string) =>
    ({
      op: "setDocumentField",
      document: `document:a.${id}`,
      file: `departments/a/${id}.md`,
    }) as const;
  const [group, ...others] = groupsOf([replaced("x"), replaced("y"), replaced("z")], on);
  if (group === undefined) throw new Error("no group");
  expect(others).toEqual([]);
  const open = [current(replaces("x")), current(replaces("y"))];
  const parts = partsOf(group, open, on);
  expect(parts.map(({ rows }) => rows)).toEqual([[replaced("x")], [replaced("y"), replaced("z")]]);
  expect(parts.map((part) => joinedBy(part, open, on))).toEqual([0, 1]);
  expect(partsOf(group, open.slice(1), on)).toEqual([group]);
  // The place comes before what it is about: beside the one it could not be merged.
  const added: WordImportRow = {
    file: "neu",
    name: "N",
    kind: "work_instruction",
    department: "org:a",
    process: "process:q",
  };
  const [q] = groupsOf([added], on);
  const about = {
    op: "setDocumentField",
    document: "document:a.z",
    file: "departments/a/z.md",
  } as const;
  const beside = {
    op: "addDocument",
    department: "org:a",
    name: "B",
    kind: "work_instruction",
    url: "https://a.example",
    describes: [{ target: "process:q" }],
  } as const;
  expect(q && joinedBy(q, [current(about), current(beside)], on)).toBe(1);
  // One that is behind takes only what must go there.
  const behind = { ...current(about), isCurrent: false };
  expect(q && joinedBy(q, [current(about)], on)).toBe(0);
  expect(q && joinedBy(q, [behind], on)).toBeUndefined();
  expect(joinedBy({ about: undefined, rows: [replaced("z")] }, [behind], on)).toBe(0);
});
