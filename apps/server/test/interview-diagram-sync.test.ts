import { expect, test } from "vitest";
import { readInterviewHistory } from "../src/ai/interview-history.ts";
import { DEMO_DEPARTMENT, useDemoInterview } from "./interview-demo-fixture.ts";
import { scriptedEvents } from "./scripted-anthropic.ts";

// The live run of 2026-11-17 (ADR-0017 and ADR-0025, updates 2026-11-17): the assistant renamed
// steps of a drawn diagram in the DSL only, could not remove a role other departments perform as,
// left its own open points for the participant to strike and could not rename a process. On the
// demo company's Einkauf: a drawn diagram is never rewritten and a change to it becomes an open
// point, a generated one follows renames and performers, a role refusal names what refers to it,
// open points are noted and resolved and a process is renamed.
const start = useDemoInterview();
const QM = "Wer im Qualitätsmanagement die Daten zusammenstellt, ist offen.";
const DRAWN =
  "Den Schritt „Angebote vergleichen“ im Diagramm in „Angebote in Excel vergleichen“ umbenennen.";
const bewertung = {
  id: "lieferantenbewertung",
  name: "Jährliche Lieferantenbewertung",
  department: DEMO_DEPARTMENT,
  pool: { id: "Pool_bewertung" },
  lanes: [
    { id: "Lane_leitung", name: "Einkaufsleitung", performer: "role:einkauf.einkaufsleitung" },
  ],
  nodes: [
    { id: "Start_bewertung", kind: "noneStart", lane: "Lane_leitung" },
    { id: "umsatz", kind: "task", name: "Umsätze ziehen", lane: "Lane_leitung" },
    { id: "freigabe", kind: "task", name: "Bewertung freigeben", lane: "Lane_leitung" },
    { id: "End_bewertung", kind: "noneEnd", lane: "Lane_leitung" },
  ],
  flows: [
    { id: "b1", source: "Start_bewertung", target: "umsatz" },
    { id: "b2", source: "umsatz", target: "freigabe" },
    { id: "b3", source: "freigabe", target: "End_bewertung" },
  ],
  openPoints: [{ reason: "unknown_reference", statement: QM }],
};

// Four answers on the whole demo company, each a few compiles.
test("diagrams stay consistent, open points and names are the assistant's to change", async () => {
  const s = await start();

  // A drawn diagram keeps its step names: the rename is refused and becomes an open point.
  s.queue.push(
    scriptedEvents([
      {
        name: "draft_operations",
        input: {
          operations: [
            {
              op: "linkStep",
              process: "process:beschaffung_komponenten",
              step: "Task_Vergleichen",
              name: "Angebote in Excel vergleichen",
            },
          ],
        },
      },
    ]),
    scriptedEvents([
      { name: "note_open_point", input: { statement: DRAWN, reason: "drawn_diagram" } },
    ]),
  );
  expect((await s.turn("Wir vergleichen die Angebote in Excel.")).kind).toBe("complete");
  expect(s.results[0]).toMatchObject({
    ok: false,
    error: {
      code: "planner_refused",
      issues: [
        {
          field: "operations.0.name",
          reason: expect.stringContaining("drawn before the interview"),
        },
      ],
    },
  });
  expect(s.results[1]).toMatchObject({ ok: true });
  let row = await s.current();
  expect(row.content.openPoints).toContainEqual({
    kind: "unsupported",
    reason: "drawn_diagram",
    statement: DRAWN,
  });
  expect(row.content.operations).toEqual([]);
  expect(row.content.generatedBpmn).toEqual([]);

  // A role other departments perform as cannot go: the refusal says what refers to it.
  s.queue.push(
    scriptedEvents([
      {
        name: "draft_operations",
        input: { operations: [{ op: "removeDeclaration", element: "role:einkauf.einkaeufer" }] },
      },
    ]),
  );
  expect((await s.turn("Die Rolle Einkäufer/in gibt es nicht mehr.")).kind).toBe("complete");
  const role = s.results[2] as { ok: false; error: { issues: { reason: string }[] } };
  expect(role).toMatchObject({ ok: false, error: { code: "planner_refused" } });
  expect(role.error.issues[0]?.reason).toContain(
    "process:beschaffung_komponenten lane Lane_Einkaeufer",
  );
  expect(role.error.issues[0]?.reason).toContain("in other departments' processes");
  expect((await s.current()).content.operations).toEqual([]);

  // A generated diagram follows renamed steps, new performers and a renamed role; its own open
  // point is resolved by the assistant.
  s.queue.push(
    scriptedEvents([{ name: "draft_process", input: { description: bewertung } }]),
    scriptedEvents([
      {
        name: "draft_operations",
        input: {
          operations: [
            {
              op: "linkStep",
              process: "process:lieferantenbewertung",
              step: "umsatz",
              name: "Umsätze aus dem ERP ziehen",
              system: "element:erp.einkauf",
              performer: "role:einkauf.einkaeufer",
            },
            {
              op: "updateRole",
              role: "role:einkauf.einkaufsleitung",
              name: "Leitung Einkauf",
            },
          ],
        },
      },
      { name: "resolve_open_point", input: { statement: QM } },
    ]),
  );
  expect((await s.turn("Im Januar ziehen wir die Umsätze aus dem ERP.")).kind).toBe("complete");
  expect(s.results.slice(3)).toEqual([
    { ok: true, data: { accepted: true, kind: "process" } },
    { ok: true, data: { accepted: true, operations: 2 } },
    { ok: true, data: { accepted: true, openPoint: "resolved" } },
  ]);
  row = await s.current();
  const [bpmn] = row.content.generatedBpmn;
  expect(bpmn?.path).toBe("departments/einkauf/processes/lieferantenbewertung.bpmn");
  expect(bpmn?.content).toContain('name="Umsätze aus dem ERP ziehen"');
  expect(bpmn?.content).not.toContain("Umsätze ziehen");
  expect(bpmn?.content).toContain('name="Leitung Einkauf"');
  expect(bpmn?.content).toContain('name="Einkäufer/in"');
  const [binding] = row.content.draft?.processes ?? [];
  expect(binding?.description.openPoints).toEqual([]);
  expect(binding?.description.lanes.map((lane) => lane.performer)).toEqual([
    "role:einkauf.einkaufsleitung",
    "role:einkauf.einkaeufer",
  ]);
  // The step's link lives in the description, not in an operation after it.
  expect(binding?.description.nodes.find((node) => node.id === "umsatz")).toMatchObject({
    links: { system: "element:erp.einkauf" },
  });
  expect(
    row.content.openPoints.some((point) => "statement" in point && point.statement === QM),
  ).toBe(false);
  expect(row.content.openPoints).toContainEqual(expect.objectContaining({ statement: DRAWN }));

  // A process is renamed; the drawn diagram's noted change is resolved.
  s.queue.push(
    scriptedEvents([
      {
        name: "rename_process",
        input: { process: "process:sonderbedarf", name: "Sonderbedarf kurzfristig bestellen" },
      },
      { name: "resolve_open_point", input: { statement: DRAWN } },
      { name: "resolve_open_point", input: { statement: "Kein solcher Punkt." } },
    ]),
  );
  expect((await s.turn("Der Ablauf heißt bei uns anders.")).kind).toBe("complete");
  expect(s.results.slice(6)).toMatchObject([
    { ok: true, data: { accepted: true, op: "renameProcess" } },
    { ok: true, data: { accepted: true, openPoint: "resolved" } },
    { ok: false, error: { code: "planner_refused", issues: [{ field: "statement" }] } },
  ]);
  row = await s.current();
  expect(row.content.operations).toContainEqual({
    op: "renameProcess",
    process: "process:sonderbedarf",
    name: "Sonderbedarf kurzfristig bestellen",
  });
  expect(
    row.content.draft?.preview.elements.find((element) => element.key === "process:sonderbedarf")
      ?.name,
  ).toBe("Sonderbedarf kurzfristig bestellen");
  expect(row.content.openPoints.some((point) => "statement" in point)).toBe(false);
  // Parallel tool calls of one response were answered together, in one user message.
  const history = readInterviewHistory(row.content.providerHistory);
  expect(history.pendingTools).toEqual([]);
}, 60_000);
