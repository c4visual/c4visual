import {
  EditOperationSchema,
  InterfaceTriggerSchema,
  InterviewLinkStepSchema,
  InterviewOperationSchema,
  InterviewRemoveStepSchema,
  InterviewSetMeasureFieldSchema,
  InterviewSetProcessReviewStatusSchema,
  KeyUserAddFieldSchema,
  KeyUserSetFieldSchema,
  LANE_PERFORMER_DESCRIPTION,
  MANUAL_STEP_DESCRIPTION,
  ProcessDescriptionSchema,
  WriteDepartmentTextSchema,
} from "@c4visual/api-contract";
import { applyOperations, compile, plannedDeclarations } from "@c4visual/engine";
import {
  createInterviewDraftTools,
  INTERVIEW_DRAFT_TOOL_NAMES,
  INTERVIEW_TOOL_LIMITS,
  type InterviewDraftHost,
  type InterviewDraftOutcome,
  type InterviewDraftTool,
  type InterviewToolResult,
  InterviewToolResultSchema,
} from "@c4visual/mcp";
import {
  CATALOG_OPERATION_KINDS,
  type CompanyModel,
  EDIT_OPERATION_KINDS,
  type InterviewOperation,
  KNOWN_DATA_FORMATS,
  KNOWN_INTERFACE_PROTOCOLS,
  KNOWN_SYSTEM_CATEGORIES,
  type ProcessDescription,
  type ProcessKey,
  type ProcessOpenPoint,
} from "@c4visual/model";
import { beforeAll, expect, test, vi } from "vitest";
import { z } from "zod";
import { connect, createdProposal, exampleContext, PROPOSAL_STORE } from "./helpers";

const OWN = "departments/d/d.c4v";
const FOREIGN = "departments/other/other.c4v";
// A tiny independent fixture, never the golden interview's expected answers.
const BASE = new Map([
  ["c4visual.json", '{"dslVersion":"0"}'],
  ["catalog/org.c4v", 'company c "Company" {}'],
  [
    "catalog/value-streams.c4v",
    'valueStream o2c "Order-to-Cash" { stage auftrag "Auftrag" stage versand "Versand" }',
  ],
  [
    "catalog/systems.c4v",
    'system erp "ERP" { description "CATALOG_TEXT_SENTINEL" } system crm "CRM" {}',
  ],
  [OWN, 'department d "Own department" { role staff "Staff" process order "Order" {} }'],
  [
    FOREIGN,
    'department other "FOREIGN_NAME_SENTINEL" { description "FOREIGN_TEXT_SENTINEL" role secret "FOREIGN_ROLE_SENTINEL" { description "FOREIGN_ROLE_TEXT_SENTINEL" count 7 uses erp } process hidden "FOREIGN_PROCESS_SENTINEL" { description "FOREIGN_PROCESS_TEXT_SENTINEL" stage o2c.versand } local system tool "FOREIGN_LOCAL_SENTINEL" {} }',
  ],
]);
let base: ReturnType<typeof compile> | undefined;
// The fixture is compiled once for the file before the first test: on a loaded CI
// runner the first case would otherwise pay for it, and no test gets a higher timeout.
beforeAll(async () => {
  base ??= compile(BASE);
  await base;
});
async function setup() {
  base ??= compile(BASE);
  let current = await base;
  let files = new Map(BASE);
  const accepted: InterviewOperation[] = [];
  const authorize = vi.fn(() => true);
  const snapshot = vi.fn<InterviewDraftHost["snapshot"]>(async () => ({
    compiled: { ref: "main", result: current },
    files,
  }));
  const applyOperation = vi.fn(
    async (operation: InterviewOperation): Promise<InterviewDraftOutcome> => {
      const result = await applyOperations(BASE, [...accepted, operation], {
        interview: { department: "org:d" },
        base: await base,
      });
      if (!result.ok) return result;
      // This is the real planner/compile seam, not a second input parser or fake planner.
      if (result.introduced.some((finding) => finding.severity === "error"))
        return { ok: false, code: "compile_errors", introduced: result.introduced };
      accepted.push(operation);
      files = new Map([...BASE, ...result.files]);
      current = result.result;
      return { ok: true as const };
    },
  );
  const setProcess = vi.fn(async (_description: ProcessDescription) => ({ ok: true as const }));
  const drawProcessDiagram = vi.fn(async (_process: ProcessKey) => ({ ok: true as const }));
  const applyBatch = vi.fn(
    async (operations: readonly InterviewOperation[]): Promise<InterviewDraftOutcome> => {
      for (const [index, operation] of operations.entries()) {
        const result = await applyOperation(operation);
        if (!result.ok) return "failure" in result ? { ...result, index } : result;
      }
      return { ok: true as const };
    },
  );
  const noteOpenPoint = vi.fn(async (_point: ProcessOpenPoint) => ({ ok: true as const }));
  const resolveOpenPoint = vi.fn(
    async (statement: string): Promise<InterviewDraftOutcome> =>
      statement === "Known"
        ? { ok: true }
        : {
            ok: false,
            refused: { field: "statement", reason: "No open point with exactly this statement" },
          },
  );
  const host: InterviewDraftHost = {
    department: "org:d",
    locale: "en",
    authorize,
    snapshot,
    applyOperation,
    applyOperations: applyBatch,
    plannedDeclarations: (operations) =>
      plannedDeclarations(files, operations, { interview: { department: "org:d" } }),
    setProcess,
    drawProcessDiagram,
    noteOpenPoint,
    resolveOpenPoint,
  };
  const tools = createInterviewDraftTools(host);
  const tool = (name: string) => {
    const found = tools.find((entry) => entry.name === name);
    if (!found) throw new Error(`No tool ${name}`);
    return found;
  };
  return {
    host,
    tools,
    tool,
    authorize,
    snapshot,
    applyOperation,
    setProcess,
    drawProcessDiagram,
    applyBatch,
    noteOpenPoint,
    resolveOpenPoint,
    accepted,
    files: () => files,
  };
}
function error(result: InterviewToolResult) {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error("Expected refusal");
  return result.error;
}
function data(result: InterviewToolResult) {
  expect(result.ok, JSON.stringify(result)).toBe(true);
  if (!result.ok) throw new Error("Expected acceptance");
  return result.data;
}

test("the draft tools neither take nor offer a step's called process (#488)", async () => {
  const { tool, applyOperation, applyBatch } = await setup();
  const link = { op: "linkStep", process: "process:order", step: "check", name: "Check" };
  for (const calls of ["process:order", "process:hidden", null]) {
    const operation = { ...link, calls };
    for (const result of [
      await tool("draft_operation").run({ operation }),
      await tool("draft_operations").run({ operations: [operation] }),
    ])
      expect(error(result), `${calls}`).toMatchObject({ code: "invalid_input" });
  }
  expect(applyOperation).not.toHaveBeenCalled();
  expect(applyBatch).not.toHaveBeenCalled();
  for (const name of ["draft_operation", "draft_operations"])
    expect(
      JSON.stringify(z.toJSONSchema(tool(name).inputSchema, { unrepresentable: "any" })),
    ).not.toContain('"calls"');
  data(await tool("draft_operation").run({ operation: link }));
});

// Scripted provider double drives the ACTUAL public tools within one turn. The turn loop owns the
// Messages orchestration, not this provider-free factory. No submission callback exists here.
async function mockTurn(
  tool: InterviewDraftTool,
  invalid: unknown,
  correction: (refusal: InterviewToolResult) => unknown,
) {
  const refusal = await tool.run(invalid);
  const retry = await tool.run(correction(refusal));
  return { refusal, retry };
}

test("the actual public definitions reuse strict shared schemas and remain separate from external MCP", async () => {
  const { host, tools, tool } = await setup();
  // `link_document` only in an interview that starts from documents (ADR-0017 update 2026-12-28).
  expect(tools.map((entry) => entry.name)).toEqual(
    INTERVIEW_DRAFT_TOOL_NAMES.filter((name) => name !== "link_document"),
  );
  expect(
    createInterviewDraftTools({ ...host, documents: ["document:d.a"] }).map(({ name }) => name),
  ).toEqual(INTERVIEW_DRAFT_TOOL_NAMES);
  expect(tool("draft_operation").inputSchema).toBeInstanceOf(z.ZodObject);
  const semantic = tool("draft_operation").inputSchema as z.ZodObject;
  const text = tool("write_department_text").inputSchema as z.ZodObject;
  const process = tool("draft_process").inputSchema as z.ZodObject;
  // The shared variants themselves, without the catalog operations (ADR-0032, ADR-0017), then
  // ADR-0041's two field operations in their key-user form. The KPI and report
  // operations are department operations and part of it; `setMeasureField` in its
  // interview form, without a KPI's data links (ADR-0017 update 2026-11-28).
  // A process's place and hand-offs (ADR-0043) are department operations too (ADR-0017 update
  // 2026-12-06). Deleting a process (`removeProcess`, ADR-0022 update 2026-12-06) is not. A
  // process's review status only as `draft` or `in_review` (ADR-0017 update 2026-12-12).
  // `linkStep` in its interview form, without a step's called process (ADR-0022 update 2026-12-23).
  // Written out: what reaches the AI is decided here, never by a new operation kind alone.
  const INTERVIEW_KINDS: readonly string[] = [
    "setDescription",
    "ensureDepartment",
    "addRole",
    "updateRole",
    "addUsage",
    "removeUsage",
    "addLocalSystem",
    "addLocalInterface",
    "addProcess",
    "removeDeclaration",
    "linkStep",
    "setLanePerformer",
    "removeStep",
    "setProcessBpmn",
    "mapLocal",
    "promoteLocal",
    "setMaintainedBy",
    "setDepartmentPartOf",
    "setDepartmentSites",
    "setProcessCategory",
    "setProcessCapabilities",
    "renameProcess",
    "addMeasure",
    "addReport",
    "setMeasureField",
    "setReportField",
    "setProcessStage",
    "addFollowUp",
    "removeFollowUp",
    "declineHandOff",
    "setProcessReviewStatus",
  ];
  const interviewKind = (kind: string) => INTERVIEW_KINDS.includes(kind);
  const semanticOptions = (semantic.shape.operation as typeof EditOperationSchema).options;
  expect(semanticOptions).toEqual([
    ...EditOperationSchema.options
      .filter((option) => interviewKind(option.unwrap().shape.op.value))
      .map((option) =>
        option.unwrap().shape.op.value === "setMeasureField"
          ? InterviewSetMeasureFieldSchema
          : option.unwrap().shape.op.value === "linkStep"
            ? InterviewLinkStepSchema
            : option.unwrap().shape.op.value === "removeStep"
              ? InterviewRemoveStepSchema
              : option.unwrap().shape.op.value === "setProcessReviewStatus"
                ? InterviewSetProcessReviewStatusSchema
                : option,
      ),
    KeyUserAddFieldSchema,
    KeyUserSetFieldSchema,
  ]);
  expect(semanticOptions.map((option) => option.unwrap().shape.op.value)).toEqual([
    ...EDIT_OPERATION_KINDS.filter(interviewKind),
    "addField",
    "setElementField",
  ]);
  expect(EDIT_OPERATION_KINDS.filter(interviewKind)).toEqual(INTERVIEW_KINDS);
  expect(text.shape.operation).toBe(WriteDepartmentTextSchema);
  expect(InterviewOperationSchema.options).toContain(WriteDepartmentTextSchema);
  expect(process.shape.description).toBe(ProcessDescriptionSchema);
  expect(InterfaceTriggerSchema.parse({ kind: "ondemand" })).toEqual({ kind: "ondemand" });
  for (const entry of tools) {
    expect(entry.outputSchema).toBe(InterviewToolResultSchema);
    const json = z.toJSONSchema(entry.inputSchema, { unrepresentable: "any" });
    expect(json.additionalProperties).toBe(false);
    expect(entry.description).toBeTruthy();
  }
  const external = await connect(
    exampleContext({ propose: createdProposal, proposalStore: PROPOSAL_STORE }),
  );
  try {
    const registered = (await external.client.listTools()).tools.map((entry) => entry.name);
    for (const name of ["draft_operation", "write_department_text", "draft_process"]) {
      expect(registered).not.toContain(name);
      const result = await external.client.callTool({ name, arguments: {} });
      expect(result.isError).toBe(true);
    }
  } finally {
    await external.close();
  }
});

test("same-turn reserved-id correction uses the actual shared schema, then real planner", async () => {
  const { tool, accepted, applyOperation } = await setup();
  const invalid = {
    operation: { op: "addRole", department: "org:d", id: "system", name: "Support" },
  };
  const result = await mockTurn(tool("draft_operation"), invalid, (refusal) => {
    expect(error(refusal)).toMatchObject({
      code: "invalid_input",
      issues: [{ field: "operation.id", reason: expect.stringMatching(/Reserved DSL/) }],
    });
    expect(accepted).toEqual([]);
    return { operation: { ...invalid.operation, id: "support" } };
  });
  expect(data(result.retry)).toEqual({ accepted: true, op: "addRole", freeText: false });
  expect(accepted).toHaveLength(1);
  expect(applyOperation).toHaveBeenCalledTimes(1);
});

test("same-turn name_required planner refusal identifies name, and the corrected step succeeds", async () => {
  const { tool, accepted, files } = await setup();
  const invalid = { operation: { op: "linkStep", process: "process:order", step: "check" } };
  const result = await mockTurn(tool("draft_operation"), invalid, (refusal) => {
    expect(error(refusal)).toEqual({
      code: "planner_refused",
      issues: [{ field: "operation.name", reason: "name_required" }],
    });
    expect(accepted).toEqual([]);
    expect(files().get(OWN)).toBe(BASE.get(OWN));
    return { operation: { ...invalid.operation, name: "Check order" } };
  });
  expect(data(result.retry)).toMatchObject({ accepted: true, freeText: false });
  expect(files().get(OWN)).toContain('step check "Check order"');
});

test("same-turn structured trigger correction gives shared allowed kinds, then succeeds", async () => {
  const { tool, accepted } = await setup();
  const invalid = {
    operation: {
      op: "addLocalInterface",
      department: "org:d",
      id: "export_order",
      name: "Export order",
      source: "element:erp",
      target: "element:crm",
      trigger: "onDemand",
    },
  };
  const result = await mockTurn(tool("draft_operation"), invalid, (refusal) => {
    const problem = error(refusal);
    expect(problem).toMatchObject({
      code: "invalid_input",
      issues: [
        { field: "operation.trigger", allowedValues: ["event", "manual", "ondemand", "schedule"] },
      ],
    });
    expect(problem.issues[0]?.reason).toMatch(/structured trigger object/);
    expect(accepted).toEqual([]);
    return { operation: { ...invalid.operation, trigger: { kind: "ondemand" } } };
  });
  expect(data(result.retry)).toMatchObject({
    accepted: true,
    op: "addLocalInterface",
    freeText: false,
  });
  expect(accepted).toHaveLength(1);
});

test("reused read definitions see own files/catalog summaries, not foreign text or global readers", async () => {
  const { tool, tools } = await setup();
  const search = data(await tool("search_elements").run({ limit: 50 }));
  const listing = data(await tool("list_files").run({}));
  const own = data(await tool("get_file").run({ path: OWN }));
  const serialized = JSON.stringify({ search, listing, own });
  expect(serialized).toContain("ERP");
  expect(serialized).toContain("Staff");
  // Another department contributes exactly its own, its role's and its process's key and name
  // (ADR-0017, 2026-11-11, 2026-11-29 and 2026-12-06).
  const foreign = (search.items as { key: string }[]).filter((item) =>
    /other|hidden/.test(item.key),
  );
  expect(foreign).toEqual([
    { key: "org:other", kind: "department", name: "FOREIGN_NAME_SENTINEL" },
    { key: "process:hidden", kind: "process", name: "FOREIGN_PROCESS_SENTINEL" },
    { key: "role:other.secret", kind: "role", name: "FOREIGN_ROLE_SENTINEL" },
  ]);
  expect(
    serialized
      .replaceAll("FOREIGN_ROLE_SENTINEL", "")
      .replaceAll("FOREIGN_NAME_SENTINEL", "")
      .replaceAll("FOREIGN_PROCESS_SENTINEL", "")
      .replaceAll("process:hidden", ""),
  ).not.toMatch(/FOREIGN_|CATALOG_TEXT_SENTINEL|provenance|diagnostics|hidden|other\.c4v/);
  expect(listing.files).toEqual([{ path: OWN, size: Buffer.byteLength(BASE.get(OWN) ?? "") }]);
  expect(own.content).toBe(BASE.get(OWN));
  expect(data(await tool("search_elements").run({ query: "CATALOG_TEXT_SENTINEL" })).items).toEqual(
    [],
  );
  for (const query of [
    "FOREIGN_TEXT_SENTINEL",
    "FOREIGN_ROLE_TEXT_SENTINEL",
    "FOREIGN_PROCESS_TEXT_SENTINEL",
    "FOREIGN_LOCAL_SENTINEL",
  ])
    expect(data(await tool("search_elements").run({ query })).items).toEqual([]);
  // The department's name finds the department itself, a report's recipient only (2026-11-29).
  expect(data(await tool("search_elements").run({ query: "FOREIGN_NAME_SENTINEL" })).items).toEqual(
    [{ key: "org:other", kind: "department", name: "FOREIGN_NAME_SENTINEL" }],
  );
  expect(data(await tool("search_elements").run({ query: "secret" })).items).toEqual([
    { key: "role:other.secret", kind: "role", name: "FOREIGN_ROLE_SENTINEL" },
  ]);
  expect(tools.some((entry) => /journey|diagnostic|proposal|refs|validate/.test(entry.name))).toBe(
    false,
  );
  for (const input of [{ path: FOREIGN }, { path: "catalog/systems.c4v" }, { path: "../d/d.c4v" }])
    expect(error(await tool("get_file").run(input)).code).toBe("forbidden");
  const missing = await tool("get_file").run({ path: "departments/d/other.c4v" });
  expect(error(missing).code).toBe("not_found");
  expect(JSON.stringify(missing)).not.toMatch(/FOREIGN_|other\/other/);
  // A department narrows the search to what it finds of it anyway (#695), and to nothing more.
  for (const department of ["other", "org:other"])
    expect(data(await tool("search_elements").run({ department })).items).toEqual(foreign);
  for (const department of ["unknown", "element:erp", "process:hidden"])
    expect(error(await tool("search_elements").run({ department }))).toMatchObject({
      code: "not_found",
      issues: [{ field: "department" }],
    });
  expect(error(await tool("list_files").run({ prefix: "departments/other/" })).code).toBe(
    "forbidden",
  );
  expect(error(await tool("search_elements").run({ ref: "main" })).code).toBe("invalid_input");
});

test("tool restrictions hold independently of a broad host permission", async () => {
  const { tool, applyOperation } = await setup();
  const operations = [
    { op: "addRole", department: "org:other", name: "Other" },
    { op: "setDescription", element: "element:erp", description: "Catalog edit" },
    { op: "setDescription", element: "role:other.secret", description: "Foreign edit" },
    { op: "addUsage", by: "org:d", target: "element:other.secret" },
    { op: "linkStep", process: "process:hidden", step: "x", name: "Foreign step" },
    { op: "setMaintainedBy", group: "data:missing", department: "org:other", maintains: true },
    {
      op: "addProcess",
      department: "org:d",
      name: "Wrong file",
      bpmn: "departments/other/process.bpmn",
    },
  ];
  for (const operation of operations)
    expect(error(await tool("draft_operation").run({ operation })).code).toBe("forbidden");
  expect(applyOperation).not.toHaveBeenCalled();
});

test("catalog operations (ADR-0032) are no interview operations", async () => {
  const { tool, applyOperation } = await setup();
  expect(CATALOG_OPERATION_KINDS).toEqual([
    "addSystem",
    "addInterface",
    "addMasterData",
    "addMasterDataGroup",
    "setElementField",
    "setProperty",
    "addTransactionData",
    "setOrigin",
    "addSite",
    "addCapability",
    "supportCapability",
    // Fields and the record structure; the interview offers ADR-0041's two field ones in
    // their key-user form (interview-kpi-tools.test.ts).
    "addField",
    "attributesToFields",
    "setGrain",
    "setPartOf",
    "setSnapshot",
    // Physical schemas, tables and columns ("IT only", ADR-0022 update 2026-11-29).
    "addSchema",
    "addTable",
    "addColumn",
    "setSchemaField",
    "setTableField",
    "setColumnField",
    // Value streams and stages (ADR-0043, IT's like the rest of the catalog).
    "addValueStream",
    "addStage",
  ]);
  for (const operation of [
    { op: "addSystem", name: "MES" },
    { op: "addInterface", name: "Daten", source: "element:erp", target: "element:crm" },
    { op: "addMasterData", name: "Material" },
    { op: "addMasterDataGroup", object: "data:material", leading: "element:erp" },
    { op: "setElementField", element: "element:erp", vendor: "SAP" },
    { op: "setProperty", element: "element:erp", key: "lifecycle", value: "active" },
    { op: "addTransactionData", name: "Kundenauftrag", origin: "element:erp" },
    { op: "setOrigin", data: "data:kundenauftrag", origin: "element:erp" },
    { op: "addSite", name: "Werk A" },
    { op: "addCapability", name: "Beschaffung" },
    { op: "supportCapability", element: "element:erp", capability: "capability:beschaffung" },
    { op: "addField", data: "data:material", name: "Gewicht", type: "number" },
    { op: "attributesToFields", data: "data:material" },
    { op: "setElementField", element: "field:material.gewicht", type: "number" },
    { op: "setGrain", data: "data:kundenauftrag", grain: "Ein Auftrag" },
    { op: "setPartOf", data: "data:kundenauftrag", partOf: null },
    { op: "setSnapshot", data: "data:kundenauftrag", snapshot: "periodic" },
    { op: "addSchema", name: "dbo", system: "element:erp" },
    { op: "addTable", schema: "schema:erp_dbo", name: "KOPF" },
    { op: "addColumn", table: "schema:erp_dbo.kopf", name: "NR" },
    { op: "setSchemaField", schema: "schema:erp_dbo", database: "ERPDB" },
    { op: "setTableField", table: "schema:erp_dbo.kopf", dbt: "kopf" },
    { op: "setColumnField", column: "schema:erp_dbo.kopf.nr", key: true },
    { op: "addValueStream", name: "Order-to-Cash" },
    { op: "addStage", valueStream: "valueStream:o2c", name: "Auftrag" },
  ]) {
    expect(error(await tool("draft_operation").run({ operation })).code).toBe("invalid_input");
  }
  // The key-user form of a field operation parses, but data the department neither maintains nor
  // writes is no target (here: nothing of it exists).
  for (const operation of [
    { op: "addField", data: "data:material", name: "Gewicht" },
    { op: "setElementField", element: "field:material.gewicht", description: "Brutto" },
  ])
    expect(error(await tool("draft_operation").run({ operation })).code).toBe("forbidden");
  expect(applyOperation).not.toHaveBeenCalled();
});

test("the KPI and report operations are interview operations of the own department", async () => {
  const { tool, applyOperation, files } = await setup();
  for (const operation of [
    { op: "addMeasure", department: "org:d", name: "Liefertreue" },
    {
      op: "addReport",
      department: "org:d",
      name: "Einkaufsbericht",
      measures: ["measure:liefertreue"],
    },
    { op: "setMeasureField", measure: "measure:liefertreue", unit: "%" },
    { op: "setReportField", report: "report:einkaufsbericht", schedule: "monatlich" },
  ])
    expect(data(await tool("draft_operation").run({ operation }))).toMatchObject({
      accepted: true,
    });
  expect(applyOperation).toHaveBeenCalledTimes(4);
  expect(files().get(OWN)).toContain('measure liefertreue "Liefertreue"');
  expect(
    error(
      await tool("draft_operation").run({
        operation: { op: "addMeasure", department: "org:other", name: "Fremd" },
      }),
    ).code,
  ).toBe("forbidden");
  expect(applyOperation).toHaveBeenCalledTimes(4);
});

test("live authorization precedes every read or mutation, including malformed input", async () => {
  const { tool, tools, authorize, snapshot, applyOperation, setProcess } = await setup();
  authorize.mockReturnValue(false);
  for (const entry of tools) expect(error(await entry.run({})).code).toBe("forbidden");
  expect(authorize).toHaveBeenCalledTimes(tools.length);
  expect(snapshot).not.toHaveBeenCalled();
  expect(applyOperation).not.toHaveBeenCalled();
  expect(setProcess).not.toHaveBeenCalled();
  authorize.mockReturnValue(true);
  expect(data(await tool("search_elements").run({}))).toHaveProperty("items");
  authorize.mockReturnValue(false);
  expect(error(await tool("search_elements").run({})).code).toBe("forbidden");
  expect(snapshot).toHaveBeenCalledTimes(1);
});

test("free text is a separate deterministic marker, enforces own .c4v, and preserves original-base create/append rules", async () => {
  const { tool, accepted, files } = await setup();
  const operation = {
    op: "writeDepartmentText",
    path: "departments/d/notes.c4v",
    mode: "create",
    text: 'department d { role helper "Helper" }',
  };
  expect(error(await tool("draft_operation").run({ operation })).code).toBe("invalid_input");
  for (const path of [
    FOREIGN,
    "catalog/new.c4v",
    "departments/d/process.bpmn",
    "c4visual.json",
    "departments/d/../other/x.c4v",
  ])
    expect(
      error(await tool("write_department_text").run({ operation: { ...operation, path } })).code,
    ).toMatch(/forbidden|invalid_input/);
  const created = data(await tool("write_department_text").run({ operation }));
  expect(created).toEqual({ accepted: true, op: "writeDepartmentText", freeText: true });
  expect(accepted).toHaveLength(1);
  expect(
    error(await tool("write_department_text").run({ operation: { ...operation, path: OWN } })),
  ).toMatchObject({ code: "planner_refused", issues: [{ reason: "file_exists" }] });
  expect(files().get(OWN)).toBe(BASE.get(OWN));
  expect(
    data(
      await tool("write_department_text").run({
        operation: { ...operation, mode: "append", path: OWN, text: "// participant note" },
      }),
    ),
  ).toHaveProperty("freeText", true);
  expect(files().get(OWN)).toBe(`${BASE.get(OWN)}\n// participant note`);
});

const PROCESS: ProcessDescription = {
  id: "draft_order",
  name: "Order",
  department: "org:d",
  pool: { id: "pool_order" },
  lanes: [{ id: "lane_staff", name: "Staff", performer: "role:d.staff" }],
  nodes: [
    { id: "start", kind: "noneStart", lane: "lane_staff" },
    { id: "task_check", kind: "task", name: "Check order", lane: "lane_staff" },
    { id: "finish", kind: "noneEnd", lane: "lane_staff" },
  ],
  flows: [
    { id: "flow_order", source: "start", target: "task_check" },
    { id: "flow_finish", source: "task_check", target: "finish" },
  ],
  openPoints: [],
};
test("structured process tool validates real shared graph input and own performers before host mutation", async () => {
  const { tool, setProcess } = await setup();
  expect(data(await tool("draft_process").run({ description: PROCESS }))).toEqual({
    accepted: true,
    kind: "process",
  });
  expect(setProcess).toHaveBeenCalledExactlyOnceWith(PROCESS);
  expect(
    error(
      await tool("draft_process").run({
        description: {
          ...PROCESS,
          department: "org:other",
          lanes: [{ ...PROCESS.lanes[0], performer: "role:other.secret" }],
        },
      }),
    ).code,
  ).toBe("forbidden");
  expect(
    error(
      await tool("draft_process").run({
        description: {
          ...PROCESS,
          lanes: [{ ...PROCESS.lanes[0], performer: "org:other" }],
        },
      }),
    ).code,
  ).toBe("invalid_input");
  expect(
    error(await tool("draft_process").run({ description: { ...PROCESS, xml: "<bpmn/>" } })).code,
  ).toBe("invalid_input");
  expect(
    error(
      await tool("draft_process").run({
        description: { ...PROCESS, flows: [{ id: "loop_flow", source: "start", target: "start" }] },
      }),
    ).code,
  ).toBe("invalid_input");
  expect(setProcess).toHaveBeenCalledTimes(1);
});

test("an unknown lane performer is refused toward the department lane, which is accepted with an open point", async () => {
  const { tool, setProcess } = await setup();
  const withLane = (performer: unknown) => {
    const lane: Record<string, unknown> = { id: "lane_send", name: "Send" };
    if (performer !== undefined) lane.performer = performer;
    return {
      ...PROCESS,
      lanes: [PROCESS.lanes[0], lane],
      nodes: [
        ...PROCESS.nodes.slice(0, 2),
        { id: "task_send", kind: "task", name: "Send order", lane: "lane_send" },
        { id: "finish", kind: "noneEnd", lane: "lane_send" },
      ],
      flows: [
        { id: "flow_order", source: "start", target: "task_check" },
        { id: "flow_send", source: "task_check", target: "task_send" },
        { id: "flow_finish", source: "task_send", target: "finish" },
      ],
    };
  };
  // The refusal on description.lanes.1.performer: what an agent sends for a performer nobody named. One issue names the department lane and its open point.
  for (const performer of [null, undefined, "", "element:erp", "unknown"]) {
    const refusal = error(await tool("draft_process").run({ description: withLane(performer) }));
    expect(refusal.code).toBe("invalid_input");
    expect(refusal.issues).toEqual([
      {
        field: "description.lanes.1.performer",
        reason: expect.stringMatching(
          /use org:d \(the department lane\) and add an openPoint with reason unknown_reference naming the unknown performer; keep the steps/,
        ),
        allowedValues: ["org:d"],
      },
    ]);
  }
  expect(setProcess).not.toHaveBeenCalled();
  const corrected = {
    ...withLane("org:d"),
    openPoints: [
      { reason: "unknown_reference", statement: "Who sends the order is not known yet." },
    ],
  };
  expect(data(await tool("draft_process").run({ description: corrected }))).toEqual({
    accepted: true,
    kind: "process",
  });
  expect(setProcess).toHaveBeenCalledExactlyOnceWith(corrected);
  // The model-facing schema and description say so before any refusal.
  const schema = JSON.stringify(
    z.toJSONSchema(tool("draft_process").inputSchema, { io: "input", unrepresentable: "any" }),
  );
  expect(schema).toContain(JSON.stringify(LANE_PERFORMER_DESCRIPTION));
  expect(LANE_PERFORMER_DESCRIPTION).toMatch(
    /exactly this department's key \(org:<department>\) when the participant does not know.*openPoint \(reason unknown_reference\).*never drop the step/,
  );
  expect(tool("draft_process").description).toMatch(
    /does not know who performs a step, keep the step in a lane whose performer is this department \(the department lane\) and add an openPoint \(reason unknown_reference\) naming the unknown performer; never drop the step/,
  );
});

test("another department's existing role is a read-only performer and lane; nothing else of it is reachable", async () => {
  const { tool, applyOperation, setProcess, files } = await setup();
  const foreignLane: ProcessDescription = {
    ...PROCESS,
    lanes: [
      PROCESS.lanes[0] ?? { id: "lane_staff", name: "Staff", performer: "role:d.staff" },
      { id: "lane_other", name: "Other", performer: "role:other.secret" },
    ],
    nodes: [
      ...PROCESS.nodes.slice(0, 2),
      { id: "task_ship", kind: "task", name: "Ship", lane: "lane_other" },
      { id: "finish", kind: "noneEnd", lane: "lane_other" },
    ],
    flows: [
      { id: "flow_order", source: "start", target: "task_check" },
      { id: "flow_ship", source: "task_check", target: "task_ship" },
      { id: "flow_finish", source: "task_ship", target: "finish" },
    ],
  };
  expect(data(await tool("draft_process").run({ description: foreignLane }))).toEqual({
    accepted: true,
    kind: "process",
  });
  expect(setProcess).toHaveBeenCalledExactlyOnceWith(foreignLane);
  const missing = {
    ...foreignLane,
    lanes: [foreignLane.lanes[0], { ...foreignLane.lanes[1], performer: "role:other.missing" }],
  };
  expect(error(await tool("draft_process").run({ description: missing })).code).toBe("forbidden");
  expect(setProcess).toHaveBeenCalledTimes(1);

  // The real planner writes the qualified reference into the own file only.
  const step = {
    op: "linkStep",
    process: "process:order",
    step: "ship",
    name: "Ship",
    performer: "role:other.secret",
  };
  expect(data(await tool("draft_operation").run({ operation: step }))).toMatchObject({
    accepted: true,
    op: "linkStep",
  });
  expect(files().get(OWN)).toContain("role other.secret");
  expect(files().get(FOREIGN)).toBe(BASE.get(FOREIGN));
  expect(applyOperation).toHaveBeenCalledTimes(1);

  for (const operation of [
    { ...step, performer: "role:other.missing" },
    { ...step, performer: "org:other" },
    { op: "setLanePerformer", process: "process:order", lane: "x", performer: "role:other.gone" },
    { op: "updateRole", role: "role:other.secret", name: "Renamed" },
    { op: "setDescription", element: "role:other.secret", description: "Foreign edit" },
    { op: "removeDeclaration", element: "role:other.secret" },
    { op: "addUsage", by: "role:other.secret", target: "element:erp" },
    { op: "addUsage", by: "org:d", target: "element:other.tool" },
    { op: "linkStep", process: "process:order", step: "x", system: "element:other.tool" },
    { op: "linkStep", process: "process:hidden", step: "x", performer: "role:other.secret" },
  ])
    expect(error(await tool("draft_operation").run({ operation })).code).toBe("forbidden");
  // A foreign role is no reference in any other position (here: a local system's users).
  expect(
    error(
      await tool("draft_operation").run({
        operation: {
          op: "addLocalSystem",
          department: "org:d",
          name: "Tool",
          usedBy: ["role:other.secret"],
        },
      }),
    ).code,
  ).toMatch(/forbidden|invalid_input/);
  expect(applyOperation).toHaveBeenCalledTimes(1);
  expect(tool("search_elements").description).toMatch(/other departments, their roles/);
  expect(tool("draft_operation").description).toMatch(/another department's existing role/);
  expect(tool("draft_process").description).toMatch(/another department's existing role/);
});

test("draw_process_diagram reaches the host only for an own DSL-only process with named, performed steps", async () => {
  const { tool, drawProcessDiagram } = await setup();
  const draw = tool("draw_process_diagram");
  // The base process has no steps; a foreign or unknown process is outside the interview.
  expect(error(await draw.run({ process: "process:order" }))).toMatchObject({
    code: "planner_refused",
    issues: [{ field: "process" }],
  });
  expect(error(await draw.run({ process: "process:hidden" })).code).toBe("forbidden");
  expect(error(await draw.run({ process: "role:d.staff" })).code).toBe("invalid_input");
  data(
    await tool("draft_operation").run({
      operation: {
        op: "addProcess",
        department: "org:d",
        id: "quote",
        name: "Quote",
        steps: [{ id: "Write_quote", name: "Write quote" }],
      },
    }),
  );
  expect(error(await draw.run({ process: "process:quote" })).issues[0]?.reason).toMatch(
    /Write_quote has no performer; set it with linkStep performer first \(org:d when the participant does not know who performs it\)/,
  );
  data(
    await tool("draft_operation").run({
      operation: {
        op: "linkStep",
        process: "process:quote",
        step: "Write_quote",
        performer: "role:d.staff",
      },
    }),
  );
  expect(drawProcessDiagram).not.toHaveBeenCalled();
  expect(data(await draw.run({ process: "process:quote" }))).toEqual({
    accepted: true,
    kind: "process",
  });
  expect(drawProcessDiagram).toHaveBeenCalledExactlyOnceWith("process:quote");
});

test("draw_process_diagram draws a lane for another department's existing role", async () => {
  const files = new Map([
    ...BASE,
    [
      OWN,
      'department d "Own department" { role staff "Staff" process ship "Ship" { step pack "Pack" { role staff } step hand_over "Hand over" { role other.secret } } }',
    ],
  ]);
  const compiled = await compile(files);
  const drawProcessDiagram = vi.fn(async (_process: ProcessKey) => ({ ok: true as const }));
  const tools = createInterviewDraftTools({
    department: "org:d",
    locale: "en",
    authorize: () => true,
    snapshot: async () => ({ compiled: { ref: "main", result: compiled }, files }),
    applyOperation: async () => ({ ok: true as const }),
    setProcess: async () => ({ ok: true as const }),
    drawProcessDiagram,
    applyOperations: async () => ({ ok: true as const }),
    plannedDeclarations: async (operations) => ({ ok: true, declared: operations.map(() => []) }),
    noteOpenPoint: async () => ({ ok: true as const }),
    resolveOpenPoint: async () => ({ ok: true as const }),
  });
  const draw = tools.find((entry) => entry.name === "draw_process_diagram");
  if (!draw) throw new Error("No draw_process_diagram");
  expect(data(await draw.run({ process: "process:ship" }))).toEqual({
    accepted: true,
    kind: "process",
  });
  expect(drawProcessDiagram).toHaveBeenCalledExactlyOnceWith("process:ship");
});

test("the model-facing schemas say what manual means and that processes are drafted with a diagram", async () => {
  const { tool } = await setup();
  const schemas = JSON.stringify(
    ["draft_operation", "draft_process"].map((name) =>
      z.toJSONSchema(tool(name).inputSchema, { io: "input", unrepresentable: "any" }),
    ),
  );
  // Once in linkStep, once in the process description's task links.
  expect(schemas.split(JSON.stringify(MANUAL_STEP_DESCRIPTION)).length - 1).toBe(2);
  expect(MANUAL_STEP_DESCRIPTION).toMatch(/without any IT system.*Medienbruch/);
  expect(tool("draft_operation").description).toMatch(
    /draft each described process with draft_process so it gets a generated diagram; addProcess alone yields no BPMN/,
  );
  expect(tool("draw_process_diagram").description).toMatch(/generated BPMN diagram/);
});

test("bounded input/output refuses whole oversized values, never partial context or mutations", async () => {
  const { host, tool, snapshot, applyOperation } = await setup();
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  for (const value of [
    cyclic,
    { query: "x".repeat(INTERVIEW_TOOL_LIMITS.input + 1) },
    { query: "\ud800" },
    { query: Number.NaN },
  ])
    expect(error(await tool("search_elements").run(value)).code).toBe("too_large");
  expect(snapshot).not.toHaveBeenCalled();
  const result = await host.snapshot();
  const files = new Map(result.files);
  files.set(OWN, "x".repeat(INTERVIEW_TOOL_LIMITS.file + 1));
  snapshot.mockResolvedValue({ ...result, files });
  expect(error(await tool("get_file").run({ path: OWN })).code).toBe("too_large");
  expect(applyOperation).not.toHaveBeenCalled();
});

test("planner failures and thrown host errors never expose arbitrary foreign params or secrets", async () => {
  const { tool, applyOperation, snapshot } = await setup();
  applyOperation.mockResolvedValueOnce({
    ok: false,
    failure: { reason: "not_found", params: { element: "FOREIGN_TEXT_SENTINEL", file: FOREIGN } },
  });
  const refusal = await tool("draft_operation").run({
    operation: { op: "addRole", department: "org:d", name: "Helper" },
  });
  expect(error(refusal)).toEqual({
    code: "planner_refused",
    issues: [{ field: "operation", reason: "not_found" }],
  });
  snapshot.mockRejectedValueOnce(new Error("FOREIGN_TEXT_SENTINEL secret connection string"));
  const failed = await tool("search_elements").run({});
  expect(error(failed).code).toBe("internal_error");
  expect(JSON.stringify({ refusal, failed })).not.toMatch(
    /FOREIGN_|connection string|other\/other/,
  );
});

test("real new compiler errors refuse the public tool without accepting the tentative draft", async () => {
  const { tool, accepted, files, applyOperation } = await setup();
  const operation = {
    op: "writeDepartmentText",
    path: "departments/d/broken.c4v",
    mode: "create",
    text: "department d { uses unresolved_system }",
  };
  const refusal = await tool("write_department_text").run({ operation });
  expect(error(refusal)).toMatchObject({
    code: "compile_errors",
    issues: [
      { field: "interview", reason: expect.stringMatching(/Correct new compiler errors/) },
      { field: operation.path, reason: "C4V-REF-001" },
    ],
  });
  expect(accepted).toEqual([]);
  expect(files().has(operation.path)).toBe(false);
  expect(applyOperation).toHaveBeenCalledTimes(1);
  expect(
    data(
      await tool("write_department_text").run({
        operation: { ...operation, text: "department d { uses erp }" },
      }),
    ),
  ).toMatchObject({ accepted: true, freeText: true });
  expect(accepted).toHaveLength(1);
});

test("non-planner stale/capacity refusals retain API codes and never masquerade as planner failures", async () => {
  const { tool, applyOperation, accepted } = await setup();
  for (const code of [
    "ref_changed",
    "forbidden",
    "service_unavailable",
    "payload_too_large",
    "conflict",
  ] as const) {
    applyOperation.mockResolvedValueOnce({ ok: false, code });
    const refusal = await tool("draft_operation").run({
      operation: { op: "addRole", department: "org:d", name: "Helper" },
    });
    expect(error(refusal).code).toBe(code);
    expect(error(refusal).issues[0]?.field).toBe("interview");
  }
  expect(accepted).toEqual([]);
});

test("compiler guidance drops foreign locations and all raw params/messages", async () => {
  const { tool, applyOperation } = await setup();
  const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };
  applyOperation.mockResolvedValueOnce({
    ok: false,
    code: "compile_errors",
    introduced: [
      // No provider gets a finding about documents (ADR-0049 §8).
      { code: "C4V-DOC-001", severity: "error", source: { file: OWN, range }, params: {} },
      {
        code: "C4V-REF-001",
        severity: "error",
        source: { file: FOREIGN, range },
        params: { text: "FOREIGN_TEXT_SENTINEL" },
      },
      {
        code: "C4V-REF-001",
        severity: "error",
        source: { file: OWN, range },
        params: { text: "FOREIGN_TEXT_SENTINEL" },
      },
      {
        code: "C4V-REF-001",
        severity: "error",
        source: { file: `departments/d/${"a".repeat(300)}.c4v`, range },
        params: {},
      },
    ],
  });
  const refusal = await tool("draft_operation").run({
    operation: { op: "addRole", department: "org:d", name: "Helper" },
  });
  expect(error(refusal).issues).toHaveLength(3);
  expect(error(refusal).issues[1]).toEqual({ field: OWN, reason: "C4V-REF-001" });
  expect(error(refusal).issues[2]).toEqual({ field: "operation", reason: "C4V-REF-001" });
  expect(JSON.stringify(refusal)).not.toMatch(/FOREIGN_|other\/other|params/);
});

test("finite scoped context and complete-output caps produce explicit whole-result refusals", async () => {
  const { host, tool, snapshot } = await setup();
  const original = await host.snapshot();
  const files = new Map(original.files);
  for (let i = 0; i < INTERVIEW_TOOL_LIMITS.files; i++)
    files.set(`departments/d/notes_${i}.c4v`, "// note");
  snapshot.mockResolvedValueOnce({ ...original, files });
  expect(error(await tool("list_files").run({})).code).toBe("too_large");
  const system = original.compiled.result.model.elements["element:erp"];
  if (!system) throw new Error("Missing fixture system");
  const fixtureModel = (entries: Record<string, unknown>): CompanyModel => {
    const model: CompanyModel = { elements: {} };
    Object.assign(model.elements, entries);
    return model;
  };
  const elements = Object.fromEntries(
    Array.from({ length: INTERVIEW_TOOL_LIMITS.elements + 1 }, (_, i) => [
      `element:s_${i}`,
      { ...system, key: `element:s_${i}`, name: "x".repeat(2_000) },
    ]),
  );
  snapshot.mockResolvedValueOnce({
    ...original,
    compiled: {
      ...original.compiled,
      result: {
        ...original.compiled.result,
        model: fixtureModel(elements),
      },
    },
  });
  expect(error(await tool("search_elements").run({})).code).toBe("too_large");
  snapshot.mockResolvedValueOnce({
    ...original,
    compiled: {
      ...original.compiled,
      result: {
        ...original.compiled.result,
        model: fixtureModel(Object.fromEntries(Object.entries(elements).slice(0, 30))),
      },
    },
  });
  expect(error(await tool("search_elements").run({ limit: 50 }))).toMatchObject({
    code: "too_large",
    issues: [{ reason: expect.stringMatching(/Result exceeds/) }],
  });
});

test("interface carries references cannot reach the host outside the scoped context", async () => {
  const { tool, applyOperation } = await setup();
  const refusal = await tool("draft_operation").run({
    operation: {
      op: "addLocalInterface",
      department: "org:d",
      name: "Transfer",
      source: "element:erp",
      target: "element:crm",
      carries: ["data:other.private"],
    },
  });
  expect(error(refusal).code).toBe("forbidden");
  expect(applyOperation).not.toHaveBeenCalled();
});

test("sparse and aggregate oversized JSON is rejected before whole serialization", async () => {
  const { tool, snapshot } = await setup();
  const sparse = new Array(INTERVIEW_TOOL_LIMITS.nodes + 1);
  const aggregate = Array.from({ length: 64 }, () => "x".repeat(1_100));
  const serializer = vi.spyOn(JSON, "stringify");
  let sparseResult: InterviewToolResult;
  let aggregateResult: InterviewToolResult;
  try {
    sparseResult = await tool("search_elements").run({ query: sparse });
    aggregateResult = await tool("search_elements").run({ query: aggregate });
    expect(serializer).not.toHaveBeenCalled();
  } finally {
    serializer.mockRestore();
  }
  expect(error(sparseResult).code).toBe("too_large");
  expect(error(aggregateResult).code).toBe("too_large");
  expect(snapshot).not.toHaveBeenCalled();
});

test.each(["get_file", "draft_operation"])(
  "revocation while snapshot awaits fences %s before execution",
  async (name) => {
    const { host, tool, snapshot, authorize, applyOperation } = await setup();
    const original = await host.snapshot();
    let release: (() => void) | undefined;
    let entered: (() => void) | undefined;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const blocked = new Promise<void>((resolve) => {
      entered = resolve;
    });
    snapshot.mockImplementationOnce(async () => {
      entered?.();
      await waiting;
      return original;
    });
    const input =
      name === "get_file"
        ? { path: OWN }
        : { operation: { op: "addRole", department: "org:d", name: "Helper" } };
    const pending = tool(name).run(input);
    await blocked;
    authorize.mockReturnValue(false);
    release?.();
    const refusal = await pending;
    expect(error(refusal).code).toBe("forbidden");
    expect(JSON.stringify(refusal)).not.toContain("Own department");
    expect(applyOperation).not.toHaveBeenCalled();
  },
);

test("final live check withholds a read result when revocation becomes known during execution", async () => {
  const { tool, authorize } = await setup();
  authorize.mockReturnValueOnce(true).mockReturnValueOnce(true).mockReturnValueOnce(false);
  const result = await tool("get_file").run({ path: OWN });
  expect(error(result).code).toBe("forbidden");
  expect(JSON.stringify(result)).not.toContain(BASE.get(OWN));
});

test("accepted mutation followed by revocation withholds output without claiming rollback", async () => {
  const { tool, applyOperation, authorize, accepted, files } = await setup();
  const original = applyOperation.getMockImplementation();
  if (!original) throw new Error("Missing real planner host");
  applyOperation.mockImplementationOnce(async (operation) => {
    const result = await original(operation);
    authorize.mockReturnValue(false);
    return result;
  });
  const result = await tool("draft_operation").run({
    operation: {
      op: "addRole",
      department: "org:d",
      id: "helper",
      name: "Helper",
    },
  });
  expect(error(result)).toMatchObject({
    code: "forbidden",
    issues: [{ reason: "Interview permission changed before returning tool data" }],
  });
  expect(accepted).toHaveLength(1);
  expect(files().get(OWN)).toContain('role helper "Helper"');
  expect(applyOperation).toHaveBeenCalledTimes(1);
  expect(tool("draft_operation").description).toMatch(/forbidden alone does not prove rollback/);
});

test("interview read guidance names only available tools and actual fixed-context limits", async () => {
  const { tool } = await setup();
  for (const name of ["search_elements", "list_files", "get_file"]) {
    const description = tool(name).description;
    expect(description).not.toMatch(
      /get_element|validate_dsl|list_refs|main|scenario|1 MB|\.bpmn|c4visual\.json/,
    );
    expect(description).toMatch(/current interview/);
    expect(description).toMatch(/Returns /);
  }
  expect(tool("get_file").description).toMatch(/16,000 UTF-16/);
  expect(tool("get_file").description).toMatch(/listed by list_files/);
  expect(tool("search_elements").description).toMatch(/draft_operations\/draft_process/);
});

test("draft_operations applies one answer's operations together and names a refused one by index", async () => {
  const { tool, accepted, applyBatch } = await setup();
  const batch = tool("draft_operations");
  const role = { op: "addRole", department: "org:d", id: "lead", name: "Lead" };
  // A foreign target is refused before the host, naming its index.
  expect(
    error(
      await batch.run({
        operations: [role, { op: "setDescription", element: "org:other", description: "x" }],
      }),
    ),
  ).toMatchObject({ code: "forbidden", issues: [{ field: "operations.1" }] });
  expect(applyBatch).not.toHaveBeenCalled();
  // A planner refusal names the operation it refused.
  expect(
    error(
      await batch.run({
        operations: [role, { op: "linkStep", process: "process:order", step: "check" }],
      }),
    ),
  ).toMatchObject({
    code: "planner_refused",
    issues: [{ field: "operations.1.name", reason: "name_required" }],
  });
  expect(
    data(
      await batch.run({
        operations: [
          { op: "addRole", department: "org:d", id: "buyer", name: "Buyer" },
          { op: "updateRole", role: "role:d.buyer", count: 2 },
        ],
      }),
    ),
  ).toEqual({ accepted: true, operations: 2 });
  expect(accepted.map((operation) => operation.op)).toContain("updateRole");
  expect(error(await batch.run({ operations: [] })).code).toBe("invalid_input");
  expect(
    error(await batch.run({ operations: Array.from({ length: 26 }, () => ({ ...role })) })).code,
  ).toBe("invalid_input");
});

test("a later operation may refer to what an earlier one creates without an id: the tool's own example", async () => {
  const { tool, accepted, files } = await setup();
  const batch = tool("draft_operations");
  // The description's example, in this fixture's department.
  expect(
    data(
      await batch.run({
        operations: [
          { op: "addRole", department: "org:d", name: "Sales" },
          {
            op: "linkStep",
            process: "process:order",
            step: "check",
            name: "Check",
            performer: "role:d.sales",
          },
        ],
      }),
    ),
  ).toEqual({ accepted: true, operations: 2 });
  expect(accepted.map((operation) => operation.op)).toEqual(["addRole", "linkStep"]);
  expect(files().get(OWN)).toContain("role sales");
  // A name whose id is taken (the catalog's `erp`) gets the planner's next free id.
  expect(
    data(
      await batch.run({
        operations: [
          { op: "addLocalSystem", department: "org:d", name: "ERP" },
          { ...LOCAL_INTERFACE, source: "element:d.erp_2" },
        ],
      }),
    ),
  ).toEqual({ accepted: true, operations: 2 });
  expect(files().get(OWN)).toContain("local system erp_2");
});

test("an id derived from a name never names an existing element of another department", async () => {
  const { tool, applyBatch } = await setup();
  // `Hidden` derives `hidden`, another department's process: the planner takes `hidden_2`, so
  // the later operation targets the foreign process and is refused before the host.
  expect(
    error(
      await tool("draft_operations").run({
        operations: [
          { op: "addProcess", department: "org:d", name: "Hidden" },
          { op: "setDescription", element: "process:hidden", description: "x" },
        ],
      }),
    ),
  ).toMatchObject({ code: "forbidden", issues: [{ field: "operations.1" }] });
  expect(applyBatch).not.toHaveBeenCalled();
});

test("open points are noted and resolved by the host, processes renamed by an operation", async () => {
  const { tool, noteOpenPoint, resolveOpenPoint, accepted } = await setup();
  expect(data(await tool("note_open_point").run({ statement: "Who approves?" }))).toEqual({
    accepted: true,
    openPoint: "noted",
  });
  expect(noteOpenPoint).toHaveBeenCalledExactlyOnceWith({
    reason: "clarification",
    statement: "Who approves?",
  });
  data(
    await tool("note_open_point").run({
      statement: "Rename a drawn step",
      reason: "drawn_diagram",
    }),
  );
  expect(error(await tool("note_open_point").run({ statement: "" })).code).toBe("invalid_input");
  expect(data(await tool("resolve_open_point").run({ statement: "Known" }))).toEqual({
    accepted: true,
    openPoint: "resolved",
  });
  expect(error(await tool("resolve_open_point").run({ statement: "Unknown" }))).toEqual({
    code: "planner_refused",
    issues: [{ field: "statement", reason: "No open point with exactly this statement" }],
  });
  expect(resolveOpenPoint).toHaveBeenCalledTimes(2);
  expect(
    data(await tool("rename_process").run({ process: "process:order", name: "Order intake" })),
  ).toEqual({ accepted: true, op: "renameProcess", freeText: false });
  expect(accepted.at(-1)).toEqual({
    op: "renameProcess",
    process: "process:order",
    name: "Order intake",
  });
  expect(
    error(await tool("rename_process").run({ process: "process:hidden", name: "X" })).code,
  ).toBe("forbidden");
  expect(
    error(await tool("rename_process").run({ process: "process:order", name: "a\nb" })).code,
  ).toBe("invalid_input");
});

// A local interface with `protocol manuell` would lose its Medienbruch; the check refuses it.
const LOCAL_INTERFACE = {
  op: "addLocalInterface",
  department: "org:d",
  id: "order_export",
  name: "Order export",
  source: "element:erp",
  target: "element:crm",
} as const;

test("an open-set value close to a known one is refused with the known values, the corrected one is accepted", async () => {
  const { tool, accepted, applyBatch, files } = await setup();
  const batch = tool("draft_operations");
  const role = { op: "addRole", department: "org:d", id: "buyer", name: "Buyer" };
  const result = await mockTurn(
    batch,
    { operations: [role, { ...LOCAL_INTERFACE, protocol: "manuell" }] },
    (refusal) => {
      expect(error(refusal)).toEqual({
        code: "invalid_input",
        issues: [
          {
            field: "operations.1.protocol",
            reason: `operations.1.protocol: "manuell" is no known value, but close to "manual". Known values: ${KNOWN_INTERFACE_PROTOCOLS.map((value) => `"${value}"`).join(", ")}. Use the known value meant; if it is the company's own value, send it again unchanged.`,
            allowedValues: [...KNOWN_INTERFACE_PROTOCOLS],
          },
        ],
      });
      // Nothing of the call reached the host.
      expect(applyBatch).not.toHaveBeenCalled();
      expect(accepted).toEqual([]);
      return { operations: [role, { ...LOCAL_INTERFACE, protocol: "manual" }] };
    },
  );
  expect(data(result.retry)).toEqual({ accepted: true, operations: 2 });
  expect(files().get(OWN)).toContain("protocol manual");
  // The single-operation tool checks the same, case included; the other open sets too.
  for (const [operation, field, known] of [
    [{ ...LOCAL_INTERFACE, protocol: "Manual" }, "protocol", KNOWN_INTERFACE_PROTOCOLS],
    [{ ...LOCAL_INTERFACE, format: "jsonn" }, "format", KNOWN_DATA_FORMATS],
    [
      { op: "addLocalSystem", department: "org:d", name: "Sheet", category: "spreadsheets" },
      "category",
      KNOWN_SYSTEM_CATEGORIES,
    ],
  ] as const) {
    expect(error(await tool("draft_operation").run({ operation }))).toMatchObject({
      code: "invalid_input",
      issues: [{ field: `operation.${field}`, allowedValues: [...known] }],
    });
  }
});

test("open-set values close to no known one, and short ones, stay the company's own", async () => {
  const { tool, accepted } = await setup();
  expect(
    data(
      await tool("draft_operations").run({
        operations: [
          { ...LOCAL_INTERFACE, id: "a", protocol: "ftp", format: "csv" },
          { ...LOCAL_INTERFACE, id: "b", protocol: "hausintern" },
          { op: "addLocalSystem", department: "org:d", name: "Sheet", category: "excel" },
          { op: "addLocalSystem", department: "org:d", name: "Quote", category: "cpq" },
        ],
      }),
    ),
  ).toEqual({ accepted: true, operations: 4 });
  expect(accepted).toHaveLength(4);
});

test("a near miss is refused once per value and passes when sent again; every field of an operation is named", async () => {
  const { tool, accepted } = await setup();
  const batch = tool("draft_operations");
  const smtp = { ...LOCAL_INTERFACE, protocol: "smtp" };
  expect(error(await batch.run({ operations: [smtp] }))).toMatchObject({
    code: "invalid_input",
    issues: [{ field: "operations.0.protocol" }],
  });
  expect(data(await batch.run({ operations: [smtp] }))).toEqual({ accepted: true, operations: 1 });
  expect(accepted).toHaveLength(1);
  const both = { ...LOCAL_INTERFACE, id: "b", protocol: "manuell", format: "jsonn" };
  expect(error(await batch.run({ operations: [both] }))).toMatchObject({
    issues: [{ field: "operations.0.protocol" }, { field: "operations.0.format" }],
  });
});

test("a near miss repeated in several operations of one call is named in each, and none passes unnamed", async () => {
  const { tool, accepted } = await setup();
  const batch = tool("draft_operations");
  const fax = (id: string, protocol: string) => ({ ...LOCAL_INTERFACE, id, protocol });
  expect(
    error(
      await batch.run({
        operations: [fax("bestellung_fax", "manuell"), fax("lieferschein_fax", "manuell")],
      }),
    ),
  ).toMatchObject({
    code: "invalid_input",
    issues: [{ field: "operations.0.protocol" }, { field: "operations.1.protocol" }],
  });
  expect(accepted).toEqual([]);
  // Both copies were named, so the corrected retry fixes both.
  expect(
    data(
      await batch.run({
        operations: [fax("bestellung_fax", "manual"), fax("lieferschein_fax", "manual")],
      }),
    ),
  ).toEqual({ accepted: true, operations: 2 });
  expect(accepted).toHaveLength(2);
});

test("near misses past the issue limit are named on the next call, not passed", async () => {
  const { tool, accepted } = await setup();
  const batch = tool("draft_operations");
  // Nine operations with two distinct case variants each: 18 near misses, 16 answered at once.
  const protocols = [
    "Manual",
    "MANUAL",
    "mAnual",
    "maNual",
    "manUal",
    "manuAl",
    "manuaL",
    "MAnual",
  ];
  const formats = ["Json", "JSON", "jSon", "jsOn", "jsoN", "JSon", "jSON", "JsOn", "jsON"];
  const operations = formats.map((format, at) => ({
    ...LOCAL_INTERFACE,
    id: `fax_${at}`,
    protocol: protocols[at] ?? "mANUAL",
    format,
  }));
  const first = error(await batch.run({ operations }));
  expect(first.issues).toHaveLength(INTERVIEW_TOOL_LIMITS.issues);
  expect(first.issues.at(-1)?.field).toBe("operations.7.format");
  expect(error(await batch.run({ operations })).issues.map((issue) => issue.field)).toEqual([
    "operations.8.protocol",
    "operations.8.format",
  ]);
  expect(accepted).toEqual([]);
});

test("a missing closed-set value is reported as required, not as the string undefined", async () => {
  const { tool } = await setup();
  const issues = (
    error(
      await tool("draft_operations").run({
        operations: [{ op: "setProcessCategory", process: "process:order" }],
      }),
    ) as { issues: { reason: string; allowedValues?: string[] }[] }
  ).issues;
  expect(issues[0]?.reason).toContain("is required");
  expect(issues[0]?.reason).not.toContain("undefined");
  expect(issues[0]?.allowedValues).toEqual(["core", "support", "management"]);
});

test("a value outside a closed set names the field, the value and the allowed values", async () => {
  const { tool, applyBatch } = await setup();
  const batch = tool("draft_operations");
  expect(
    error(
      await batch.run({
        operations: [{ op: "setProcessCategory", process: "process:order", category: "kern" }],
      }),
    ),
  ).toEqual({
    code: "invalid_input",
    issues: [
      {
        field: "operations.0.category",
        reason:
          'operations.0.category: "kern" is not allowed. Allowed values: "core", "support", "management".',
        allowedValues: ["core", "support", "management"],
      },
    ],
  });
  expect(
    error(
      await batch.run({
        operations: [{ op: "addMeasure", department: "org:d", name: "Quote", direction: "hoch" }],
      }),
    ),
  ).toMatchObject({
    code: "invalid_input",
    issues: [
      {
        field: "operations.0.direction",
        reason: expect.stringContaining('"hoch" is not allowed'),
        allowedValues: ["up", "down"],
      },
    ],
  });
  // A trigger object with a kind outside the trigger kinds names that kind.
  expect(
    error(await batch.run({ operations: [{ ...LOCAL_INTERFACE, trigger: { kind: "manuell" } }] })),
  ).toEqual({
    code: "invalid_input",
    issues: [
      {
        field: "operations.0.trigger.kind",
        reason:
          'operations.0.trigger.kind: "manuell" is not allowed. Allowed values: "event", "manual", "ondemand", "schedule".',
        allowedValues: ["event", "manual", "ondemand", "schedule"],
      },
    ],
  });
  expect(applyBatch).not.toHaveBeenCalled();
});

test("a process's place and hand-offs: own processes only, a follow-up an existing process (ADR-0017 2026-12-06)", async () => {
  const { tool, accepted } = await setup();
  const draft = async (operation: Record<string, unknown>) =>
    tool("draft_operation").run({ operation });
  // The own process on a catalog stage, and another department's existing process as its
  // follow-up (read-only), are accepted.
  for (const operation of [
    {
      op: "setProcessStage",
      process: "process:order",
      valueStream: "valueStream:o2c",
      stage: "stage:o2c.auftrag",
    },
    { op: "addFollowUp", process: "process:order", followUp: "process:hidden" },
  ]) {
    const result = await draft(operation);
    expect(result.ok, JSON.stringify(result)).toBe(true);
  }
  expect(accepted.map((operation) => operation.op)).toEqual(["setProcessStage", "addFollowUp"]);
  // A follow-up that does not exist, a stage outside the catalog, and another department's process
  // as the one placed or changed are refused as the operation (the scope refusal).
  for (const operation of [
    { op: "addFollowUp", process: "process:order", followUp: "process:erfunden" },
    {
      op: "setProcessStage",
      process: "process:order",
      valueStream: "valueStream:o2c",
      stage: "stage:o2c.erfunden",
    },
    {
      op: "setProcessStage",
      process: "process:hidden",
      valueStream: "valueStream:o2c",
      stage: "stage:o2c.auftrag",
    },
    { op: "addFollowUp", process: "process:hidden", followUp: "process:order" },
    { op: "declineHandOff", process: "process:hidden", followUp: "process:order" },
  ])
    expect(error(await draft(operation)), JSON.stringify(operation)).toMatchObject({
      code: "forbidden",
    });
  expect(accepted).toHaveLength(2);
});

test("link_document places only the interview's documents, on processes of the department", async () => {
  const { host, applyOperation } = await setup();
  const link = (outcome?: InterviewDraftOutcome) => {
    const tool = createInterviewDraftTools({
      ...host,
      documents: ["document:d.a"],
      applyOperation: async (operation) => outcome ?? applyOperation(operation),
    }).find(({ name }) => name === "link_document");
    if (!tool) throw new Error("No link_document");
    return tool;
  };
  const input = {
    document: "document:d.a",
    describes: [{ process: "process:order", step: "check" }],
  };
  expect(error(await link().run({ ...input, document: "document:d.b" }))).toMatchObject({
    code: "forbidden",
    issues: [{ field: "document", allowedValues: ["document:d.a"] }],
  });
  for (const process of ["process:hidden", "process:unknown"])
    expect(error(await link().run({ ...input, describes: [{ process }] }))).toMatchObject({
      code: "forbidden",
      issues: [{ field: "describes.0.process" }],
    });
  expect(applyOperation).not.toHaveBeenCalled();
  // A step the process has not is told with those it has; what a change took away is passed on.
  const missing = { element: "process:order", step: "check" };
  expect(
    error(await link({ ok: false, failure: { reason: "not_found", params: missing } }).run(input)),
  ).toMatchObject({ code: "planner_refused", issues: [{ field: "describes" }] });
  const droppedLinks = [{ document: "document:d.a", process: "Order", step: "Check" }];
  expect(data(await link({ ok: true, droppedLinks }).run(input))).toMatchObject({
    accepted: true,
    droppedLinks,
  });
});

/** An interview from the documents a, b and c, whose changes answer `outcome` (accepted when left out). */
async function linking(outcome?: InterviewDraftOutcome) {
  const { host, authorize, snapshot } = await setup();
  const applyOperation = vi.fn(
    async (_: InterviewOperation): Promise<InterviewDraftOutcome> => ({ ok: true }),
  );
  const applyOperations = vi.fn(
    async (_: readonly InterviewOperation[]) => outcome ?? { ok: true as const },
  );
  const tools = createInterviewDraftTools({
    ...host,
    documents: ["document:d.a", "document:d.b", "document:d.c"],
    applyOperation,
    applyOperations,
  });
  const together = tools.find(({ name }) => name === "link_document")?.runTogether;
  if (!together) throw new Error("link_document cannot run together");
  return { tools, together, applyOperation, applyOperations, authorize, snapshot };
}
const place = (id: string, process = "process:order") => ({
  document: `document:d.${id}`,
  describes: [{ process, step: "check" }],
});

test("link_document calls in a row are one change on one read of the draft, each with its answer (#695)", async () => {
  const { tools, together, applyOperation, applyOperations, snapshot } = await linking();
  const accepted = {
    ok: true,
    data: { accepted: true, op: "setDocumentField", freeText: false },
  };
  expect(await together([place("a"), place("b"), place("c")])).toEqual([
    accepted,
    accepted,
    accepted,
  ]);
  expect(applyOperations).toHaveBeenCalledExactlyOnceWith(
    ["a", "b", "c"].map((id) => ({
      op: "setDocumentField",
      document: `document:d.${id}`,
      describes: [{ target: "process:order", step: "check" }],
    })),
  );
  expect(applyOperation).not.toHaveBeenCalled();
  expect(snapshot).toHaveBeenCalledOnce();
  // No other tool is planned with its neighbours.
  expect(tools.filter(({ runTogether }) => runTogether).map(({ name }) => name)).toEqual([
    "link_document",
  ]);
});

test("one by one when a call needs an answer of its own: a refusal, or two places for one document", async () => {
  const refused = await linking();
  const results = await refused.together([place("a"), place("b", "process:unknown"), place("c")]);
  expect(results.map(({ ok }) => ok)).toEqual([true, false, true]);
  expect(refused.applyOperations).not.toHaveBeenCalled();
  expect(refused.applyOperation).toHaveBeenCalledTimes(2);

  const twice = await linking();
  await twice.together([place("a"), { ...place("a"), describes: [] }]);
  expect(twice.applyOperations).not.toHaveBeenCalled();
  expect(twice.applyOperation).toHaveBeenCalledTimes(2);

  const step = await linking({
    ok: false,
    failure: { reason: "not_found", params: { element: "process:order", step: "check" } },
  });
  expect(await step.together([place("a"), place("b")])).toHaveLength(2);
  expect(step.applyOperation).toHaveBeenCalledTimes(2);
});

test("a refusal that one call or their number may cause is asked again call by call", async () => {
  for (const code of ["conflict", "payload_too_large", "compile_errors"] as const) {
    const { together, applyOperation } = await linking({ ok: false, code });
    applyOperation.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: false, code });
    const results = await together([place("a"), place("b"), place("c")]);
    expect(
      results.map(({ ok }) => ok),
      code,
    ).toEqual([true, false, true]);
  }
});

test("a place said twice is one", async () => {
  const { together, applyOperations } = await linking();
  const twice = [...place("a").describes, ...place("a").describes];
  await together([{ document: "document:d.a", describes: twice }, place("b")]);
  expect(applyOperations.mock.calls[0]?.[0][0]).toMatchObject({
    describes: [{ target: "process:order", step: "check" }],
  });
});

test("permission lost while the change is planned withholds the answers", async () => {
  const { together, applyOperations, authorize } = await linking();
  applyOperations.mockImplementation(async () => {
    authorize.mockResolvedValue(false);
    return { ok: true };
  });
  for (const result of await together([place("a"), place("b")]))
    expect(error(result).code).toBe("forbidden");
  expect(applyOperations).toHaveBeenCalledOnce();
});

test("what refuses the whole change is not asked again for each call", async () => {
  for (const code of ["service_unavailable", "forbidden", "ref_changed"] as const) {
    const { together, applyOperation } = await linking({ ok: false, code });
    for (const result of await together([place("a"), place("b")]))
      expect(error(result).code).toBe(code);
    expect(applyOperation).not.toHaveBeenCalled();
  }
  const revoked = await linking();
  revoked.authorize.mockResolvedValue(false);
  for (const result of await revoked.together([place("a"), place("b")]))
    expect(error(result).code).toBe("forbidden");
  expect(revoked.applyOperations).not.toHaveBeenCalled();
});

test("draft_process takes the process's key for its id, without a word of it in the schema (#695)", async () => {
  const { tool, setProcess } = await setup();
  const description = {
    id: "returns",
    name: "Returns",
    department: "org:d",
    pool: { id: "Pool" },
    lanes: [{ id: "Lane", name: "Staff", performer: "role:d.staff" }],
    nodes: [
      { id: "Start", kind: "noneStart", lane: "Lane" },
      { id: "Check", kind: "task", name: "Check", lane: "Lane" },
      { id: "End", kind: "noneEnd", lane: "Lane" },
    ],
    flows: [
      { id: "f1", source: "Start", target: "Check" },
      { id: "f2", source: "Check", target: "End" },
    ],
    openPoints: [],
  };
  const run = (id: string) => tool("draft_process").run({ description: { ...description, id } });
  data(await run("process:returns"));
  expect(setProcess).toHaveBeenLastCalledWith(expect.objectContaining({ id: "returns" }));
  for (const id of ["process:", "process:process:returns", "element:returns", "process:two words"])
    expect(error(await run(id)).code, id).toBe("invalid_input");
  for (const input of [null, "process:returns", { description: null }, {}])
    expect(error(await tool("draft_process").run(input)).code).toBe("invalid_input");
});
