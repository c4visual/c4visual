import { generateBpmn, parseBpmnFiles } from "@c4visual/bpmn";
import { compile } from "@c4visual/engine";
import type {
  InterviewOperation,
  ProcessDescription,
  ProcessJoinApproximation,
} from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  KPI_SCORE_CATEGORIES,
  SCORE_CATEGORIES,
  type ScoringPopulation,
  scoredLiterals,
  scoreInterview,
  VALUE_STREAM_SCORE_CATEGORIES,
} from "../src/ai/eval/interview-score.ts";
import { matchCandidates, scoreFacts } from "../src/ai/eval/score-matching.ts";
import { scoreOperationShare } from "../src/ai/eval/score-operations.ts";

const PATH = "departments/sales/processes/fulfil.bpmn";
const DSL = `department sales "Sales" {
 role clerk "Clerk" { count 2 uses crm "Capture orders" }
 local system sheet "Worksheet" { vendor "Office" }
 local interface bridge sheet -> crm "Transfer" { protocol manual carries order }
 process fulfil "Fulfil order" {
  step A "Receive" { role clerk system crm writes order }
  step B "Deliver" { role clerk manual reads order }
 }
}`;
async function population(dsl = DSL, xml?: string): Promise<ScoringPopulation> {
  const files = new Map([
    ["c4visual.json", '{"dslVersion":"0"}'],
    [
      "catalog/base.c4v",
      'company demo "Demo" {} system crm "CRM" { owner sales } system erp "ERP" { owner sales } transactionData order "Order" {} masterData customer "Customer" { leading crm maintainedBy sales }',
    ],
    ["departments/sales/sales.c4v", dsl],
    [
      "departments/other/other.c4v",
      'department other "Other" { role outsider "Outside scope" {} }',
    ],
  ]);
  if (xml) files.set(PATH, xml);
  const compiled = await compile(files);
  expect(compiled.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  return { compiled, ...(xml ? { bpmn: await parseBpmnFiles(files, [PATH]) } : {}) };
}
const options = (
  expected: ScoringPopulation,
  actual = expected,
  activeOperations: readonly InterviewOperation[] = [],
) => ({ department: "org:sales" as const, expected, actual, activeOperations });
function graph(): ProcessDescription {
  return {
    id: "fulfil",
    name: "Fulfil order",
    department: "org:sales",
    pool: { id: "Pool" },
    lanes: [{ id: "Lane", name: "Clerk", performer: "role:sales.clerk" }],
    nodes: [
      { id: "Start", kind: "noneStart", lane: "Lane" },
      { id: "A", kind: "task", name: "Receive", lane: "Lane" },
      {
        id: "Split",
        kind: "xorSplit",
        name: "Route",
        lane: "Lane",
        pairedJoin: "Join",
        branches: [
          { flow: "f2", label: "Express" },
          { flow: "f3", label: "Regular" },
        ],
      },
      {
        id: "B",
        kind: "task",
        name: "Deliver",
        lane: "Lane",
        links: { manual: true, writes: ["data:order"] },
      },
      { id: "C", kind: "task", name: "Collect", lane: "Lane", links: { writes: ["data:order"] } },
      { id: "Join", kind: "xorJoin", lane: "Lane", split: "Split" },
      { id: "D", kind: "task", name: "Finish", lane: "Lane" },
      { id: "End", kind: "noneEnd", lane: "Lane" },
    ],
    flows: [
      { id: "f0", source: "Start", target: "A" },
      { id: "f1", source: "A", target: "Split" },
      { id: "f2", source: "Split", target: "B" },
      { id: "f3", source: "Split", target: "C" },
      { id: "f4", source: "B", target: "Join" },
      { id: "f5", source: "C", target: "Join" },
      { id: "f6", source: "Join", target: "D" },
      { id: "f7", source: "D", target: "End" },
    ],
    openPoints: [{ reason: "loop", statement: "Repeat a failed check later" }],
  };
}
function xmlOf(description = graph()) {
  const result = generateBpmn(description);
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result.xml;
}
const BPMN_DSL = DSL.replace(
  'process fulfil "Fulfil order" {',
  'process fulfil "Fulfil order" { bpmn "processes/fulfil.bpmn" lane Lane { role clerk }',
)
  .replace('step A "Receive" { role clerk', 'step A "Receive" {')
  .replace('step B "Deliver" { role clerk', 'step B "Deliver" {')
  .replace(
    'step B "Deliver" { manual reads order }',
    'step B "Deliver" { manual reads order writes order } step C "Collect" { writes order } step D "Finish" { reads order }',
  );

test("real compiled scoped populations have raw per-category counts without a passing grade", async () => {
  const expected = await population(),
    report = scoreInterview(options(expected));
  expect(report.version).toBe("interview-score/8");
  expect(report.categories.roles).toMatchObject({
    tp: 1,
    fp: 0,
    fn: 0,
    precision: 1,
    recall: 1,
    f1: 1,
  });
  expect(report.categories.usages.tp).toBe(1);
  expect(report.categories.localSystems.tp).toBe(1);
  expect(report.categories.localInterfaces.tp).toBe(1);
  expect(report.categories.maintenance.tp).toBe(1);
  expect(report.categories.steps.tp).toBe(2);
  expect(report.categories.links.tp).toBe(3);
  expect(report.categories.lanePerformers.tp).toBe(2);
  expect(report.categories.order.tp).toBe(1);
  expect(report.categories.branches).toMatchObject({
    tp: 0,
    fp: 0,
    fn: 0,
    precision: null,
    recall: null,
    f1: null,
  });
  expect(report.integration).toMatchObject({
    workflow: "not_run",
    findingsParityAfterMerge: "not_run",
    d4: "applied_by_interview_d4",
  });
  expect(report).not.toHaveProperty("pass");
  expect(report).not.toHaveProperty("overall");
  expect(report.coverage.actual[0]).toMatchObject({ kind: "dsl_only", manual: ["B"], ratio: null });
});

test("invented roles penalize precision and missing role counts/purposes are not credited", async () => {
  const expected = await population(),
    actual = await population(
      DSL.replace("count 2", "count 4")
        .replace('"Capture orders"', '"Invented purpose"')
        .replace(" local system", ' role invented "Invented" {} local system'),
    );
  const r = scoreInterview(options(expected, actual));
  expect(r.categories.roles).toMatchObject({ tp: 0, fp: 2, fn: 1, precision: 0, recall: 0, f1: 0 });
  expect(r.categories.usages).toMatchObject({ tp: 0, fp: 1, fn: 1 });
});

test("an archived process (lifecycle end_of_life, #272) is out of scope on both sides", async () => {
  const archived = DSL.replace(
    " process fulfil",
    ' process old "Fax intake" { properties { lifecycle "end_of_life" } step F "Type in" { manual } }\n process fulfil',
  );
  const plain = await population();
  const withArchived = await population(archived);
  // The golden's archived process asks nothing of the interview, and one drafted counts nothing.
  expect(scoreInterview(options(withArchived, plain))).toEqual(
    scoreInterview(options(plain, plain)),
  );
  expect(scoreInterview(options(plain, withArchived)).categories).toEqual(
    scoreInterview(options(plain, plain)).categories,
  );
});

test("unmatched claims keep their aliased signatures and name the differing fields", async () => {
  const expected = await population(),
    actual = await population(
      DSL.replaceAll("role clerk", "role sales_clerk")
        .replace("count 2", "count 3")
        .replace('step A "Receive"', 'step A "Accept"')
        .replace("sales_clerk manual reads", "sales_clerk reads"),
    );
  const r = scoreInterview(options(expected, actual));
  // The generated role ID matched by name: the actual claim carries the expected key.
  expect(r.matching.elements.matches).toContainEqual({
    expected: "role:sales.clerk",
    actual: "role:sales.sales_clerk",
    method: "normalized_name",
  });
  expect(r.categories.roles).toMatchObject({ tp: 0, fp: 1, fn: 1 });
  expect(r.categories.roles.unmatchedClaims).toEqual({
    expected: [
      {
        id: "role:sales.clerk",
        claim: { key: "role:sales.clerk", name: "clerk", count: 2, description: null },
      },
    ],
    actual: [
      {
        id: "role:sales.sales_clerk",
        claim: { key: "role:sales.clerk", name: "clerk", count: 3, description: null },
      },
    ],
    differences: [
      { expected: "role:sales.clerk", actual: "role:sales.sales_clerk", fields: ["count"] },
    ],
  });
  expect(r.categories.steps).toMatchObject({ tp: 0, fp: 2, fn: 2 });
  expect(r.categories.steps.unmatchedClaims?.actual).toContainEqual({
    id: "process:fulfil/A",
    claim: {
      process: "process:fulfil",
      step: "process:fulfil/A",
      name: "accept",
      manual: false,
      description: null,
    },
  });
  expect(r.categories.steps.unmatchedClaims?.differences).toEqual([
    { expected: "process:fulfil/A", actual: "process:fulfil/A", fields: ["name"] },
    { expected: "process:fulfil/B", actual: "process:fulfil/B", fields: ["manual"] },
  ]);
  // Matched categories keep no claims; a correct run carries no literal beyond its matches.
  expect(r.categories.usages.unmatchedClaims).toEqual({
    expected: [],
    actual: [],
    differences: [],
  });
});

test("an unmatched claim with several same-identity candidates stays unpaired", () => {
  const layout = { fields: ["key", "count"], identity: ["key"] };
  const score = scoreFacts(
    [{ id: "e", signature: '["k",1]' }],
    [
      { id: "a1", signature: '["k",2]' },
      { id: "a2", signature: '["k",3]' },
    ],
    layout,
  );
  expect(score.unmatchedClaims?.actual.map((c) => c.claim)).toEqual([
    { key: "k", count: 2 },
    { key: "k", count: 3 },
  ]);
  expect(score.unmatchedClaims?.differences).toEqual([]);
  expect(() => scoreFacts([{ id: "e", signature: '["k"]' }], [], layout)).toThrow(
    "Signature does not match its claim layout",
  );
});

test("omissions and wrong links remain separate false negatives and false positives", async () => {
  const expected = await population(),
    actual = await population(
      DSL.replace("system crm writes order", "system erp writes order").replace(
        ' local interface bridge sheet -> crm "Transfer" { protocol manual carries order }',
        "",
      ),
    );
  const r = scoreInterview(options(expected, actual));
  expect(r.categories.localInterfaces).toMatchObject({
    tp: 0,
    fp: 0,
    fn: 1,
    precision: null,
    recall: 0,
    f1: 0,
  });
  expect(r.categories.links).toMatchObject({ tp: 2, fp: 1, fn: 1 });
});

test("DSL source order and effective explicit performers are semantic facts", async () => {
  const expected = await population(),
    actual = await population(
      DSL.replace(
        `step A "Receive" { role clerk system crm writes order }
  step B "Deliver" { role clerk manual reads order }`,
        `step B "Deliver" { role clerk manual reads order }
 step A "Receive" { role sales system crm writes order }`,
      ),
    );
  const r = scoreInterview(options(expected, actual));
  expect(r.categories.steps).toMatchObject({ tp: 2, fp: 0, fn: 0 });
  expect(r.categories.order).toMatchObject({ tp: 0, fp: 1, fn: 1 });
  expect(r.categories.lanePerformers).toMatchObject({ tp: 1, fp: 1, fn: 1 });
});

test("the own department as performer (the unknown-performer lane) equals no performer (interview-score/5)", async () => {
  const unknown = DSL.replace('step A "Receive" { role clerk', 'step A "Receive" {'),
    expected = await population(unknown);
  // The interview draws a step nobody named in the department lane.
  const department = await population(
    DSL.replace('step A "Receive" { role clerk', 'step A "Receive" { role sales'),
  );
  expect(scoreInterview(options(expected, department)).categories.lanePerformers).toMatchObject({
    tp: 2,
    fp: 0,
    fn: 0,
  });
  // A named role is a claim of its own: the department lane does not stand in for it.
  expect(
    scoreInterview(options(await population(), department)).categories.lanePerformers,
  ).toMatchObject({ tp: 1, fp: 1, fn: 1 });
  // Another department is no unknown-performer fallback.
  const other = await population(
    DSL.replace('step A "Receive" { role clerk', 'step A "Receive" { role other.outsider'),
  );
  expect(scoreInterview(options(expected, other)).categories.lanePerformers).toMatchObject({
    tp: 1,
    fp: 1,
    fn: 1,
  });
});

test("unique normalized names match changed generated IDs and remap actual links and order", async () => {
  const expected = await population(),
    actual = await population(
      DSL.replaceAll("clerk", "new_clerk")
        .replaceAll("fulfil", "new_process")
        .replaceAll("step A", "step NewA")
        .replaceAll("step B", "step NewB"),
    );
  const r = scoreInterview(options(expected, actual));
  for (const category of SCORE_CATEGORIES) expect(r.categories[category].fp, category).toBe(0);
  expect(
    r.matching.elements.matches.some(
      (m) => m.actual === "role:sales.new_clerk" && m.method === "normalized_name",
    ),
  ).toBe(true);
  expect(r.matching.steps[0]?.matches).toContainEqual({
    expected: "process:fulfil/A",
    actual: "process:new_process/NewA",
    method: "normalized_name",
  });
});

test("normalized-name collisions are explicit ambiguity, not greedy credit", async () => {
  const expected = await population(
      'department sales "Sales" { role first "Lead-handler" {} role second "Lead handler" {} }',
    ),
    actual = await population(
      'department sales "Sales" { role third "Léad handler" {} role fourth "Lead.handler" {} }',
    );
  const r = scoreInterview(options(expected, actual));
  expect(r.categories.roles).toMatchObject({ tp: 0, fp: 2, fn: 2 });
  expect(r.matching.elements.ambiguities).toEqual([
    {
      kind: "role",
      name: "lead handler",
      expected: ["role:sales.first", "role:sales.second"],
      actual: ["role:sales.fourth", "role:sales.third"],
    },
  ]);
});

test("actual BPMN task branches, native gateway types and authored labels are measured separately", async () => {
  const expected = await population(BPMN_DSL, xmlOf()),
    actual = await population(
      BPMN_DSL,
      xmlOf()
        .replaceAll("exclusiveGateway", "parallelGateway")
        .replace('name="Express"', 'name="Wrong"'),
    );
  const r = scoreInterview(options(expected, actual));
  expect(r.categories.branches.tp).toBeGreaterThan(0);
  expect(r.categories.branches.fp).toBe(0);
  expect(r.categories.gatewayTypes).toMatchObject({ tp: 0, fp: 2, fn: 2 });
  expect(r.categories.branchLabels).toMatchObject({ tp: 1, fp: 1, fn: 1 });
  expect(r.coverage.actual[0]).toMatchObject({
    total: 4,
    mapped: ["A", "B", "C", "D"],
    manual: ["B"],
    ratio: 1,
  });
  expect(r.structure.bpmn.actual[0]?.status).toBe("measured");
});

test("BPMN order follows flows even when array/drawing order differs", async () => {
  const expected = await population(BPMN_DSL, xmlOf()),
    r = scoreInterview(options(expected));
  const doc = expected.bpmn?.get(PATH);
  if (!doc?.ok) throw new Error("No parsed fixture");
  const permuted: ScoringPopulation = {
    ...expected,
    bpmn: new Map([
      [
        PATH,
        {
          ...doc,
          document: {
            ...doc.document,
            flowNodes: [...doc.document.flowNodes].reverse(),
            sequenceFlows: [...doc.document.sequenceFlows].reverse(),
          },
        },
      ],
    ]),
  };
  expect(scoreInterview(options(expected, permuted))).toEqual(r);
  expect(r.categories.order.matches.some((m) => m.expected.includes("B->C"))).toBe(false);
});

test("missing parsed BPMN is explicitly unmeasured, never an inferred gateway pass", async () => {
  const expected = await population(BPMN_DSL, xmlOf());
  const r = scoreInterview(options(expected, { compiled: expected.compiled }));
  expect(r.structure.bpmn.actual[0]).toMatchObject({ status: "not_run", reason: "not_supplied" });
  expect(r.categories.gatewayTypes).toMatchObject({ tp: 0, fp: 0, fn: 2 });
});

test("active-operation denominator and typed approximation evidence survive JSON without becoming findings", async () => {
  // Evidence of a draft stored by an older version, whose analysis picked one writer.
  const expected = await population(BPMN_DSL, xmlOf()),
    points: readonly ProcessJoinApproximation[] = [
      {
        kind: "approximation",
        reason: "multiple_branch_writers",
        process: `process:${graph().id}`,
        split: "Split",
        join: "Join",
        data: "data:order",
        writers: ["B", "C"],
      },
    ];
  const operations: InterviewOperation[] = [
    { op: "addRole", department: "org:sales", id: "clerk", name: "Clerk" },
    {
      op: "writeDepartmentText",
      mode: "append",
      path: "departments/sales/sales.c4v",
      text: "// note",
    },
  ];
  const actual: ScoringPopulation = {
    ...expected,
    openPoints: [
      ...points,
      { kind: "unsupported", reason: "loop", statement: "Never fabricate a loop" },
    ],
    processSummaries: [
      { process: "process:fulfil", tasks: 4, lanes: 1, approximate: true, openPoints: points },
    ],
  };
  const report = scoreInterview({
    ...options(expected, actual, operations),
    measurements: { turns: 3, calls: 5, inputTokens: 110, outputTokens: 40, unknownCalls: 1 },
  });
  expect(report.freeText).toMatchObject({
    denominator: "semantic_mutation_targets",
    total: 2,
    count: 1,
    share: 0.5,
    rawOperationCount: 2,
    rawTextOperationCount: 1,
    complete: true,
  });
  expect(report.evidence.actual.processSummaries[0]?.openPoints).toEqual(points);
  expect(report.measurements).toEqual({
    turns: 3,
    calls: 5,
    inputTokens: 110,
    outputTokens: 40,
    unknownCalls: 1,
  });
  expect(JSON.parse(JSON.stringify(report))).toEqual(report);
});

test("empty categories are undefined rates and invalid raw measurements refuse", async () => {
  const expected = await population('department sales "Sales" {}');
  const r = scoreInterview(options(expected));
  expect(r.categories.roles).toMatchObject({
    expected: 0,
    actual: 0,
    tp: 0,
    fp: 0,
    fn: 0,
    precision: null,
    recall: null,
    f1: null,
  });
  expect(r.freeText.share).toBeNull();
  expect(() => scoreInterview({ ...options(expected), measurements: { turns: -1 } })).toThrow(
    "Invalid raw",
  );
});

test("whole report is stable across compiled model insertion order and repeated calls without mutation", async () => {
  const expected = await population(),
    before = JSON.stringify(expected),
    report = scoreInterview(options(expected));
  const compiled = {
    ...expected.compiled,
    model: {
      elements: Object.fromEntries(Object.entries(expected.compiled.model.elements).reverse()),
    },
  };
  expect(scoreInterview(options(expected, { compiled }))).toEqual(report);
  expect(scoreInterview(options(expected))).toEqual(report);
  expect(JSON.stringify(expected)).toBe(before);
});

describe("literal claims compare whitespace-collapsed (interview-score/4)", () => {
  // The golden Order-to-Cash description is a text block: its line break is layout that a chat
  // answer cannot carry. Case, punctuation and wording stay literal.
  const BLOCK = `process fulfil "Fulfil order" {
  description """
    Receive the order.
    Deliver it.
    """`;
  const literalDsl = (process: string, purpose = "Capture orders") =>
    DSL.replace('process fulfil "Fulfil order" {', process).replace(
      '"Capture orders"',
      JSON.stringify(purpose),
    );
  let expected: ScoringPopulation;
  beforeAll(async () => {
    expected = await population(literalDsl(BLOCK));
  });
  const score = async (process: string, purpose?: string) =>
    scoreInterview(options(expected, await population(literalDsl(process, purpose)))).categories;

  test("a one-line answer matches the two-line text block, and spacing does not count", async () => {
    expect(scoredLiterals(expected.compiled, "org:sales")).toEqual([
      "Capture orders",
      "Receive the order. Deliver it.",
    ]);
    const categories = await score(
      'process fulfil "Fulfil order" { description "Receive the order. Deliver it."',
      "  Capture   orders ",
    );
    expect(categories.processes).toMatchObject({ tp: 1, fp: 0, fn: 0 });
    expect(categories.usages).toMatchObject({ tp: 1, fp: 0, fn: 0 });
  });

  test.each([
    ["a changed word", "Receive the order. Ship it.", "Capture order"],
    ["a changed case", "receive the order. Deliver it.", "capture orders"],
    ["changed punctuation", "Receive the order, deliver it.", "Capture orders."],
  ])("%s still fails", async (_case, description, purpose) => {
    const categories = await score(
      `process fulfil "Fulfil order" { description ${JSON.stringify(description)}`,
      purpose,
    );
    expect(categories.processes).toMatchObject({ tp: 0, fp: 1, fn: 1 });
    expect(categories.usages).toMatchObject({ tp: 0, fp: 1, fn: 1 });
  });
});

describe("fact and identity boundaries", () => {
  test("duplicate canonical IDs refuse and exact keys precede conservative names", () => {
    expect(() =>
      matchCandidates(
        [
          { id: "a", kind: "role", name: "N" },
          { id: "a", kind: "role", name: "N" },
        ],
        [],
      ),
    ).toThrow("Duplicate");
    expect(
      matchCandidates(
        [{ id: "a", kind: "role", name: "Old" }],
        [{ id: "a", kind: "role", name: "New" }],
      ).matches,
    ).toEqual([{ expected: "a", actual: "a", method: "key" }]);
  });
  test("distinct identical gateway claims preserve multiplicity so invented extras penalize precision", () => {
    expect(
      scoreFacts(
        [{ id: "expected", signature: "same" }],
        [
          { id: "actual1", signature: "same" },
          { id: "actual2", signature: "same" },
        ],
      ),
    ).toMatchObject({ tp: 1, fp: 1, fn: 0, precision: 0.5 });
  });
});

test("real BPMN flow reversal changes ordering without relying on diagram coordinates", async () => {
  const expected = await population(BPMN_DSL, xmlOf());
  const description = graph();
  const actualDescription = {
    ...description,
    flows: description.flows.map((f) => ({
      ...f,
      source: f.source === "A" ? "D" : f.source === "D" ? "A" : f.source,
      target: f.target === "A" ? "D" : f.target === "D" ? "A" : f.target,
    })),
  };
  const actual = await population(BPMN_DSL, xmlOf(actualDescription));
  const report = scoreInterview(options(expected, actual));
  expect(report.categories.steps.fp).toBe(0);
  expect(report.categories.order.fp).toBeGreaterThan(0);
  expect(report.categories.order.fn).toBeGreaterThan(0);
  expect(report.categories.order.matches.some((m) => m.expected.includes("B->C"))).toBe(false);
});

test("manual BPMN tasks count toward coverage even if their DSL mapping is missing", async () => {
  const xml = xmlOf().replace(/<bpmn:task id="B"[\s\S]*?<\/bpmn:task>/u, (block) =>
    block.replaceAll("bpmn:task", "bpmn:manualTask"),
  );
  const expected = await population(BPMN_DSL, xml);
  // Canonical coverage must detect the missing mapping: its expected diagnostic is fixture evidence.
  const files = new Map([
    ["c4visual.json", '{"dslVersion":"0"}'],
    [
      "catalog/base.c4v",
      'company demo "Demo" {} system crm "CRM" {owner sales} transactionData order "Order" {}',
    ],
    [
      "departments/sales/sales.c4v",
      'department sales "Sales" { role clerk "Clerk" {} process fulfil "Fulfil order" { bpmn "processes/fulfil.bpmn" lane Lane {role clerk} step A "Receive" {} step C "Collect" {} step D "Finish" {} } }',
    ],
    [PATH, xml],
  ]);
  const compiled = await compile(files);
  expect(compiled.diagnostics.some((d) => d.code === "C4V-PR-004")).toBe(true);
  const actual = { compiled, bpmn: await parseBpmnFiles(files, [PATH]) };
  const report = scoreInterview(options(expected, actual));
  expect(report.coverage.actual[0]).toMatchObject({
    total: 4,
    mapped: ["A", "C", "D"],
    unmapped: ["B"],
    manualBpmn: ["B"],
    mappedManualBpmn: [],
    unmappedManualBpmn: ["B"],
    ratio: 0.75,
  });
  expect(report.categories.steps.fn).toBeGreaterThan(0);
});

test("different-department omissions never erase target false negatives and scope must name a department", async () => {
  const expected = await population(),
    actual = await population('department sales "Sales" {}');
  expect(scoreInterview(options(expected, actual)).categories.roles).toMatchObject({
    tp: 0,
    fp: 0,
    fn: 1,
  });
  expect(() => scoreInterview({ ...options(expected), department: "org:demo" })).toThrow(
    "Expected scoring department",
  );
});

test("semantic target denominator resists repeated and overwritten setter padding on the same real output", async () => {
  const actual = await population();
  const text: InterviewOperation = {
    op: "writeDepartmentText",
    mode: "append",
    path: "departments/sales/sales.c4v",
    text: "// note",
  };
  const final: InterviewOperation = { op: "updateRole", role: "role:sales.clerk", count: 2 };
  const minimal = scoreInterview(options(actual, actual, [text, final]));
  const padded = scoreInterview(
    options(actual, actual, [
      text,
      { ...text, text: "// another block" },
      { ...final, count: 1 },
      { ...final, count: 100 },
      final,
      final,
    ]),
  );
  expect(padded.freeText).toMatchObject({
    total: 2,
    count: 1,
    share: 0.5,
    rawOperationCount: 6,
    rawTextOperationCount: 2,
    complete: true,
  });
  expect(padded.freeText.units).toEqual(minimal.freeText.units);
  expect(padded.freeText.share).toBe(minimal.freeText.share);
  const wrong = await population(DSL.replace("count 2", "count 9"));
  const report = scoreInterview(options(actual, wrong));
  expect(report.categories.roles).toMatchObject({ tp: 0, fp: 1, fn: 1 });
  expect(report.identityCoverage.roles).toMatchObject({ tp: 1, fp: 0, fn: 0 });
});

test("unresolved auto IDs make normalization explicitly incomplete instead of guessing", async () => {
  const actual = await population();
  const r = scoreInterview(
    options(actual, actual, [
      { op: "addRole", department: "org:sales", name: "Not in actual model" },
    ]),
  );
  expect(r.freeText).toMatchObject({
    complete: false,
    total: 0,
    share: null,
    unresolved: [{ index: 0, op: "addRole", reason: "ambiguous_or_missing_target" }],
  });
});

test("an actual extra serial gateway remains a false positive despite the same task reachability", async () => {
  const xml = xmlOf(),
    expected = await population(BPMN_DSL, xml);
  const actualXml = xml
    .replace(
      "</bpmn:process>",
      '<bpmn:exclusiveGateway id="Extra" /><bpmn:sequenceFlow id="extra_flow" sourceRef="Join" targetRef="Extra" /></bpmn:process>',
    )
    .replace('id="f6" sourceRef="Join"', 'id="f6" sourceRef="Extra"');
  const actual = await population(BPMN_DSL, actualXml),
    r = scoreInterview(options(expected, actual));
  expect(r.categories.order.fp).toBe(0);
  expect(r.categories.order.fn).toBe(0);
  expect(r.categories.gatewayTypes).toMatchObject({
    expected: 2,
    actual: 3,
    tp: 2,
    fp: 1,
    fn: 0,
    precision: 2 / 3,
  });
});

test("raw parsed self-loops are explicitly unsupported even when the compiler drops the edge", async () => {
  const description: ProcessDescription = {
    ...graph(),
    nodes: [
      { id: "Start", kind: "noneStart", lane: "Lane" },
      { id: "A", kind: "task", name: "Receive", lane: "Lane", links: { manual: true } },
      { id: "End", kind: "noneEnd", lane: "Lane" },
    ],
    flows: [
      { id: "first_flow", source: "Start", target: "A" },
      { id: "last_flow", source: "A", target: "End" },
    ],
    openPoints: [],
  };
  const dsl =
    'department sales "Sales" {role clerk "Clerk" {} process fulfil "Fulfil order" {bpmn "processes/fulfil.bpmn" lane Lane {role clerk} step A "Receive" {manual}}}';
  const xml = xmlOf(description),
    expected = await population(dsl, xml),
    actual = await population(
      dsl,
      xml.replace(
        "</bpmn:process>",
        '<bpmn:sequenceFlow id="Loop" sourceRef="A" targetRef="A" /></bpmn:process>',
      ),
    );
  const parsed = actual.bpmn?.get(PATH);
  expect(parsed?.ok).toBe(true);
  if (!parsed?.ok) throw new Error("Actual loop fixture must parse");
  expect(parsed.document.sequenceFlows).toContainEqual(
    expect.objectContaining({ id: "Loop", source: "A", target: "A" }),
  );
  expect(actual.compiled.model.elements["process:fulfil"]).toEqual(
    expected.compiled.model.elements["process:fulfil"],
  );
  expect(actual.compiled.stepSequences).toEqual(expected.compiled.stepSequences);
  expect(actual.compiled.bpmnCoverage).toEqual(expected.compiled.bpmnCoverage);
  const report = scoreInterview(options(expected, actual));
  expect(report.structure.bpmn.actual[0]).toMatchObject({
    status: "not_run",
    reason: "unsupported_cycle",
    cycleEdges: [{ id: "Loop", source: "A", target: "A" }],
  });
  expect(report.structure.actual[0]).toMatchObject({
    status: "not_run",
    reason: "unsupported_cycle",
  });
});

test("a generated parallel block is measured; a generated loop stays explicitly unsupported", async () => {
  const base = graph();
  const fork = (kind: "parallel" | "loop"): ProcessDescription => ({
    ...base,
    nodes:
      kind === "parallel"
        ? [
            ...base.nodes.filter(({ id }) => id !== "Split" && id !== "Join"),
            {
              id: "Split",
              kind: "parallelSplit",
              lane: "Lane",
              pairedJoin: "Join",
              branches: [{ flow: "f2" }, { flow: "f3" }],
            },
            { id: "Join", kind: "parallelJoin", lane: "Lane", split: "Split" },
          ]
        : [
            ...base.nodes.filter(({ kind }) => kind !== "xorSplit" && kind !== "xorJoin"),
            { id: "Again", kind: "loopJoin", lane: "Lane", loop: "Done" },
            {
              id: "Done",
              kind: "loopSplit",
              name: "Complete?",
              lane: "Lane",
              join: "Again",
              repeat: { flow: "back", label: "No" },
              exit: { flow: "f6", label: "Yes" },
            },
          ],
    flows:
      kind === "parallel"
        ? base.flows
        : [
            { id: "f0", source: "Start", target: "A" },
            { id: "f1", source: "A", target: "Again" },
            { id: "f2", source: "Again", target: "B" },
            { id: "f4", source: "B", target: "C" },
            { id: "f5", source: "C", target: "Done" },
            { id: "back", source: "Done", target: "Again" },
            { id: "f6", source: "Done", target: "D" },
            { id: "f7", source: "D", target: "End" },
          ],
    openPoints: [],
  });
  const parallel = await population(BPMN_DSL, xmlOf(fork("parallel")));
  const measured = scoreInterview(options(parallel));
  expect(measured.structure.bpmn.actual[0]?.status).toBe("measured");
  expect(measured.categories.gatewayTypes).toMatchObject({ tp: 2, fp: 0, fn: 0 });
  const looped = await population(BPMN_DSL, xmlOf(fork("loop")));
  const report = scoreInterview(options(looped));
  expect(report.structure.bpmn.actual[0]).toMatchObject({
    status: "not_run",
    reason: "unsupported_cycle",
  });
  const edges = report.structure.bpmn.actual[0]?.cycleEdges?.map(({ id }) => id);
  expect(edges).toContain("back");
});

test("a KPI-focus draft with key-user field operations scores complete", async () => {
  const { compiled } = await population();
  const share = scoreOperationShare(
    [
      { op: "addField", data: "data:order", name: "Nummer" },
      { op: "setElementField", element: "field:order.nummer", description: "Die Nummer." },
    ],
    compiled.model,
    "org:sales",
  );
  expect(share.complete).toBe(true);
  expect(share.unresolved).toEqual([]);
  expect(share.total).toBe(2);
  // Any other setElementField stays a catalog operation without a target.
  const stray = scoreOperationShare(
    [{ op: "setElementField", element: "element:crm", description: "Fremd" }],
    compiled.model,
    "org:sales",
  );
  expect(stray.complete).toBe(false);
});

describe("KPI, report and field populations (interview-score/6)", () => {
  // The department's KPIs and reports (business statements only) and the fields of the data the
  // key-user field exception opens to it: a group it maintains and a record its step writes.
  const CATALOG = [
    'company demo "Demo" {} system crm "CRM" { owner sales } system erp "ERP" { owner sales }',
    'masterData customer "Customer" {',
    '  group sales "Sales data" { leading crm maintainedBy sales',
    '    field segment "Segment" { type code value "A" "Large" value "B" } }',
    '  group finance "Finance data" { leading erp maintainedBy other',
    '    field rating "Rating" { description "Not this department field." } } }',
    'transactionData order "Order" { origin erp',
    '  field number "Order number" { key }',
    '  field amount "Amount" { type amount unit "EUR" } }',
  ].join("\n");
  const KPI_DSL = `department sales "Sales" {
 role clerk "Clerk" { count 2 }
 process fulfil "Fulfil order" { step A "Receive" { role clerk system crm writes order } }
 measure intake "Order intake" {
  description "Orders entered in the month."
  aliases "Intake", "Bookings"
  unit "EUR"
  direction up
  target "1 M EUR a month"
  caveat "Cancellations count in their own month."
  question "How many orders came in?"
  from order.amount
  aggregation sum
 }
 report monthly "Monthly sales report" {
  description "Intake of the last month."
  system erp
  measures intake, umsatz
  recipients clerk, other
  trigger schedule "monthly"
 }
}`;
  async function kpis(dsl = KPI_DSL, catalog = CATALOG): Promise<ScoringPopulation> {
    const compiled = await compile(
      new Map([
        ["c4visual.json", '{"dslVersion":"0"}'],
        ["catalog/base.c4v", catalog],
        ["departments/sales/sales.c4v", dsl],
        [
          "departments/other/other.c4v",
          'department other "Other" { measure umsatz "Umsatz" { description "Other KPI." } }',
        ],
      ]),
    );
    expect(compiled.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    return { compiled };
  }
  let expected: ScoringPopulation;
  beforeAll(async () => {
    expected = await kpis();
  });

  test("a faithful draft scores every KPI, report and field, and data links are not claims", async () => {
    // The interview never drafts a KPI's data links (ADR-0017): a draft without them is faithful.
    const actual = await kpis(KPI_DSL.replace(" from order.amount\n aggregation sum\n", ""));
    const r = scoreInterview(options(expected, actual));
    expect(KPI_SCORE_CATEGORIES).toEqual(["measures", "reports", "fields"]);
    for (const category of KPI_SCORE_CATEGORIES)
      expect(r.categories[category], category).toMatchObject({ fp: 0, fn: 0, precision: 1 });
    expect(r.categories.measures.tp).toBe(1);
    expect(r.categories.reports.tp).toBe(1);
    // The maintained group's field and both fields of the written record; not another's group.
    expect(r.categories.fields.matches.map((m) => m.expected)).toEqual([
      "field:customer.segment",
      "field:order.amount",
      "field:order.number",
    ]);
    expect(r.identityCoverage.measures).toMatchObject({ tp: 1, fp: 0, fn: 0 });
    expect(r.identityCoverage.reports).toMatchObject({ tp: 1, fp: 0, fn: 0 });
    // The approved populations are unchanged by the new ones.
    expect(Object.keys(r.categories)).toEqual([
      ...SCORE_CATEGORIES,
      ...KPI_SCORE_CATEGORIES,
      ...VALUE_STREAM_SCORE_CATEGORIES,
    ]);
  });

  test("a wrong statement is FP+FN, an invented KPI is FP and a renamed id still matches by name", async () => {
    const actual = await kpis(
      KPI_DSL.replace("measure intake", "measure auftragseingang")
        .replace("measures intake,", "measures auftragseingang,")
        .replace('target "1 M EUR a month"', 'target "2 M EUR a month"')
        .replace('trigger schedule "monthly"', 'trigger schedule "weekly"')
        .replace(" report monthly", ' measure invented "Invented" {} report monthly'),
    );
    const r = scoreInterview(options(expected, actual));
    expect(r.matching.elements.matches).toContainEqual({
      expected: "measure:intake",
      actual: "measure:auftragseingang",
      method: "normalized_name",
    });
    expect(r.categories.measures).toMatchObject({ tp: 0, fp: 2, fn: 1, precision: 0, recall: 0 });
    expect(r.categories.measures.unmatchedClaims?.differences).toEqual([
      { expected: "measure:intake", actual: "measure:auftragseingang", fields: ["target"] },
    ]);
    // The report's own KPI reference is aliased to the matched key: only its rhythm differs.
    expect(r.categories.reports).toMatchObject({ tp: 0, fp: 1, fn: 1 });
    expect(r.categories.reports.unmatchedClaims?.differences).toEqual([
      { expected: "report:monthly", actual: "report:monthly", fields: ["trigger"] },
    ]);
  });

  test("a changed field meaning or code list is FP+FN; a field only one side opens is still in scope", async () => {
    const actual = await kpis(
      // No process writes the order on the actual side, and the segment's code B got a label.
      KPI_DSL.replace(
        ' process fulfil "Fulfil order" { step A "Receive" { role clerk system crm writes order } }\n',
        "",
      ),
      CATALOG.replace('value "B" }', 'value "B" "Small" }').replace(
        'field number "Order number" { key }',
        'field number "Order number" { key description "Invented meaning." }',
      ),
    );
    const r = scoreInterview(options(expected, actual));
    expect(r.categories.fields).toMatchObject({ expected: 3, actual: 3, tp: 1, fp: 2, fn: 2 });
    expect(
      r.categories.fields.unmatchedClaims?.differences.map((d) => [d.expected, d.fields]),
    ).toEqual([
      ["field:customer.segment", ["values"]],
      ["field:order.number", ["description"]],
    ]);
  });

  test("an added field matches by its name within its object only", async () => {
    const withField = (id: string) =>
      CATALOG.replace(
        'field segment "Segment"',
        `field ${id} "Region" { description "Sales region." } field segment "Segment"`,
      );
    const golden = await kpis(KPI_DSL, withField("region")),
      actual = await kpis(KPI_DSL, withField("vertriebsregion"));
    const r = scoreInterview(options(golden, actual));
    expect(r.matching.fields.matches).toContainEqual({
      expected: "field:customer.region",
      actual: "field:customer.vertriebsregion",
      method: "normalized_name",
    });
    expect(r.categories.fields).toMatchObject({ tp: 4, fp: 0, fn: 0 });
  });
});

describe("stage and follow-up populations (interview-score/8)", () => {
  // A process's place on a value stream and its declared follow-ups (ADR-0017 update 2026-12-06):
  // one claim per stage and per follow-up, the follow-up also another department's process.
  const CATALOG = [
    'company demo "Demo" {}',
    'valueStream o2c "Order-to-Cash" { stage offer "Offer" stage order "Order" stage ship "Ship" }',
  ].join("\n");
  const DSL = `department sales "Sales" {
 process quote "Quote" { category core stage o2c.offer triggers take }
 process take "Take order" { category core stage o2c.order triggers other_ship }
}`;
  async function streams(dsl = DSL): Promise<ScoringPopulation> {
    const compiled = await compile(
      new Map([
        ["c4visual.json", '{"dslVersion":"0"}'],
        ["catalog/base.c4v", CATALOG],
        ["departments/sales/sales.c4v", dsl],
        [
          "departments/other/other.c4v",
          'department other "Other" { process other_ship "Ship" { category core stage o2c.ship } }',
        ],
      ]),
    );
    expect(compiled.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    return { compiled };
  }

  test("a faithful draft scores every stage and follow-up of the department", async () => {
    const expected = await streams();
    const r = scoreInterview(options(expected, await streams()));
    expect(VALUE_STREAM_SCORE_CATEGORIES).toEqual(["stages", "followUps"]);
    expect(r.categories.stages).toMatchObject({ tp: 2, fp: 0, fn: 0, precision: 1 });
    // The follow-up in another department counts like one in the own department.
    expect(r.categories.followUps).toMatchObject({ tp: 2, fp: 0, fn: 0, precision: 1 });
  });

  test("a wrong stage is FP+FN, a missing follow-up FN", async () => {
    const expected = await streams();
    const actual = await streams(
      DSL.replace("stage o2c.offer", "stage o2c.order").replace(" triggers other_ship", ""),
    );
    const r = scoreInterview(options(expected, actual));
    expect(r.categories.stages).toMatchObject({ tp: 1, fp: 1, fn: 1 });
    expect(r.categories.followUps).toMatchObject({ tp: 1, fp: 0, fn: 1 });
  });
});
