import { compile } from "@c4visual/engine";
import { valueStreamMaturity } from "@c4visual/model";
import { expect, test } from "vitest";
import {
  bpmnTaskNames,
  interviewProcessContext,
  processScorePoints,
} from "../src/ai/interview-process-context.ts";
import { diagramNodes } from "../src/model/diagram-nodes.ts";
import { ORDER_BPMN, PROCESS_FILES } from "./interview-process-fixture.ts";

// The process context of a process interview (ADR-0017, update 2026-12-12): the process in full,
// its steps in the diagram's order with lanes and links, its gaps, hand-offs and findings, the
// maturity score's points against it (#396). Pure: one compile, no server.

const BASE = {
  "c4visual.json": '{"dslVersion":"0","workInstructionWarnings":{"company":"always"}}',
  "catalog/org.c4v": 'company demo "Demo" {}',
  "catalog/systems.c4v": 'system erp "ERP" { category erp }\nsystem crm "CRM" { category crm }',
};
const compiled = await compile(new Map(Object.entries({ ...BASE, ...PROCESS_FILES })));

test("the steps follow the drawn order with their lanes, performers, systems and data", () => {
  const context = interviewProcessContext(compiled, "process:order", "org:sales", "de");
  expect(context).toMatchObject({
    key: "process:order",
    found: true,
    name: "Auftrag annehmen",
    description: "Vom Anruf bis zum freigegebenen Auftrag",
    category: "core",
    diagram: "drawn",
    order: "bpmn",
    lanes: [{ id: "Lane_clerk", performer: "role:sales.clerk" }],
  });
  // Written in reverse, walked in the diagram's order.
  expect(context.steps).toEqual([
    {
      n: 1,
      id: "pruefen",
      name: "Anfrage prüfen",
      lane: "Lane_clerk",
      performer: "role:sales.clerk",
      system: "element:crm",
      writes: ["data:auftrag"],
    },
    {
      n: 2,
      id: "erfassen",
      name: "Auftrag erfassen",
      lane: "Lane_clerk",
      performer: "role:sales.clerk",
      system: "element:erp",
      reads: ["data:auftrag"],
    },
    {
      n: 3,
      id: "freigeben",
      name: "Auftrag freigeben",
      lane: "Lane_clerk",
      performer: "role:sales.clerk",
    },
  ]);
});

test("the gaps, hand-offs and findings are the enrich pass's list", () => {
  const context = interviewProcessContext(compiled, "process:order", "org:sales", "en");
  expect(context.unlinkedSteps).toEqual(["freigeben"]);
  // An unmapped task goes by id with its lane; its label comes from the drawing (#426).
  expect(context.unmappedTasks).toEqual([{ id: "archivieren", lane: "Lane_clerk" }]);
  expect(context.medienbrueche).toEqual([
    {
      step: "erfassen",
      fromStep: "pruefen",
      data: "data:auftrag",
      from: "element:crm",
      to: "element:erp",
    },
  ]);
  expect(context.stages).toEqual([{ valueStream: "valueStream:o2c", stage: "stage:o2c.auftrag" }]);
  expect(context.followUps).toEqual(["process:quote"]);
  expect(context.predecessors).toEqual([]);
  expect(context.hints).toEqual([{ process: "process:liefern", data: ["data:auftrag"] }]);
  const codes = context.findings?.map((finding) => finding.code);
  expect(codes).toEqual(expect.arrayContaining(["C4V-PR-003", "C4V-PR-004", "C4V-VS-004"]));
  // The process has no work instruction; no provider hears about documents (ADR-0049 §8).
  expect(compiled.diagnostics.map(({ code, target }) => `${code} ${target}`)).toContain(
    "C4V-DOC-006 process:order",
  );
  expect(JSON.stringify(context)).not.toContain("C4V-DOC");
  // Worded in the participant's locale with names, never keys.
  const medienbruch = context.findings?.find((finding) => finding.code === "C4V-PR-003");
  expect(medienbruch?.message).toContain("“Auftrag annehmen”");
  expect(medienbruch?.message).toContain("“Kundenauftrag”");
  expect(medienbruch?.message).not.toContain("data:auftrag");
  // Every key above is named; of the other department's process its name only.
  expect(context.names).toMatchObject({
    "process:order": "Auftrag annehmen",
    "process:liefern": "Liefern",
    "role:sales.clerk": "Innendienst",
    "stage:o2c.auftrag": "Auftrag",
    "element:crm": "CRM",
  });
  const text = JSON.stringify(context);
  expect(text).not.toContain("OTHER_PROCESS_DETAIL");
  expect(text).not.toContain("OTHER_STEP_NAME");
  // The follow-up sees its predecessor.
  expect(
    interviewProcessContext(compiled, "process:quote", "org:sales", "en").predecessors,
  ).toEqual(["process:order"]);
});

test("the maturity score's points are the process's own losses on its value streams (#396)", () => {
  const points = processScorePoints(compiled, "process:order");
  // The unlinked step, the Medienbruch at the reading step: the process and its steps lose them.
  expect(points).toEqual(
    expect.arrayContaining([
      {
        valueStream: "valueStream:o2c",
        dimension: "systemSupport",
        reason: "stepWithoutSystem",
        key: "process:order",
        step: "freigeben",
      },
      {
        valueStream: "valueStream:o2c",
        dimension: "systemSupport",
        reason: "medienbruch",
        key: "process:order",
        step: "erfassen",
      },
    ]),
  );
  // Only losses of this process, every one of them on an assessable stream.
  const maturity = valueStreamMaturity(compiled.model, "valueStream:o2c", compiled);
  if (maturity?.assessable !== true) throw new Error("o2c is assessable");
  const own = maturity.dimensions.flatMap((dimension) =>
    dimension.losses.filter((loss) => loss.key === "process:order"),
  );
  expect(points).toHaveLength(own.length);
  expect(interviewProcessContext(compiled, "process:order", "org:sales", "de").scorePoints).toEqual(
    points,
  );
  // A process without a place on a value stream loses no points of its own.
  expect(processScorePoints(compiled, "process:gone")).toEqual([]);
});

test("the maturity score's points come along only when there are any; a missing process is said so", () => {
  expect(
    interviewProcessContext(compiled, "process:order", "org:sales", "de", []),
  ).not.toHaveProperty("scorePoints");
  const points = [{ dimension: "systemSupport", reason: "unlinked_step", key: "process:order" }];
  expect(
    interviewProcessContext(compiled, "process:order", "org:sales", "de", points).scorePoints,
  ).toEqual(points);
  expect(interviewProcessContext(compiled, "process:gone", "org:sales", "de")).toEqual({
    key: "process:gone",
    found: false,
  });
  // Deterministic: the same compile, the same context.
  expect(
    JSON.stringify(interviewProcessContext(compiled, "process:order", "org:sales", "de")),
  ).toBe(JSON.stringify(interviewProcessContext(compiled, "process:order", "org:sales", "de")));
});

test("a process now in another department, or archived, is not found: nothing of it is sent (#426)", async () => {
  // Invited for Sales; Other's process with the same lookup is never Sales's to walk.
  expect(interviewProcessContext(compiled, "process:liefern", "org:sales", "de")).toEqual({
    key: "process:liefern",
    found: false,
  });
  const archived = await compile(
    new Map(
      Object.entries({
        ...BASE,
        ...PROCESS_FILES,
        "departments/sales/sales.c4v": PROCESS_FILES["departments/sales/sales.c4v"]?.replace(
          "    category core\n",
          '    category core\n    properties { lifecycle "end_of_life" }\n',
        ) as string,
      }),
    ),
  );
  expect(interviewProcessContext(archived, "process:order", "org:sales", "de")).toEqual({
    key: "process:order",
    found: false,
  });
});

test("every score point of the process counts, also beyond the panel's listed losses (#426)", async () => {
  // 30 placed processes, 4 unlinked steps each: 120 losses in one dimension, more than it lists.
  const processes = Array.from({ length: 30 }, (_, index) => {
    const id = `p${String(index).padStart(2, "0")}`;
    const steps = [1, 2, 3, 4].map((n) => `step s${n} {}`).join(" ");
    return `  process ${id} "P ${id}" { category core stage o2c.auftrag ${steps} }`;
  });
  const many = await compile(
    new Map(
      Object.entries({
        ...BASE,
        "catalog/value-streams.c4v":
          'valueStream o2c "Order-to-Cash" { stage auftrag "Auftrag" }\n',
        "departments/sales/sales.c4v": ['department sales "Sales" {', ...processes, "}", ""].join(
          "\n",
        ),
      }),
    ),
  );
  const last = processScorePoints(many, "process:p29").filter(
    (point) => point.reason === "stepWithoutSystem",
  );
  expect(last.map((point) => point.step)).toEqual(["s1", "s2", "s3", "s4"]);
});

test("an unmapped task carries its drawn label, so the interviewer can name it (#426)", async () => {
  const names = bpmnTaskNames(await diagramNodes(ORDER_BPMN));
  expect(names).toMatchObject({ archivieren: "Ablegen", pruefen: "Anfrage prüfen" });
  expect(await diagramNodes("<not bpmn")).toBeNull();
  expect(bpmnTaskNames(null)).toEqual({});
  const context = interviewProcessContext(
    compiled,
    "process:order",
    "org:sales",
    "de",
    undefined,
    names,
  );
  expect(context.unmappedTasks).toEqual([
    { id: "archivieren", name: "Ablegen", lane: "Lane_clerk" },
  ]);
});
