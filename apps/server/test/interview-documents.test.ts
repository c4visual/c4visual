import type { MessageCreateParamsStreaming } from "@anthropic-ai/sdk/resources/messages";
import { beforeEach, expect, test } from "vitest";
import { AGENT_DSL, agentFixture, withAgentFiles } from "./interview-agent-fixture.ts";
import { anthropicEvents, scriptedEvents, sendAnthropicEvents } from "./scripted-anthropic.ts";

// An interview has nobody to ask what happens to a document whose step goes (ADR-0049 §3, #562): the server answers
// "it stays for the department" itself, in the stored operation, so the review names the document. The AI neither
// sends the answer nor hears of the document.
withAgentFiles({
  [AGENT_DSL]: `department sales "Sales" {
  role clerk "Clerk" {}
  process claim "Claim" {
    step check "Check claim" { role clerk }
    step reply "Answer claim" { role clerk }
  }
  document answering "Answering claims" {
    kind work_instruction
    url "https://dms.example/1"
    describes claim step "reply"
  }
}
`,
});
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
const toolResults = (index: number): unknown[] => {
  const last = bodies[index]?.messages.at(-1);
  return last?.role === "user" && Array.isArray(last.content)
    ? last.content.flatMap((block) =>
        block.type === "tool_result" ? [JSON.parse(String(block.content))] : [],
      )
    : [];
};
const CLAIM = "process:claim";
const REMOVE = { op: "removeStep", process: CLAIM, step: "reply" };
const batch = (...operations: object[]) =>
  scriptedEvents([{ name: "draft_operations", input: { operations } }]);

test("a removed step leaves its document with the department, as the stored operation says", async () => {
  const turns = [batch(REMOVE), anthropicEvents()];
  script = (index) => turns[index] ?? anthropicEvents();
  expect((await s.turn({ text: "Nobody answers claims any more." })).kind).toBe("complete");
  expect(toolResults(1)).toEqual([{ ok: true, data: { accepted: true, operations: 1 } }]);
  expect((await s.current()).content.operations).toEqual([
    { ...REMOVE, keepDocuments: ["document:sales.answering"] },
  ]);
  // The document is none of the interview's context.
  expect(JSON.stringify(bodies)).not.toContain("answering");
});

test("so does a step of a diagram the interview drew from the process", async () => {
  const turns = [
    scriptedEvents([{ name: "draw_process_diagram", input: { process: CLAIM } }]),
    anthropicEvents(),
    batch(REMOVE),
    anthropicEvents(),
  ];
  script = (index) => turns[index] ?? anthropicEvents();
  expect((await s.turn({ text: "Draw it." })).kind).toBe("complete");
  expect((await s.turn({ text: "Nobody answers claims any more." })).kind).toBe("complete");
  expect(toolResults(3)).toEqual([{ ok: true, data: { accepted: true, operations: 1 } }]);
  expect((await s.current()).content.operations).toContainEqual({
    ...REMOVE,
    keepDocuments: ["document:sales.answering"],
  });
});

test("the AI cannot answer for a document, nor change one, nor declare one in free text", async () => {
  const turns = [
    scriptedEvents([
      {
        name: "write_department_text",
        input: {
          operation: {
            op: "writeDepartmentText",
            path: "departments/sales/new.c4v",
            mode: "create",
            text: 'department sales {\n  document x "X" {\n    kind work_instruction\n    url "https://dms.example/2"\n  }\n}\n',
          },
        },
      },
    ]),
    batch({ ...REMOVE, removeDocuments: ["document:sales.answering"] }),
    batch({ op: "removeDocument", document: "document:sales.answering" }),
    anthropicEvents(),
  ];
  script = (index) => turns[index] ?? anthropicEvents();
  await s.turn({ text: "Delete the instruction too." });
  for (const index of [1, 2, 3]) expect(toolResults(index)).toMatchObject([{ ok: false }]);
  expect((await s.current()).content.operations).toEqual([]);
});
