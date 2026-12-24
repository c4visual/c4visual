import { randomUUID } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type Anthropic from "@anthropic-ai/sdk";

export interface ScriptedAnthropicRequest {
  readonly path: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body: unknown;
}
/** Real SDK HTTP fixture, owned ephemeral loopback server; no credentials or remote calls. */
export async function scriptedAnthropic(
  script: (request: ScriptedAnthropicRequest, response: ServerResponse) => void | Promise<void>,
) {
  const requests: ScriptedAnthropicRequest[] = [];
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const captured = {
      path: request.url ?? "",
      headers: request.headers,
      body: JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown,
    };
    requests.push(captured);
    try {
      await script(captured, response);
    } catch {
      if (!response.destroyed) response.destroy();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const transport: typeof fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.origin !== "https://api.anthropic.com") throw new Error("Unexpected SDK origin");
    return fetch(`${origin}${url.pathname}`, init);
  };
  return {
    requests,
    /** The fixture's own address, for requests that are not the SDK's (a script to program). */
    origin,
    fetch: transport,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}
export function sendAnthropicEvents(
  response: ServerResponse,
  events: readonly unknown[],
  end = true,
) {
  response.writeHead(200, { "content-type": "text/event-stream" });
  for (const event of events) {
    const type = (event as { type: string }).type;
    response.write(`event: ${type}\ndata: ${JSON.stringify(event)}\n\n`);
  }
  if (end) response.end();
}
export const START_USAGE = {
  input_tokens: 10,
  output_tokens: 0,
  cache_read_input_tokens: 3,
  cache_creation_input_tokens: 4,
};
export function anthropicEvents(
  options: {
    readonly toolJson?: string;
    readonly stop?: string;
    readonly terminal?: boolean;
    readonly messageStop?: boolean;
  } = {},
): unknown[] {
  const tool = options.toolJson !== undefined;
  return [
    {
      type: "message_start",
      message: {
        id: "msg_fixture",
        type: "message",
        role: "assistant",
        model: "claude-opus-5-5",
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: START_USAGE,
      },
    },
    {
      type: "content_block_start",
      index: 0,
      content_block: tool
        ? { type: "tool_use", id: "toolu_fixture", name: "fixture_tool", input: {} }
        : { type: "text", text: "" },
    },
    {
      type: "content_block_delta",
      index: 0,
      delta: tool
        ? { type: "input_json_delta", partial_json: options.toolJson }
        : { type: "text_delta", text: "Hello" },
    },
    { type: "content_block_stop", index: 0 },
    ...(options.terminal === false
      ? []
      : [
          {
            type: "message_delta",
            delta: {
              stop_reason: options.stop ?? (tool ? "tool_use" : "end_turn"),
              stop_sequence: null,
            },
            usage: {
              output_tokens: 7,
              input_tokens: 11,
              cache_read_input_tokens: 5,
              cache_creation_input_tokens: 6,
            },
          },
        ]),
    ...(options.messageStop === false ? [] : [{ type: "message_stop" }]),
  ];
}
/** SDK-native request structure, shared by adapter and downstream manual-loop tests. */
export function anthropicRequest(): Anthropic.MessageCreateParamsStreaming {
  return {
    model: "claude-opus-5-5",
    max_tokens: 512,
    stream: true,
    system: "Stable system",
    output_config: { effort: "medium" },
    thinking: { type: "adaptive" },
    tool_choice: { type: "auto", disable_parallel_tool_use: true },
    tools: [
      {
        name: "fixture_tool",
        description: "Fixture only",
        input_schema: { type: "object", properties: { department: { type: "string" } } },
      },
    ],
    messages: [{ role: "user", content: "Fixture question" }],
  };
}
/** One scripted provider response: a tool call, several parallel ones, or a text reply. */
/** `events` with another stop reason: an answer that is fine but for how it ended. */
export function endedWith(events: readonly unknown[], stop: string): unknown[] {
  return events.map((event) => {
    const { type, delta } = event as { type: string; delta?: object };
    return type === "message_delta"
      ? { ...(event as object), delta: { ...delta, stop_reason: stop } }
      : event;
  });
}
export function scriptedEvents(
  tools: readonly { readonly name: string; readonly input: unknown }[],
  text = "Danke, das ist im Entwurf. Wer gibt bei Ihnen eine Bestellung frei?",
): unknown[] {
  if (tools.length === 0)
    return anthropicEvents().map((event) =>
      (event as { type: string }).type === "content_block_delta"
        ? { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } }
        : event,
    );
  const [start, ...rest] = anthropicEvents({ toolJson: "{}" });
  const end = rest.slice(3);
  return [
    start,
    ...tools.flatMap((tool, index) => [
      {
        type: "content_block_start",
        index,
        content_block: {
          type: "tool_use",
          id: `toolu_${randomUUID().slice(0, 8)}`,
          name: tool.name,
          input: {},
        },
      },
      {
        type: "content_block_delta",
        index,
        delta: { type: "input_json_delta", partial_json: JSON.stringify(tool.input) },
      },
      { type: "content_block_stop", index },
    ]),
    ...end,
  ];
}
