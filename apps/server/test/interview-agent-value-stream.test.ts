import { randomUUID } from "node:crypto";
import type {
  MessageCreateParamsStreaming,
  TextBlockParam,
  ToolResultBlockParam,
} from "@anthropic-ai/sdk/resources/messages";
import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { interviews } from "../src/db/schema.ts";
import { AGENT_DSL, agentFixture, withAgentFiles } from "./interview-agent-fixture.ts";
import { scriptedEvents, sendAnthropicEvents } from "./scripted-anthropic.ts";

// The interview focus „Prozesskette und Übergaben“ (`value-stream`, ADR-0017 update 2026-12-06)
// on the real local SDK path with a scripted provider (no provider contact, no live run): one
// answer places the department's process on a stage and names another department's existing
// process as its follow-up; a follow-up that does not exist and a change to another department's
// process are refused as the operation (the scope refusal); the provider reads the value streams
// and other departments' processes as key, name and stage only.

withAgentFiles({
  "catalog/value-streams.c4v": [
    'valueStream o2c "Order-to-Cash" {',
    '  stage auftrag "Auftrag"',
    '  stage versand "Versand"',
    "}",
    "",
  ].join("\n"),
  [AGENT_DSL]:
    'department sales "Sales" { role clerk "Clerk" {} process order "Order" { category core step erfassen "Erfassen" { system erp } } process return "Return" { category support step nachliefern "Nachliefern" { calls liefern } } }\n',
  "departments/other/other.c4v":
    'department other "Other" { description "OTHER_PRIVATE_DETAIL" process liefern "Liefern" { category core stage o2c.versand description "OTHER_PROCESS_DETAIL" step packen "OTHER_STEP_NAME" { system erp } } }',
});

type Fixture = Awaited<ReturnType<typeof agentFixture>>;
let s: Fixture;
let generated = 0;
let script: (index: number) => unknown[] = () => scriptedEvents([]);
beforeEach(async () => {
  generated = 0;
  s = await agentFixture(async (request, response) => {
    if (request.path === "/v1/messages/count_tokens") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ input_tokens: 100 }));
      return;
    }
    sendAnthropicEvents(response, script(generated++));
  });
  await s.server.db
    .update(interviews)
    .set({ focusAreas: ["value-stream"], focusNote: null })
    .where(eq(interviews.id, s.id));
});
const generations = () =>
  s.provider.requests
    .filter((request) => request.path === "/v1/messages")
    .map((request) => request.body as MessageCreateParamsStreaming);
/** The tool results the call after the scripted tool round sends back, by tool order. */
function toolResults(body: MessageCreateParamsStreaming | undefined): unknown[] {
  const last = body?.messages.at(-1);
  const blocks = Array.isArray(last?.content) ? (last.content as ToolResultBlockParam[]) : [];
  return blocks.map((block) =>
    JSON.parse(
      typeof block.content === "string"
        ? block.content
        : ((block.content?.[0] as TextBlockParam | undefined)?.text ?? "null"),
    ),
  );
}

const PLACED = [
  {
    op: "setProcessStage",
    process: "process:order",
    valueStream: "valueStream:o2c",
    stage: "stage:o2c.auftrag",
  },
  // Another department's existing process, named read-only as the follow-up.
  { op: "addFollowUp", process: "process:order", followUp: "process:liefern" },
] as const;

test("with the focus, one answer places the process on a stage and names another department's process as its follow-up", async () => {
  script = (index) =>
    index === 0
      ? scriptedEvents([{ name: "draft_operations", input: { operations: PLACED } }])
      : scriptedEvents([], "Danke, das ist im Entwurf. Was stößt die Auftragserfassung an?");
  const result = await s.turn({
    text: "Die Auftragserfassung gehört zum Auftrag, danach liefert die Abteilung Other.",
    locale: "de",
  });
  expect(result.kind).toBe("complete");
  expect(generated).toBe(2);
  const [first, second] = generations();
  // The focus reaches the provider as the second system block; the fixed block defines it.
  const system = first?.system as TextBlockParam[];
  expect(JSON.parse(system[1]?.text.split("\n")[1] ?? "")).toEqual({
    focus: { areas: ["value-stream"] },
  });
  expect(system[0]?.text).toContain("value-stream = walk the department's processes");
  expect(system[0]?.text).toContain("Never invent or change another department's process");
  expect(toolResults(second)).toEqual([
    { ok: true, data: { accepted: true, operations: PLACED.length } },
  ]);
  const row = await s.current();
  expect(row.content.operations).toEqual(PLACED);
  const order = row.content.draft?.preview?.elements.find(
    (element) => element.key === "process:order",
  );
  expect(order).toMatchObject({ stages: ["stage:o2c.auftrag"], triggers: ["process:liefern"] });
  // The follow-up's name reaches the review as key, kind, name and stage only.
  expect(row.content.draft?.preview?.catalog).toContainEqual({
    key: "process:liefern",
    kind: "process",
    name: "Liefern",
    stages: ["stage:o2c.versand"],
  });
});

test("the provider reads the value streams and other departments' processes as key, name and stage only", async () => {
  script = () => scriptedEvents([], "Wo steht die Auftragserfassung im Ablauf?");
  expect((await s.turn({ opening: true, locale: "de" })).kind).toBe("complete");
  const [opening] = generations();
  const request = JSON.stringify(opening);
  for (const secret of ["OTHER_PROCESS_DETAIL", "OTHER_STEP_NAME", "OTHER_PRIVATE_DETAIL"])
    expect(request).not.toContain(secret);
  const content = JSON.parse(String(opening?.messages[0]?.content)) as {
    currentDepartment: { catalog: { key: string; kind: string; name: string }[] };
  };
  const catalog = content.currentDepartment.catalog;
  expect(catalog).toEqual(
    expect.arrayContaining([
      { key: "valueStream:o2c", kind: "valueStream", name: "Order-to-Cash" },
      { key: "stage:o2c.auftrag", kind: "stage", name: "Auftrag" },
      { key: "stage:o2c.versand", kind: "stage", name: "Versand" },
      {
        key: "process:liefern",
        kind: "process",
        name: "Liefern",
        stages: ["stage:o2c.versand"],
      },
    ]),
  );
  // The stages in the order of the flow.
  expect(catalog.filter((entry) => entry.kind === "stage").map((entry) => entry.key)).toEqual([
    "stage:o2c.auftrag",
    "stage:o2c.versand",
  ]);
});

test("a step's linked process reaches the provider as its key, and the fixed block says it is no follow-up", async () => {
  script = () => scriptedEvents([], "Wer liefert nach, und in welchem System?");
  expect((await s.turn({ opening: true, locale: "de" })).kind).toBe("complete");
  const [opening] = generations();
  const { currentDepartment } = JSON.parse(String(opening?.messages[0]?.content)) as {
    currentDepartment: { elements: { key: string; steps?: { id: string; calls?: string }[] }[] };
  };
  // The link travels in the department's excerpt, without a follow-up between the two processes.
  const caller = currentDepartment.elements.find((element) => element.key === "process:return");
  expect(caller?.steps).toEqual([
    expect.objectContaining({ id: "nachliefern", calls: "process:liefern" }),
  ]);
  expect(caller).toMatchObject({ triggers: [], notTriggers: [] });
  const [fixed] = (opening?.system ?? []) as TextBlockParam[];
  const rule = fixed?.text.split("\n").find((line) => line.startsWith("Linked processes:"));
  expect(rule).toContain("a step's calls in currentDepartment.elements names the process");
  expect(rule).toContain("runs inside the step and is no follow-up");
  expect(rule).toContain("never add or decline a follow-up because of the link");
  expect(rule).toContain("You cannot set or remove the link");
  // A link hides no gap (ADR-0048 §3): the step is still asked for its system.
  expect(rule).toContain("ask for its system, performer and data as for any other step");
});

test("a follow-up that does not exist and a change to another department's process are refused; nothing is drafted", async () => {
  const refused = [
    // A process the participant names that no department has: an open point, never invented.
    { op: "addFollowUp", process: "process:order", followUp: "process:montage" },
    // Another department's process is only ever named, never placed or changed.
    {
      op: "setProcessStage",
      process: "process:liefern",
      valueStream: "valueStream:o2c",
      stage: "stage:o2c.auftrag",
    },
    { op: "addFollowUp", process: "process:liefern", followUp: "process:order" },
  ];
  script = (index) =>
    index === 0
      ? scriptedEvents(
          refused.map((operation) => ({
            name: "draft_operations",
            input: { operations: [operation] },
          })),
        )
      : scriptedEvents([], "Die Montage ist noch nicht im Entwurf.");
  expect(
    (await s.turn({ text: "Danach kommt die Montage, und Other liefert vorher.", locale: "de" }))
      .kind,
  ).toBe("complete");
  const [, second] = generations();
  expect(
    toolResults(second).map((result) => (result as { error?: { code: string } }).error?.code),
  ).toEqual(["forbidden", "forbidden", "forbidden"]);
  expect((await s.current()).content.operations).toEqual([]);
  // The server's own check refuses another department's process on the manual draft route too.
  const correction = async (operations: readonly unknown[]) => {
    const row = await s.current();
    return s.server.app.inject({
      method: "POST",
      url: `/api/v1/interviews/${s.id}/draft`,
      headers: { cookie: s.owner.cookie },
      payload: { writer: s.writer, revision: row.revision, requestId: randomUUID(), operations },
    });
  };
  for (const operation of refused.slice(1)) {
    const response = await correction([operation]);
    expect(response.statusCode, response.body).toBe(403);
  }
  const accepted = await correction([PLACED[0]]);
  expect(accepted.statusCode, accepted.body).toBe(200);
});
