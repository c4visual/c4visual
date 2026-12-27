// What a document rests on (ADR-0049 §7): one test per kind of fact that changes exactly that one.
import { describe, expect, test } from "vitest";
import {
  type CompanyModel,
  DOCUMENT_FACT_KINDS,
  type DocumentTargetFacts,
  documentChanges,
  documentFacts,
  type ElementKey,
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

describe("documentChanges: what is different since a text was approved", () => {
  const DOCUMENT = { department: "org:einkauf" } as const;
  /** The changes in `after` of a text approved with the facts of `before`, as short texts. */
  function changes(
    before: CompanyModel,
    after: CompanyModel,
    options: {
      readonly describes?: ModelDocument["describes"];
      readonly now?: ModelDocument["describes"];
      readonly sequences?: StepSequences;
      readonly document?: Partial<ModelDocument>;
      readonly renamed?: Readonly<Record<string, string>>;
    } = {},
  ): string[] {
    const { describes = STEP_TARGET, now = describes, renamed = {} } = options;
    const document = options.document ?? DOCUMENT;
    const found = documentChanges(
      after,
      options.sequences ?? SEQUENCES,
      { ...document, describes: now },
      documentFacts(before, SEQUENCES, { ...document, describes }),
      (key) => [(renamed[key] ?? key) as ElementKey],
    );
    const list = (names: readonly { readonly name?: string }[]) =>
      names.map(({ name }) => name ?? "yes").join(", ") || "none";
    return found.flatMap(({ target, gone, parts }) => [
      ...(gone ? [`${target} gone`] : []),
      ...parts.flatMap(({ name, state, facts }) =>
        state === "changed"
          ? facts.map((one) => `${name}: ${one.fact} ${list(one.before)} -> ${list(one.after)}`)
          : [`${name}: ${state}`],
      ),
    ]);
  }

  /** The company with other display names. */
  const renamedTo = (model: CompanyModel, names: Readonly<Record<string, string>>) => {
    const elements = Object.fromEntries(
      Object.entries(model.elements).map(([key, element]) => [
        key,
        { ...element, name: names[key] ?? element?.name },
      ]),
    );
    return { ...model, elements } as CompanyModel;
  };

  test("nothing, when nothing changed", () => {
    expect(changes(company(), company())).toEqual([]);
  });

  test.each([
    ["name", { name: "Bestellung anlegen" }, "Bestellen -> Bestellung anlegen"],
    ["performer", { role: "leiter" }, "Einkäufer/in -> Einkaufsleitung"],
    ["system", { system: "element:erp" }, "Materialwirtschaft -> ERP"],
    [
      "reads",
      { reads: ["data:lieferant", "data:bestellung"] },
      "Lieferant -> Bestellung, Lieferant",
    ],
    ["writes", { writes: [] }, "Bestellung -> none"],
    ["via", { via: [] }, "Bestellung an EDI -> none"],
    ["manual", { manual: true }, "none -> yes"],
    ["calls", { calls: undefined }, "Mahnen -> none"],
  ] as [string, Partial<Step>, string][])(
    "a step's %s, with before and now",
    (fact, change, told) => {
      const step = (change.name as string | undefined) ?? "Bestellen";
      expect(changes(company(), company(change))).toEqual([`${step}: ${fact} ${told}`]);
    },
  );

  test.each([
    ["name", { name: "ERP neu", properties: { lifecycle: "active" } }, "ERP -> ERP neu"],
    ["lifecycle", { name: "ERP", properties: { lifecycle: "phase_out" } }, "active -> phase_out"],
  ])("a system's, a module's and an interface's %s", (fact, change, told) => {
    const systems = (options: typeof change) =>
      b.model(
        b.system("erp", options),
        b.module("erp.mm", options),
        b.system("edi", { name: "EDI" }),
        b.iface("erp_edi", "erp", "edi", options),
      );
    const before = systems({ name: "ERP", properties: { lifecycle: "active" } });
    for (const target of ["element:erp", "element:erp.mm", "interface:erp_edi"] as const) {
      expect(
        changes(before, systems(change), { document: {}, describes: [{ target }] }),
        target,
      ).toEqual([`${change.name}: ${fact} ${told}`]);
    }
  });

  test("a renamed key is no change, nor is a new name of what a step uses", () => {
    const named = renamedTo(company(), {
      "element:erp.mm": "Einkauf (neu)",
      "role:einkauf.einkaeufer": "Beschaffer/in",
      "data:lieferant": "Kreditor",
    });
    expect(changes(company(), named)).toEqual([]);
    const renamed = company({ system: "element:erp.ek" }, [
      b.module("erp.ek", { name: "Materialwirtschaft" }),
    ]);
    expect(
      changes(company(), renamed, { renamed: { "element:erp.mm": "element:erp.ek" } }),
    ).toEqual([]);
    expect(changes(company(), renamed)).toEqual([
      "Bestellen: system Materialwirtschaft -> Materialwirtschaft",
    ]);
  });

  test("what stays in a list is told by the name it has now", () => {
    const more = company({ reads: ["data:lieferant", "data:bestellung"] });
    const named = renamedTo(more, { "data:lieferant": "Kreditor" });
    expect(changes(company(), named)).toEqual([
      "Bestellen: reads Kreditor -> Bestellung, Kreditor",
    ]);
  });

  test("a new order, another lane without another performer and a new drawing are none", () => {
    const sequence = SEQUENCES["process:p2p"];
    const sequences = {
      "process:p2p": { ...sequence, order: ["Task_Neu", "freigeben", "bestellen"] },
    } as StepSequences;
    const whole = [{ target: "process:p2p" }] as const;
    expect(changes(company(), company(), { describes: whole, sequences })).toEqual([]);
  });

  const without = (step: string) => {
    const model = company();
    const process = model.elements["process:p2p"];
    if (process?.kind !== "process") throw new Error("no process");
    const steps = process.steps.filter(({ id }) => id !== step);
    const elements = { ...model.elements, [process.key]: { ...process, steps } };
    return { ...model, elements } as CompanyModel;
  };

  test("a whole process: a changed, a new and a gone step", () => {
    const whole = { describes: [{ target: "process:p2p" }] } as const;
    expect(changes(company(), company({ manual: true }), whole)).toEqual([
      "Bestellen: manual none -> yes",
    ]);
    expect(changes(company(), without("bestellen"), whole)).toEqual(["Bestellen: gone"]);
    expect(changes(without("bestellen"), company(), whole)).toEqual(["Bestellen: added"]);
  });

  test("a step that is gone counts, also when the document names it no more; an unlinked one does not", () => {
    const both = [...STEP_TARGET, { target: "process:p2p", step: "freigeben" }] as const;
    expect(changes(company(), without("bestellen"))).toEqual(["Bestellen: gone"]);
    expect(changes(company(), without("bestellen"), { now: [] })).toEqual(["Bestellen: gone"]);
    expect(changes(company(), without("bestellen"), { describes: both, now: [both[1]] })).toEqual([
      "Bestellen: gone",
    ]);
    expect(changes(company(), company({ manual: true }), { now: [] })).toEqual([]);
    expect(
      changes(company(), company({ manual: true }), { describes: both, now: [both[1]] }),
    ).toEqual([]);
  });

  test("a process or a system that is gone", () => {
    const none = b.model(b.department("einkauf"));
    expect(changes(company(), none, { now: [] })).toEqual(["process:p2p gone", "Bestellen: gone"]);
    const system = { document: {}, describes: [{ target: "element:erp" }], now: [] } as const;
    expect(changes(company(), none, system)).toEqual(["element:erp gone", "ERP: gone"]);
    expect(changes(company(), company(), system)).toEqual([]);
    const empty = { describes: [{ target: "process:mahnen" }], now: [] } as const;
    expect(changes(company(), none, empty)).toEqual(["process:mahnen gone", "mahnen: gone"]);
  });

  test("a line without a basis is not compared, and one that relates to nothing never was", () => {
    const attached = [...STEP_TARGET, { target: "process:p2p", step: "freigeben" }] as const;
    expect(changes(company(), company(), { now: attached })).toEqual([]);
    expect(changes(company(), company({ manual: true }), { describes: [], now: [] })).toEqual([]);
  });
});

// ADR-0049 (update 2026-12-27): a stored record that does not know a kind must not be compared for it, or every approved text is marked as
// changed after the upgrade. Nothing in the stored facts says which kinds they know. If this fails since you added a kind, do not
// just extend the list: give the stored facts a version first, these nine for all there are, and leave the new kind out for them.
test("the kinds of facts are those every stored record knows", () => {
  expect(DOCUMENT_FACT_KINDS).toEqual([
    "name",
    "performer",
    "system",
    "reads",
    "writes",
    "via",
    "manual",
    "calls",
    "lifecycle",
  ]);
  // What such a record says of a kind it does not know: nothing, which reads as a change.
  const known = documentFacts(
    company(),
    {},
    b.document("einkauf.bestellen", { describes: STEP_TARGET }),
  );
  const older = known.map((line) => ({
    ...line,
    parts: line.parts.map((part) => ({
      ...part,
      facts: part.facts.filter(({ fact }) => fact !== "calls"),
    })),
  }));
  const [before, now] = [older[0]?.parts[0], known[0]?.parts[0]];
  if (before === undefined || now === undefined) throw new Error("the step has facts");
  expect(sameFacts(before, now)).toBe(false);
});
