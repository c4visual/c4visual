import { applyOperations, compile, plannedDeclarations } from "@c4visual/engine";
import {
  createInterviewDraftTools,
  type InterviewDraftHost,
  type InterviewDraftOutcome,
  type InterviewToolResult,
} from "@c4visual/mcp";
import type { InterviewOperation } from "@c4visual/model";
import { beforeAll, expect, test, vi } from "vitest";

// draft_operations: a later operation names what an earlier one of the call declares without an
// `id` by the key its planner allocates (the host's `plannedDeclarations`: the engine's, the planners of the host's
// `applyOperations`), never by a prediction of the tool's own. One case per id-less planner.
// A tiny fictional fixture, compiled once per file.

const OWN = "departments/d/d.c4v";
const BASE = new Map([
  ["c4visual.json", '{"dslVersion":"0"}'],
  ["catalog/org.c4v", 'company c "Company" {}'],
  // `sales` is a catalog system no department uses: a role named Sales still gets `sales`.
  ["catalog/systems.c4v", 'system erp "ERP" {} system sales "Sales system" {} system crm "CRM" {}'],
  [OWN, 'department d "Own" { role staff "Staff" process order "Order" {} }'],
  ["departments/other/other.c4v", 'department other "Other" { process hidden "Hidden" {} }'],
]);
let base: ReturnType<typeof compile> | undefined;
beforeAll(async () => {
  base ??= compile(BASE);
  expect((await base).diagnostics.filter((d) => d.severity === "error")).toEqual([]);
});

async function setup() {
  base ??= compile(BASE);
  let current = await base;
  let files = new Map(BASE);
  const accepted: InterviewOperation[] = [];
  const apply = async (
    operations: readonly InterviewOperation[],
  ): Promise<InterviewDraftOutcome> => {
    const result = await applyOperations(BASE, [...accepted, ...operations], {
      interview: { department: "org:d" },
      base: await base,
    });
    if (!result.ok)
      return { ok: false, failure: result.failure, index: result.index - accepted.length };
    if (result.introduced.some((finding) => finding.severity === "error"))
      return { ok: false, code: "compile_errors", introduced: result.introduced };
    accepted.push(...operations);
    files = new Map([...BASE, ...result.files]);
    current = result.result;
    return { ok: true };
  };
  const applyBatch = vi.fn(apply);
  // The host plans on the draft its last snapshot returned, as the server's compile pool does.
  const declarations = vi.fn<InterviewDraftHost["plannedDeclarations"]>((operations) =>
    plannedDeclarations(files, operations, { interview: { department: "org:d" } }),
  );
  const host: InterviewDraftHost = {
    department: "org:d",
    locale: "en",
    authorize: () => true,
    snapshot: async () => ({ compiled: { ref: "main", result: current }, files }),
    applyOperation: async (operation) => apply([operation]),
    applyOperations: applyBatch,
    plannedDeclarations: declarations,
    setProcess: async () => ({ ok: true }),
    drawProcessDiagram: async () => ({ ok: true }),
    noteOpenPoint: async () => ({ ok: true }),
    resolveOpenPoint: async () => ({ ok: true }),
  };
  const batch = createInterviewDraftTools(host).find((tool) => tool.name === "draft_operations");
  if (!batch) throw new Error("No draft_operations");
  return { batch, applyBatch, declarations, files: () => files };
}

const accepted = (operations: number) => ({ ok: true, data: { accepted: true, operations } });
function refusal(result: InterviewToolResult) {
  if (result.ok) throw new Error(`Expected a refusal: ${JSON.stringify(result)}`);
  return result.error;
}

test("addRole: a role named Sales is role:<department>.sales beside an unused catalog system sales", async () => {
  const { batch, files } = await setup();
  expect(
    await batch.run({
      operations: [
        { op: "addRole", department: "org:d", name: "Sales" },
        { op: "setDescription", element: "role:d.sales", description: "Sells." },
      ],
    }),
  ).toEqual(accepted(2));
  expect(files().get(OWN)).toContain('role sales "Sales"');
});

test("addProcess: a name whose id another department's process takes gets the planner's next id", async () => {
  const { batch, applyBatch } = await setup();
  expect(
    await batch.run({
      operations: [
        { op: "addProcess", department: "org:d", name: "Hidden" },
        { op: "setDescription", element: "process:hidden_2", description: "Ours." },
      ],
    }),
  ).toEqual(accepted(2));
  // The other department's process stays out of reach.
  expect(
    refusal(
      await batch.run({
        operations: [
          { op: "addProcess", department: "org:d", name: "Hidden" },
          { op: "setDescription", element: "process:hidden", description: "x" },
        ],
      }),
    ),
  ).toMatchObject({ code: "forbidden", issues: [{ field: "operations.1" }] });
  expect(applyBatch).toHaveBeenCalledTimes(1);
});

test("addLocalSystem and addLocalInterface: the derived ids name the new system and interface", async () => {
  const { batch, files } = await setup();
  expect(
    await batch.run({
      operations: [
        { op: "addLocalSystem", department: "org:d", name: "ERP" },
        {
          op: "addLocalInterface",
          department: "org:d",
          name: "Export",
          source: "element:d.erp_2",
          target: "element:crm",
        },
        { op: "setDescription", element: "interface:d.export", description: "Nightly." },
      ],
    }),
  ).toEqual(accepted(3));
  expect(files().get(OWN)).toContain("local system erp_2");
  expect(files().get(OWN)).toContain("local interface export erp_2 -> crm");
});

test("addMeasure and addReport: a report lists the KPI, a later field change names the report", async () => {
  const { batch, files } = await setup();
  expect(
    await batch.run({
      operations: [
        { op: "addMeasure", department: "org:d", name: "Liefertreue" },
        { op: "addReport", department: "org:d", name: "Wochenbericht" },
        { op: "setReportField", report: "report:wochenbericht", measures: ["measure:liefertreue"] },
      ],
    }),
  ).toEqual(accepted(3));
  expect(files().get(OWN)).toContain('measure liefertreue "Liefertreue"');
  expect(files().get(OWN)).toContain('report wochenbericht "Wochenbericht"');
});

test("a planner refusal before the reference answers the planner's refusal, nothing applied", async () => {
  const { batch, applyBatch } = await setup();
  expect(
    refusal(
      await batch.run({
        operations: [
          { op: "addRole", department: "org:d", name: "Sales" },
          { op: "addRole", department: "org:d", id: "staff", name: "Staff" },
          { op: "setDescription", element: "role:d.sales_2", description: "x" },
        ],
      }),
    ),
  ).toMatchObject({ code: "planner_refused", issues: [{ field: "operations.1.id" }] });
  expect(applyBatch).not.toHaveBeenCalled();
});

test("a batch of creations each referenced later plans its declarations once", async () => {
  const roles = Array.from({ length: 6 }, (_, at) => `Role ${at}`);
  const add = (name: string) => ({ op: "addRole", department: "org:d", name });
  const describe = (at: number) => ({
    op: "setDescription",
    element: `role:d.role_${at}`,
    description: "x",
  });
  for (const operations of [
    // Interleaved: every reference is refused until its role is planned.
    roles.flatMap((name, at) => [add(name), describe(at)]),
    // Grouped: all creations, then every reference twice.
    [
      ...roles.map(add),
      ...roles.map((_, at) => describe(at)),
      ...roles.map((_, at) => describe(at)),
    ],
  ]) {
    const { batch, declarations } = await setup();
    expect(await batch.run({ operations })).toEqual(accepted(operations.length));
    expect(declarations).toHaveBeenCalledTimes(1);
  }
});

test("without planning capacity the call is the retryable service_unavailable, the draft intact", async () => {
  const { batch, applyBatch, declarations } = await setup();
  const operations = [
    { op: "addRole", department: "org:d", name: "Sales" },
    { op: "setDescription", element: "role:d.sales", description: "Sells." },
  ];
  declarations.mockResolvedValueOnce({ ok: false, code: "service_unavailable" });
  expect(refusal(await batch.run({ operations }))).toEqual({
    code: "service_unavailable",
    issues: [
      {
        field: "interview",
        reason: "Draft service or compile capacity is unavailable; retry later",
      },
    ],
  });
  expect(applyBatch).not.toHaveBeenCalled();
  // The retry plans and applies.
  expect(await batch.run({ operations })).toEqual(accepted(2));
});
