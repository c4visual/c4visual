import type { ProcessDescription, WriteDepartmentText } from "@c4visual/model";
import { afterAll, beforeAll, expect, test } from "vitest";
import { type DraftPlanOptions, InterviewDraftPlanner } from "../src/ai/interview-draft-plan.ts";
import { emptySessionContent } from "../src/ai/session-types.ts";
import { principalFromAuth } from "../src/auth/permissions.ts";
import { CompilePool } from "../src/model/compile-pool.ts";

const pool = new CompilePool({ size: 1 });
afterAll(() => pool.close());
// The one worker starts once for the file, in a hook of its own: no test pays its cold start
// (the worker thread, the engine and its first workspace) inside its own timeout.
beforeAll(async () => {
  await pool.applyInterviewOperations(
    "warm",
    new Map([["c4visual.json", '{"dslVersion":"0"}\n']]),
    [
      {
        op: "writeDepartmentText",
        path: "departments/warm/warm.c4v",
        mode: "create",
        text: 'department warm "Warm" {}\n',
      },
    ],
    { interview: { department: "org:warm" } },
  );
});
const path = "departments/sales/sales.c4v";
const base = () =>
  new Map([
    ["c4visual.json", '{"dslVersion":"0"}\n'],
    [path, '// authored\ndepartment sales "Sales" { role clerk "Clerk" {} }\n'],
  ]);
const text = (file: string, mode: "create" | "append", source: string): WriteDepartmentText => ({
  op: "writeDepartmentText",
  path: file,
  mode,
  text: source,
});
const options = { interview: { department: "org:sales" as const } };
const graph: ProcessDescription = {
  id: "order",
  name: "Order",
  department: "org:sales",
  pool: { id: "Pool" },
  lanes: [{ id: "Lane", name: "Sales", performer: "org:sales" }],
  nodes: [
    { id: "Start", kind: "noneStart", lane: "Lane" },
    { id: "Work", kind: "task", name: "Paper work", lane: "Lane", links: { manual: true } },
    { id: "End", kind: "noneEnd", lane: "Lane" },
  ],
  flows: [
    { id: "F1", source: "Start", target: "Work" },
    { id: "F2", source: "Work", target: "End" },
  ],
  openPoints: [{ reason: "loop", statement: "Repeat later" }],
};

test("real worker retains only trusted department and replays actual same-draft creates", async () => {
  const added = path;
  const operations = [
    text(added, "create", 'department sales "Sales" { role clerk "Clerk" {} }\n'),
    text(
      added,
      "create",
      '// retained raw intent\ndepartment sales "Sales" { role clerk "Clerk" {} }\n',
    ),
  ];
  const result = await pool.applyInterviewOperations(
    "one",
    new Map([["c4visual.json", '{"dslVersion":"0"}\n']]),
    operations,
    options,
  );
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.files.get(added)).toBe(operations[1]?.text);
  expect(result.result.model.elements["role:sales.clerk"]?.kind).toBe("role");
  expect(result.summaries).toEqual([
    { op: "writeDepartmentText", params: { path: added, mode: "create", lines: 1 } },
    { op: "writeDepartmentText", params: { path: added, mode: "create", lines: 2 } },
  ]);
  expect(result.introduced.filter((d) => d.severity === "error")).toEqual([]);
});
test("real worker refuses fallback without context, foreign paths and original replacement", async () => {
  for (const [operations, context, reason] of [
    [[text(path, "append", "// note\n")], {}, "not_department_owned"],
    [
      [text("departments/other/new.c4v", "create", 'department other "Other" {}')],
      options,
      "not_department_owned",
    ],
    [[text(path, "create", 'department sales "Sales" {}')], options, "file_exists"],
  ] as const)
    expect(await pool.applyInterviewOperations("guard", base(), operations, context)).toMatchObject(
      { ok: false, index: 0, failure: { reason } },
    );
});
test("the real worker answers the keys an id-less batch declares, as its planners allocate them", async () => {
  expect(
    await pool.planInterviewDeclarations(
      "declarations",
      base(),
      [
        { op: "addRole", department: "org:sales", name: "Clerk" },
        { op: "addRole", department: "org:sales", name: "Buyer" },
      ],
      "org:sales",
    ),
  ).toEqual({ ok: true, declared: [["role:sales.clerk_2"], ["role:sales.buyer"]] });
});
test("structured generation and DSL-only derivation execute in the real bounded worker", async () => {
  const generated = await pool.planInterviewProcess("process", base(), graph, {
    department: "org:sales",
  });
  expect(generated.ok, generated.ok ? "generated" : JSON.stringify(generated)).toBe(true);
  if (!generated.ok) return;
  expect(generated.applied.result.bpmnCoverage).toEqual([
    { process: "process:order", total: 1, mapped: ["Work"], unmapped: [] },
  ]);
  expect(generated.openPoints).toEqual([
    { kind: "unsupported", reason: "loop", statement: "Repeat later" },
  ]);
  const files = base();
  files.set(
    path,
    'department sales "Sales" { role clerk "Clerk" {} process paper "Paper" { step Do_work "Work" { role clerk manual } } }',
  );
  const derived = await pool.planInterviewProcessDiagram("derive", files, "process:paper", {
    department: "org:sales",
  });
  expect(derived.ok, derived.ok ? "derived" : JSON.stringify(derived)).toBe(true);
  if (derived.ok)
    expect(derived.applied.result.bpmnCoverage[0]).toMatchObject({
      process: "process:paper",
      mapped: ["Do_work"],
      unmapped: [],
    });
});

test("a drawn DSL-only process diagram survives later replays; redrawing it as a structure refuses", async () => {
  const files = base();
  const planner = new InterviewDraftPlanner(pool, { maxBytes: 20 * 1024 * 1024, maxFiles: 2000 });
  const check = async () =>
    principalFromAuth(
      { userId: "00000000-0000-4000-8000-000000000019", role: "keyuser", departments: ["sales"] },
      "interview",
    );
  const plan = (
    content: ReturnType<typeof emptySessionContent>,
    change: DraftPlanOptions["change"],
  ) =>
    planner.plan({
      sessionId: "drawn",
      department: "org:sales",
      original: files,
      base: files,
      baseDocuments: [],
      baseCommit: "b".repeat(40),
      content,
      change,
      check,
    });
  const drawn = await plan(
    {
      ...emptySessionContent(),
      operations: [
        {
          op: "addProcess",
          department: "org:sales",
          id: "paper",
          name: "Paper",
          steps: [{ id: "Do_work", name: "Work" }],
        },
        {
          op: "linkStep",
          process: "process:paper",
          step: "Do_work",
          performer: "role:sales.clerk",
        },
      ],
    },
    { diagram: "process:paper" },
  );
  const bpmn = "departments/sales/processes/paper.bpmn";
  expect(drawn.content.generatedBpmn.map((file) => file.path)).toEqual([bpmn]);
  expect(drawn.content.draft?.processes).toEqual([
    expect.objectContaining({ process: "process:paper", path: bpmn, start: 2, count: 2 }),
  ]);
  expect(drawn.compiled.bpmnCoverage).toEqual([
    { process: "process:paper", total: 1, mapped: ["Do_work"], unmapped: [] },
  ]);
  const later = await plan(drawn.content, {
    operations: [{ op: "addRole", department: "org:sales", id: "lead", name: "Lead" }],
  });
  expect(later.content.draft?.processes).toEqual(drawn.content.draft?.processes);
  expect(later.content.generatedBpmn).toEqual(drawn.content.generatedBpmn);
  expect(later.content.draft?.processSummaries).toEqual([
    expect.objectContaining({ process: "process:paper", tasks: 1 }),
  ]);
  await expect(
    plan(later.content, {
      description: { ...graph, id: "paper" },
    }),
  ).rejects.toMatchObject({ code: "invalid_edit", details: { reason: "id_taken" } });
  await expect(plan(later.content, { diagram: "process:paper" })).rejects.toMatchObject({
    code: "conflict",
  });
});

test("deterministic confirmation replay plans and compiles its whole intent in exactly one worker task", async () => {
  const files = base();
  const planner = new InterviewDraftPlanner(pool, { maxBytes: 20 * 1024 * 1024, maxFiles: 2000 });
  const completed = pool.stats.completed;
  const result = await planner.plan({
    sessionId: "submit-one-worker",
    department: "org:sales",
    original: files,
    base: files,
    baseDocuments: [],
    baseCommit: "a".repeat(40),
    content: {
      ...emptySessionContent(),
      operations: [
        { op: "addRole", department: "org:sales", id: "confirmed_role", name: "Confirmed role" },
      ],
    },
    singleTask: true,
    check: async () =>
      principalFromAuth(
        { userId: "00000000-0000-4000-8000-000000000018", role: "keyuser", departments: ["sales"] },
        "interview",
      ),
  });
  expect(result.compiled.model.elements["role:sales.confirmed_role"]?.kind).toBe("role");
  expect(result.content.operations).toHaveLength(1);
  expect(pool.stats.completed - completed).toBe(1);
});
