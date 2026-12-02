import { KNOWN_INTERFACE_PROTOCOLS } from "@c4visual/model";
import { expect, test } from "vitest";
import { agentFixture } from "./interview-agent-fixture.ts";
import { anthropicEvents, sendAnthropicEvents } from "./scripted-anthropic.ts";

// A local interface drafted with `protocol manuell` instead of `manual` would lose its
// Medienbruch, so the draft is refused and the model corrects it. A scripted provider replays a refusal and the model's correction in the same answer through the
// real turn, SQL session, worker planner and write gate. It proves the tool contract, not
// real-model quality.

const INTERFACE = {
  op: "addLocalInterface",
  department: "org:sales",
  id: "order_export",
  name: "Order export",
  source: "element:erp",
  target: "element:crm",
} as const;

function useTool(name: string, input: unknown, index: number) {
  return anthropicEvents({ toolJson: JSON.stringify(input) }).map((event) => {
    const value = event as { type: string; content_block?: object };
    return value.type === "content_block_start"
      ? {
          ...value,
          content_block: { type: "tool_use", id: `toolu_values_${index}`, name, input: {} },
        }
      : event;
  });
}
function answer(text: string) {
  return anthropicEvents().map((event) =>
    (event as { type: string }).type === "content_block_delta"
      ? { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }
      : event,
  );
}
interface ToolResultBlock {
  readonly type: string;
  readonly tool_use_id?: string;
  readonly is_error?: boolean;
  readonly content?: string;
}
/** The tool results the request sends back for the call `toolu_values_<index>`. */
function toolResult(body: unknown, index: number): ToolResultBlock | undefined {
  const messages = (body as { messages: { role: string; content: unknown }[] }).messages;
  return messages
    .flatMap((message) => (Array.isArray(message.content) ? message.content : []))
    .find(
      (block: ToolResultBlock) =>
        block.type === "tool_result" && block.tool_use_id === `toolu_values_${index}`,
    );
}

test("a protocol outside the known values is refused with them, and the same answer's retry is drafted", async () => {
  const bodies: unknown[] = [];
  const s = await agentFixture((request, response) => {
    if (request.path.endsWith("count_tokens")) {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ input_tokens: 100 }));
      return;
    }
    const index = bodies.length;
    bodies.push(request.body);
    sendAnthropicEvents(
      response,
      index === 0
        ? useTool("draft_operations", { operations: [{ ...INTERFACE, protocol: "manuell" }] }, 0)
        : index === 1
          ? useTool("draft_operations", { operations: [{ ...INTERFACE, protocol: "manual" }] }, 1)
          : answer("Who exports the orders?"),
    );
  });
  const result = await s.turn({ text: "We export the orders from the ERP by hand into the CRM." });
  expect(result.kind).toBe("complete");
  expect(bodies).toHaveLength(3);
  // The refusal reached the model in the same answer, naming the field, the value and the values.
  const refused = toolResult(bodies[1], 0);
  expect(refused?.is_error).toBe(true);
  expect(JSON.parse(refused?.content ?? "null")).toEqual({
    ok: false,
    error: {
      code: "invalid_input",
      issues: [
        {
          field: "operations.0.protocol",
          reason: expect.stringContaining('"manuell" is no known value, but close to "manual"'),
          allowedValues: [...KNOWN_INTERFACE_PROTOCOLS],
        },
      ],
    },
  });
  const accepted = toolResult(bodies[2], 1);
  expect(accepted?.is_error).toBeUndefined();
  expect(JSON.parse(accepted?.content ?? "null")).toEqual({
    ok: true,
    data: { accepted: true, operations: 1 },
  });
  // Only the corrected operation is in the draft.
  expect((await s.current()).content.operations).toEqual([{ ...INTERFACE, protocol: "manual" }]);
});
