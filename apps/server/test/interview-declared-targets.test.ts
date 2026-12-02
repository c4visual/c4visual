import { applyOperations, compile } from "@c4visual/engine";
import type { FileSet, InterviewOperation } from "@c4visual/model";
import { expect, test } from "vitest";
import { replayDeclaredTargets } from "../src/ai/eval/declared-targets.ts";
import { scoreOperationShare } from "../src/ai/eval/score-operations.ts";

// The free-text share resolves a declaration without an explicit id where it was planned: a later
// rename or removal of the same element in the same draft leaves it resolved.
const BASE: FileSet = new Map([
  ["c4visual.json", '{"dslVersion":"0"}'],
  ["catalog/base.c4v", 'company demo "Demo" {} system erp "ERP" { owner einkauf }'],
  ["departments/einkauf/einkauf.c4v", 'department einkauf "Einkauf" {}'],
]);

const OPERATIONS: readonly InterviewOperation[] = [
  { op: "addRole", department: "org:einkauf", name: "Einkäufer" },
  { op: "updateRole", role: "role:einkauf.einkaeufer", name: "Einkäufer/in" },
  { op: "addLocalSystem", department: "org:einkauf", name: "Bestellliste" },
  { op: "removeDeclaration", element: "element:einkauf.bestellliste" },
  { op: "addLocalSystem", department: "org:einkauf", name: "Excel-Bestellliste" },
  { op: "addProcess", department: "org:einkauf", name: "Bestellen", steps: [{ name: "Anfrage" }] },
  { op: "renameProcess", process: "process:bestellen", name: "Bestellung auslösen" },
  { op: "linkStep", process: "process:bestellen", step: "anfrage", name: "Anfrage prüfen" },
  {
    op: "addProcess",
    department: "org:einkauf",
    name: "Prüfen",
    id: "pruefen",
    steps: [{ name: "Sichten" }],
  },
  { op: "linkStep", process: "process:pruefen", step: "sichten", name: "Sichten und prüfen" },
];

test("an id-less declaration renamed or removed later in the draft stays resolved", async () => {
  const base = await compile(BASE);
  expect(base.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const department = "org:einkauf" as const;
  const applied = await applyOperations(BASE, OPERATIONS, { interview: { department } });
  if (!applied.ok) throw new Error(`refused at ${applied.index}: ${applied.failure.reason}`);
  const actual = applied.result.model;

  // The final model alone cannot identify the renamed role, removed system or renamed process.
  // The explicitly named process still contains the original step ID after its step is renamed.
  const byName = scoreOperationShare(OPERATIONS, actual, department);
  expect(byName.complete).toBe(false);
  expect(byName.unresolved.map((u) => u.index)).toEqual([0, 2, 5]);

  const applies: number[] = [];
  const targets = await replayDeclaredTargets({
    base: BASE,
    baseModel: base.model,
    operations: OPERATIONS,
    department,
    apply: (files, operations, options) => {
      applies.push(operations.length);
      return applyOperations(files, operations, options);
    },
  });
  expect([...targets]).toEqual([
    [0, { key: "role:einkauf.einkaeufer" }],
    [2, { key: "element:einkauf.bestellliste" }],
    [4, { key: "element:einkauf.excel_bestellliste" }],
    [5, { key: "process:bestellen", steps: ["anfrage"] }],
    [8, { key: "process:pruefen", steps: ["sichten"] }],
  ]);
  // The nine operations through the last declaration are each planned once.
  expect(applies.reduce((total, count) => total + count, 0)).toBe(9);

  const share = scoreOperationShare(OPERATIONS, actual, department, targets);
  expect(share.complete).toBe(true);
  expect(share.unresolved).toEqual([]);
  expect(share.units.map((u) => u.target)).toEqual([
    '["element","element:einkauf.bestellliste"]',
    '["element","element:einkauf.excel_bestellliste"]',
    '["element","process:bestellen"]',
    '["element","process:pruefen"]',
    '["element","role:einkauf.einkaeufer"]',
    '["step","process:bestellen","anfrage"]',
    '["step","process:pruefen","sichten"]',
  ]);
  // The same intent with explicit ids scores the same units.
  const explicit = OPERATIONS.map((op, index) => {
    const target = targets.get(index);
    if (target === undefined || !("name" in op)) return op;
    const id = target.key.slice(target.key.lastIndexOf(".") + 1).replace(/^process:/, "");
    return op.op === "addProcess"
      ? { ...op, id, steps: (op.steps ?? []).map((s, i) => ({ ...s, id: target.steps?.[i] })) }
      : { ...op, id };
  }) as InterviewOperation[];
  expect(scoreOperationShare(explicit, actual, department).units).toEqual(share.units);
});

test("a declaration whose prefix the planner refuses falls back to the name", async () => {
  const base = await compile(BASE);
  const targets = await replayDeclaredTargets({
    base: BASE,
    baseModel: base.model,
    operations: [{ op: "addRole", department: "org:einkauf", name: "Einkäufer" }],
    department: "org:einkauf",
    apply: async () => ({
      ok: false,
      index: 0,
      failure: { reason: "not_found" as const, params: {} },
    }),
  });
  expect(targets.size).toBe(0);
});

test("equally named process steps keep their distinct planner IDs with or without replay", async () => {
  const department = "org:einkauf";
  const operations: InterviewOperation[] = [
    {
      op: "addProcess",
      department,
      name: "Prüfen",
      steps: [{ name: "Review" }, { name: "Review" }],
    },
  ];
  const base = await compile(BASE);
  const applied = await applyOperations(BASE, operations, { interview: { department } });
  if (!applied.ok) throw new Error(applied.failure.reason);
  const targets = await replayDeclaredTargets({
    base: BASE,
    baseModel: base.model,
    operations,
    department,
    apply: applyOperations,
  });
  const key = "process:pruefen";
  expect(targets.get(0)).toEqual({ key, steps: ["review", "review_2"] });
  for (const replay of [undefined, targets]) {
    const share = scoreOperationShare(operations, applied.result.model, department, replay);
    expect(share.complete).toBe(true);
    expect(share.units.map((unit) => unit.target)).toEqual([
      JSON.stringify(["element", key]),
      JSON.stringify(["step", key, "review"]),
      JSON.stringify(["step", key, "review_2"]),
    ]);
  }
});

test("replay retries the whole prefix when a chunk replaces a file created by this batch", async () => {
  const department = "org:einkauf";
  const path = "departments/einkauf/notes.c4v";
  const operations: InterviewOperation[] = [
    {
      op: "writeDepartmentText",
      path,
      mode: "create",
      text: 'department einkauf { role temp "Temp" }',
    },
    { op: "addRole", department, name: "First" },
    {
      op: "writeDepartmentText",
      path,
      mode: "create",
      text: 'department einkauf { role final "Final" }',
    },
    { op: "addRole", department, name: "Second" },
  ];
  const base = await compile(BASE);
  const planned: number[] = [];
  const targets = await replayDeclaredTargets({
    base: BASE,
    baseModel: base.model,
    operations,
    department,
    apply: (files, chunk, options) => {
      planned.push(chunk.length);
      return applyOperations(files, chunk, options);
    },
  });
  expect(planned).toEqual([1, 1, 1, 3, 1]);
  expect([...targets]).toEqual([
    [1, { key: "role:einkauf.first" }],
    [3, { key: "role:einkauf.second" }],
  ]);
});
