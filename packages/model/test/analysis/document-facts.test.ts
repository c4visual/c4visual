// What a document rests on (ADR-0049 §7): one test per kind of fact that changes exactly that one.
import { describe, expect, test } from "vitest";
import {
  type CompanyModel,
  type DocumentTargetFacts,
  documentFacts,
  type ModelDocument,
  type ModelElement,
  type ProcessStep,
  type StepSequences,
  sameFacts,
} from "../../src";
import * as b from "../builders";

type Step = NonNullable<b.ProcessOptions["steps"]>[number];

const STEP = {
  id: "bestellen",
  name: "Bestellen",
  role: "einkaeufer",
  system: "element:erp.mm",
  reads: ["data:lieferant"],
  writes: ["data:bestellung"],
  via: ["interface:erp_edi"],
  calls: "process:mahnen",
} as const;

function company(step: Partial<Step> = {}, more: readonly ModelElement[] = []): CompanyModel {
  return b.model(
    b.department("einkauf"),
    b.role("einkauf.einkaeufer", { name: "Einkäufer/in" }),
    b.role("einkauf.leiter", { name: "Einkaufsleitung" }),
    b.system("erp", { name: "ERP" }),
    b.module("erp.mm", { name: "Materialwirtschaft" }),
    b.system("edi", { name: "EDI" }),
    b.masterData("lieferant", { name: "Lieferant" }),
    b.transactionData("bestellung", { name: "Bestellung" }),
    b.iface("erp_edi", "erp", "edi", { name: "Bestellung an EDI" }),
    b.process("mahnen", { name: "Mahnen", department: "einkauf" }),
    b.process("p2p", {
      name: "Purchase-to-Pay",
      department: "einkauf",
      lanes: [{ id: "Lane_L", role: "leiter" }],
      steps: [
        { ...STEP, ...step },
        { id: "freigeben", name: "Freigeben" },
      ],
    }),
    ...more,
  );
}

const SEQUENCES: StepSequences = {
  "process:p2p": {
    order: ["bestellen", "freigeben", "Task_Neu"],
    lanes: { freigeben: "Lane_L", bestellen: "Lane_L", Task_Neu: "Lane_L" },
    tasks: { Task_Neu: "Prüfen", Task_Namenlos: "" },
  },
};

const facts = (
  model: CompanyModel,
  describes: ModelDocument["describes"],
  sequences = SEQUENCES,
  document: Partial<ModelDocument> = { department: "org:einkauf" },
): DocumentTargetFacts[] => documentFacts(model, sequences, { ...document, describes });
const STEP_TARGET = [{ target: "process:p2p", step: "bestellen" }] as const;
const texts = (found: DocumentTargetFacts[]) =>
  found.flatMap(({ parts }) =>
    parts.flatMap(({ step, facts }) =>
      facts.map(({ fact, key, name }) => [step, fact, key, name].filter(Boolean).join(" ")),
    ),
  );

describe("documentFacts of a step", () => {
  test("lists every fact with its key and its name", () => {
    expect(facts(company(), STEP_TARGET)).toEqual([
      {
        target: "process:p2p",
        step: "bestellen",
        parts: [
          {
            step: "bestellen",
            facts: [
              { fact: "name", name: "Bestellen" },
              { fact: "performer", key: "role:einkauf.einkaeufer", name: "Einkäufer/in" },
              { fact: "system", key: "element:erp.mm", name: "Materialwirtschaft" },
              { fact: "reads", key: "data:lieferant", name: "Lieferant" },
              { fact: "writes", key: "data:bestellung", name: "Bestellung" },
              { fact: "via", key: "interface:erp_edi", name: "Bestellung an EDI" },
              { fact: "calls", key: "process:mahnen", name: "Mahnen" },
            ],
          },
        ],
      },
    ]);
  });

  test.each([
    ["name", { name: "Bestellung anlegen" }],
    ["performer", { role: "leiter" }],
    ["system", { system: "element:erp" }],
    ["reads", { reads: ["data:lieferant", "data:bestellung"] }],
    ["writes", { writes: [] }],
    ["via", { via: [] }],
    ["manual", { manual: true }],
    ["calls", { calls: undefined }],
  ] as [string, Partial<ProcessStep>][])("a changed %s is exactly that fact", (kind, change) => {
    const before = new Set(texts(facts(company(), STEP_TARGET)));
    const after = new Set(texts(facts(company(change), STEP_TARGET)));
    const changed = [...before, ...after].filter((text) => before.has(text) !== after.has(text));
    expect(changed.length).toBeGreaterThan(0);
    expect(new Set(changed.map((text) => text.split(" ")[1]))).toEqual(new Set([kind]));
  });

  test("the performer is the lane's when the step names none; a reference that leads nowhere has its id", () => {
    const [target] = facts(
      company({ role: undefined, system: "element:weg", name: " " }),
      STEP_TARGET,
    );
    expect(texts([target as DocumentTargetFacts]).slice(0, 3)).toEqual([
      "bestellen name bestellen",
      "bestellen performer role:einkauf.leiter Einkaufsleitung",
      "bestellen system element:weg weg",
    ]);
  });

  test("a task that is only drawn has its name and the performer of its lane", () => {
    const drawn = (step: string) => texts(facts(company(), [{ target: "process:p2p", step }]));
    expect(drawn("Task_Neu")).toEqual([
      "Task_Neu name Prüfen",
      "Task_Neu performer role:einkauf.leiter Einkaufsleitung",
    ]);
    expect(drawn("Task_Namenlos")).toEqual(["Task_Namenlos name Task_Namenlos"]);
    // A step the process does not have: the line is kept, with nothing to rest on.
    expect(facts(company(), [{ target: "process:p2p", step: "weg" }])).toEqual([
      { target: "process:p2p", step: "weg", parts: [] },
    ]);
  });
});

test("a whole process rests on its steps; their order and the layout are no facts", () => {
  const model = company();
  const whole = facts(model, [{ target: "process:p2p" }]);
  expect(whole[0]?.parts.map(({ step }) => step)).toEqual([
    "Task_Namenlos",
    "Task_Neu",
    "bestellen",
    "freigeben",
  ]);
  const process = model.elements["process:p2p"];
  if (process?.kind !== "process") throw new Error("no process");
  const reordered = {
    ...model,
    elements: {
      ...model.elements,
      [process.key]: { ...process, steps: [...process.steps].reverse() },
    },
  } as CompanyModel;
  const sequence = SEQUENCES["process:p2p"];
  const other = { "process:p2p": { ...sequence, order: ["Task_Neu", "bestellen"] } };
  expect(facts(reordered, [{ target: "process:p2p" }], other as StepSequences)).toEqual(whole);
});

test("a system, a module or an interface rests on its name and its lifecycle", () => {
  const model = b.model(
    b.system("erp", { name: "ERP", properties: { lifecycle: "phase_out" } }),
    b.system("edi", { name: "EDI" }),
    b.iface("erp_edi", "erp", "edi", { name: "Bestellung" }),
  );
  const describes = [{ target: "element:erp" }, { target: "interface:erp_edi" }] as const;
  expect(facts(model, describes, {}, {})).toEqual([
    {
      target: "element:erp",
      parts: [
        {
          facts: [
            { fact: "name", name: "ERP" },
            { fact: "lifecycle", name: "phase_out" },
          ],
        },
      ],
    },
    { target: "interface:erp_edi", parts: [{ facts: [{ fact: "name", name: "Bestellung" }] }] },
  ]);
});

test("without a describes line, or with one that relates to nothing, there are no facts", () => {
  expect(facts(company(), [])).toEqual([]);
  // A process of another department, and a system from a department (spec §16).
  expect(facts(company(), [{ target: "element:erp" }, { target: "process:weg" }])).toEqual([]);
  expect(facts(company(), STEP_TARGET, SEQUENCES, { department: "org:vertrieb" })).toEqual([]);
});

test("sameFacts: elements count by their key, also a renamed one; the order does not count", () => {
  const part = (model: CompanyModel) => facts(model, STEP_TARGET)[0]?.parts[0] as never;
  const before = part(company());
  expect(sameFacts(before, part(company()))).toBe(true);
  expect(sameFacts(before, part(company({ manual: true })))).toBe(false);
  const renamed = part(
    company({ system: "element:erp.einkauf" }, [b.module("erp.einkauf", { name: "Einkauf" })]),
  );
  expect(sameFacts(before, renamed)).toBe(false);
  expect(
    sameFacts(before, renamed, (key) => (key === "element:erp.mm" ? "element:erp.einkauf" : key)),
  ).toBe(true);
});

test.each([
  ["name", { name: "ERP neu", properties: { lifecycle: "active" } }],
  ["lifecycle", { name: "ERP", properties: { lifecycle: "phase_out" } }],
] as const)(
  "a changed %s of a system, a module or an interface is exactly that fact",
  (kind, change) => {
    const described = (options: { name: string; properties: { lifecycle: string } }) =>
      facts(
        b.model(
          b.system("erp", options),
          b.module("erp.mm", options),
          b.system("edi", { name: "EDI" }),
          b.iface("erp_edi", "erp", "edi", options),
        ),
        [{ target: "element:erp" }, { target: "element:erp.mm" }, { target: "interface:erp_edi" }],
        {},
        {},
      );
    const before = described({ name: "ERP", properties: { lifecycle: "active" } });
    const after = described(change);
    expect(after).toHaveLength(3);
    for (const [index, target] of after.entries()) {
      const [was, is] = [before[index]?.parts[0], target.parts[0]];
      if (was === undefined || is === undefined) throw new Error("no facts");
      expect(
        is.facts.filter((fact, at) => JSON.stringify(fact) !== JSON.stringify(was.facts[at])),
      ).toEqual([expect.objectContaining({ fact: kind })]);
      expect(sameFacts(was, is, (key) => key)).toBe(false);
      expect(sameFacts(was, was, (key) => key)).toBe(true);
    }
  },
);
