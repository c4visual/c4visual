// An interview's own process names only a diagram of its own department's folder, whichever way
// the draft says so (an operation or free text), and the preview shows no step sequence or BPMN
// step name of another department's diagram. An operation the interview may not plan is refused
// as that operation (`outside_interview`, with its place in the batch), never as a lost
// permission. The provider is the scripted local one (the real SDK over loopback HTTP).
import { randomUUID } from "node:crypto";
import type { MessageCreateParamsStreaming } from "@anthropic-ai/sdk/resources/messages";
import { beforeEach, expect, test } from "vitest";
import { agentFixture, withAgentFiles } from "./interview-agent-fixture.ts";
import { anthropicEvents, scriptedEvents, sendAnthropicEvents } from "./scripted-anthropic.ts";

const SECRET = "departments/other/secret.bpmn";
withAgentFiles({
  // A process main already points at another department's diagram (an Expert's modelling).
  "departments/sales/legacy.c4v": `department sales {
  process legacy "Legacy" {
    bpmn "../other/secret.bpmn"
    step secret_task {}
  }
}
`,
  [SECRET]: `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="defs" targetNamespace="https://example.invalid/bpmn">
  <bpmn:process id="secret_process" isExecutable="false">
    <bpmn:startEvent id="secret_start" />
    <bpmn:task id="secret_task" name="OTHER_SECRET_TASK" />
    <bpmn:sequenceFlow id="secret_flow" sourceRef="secret_start" targetRef="secret_task" />
  </bpmn:process>
</bpmn:definitions>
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
/** The tool results the request of `index` answers, parsed. */
function toolResults(index: number): unknown[] {
  const last = bodies[index]?.messages.at(-1);
  return last?.role === "user" && Array.isArray(last.content)
    ? last.content.flatMap((block) =>
        block.type === "tool_result" ? [JSON.parse(String(block.content))] : [],
      )
    : [];
}
async function correction(operations: readonly unknown[]) {
  const row = await s.current();
  return s.server.app.inject({
    method: "POST",
    url: `/api/v1/interviews/${s.id}/draft`,
    headers: { cookie: s.owner.cookie },
    payload: { writer: s.writer, revision: row.revision, requestId: randomUUID(), operations },
  });
}

test("a new own process cannot name another department's diagram, neither by operation nor free text", async () => {
  const added = await correction([
    { op: "addProcess", department: "org:sales", id: "x", name: "X", bpmn: SECRET },
  ]);
  expect(added.statusCode, added.body).toBe(403);
  expect(added.json()).toMatchObject({
    code: "forbidden",
    details: { reason: "outside_interview", index: 0 },
  });
  expect((await s.current()).content.operations).toEqual([]);

  const text = 'department sales {\n  process y "Y" {\n    bpmn "../other/secret.bpmn"\n  }\n}\n';
  script = (index) =>
    index === 0
      ? scriptedEvents([
          {
            name: "write_department_text",
            input: {
              operation: {
                op: "writeDepartmentText",
                path: "departments/sales/notes.c4v",
                mode: "create",
                text,
              },
            },
          },
        ])
      : anthropicEvents();
  expect((await s.turn({ text: "We keep notes." })).kind).toBe("complete");
  expect(toolResults(1)).toMatchObject([
    {
      ok: false,
      error: {
        code: "planner_refused",
        issues: [{ field: "operation", reason: "Process diagram is outside this interview" }],
      },
    },
  ]);
  const row = await s.current();
  expect(row.content.operations).toEqual([]);
  expect(JSON.stringify([row.content, bodies])).not.toContain("OTHER_SECRET_TASK");
  expect(JSON.stringify([row.content, bodies])).not.toContain("secret_flow");
});

test("an operation outside the interview is refused as that operation of the batch", async () => {
  // The host the agent's tools call, without the tools' own checks in front: the server's.
  const drafts = s.server.app.interviewDrafts;
  const claim = await drafts.options.sessions.claimTurn(s.id, s.owner.userId, s.writer, {
    requestId: randomUUID(),
    inputHash: "a".repeat(64),
    revision: (await s.current()).revision,
  });
  if (!claim.fence) throw new Error("Missing fictional interview turn");
  const cursor = { fence: claim.fence };
  try {
    const host = await drafts.bindTurn({ cursor, actor: s.actor, locale: "en" });
    expect(
      await host.applyOperations([
        { op: "addRole", department: "org:sales", id: "buyer", name: "Buyer" },
        { op: "setMaintainedBy", group: "data:none", department: "org:other", maintains: true },
      ]),
    ).toEqual({
      ok: false,
      refused: { field: "operation", reason: "Only this department's maintenance may change" },
      index: 1,
    });
  } finally {
    await drafts.options.sessions.finishTurn(cursor.fence, "complete");
  }
  expect((await s.current()).content.operations).toEqual([]);
});

test("a process whose diagram main already takes from another department shows no step names or sequence", async () => {
  const response = await s.server.app.inject({
    method: "GET",
    url: `/api/v1/interviews/${s.id}/draft`,
    headers: { cookie: s.owner.cookie },
  });
  expect(response.statusCode, response.body).toBe(200);
  const preview = response.json().preview as {
    elements: { key: string; steps?: { id: string; name?: string }[] }[];
    stepSequences: Record<string, unknown>;
  };
  expect(preview.elements.find((element) => element.key === "process:legacy")?.steps).toEqual([
    expect.objectContaining({ id: "secret_task" }),
  ]);
  expect(preview.stepSequences["process:legacy"]).toBeUndefined();
  expect(response.body).not.toContain("OTHER_SECRET_TASK");
  expect(response.body).not.toContain("secret_flow");
});
