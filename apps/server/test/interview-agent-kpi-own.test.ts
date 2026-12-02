import type {
  MessageCreateParamsStreaming,
  TextBlockParam,
  ToolResultBlockParam,
} from "@anthropic-ai/sdk/resources/messages";
import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { DEPARTMENT_PERSONAS } from "../src/ai/eval/department-personas.ts";
import { interviews } from "../src/db/schema.ts";
import { agentFixture, withAgentFiles } from "./interview-agent-fixture.ts";
import { scriptedEvents, sendAnthropicEvents } from "./scripted-anthropic.ts";

// A department's own KPI beside a similar one of another department (ADR-0017 update
// 2026-11-29): Vertrieb's answer names its KPI „Umsatz“ while another department's „Nettoumsatz“,
// also called „Umsatz“, is visible to the provider. The fixed block says that the department's
// own KPI is drafted with the name the participant uses, never left out or replaced by the other
// one; the faithful draft adds `umsatz` to this department and leaves the other KPI as it is. The
// similar names are a review finding (C4V-KPI-008, a warning), no refusal. A scripted provider
// (no provider contact, no live run).

withAgentFiles({
  "departments/controlling/controlling.c4v": [
    'department controlling "Controlling" {',
    '  measure nettoumsatz "Nettoumsatz" {',
    '    description "CONTROLLING_KPI_DEFINITION"',
    '    aliases "Umsatz", "Net sales"',
    '    target "CONTROLLING_KPI_TARGET"',
    "  }",
    "}",
    "",
  ].join("\n"),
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
    .set({ focusAreas: ["kpis-and-reports"], focusNote: null })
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

test("a KPI the person names as their own is drafted beside another department's similar KPI", async () => {
  const answer = DEPARTMENT_PERSONAS.find((p) => p.department === "org:vertrieb")?.answers.find(
    (a) => a.includes("„Umsatz“"),
  );
  if (!answer) throw new Error("Missing Vertrieb's KPI answer");
  expect(answer).toContain("Wir führen die Kennzahl „Umsatz“.");
  const measure = {
    op: "addMeasure",
    department: "org:sales",
    id: "umsatz",
    name: "Umsatz",
  } as const;
  script = (index) =>
    index === 0
      ? scriptedEvents([{ name: "draft_operations", input: { operations: [measure] } }])
      : scriptedEvents([], "Danke, die Kennzahl „Umsatz“ ist im Entwurf.");
  expect((await s.turn({ text: answer, locale: "de" })).kind).toBe("complete");
  const [first, second] = generations();
  const system = (first?.system as TextBlockParam[] | undefined)?.[0]?.text ?? "";
  expect(system).toContain(
    "A KPI the participant names as this department's own is drafted in this department with the name the participant uses, also when another department's KPI has a similar name or alias: never leave it out and never put the other KPI in its place",
  );
  expect(system).toContain(
    "Only when the participant says they mean another department's KPI, list that existing KPI in this department's report (measures)",
  );
  // The other department's KPI is visible as key, name and aliases only, beside the answer.
  const content = JSON.parse(String(first?.messages[0]?.content)) as {
    currentDepartment: { catalog: unknown[] };
    participantAnswer: string;
  };
  expect(content.participantAnswer).toBe(answer);
  expect(content.currentDepartment.catalog).toContainEqual({
    key: "measure:nettoumsatz",
    kind: "measure",
    name: "Nettoumsatz",
    aliases: ["Umsatz", "Net sales"],
  });
  const request = JSON.stringify(first);
  expect(request).not.toContain("CONTROLLING_KPI_DEFINITION");
  expect(request).not.toContain("CONTROLLING_KPI_TARGET");
  expect(toolResults(second)).toEqual([{ ok: true, data: { accepted: true, operations: 1 } }]);
  const row = await s.current();
  expect(row.content.operations).toEqual([measure]);
  const preview = row.content.draft?.preview;
  expect(preview?.elements.find((element) => element.key === "measure:umsatz")).toMatchObject({
    name: "Umsatz",
  });
  // The other KPI stays the other department's, a read-only catalog entry, never an own element.
  expect(preview?.elements.some((element) => element.key === "measure:nettoumsatz")).toBe(false);
  expect(preview?.catalog).toContainEqual({
    key: "measure:nettoumsatz",
    kind: "measure",
    name: "Nettoumsatz",
    aliases: ["Umsatz", "Net sales"],
  });
  // The similar names reach the review as the duplicate check's warning on the own KPI.
  expect(preview?.findings?.introduced).toContainEqual({
    code: "C4V-KPI-008",
    target: "measure:umsatz",
    severity: "warning",
  });
});
