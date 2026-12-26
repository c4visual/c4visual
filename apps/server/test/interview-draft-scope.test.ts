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
  // A process of the department drawn before the interview, its step named by the diagram only.
  "departments/sales/drawn.c4v": `department sales {
  process drawn "Drawn" {
    bpmn "drawn.bpmn"
    step drawn_task {}
  }
}
`,
  // A document with a finding of its own: C4V-DOC-004, the process has no such step.
  "departments/sales/documents.c4v": `department sales {
  document drawn_guide "Drawn guide" {
    kind work_instruction
    url "https://dms.example/a/1"
    describes drawn step "gone"
  }
}
`,
  // A step that already calls a process (spec 1.5) when the interview begins.
  "departments/sales/caller.c4v": `department sales {
  process caller "Caller" {
    step check "Check" { calls drawn }
  }
}
`,
  "departments/sales/drawn.bpmn": `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="drawn_defs" targetNamespace="https://example.invalid/bpmn">
  <bpmn:process id="drawn_process" isExecutable="false">
    <bpmn:task id="drawn_task" name="Drawn label" />
    <bpmn:task id="drawn_only" name="OWN_UNLINKED_TASK" />
  </bpmn:process>
</bpmn:definitions>
`,
  [SECRET]: `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="defs" targetNamespace="https://example.invalid/bpmn">
  <bpmn:process id="secret_process" isExecutable="false">
    <bpmn:startEvent id="secret_start" />
    <bpmn:task id="secret_task" name="OTHER_SECRET_TASK" />
    <bpmn:task id="secret_unmapped" name="OTHER_SECRET_UNMAPPED" />
    <bpmn:sequenceFlow id="secret_flow" sourceRef="secret_start" targetRef="secret_task" />
    <bpmn:sequenceFlow id="secret_next" sourceRef="secret_task" targetRef="secret_unmapped" />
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
    // Deleting a process (ADR-0022 update 2026-12-06) is the process page's, never the interview's.
    expect(await host.applyOperations([{ op: "removeProcess", process: "process:drawn" }])).toEqual(
      {
        ok: false,
        refused: {
          field: "operation",
          reason: "Deleting a process belongs to the process page, not the interview",
        },
        index: 0,
      },
    );
    // So are archiving and restoring one (#272).
    for (const op of ["archiveProcess", "restoreProcess"] as const) {
      expect(await host.applyOperations([{ op, process: "process:drawn" }])).toEqual({
        ok: false,
        refused: {
          field: "operation",
          reason: "Archiving a process belongs to the process page, not the interview",
        },
        index: 0,
      });
    }
    // A step's called process (ADR-0022 update 2026-12-23), set or removed, is never drafted.
    for (const calls of ["process:drawn", null] as const) {
      expect(
        await host.applyOperations([
          { op: "addRole", department: "org:sales", id: "buyer", name: "Buyer" },
          { op: "linkStep", process: "process:caller", step: "check", calls },
        ]),
      ).toEqual({
        ok: false,
        refused: {
          field: "operation",
          reason: "A step's called process is not part of the interview",
        },
        index: 1,
      });
    }
  } finally {
    await drafts.options.sessions.finishTurn(cursor.fence, "complete");
  }
  expect((await s.current()).content.operations).toEqual([]);
});

test("free text cannot mark an own process „Abgestimmt“ either (#424)", async () => {
  const drafts = s.server.app.interviewDrafts;
  const claim = await drafts.options.sessions.claimTurn(s.id, s.owner.userId, s.writer, {
    requestId: randomUUID(),
    inputHash: "b".repeat(64),
    revision: (await s.current()).revision,
  });
  if (!claim.fence) throw new Error("Missing fictional interview turn");
  const cursor = { fence: claim.fence };
  try {
    const host = await drafts.bindTurn({ cursor, actor: s.actor, locale: "en" });
    const text = (status: string) =>
      `department sales {\n  process neu "Neu" {\n    properties { review_status "${status}" }\n  }\n}\n`;
    expect(
      await host.applyOperations([
        {
          op: "writeDepartmentText",
          path: "departments/sales/neu.c4v",
          mode: "create",
          text: text("approved"),
        },
      ]),
    ).toEqual({
      ok: false,
      refused: {
        field: "operation",
        reason: "An interview proposes the status draft or in_review only",
      },
    });
    expect(
      await host.applyOperations([
        {
          op: "writeDepartmentText",
          path: "departments/sales/neu.c4v",
          mode: "create",
          text: text("draft"),
        },
      ]),
    ).toMatchObject({ ok: true });
  } finally {
    await drafts.options.sessions.finishTurn(cursor.fence, "complete");
  }
});

test("free text cannot declare a step that calls a process; one main has stays (#488)", async () => {
  const drafts = s.server.app.interviewDrafts;
  const claim = await drafts.options.sessions.claimTurn(s.id, s.owner.userId, s.writer, {
    requestId: randomUUID(),
    inputHash: "c".repeat(64),
    revision: (await s.current()).revision,
  });
  if (!claim.fence) throw new Error("Missing fictional interview turn");
  const cursor = { fence: claim.fence };
  try {
    const host = await drafts.bindTurn({ cursor, actor: s.actor, locale: "en" });
    const write = (path: string, mode: "create" | "append", step: string) =>
      host.applyOperations([
        {
          op: "writeDepartmentText",
          path,
          mode,
          text: `department sales {\n  process neu "Neu" {\n    ${step}\n  }\n}\n`,
        },
      ]);
    for (const [path, mode] of [
      ["departments/sales/neu.c4v", "create"],
      ["departments/sales/drawn.c4v", "append"],
    ] as const)
      expect(await write(path, mode, 'step a "A" { calls drawn }')).toEqual({
        ok: false,
        refused: {
          field: "operation",
          reason: "A step's called process is not part of the interview",
        },
      });
    expect(
      await write("departments/sales/neu.c4v", "create", 'step a "A" { manual }'),
    ).toMatchObject({ ok: true });
    // The other links of a step main already links stay editable, and its `calls` stays.
    expect(
      await host.applyOperations([
        { op: "linkStep", process: "process:caller", step: "check", system: "element:crm" },
      ]),
    ).toMatchObject({ ok: true });
    const { compiled } = await host.snapshot();
    const caller = compiled.result.model.elements["process:caller"];
    expect(caller?.kind === "process" && caller.steps).toMatchObject([
      { id: "check", system: "element:crm", calls: "process:drawn" },
    ]);
    // Removing the step is the exception: its `calls` goes with its other links.
    expect(
      await host.applyOperations([{ op: "removeStep", process: "process:caller", step: "check" }]),
    ).toMatchObject({ ok: true });
    const removed = (await host.snapshot()).compiled.result.model.elements["process:caller"];
    expect(removed?.kind === "process" && removed.steps).toEqual([]);
  } finally {
    await drafts.options.sessions.finishTurn(cursor.fence, "complete");
  }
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
  // The names of drawn tasks nobody linked serve the documents (#558): not part of what goes to the provider.
  expect(preview.stepSequences["process:drawn"]).toMatchObject({
    order: expect.arrayContaining(["drawn_task", "drawn_only"]),
  });
  expect(JSON.stringify(preview.stepSequences)).not.toContain("OWN_UNLINKED_TASK");
  // Neither diagram was generated by the interview: a correction keeps their step names.
  expect(preview).not.toHaveProperty("generated");
  expect(response.body).not.toContain("OTHER_SECRET_TASK");
  expect(response.body).not.toContain("secret_flow");
});

test("the findings of a process whose diagram lies outside the department list no step names", async () => {
  // A task of that diagram without a step: C4V-PR-004 targets the own process.
  const drafted = await correction([
    { op: "addRole", department: "org:sales", id: "buyer", name: "Buyer" },
  ]);
  expect(drafted.statusCode, drafted.body).toBe(200);
  const response = await s.server.app.inject({
    method: "GET",
    url: `/api/v1/interviews/${s.id}/draft`,
    headers: { cookie: s.owner.cookie },
  });
  expect(response.statusCode, response.body).toBe(200);
  const findings = response.json().preview?.findings as {
    current: { code: string; target?: string }[];
    steps: Record<string, unknown>;
  };
  expect(findings.current).toContainEqual(
    expect.objectContaining({ code: "C4V-PR-004", target: "process:legacy" }),
  );
  expect(findings.steps["process:legacy"]).toBeUndefined();
  // An interview hears nothing about documents (ADR-0049 §8).
  expect(response.body).not.toContain("C4V-DOC");
  expect(response.body).not.toContain("OTHER_SECRET_TASK");
  expect(response.body).not.toContain("OTHER_SECRET_UNMAPPED");
});

test("a correction never names a step of a process drawn before the interview", async () => {
  const before = await s.current();
  // The drawn label itself too: in the DSL it would win over every later change of the drawing.
  for (const name of ["Drawn label", "Another name"]) {
    const named = await correction([
      { op: "linkStep", process: "process:drawn", step: "drawn_task", name },
    ]);
    expect(named.statusCode, named.body).toBe(422);
    expect(named.json()).toMatchObject({
      code: "invalid_edit",
      details: { index: 0, reason: "unsupported_operation", params: { op: "linkStep" } },
    });
    expect((await s.current()).content.operations).toEqual(before.content.operations);
  }
  const linked = await correction([
    { op: "linkStep", process: "process:drawn", step: "drawn_task", system: "element:crm" },
  ]);
  expect(linked.statusCode, linked.body).toBe(200);
});

test("the interview marks a process „In Abstimmung“ at most; a process it creates is a draft (#402)", async () => {
  for (const status of ["approved", "rework", null]) {
    const refused = await correction([
      { op: "setProcessReviewStatus", process: "process:drawn", status },
    ]);
    expect(refused.statusCode, refused.body).toBe(403);
    expect(refused.json()).toMatchObject({
      code: "forbidden",
      details: { reason: "outside_interview", index: 0 },
    });
  }
  const drafted = await correction([
    { op: "addProcess", department: "org:sales", id: "neu", name: "Neu" },
    { op: "setProcessReviewStatus", process: "process:drawn", status: "in_review" },
  ]);
  expect(drafted.statusCode, drafted.body).toBe(200);
  // The draft's model: the new process is a draft whatever the step sent, the drawn one in review.
  const elements: Record<string, unknown>[] = [];
  const collect = (value: unknown): void => {
    if (Array.isArray(value)) for (const item of value) collect(item);
    else if (typeof value === "object" && value !== null) {
      const record = value as Record<string, unknown>;
      if (record.kind === "process" && typeof record.key === "string") elements.push(record);
      for (const item of Object.values(record)) collect(item);
    }
  };
  collect(drafted.json());
  const statusOf = (key: string) =>
    (elements.find((element) => element.key === key)?.properties as Record<string, string>)
      ?.review_status;
  expect(statusOf("process:neu")).toBe("draft");
  expect(statusOf("process:drawn")).toBe("in_review");
});
