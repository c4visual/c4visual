import * as mcp from "@c4visual/mcp";
import { COMPARE_TOOL_NAMES, PROPOSAL_TOOL_NAMES, READ_TOOL_NAMES } from "@c4visual/mcp";
import { elementsOfKind } from "@c4visual/model";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { afterAll, describe, expect, test } from "vitest";
import { z } from "zod";
import { defineTool } from "../src/tools/tool";
import { compiledExample, connect, exampleContext, PROPOSAL_STORE } from "./helpers";

// Every read tool declares an output schema and answers with `structuredContent` plus the same
// JSON as text. `connect` makes the SDK client check each answer against the listed schema
// and compares it with the text; this file pins the schemas and checks every tool and mode.

const session = await connect();
afterAll(() => session.close());
const { tools } = await session.client.listTools();
const model = (await compiledExample()).model;
const ajv = new AjvJsonSchemaValidator();

function toolNamed(name: string): Tool {
  const tool = tools.find((entry) => entry.name === name);
  if (tool === undefined) throw new Error(`no tool ${name}`);
  return tool;
}

/** Validates `value` against the tool's listed output schema, as a client would. */
function check(name: string, value: unknown) {
  const schema = toolNamed(name).outputSchema;
  if (schema === undefined) throw new Error(`${name} lists no output schema`);
  return ajv.getValidator(schema)(value);
}

/** Calls a tool and checks its answer: no error, valid structured content, text = its JSON. */
async function answer(name: string, args: Record<string, unknown> = {}) {
  const outcome = await session.call(name, args);
  expect(outcome.isError, outcome.text).toBe(false);
  expect(check(name, outcome.structured).errorMessage).toBeUndefined();
  expect(outcome.text).toBe(JSON.stringify(outcome.structured));
  // biome-ignore lint/suspicious/noExplicitAny: tests read arbitrary JSON answers.
  return outcome.structured as any;
}

describe("listing", () => {
  test("every read tool lists a closed object as its output schema", () => {
    for (const name of READ_TOOL_NAMES) {
      expect(toolNamed(name).outputSchema, name).toMatchObject({
        type: "object",
        additionalProperties: false,
      });
    }
  });

  test("the required output fields are what every answer of the tool has", () => {
    const required = Object.fromEntries(
      tools.map((tool) => [tool.name, [...(tool.outputSchema?.required ?? [])].sort()]),
    );
    expect(required).toEqual({
      list_refs: ["defaultRef", "refs"],
      search_elements: ["items", "ref", "total"],
      get_element: ["element", "kindLabel", "names", "ref", "source"],
      list_diagnostics: ["counts", "items", "ref", "total"],
      get_process_journey: [
        "flows",
        "handOffs",
        "interfaces",
        "names",
        "process",
        "ref",
        "steps",
        "systems",
      ],
      get_process_map: ["names", "ref", "valueStreams"],
      get_value_stream_maturity: ["names", "ref", "valueStreams"],
      // Two forms (overview or one object/capability): only the shared fields are required.
      get_masterdata_lineage: ["names", "ref"],
      get_capability_coverage: ["names", "ref"],
      validate_dsl: ["counts", "diagnostics", "ref", "resolved", "total", "valid"],
      list_files: ["files", "ref", "total"],
      get_file: ["content", "path", "ref", "size"],
      explain_measure: ["department", "measure", "names", "ref"],
      get_data_object: ["kind", "names", "object", "ref"],
      get_fact: ["dimensions", "fact", "fields", "keyFields", "names", "ref"],
      get_context_pack: ["format", "locale", "ref", "text"],
      get_join_path: ["fact", "joins", "names", "ref", "tables", "total"],
      find_source: ["field", "names", "ref"],
      get_document: ["describes", "document", "names", "ref", "state"],
    });
  });

  test("the element of get_element stays open: its fields depend on the kind", () => {
    const element = toolNamed("get_element").outputSchema?.properties?.element;
    expect(element).toMatchObject({
      type: "object",
      required: ["kind", "key", "id", "name"],
      additionalProperties: {},
    });
  });
});

describe("every tool and mode answers with valid structured content", () => {
  test("list_refs, search_elements and list_diagnostics, with and without a next page", async () => {
    expect((await answer("list_refs")).refs).toHaveLength(2);
    expect(await answer("search_elements", { query: "erp", limit: 2 })).toHaveProperty(
      "nextCursor",
    );
    const local = await answer("search_elements", { kinds: ["system"], local: true });
    expect(local.items.length).toBeGreaterThan(0);
    expect(local.items.every((item: { local?: true }) => item.local === true)).toBe(true);
    expect(await answer("list_diagnostics", { limit: 1 })).toHaveProperty("nextCursor");
    expect((await answer("list_diagnostics")).items.length).toBeGreaterThan(1);
  });

  test("get_element for every element of the example", async () => {
    const keys = Object.keys(model.elements).sort();
    expect(keys.length).toBeGreaterThan(50);
    for (const key of keys) {
      expect((await answer("get_element", { key })).element.key).toBe(key);
    }
  });

  test("get_process_journey for every process of the example", async () => {
    for (const process of elementsOfKind(model, "process")) {
      expect((await answer("get_process_journey", { process: process.key })).process.key).toBe(
        process.key,
      );
    }
  });

  test("get_masterdata_lineage: the overview, every object and every attribute group", async () => {
    expect(await answer("get_masterdata_lineage")).toHaveProperty("objects");
    for (const data of elementsOfKind(model, "masterData", "attributeGroup")) {
      expect(await answer("get_masterdata_lineage", { data: data.key })).toHaveProperty("groups");
    }
  });

  test("get_capability_coverage: the list, each status and every capability", async () => {
    expect(await answer("get_capability_coverage")).toHaveProperty("capabilities");
    for (const status of ["gap", "single", "overlap"]) {
      expect(await answer("get_capability_coverage", { status })).toHaveProperty("capabilities");
    }
    for (const capability of elementsOfKind(model, "capability")) {
      expect(
        await answer("get_capability_coverage", { capability: capability.key }),
      ).toHaveProperty("capability");
    }
  });

  test("explain_measure for every KPI, get_fact for every fact, get_data_object for all data", async () => {
    const measures = elementsOfKind(model, "measure");
    expect(measures.length).toBeGreaterThan(3);
    for (const measure of measures) {
      expect((await answer("explain_measure", { measure: measure.key })).measure).toBe(measure.key);
    }
    const facts = elementsOfKind(model, "transactionData").filter((data) =>
      elementsOfKind(model, "field").some((field) => field.parent === data.key),
    );
    expect(facts.length).toBeGreaterThan(2);
    for (const fact of facts) {
      expect((await answer("get_fact", { fact: fact.key })).fact).toBe(fact.key);
    }
    for (const data of elementsOfKind(model, "masterData", "attributeGroup", "transactionData")) {
      expect(await answer("get_data_object", { data: data.key })).toHaveProperty("object");
    }
  });

  test("get_join_path for every fact, find_source for every field", async () => {
    const facts = elementsOfKind(model, "transactionData").filter((data) =>
      elementsOfKind(model, "field").some((field) => field.parent === data.key),
    );
    let joins = 0;
    for (const fact of facts) {
      const json = await answer("get_join_path", { fact: fact.key, limit: 50 });
      expect(json.fact).toBe(fact.key);
      joins += json.total;
    }
    expect(joins).toBeGreaterThan(3);
    const fields = elementsOfKind(model, "field");
    expect(fields.length).toBeGreaterThan(10);
    for (const field of fields) {
      expect((await answer("find_source", { field: field.key })).field).toBe(field.key);
    }
  });

  test("validate_dsl with findings in the file and an ignored path", async () => {
    const json = await answer("validate_dsl", {
      files: [
        { path: "catalog/broken.c4v", content: 'system crm2 "CRM 2" {\n  owner {\n}\n' },
        { path: "notes/readme.txt", content: "ignored" },
      ],
    });
    expect(json.valid).toBe(false);
    expect(json.diagnostics.length).toBeGreaterThan(0);
    expect(json.ignored).toEqual(["notes/readme.txt"]);
  });

  test("list_files with and without a next page, and get_file for every listed file", async () => {
    expect(await answer("list_files", { limit: 1 })).toHaveProperty("nextCursor");
    const { files } = await answer("list_files");
    expect(files.length).toBeGreaterThan(10);
    for (const { path } of files) expect((await answer("get_file", { path })).path).toBe(path);
  });
});

describe("the proposal tools", () => {
  test("list closed output schemas and answer every proposal of the fake host validly", async () => {
    const host = await connect(exampleContext({ proposalStore: PROPOSAL_STORE, userId: "u-anna" }));
    const { tools: listed } = await host.client.listTools();
    const required = Object.fromEntries(
      listed
        .filter((tool) => (PROPOSAL_TOOL_NAMES as readonly string[]).includes(tool.name))
        .map((tool) => {
          expect(tool.outputSchema, tool.name).toMatchObject({
            type: "object",
            additionalProperties: false,
          });
          return [tool.name, [...(tool.outputSchema?.required ?? [])].sort()];
        }),
    );
    const shared = [
      "by",
      "commentCount",
      "createdAt",
      "head",
      "names",
      "number",
      "origin",
      "ref",
      "status",
      "target",
      "title",
      "updatedAt",
    ];
    expect(required).toEqual({
      list_proposals: ["names", "proposals"],
      get_proposal: [...shared, "base", "comments", "events"].sort(),
    });
    // `connect` checks each answer against the listed schema.
    const all = await host.call("list_proposals", { status: ["open", "merged", "withdrawn"] });
    expect(all.json.proposals).toHaveLength(PROPOSAL_STORE.length);
    for (const { proposal } of PROPOSAL_STORE) {
      const one = await host.call("get_proposal", { proposal: proposal.number });
      expect(one.isError, one.text).toBe(false);
    }
    await host.close();
  });
});

describe("the listed schemas are precise", () => {
  test("a client rejects undeclared fields, missing fields and unknown values", async () => {
    const journey = await answer("get_process_journey", { process: "o2c" });
    expect(check("get_process_journey", journey).valid).toBe(true);
    expect(check("get_process_journey", { ...journey, extra: 1 }).valid).toBe(false);
    const { systems: _systems, ...withoutSystems } = journey;
    expect(check("get_process_journey", withoutSystems).valid).toBe(false);
    const teleport = { ...journey, flows: [{ ...journey.flows[0], type: "teleport" }] };
    expect(check("get_process_journey", teleport).valid).toBe(false);
    const fatal = { ...journey, diagnostics: [{ ...journey.diagnostics[0], severity: "fatal" }] };
    expect(check("get_process_journey", fatal).valid).toBe(false);
    const falseFlag = { ...journey, flows: [{ ...journey.flows[0], medienbruch: false }] };
    expect(check("get_process_journey", falseFlag).valid).toBe(false);
  });

  test("errors carry only the text, so they need not match the output schema", async () => {
    const denied = await connect(exampleContext({ allow: () => false }));
    const forbidden = await denied.call("get_process_journey", { process: "o2c" });
    await denied.close();
    expect(forbidden.json.error.code).toBe("forbidden");
    // `call` checks that errors have no structured content.
    expect((await session.call("get_element", { key: "nowhere" })).isError).toBe(true);
    expect((await session.call("search_elements", { limit: 0 })).isError).toBe(true);
  });

  test("an answer with a field its schema does not declare is an error, not data", async () => {
    const drifting = defineTool({
      name: "list_refs",
      title: "Drifting",
      description: "Returns {}.",
      input: {},
      output: z.strictObject({ defaultRef: z.string() }),
      permission: "read",
      readsRef: false,
      async run(_args, { ctx }) {
        return { defaultRef: ctx.defaultRef, undeclared: true } as { defaultRef: string };
      },
    });
    const server = new McpServer({ name: "drift", version: "0.0.0" });
    drifting.register(server, exampleContext());
    const client = new Client({ name: "c4visual-test", version: "0.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
    const result = await client.callTool({ name: "list_refs", arguments: {} });
    await client.close();
    await server.close();
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toMatch(/Output validation error/);
  });
});

// The public schemas are the contract registered with the SDK, including optional fields and
// both forms of lineage/coverage. Public consumers must not parse a second, drifting definition.
test("public read schemas match the registered output contracts", async () => {
  const reader = await connect({
    ...exampleContext({ proposalStore: PROPOSAL_STORE }),
    compareRefs: () => Promise.reject(new Error("not called")),
  });
  try {
    const { tools: readable } = await reader.client.listTools();
    const schemas = {
      list_refs: mcp.ListRefsOutputSchema,
      search_elements: mcp.SearchElementsOutputSchema,
      get_element: mcp.GetElementOutputSchema,
      list_diagnostics: mcp.ListDiagnosticsOutputSchema,
      get_process_journey: mcp.GetProcessJourneyOutputSchema,
      get_process_map: mcp.GetProcessMapOutputSchema,
      get_value_stream_maturity: mcp.GetValueStreamMaturityOutputSchema,
      get_masterdata_lineage: mcp.GetMasterDataLineageOutputSchema,
      get_capability_coverage: mcp.GetCapabilityCoverageOutputSchema,
      validate_dsl: mcp.ValidateDslOutputSchema,
      list_files: mcp.ListFilesOutputSchema,
      get_file: mcp.GetFileOutputSchema,
      explain_measure: mcp.ExplainMeasureOutputSchema,
      get_data_object: mcp.GetDataObjectOutputSchema,
      get_fact: mcp.GetFactOutputSchema,
      get_context_pack: mcp.GetContextPackOutputSchema,
      get_join_path: mcp.GetJoinPathOutputSchema,
      find_source: mcp.FindSourceOutputSchema,
      get_document: mcp.GetDocumentOutputSchema,
      list_proposals: mcp.ListProposalsOutputSchema,
      get_proposal: mcp.GetProposalOutputSchema,
      compare_refs: mcp.CompareRefsOutputSchema,
    };
    expect(Object.keys(schemas)).toEqual([
      ...READ_TOOL_NAMES,
      ...PROPOSAL_TOOL_NAMES,
      ...COMPARE_TOOL_NAMES,
    ]);
    for (const [name, schema] of Object.entries(schemas)) {
      const listed = readable.find((tool) => tool.name === name)?.outputSchema;
      const json = z.toJSONSchema(schema, { target: "draft-7" });
      expect(listed, name).toMatchObject({
        type: "object",
        additionalProperties: false,
        properties: json.properties,
        required: json.required,
      });
    }
  } finally {
    await reader.close();
  }
});
