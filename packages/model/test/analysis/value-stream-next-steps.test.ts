// What helps a value stream next (#727): the six checks, each rule, their order, and each goal.
import { describe, expect, test } from "vitest";
import {
  type DocumentStanding,
  type NextStepsInput,
  valueStreamNextSteps,
} from "../../src/analysis/value-stream-next-steps";
import { processesWithoutInstruction } from "../../src/analysis/work-instructions";
import type { DocumentKey, ElementKey } from "../../src/keys";
import type { CompanyModel, ModelElement } from "../../src/model";
import { document, model, module, process, role, system } from "../builders";
import { O2C, proc, withStream } from "../rules/vs/fixture";

/** Everything a person states about a process. */
const DONE = { business_owner: "Leitung Vertrieb", review_status: "approved" };
type Options = Parameters<typeof proc>[1];
/** A process at a stage of `o2c`; without more nothing is missing but its instruction. */
const at = (stage: string, id: string, options: Options = {}) =>
  proc(id, { stages: [`o2c.${stage}`], properties: DONE, ...options });
const instruction = (id: string, target = id, more: object = {}) =>
  document(`vertrieb.${id}`, {
    ...{ kind: "work_instruction", describes: [{ target: `process:${target}` }] },
    ...more,
  });
const key = (id: string) => `document:vertrieb.${id}` as DocumentKey;
const stands = (all: Record<string, DocumentStanding["state"] | "changed">) =>
  new Map(
    Object.entries(all).map(([id, state]): [DocumentKey, DocumentStanding] => [
      key(id),
      state === "changed" ? { state: "approved", changed: true } : { state, changed: false },
    ]),
  );
const NOTHING_REPORTED: ReadonlyMap<ElementKey, string> = new Map();

function next(built: CompanyModel, input: NextStepsInput = {}) {
  const found = valueStreamNextSteps(built, "valueStream:o2c", {
    reports: NOTHING_REPORTED,
    ...input,
  });
  if (found === undefined) throw new Error("no stream");
  return found;
}
/** `[rule, process or stage]` of each step, without the ids' namespaces. */
const steps = (built: CompanyModel, input: NextStepsInput = {}) =>
  next(built, input).steps.map((one) => [one.rule, (one.process ?? one.stage).split(":")[1]]);
/** The stages without a process are left out of what is compared. */
const FULL = [at("angebot", "z1"), at("versand", "z2")] as const;
const FULL_DOCUMENTS = [instruction("z1"), instruction("z2")] as const;
const full = (...more: readonly ModelElement[]) => withStream(...FULL, ...FULL_DOCUMENTS, ...more);
const FULL_STANDS = { z1: "approved", z2: "approved" } as const;
const checksOf = (built: CompanyModel, id: string, input: NextStepsInput = {}) => {
  const found = next(built, input).processes.find((one) => one.process === `process:${id}`);
  return (
    found &&
    Object.values(found.checks)
      .map((state) => ({ met: "+", open: "o", notApplicable: "/", unknown: "?" })[state])
      .join("")
  );
};

test("a value stream the model does not have", () => {
  expect(valueStreamNextSteps(withStream(), "valueStream:x")).toBeUndefined();
});

test("without a process there is a step per stage, in their order", () => {
  const found = next(withStream());
  expect(found.processes).toEqual([]);
  expect(found.emptyStages).toEqual([
    "stage:o2c.angebot",
    "stage:o2c.auftrag",
    "stage:o2c.versand",
  ]);
  expect(found.steps.map(({ rule, stage, department }) => [rule, stage, department])).toEqual([
    ["placeProcess", "stage:o2c.angebot", undefined],
    ["placeProcess", "stage:o2c.auftrag", undefined],
    ["placeProcess", "stage:o2c.versand", undefined],
  ]);
});

test("the checks in their order; a process gets its first open one", () => {
  const PLACE = { department: "vertrieb", stages: ["o2c.auftrag"] };
  const bare = process("a", PLACE);
  const drawn = process("a", { ...PLACE, bpmnFile: "a.bpmn" });
  for (const [element, checks, rule] of [
    [bare, "ooooo/", "describe"],
    [drawn, "+oooo/", "nameResponsible"],
    [
      at("auftrag", "a", { properties: { review_status: "approved" } }),
      "+o+oo/",
      "nameResponsible",
    ],
    [
      at("auftrag", "a", { properties: { business_owner: "L", review_status: "draft" } }),
      "++ooo/",
      "agree",
    ],
    [at("auftrag", "a"), "+++oo/", "writeInstruction"],
  ] as const) {
    const built = full(element);
    const input = { documents: stands(FULL_STANDS) };
    expect(checksOf(built, "a", input), rule).toBe(checks);
    expect(steps(built, input), rule).toEqual([[rule, "a"]]);
  }
  const built = full(at("auftrag", "a"), instruction("a"));
  expect(checksOf(built, "a", { documents: stands({ ...FULL_STANDS, a: "taken-over" }) })).toBe(
    "++++o+",
  );
  expect(steps(built, { documents: stands({ ...FULL_STANDS, a: "taken-over" }) })).toEqual([
    ["approveInstruction", "a"],
  ]);
});

test("with every check met there is no step, and the process is complete", () => {
  const found = next(full(at("auftrag", "a"), instruction("a")), {
    documents: stands({ ...FULL_STANDS, a: "approved" }),
  });
  expect(found.steps).toEqual([]);
  expect(found.processes.map(({ complete }) => complete)).toEqual([true, true, true]);
  expect(found.unknown).toBe(false);
});

describe("what was right and is no longer comes first", () => {
  const built = full(
    at("auftrag", "a", { properties: { ...DONE, review_status: "rework" } }),
    ...["b", "c", "d"].flatMap((id) => [at("auftrag", id), instruction(id)]),
    instruction("a"),
  );
  const documents = stands({
    ...FULL_STANDS,
    a: "approved",
    b: "changed",
    c: "approved",
    d: "taken-over",
  });

  test("a changed step, a report and rework, before anything that is open", () => {
    const reports = new Map<ElementKey, string>([[key("c"), "1 2026-12-01"]]);
    const found = next(built, { documents, reports });
    expect(found.steps.map(({ rule, process: of, document: on }) => [rule, of, on])).toEqual([
      ["rework", "process:a", undefined],
      ["instructionChanged", "process:b", key("b")],
      ["reportOpen", "process:c", key("c")],
    ]);
  });

  test("a report at the process or a step of it counts, too; one process gets one step", () => {
    const reports = new Map<ElementKey, string>([
      ["process:b", "x"],
      ["process:d", "x"],
    ]);
    expect(steps(built, { documents, reports })).toEqual([
      ["rework", "a"],
      ["instructionChanged", "b"],
      ["reportOpen", "d"],
    ]);
  });
});

test("then those with the fewest open checks, and of two alike the earlier in the flow", () => {
  const built = withStream(
    at("versand", "a", { properties: { business_owner: "L" } }),
    // The same stage: the predecessor first, whatever their keys say.
    at("auftrag", "m"),
    at("auftrag", "z", { triggers: ["m"] }),
    at("angebot", "viel", { properties: {} }),
    ...["a", "m", "z"].map((id) => instruction(id)),
  );
  const documents = stands({ a: "taken-over", m: "taken-over", z: "taken-over" });
  expect(steps(built, { documents })).toEqual([
    ["approveInstruction", "z"],
    ["approveInstruction", "m"],
    ["agree", "a"],
  ]);
  expect(next(built, { documents }).processes.map((one) => one.process)).toEqual([
    "process:viel",
    "process:z",
    "process:m",
    "process:a",
  ]);
  // A circle has a beginning all the same.
  const circle = withStream(
    at("auftrag", "b", { triggers: ["a"] }),
    at("auftrag", "a", { triggers: ["b"] }),
  );
  expect(next(circle).processes.map((one) => one.process)).toEqual(["process:a", "process:b"]);
});

test("a stage without a process comes last", () => {
  const built = withStream(at("versand", "a"), at("versand", "b", { properties: {} }));
  expect(steps(built)).toEqual([
    ["writeInstruction", "a"],
    ["nameResponsible", "b"],
    ["placeProcess", "o2c.angebot"],
  ]);
});

describe("what does not apply, and what nobody knows", () => {
  const never = (built: CompanyModel): CompanyModel => ({
    ...built,
    workInstructionWarnings: { departments: { "org:vertrieb": "never" } },
  });

  test("a department that is never told about instructions is complete without one", () => {
    const built = never(full(at("auftrag", "a")));
    expect(checksOf(built, "a")).toBe("+++///");
    expect(next(built).steps).toEqual([]);
  });

  test("an instruction in another system is not judged here; beside one that is here, that one counts", () => {
    const url = { url: "https://dms.example/a" };
    const alone = full(at("auftrag", "a"), instruction("a", "a", url));
    const documents = stands(FULL_STANDS);
    expect(checksOf(alone, "a", { documents })).toBe("++++//");
    expect(steps(alone, { documents })).toEqual([]);
    const both = full(at("auftrag", "a"), instruction("a", "a", url), instruction("a2", "a"));
    expect(checksOf(both, "a", { documents: stands({ ...FULL_STANDS, a2: "taken-over" }) })).toBe(
      "++++o+",
    );
  });

  test("unknown is neither met nor open: it makes no step and nothing complete", () => {
    const built = full(at("auftrag", "a"), instruction("a"));
    const found = next(built);
    expect(checksOf(built, "a")).toBe("++++??");
    expect([found.steps, found.unknown]).toEqual([[], true]);
    expect(found.processes.some(({ complete }) => complete)).toBe(false);
    const documents = stands({ ...FULL_STANDS, a: "approved" });
    // Only the reports are unknown.
    expect(checksOf(built, "a", { documents, reports: undefined as never })).toBe("+++++?");
    // A text that cannot be read has no standing.
    expect(checksOf(built, "a", { documents: stands(FULL_STANDS) })).toBe("++++??");
    // One that is known to be open is open, whatever the other is.
    const two = full(at("auftrag", "a"), instruction("a"), instruction("a2", "a"));
    expect(checksOf(two, "a", { documents: stands({ ...FULL_STANDS, a: "taken-over" }) })).toBe(
      "++++o?",
    );
  });

  test("with a scale of its own nobody can say which status means agreed", () => {
    const built = full(
      at("auftrag", "a", { properties: { business_owner: "L", review_status: "fertig" } }),
    );
    const own = {
      ...built,
      propertyScales: { review_status: { values: ["neu", "fertig"] } },
    } as never;
    expect(checksOf(own, "a")?.[2]).toBe("/");
  });
});

describe("why a check is not judged by itself", () => {
  const never = { departments: { "org:vertrieb": "never" } } as const;
  const url = { url: "https://dms.example/a" };
  const a = at("auftrag", "a");
  const reported = new Map<ElementKey, string>([["process:a", "x"]]);
  const REPORTS = [NOTHING_REPORTED, reported, undefined] as const;
  const standingOf = (built: CompanyModel, reports: (typeof REPORTS)[number]) => {
    const input = { documents: stands(FULL_STANDS), reports } as NextStepsInput;
    const found = next(built, input).processes.find((one) => one.process === "process:a");
    if (found === undefined) throw new Error("no process");
    return found;
  };

  test.each([
    ["elsewhere", full(a, instruction("a", "a", url)), ["instructionApproved"]],
    ["noInstruction", full(a), ["instructionApproved"]],
    [
      "notChecked",
      { ...full(a), workInstructionWarnings: never },
      ["instruction", "instructionApproved"],
    ],
  ] as const)(
    "%s, and what a reader has reported or nobody knows stands for itself",
    (reason, built, always) => {
      const of = (...checks: readonly string[]) =>
        Object.fromEntries(checks.map((c) => [c, reason]));
      const [none, open, unknown] = REPORTS.map((reports) => standingOf(built, reports));
      expect(none?.reasons).toEqual(of(...always, "stillRight"));
      expect([open?.checks.stillRight, open?.reasons]).toEqual(["open", of(...always)]);
      expect([unknown?.checks.stillRight, unknown?.reasons]).toEqual(["unknown", of(...always)]);
    },
  );

  test("words of its own for the status are a reason beside the others", () => {
    const scale = { propertyScales: { review_status: { values: ["neu", "fertig"] } } };
    const built = { ...full(a), ...scale } as never;
    expect(standingOf(built, NOTHING_REPORTED).reasons).toEqual({
      agreed: "ownStatusWords",
      instructionApproved: "noInstruction",
      stillRight: "noInstruction",
    });
  });

  test("a text that is here has no reason, whatever its state", () => {
    const built = full(a, instruction("a"), instruction("a2", "a", url));
    for (const state of ["approved", "taken-over", "proposed", "changed"] as const)
      for (const reports of REPORTS) {
        const documents = stands({ ...FULL_STANDS, a: state });
        const found = next(built, { documents, reports } as NextStepsInput).processes;
        expect(found.map(({ reasons }) => reasons)).toEqual([{}, {}, {}]);
      }
  });

  test("what does not apply always says why", () => {
    for (const built of [full(a), full(a, instruction("a", "a", url)), full(a, instruction("a"))])
      for (const warnings of [undefined, never])
        for (const reports of REPORTS) {
          const model = { ...built, ...(warnings && { workInstructionWarnings: warnings }) };
          const { checks, reasons } = standingOf(model, reports);
          for (const [check, state] of Object.entries(checks))
            if (state === "notApplicable") expect(reasons).toHaveProperty(check);
            else if (check in reasons)
              expect([check, state]).toEqual(["instructionApproved", "open"]);
        }
  });
});

test("a called process brings its instruction, and its department approves it", () => {
  const built = full(
    at("auftrag", "a", { calls: "b" }),
    proc("b", { department: "einkauf" }),
    document("einkauf.b", { kind: "work_instruction", describes: [{ target: "process:b" }] }),
  );
  const documents = new Map([
    ...stands(FULL_STANDS),
    ["document:einkauf.b" as DocumentKey, { state: "proposed", changed: false } as const],
  ]);
  const [step] = next(built, { documents }).steps;
  expect(step).toMatchObject({
    ...{ rule: "approveInstruction", process: "process:a", document: "document:einkauf.b" },
    ...{ department: "org:einkauf", proposed: true },
  });
});

test("one text for three processes is one thing to do", () => {
  const describes = ["a", "b", "c"].map((id) => ({ target: `process:${id}` }));
  const built = full(
    ...["a", "b", "c"].map((id) => at("auftrag", id)),
    instruction("alle", "a", { describes }),
  );
  const input = { documents: stands({ ...FULL_STANDS, alle: "taken-over" }) };
  const found = next(built, input);
  expect(found.steps.map(({ process: of, document: on }) => [of, on])).toEqual([
    ["process:a", key("alle")],
  ]);
  const aside = next(built, { ...input, putAside: new Set(found.marks) });
  expect([aside.steps, aside.putAside]).toEqual([[], 1]);
});

test("what a reader has reported counts also where nobody judges the instruction", () => {
  const elsewhere = full(
    at("auftrag", "a"),
    instruction("a", "a", { url: "https://dms.example/a" }),
  );
  const never = {
    ...full(at("auftrag", "a")),
    workInstructionWarnings: { departments: { "org:vertrieb": "never" } },
  } as CompanyModel;
  const documents = stands(FULL_STANDS);
  const reports = new Map<ElementKey, string>([["process:a", "1"]]);
  for (const built of [elsewhere, never]) {
    expect(
      next(built, { documents, reports }).processes.some(
        ({ process: of, complete }) => of === "process:a" && complete,
      ),
    ).toBe(false);
    expect(steps(built, { documents, reports })).toEqual([["reportOpen", "a"]]);
    // Nobody knows whether something was reported: not the same as nothing.
    expect(checksOf(built, "a", { documents, reports: undefined as never })?.at(-1)).toBe("?");
    expect(next(built, { documents, reports: undefined as never }).unknown).toBe(true);
    expect(checksOf(built, "a", { documents, reports: new Map() })?.at(-1)).toBe("/");
  }
});

test("whether a process has an instruction is what `processesWithoutInstruction` says", () => {
  const built = full(
    at("auftrag", "a"),
    at("auftrag", "b", { calls: "c" }),
    proc("c"),
    at("auftrag", "d"),
    instruction("c"),
    instruction("d", "d", { kind: "test_case" }),
  );
  const open = next(built).processes.filter(({ checks }) => checks.instruction === "open");
  expect(open.map(({ process: of }) => of)).toEqual(
    processesWithoutInstruction(built).map(({ process: of }) => of),
  );
  expect(open.map(({ process: of }) => of)).toEqual(["process:a", "process:d"]);
});

test("an archived process and a test case count for nothing", () => {
  const built = full(
    at("auftrag", "a"),
    at("auftrag", "alt", { properties: { lifecycle: "end_of_life" } }),
    instruction("t", "a", { kind: "test_case" }),
  );
  const documents = stands({ ...FULL_STANDS, t: "approved" });
  expect(steps(built, { documents })).toEqual([["writeInstruction", "a"]]);
});

describe("a goal changes only the order within a rule", () => {
  const built = model(
    ...O2C,
    system("erp"),
    module("erp.lager"),
    system("crm"),
    role("vertrieb.eine", { count: 1 }),
    role("vertrieb.viele", { count: 9 }),
    role("vertrieb.offen"),
    process("a", {
      department: "vertrieb",
      stages: ["o2c.angebot"],
      properties: DONE,
      steps: [{ id: "s", name: "S", system: "crm", role: "role:vertrieb.viele" }],
    }),
    process("b", {
      department: "vertrieb",
      stages: ["o2c.auftrag"],
      properties: DONE,
      steps: [{ id: "s", name: "S", system: "erp.lager", role: "role:vertrieb.offen" }],
    }),
    process("c", {
      department: "vertrieb",
      stages: ["o2c.versand"],
      properties: { business_owner: "L" },
      steps: [{ id: "s", name: "S", system: "erp", role: "role:vertrieb.eine" }],
    }),
    process("d", {
      department: "vertrieb",
      stages: ["o2c.versand"],
      properties: { ...DONE, review_status: "rework" },
      steps: [{ id: "s", name: "S", system: "crm" }],
    }),
  );

  test("in general: rework, then the fewest open checks along the flow", () => {
    expect(steps(built)).toEqual([
      ["rework", "d"],
      ["writeInstruction", "a"],
      ["writeInstruction", "b"],
    ]);
    expect(next(built).steps.every(({ goal }) => goal === undefined)).toBe(true);
  });

  test("a system that is replaced: processes with a step in it or its modules", () => {
    const found = next(built, { goal: { goal: "system", system: "element:erp" } });
    expect(found.steps.map(({ process: of, goal }) => [of, goal])).toEqual([
      ["process:d", undefined],
      ["process:b", "element:erp"],
      ["process:c", "element:erp"],
    ]);
    // A module stands for its system.
    const lager = next(built, { goal: { goal: "system", system: "element:erp.lager" } });
    expect(lager.steps).toEqual(found.steps);
  });

  test("knowledge with single people: a role of one; roles that do not say are named, never guessed", () => {
    const found = next(built, { goal: { goal: "people" } });
    expect(found.steps.map(({ process: of, goal }) => [of, goal])).toEqual([
      ["process:d", undefined],
      ["process:c", "role:vertrieb.eine"],
      ["process:a", undefined],
    ]);
    expect(found.rolesWithoutCount).toEqual(["role:vertrieb.offen"]);
    expect(next(built).rolesWithoutCount).toEqual([]);
  });

  test("a role that is only drawn as a lane counts as well", () => {
    const drawn = model(
      ...O2C,
      role("vertrieb.eine", { count: 1 }),
      process("p", {
        department: "vertrieb",
        stages: ["o2c.angebot"],
        bpmnFile: "p.bpmn",
        lanes: [{ id: "L", role: "role:vertrieb.eine" }],
      }),
    );
    const stepSequences = { "process:p": { steps: ["t"], lanes: { t: "L" } } } as never;
    const [step] = next(drawn, { goal: { goal: "people" }, stepSequences }).steps;
    expect(step?.goal).toBe("role:vertrieb.eine");
  });
});

describe("putting a step aside", () => {
  const built = full(...["a", "b", "c", "d"].map((id) => at("auftrag", id)));
  const documents = stands(FULL_STANDS);

  test("the next one takes its place, and how many are aside is said", () => {
    const [first] = next(built, { documents }).steps;
    const found = next(built, { documents, putAside: new Set([first?.mark ?? "", "of long ago"]) });
    expect(found.steps.map(({ process: of }) => of)).toEqual([
      "process:b",
      "process:c",
      "process:d",
    ]);
    expect(found.putAside).toBe(1);
  });

  test("it comes back when what it rests on changes", () => {
    const text = full(at("auftrag", "a"), instruction("a", "a", { content: "eins" }));
    const other = full(at("auftrag", "a"), instruction("a", "a", { content: "zwei" }));
    const open = { documents: stands({ ...FULL_STANDS, a: "taken-over" }) };
    const putAside = new Set(next(text, open).steps.map(({ mark }) => mark));
    expect(next(text, { ...open, putAside }).steps).toEqual([]);
    expect(next(other, { ...open, putAside }).steps).toHaveLength(1);
    expect(
      next(text, { documents: stands({ ...FULL_STANDS, a: "changed" }), putAside }).steps,
    ).toHaveLength(1);
    const reported = (mark: string) => ({
      documents: stands({ ...FULL_STANDS, a: "approved" }),
      reports: new Map<ElementKey, string>([[key("a"), mark]]),
    });
    const aside = new Set(next(text, reported("1")).steps.map(({ mark }) => mark));
    expect(next(text, { ...reported("1"), putAside: aside }).steps).toEqual([]);
    expect(next(text, { ...reported("2"), putAside: aside }).steps).toHaveLength(1);
  });

  test("a step about a process comes back when the process is another one, and all marks are told", () => {
    const one = full(at("auftrag", "a"));
    const [step] = next(one, { documents }).steps;
    const putAside = new Set([step?.mark ?? ""]);
    expect(next(one, { documents, putAside }).marks).toEqual([...putAside]);
    for (const other of [
      full(at("auftrag", "a", { name: "Anders" })),
      full(at("auftrag", "a", { reads: [], calls: "z1" })),
      full(at("auftrag", "a", { properties: { ...DONE, business_owner: "Andere Leitung" } })),
    ])
      expect(next(other, { documents, putAside }).putAside).toBe(0);
    // No names in what a browser keeps.
    expect(step?.mark).toMatch(/^writeInstruction process:a \w+$/);
  });

  test("a changed step that was put aside comes back when another one changes", () => {
    const changed = { documents: stands({ ...FULL_STANDS, a: "changed" }) };
    const built = full(at("auftrag", "a"), instruction("a"));
    const putAside = new Set(next(built, changed).marks);
    expect(next(built, { ...changed, putAside }).steps).toEqual([]);
    const other = full(
      process("a", {
        department: "vertrieb",
        stages: ["o2c.auftrag"],
        properties: DONE,
        steps: [{ id: "neu", name: "Neu" }],
      }),
      instruction("a"),
    );
    expect(next(other, { ...changed, putAside }).steps).toHaveLength(1);
  });

  test("the same input gives the same answer, whatever the order of the declarations", () => {
    const turned = withStream(
      ...["d", "c", "b", "a"].map((id) => at("auftrag", id)),
      ...[...FULL_DOCUMENTS].reverse(),
      ...[...FULL].reverse(),
    );
    expect(next(turned, { documents })).toEqual(next(built, { documents }));
  });
});
