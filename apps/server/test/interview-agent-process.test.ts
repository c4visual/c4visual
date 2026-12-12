import type {
  MessageCreateParamsStreaming,
  TextBlockParam,
  ToolResultBlockParam,
} from "@anthropic-ai/sdk/resources/messages";
import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { interviews } from "../src/db/schema.ts";
import { agentFixture, withAgentFiles } from "./interview-agent-fixture.ts";
import { ORDER_BPMN, ORDER_BPMN_PATH, PROCESS_FILES } from "./interview-process-fixture.ts";
import { scriptedEvents, sendAnthropicEvents } from "./scripted-anthropic.ts";

// The process interview (ADR-0017, update 2026-12-12) on the real local SDK path with a scripted
// provider (no provider contact, no live run): the first call carries the process in full beside
// the fixed block's process mode (validate, then enrich); the focus is soft, so another process of
// the department is drafted as usual; the drawn diagram is never rewritten, a change to it becomes
// an open point for the Expert.

withAgentFiles(PROCESS_FILES);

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
    .set({ process: "process:order" })
    .where(eq(interviews.id, s.id));
});
const generations = () =>
  s.provider.requests
    .filter((request) => request.path === "/v1/messages")
    .map((request) => request.body as MessageCreateParamsStreaming);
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
/** The process part of the interview context block. */
function processOf(body: MessageCreateParamsStreaming | undefined) {
  const system = body?.system as TextBlockParam[];
  const lines = system[1]?.text.split("\n") ?? [];
  const at = lines.findIndex((line) => line.startsWith("INTERVIEW PROCESS"));
  return at < 0 ? undefined : (JSON.parse(lines[at + 1] ?? "") as Record<string, unknown>);
}

test("the opening names the process and its two passes from the process in full", async () => {
  script = () =>
    scriptedEvents(
      [],
      "Heute geht es um „Auftrag annehmen“: erst prüfen wir den Ablauf, dann ergänzen wir. Stimmt „Anfrage prüfen“ im CRM so noch?",
    );
  expect((await s.turn({ opening: true, locale: "de" })).kind).toBe("complete");
  const [opening] = generations();
  const system = opening?.system as TextBlockParam[];
  // The fixed block defines the mode; the process comes as its own part of the context block.
  expect(system[0]?.text).toContain(
    "Process interview: a system block may carry INTERVIEW PROCESS",
  );
  expect(system[0]?.text).toContain("First validate");
  expect(system[0]?.text).toContain("Then enrich");
  expect(system[0]?.text).toContain("The opening reply names the process and these two passes");
  expect(system).toHaveLength(2);
  expect(system[1]?.text).not.toContain("INTERVIEW CONTEXT");
  const process = processOf(opening);
  expect(process).toMatchObject({
    key: "process:order",
    found: true,
    name: "Auftrag annehmen",
    diagram: "drawn",
    unlinkedSteps: ["freigeben"],
    // The drawn label from the diagram (#426).
    unmappedTasks: [{ id: "archivieren", name: "Ablegen", lane: "Lane_clerk" }],
    followUps: ["process:quote"],
    hints: [{ process: "process:liefern", data: ["data:auftrag"] }],
  });
  expect(((process?.steps ?? []) as { id: string }[]).map((step) => step.id)).toEqual([
    "pruefen",
    "erfassen",
    "freigeben",
  ]);
  // Of another department's process its name only, also in the process part.
  const request = JSON.stringify(opening);
  expect(request).not.toContain("OTHER_PROCESS_DETAIL");
  expect(request).not.toContain("OTHER_STEP_NAME");
  // The prefix is frozen: a later answer sends the same system blocks.
  script = () => scriptedEvents([], "Danke. Wer gibt den Auftrag frei?");
  expect((await s.turn({ text: "Ja, das stimmt so.", locale: "de" })).kind).toBe("complete");
  expect(generations()[1]?.system).toEqual(opening?.system);
});

test("a department interview carries no process part", async () => {
  await s.server.db.update(interviews).set({ process: null }).where(eq(interviews.id, s.id));
  script = () => scriptedEvents([], "Welche Abläufe hat Ihre Abteilung?");
  expect((await s.turn({ opening: true, locale: "de" })).kind).toBe("complete");
  const [opening] = generations();
  expect(opening?.system).toHaveLength(1);
  expect(processOf(opening)).toBeUndefined();
});

test("the focus is soft and the drawn diagram stays untouched: its change becomes an open point", async () => {
  const DRAWN = "Nach „Auftrag erfassen“ fehlt im Diagramm der Schritt „Kreditlimit prüfen“.";
  const otherProcess = {
    op: "linkStep",
    process: "process:quote",
    step: "anrufen",
    system: "element:crm",
  } as const;
  const rename = {
    op: "linkStep",
    process: "process:order",
    step: "freigeben",
    name: "Auftrag im ERP freigeben",
  } as const;
  const link = {
    op: "linkStep",
    process: "process:order",
    step: "freigeben",
    system: "element:erp",
  };
  script = (index) =>
    index === 0
      ? scriptedEvents([
          { name: "draft_operations", input: { operations: [rename] } },
          { name: "draft_operations", input: { operations: [link, otherProcess] } },
          { name: "note_open_point", input: { statement: DRAWN, reason: "drawn_diagram" } },
        ])
      : scriptedEvents([], "Danke, das ist im Entwurf. Wer prüft das Kreditlimit?");
  const result = await s.turn({
    text: "Freigeben machen wir im ERP, das Kreditlimit prüfen wir vorher; beim Angebot rufen wir im CRM an.",
    locale: "de",
  });
  expect(result.kind).toBe("complete");
  const [, second] = generations();
  const [renamed, linked, noted] = toolResults(second) as {
    ok?: boolean;
    error?: { code: string; details?: { reason?: string } };
  }[];
  // A step of the drawn diagram is never renamed in the DSL.
  expect(renamed?.ok).not.toBe(true);
  expect(JSON.stringify(renamed)).toContain("drawn before the interview");
  // Its links change in the DSL; another process of the department is drafted as usual.
  expect(linked).toEqual({ ok: true, data: { accepted: true, operations: 2 } });
  expect(noted?.ok).toBe(true);
  const row = await s.current();
  expect(row.content.operations).toEqual([link, otherProcess]);
  expect(row.content.openPoints).toContainEqual(
    expect.objectContaining({ reason: "drawn_diagram", statement: DRAWN }),
  );
  // The drawn diagram is the same file, byte for byte; nothing was generated for it.
  expect(row.content.generatedBpmn).toEqual([]);
  const bpmn = row.content.draft?.preview?.bpmn.find((file) => file.path === ORDER_BPMN_PATH);
  expect(bpmn?.content).toBe(ORDER_BPMN);
});

test("a drawn task without a step is linked by its id, the drawing unchanged; a name stays refused (#426)", async () => {
  const link = {
    op: "linkStep",
    process: "process:order",
    step: "archivieren",
    manual: true,
  } as const;
  const named = { ...link, name: "Im ERP ablegen" };
  const unknown = { op: "linkStep", process: "process:order", step: "fehlt", manual: true };
  script = (index) =>
    index === 0
      ? scriptedEvents([
          { name: "draft_operations", input: { operations: [named] } },
          { name: "draft_operations", input: { operations: [unknown] } },
          { name: "draft_operations", input: { operations: [link] } },
        ])
      : scriptedEvents([], "Danke, Ablegen machen Sie von Hand.");
  const result = await s.turn({ text: "Ablegen machen wir von Hand.", locale: "de" });
  expect(result.kind).toBe("complete");
  const [, second] = generations();
  const [refusedName, refusedUnknown, linked] = toolResults(second) as { ok?: boolean }[];
  expect(refusedName?.ok).not.toBe(true);
  expect(JSON.stringify(refusedName)).toContain("drawn before the interview");
  expect(refusedUnknown?.ok).not.toBe(true);
  expect(JSON.stringify(refusedUnknown)).toContain("is none of its steps");
  expect(linked).toEqual({ ok: true, data: { accepted: true, operations: 1 } });
  const row = await s.current();
  expect(row.content.operations).toEqual([link]);
  // The step is created at the task: the draft's step order now holds it.
  const sequences = row.content.draft?.preview?.stepSequences as
    | Record<string, { order: readonly string[] }>
    | undefined;
  expect(sequences?.["process:order"]?.order).toContain("archivieren");
  // The drawing is the same file, byte for byte.
  expect(row.content.generatedBpmn).toEqual([]);
  const bpmn = row.content.draft?.preview?.bpmn.find((file) => file.path === ORDER_BPMN_PATH);
  expect(bpmn?.content).toBe(ORDER_BPMN);
});
