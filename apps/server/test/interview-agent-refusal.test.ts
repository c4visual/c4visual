// A refused call ends its turn and leaves the interview resumable (ADR-0017): the refused turn
// is taken out of the provider history, so the next answer is not sent beside the refused content
// again. A tool input deeper than the interview tools take is refused with the response, before it
// is kept: kept, no later request of the interview could be built. The provider is the scripted
// local one (the real SDK over loopback HTTP).
import type { MessageCreateParamsStreaming } from "@anthropic-ai/sdk/resources/messages";
import { beforeEach, expect, test } from "vitest";
import { InterviewAnthropicStream } from "../src/ai/interview-anthropic-stream.ts";
import { readInterviewHistory } from "../src/ai/interview-history.ts";
import { agentFixture } from "./interview-agent-fixture.ts";
import { anthropicEvents, scriptedEvents, sendAnthropicEvents } from "./scripted-anthropic.ts";

let s: Awaited<ReturnType<typeof agentFixture>>;
const bodies: MessageCreateParamsStreaming[] = [];
let script: (index: number) => unknown[];
beforeEach(async () => {
  bodies.length = 0;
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
/** The participant answers the provider request of `index` carries. */
const answersOf = (index: number) =>
  (bodies[index]?.messages ?? []).flatMap((message) =>
    message.role === "user" && typeof message.content === "string"
      ? [(JSON.parse(message.content) as { participantAnswer?: string }).participantAnswer]
      : [],
  );
/** A tool input `depth` objects deep. */
function nested(depth: number): object {
  let value: object = {};
  for (let level = 0; level < depth; level++) value = { next: value };
  return value;
}

test("a refused first call takes the answer out of the conversation; the next answer goes alone", async () => {
  script = (index) => anthropicEvents(index === 0 ? { stop: "refusal" } : {});
  expect(await s.turn({ text: "Refused notes" })).toMatchObject({
    kind: "stopped",
    reason: "refusal",
  });
  const refused = await s.current();
  expect(readInterviewHistory(refused.content.providerHistory).messages).toEqual([]);
  // Nothing was taken: the participant gets the answer back instead of a saved row.
  expect(refused.content.transcript).toEqual([]);
  expect(refused.activeTurnId).toBeNull();

  expect(await s.turn({ text: "Another answer" })).toMatchObject({ kind: "complete" });
  expect(answersOf(1)).toEqual(["Another answer"]);
  expect((await s.current()).content.transcript.map((entry) => entry.text)).toEqual([
    "Another answer",
    "Hello",
  ]);
});

test("a refused first answer stays the participant's: unsaved, editable and sent again as a new answer", async () => {
  script = (index) => anthropicEvents(index === 0 ? { stop: "refusal" } : {});
  // The client keeps the text in the field when the turn stops with `refusal` and its answer is
  // not saved (apps/web use-answer.ts): nothing on the server holds it any more.
  expect(await s.turn({ text: "Refused notes" })).toMatchObject({
    kind: "stopped",
    reason: "refusal",
  });
  const row = await s.current();
  expect(row.content.transcript.some((entry) => entry.role === "user")).toBe(false);
  expect(JSON.stringify(row.content.providerHistory)).not.toContain("Refused notes");
  // The edited text goes as a new answer, the only one the conversation holds.
  expect(await s.turn({ text: "Refused notes, rephrased" })).toMatchObject({ kind: "complete" });
  expect(answersOf(1)).toEqual(["Refused notes, rephrased"]);
  expect(JSON.stringify(bodies[1])).not.toContain('"Refused notes"');
});

test("a call refused after a tool round takes its turn out of the conversation, the transcript stays", async () => {
  script = (index) =>
    index === 0
      ? scriptedEvents([{ name: "fixture_tool", input: {} }])
      : anthropicEvents(index === 1 ? { stop: "refusal" } : {});
  expect(await s.turn({ text: "Refused after a tool" })).toMatchObject({
    kind: "stopped",
    reason: "refusal",
  });
  const refused = await s.current();
  expect(readInterviewHistory(refused.content.providerHistory).messages).toEqual([]);
  expect(refused.content.transcript.map((entry) => entry.text)).toEqual(["Refused after a tool"]);

  expect(await s.turn({ text: "Another answer" })).toMatchObject({ kind: "complete" });
  expect(answersOf(2)).toEqual(["Another answer"]);
});

test("a tool input deeper than the tools take is refused before it is kept; the next turn runs", async () => {
  script = (index) =>
    index === 0
      ? scriptedEvents([{ name: "draft_operations", input: nested(60) }])
      : anthropicEvents();
  expect(await s.turn({ text: "Deep" })).toMatchObject({
    kind: "stopped",
    reason: "invalid_tool_input",
  });
  const history = readInterviewHistory((await s.current()).content.providerHistory);
  expect(history.messages.filter((message) => message.role === "assistant")).toEqual([]);
  expect(await s.turn({ text: "Next" })).toMatchObject({ kind: "complete" });
});

test("the stream guard refuses a tool input past the tools' depth, and keeps one within it", () => {
  const accepted = (input: object) => {
    const guard = new InterviewAnthropicStream();
    const events = scriptedEvents([{ name: "draft_operations", input }]);
    for (const event of events) guard.observe(event as never);
    return guard.accept({
      id: "msg_fixture",
      type: "message",
      role: "assistant",
      model: "claude-opus-5-5",
      content: [{ type: "tool_use", id: guardToolId(events), name: "draft_operations", input }],
      stop_reason: "tool_use",
      stop_sequence: null,
      usage: { input_tokens: 11, output_tokens: 7 },
    } as never);
  };
  expect(accepted(nested(32))).toBeUndefined();
  expect(accepted(nested(33))).toBe("invalid_tool_input");
});
function guardToolId(events: readonly unknown[]): string {
  for (const event of events) {
    const block = (event as { content_block?: { type?: string; id?: string } }).content_block;
    if (block?.type === "tool_use" && block.id) return block.id;
  }
  throw new Error("No tool use");
}
