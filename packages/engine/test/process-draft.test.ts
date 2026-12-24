import { generateBpmn } from "@c4visual/bpmn";
import {
  applyOperations,
  compile,
  planProcessDiagram,
  planProcessDraft,
  validateProcessDraftResult,
} from "@c4visual/engine";
import {
  PROCESS_DESCRIPTION_LIMITS,
  type ProcessDescription,
  processJourney,
} from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { fileSet, readExample, reordered } from "./helpers";

const DSL = "departments/sales/sales.c4v";
const BPMN = "departments/sales/processes/order_flow.bpmn";
function files(extra = "") {
  return fileSet({
    "catalog/systems.c4v": 'system crm "CRM" { owner sales }\nsystem erp "ERP" { owner sales }\n',
    "catalog/data.c4v": 'transactionData order "Order" {}\n',
    "catalog/interfaces.c4v": "interface sync crm -> erp { protocol api carries order }\n",
    [DSL]: `// keep this authored comment\ndepartment sales "Sales" {\n  role clerk "Clerk" {}\n  role reviewer "Reviewer" {}\n${extra}}\n// keep this trailing comment\n`,
  });
}
function sequential(): ProcessDescription {
  return {
    id: "order_flow",
    name: "Order flow",
    department: "org:sales",
    pool: { id: "Pool_order" },
    lanes: [
      { id: "Lane_clerk", name: "Clerk", performer: "role:sales.clerk" },
      { id: "Lane_reviewer", name: "Reviewer", performer: "role:sales.reviewer" },
    ],
    nodes: [
      { id: "Start", kind: "noneStart", lane: "Lane_clerk" },
      {
        id: "Check",
        kind: "task",
        name: "Check",
        lane: "Lane_clerk",
        links: { system: "element:crm", writes: ["data:order"] },
      },
      {
        id: "Book",
        kind: "task",
        name: "Book",
        lane: "Lane_reviewer",
        links: {
          system: "element:erp",
          reads: ["data:order"],
          via: ["interface:sync"],
          manual: false,
        },
      },
      { id: "End", kind: "noneEnd", lane: "Lane_reviewer" },
    ],
    flows: [
      { id: "f1", source: "Start", target: "Check" },
      { id: "f2", source: "Check", target: "Book" },
      { id: "f3", source: "Book", target: "End" },
    ],
    openPoints: [],
  };
}

describe("structured process becomes one linked, covered and gated targeted draft with identical explicit task ids", () => {
  // Planned once for these cases, in `beforeAll`: the cold start is paid there, and each case
  // checks one thing.
  const base = files();
  let result: Awaited<ReturnType<typeof planProcessDraft>>;
  let draft: Extract<typeof result, { ok: true }>;
  beforeAll(async () => {
    result = await planProcessDraft(base, sequential(), { department: "org:sales" });
    if (!result.ok) throw new Error(`refused: ${JSON.stringify(result)}`);
    draft = result;
  });

  test("the operations add the process, set the lane performers and link the steps", () => {
    expect(draft.operations.map(({ op }) => op)).toEqual([
      "addProcess",
      "setLanePerformer",
      "setLanePerformer",
      "linkStep",
      "linkStep",
    ]);
  });

  test("the generated BPMN is the one extra change", () => {
    expect(draft.extraChanges.upsert.map(({ path }) => path)).toEqual([BPMN]);
  });

  test("every task is covered by a step with its explicit id", () => {
    expect(draft.applied.result.bpmnCoverage).toEqual([
      { process: "process:order_flow", total: 2, mapped: ["Check", "Book"], unmapped: [] },
    ]);
  });

  test("the model has the process with its BPMN file and linked steps", () => {
    expect(draft.applied.result.model.elements["process:order_flow"]).toMatchObject({
      department: "org:sales",
      bpmnFile: BPMN,
      steps: [
        { id: "Check", system: "element:crm", writes: ["data:order"] },
        {
          id: "Book",
          system: "element:erp",
          reads: ["data:order"],
          via: ["interface:sync"],
          manual: false,
        },
      ],
    });
  });

  test("the gate sees no new error", () => {
    expect(draft.applied.introduced.filter(({ severity }) => severity === "error")).toEqual([]);
  });

  test("the authored comments survive the targeted edit", () => {
    const dsl = draft.applied.files.get(DSL) ?? "";
    expect(dsl.startsWith("// keep this authored comment\n")).toBe(true);
    expect(dsl.endsWith("// keep this trailing comment\n")).toBe(true);
  });

  test("the applied result is the compile of the files after the draft", async () => {
    const after = new Map([...base, ...draft.applied.files]);
    expect(draft.applied.result).toStrictEqual(await compile(after));
  });

  test("a reordered file set plans the same draft", async () => {
    expect(
      await planProcessDraft(reordered(base), sequential(), { department: "org:sales" }),
    ).toStrictEqual(result);
  });

  test("the base file set stays unchanged", () => {
    expect(base.has(BPMN)).toBe(false);
  });
});

test("foreign scope, paths and preexisting BPMN are refused before emitting a partial draft", async () => {
  const description = sequential();
  for (const options of [
    { department: "org:other" as const },
    { department: "org:sales" as const, bpmnPath: "departments/other/new.bpmn" },
    { department: "org:sales" as const, bpmnPath: "departments/sales/../other/new.bpmn" },
  ]) {
    const result = await planProcessDraft(files(), description, options);
    expect(result.ok).toBe(false);
    expect(result).not.toHaveProperty("extraChanges");
  }
  const base = new Map(files());
  base.set(BPMN, "authored XML bytes");
  const result = await planProcessDraft(base, description, { department: "org:sales" });
  expect(result.ok).toBe(false);
  expect(base.get(BPMN)).toBe("authored XML bytes");
});

test("a process whose id is a Windows device name gets a diagram file Windows can check out", async () => {
  for (const id of ["aux", "nul", "prn", "con", "com1"]) {
    const result = await planProcessDraft(
      files(),
      { ...sequential(), id },
      { department: "org:sales" },
    );
    expect(result.ok, id).toBe(true);
    if (!result.ok) return;
    // `aux.bpmn` would make `git clone` fail on Windows; the process keeps its id.
    const path = `departments/sales/processes/${id}-2.bpmn`;
    expect(result.process).toBe(`process:${id}`);
    expect(result.extraChanges.upsert.map((file) => file.path)).toEqual([path]);
    expect(result.operations[0]).toMatchObject({ op: "addProcess", id, bpmn: path });
  }
});

test("a process whose id differs from a diagram's only in letter case gets the next free path", async () => {
  const draft = { ...sequential(), id: "Order_flow" };
  const twin = "departments/sales/processes/Order_flow-2.bpmn";
  // A file of the commit: `Order_flow.bpmn` would be its case twin, which every write refuses.
  const stray = new Map(files()).set(BPMN, "authored XML bytes");
  const beside = await planProcessDraft(stray, draft, { department: "org:sales" });
  expect(beside.ok).toBe(true);
  if (!beside.ok) return;
  expect(beside.extraChanges.upsert.map((file) => file.path)).toEqual([twin]);
  expect(beside.operations[0]).toMatchObject({ op: "addProcess", id: "Order_flow", bpmn: twin });
  // A suffixed path is skipped in every spelling.
  const both = new Map(stray).set("departments/sales/processes/order_flow-2.bpmn", "x");
  const next = await planProcessDraft(both, draft, { department: "org:sales" });
  expect(next.ok && next.extraChanges.upsert.map((file) => file.path)).toEqual([
    "departments/sales/processes/Order_flow-3.bpmn",
  ]);
  // A path another process names, in another spelling.
  const named = files('  process prior "Prior" { bpmn "processes/order_flow.bpmn" }\n');
  const referenced = await planProcessDraft(named, draft, { department: "org:sales" });
  expect(referenced.ok && referenced.extraChanges.upsert.map((file) => file.path)).toEqual([twin]);
});

test("a diagram path Windows cannot check out is refused before a draft is emitted", async () => {
  for (const bpmnPath of [
    "departments/sales/processes/aux.bpmn",
    "departments/sales/processes/COM1.bpmn",
    "departments/sales/processes/was ist das?.bpmn",
    "departments/sales/processes /order_flow.bpmn",
  ]) {
    const result = await planProcessDraft(files(), sequential(), {
      department: "org:sales",
      bpmnPath,
    });
    expect(result, bpmnPath).toEqual({
      ok: false,
      reason: "invalid_context",
      issues: [{ reason: "invalid_path", path: bpmnPath }],
    });
  }
});

test("DSL-only generation preserves authored step order, ids, links and manual/role facts", async () => {
  const base = files(
    '  process order_flow "Order flow" {\n    // preserve step comment\n    step z_check "Check" { system crm writes order role clerk manual }\n    step a_book "Book" { system erp reads order via sync role reviewer }\n  }\n',
  );
  const result = await planProcessDiagram(base, "process:order_flow", { department: "org:sales" });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(
    result.description.nodes.filter(({ kind }) => kind === "task").map(({ id }) => id),
  ).toEqual(["z_check", "a_book"]);
  expect(result.applied.result.model.elements["process:order_flow"]).toMatchObject({
    steps: [
      { id: "z_check", manual: true, performer: "role:sales.clerk", writes: ["data:order"] },
      {
        id: "a_book",
        performer: "role:sales.reviewer",
        reads: ["data:order"],
        via: ["interface:sync"],
      },
    ],
  });
  expect(result.applied.files.get(DSL)).toContain(
    '// preserve step comment\n    step z_check "Check" { system crm writes order role clerk manual }',
  );
  const before = await compile(base);
  const original = before.model.elements["process:order_flow"];
  const generated = result.applied.result.model.elements["process:order_flow"];
  if (original?.kind !== "process" || generated?.kind !== "process")
    throw new Error("Missing process fixture");
  const oldJourney = processJourney(before.model, original, before.stepSequences[original.key]);
  const newJourney = processJourney(
    result.applied.result.model,
    generated,
    result.applied.result.stepSequences[generated.key],
  );
  expect(newJourney.steps.map(({ provenance: _source, ...step }) => step)).toEqual(
    oldJourney.steps.map(({ provenance: _source, ...step }) => step),
  );
  expect(newJourney.handovers).toEqual(oldJourney.handovers);
});

test("DSL-only generation draws a step that names its process as a call activity", async () => {
  const base = files(
    '  process check "Check goods" { step look "Look" { role clerk } }\n  process order_flow "Order flow" {\n    step take "Take" { system crm role clerk }\n    step inspect "Inspect" { system erp reads order role clerk calls check }\n  }\n',
  );
  const result = await planProcessDiagram(base, "process:order_flow", { department: "org:sales" });
  if (!result.ok) throw new Error(JSON.stringify(result));
  const xml = [...result.extraChanges.upsert][0]?.content ?? "";
  expect(xml).toContain('<bpmn:callActivity id="inspect" name="Inspect">');
  expect(xml).toContain('<bpmn:task id="take" name="Take">');
  expect(xml.match(/callActivity id=/g)).toHaveLength(1);
  // The links stay in the .c4v as written, and the drawn call activity covers its step.
  expect(result.applied.files.get(DSL)).toContain(
    'step inspect "Inspect" { system erp reads order role clerk calls check }',
  );
  expect(
    result.applied.result.bpmnCoverage.find(({ process }) => process === "process:order_flow"),
  ).toMatchObject({ mapped: ["take", "inspect"], unmapped: [] });
});

test("the safety validator refuses a generated BPMN ignored by the compiler because no process names it", async () => {
  const applied = await applyOperations(files(), [], {
    extraChanges: { upsert: [{ path: BPMN, content: "<not-even-parsed/>" }], delete: [] },
  });
  expect(applied.ok).toBe(true);
  if (!applied.ok) return;
  expect(
    validateProcessDraftResult(applied, { department: "org:sales", generatedBpmnPaths: [BPMN] }),
  ).toContainEqual({ reason: "unreferenced_bpmn", path: BPMN });
});

test("new DSL step order follows generated control flow rather than arbitrary node-array order", async () => {
  const value = sequential();
  const description = { ...value, nodes: [...value.nodes].reverse() };
  const result = await planProcessDraft(files(), description, { department: "org:sales" });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const process = result.applied.result.model.elements["process:order_flow"];
  expect(process?.kind === "process" ? process.steps.map(({ id }) => id) : []).toEqual([
    "Check",
    "Book",
  ]);
});

function choice(): ProcessDescription {
  return {
    id: "choice_flow",
    name: "Decision",
    department: "org:sales",
    pool: { id: "Pool_choice" },
    lanes: [{ id: "Lane_sales", name: "Sales", performer: "org:sales" }],
    nodes: [
      { kind: "noneStart", id: "Start", lane: "Lane_sales" },
      {
        kind: "xorSplit",
        id: "Split",
        lane: "Lane_sales",
        name: "Approve?",
        pairedJoin: "Join",
        branches: [
          { flow: "yes", label: "Yes" },
          { flow: "no", label: "No" },
        ],
      },
      {
        kind: "task",
        id: "Left",
        lane: "Lane_sales",
        name: "Write left",
        links: { system: "element:crm", writes: ["data:order"] },
      },
      {
        kind: "task",
        id: "Right",
        lane: "Lane_sales",
        name: "Write right",
        links: { system: "element:erp", writes: ["data:order"] },
      },
      { kind: "xorJoin", id: "Join", lane: "Lane_sales", split: "Split" },
      {
        kind: "task",
        id: "Read",
        lane: "Lane_sales",
        name: "Read after join",
        links: { system: "element:erp", reads: ["data:order"] },
      },
      { kind: "noneEnd", id: "End", lane: "Lane_sales" },
    ],
    flows: [
      { id: "before", source: "Start", target: "Split" },
      { id: "yes", source: "Split", target: "Left" },
      { id: "no", source: "Split", target: "Right" },
      { id: "left_join", source: "Left", target: "Join" },
      { id: "right_join", source: "Right", target: "Join" },
      { id: "after_join", source: "Join", target: "Read" },
      { id: "finish", source: "Read", target: "End" },
    ],
    openPoints: [
      {
        reason: "loop",
        statement: "Sometimes we repeat this until approved.\nClarify separately.",
      },
    ],
  };
}

test("joined branch writers each hand over: no approximation point in either return seam", async () => {
  const result = await planProcessDraft(files(), choice(), { department: "org:sales" });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  // Every reaching writer counts (ADR-0030, amended 2026-11-16): nothing is approximate.
  expect(result.openPoints).toEqual([{ kind: "unsupported", ...choice().openPoints[0] }]);
  expect(result.summary).toMatchObject({
    approximate: false,
    tasks: 3,
    lanes: 1,
    openPoints: result.openPoints,
  });
  expect(result.applied.result.bpmnCoverage).toEqual([
    { process: "process:choice_flow", total: 3, mapped: ["Left", "Right", "Read"], unmapped: [] },
  ]);
  expect(result.extraChanges.upsert[0]?.content).not.toContain("Sometimes we repeat");
  expect(result.extraChanges.upsert[0]?.content).not.toContain("dataObject");
  expect(result.applied.introduced.some(({ severity }) => severity === "error")).toBe(false);
});

/** Probe: Start → W0 (CRM writes) → Split → (X, ERP rewrites | empty) → Join → S. */
function earlierWriter(): ProcessDescription {
  const value = sequential();
  return {
    ...value,
    lanes: [{ id: "Lane_clerk", name: "Clerk", performer: "role:sales.clerk" }],
    nodes: [
      { id: "Start", kind: "noneStart", lane: "Lane_clerk" },
      {
        id: "W0",
        kind: "task",
        name: "Capture in CRM",
        lane: "Lane_clerk",
        links: { system: "element:crm", writes: ["data:order"] },
      },
      {
        id: "Split",
        kind: "xorSplit",
        name: "Correct?",
        lane: "Lane_clerk",
        pairedJoin: "Join",
        branches: [
          { flow: "f_yes", label: "Yes" },
          { flow: "f_no", label: "No" },
        ],
      },
      {
        id: "X",
        kind: "task",
        name: "Correct in ERP",
        lane: "Lane_clerk",
        links: { system: "element:erp", writes: ["data:order"] },
      },
      { id: "Join", kind: "xorJoin", split: "Split", lane: "Lane_clerk" },
      {
        id: "S",
        kind: "task",
        name: "Book in ERP",
        lane: "Lane_clerk",
        links: { system: "element:erp", reads: ["data:order"] },
      },
      { id: "End", kind: "noneEnd", lane: "Lane_clerk" },
    ],
    flows: [
      { id: "f1", source: "Start", target: "W0" },
      { id: "f2", source: "W0", target: "Split" },
      { id: "f_yes", source: "Split", target: "X" },
      { id: "f_no", source: "Split", target: "Join" },
      { id: "f3", source: "X", target: "Join" },
      { id: "f4", source: "Join", target: "S" },
      { id: "f5", source: "S", target: "End" },
    ],
  };
}
test("an earlier writer plus one rewriting branch: the Medienbruch W0 → S is found, nothing approximate", async () => {
  // No interface between CRM and ERP, so the run through the empty branch is a real Medienbruch.
  const noInterface = fileSet({
    "catalog/systems.c4v": 'system crm "CRM" { owner sales }\nsystem erp "ERP" { owner sales }\n',
    "catalog/data.c4v": 'transactionData order "Order" {}\n',
    [DSL]: 'department sales "Sales" {\n  role clerk "Clerk" {}\n}\n',
  });
  const medienbrueche = (result: Awaited<ReturnType<typeof planProcessDraft>>) =>
    result.ok
      ? result.applied.result.diagnostics
          .filter(({ code }) => code === "C4V-PR-003")
          .map(({ params }) => `${params.fromStep}→${params.toStep}`)
      : ["refused"];
  // Control: W0 → S alone raises C4V-PR-003 once.
  const value = earlierWriter();
  const linear: ProcessDescription = {
    ...value,
    nodes: value.nodes.filter(({ id }) => !["Split", "X", "Join"].includes(id)),
    flows: [
      { id: "f1", source: "Start", target: "W0" },
      { id: "f2", source: "W0", target: "S" },
      { id: "f5", source: "S", target: "End" },
    ],
  };
  const control = await planProcessDraft(noInterface, linear, { department: "org:sales" });
  expect(medienbrueche(control)).toEqual(["W0→S"]);
  expect(control.ok && control.summary.approximate).toBe(false);
  // With the XOR, W0 reaches S over the empty branch: the same Medienbruch, X (same system) none.
  const result = await planProcessDraft(noInterface, value, { department: "org:sales" });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(medienbrueche(result)).toEqual(["W0→S"]);
  expect(result.summary).toMatchObject({ approximate: false });
  expect(result.openPoints).toEqual([]);
});

test("unsupported graph kinds are refused rather than silently flattened into a supported process", async () => {
  const value = sequential();
  const unsupported = {
    ...value,
    nodes: value.nodes.map((node) =>
      node.id === "Check" ? { ...node, kind: "parallelGateway" } : node,
    ),
  } as unknown as ProcessDescription;
  const result = await planProcessDraft(files(), unsupported, { department: "org:sales" });
  expect(result).toMatchObject({
    ok: false,
    reason: "invalid_description",
    issues: [{ reason: "unsupported_kind", path: ["nodes", 1, "kind"] }],
  });
  expect(result).not.toHaveProperty("operations");
  expect(result).not.toHaveProperty("extraChanges");
});

test("missing/renamed references and wrong target kinds refuse; corrected current identities retain explicit graph ids", async () => {
  const renamed = new Map(files());
  renamed.set(
    DSL,
    (renamed.get(DSL) ?? "").replace('role clerk "Clerk"', 'role colleague "Clerk"'),
  );
  const stale = await planProcessDraft(renamed, sequential(), { department: "org:sales" });
  expect(stale).toMatchObject({
    ok: false,
    reason: "invalid_context",
    issues: [{ reason: "not_found", path: "role:sales.clerk" }],
  });
  const value = sequential();
  const fixed = {
    ...value,
    lanes: value.lanes.map((lane) =>
      lane.performer === "role:sales.clerk"
        ? { ...lane, performer: "role:sales.colleague" as const }
        : lane,
    ),
  };
  const accepted = await planProcessDraft(renamed, fixed, { department: "org:sales" });
  expect(accepted.ok).toBe(true);
  if (accepted.ok)
    expect(accepted.applied.result.bpmnCoverage[0]?.mapped).toEqual(["Check", "Book"]);
  const wrong = new Map(files());
  wrong.set("catalog/systems.c4v", 'actor crm "CRM person"\nsystem erp "ERP" { owner sales }\n');
  expect(await planProcessDraft(wrong, value, { department: "org:sales" })).toMatchObject({
    ok: false,
    reason: "invalid_context",
    issues: [{ reason: "wrong_kind", path: "element:crm" }],
  });
});

test("own local references and shared catalog ownership are valid; another department's locals are not", async () => {
  const base = new Map(files());
  base.set(
    "departments/other/other.c4v",
    'department other "Other" { local system private_tool "Private" {} }',
  );
  base.set(
    "catalog/systems.c4v",
    'system crm "CRM" { owner other }\nsystem erp "ERP" { owner sales }\n',
  );
  expect((await planProcessDraft(base, sequential(), { department: "org:sales" })).ok).toBe(true);
  const value = sequential();
  const foreign = {
    ...value,
    nodes: value.nodes.map((node) =>
      node.kind === "task" && node.id === "Check"
        ? { ...node, links: { system: "element:other.private_tool" as const } }
        : node,
    ),
  };
  expect(await planProcessDraft(base, foreign, { department: "org:sales" })).toMatchObject({
    ok: false,
    reason: "invalid_context",
    issues: [{ reason: "foreign_reference", path: "element:other.private_tool" }],
  });
  base.set(
    DSL,
    (base.get(DSL) ?? "").replace("  role clerk", '  local system own_tool "Own" {}\n  role clerk'),
  );
  const own = {
    ...value,
    nodes: value.nodes.map((node) =>
      node.kind === "task" && node.id === "Check"
        ? { ...node, links: { system: "element:sales.own_tool" as const } }
        : node,
    ),
  };
  expect((await planProcessDraft(base, own, { department: "org:sales" })).ok).toBe(true);
});

test("a Vertrieb draft with another department's existing role as a lane generates its BPMN and passes the gate", async () => {
  const example = readExample();
  const delivery: ProcessDescription = {
    id: "lieferung",
    name: "Lieferung",
    department: "org:vertrieb",
    pool: { id: "Pool_lieferung" },
    lanes: [
      {
        id: "Lane_Innendienst",
        name: "Vertriebsinnendienst",
        performer: "role:vertrieb.innendienst",
      },
      { id: "Lane_Versand", name: "Versand", performer: "role:logistik.versand" },
    ],
    nodes: [
      { id: "Start", kind: "noneStart", lane: "Lane_Innendienst" },
      {
        id: "Auftrag",
        kind: "task",
        name: "Auftrag erfassen",
        lane: "Lane_Innendienst",
        links: { system: "element:erp.vertrieb", writes: ["data:kundenauftrag"] },
      },
      {
        id: "Kommissionieren",
        kind: "task",
        name: "Kommissionieren",
        lane: "Lane_Versand",
        links: { system: "element:wms", reads: ["data:kundenauftrag"] },
      },
      { id: "End", kind: "noneEnd", lane: "Lane_Versand" },
    ],
    flows: [
      { id: "f1", source: "Start", target: "Auftrag" },
      { id: "f2", source: "Auftrag", target: "Kommissionieren" },
      { id: "f3", source: "Kommissionieren", target: "End" },
    ],
    openPoints: [],
  };
  const result = await planProcessDraft(example, delivery, { department: "org:vertrieb" });
  expect(result.ok, JSON.stringify(result.ok ? null : result)).toBe(true);
  if (!result.ok) return;
  expect(result.operations).toContainEqual({
    op: "setLanePerformer",
    process: "process:lieferung",
    lane: "Lane_Versand",
    performer: "role:logistik.versand",
  });
  // Read-only: only Vertrieb's files change, and the write gate finds no new errors.
  expect([...result.applied.files.keys()].sort()).toEqual([
    "departments/vertrieb/processes/lieferung.bpmn",
    "departments/vertrieb/vertrieb.c4v",
  ]);
  expect(result.applied.deleted).toEqual([]);
  expect(result.applied.introduced.filter((d) => d.severity === "error")).toEqual([]);
  expect(
    validateProcessDraftResult(result.applied, {
      department: "org:vertrieb",
      generatedBpmnPaths: ["departments/vertrieb/processes/lieferung.bpmn"],
    }),
  ).toEqual([]);
  expect(result.applied.result.model.elements["process:lieferung"]).toMatchObject({
    lanes: [
      { id: "Lane_Innendienst", performer: "role:vertrieb.innendienst" },
      { id: "Lane_Versand", performer: "role:logistik.versand" },
    ],
  });
  expect(result.extraChanges.upsert[0]?.content).toContain('id="Lane_Versand"');

  const lane = (performer: string) => ({
    ...delivery,
    lanes: [delivery.lanes[0], { ...delivery.lanes[1], performer }],
  });
  // A foreign role that does not exist is refused, and so is a foreign department as a lane.
  expect(
    await planProcessDraft(example, lane("role:logistik.missing") as ProcessDescription, {
      department: "org:vertrieb",
    }),
  ).toMatchObject({
    ok: false,
    reason: "invalid_context",
    issues: [{ reason: "not_found", path: "role:logistik.missing" }],
  });
  expect(
    await planProcessDraft(example, lane("org:logistik") as ProcessDescription, {
      department: "org:vertrieb",
    }),
  ).toMatchObject({ ok: false, reason: "invalid_description" });
});

test("taken process ids, overlapping explicit graph ids and an already-referenced missing path never auto-rename facts", async () => {
  const existing = files('  process order_flow "Existing" {}\n');
  expect(await planProcessDraft(existing, sequential(), { department: "org:sales" })).toMatchObject(
    { ok: false, reason: "operation_refused", index: 0, failure: { reason: "id_taken" } },
  );
  const value = sequential();
  const duplicate = { ...value, pool: { id: "Check" } };
  expect(await planProcessDraft(files(), duplicate, { department: "org:sales" })).toMatchObject({
    ok: false,
    reason: "invalid_description",
  });
  const named = files('  process prior "Prior" { bpmn "processes/order_flow.bpmn" }\n');
  expect(await planProcessDraft(named, value, { department: "org:sales" })).toMatchObject({
    ok: false,
    reason: "invalid_context",
    issues: [{ reason: "path_referenced", path: BPMN }],
  });
});

test("DSL-only generation refuses missing names, actors, ambiguous authored ids and existing BPMN", async () => {
  for (const [source, reason] of [
    ['  process order_flow "No name" { step first {} }\n', "missing_name"],
    [
      '  process order_flow "Already" { bpmn "already.bpmn" step first "First" }\n',
      "already_has_bpmn",
    ],
    [
      '  process order_flow "Duplicate" { step first "First" step first "Again" }\n',
      "ambiguous_process",
    ],
    ['  process order_flow "Non-subset" { step "old-task" "First" }\n', "ambiguous_process"],
  ] as const)
    expect(
      await planProcessDiagram(files(source), "process:order_flow", { department: "org:sales" }),
    ).toMatchObject({ ok: false, reason: "invalid_context", issues: [{ reason }] });
  const actors = new Map(
    files('  process order_flow "Actor" { step first "First" { role customer } }\n'),
  );
  actors.set("catalog/actors.c4v", 'actor customer "Customer" {}');
  expect(
    await planProcessDiagram(actors, "process:order_flow", { department: "org:sales" }),
  ).toMatchObject({
    ok: false,
    reason: "invalid_context",
    issues: [{ reason: "unsupported_performer", path: "first" }],
  });
});

test("DSL-only generation preserves existing role lanes and allocates synthetic ids around authored step ids", async () => {
  const base = files(
    '  process order_flow "Preserved" {\n    lane known_lane { role clerk }\n    step Start "Real first step" { role clerk manual }\n    step End "Real last step" { role reviewer }\n  }\n',
  );
  const result = await planProcessDiagram(base, "process:order_flow", { department: "org:sales" });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.description.lanes[0]).toEqual({
    id: "known_lane",
    name: "Clerk",
    performer: "role:sales.clerk",
  });
  expect(
    result.description.nodes.filter(({ kind }) => kind !== "task").map(({ id }) => id),
  ).toEqual(["Start_2", "End_2"]);
  expect(result.applied.result.bpmnCoverage[0]).toEqual({
    process: "process:order_flow",
    total: 2,
    mapped: ["Start", "End"],
    unmapped: [],
  });
  expect(result.applied.files.get(DSL)).toContain(
    'step Start "Real first step" { role clerk manual }',
  );
});

test("real compile/gate safety refuses invalid or partially mapped generated BPMN and foreign changed paths", async () => {
  const value = sequential();
  const generated = await planProcessDraft(files(), value, { department: "org:sales" });
  expect(generated.ok).toBe(true);
  if (!generated.ok) return;
  const partial = await applyOperations(
    files(),
    [
      {
        op: "addProcess",
        department: "org:sales",
        id: value.id,
        name: value.name,
        bpmn: BPMN,
        steps: [{ id: "Check", name: "Check" }],
      },
    ],
    { extraChanges: generated.extraChanges },
  );
  expect(partial.ok).toBe(true);
  if (!partial.ok) return;
  expect(
    validateProcessDraftResult(partial, { department: "org:sales", generatedBpmnPaths: [BPMN] }),
  ).toContainEqual({ reason: "incomplete_coverage", path: BPMN });
  const broken = await applyOperations(
    files(),
    [{ op: "addProcess", department: "org:sales", id: value.id, name: value.name, bpmn: BPMN }],
    {
      extraChanges: {
        upsert: [
          { path: BPMN, content: "broken XML" },
          { path: "catalog/unapproved.txt", content: "foreign" },
        ],
        delete: [],
      },
    },
  );
  expect(broken.ok).toBe(true);
  if (!broken.ok) return;
  const issues = validateProcessDraftResult(broken, {
    department: "org:sales",
    generatedBpmnPaths: [BPMN],
  });
  expect(issues).toContainEqual({ reason: "invalid_path", path: "catalog/unapproved.txt" });
  expect(issues).toContainEqual({ reason: "introduced_errors", path: "" });
});

test("unrelated inherited errors remain inherited while all authored CRLF/comments survive the targeted process addition", async () => {
  const base = new Map(files());
  base.set("catalog/legacy.c4v", 'system legacy "Legacy" { owner missing }');
  base.set(DSL, (base.get(DSL) ?? "").replaceAll("\n", "\r\n"));
  const result = await planProcessDraft(base, sequential(), { department: "org:sales" });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.applied.result.diagnostics.some(({ severity }) => severity === "error")).toBe(true);
  expect(result.applied.introduced.filter(({ severity }) => severity === "error")).toEqual([]);
  const written = result.applied.files.get(DSL) ?? "";
  expect(written.replaceAll("\r\n", "")).not.toContain("\n");
  expect(written).toContain("// keep this authored comment\r\n");
  expect(written).toContain("// keep this trailing comment\r\n");
});

/**
 * A draft of `lanes` lanes (one role each, `r_<n>`) and a chain of `tasks` tasks, on a workspace
 * of just the Sales department that declares the roles: no catalog file to relink after each
 * operation.
 */
function maximumDraft(lanes: number, tasks: number) {
  const roles = Array.from({ length: lanes }, (_, index) => `role r_${index} "Role ${index}" {}`);
  const base = fileSet({ [DSL]: `department sales "Sales" {\n${roles.join("\n")}\n}\n` });
  const taskIds = Array.from({ length: tasks }, (_, index) => `Task_${index}`);
  const chain = ["Start", ...taskIds, "End"];
  const value: ProcessDescription = {
    id: "max_flow",
    name: "Maximum supported draft",
    department: "org:sales",
    pool: { id: "Pool_max" },
    lanes: Array.from({ length: lanes }, (_, index) => ({
      id: `Lane_${index}`,
      name: `Role ${index}`,
      performer: `role:sales.r_${index}`,
    })),
    nodes: [
      { kind: "noneStart", id: "Start", lane: "Lane_0" },
      ...taskIds.map((id, index) => ({
        kind: "task" as const,
        id,
        name: `Task ${index}`,
        lane: `Lane_${index % lanes}`,
      })),
      { kind: "noneEnd", id: "End", lane: `Lane_${lanes - 1}` },
    ],
    flows: chain
      .slice(1)
      .map((target, index) => ({ id: `f_${index}`, source: chain[index] ?? "", target })),
    openPoints: [],
  };
  return { base, value };
}

// The maximum supported graph (PROCESS_DESCRIPTION_LIMITS: 32 lanes, 100 tasks) is one addProcess,
// one setLanePerformer per lane and one linkStep per task: 1 + 32 + 100 = 133 trusted pure
// operations, inside the interview's 200 and past the ordinary route's 50-operation shortcut.
// Less work per test: each limit is planned on its own, and the graph at both limits
// only generated. Planned at both limits, the draft re-parsed and relinked its 100 steps for each
// of the 32 lane performers, and the case took 5.3 s on a loaded CI runner.
test("the maximum of 32 lanes plans one trusted setLanePerformer per lane", async () => {
  const { base, value } = maximumDraft(PROCESS_DESCRIPTION_LIMITS.lanes, 1);
  const result = await planProcessDraft(base, value, { department: "org:sales" });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.operations.map(({ op }) => op)).toEqual([
    "addProcess",
    ...Array.from({ length: 32 }, () => "setLanePerformer"),
    "linkStep",
  ]);
  expect(result.applied.summaries).toHaveLength(34);
  const process = result.applied.result.model.elements["process:max_flow"];
  const lanes = process?.kind === "process" ? process.lanes : [];
  expect(Object.fromEntries(lanes.map(({ id, performer }) => [id, performer]))).toEqual(
    Object.fromEntries(value.lanes.map(({ id, performer }) => [id, performer])),
  );
});

test("the maximum of 100 tasks plans 102 trusted pure operations without the ordinary route's 50-operation shortcut", async () => {
  const { base, value } = maximumDraft(1, PROCESS_DESCRIPTION_LIMITS.tasks);
  const result = await planProcessDraft(base, value, { department: "org:sales" });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.operations).toHaveLength(102);
  expect(result.applied.summaries).toHaveLength(102);
  expect(result.applied.result.bpmnCoverage[0]?.mapped).toHaveLength(100);
  expect(result.applied.result.bpmnCoverage[0]?.unmapped).toEqual([]);
});

test("the graph at both limits generates its BPMN draft", () => {
  const { value } = maximumDraft(
    PROCESS_DESCRIPTION_LIMITS.lanes,
    PROCESS_DESCRIPTION_LIMITS.tasks,
  );
  expect(generateBpmn(value).ok).toBe(true);
});

test("task metadata never becomes an operation selector or rewrites unrelated department facts", async () => {
  const value = sequential();
  const description = {
    ...value,
    nodes: value.nodes.map((node) =>
      node.kind === "task" && node.id === "Check"
        ? {
            ...node,
            links: {
              ...node.links,
              op: "setDescription" as const,
              element: "org:sales" as const,
              description: "Injected unrelated text",
            },
          }
        : node,
    ),
  };
  const result = await planProcessDraft(files(), description, { department: "org:sales" });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.operations.map(({ op }) => op)).toEqual([
    "addProcess",
    "setLanePerformer",
    "setLanePerformer",
    "linkStep",
    "linkStep",
  ]);
  expect(result.applied.result.model.elements["org:sales"]).not.toHaveProperty("description");
});

test("DSL-only generation never turns an unknown effective performer into the owning department", async () => {
  const base = files(
    '  process order_flow "Unknown performer" {\n    lane known_lane { role clerk }\n    step unassigned "Capture" { system crm }\n  }\n',
  );
  const before = await compile(base);
  const process = before.model.elements["process:order_flow"];
  expect(process?.kind).toBe("process");
  if (process?.kind !== "process") return;
  const originalJourney = processJourney(before.model, process, before.stepSequences[process.key]);
  expect(originalJourney.steps[0]).not.toHaveProperty("performer");
  const result = await planProcessDiagram(base, process.key, { department: "org:sales" });
  if (result.ok) {
    const generated = result.applied.result.model.elements[process.key];
    if (generated?.kind !== "process") throw new Error("Missing generated process");
    const generatedJourney = processJourney(
      result.applied.result.model,
      generated,
      result.applied.result.stepSequences[process.key],
    );
    expect(generatedJourney.steps.map(({ id, performer }) => ({ id, performer }))).toEqual(
      originalJourney.steps.map(({ id, performer }) => ({ id, performer })),
    );
  }
  expect(result).toMatchObject({
    ok: false,
    reason: "invalid_context",
    issues: [{ reason: "unsupported_performer", path: "unassigned" }],
  });
  expect(result).not.toHaveProperty("extraChanges");
});

test("an explicitly authored department performer remains a department performer after DSL-only generation", async () => {
  const base = files(
    '  process order_flow "Explicit department" { step capture "Capture" { role sales } }\n',
  );
  const before = await compile(base);
  const process = before.model.elements["process:order_flow"];
  if (process?.kind !== "process") throw new Error("Missing process fixture");
  expect(processJourney(before.model, process).steps[0]?.performer).toBe("org:sales");
  const result = await planProcessDiagram(base, process.key, { department: "org:sales" });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const after = result.applied.result.model.elements[process.key];
  if (after?.kind !== "process") throw new Error("Missing generated process");
  expect(
    processJourney(
      result.applied.result.model,
      after,
      result.applied.result.stepSequences[process.key],
    ).steps[0]?.performer,
  ).toBe("org:sales");
});

test("DSL-only generation draws a lane for another department's existing role, read-only", async () => {
  const base = fileSet({
    ...Object.fromEntries(files().entries()),
    [DSL]: `department sales "Sales" {\n  role clerk "Clerk" {}\n  process order_flow "Order flow" {\n    step take "Take order" { role clerk }\n    step ship "Ship" { role logistics.shipping }\n  }\n}\n`,
    "departments/logistics/logistics.c4v":
      'department logistics "Logistics" {\n  role shipping "Shipping" {}\n}\n',
  });
  const result = await planProcessDiagram(base, "process:order_flow", { department: "org:sales" });
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  const generated = result.applied.result.model.elements["process:order_flow"];
  if (generated?.kind !== "process") throw new Error("Missing generated process");
  expect(generated.lanes.map(({ performer }) => performer)).toEqual([
    "role:sales.clerk",
    "role:logistics.shipping",
  ]);
  expect(
    result.applied.files.get("departments/logistics/logistics.c4v") ??
      base.get("departments/logistics/logistics.c4v"),
  ).toBe(base.get("departments/logistics/logistics.c4v"));
});

/**
 * Start → Loop_Join → Fork → (Draft, CRM writes | Price, ERP reads) → Merge → Review (ERP
 * reads and writes) → Loop_Split (repeat → Loop_Join | exit → End).
 */
function loopAroundParallel(): ProcessDescription {
  const value = sequential();
  const lane = "Lane_clerk";
  const task = (id: string, system: string, reads: boolean, writes: boolean) => ({
    id,
    kind: "task" as const,
    name: id,
    lane,
    links: {
      system: `element:${system}` as const,
      ...(reads ? { reads: ["data:order" as const] } : {}),
      ...(writes ? { writes: ["data:order" as const] } : {}),
    },
  });
  return {
    ...value,
    id: "loop_flow",
    lanes: [{ id: lane, name: "Clerk", performer: "role:sales.clerk" }],
    nodes: [
      { id: "Start", kind: "noneStart", lane },
      { id: "Loop_Join", kind: "loopJoin", loop: "Loop_Split", lane },
      {
        id: "Fork",
        kind: "parallelSplit",
        lane,
        pairedJoin: "Merge",
        branches: [{ flow: "fork_draft" }, { flow: "fork_price" }],
      },
      task("Draft", "crm", false, true),
      task("Price", "erp", true, false),
      { id: "Merge", kind: "parallelJoin", split: "Fork", lane },
      task("Review", "erp", true, true),
      {
        id: "Loop_Split",
        kind: "loopSplit",
        name: "Approved?",
        lane,
        join: "Loop_Join",
        repeat: { flow: "repeat", label: "No" },
        exit: { flow: "leave", label: "Yes" },
      },
      { id: "End", kind: "noneEnd", lane },
    ],
    flows: [
      { id: "begin", source: "Start", target: "Loop_Join" },
      { id: "enter", source: "Loop_Join", target: "Fork" },
      { id: "fork_draft", source: "Fork", target: "Draft" },
      { id: "fork_price", source: "Fork", target: "Price" },
      { id: "merge_draft", source: "Draft", target: "Merge" },
      { id: "merge_price", source: "Price", target: "Merge" },
      { id: "review", source: "Merge", target: "Review" },
      { id: "ask", source: "Review", target: "Loop_Split" },
      { id: "repeat", source: "Loop_Split", target: "Loop_Join" },
      { id: "leave", source: "Loop_Split", target: "End" },
    ],
  };
}
test("a loop around a parallel block is drafted, covered and gated, with reaching-definition handovers", async () => {
  const result = await planProcessDraft(files(), loopAroundParallel(), {
    department: "org:sales",
  });
  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result)}`);
  expect(result.applied.result.bpmnCoverage).toEqual([
    {
      process: "process:loop_flow",
      total: 3,
      mapped: ["Draft", "Price", "Review"],
      unmapped: [],
    },
  ]);
  expect(result.applied.introduced.some(({ severity }) => severity === "error")).toBe(false);
  const content = result.extraChanges.upsert[0]?.content ?? "";
  expect(content).toContain('<bpmn:parallelGateway id="Fork" gatewayDirection="Diverging">');
  expect(content).toContain('<bpmn:exclusiveGateway id="Loop_Join" gatewayDirection="Converging">');
  const process = result.applied.result.model.elements["process:loop_flow"];
  if (process?.kind !== "process") throw new Error("Missing drafted process");
  const journey = processJourney(
    result.applied.result.model,
    process,
    result.applied.result.stepSequences[process.key],
  );
  // Review, after the join, reads Draft's write. Price, on the parallel sibling branch, reaches
  // Draft's write only over the repeat flow, through Review, which rewrites the order on the ERP
  // first: Price reads Review's write (same system), no handover from Draft (ADR-0030). Review
  // reads its own write of the last pass too, also on the ERP.
  expect(journey.handovers.map(({ fromStep, toStep }) => [fromStep, toStep])).toEqual([
    ["Draft", "Review"],
  ]);
  expect(result.openPoints).toEqual([]);
  expect(result.summary.approximate).toBe(false);
});
