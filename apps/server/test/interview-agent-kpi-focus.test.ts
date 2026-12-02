import { randomUUID } from "node:crypto";
import type {
  MessageCreateParamsStreaming,
  TextBlockParam,
  ToolResultBlockParam,
} from "@anthropic-ai/sdk/resources/messages";
import { eq } from "drizzle-orm";
import { beforeEach, expect, test } from "vitest";
import { DEPARTMENT_PERSONAS } from "../src/ai/eval/department-personas.ts";
import { interviews } from "../src/db/schema.ts";
import { AGENT_DSL, agentFixture, withAgentFiles } from "./interview-agent-fixture.ts";
import { scriptedEvents, sendAnthropicEvents } from "./scripted-anthropic.ts";

// The interview focus „Kennzahlen und Berichte“ (ADR-0017, update 2026-11-28) on
// the real local SDK path with a scripted provider (no provider contact, no live run): one answer
// drafts a KPI and a report of the department and describes a field of a group it maintains;
// a field of another group, an attribute that stays with IT and another department's KPI are
// refused; the provider reads other departments' KPIs as key, name and aliases only.

const DATA = "catalog/data.c4v";
withAgentFiles({
  [DATA]: [
    'masterData kunde "Kunde" {',
    '  group vertrieb "Vertriebsdaten" { leading erp maintainedBy sales',
    '    field branche "Branche" { type code } }',
    '  group finanz "Finanzdaten" { leading erp maintainedBy other',
    '    field bonitaet "OTHER_FIELD_SENTINEL" } }',
    'transactionData auftrag "Auftrag" { origin erp field nummer "Auftragsnummer" { key } }',
    "",
  ].join("\n"),
  [AGENT_DSL]:
    'department sales "Sales" { role clerk "Clerk" {} process order "Order" { step erfassen "Erfassen" { system erp writes auftrag } } }\n',
  "departments/other/other.c4v":
    'department other "Other" { description "OTHER_PRIVATE_DETAIL" role secret "Secret" {} measure umsatz "Umsatz" { description "OTHER_KPI_DEFINITION" aliases "Erlös" target "OTHER_KPI_TARGET" } }',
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

const DRAFTED = [
  {
    op: "addMeasure",
    department: "org:sales",
    id: "auftragseingang",
    name: "Auftragseingang",
    description: "Summe der im Monat erfassten Aufträge.",
    unit: "EUR",
    direction: "up",
    target: "1 Mio. EUR je Monat",
  },
  {
    op: "addReport",
    department: "org:sales",
    id: "vertriebsbericht",
    name: "Vertriebsbericht",
    system: "element:crm",
    // Another department's KPI is listed by its key, never copied.
    measures: ["measure:auftragseingang", "measure:umsatz"],
    recipients: ["role:sales.clerk"],
    schedule: "monatlich",
  },
  {
    op: "setElementField",
    element: "field:kunde.branche",
    description: "Branche des Kunden, vom Vertrieb gepflegt.",
  },
  {
    op: "addField",
    data: "data:kunde.vertrieb",
    id: "region",
    name: "Vertriebsregion",
    values: [
      { code: "N", label: "Nord" },
      { code: "S", label: "Süd" },
    ],
  },
] as const;

test("with the focus, one answer drafts a KPI and a report and describes a field of maintained data", async () => {
  script = (index) =>
    index === 0
      ? scriptedEvents([{ name: "draft_operations", input: { operations: DRAFTED } }])
      : scriptedEvents([], "Danke, das ist im Entwurf. Wer erhält den Bericht noch?");
  const result = await s.turn({ text: "Wir verantworten den Auftragseingang.", locale: "de" });
  expect(result.kind).toBe("complete");
  expect(generated).toBe(2);
  const [first, second] = generations();
  // The focus reaches the provider as the second system block; the fixed block defines it.
  const system = first?.system as TextBlockParam[];
  expect(JSON.parse(system[1]?.text.split("\n")[1] ?? "")).toEqual({
    focus: { areas: ["kpis-and-reports"] },
  });
  expect(system[0]?.text).toContain("kpis-and-reports = the KPIs the department owns and reads");
  expect(system[0]?.text).toContain("Never draft a KPI's data link");
  expect(toolResults(second)).toEqual([
    { ok: true, data: { accepted: true, operations: DRAFTED.length } },
  ]);
  const row = await s.current();
  expect(row.content.operations).toEqual(DRAFTED);
  const preview = row.content.draft?.preview;
  expect(preview?.elements.map((element) => element.key)).toEqual(
    expect.arrayContaining(["measure:auftragseingang", "report:vertriebsbericht"]),
  );
});

test("the provider reads other departments' KPIs as key, name and aliases and only the department's fields", async () => {
  script = () => scriptedEvents([], "Welche Kennzahlen verantworten Sie?");
  expect((await s.turn({ opening: true, locale: "de" })).kind).toBe("complete");
  const [opening] = generations();
  const request = JSON.stringify(opening);
  for (const secret of [
    "OTHER_KPI_DEFINITION",
    "OTHER_KPI_TARGET",
    "OTHER_FIELD_SENTINEL",
    "OTHER_PRIVATE_DETAIL",
  ])
    expect(request).not.toContain(secret);
  const content = JSON.parse(String(opening?.messages[0]?.content)) as {
    currentDepartment: { catalog: { key: string; kind: string; name: string }[] };
  };
  const catalog = content.currentDepartment.catalog;
  expect(catalog).toContainEqual({
    key: "measure:umsatz",
    kind: "measure",
    name: "Umsatz",
    aliases: ["Erlös"],
  });
  const fields = catalog.filter((entry) => entry.kind === "field").map((entry) => entry.key);
  // A group the department maintains and a record its own step writes; not another's group.
  expect(fields).toEqual(["field:auftrag.nummer", "field:kunde.branche"]);
});

test("a field of another group, another department's KPI and a data link are refused; nothing is drafted", async () => {
  const refused = [
    { op: "addField", data: "data:kunde.finanz", name: "Rating" },
    { op: "setElementField", element: "field:kunde.bonitaet", description: "Fremd" },
    { op: "setElementField", element: "field:kunde.branche", type: "text" },
    { op: "setMeasureField", measure: "measure:umsatz", target: "Mehr" },
    { op: "setMeasureField", measure: "measure:umsatz", from: "data:auftrag" },
  ];
  script = (index) =>
    index === 0
      ? scriptedEvents(
          refused.map((operation) => ({
            name: "draft_operations",
            input: { operations: [operation] },
          })),
        )
      : scriptedEvents([], "Das ist noch nicht im Entwurf.");
  expect((await s.turn({ text: "Die Bonität pflegen wir auch.", locale: "de" })).kind).toBe(
    "complete",
  );
  const [, second] = generations();
  expect(
    toolResults(second).map((result) => (result as { error?: { code: string } }).error?.code),
  ).toEqual(["forbidden", "forbidden", "invalid_input", "forbidden", "invalid_input"]);
  expect((await s.current()).content.operations).toEqual([]);
  // The server's own check refuses the same outside ADR-0041 on the participant's manual draft route.
  const correction = async (operations: readonly unknown[]) => {
    const row = await s.current();
    return s.server.app.inject({
      method: "POST",
      url: `/api/v1/interviews/${s.id}/draft`,
      headers: { cookie: s.owner.cookie },
      payload: { writer: s.writer, revision: row.revision, requestId: randomUUID(), operations },
    });
  };
  for (const operation of [
    refused[0],
    refused[1],
    { op: "addField", data: "data:kunde.vertrieb", name: "Rating", type: "text" },
  ]) {
    const response = await correction([operation]);
    expect(response.statusCode, response.body).toBe(403);
  }
  const accepted = await correction([
    { op: "setElementField", element: "field:kunde.branche", aliases: ["Sektor"] },
  ]);
  expect(accepted.statusCode, accepted.body).toBe(200);
});

// Recipients as the participant names them: one answer names its own role and another
// department as a whole; the report lists both, the department as the department.
test("a report answer naming a role and another department drafts both recipients as named", async () => {
  const report = {
    op: "addReport",
    department: "org:sales",
    id: "wochenbericht",
    name: "Wochenbericht",
    system: "element:crm",
    recipients: ["role:sales.clerk", "org:other"],
    schedule: "wöchentlich",
  } as const;
  script = (index) =>
    index === 0
      ? scriptedEvents([{ name: "draft_operations", input: { operations: [report] } }])
      : scriptedEvents([], "Danke, das ist im Entwurf.");
  const result = await s.turn({
    text: "Der „Wochenbericht“ geht an zwei Empfänger: an die Rolle „Clerk“ und an die Abteilung Other als Ganzes.",
    locale: "de",
  });
  expect(result.kind).toBe("complete");
  const [first, second] = generations();
  const system = (first?.system as TextBlockParam[] | undefined)?.[0]?.text ?? "";
  expect(system).toContain("Its recipients are whom the participant names, every one named");
  expect(system).toContain("a named department is that department");
  expect(toolResults(second)).toEqual([{ ok: true, data: { accepted: true, operations: 1 } }]);
  const row = await s.current();
  expect(row.content.operations).toEqual([report]);
  const drafted = row.content.draft?.preview?.elements.find(
    (element) => element.key === "report:wochenbericht",
  );
  expect(drafted).toMatchObject({ recipients: ["role:sales.clerk", "org:other"] });
  // Another department reaches the provider as key, kind and name only.
  expect(row.content.draft?.preview?.catalog).toContainEqual({
    key: "org:other",
    kind: "department",
    name: "Other",
  });
  expect(JSON.stringify(s.provider.requests)).not.toContain("OTHER_PRIVATE_DETAIL");
  // Another department is a recipient only: the server refuses it as a step's performer.
  const response = await s.server.app.inject({
    method: "POST",
    url: `/api/v1/interviews/${s.id}/draft`,
    headers: { cookie: s.owner.cookie },
    payload: {
      writer: s.writer,
      revision: row.revision,
      requestId: randomUUID(),
      operations: [
        { op: "linkStep", process: "process:order", step: "erfassen", performer: "org:other" },
      ],
    },
  });
  expect(response.statusCode, response.body).toBe(403);
});

// KPI caveats only from what the person said: Logistik's KPI answer names no pitfall and
// leaves the computation to IT. The fixed block says that such a remark is no caveat, and the
// faithful draft carries none: the interview's own rule never lands in the model.
test("a KPI answer without a pitfall drafts no caveat, also when it leaves the computation to IT", async () => {
  const answer = DEPARTMENT_PERSONAS.find((p) => p.department === "org:logistik")?.answers.find(
    (a) => a.includes("„Lagerbestand“"),
  );
  if (!answer) throw new Error("Missing Logistik's KPI answer");
  expect(answer).toContain("Woraus die Zahl berechnet wird, legt die IT fest.");
  const measure = {
    op: "addMeasure",
    department: "org:sales",
    id: "lagerbestand",
    name: "Lagerbestand",
    description: "Bestandsmenge aller Artikel am Monatsende.",
    unit: "Stück",
  } as const;
  script = (index) =>
    index === 0
      ? scriptedEvents([{ name: "draft_operations", input: { operations: [measure] } }])
      : scriptedEvents([], "Danke, die Kennzahl ist im Entwurf.");
  expect((await s.turn({ text: answer, locale: "de" })).kind).toBe("complete");
  const [first, second] = generations();
  const system = (first?.system as TextBlockParam[] | undefined)?.[0]?.text ?? "";
  expect(system).toContain(
    "description, aliases, caveats and questions hold only what the participant said about it, never a note about this interview's own rules",
  );
  expect(system).toContain("links it to data is no caveat and no description; leave it out");
  // A pitfall of reading a figure (a time window, an exclusion) still goes into its caveats.
  expect(system).toContain(
    "into its description or, when it is a pitfall of reading it (a time window, an exclusion), into its caveats, or becomes an open point",
  );
  expect(toolResults(second)).toEqual([{ ok: true, data: { accepted: true, operations: 1 } }]);
  const row = await s.current();
  expect(row.content.operations).toEqual([measure]);
  const drafted = row.content.draft?.preview?.elements.find(
    (element) => element.key === "measure:lagerbestand",
  );
  expect(drafted).toMatchObject({
    description: "Bestandsmenge aller Artikel am Monatsende.",
    caveats: [],
    aliases: [],
    questions: [],
  });
});
