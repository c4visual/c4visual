import type { MessageCreateParamsStreaming } from "@anthropic-ai/sdk/resources/messages";
import {
  InterviewSessionResponse,
  LANE_PERFORMER_DESCRIPTION,
  MANUAL_STEP_DESCRIPTION,
} from "@c4visual/api-contract";
import { beforeEach, expect, test } from "vitest";
import { agentFixture } from "./interview-agent-fixture.ts";
import { anthropicEvents, sendAnthropicEvents } from "./scripted-anthropic.ts";

// A described process is drafted with draft_process, which yields a BPMN diagram, where addProcess
// alone yields none. A scripted provider drives the real route-free
// turn, SQL session and worker planner; it proves the tool contract, not real-model quality.
let s: Awaited<ReturnType<typeof agentFixture>>;
let generated: number;
let script: (body: MessageCreateParamsStreaming, index: number) => unknown[];
beforeEach(async () => {
  generated = 0;
  script = () => anthropicEvents();
  s = await agentFixture((request, response) => {
    if (request.path.endsWith("count_tokens")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ input_tokens: 100 }));
    } else
      sendAnthropicEvents(
        response,
        script(request.body as MessageCreateParamsStreaming, generated++),
      );
  });
});
/**
 * One assistant message that uses `tools` in order, one content block each: the turn runs them one
 * after another and answers them in one message, as with a tool per generation, in fewer
 * generations, each a provider call with its own budget and liveness checks.
 */
function useTools(tools: readonly { readonly name: string; readonly input: unknown }[]) {
  const [start, ...rest] = anthropicEvents({ toolJson: "{}" });
  const end = rest.slice(3);
  return [
    start,
    ...tools.flatMap(({ name, input }, index) => [
      {
        type: "content_block_start",
        index,
        content_block: { type: "tool_use", id: `toolu_diagram_${index}`, name, input: {} },
      },
      {
        type: "content_block_delta",
        index,
        delta: { type: "input_json_delta", partial_json: JSON.stringify(input) },
      },
      { type: "content_block_stop", index },
    ]),
    ...end,
  ];
}
function answer(text: string) {
  return anthropicEvents().map((event) =>
    (event as { type: string }).type === "content_block_delta"
      ? { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }
      : event,
  );
}
const PATH = "departments/sales/processes/quote.bpmn";

test("a process drafted DSL-only gets its generated diagram through draw_process_diagram", async () => {
  const steps: unknown[][] = [
    useTools([
      {
        name: "draft_operation",
        input: {
          operation: {
            op: "addProcess",
            department: "org:sales",
            id: "quote",
            name: "Quote",
            steps: [{ id: "Send_quote", name: "Send quote" }],
          },
        },
      },
      {
        name: "draft_operation",
        input: {
          operation: {
            op: "linkStep",
            process: "process:quote",
            step: "Send_quote",
            performer: "role:sales.clerk",
            manual: true,
          },
        },
      },
      { name: "draw_process_diagram", input: { process: "process:quote" } },
    ]),
    answer("Who approves a quote?"),
  ];
  const results: unknown[] = [];
  script = (body, index) => {
    const last = body.messages.at(-1);
    if (last?.role === "user" && Array.isArray(last.content))
      for (const block of last.content)
        if (block.type === "tool_result") results.push(block.content);
    return steps[index] ?? answer("Done");
  };
  expect((await s.turn({ text: "The clerk sends each quote by post." })).kind).toBe("complete");
  // Tool result blocks carry the tool's JSON result text, in the order of the tool uses.
  expect(results.map((result) => JSON.parse(String(result)))).toEqual([
    { ok: true, data: { accepted: true, op: "addProcess", freeText: false } },
    { ok: true, data: { accepted: true, op: "linkStep", freeText: false } },
    { ok: true, data: { accepted: true, kind: "process" } },
  ]);
  const drawn = await s.current();
  // The drawn segment names the diagram and sets its one lane; the DSL steps keep their links.
  expect(drawn.content.operations.slice(-2)).toEqual([
    { op: "setProcessBpmn", process: "process:quote", bpmn: PATH },
    {
      op: "setLanePerformer",
      process: "process:quote",
      lane: "Lane_clerk",
      performer: "role:sales.clerk",
    },
  ]);
  expect(drawn.content.generatedBpmn.map((file) => file.path)).toEqual([PATH]);
  expect(drawn.content.generatedBpmn[0]?.content).toContain('id="Send_quote"');
  expect(drawn.content.draft?.preview.bpmn).toEqual([
    expect.objectContaining({ process: "process:quote", path: PATH }),
  ]);
  const visible = await s.server.app.inject({
    method: "GET",
    url: `/api/v1/interviews/${s.id}`,
    headers: { cookie: s.owner.cookie },
  });
  expect(visible.statusCode, visible.body).toBe(200);
  expect(InterviewSessionResponse.parse(visible.json()).session?.processSummaries).toContainEqual(
    expect.objectContaining({ process: "process:quote", tasks: 1, lanes: 1 }),
  );
});

test("the tool schemas sent to the provider carry the manual meaning and the draft_process guidance", async () => {
  expect((await s.turn()).kind).toBe("complete");
  const request = s.provider.requests.find((entry) => entry.path === "/v1/messages");
  if (!request) throw new Error("Missing actual generation request");
  const body = request.body as MessageCreateParamsStreaming;
  const tools = (body.tools ?? []) as { name: string; description?: string }[];
  const tool = (name: string) => {
    const found = tools.find((entry) => entry.name === name);
    if (!found) throw new Error(`Provider request lacks ${name}`);
    return found;
  };
  // A new interview advertises the batch tool only; the single one stays runnable for older ones.
  expect(tools.map((entry) => entry.name)).not.toContain("draft_operation");
  for (const name of ["draft_operations", "draft_process"])
    expect(JSON.stringify(tool(name))).toContain(JSON.stringify(MANUAL_STEP_DESCRIPTION));
  expect(MANUAL_STEP_DESCRIPTION).toMatch(/without any IT system.*not for re-typing.*Medienbruch/);
  expect(tool("draft_operations").description).toContain(
    "draft each described process with draft_process so it gets a generated diagram; addProcess alone yields no BPMN",
  );
  expect(tool("draw_process_diagram").description).toContain("generated BPMN diagram");
  const system = (body.system as { text: string }[]).map((block) => block.text).join("\n");
  expect(system).toContain("draft each described process with draft_process");
  expect(system).toContain("addProcess alone yields no BPMN");
  expect(system).toContain("draw_process_diagram");
  // A step's system is a step link, not a usage, and a step whose performer nobody named stays.
  expect(system).toContain(
    "Record a role's usage of a system only when the participant says the role uses it; a step's system is a step link, not a usage.",
  );
  expect(system).toContain(
    "when the participant does not know who performs a step, keep the step in this department's lane, with the department key as the lane performer, and add an open point naming the unknown performer; never drop the step",
  );
  expect(JSON.stringify(tool("draft_process"))).toContain(
    JSON.stringify(LANE_PERFORMER_DESCRIPTION),
  );
});
