import type { WordImportRow } from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import { describe, expect, test } from "vitest";
import { groupsOf, writesBeside } from "../src/word-imports/groups.ts";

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
  expect(writesBeside(group, [operation("p")], on)).toBe(true);
  expect(writesBeside(group, [operation("q")], on)).toBe(false);
  expect(writesBeside(group, [{ op: "addRole", department: "org:a", name: "R" }], on)).toBe(false);
});
