import type { MessageCreateParamsStreaming } from "@anthropic-ai/sdk/resources/messages";
import { describe, expect, test } from "vitest";
import {
  AGENT_DSL,
  agentFixture,
  useAgentState,
  withAgentFiles,
} from "./interview-agent-fixture.ts";
import { anthropicEvents, scriptedEvents, sendAnthropicEvents } from "./scripted-anthropic.ts";

// A process whose diagram this interview drew (draw_process_diagram) stays editable like a
// described one: its diagram is derived from the DSL steps, so an edit changes the DSL and the
// diagram is drawn again, never the process declared a second time (`id_taken`). A scripted
// provider drives the real turn, SQL session and worker planner.

// `main` also has a process without a diagram whose step names the process that describes it.
withAgentFiles({
  [AGENT_DSL]: `department sales "Sales" {
  role clerk "Clerk" {}
  process order "Order" {}
  process claim "Claim" {
    step check "Check claim" { role clerk calls order }
    step answer "Answer claim" { role clerk }
  }
}
`,
});
let s: Awaited<ReturnType<typeof agentFixture>>;
let bodies: MessageCreateParamsStreaming[];
let script: (index: number) => unknown[];
/** Starts the interview, or goes on from where another one stands. */
async function open(options: Parameters<typeof agentFixture>[1] = {}) {
  bodies = [];
  s = await agentFixture((request, response) => {
    if (request.path.endsWith("count_tokens")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ input_tokens: 100 }));
      return;
    }
    bodies.push(request.body as MessageCreateParamsStreaming);
    sendAnthropicEvents(response, script(bodies.length - 1));
  }, options);
}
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

describe("a diagram that was drawn for the first answer", () => {
  const drawn = useAgentState(async () => {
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
    ];
    script = (index) => turns[index] ?? anthropicEvents();
    await open({ forFile: true });
    expect((await s.turn({ text: "The clerk sends each quote." })).kind).toBe("complete");
    expect(toolResults(1)).toEqual([
      { ok: true, data: { accepted: true, operations: 2 } },
      { ok: true, data: { accepted: true, kind: "process" } },
    ]);
    return s;
  });
  /** The next answer, whose operations are all taken. */
  async function answer(
    text: string,
    operations: readonly object[],
    options: Parameters<typeof open>[0] = { from: drawn() },
  ) {
    const turns: unknown[][] = [
      scriptedEvents([{ name: "draft_operations", input: { operations } }]),
    ];
    script = (index) => turns[index] ?? anthropicEvents();
    await open(options);
    expect((await s.turn({ text })).kind).toBe("complete");
    expect(toolResults(1)).toEqual([
      { ok: true, data: { accepted: true, operations: operations.length } },
    ]);
    return s.current();
  }

  const renamed = [
    "From the CRM; we call it Quotation.",
    [
      { op: "linkStep", process: QUOTE, step: "Send_quote", system: "element:crm" },
      { op: "renameProcess", process: QUOTE, name: "Quotation" },
      { op: "updateRole", role: "role:sales.clerk", name: "Sales clerk" },
    ],
  ] as const;
  const redrawn = useAgentState(async () => {
    await answer(...renamed, { from: drawn(), forFile: true });
    return s;
  });

  test("linkStep, renameProcess and a role rename redraw it", async () => {
    const row = await answer(...renamed);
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
  });

  test("setLanePerformer redraws one that was redrawn already", async () => {
    const row = await answer(
      "The department as a whole sends it.",
      [{ op: "setLanePerformer", process: QUOTE, lane: "Lane_clerk", performer: "org:sales" }],
      { from: redrawn() },
    );
    expect(row.content.generatedBpmn[0]?.content).toContain('name="Sales"');
    expect(row.content.generatedBpmn[0]?.content).not.toContain('name="Sales clerk"');
    expect(row.content.generatedBpmn[0]?.content).toContain('name="Quotation"');
  });
});

test("an existing step that names its process is drawn as a call activity, also when redrawn", async () => {
  await open();
  const CLAIM = "process:claim";
  const turns: unknown[][] = [
    scriptedEvents([{ name: "draw_process_diagram", input: { process: CLAIM } }]),
    anthropicEvents(),
    scriptedEvents([
      {
        name: "draft_operations",
        input: {
          operations: [{ op: "linkStep", process: CLAIM, step: "check", system: "element:crm" }],
        },
      },
    ]),
    anthropicEvents(),
  ];
  script = (index) => turns[index] ?? anthropicEvents();
  const drawn = async () => {
    const { content } = await s.current();
    const xml = content.generatedBpmn[0]?.content ?? "";
    const claim = content.draft?.preview.elements.find((element) => element.key === CLAIM) as
      | { steps: { id: string; calls?: string; system?: string }[] }
      | undefined;
    return {
      tags: [...xml.matchAll(/<bpmn:(\w+) id="(?:check|answer)"/g)].map((match) => match[1]),
      check: claim?.steps.find((step) => step.id === "check"),
    };
  };

  expect((await s.turn({ text: "Please draw the claim process." })).kind).toBe("complete");
  expect(toolResults(1)).toEqual([{ ok: true, data: { accepted: true, kind: "process" } }]);
  expect(await drawn()).toEqual({
    tags: ["callActivity", "task"],
    check: expect.objectContaining({ calls: "process:order" }),
  });

  expect((await s.turn({ text: "The clerk checks it in the CRM." })).kind).toBe("complete");
  expect(toolResults(3)).toEqual([{ ok: true, data: { accepted: true, operations: 1 } }]);
  expect(await drawn()).toEqual({
    tags: ["callActivity", "task"],
    check: expect.objectContaining({ calls: "process:order", system: "element:crm" }),
  });
});

test("a lane the drawn diagram does not have is refused as that operation", async () => {
  await open();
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
  await open();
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
  await open();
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
