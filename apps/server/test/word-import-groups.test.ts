import type { WordImportRow } from "@c4visual/api-contract";
import { applyOperations, compile } from "@c4visual/engine";
import type { InterviewOperation } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { type Group, groupsOf, joinedBy, partsOf } from "../src/word-imports/groups.ts";
import { useSeededRepository, writeCommits } from "./git-seed.ts";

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

describe("random layouts, merged by git as the app merges proposals, both ways round", () => {
  const LAYOUTS = 60;
  const empty = useSeededRepository([]);

  /** A fixed pseudo-random sequence (no fuzzing: the same layouts every run). */
  function sequence(seed: number) {
    let state = seed;
    const below = (limit: number) => {
      state = (state * 1103515245 + 12345) % 2147483648;
      // The low bits of such a sequence repeat soon.
      return Math.floor((state / 2147483648) * limit);
    };
    const pick = <T>(items: readonly T[]) => items[below(items.length)] as T;
    const shuffled = <T>(items: readonly T[]) => {
      const left = [...items];
      return items.map(() => left.splice(below(left.length), 1)[0] as T);
    };
    return { below, pick, shuffled };
  }

  type Tree = Map<string, string>;

  interface Layout {
    readonly file: string;
    readonly text: string;
    readonly rows: readonly WordImportRow[];
  }

  /** The declarations below each other, beside each other, or with blank lines or a comment between. */
  function joined(pieces: readonly string[], { pick }: ReturnType<typeof sequence>): string {
    return pieces.reduce(
      (text, piece) =>
        `${text}${pick(["\n  ", "\n  ", "\n\n  ", "\n\n  ", "\n\n\n  ", " ", " // Notiz\n  ", "\n  // Notiz\n  "])}${piece}`,
    );
  }

  /** The department or the systems of one file: what stands in it, and which Word files are brought in for it. */
  function layoutOf(index: number): Layout {
    const random = sequence(index + 1);
    const { below, pick, shuffled } = random;
    const inCatalog = index % 3 === 2;
    const own = `l${index}`;
    const targets = Array.from({ length: 2 + below(3) }, (_, at) => `${own}_t${at}`);
    const documents = Array.from({ length: below(4) }, (_, at) => `${own}_d${at}`);
    const department = inCatalog ? {} : { department: `org:${own}` as const };
    const kind = inCatalog ? ("system_guide" as const) : ("work_instruction" as const);
    const block = (head: string, lines: readonly string[]) =>
      pick([
        `${head} {\n    ${lines.join("\n    ")}\n  }`,
        `${head} { ${lines.join(" ")} }`,
        `${head} { ${lines.join("\n    ")} }`,
      ]);
    const pieces = [
      ...targets.map((id) =>
        inCatalog
          ? block(`system ${id} "S"`, ["category erp"])
          : block(`process ${id} "P"`, ['description "Ablauf"']),
      ),
      ...documents.map((id) =>
        block(`document ${id} "D"`, [
          `kind ${kind}`,
          'url "https://a.example"',
          `describes ${pick(targets)}`,
        ]),
      ),
      ...(inCatalog ? [] : Array.from({ length: below(3) }, (_, at) => `role ${own}_r${at} "R"`)),
    ];
    const parts = joined(shuffled(pieces), random);
    const end = pick(["\n", "\n", ""]);
    const rows: WordImportRow[] = [
      ...targets
        .filter(() => below(3) > 0)
        .map((id) => ({
          file: `${id}_neu`,
          name: "N",
          kind,
          ...department,
          ...(inCatalog
            ? { system: `element:${id}` as const }
            : { process: `process:${id}` as const }),
        })),
      ...documents
        .filter(() => below(3) > 0)
        .map((id) => ({
          file: `${id}_neu`,
          replace: inCatalog ? (`document:${id}` as const) : (`document:${own}.${id}` as const),
        })),
      ...(inCatalog || below(2) === 0
        ? []
        : [{ file: `${own}_neu`, name: "N", kind, ...department }]),
    ];
    if (inCatalog) return { file: `catalog/${own}.c4v`, text: `${parts}${end}`, rows };
    const named = `department ${own} "A" {${pick(["\n  ", "\n  ", " "])}${parts}\n}`;
    const second = `department ${own} {\n  role ${own}_x "X"\n}`;
    const text = pick([named, named, `${named}\n${second}`, `${second}\n${named}`]);
    return { file: `departments/${own}/${own}.c4v`, text: `${text}${end}`, rows: shuffled(rows) };
  }

  /** The operations of a group's proposal, as `propose.ts` plans them. */
  const operationsOf = ({ rows }: Group): InterviewOperation[] =>
    rows
      .map((row): InterviewOperation => {
        if ("replace" in row) {
          const [, department] = /^document:(\w+)\./.exec(row.replace) ?? [];
          const folder = department === undefined ? "catalog" : `departments/${department}`;
          return {
            op: "setDocumentField",
            document: row.replace,
            file: `${folder}/${row.file}.md`,
          };
        }
        const { department, name, kind, process, system } = row;
        const folder =
          department === undefined ? "catalog" : `departments/${department.slice("org:".length)}`;
        const target = process ?? system;
        return {
          op: "addDocument",
          ...(department === undefined ? {} : { department }),
          name,
          id: row.file,
          kind,
          file: `${folder}/${row.file}.md`,
          ...(target === undefined ? {} : { describes: [{ target }] }),
        };
      })
      .reverse();

  const layouts = Array.from({ length: LAYOUTS }, (_, index) => layoutOf(index));
  let on: Awaited<ReturnType<typeof base>>;
  beforeAll(async () => {
    on = await base(Object.fromEntries(layouts.map(({ file, text }) => [file, text])));
  });

  test.each(["at once", "in two goes"])("files sent %s", async (goes) => {
    const { below } = sequence(1000);
    /** The proposals of each layout. */
    const proposals = layouts.map(({ rows }) => {
      if (goes === "at once") return groupsOf(rows, on);
      const isFirst = rows.map(() => below(2) === 0);
      const first = groupsOf(
        rows.filter((_, at) => isFirst[at]),
        on,
      );
      const open = first.map((group) => current(...operationsOf(group)));
      const later = groupsOf(
        rows.filter((_, at) => !isFirst[at]),
        on,
      ).flatMap((group) => partsOf(group, open, on));
      // One that joins an open proposal is a commit on it, not a proposal beside it.
      return [...first, ...later.filter((group) => joinedBy(group, open, on) === undefined)];
    });
    // The check would say nothing if all were one proposal, or each on its own.
    const rowsOf = (groups: readonly Group[]) => groups.flatMap(({ rows }) => rows).length;
    expect(proposals.filter((groups) => groups.length > 1).length).toBeGreaterThan(LAYOUTS / 3);
    expect(proposals.filter((groups) => groups.length < rowsOf(groups)).length).toBeGreaterThan(
      LAYOUTS / 6,
    );

    // One batch holds the first proposal of every layout, the next one the second, …: their files are different ones.
    const batches: ReadonlyMap<string, string>[] = [];
    for (let at = 0; at < Math.max(...proposals.map((groups) => groups.length)); at++) {
      const operations = proposals.flatMap((groups) => {
        const group = groups[at];
        return group === undefined ? [] : operationsOf(group);
      });
      const applied = await applyOperations(on.compiled.files, operations, {
        base: on.compiled.result,
      });
      if (!applied.ok) throw new Error(JSON.stringify([operations[applied.index], applied]));
      batches.push(applied.files);
    }
    // Every two proposals of a layout are a file of their own in one tree, so that two merges of git answer for all.
    const trees = [new Map<string, string>(), new Map<string, string>(), new Map<string, string>()];
    const [before, ours, theirs] = trees as [Tree, Tree, Tree];
    for (const [index, groups] of proposals.entries()) {
      const { file, text } = layouts[index] as Layout;
      for (let one = 0; one < groups.length; one++) {
        for (let other = one + 1; other < groups.length; other++) {
          const path = `${index}/${one}-${other}`;
          before.set(path, text);
          ours.set(path, batches[one]?.get(file) ?? text);
          theirs.set(path, batches[other]?.get(file) ?? text);
        }
      }
    }
    const { repoPath, workspace } = await empty().copy();
    const [, left, right] = await writeCommits(repoPath, [
      { ref: "main", parent: null, files: Object.fromEntries(before) },
      { ref: "scenario/a", parent: 0, files: Object.fromEntries(ours) },
      { ref: "scenario/b", parent: 0, files: Object.fromEntries(theirs) },
    ]);
    for (const [a, b] of [
      [left, right],
      [right, left],
    ] as [string, string][]) {
      const merge = await workspace.mergeTree(a, b);
      const conflicts = merge.status === "conflicted" ? merge.conflicts : [];
      expect(conflicts.map(({ path }) => [path, layouts[Number.parseInt(path, 10)]?.text])).toEqual(
        [],
      );
    }
  });
});
