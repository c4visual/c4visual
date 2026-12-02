// Standalone test-only local HTTP peer of the actual bundled Anthropic SDK.
import { createServer } from "node:http";

const KEY = "c4v-e2e-fictional-anthropic-key";
const port = Number(process.env.MOCK_ANTHROPIC_PORT);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid mock port");
let steps = [];
let requests = [];
let cursor = 0;
/**
 * The assistant's opening reply after "Interview beginnen" (a user message with interviewStart):
 * answered beside the script, so a scripted interview keeps its steps. Long and in Markdown, so
 * the conversation scrolls and renders bold text and lists.
 */
const OPENING_TEXT = [
  "**Guten Tag.** Ich bin der Interview-Assistent und frage Sie nacheinander nach Ihrer Abteilung.",
  "",
  "Im Entwurf steht bisher:",
  ...Array.from({ length: 24 }, (_, index) => `- Punkt ${index + 1}: noch *offen*`),
  "",
  "Wer erstellt bei Ihnen die Angebote?",
].join("\n");
function opening(body) {
  const last = body.messages?.at(-1)?.content;
  if (typeof last !== "string") return false;
  try {
    return JSON.parse(last).interviewStart === true;
  } catch {
    return false;
  }
}
const json = (response, status, value) => {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(value));
};
async function bodyOf(request) {
  let length = 0;
  const chunks = [];
  for await (const chunk of request) {
    length += chunk.length;
    if (length > 1_000_000) throw new Error("Mock body too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
function stream(response, request, step, index) {
  const tool = step.tool;
  const block = tool
    ? { type: "tool_use", id: `toolu_e2e_${index}`, name: tool.name, input: {} }
    : { type: "text", text: "" };
  const events = [
    {
      type: "message_start",
      message: {
        id: `msg_e2e_${index}`,
        type: "message",
        role: "assistant",
        model: request.model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: {
          input_tokens: 10,
          output_tokens: 0,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        },
      },
    },
    { type: "content_block_start", index: 0, content_block: block },
    {
      type: "content_block_delta",
      index: 0,
      delta: tool
        ? { type: "input_json_delta", partial_json: JSON.stringify(tool.input) }
        : { type: "text_delta", text: step.text },
    },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: { stop_reason: tool ? "tool_use" : "end_turn", stop_sequence: null },
      usage: { output_tokens: 7 },
    },
    { type: "message_stop" },
  ];
  response.writeHead(200, { "content-type": "text/event-stream" });
  for (const event of events)
    response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  response.end();
}
const server = createServer(async (request, response) => {
  try {
    if (request.url === "/health" && request.method === "GET")
      return json(response, 200, { ok: true });
    if (request.headers.authorization === `Bearer ${KEY}`) {
      if (request.url === "/mock/state" && request.method === "GET")
        return json(response, 200, { cursor, requests });
      if (request.url === "/mock/script" && request.method === "PUT") {
        const input = await bodyOf(request);
        if (
          !Array.isArray(input.steps) ||
          input.steps.length < 1 ||
          input.steps.length > 32 ||
          input.steps.some(
            (step) =>
              !step ||
              (typeof step.text !== "string" &&
                !(
                  typeof step.tool?.name === "string" &&
                  step.tool.input &&
                  typeof step.tool.input === "object"
                )),
          )
        )
          return json(response, 400, { error: "Invalid script" });
        steps = input.steps;
        requests = [];
        cursor = 0;
        return json(response, 200, { ok: true });
      }
    }
    if (
      request.method !== "POST" ||
      request.headers["x-api-key"] !== KEY ||
      !["/v1/messages", "/v1/messages/count_tokens"].includes(request.url)
    )
      return json(response, 403, { error: "Unexpected mock request" });
    const body = await bodyOf(request);
    requests.push({ path: request.url, body });
    if (request.url === "/v1/messages/count_tokens")
      return json(response, 200, { input_tokens: 100 });
    if (opening(body)) return stream(response, body, { text: OPENING_TEXT }, "opening");
    const index = cursor++;
    const step = steps[index];
    if (!step) return json(response, 409, { error: "Script exhausted" });
    // A later scripted answer cannot fake that an earlier mutation was accepted.
    if (index > 0 && steps[index - 1]?.tool) {
      const previous = body.messages?.at(-1)?.content;
      const result = Array.isArray(previous)
        ? previous.find((item) => item.type === "tool_result")
        : null;
      const content = typeof result?.content === "string" ? result.content : "";
      if (!result || result.is_error || !content.includes('"ok":true'))
        return json(response, 409, { error: "Previous real tool result was not accepted" });
    }
    return stream(response, body, step, index);
  } catch {
    if (!response.headersSent) json(response, 400, { error: "Invalid mock request" });
    else response.destroy();
  }
});
// Docker publishes its container-IP listener only on the owned host loopback port.
// The production SDK preload still connects over shared-namespace 127.0.0.1.
server.listen(port, "0.0.0.0");
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    server.closeAllConnections();
    server.close(() => process.exit(0));
  });
