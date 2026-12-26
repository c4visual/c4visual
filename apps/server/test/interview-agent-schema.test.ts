import type {
  MessageCreateParamsStreaming,
  TextBlockParam,
  ToolResultBlockParam,
} from "@anthropic-ai/sdk/resources/messages";
import { beforeEach, expect, test } from "vitest";
import { AGENT_DSL, agentFixture, withAgentFiles } from "./interview-agent-fixture.ts";
import { scriptedEvents, sendAnthropicEvents } from "./scripted-anthropic.ts";

// No physical layer leaves through the interview (the physical layer is IT's only, ADR-0042)
// on the real local SDK path with a scripted provider (no provider
// contact, no live run): the department writes a record a catalog table holds and a column maps,
// yet no request of a turn carries a `schema:` key or a physical name, and the six schema
// operations a model might draft are refused, so nothing is drafted. Neither does a document of the
// catalog reach the provider (spec 1.6, ADR-0049).

/** The catalog's physical names, and a document of the catalog (spec 1.6, ADR-0049). */
const SCHEMA_SENTINELS = [
  "PHYSICAL_SCHEMA_SENTINEL",
  "PHYSICAL_TABLE_SENTINEL",
  "PHYSICAL_COLUMN",
  "DOCUMENT_SENTINEL",
];
/** A key of namespace `schema` (a schema, a table, a column), as the model keys print them. */
const SCHEMA_KEY = /schema:[a-z0-9_]/;

withAgentFiles({
  "catalog/documents.c4v":
    'document erp_guide "DOCUMENT_SENTINEL_CATALOG" { kind system_guide describes erp }\n',
  // Its own file: `get_file` returns the department's main file whole.
  "departments/sales/documents.c4v":
    'department sales { document own "DOCUMENT_SENTINEL_OWN" { kind test_case kind test_case describes order } }\n',
  "catalog/data.c4v":
    'transactionData auftrag "Auftrag" { origin erp field nummer "Auftragsnummer" { key } }\n',
  "catalog/schemas.c4v": [
    'schema erp_dbo "PHYSICAL_SCHEMA_SENTINEL" {',
    "  system erp",
    '  database "PHYSICAL_DATABASE"',
    '  table kopf "PHYSICAL_TABLE_SENTINEL" {',
    "    holds auftrag",
    '    column nummer "PHYSICAL_COLUMN_NR" { key  maps auftrag.nummer }',
    "  }",
    "}",
    "",
  ].join("\n"),
  [AGENT_DSL]:
    'department sales "Sales" { role clerk "Clerk" {} process order "Order" { step erfassen "Erfassen" { system erp writes auftrag } } }\n',
});

type Fixture = Awaited<ReturnType<typeof agentFixture>>;
let s: Fixture;
let generated = 0;
let script: (index: number) => unknown[] = () => scriptedEvents([]);
beforeEach(async () => {
  generated = 0;
  s = await agentFixture(async (request, response) => {
    if (request.path === "/v1/messages/count_tokens") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ input_tokens: 100 }));
      return;
    }
    sendAnthropicEvents(response, script(generated++));
  });
});
const generations = () =>
  s.provider.requests
    .filter((request) => request.path === "/v1/messages")
    .map((request) => request.body as MessageCreateParamsStreaming);
/** The tool results the call after the scripted tool round sends back, by tool order. */
function toolResults(body: MessageCreateParamsStreaming | undefined): unknown[] {
  const last = body?.messages.at(-1);
  const blocks = Array.isArray(last?.content) ? (last.content as ToolResultBlockParam[]) : [];
  return blocks.map((block) =>
    JSON.parse(
      typeof block.content === "string"
        ? block.content
        : ((block.content?.[0] as TextBlockParam | undefined)?.text ?? "null"),
    ),
  );
}
/** No `schema:` key and no physical name in `payload`. */
function withoutPhysicalLayer(payload: unknown): void {
  const text = JSON.stringify(payload);
  expect(text).not.toMatch(SCHEMA_KEY);
  for (const sentinel of SCHEMA_SENTINELS) expect(text).not.toContain(sentinel);
}

test("the provider payload of the opening and of an answer holds no schema: key", async () => {
  script = (index) =>
    index === 0
      ? scriptedEvents([], "Welche Daten erfassen Sie im Auftrag?")
      : index === 1
        ? scriptedEvents([
            {
              name: "draft_operations",
              input: {
                operations: [
                  { op: "addRole", department: "org:sales", id: "disponent", name: "Disponent" },
                ],
              },
            },
          ])
        : scriptedEvents([], "Danke, das ist im Entwurf.");
  expect((await s.turn({ opening: true, locale: "de" })).kind).toBe("complete");
  expect(
    (await s.turn({ text: "Die Auftragsnummer erfasst der Disponent.", locale: "de" })).kind,
  ).toBe("complete");
  expect(generated).toBe(3);
  // Every request of both turns: the generations and the token counts.
  expect(s.provider.requests.length).toBeGreaterThanOrEqual(3);
  for (const request of s.provider.requests) withoutPhysicalLayer(request.body);
  // The department's record reaches the provider, its tables and columns do not.
  expect(JSON.stringify(generations()[0])).toContain("data:auftrag");
  const { content } = await s.current();
  expect(content.operations).toEqual([
    { op: "addRole", department: "org:sales", id: "disponent", name: "Disponent" },
  ]);
  // Nor does the draft the participant sees name a document: a finding at one keeps its code only.
  const preview = content.draft?.preview;
  expect(preview?.elements.map(({ key }) => key)).toContain("process:order");
  expect(preview?.findings?.current).toContainEqual({ code: "C4V-SYN-002", severity: "warning" });
  expect(JSON.stringify(preview)).not.toMatch(/document:|DOCUMENT_SENTINEL/);
});

test("a schema operation the model drafts is refused and nothing is drafted", async () => {
  const drafted = [
    { op: "addSchema", name: "staging", system: "element:erp" },
    { op: "addTable", schema: "schema:erp_dbo", name: "POS" },
    { op: "addColumn", table: "schema:erp_dbo.kopf", name: "DATUM" },
    { op: "setSchemaField", schema: "schema:erp_dbo", database: "ERPDB" },
    { op: "setTableField", table: "schema:erp_dbo.kopf", dbt: "stg_kopf" },
    { op: "setColumnField", column: "schema:erp_dbo.kopf.nummer", key: true },
  ];
  script = (index) =>
    index === 0
      ? scriptedEvents(
          drafted.map((operation) => ({
            name: "draft_operations",
            input: { operations: [operation] },
          })),
        )
      : scriptedEvents([], "Das ist noch nicht im Entwurf.");
  expect((await s.turn({ text: "Die Nummer steht in der Tabelle KOPF.", locale: "de" })).kind).toBe(
    "complete",
  );
  const [first, second] = generations();
  withoutPhysicalLayer(first);
  const results = toolResults(second) as { ok: boolean }[];
  expect(results.map((result) => result.ok)).toEqual(drafted.map(() => false));
  // The refusals echo none of the catalog's physical layer.
  withoutPhysicalLayer(results);
  expect((await s.current()).content.operations).toEqual([]);
});

// The read tools' search scope drops the physical layer in packages/mcp (its interview scope):
// this test passes together with that change.
test("the read tools' results the provider gets back hold no schema: key or physical name", async () => {
  const reads = [
    { name: "search_elements", input: { query: "PHYSICAL", limit: 50 } },
    { name: "search_elements", input: { query: "kopf", limit: 50 } },
    { name: "search_elements", input: { query: "erp", limit: 50 } },
    { name: "list_files", input: { limit: 50 } },
    { name: "get_file", input: { path: AGENT_DSL } },
  ];
  script = (index) =>
    index === 0 ? scriptedEvents(reads) : scriptedEvents([], "Welche Daten erfassen Sie?");
  expect((await s.turn({ text: "Wo steht die Auftragsnummer?", locale: "de" })).kind).toBe(
    "complete",
  );
  const [, second] = generations();
  const results = toolResults(second) as { ok: boolean }[];
  expect(results.map((result) => result.ok)).toEqual(reads.map(() => true));
  for (const request of s.provider.requests) withoutPhysicalLayer(request.body);
  // The catalog's system still reaches the provider through the search.
  expect(JSON.stringify(results)).toContain("element:erp");
});
