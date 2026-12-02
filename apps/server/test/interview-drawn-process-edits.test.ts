import type { MessageCreateParamsStreaming } from "@anthropic-ai/sdk/resources/messages";
import { beforeEach, expect, test } from "vitest";
import { agentFixture } from "./interview-agent-fixture.ts";
import { anthropicEvents, scriptedEvents, sendAnthropicEvents } from "./scripted-anthropic.ts";

// A process whose diagram this interview drew (draw_process_diagram) stays editable like a
// described one: its diagram is derived from the DSL steps, so an edit changes the DSL and the
// diagram is drawn again, never the process declared a second time (`id_taken`). A scripted
// provider drives the real turn, SQL session and worker planner.
let s: Awaited<ReturnType<typeof agentFixture>>;
let bodies: MessageCreateParamsStreaming[];
let script: (index: number) => unknown[];
beforeEach(async () => {
  bodies = [];
  script = () => anthropicEvents();
  s = await agentFixture((request, response) => {
    if (request.path.endsWith("count_tokens")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ input_tokens: 100 }));
      return;
    }
    bodies.push(request.body as MessageCreateParamsStreaming);
    sendAnthropicEvents(response, script(bodies.length - 1));
  });
});
/** The tool results the request of `index` answers, parsed. */
function toolResults(index: number): unknown[] {
  const last = bodies[index]?.messages.at(-1);
  return last?.role === "user" && Array.isArray(last.content)
    ? last.content.flatMap((block) =>
        block.type === "tool_result" ? [JSON.parse(String(block.content))] : [],
      )
    : [];
}
const PATH = "departments/sales/processes/quote.bpmn";
const QUOTE = "process:quote";

test("linkStep, renameProcess, setLanePerformer and a role rename redraw a drawn diagram", async () => {
  const turns: unknown[][] = [
    scriptedEvents([
      {
        name: "draft_operations",
        input: {
          operations: [
            {
              op: "addProcess",
              department: "org:sales",
              id: "quote",
              name: "Quote",
              steps: [{ id: "Send_quote", name: "Send quote" }],
            },
            { op: "linkStep", process: QUOTE, step: "Send_quote", performer: "role:sales.clerk" },
          ],
        },
      },
      { name: "draw_process_diagram", input: { process: QUOTE } },
    ]),
    anthropicEvents(),
    scriptedEvents([
      {
        name: "draft_operations",
        input: {
          operations: [
            { op: "linkStep", process: QUOTE, step: "Send_quote", system: "element:crm" },
            { op: "renameProcess", process: QUOTE, name: "Quotation" },
            { op: "updateRole", role: "role:sales.clerk", name: "Sales clerk" },
          ],
        },
      },
    ]),
    anthropicEvents(),
    scriptedEvents([
      {
        name: "draft_operations",
        input: {
          operations: [
            { op: "setLanePerformer", process: QUOTE, lane: "Lane_clerk", performer: "org:sales" },
          ],
        },
      },
    ]),
    anthropicEvents(),
  ];
  script = (index) => turns[index] ?? anthropicEvents();

  expect((await s.turn({ text: "The clerk sends each quote." })).kind).toBe("complete");
  expect(toolResults(1)).toEqual([
    { ok: true, data: { accepted: true, operations: 2 } },
    { ok: true, data: { accepted: true, kind: "process" } },
  ]);

  expect((await s.turn({ text: "From the CRM; we call it Quotation." })).kind).toBe("complete");
  expect(toolResults(3)).toEqual([{ ok: true, data: { accepted: true, operations: 3 } }]);
  let row = await s.current();
  // The drawn segment is drawn again at the end of the intent; the DSL carries the changes.
  expect(row.content.operations.at(-2)).toEqual({
    op: "setProcessBpmn",
    process: QUOTE,
    bpmn: PATH,
  });
  expect(row.content.operations.filter((op) => op.op === "setProcessBpmn")).toHaveLength(1);
  expect(row.content.draft?.processes).toEqual([
    expect.objectContaining({ process: QUOTE, path: PATH }),
  ]);
  const process = row.content.draft?.preview.elements.find((element) => element.key === QUOTE) as
    | { name: string; steps: { id: string; system?: string }[] }
    | undefined;
  expect(process?.name).toBe("Quotation");
  expect(process?.steps).toEqual([
    expect.objectContaining({ id: "Send_quote", system: "element:crm" }),
  ]);
  expect(row.content.generatedBpmn.map((file) => file.path)).toEqual([PATH]);
  expect(row.content.generatedBpmn[0]?.content).toContain('name="Sales clerk"');
  expect(row.content.generatedBpmn[0]?.content).toContain('name="Quotation"');

  expect((await s.turn({ text: "The department as a whole sends it." })).kind).toBe("complete");
  expect(toolResults(5)).toEqual([{ ok: true, data: { accepted: true, operations: 1 } }]);
  row = await s.current();
  expect(row.content.generatedBpmn[0]?.content).toContain('name="Sales"');
  expect(row.content.generatedBpmn[0]?.content).not.toContain('name="Sales clerk"');
});

test("a lane the drawn diagram does not have is refused as that operation", async () => {
  const turns: unknown[][] = [
    scriptedEvents([
      {
        name: "draft_operations",
        input: {
          operations: [
            {
              op: "addProcess",
              department: "org:sales",
              id: "quote",
              name: "Quote",
              steps: [{ id: "Send_quote", name: "Send quote" }],
            },
            { op: "linkStep", process: QUOTE, step: "Send_quote", performer: "role:sales.clerk" },
          ],
        },
      },
      { name: "draw_process_diagram", input: { process: QUOTE } },
      {
        name: "draft_operations",
        input: {
          operations: [
            { op: "linkStep", process: QUOTE, step: "Send_quote", system: "element:crm" },
            { op: "setLanePerformer", process: QUOTE, lane: "Lane_none", performer: "org:sales" },
          ],
        },
      },
    ]),
    anthropicEvents(),
  ];
  script = (index) => turns[index] ?? anthropicEvents();
  expect((await s.turn({ text: "The clerk sends each quote." })).kind).toBe("complete");
  const [, , refused] = toolResults(1);
  expect(refused).toMatchObject({
    ok: false,
    error: {
      code: "planner_refused",
      issues: [{ field: "operations.1.lane", reason: expect.stringContaining("Lane_clerk") }],
    },
  });
  // The whole batch is refused: the drawn diagram stays as it was.
  const row = await s.current();
  expect(row.content.operations.at(-2)).toEqual({
    op: "setProcessBpmn",
    process: QUOTE,
    bpmn: PATH,
  });
  expect(JSON.stringify(row.content.operations)).not.toContain("element:crm");
});

test("reassigning a lane the DSL declares keeps that one lane in the redrawn diagram", async () => {
  const turns: unknown[][] = [
    scriptedEvents([
      {
        name: "draft_operations",
        input: {
          operations: [
            {
              op: "addProcess",
              department: "org:sales",
              id: "quote",
              name: "Quote",
              steps: [{ id: "Send_quote", name: "Send quote" }],
            },
            { op: "linkStep", process: QUOTE, step: "Send_quote", performer: "role:sales.clerk" },
            // An authored lane, before the diagram is drawn.
            {
              op: "setLanePerformer",
              process: QUOTE,
              lane: "Lane_desk",
              performer: "role:sales.clerk",
            },
          ],
        },
      },
      { name: "draw_process_diagram", input: { process: QUOTE } },
    ]),
    anthropicEvents(),
    scriptedEvents([
      {
        name: "draft_operations",
        input: {
          operations: [
            { op: "setLanePerformer", process: QUOTE, lane: "Lane_desk", performer: "org:sales" },
          ],
        },
      },
    ]),
    anthropicEvents(),
  ];
  script = (index) => turns[index] ?? anthropicEvents();
  expect((await s.turn({ text: "The clerk's desk sends each quote." })).kind).toBe("complete");
  expect(toolResults(1)).toEqual([
    { ok: true, data: { accepted: true, operations: 3 } },
    { ok: true, data: { accepted: true, kind: "process" } },
  ]);
  const lanes = (xml: string | undefined) =>
    [...(xml ?? "").matchAll(/<bpmn:lane id="([^"]+)"/g)].map((m) => m[1]);
  expect(lanes((await s.current()).content.generatedBpmn[0]?.content)).toEqual(["Lane_desk"]);

  expect((await s.turn({ text: "The whole department sends it." })).kind).toBe("complete");
  expect(toolResults(3)).toEqual([{ ok: true, data: { accepted: true, operations: 1 } }]);
  const row = await s.current();
  const xml = row.content.generatedBpmn[0]?.content;
  expect(lanes(xml)).toEqual(["Lane_desk"]);
  expect(xml).toContain('name="Sales"');
  const process = row.content.draft?.preview.elements.find((element) => element.key === QUOTE) as
    | { lanes: { id: string; performer: string }[] }
    | undefined;
  expect(process?.lanes).toEqual([
    expect.objectContaining({ id: "Lane_desk", performer: "org:sales" }),
  ]);
});

test("a declared lane reassigned twice in one batch ends with the last performer", async () => {
  const turns: unknown[][] = [
    scriptedEvents([
      {
        name: "draft_operations",
        input: {
          operations: [
            { op: "addRole", department: "org:sales", id: "buyer", name: "Buyer" },
            {
              op: "addProcess",
              department: "org:sales",
              id: "quote",
              name: "Quote",
              steps: [{ id: "Send_quote", name: "Send quote" }],
            },
            { op: "linkStep", process: QUOTE, step: "Send_quote", performer: "role:sales.clerk" },
            {
              op: "setLanePerformer",
              process: QUOTE,
              lane: "Lane_desk",
              performer: "role:sales.clerk",
            },
          ],
        },
      },
      { name: "draw_process_diagram", input: { process: QUOTE } },
    ]),
    anthropicEvents(),
    scriptedEvents([
      {
        name: "draft_operations",
        input: {
          operations: [
            { op: "setLanePerformer", process: QUOTE, lane: "Lane_desk", performer: "org:sales" },
            {
              op: "setLanePerformer",
              process: QUOTE,
              lane: "Lane_desk",
              performer: "role:sales.buyer",
            },
          ],
        },
      },
    ]),
    anthropicEvents(),
  ];
  script = (index) => turns[index] ?? anthropicEvents();
  expect((await s.turn({ text: "The clerk's desk sends each quote." })).kind).toBe("complete");
  expect((await s.turn({ text: "First the department, then the buyer." })).kind).toBe("complete");
  expect(toolResults(3)).toEqual([{ ok: true, data: { accepted: true, operations: 2 } }]);
  const row = await s.current();
  const process = row.content.draft?.preview.elements.find((element) => element.key === QUOTE) as
    | { lanes: { id: string; performer: string }[]; steps: { id: string; performer?: string }[] }
    | undefined;
  expect(process?.lanes).toEqual([
    expect.objectContaining({ id: "Lane_desk", performer: "role:sales.buyer" }),
  ]);
  expect(process?.steps).toEqual([
    expect.objectContaining({ id: "Send_quote", performer: "role:sales.buyer" }),
  ]);
  const xml = row.content.generatedBpmn[0]?.content ?? "";
  expect([...xml.matchAll(/<bpmn:lane id="([^"]+)"/g)].map((match) => match[1])).toEqual([
    "Lane_desk",
  ]);
});

test("a correction never names a step of a process with a diagram; its other links pass", async () => {
  script = (index) =>
    index === 0
      ? scriptedEvents([
          {
            name: "draft_operations",
            input: {
              operations: [
                {
                  op: "addProcess",
                  department: "org:sales",
                  id: "quote",
                  name: "Quote",
                  steps: [{ id: "Send_quote", name: "Send quote" }],
                },
                {
                  op: "linkStep",
                  process: QUOTE,
                  step: "Send_quote",
                  performer: "role:sales.clerk",
                },
              ],
            },
          },
          { name: "draw_process_diagram", input: { process: QUOTE } },
        ])
      : anthropicEvents();
  expect((await s.turn({ text: "The clerk sends each quote." })).kind).toBe("complete");
  const correction = async (operation: object) => {
    const row = await s.current();
    return s.server.app.inject({
      method: "POST",
      url: `/api/v1/interviews/${s.id}/draft`,
      headers: { cookie: s.owner.cookie },
      payload: {
        writer: s.writer,
        revision: row.revision,
        requestId: crypto.randomUUID(),
        operations: [operation],
      },
    });
  };
  const before = await s.current();
  // The same label as the drawing: in the DSL it would still win over every later redrawing.
  for (const name of ["Send quote", "Send the quote"]) {
    const named = await correction({ op: "linkStep", process: QUOTE, step: "Send_quote", name });
    expect(named.statusCode, named.body).toBe(422);
    expect(named.json()).toMatchObject({
      code: "invalid_edit",
      details: {
        index: before.content.operations.length,
        reason: "unsupported_operation",
        params: { op: "linkStep" },
      },
    });
    expect((await s.current()).content.operations).toEqual(before.content.operations);
  }
  const linked = await correction({
    op: "linkStep",
    process: QUOTE,
    step: "Send_quote",
    system: "element:crm",
  });
  expect(linked.statusCode, linked.body).toBe(200);
});
