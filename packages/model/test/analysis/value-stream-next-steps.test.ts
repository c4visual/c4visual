// What helps a value stream next (#727, #826): the six checks, each rule, their order, what is one step, and what is only missing.
import { describe, expect, test } from "vitest";
import {
  type DocumentStanding,
  type NextStepsInput,
  type OpenReports,
  valueStreamNextSteps,
} from "../../src/analysis/value-stream-next-steps";
import { processesWithoutInstruction } from "../../src/analysis/work-instructions";
import type { DocumentKey, ElementKey } from "../../src/keys";
import type { CompanyModel, ModelElement } from "../../src/model";
import { pr003 } from "../../src/rules/pr/pr-003";
import {
  document,
  group,
  iface,
  masterData,
  model,
  module,
  process,
  system,
  transactionData,
} from "../builders";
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
/** One report. */
const ONE: readonly OpenReports[] = [{ count: 1, latest: "2026-12-01" }];
const NOTHING_REPORTED: ReadonlyMap<ElementKey, readonly OpenReports[]> = new Map();

function next(built: CompanyModel, input: NextStepsInput = {}) {
  const found = valueStreamNextSteps(built, "valueStream:o2c", {
    reports: NOTHING_REPORTED,
    ...input,
  });
  if (found === undefined) throw new Error("no stream");
  return found;
}
/** What is kept of whoever puts all of it aside. */
const marksOf = ({ steps, more }: ReturnType<typeof next>) =>
  [...steps, ...more].flatMap(({ marks }) => marks);
/** `[rule, processes or stages]` of each step, without the ids' namespaces. */
const steps = (built: CompanyModel, input: NextStepsInput = {}) =>
  next(built, input).steps.map(({ rule, places }) => [
    rule,
    ...places.map((one) => (one.process ?? one.stage).split(":")[1]),
  ]);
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

test("without a process there is one step for all stages, in their order", () => {
  const found = next(withStream());
  expect(found.processes).toEqual([]);
  const stages = ["stage:o2c.angebot", "stage:o2c.auftrag", "stage:o2c.versand"];
  expect(found.emptyStages).toEqual(stages);
  expect(found.steps).toEqual([
    {
      rule: "placeProcess",
      places: stages.map((stage) => ({ stage })),
      ways: [],
      besides: [],
      marks: stages.map((stage) => `placeProcess ${stage}`),
    },
  ]);
});

test("an entry that is missing is counted and never a step", () => {
  const PLACE = { department: "vertrieb", stages: ["o2c.auftrag"] };
  const NONE = { described: 0, responsible: 0, agreed: 0, instructionApproved: 0 };
  for (const [element, checks, missing] of [
    [process("a", PLACE), "ooo", { described: 1, responsible: 1, agreed: 1 }],
    [process("a", { ...PLACE, bpmnFile: "a.bpmn" }), "+oo", { responsible: 1, agreed: 1 }],
    [at("auftrag", "a", { properties: { review_status: "approved" } }), "+o+", { responsible: 1 }],
    [
      at("auftrag", "a", { properties: { business_owner: "L", review_status: "draft" } }),
      "++o",
      { agreed: 1 },
    ],
    [at("auftrag", "a"), "+++", {}],
  ] as const) {
    const built = full(element, instruction("a"));
    const input = { documents: stands({ ...FULL_STANDS, a: "approved" }) };
    expect(checksOf(built, "a", input)).toBe(`${checks}+++`);
    expect(next(built, input)).toMatchObject({ steps: [], missing: { ...NONE, ...missing } });
  }
  const built = full(at("auftrag", "a"), instruction("a"));
  for (const state of ["taken-over", "proposed"] as const) {
    const input = { documents: stands({ ...FULL_STANDS, a: state }) };
    expect(checksOf(built, "a", input)).toBe("++++o+");
    expect(next(built, input)).toMatchObject({
      ...{ steps: [], missing: { ...NONE, instructionApproved: 1 } },
    });
  }
  // Without an instruction there is nothing to approve: that is the missing instruction, said once.
  expect(next(full(at("auftrag", "a"))).missing).toEqual(NONE);
});

test("with every check met there is no step, nothing is missing, and the process is complete", () => {
  const found = next(full(at("auftrag", "a"), instruction("a")), {
    documents: stands({ ...FULL_STANDS, a: "approved" }),
  });
  expect(found.steps).toEqual([]);
  expect(found.processes.map(({ complete }) => complete)).toEqual([true, true, true]);
  expect(found.unknown).toBe(false);
  expect(Object.values(found.missing)).toEqual([0, 0, 0, 0]);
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

  test("a changed step, a report and rework, in this order, and rework is not counted as missing", () => {
    const reports = new Map<ElementKey, readonly OpenReports[]>([[key("c"), ONE]]);
    const found = next(built, { documents, reports });
    const at = { stage: "stage:o2c.auftrag", department: "org:vertrieb" };
    expect(found.steps.map(({ rule, places }) => [rule, places])).toEqual([
      ["instructionChanged", [{ process: "process:b", document: key("b"), ...at }]],
      ["reportOpen", [{ process: "process:c", document: key("c"), ...at }]],
      ["rework", [{ process: "process:a", ...at }]],
    ]);
    expect(found.missing).toMatchObject({ agreed: 0, instructionApproved: 1 });
  });

  test("a report at the process or a step of it counts, too; the same for several is one step", () => {
    const reports = new Map<ElementKey, readonly OpenReports[]>([
      ["process:b", ONE],
      ["process:c", ONE],
      ["process:d", ONE],
    ]);
    // `b` is among them, also beside its changed instruction: whoever reads that does not know of the report.
    expect(steps(built, { documents, reports })).toEqual([
      ["instructionChanged", "b"],
      ["reportOpen", "b", "c", "d"],
      ["rework", "a"],
    ]);
  });
});

test("a process to be reworked is a step also where its instruction is wrong", () => {
  const built = full(
    at("auftrag", "a", { properties: { ...DONE, review_status: "rework" } }),
    instruction("a"),
  );
  const documents = stands({ ...FULL_STANDS, a: "approved" });
  const reports = new Map<ElementKey, readonly OpenReports[]>([["process:a", ONE]]);
  expect(steps(built, { documents, reports })).toEqual([
    ["reportOpen", "a"],
    ["rework", "a"],
  ]);
});

describe("what the model knows about the work", () => {
  const SYSTEMS = [
    ...[...O2C, system("shop"), system("erp"), module("erp.verkauf"), system("wms")],
    system("vertrieb.liste", { local: true, name: "Liste.xlsx" }),
    ...[transactionData("auftrag", { origin: "shop" }), transactionData("lieferschein")],
    masterData("kunde", { leading: "erp", consumers: ["wms"] }),
  ] as const;
  type Step = NonNullable<Parameters<typeof process>[1]["steps"]>[number];
  const work = (id: string, stage: string, ...all: readonly Step[]) =>
    process(id, {
      ...{ department: "vertrieb", stages: [`o2c.${stage}`], properties: DONE },
      steps: all.map((step) => ({ name: step.id, ...step })),
    });
  /** Every stage has a process with an instruction, so that only the work itself is a step. */
  const worked = (...items: readonly ModelElement[]) =>
    model(
      ...SYSTEMS,
      ...items,
      ...FULL,
      at("auftrag", "z3"),
      document("vertrieb.alle", {
        kind: "work_instruction",
        url: "https://dms.example/a",
        describes: ["z1", "z2", "z3", "p", "q", "r"].map((id) => ({ target: `process:${id}` })),
      }),
    );
  const sells = { id: "bestellen", system: "shop", writes: ["auftrag"] };
  const types = { id: "erfassen", system: "erp.verkauf", reads: ["auftrag"] };

  test("data handed over by hand: the place, the way, and the same as C4V-PR-003", () => {
    const built = worked(work("p", "auftrag", sells, types));
    const { steps: found, missing } = next(built);
    expect(found).toEqual([
      {
        rule: "handover",
        places: [
          {
            ...{ process: "process:p", stage: "stage:o2c.auftrag", step: "erfassen" },
            department: "org:vertrieb",
          },
        ],
        ways: [{ from: "element:shop", data: "data:auftrag", to: "element:erp" }],
        besides: [],
        marks: [expect.stringMatching(/^handover process:p erfassen element:shop .* \w+$/)],
      },
    ]);
    expect(Object.values(missing)).toEqual([0, 0, 0, 0]);
    expect(pr003.check(built).map(({ params }) => [params.toStep, params.data])).toEqual([
      ["erfassen", "data:auftrag"],
    ]);
    // An interface that does it ends it; one by hand only says so.
    const carried = (protocol: "rest" | "manual") =>
      worked(
        work("p", "auftrag", sells, types),
        iface("shop_erp", "shop", "erp", { protocol, carries: ["auftrag"] }),
      );
    expect(steps(carried("rest"))).toEqual([]);
    expect(steps(carried("manual"))).toEqual([["handover", "p"]]);
  });

  test("between the same two systems it is one step, whatever the data and the process", () => {
    const built = worked(
      work("p", "angebot", sells, types),
      work(
        "q",
        "versand",
        { id: "a", system: "shop", writes: ["auftrag", "lieferschein"] },
        { id: "b", system: "erp", reads: ["auftrag", "lieferschein"] },
      ),
      work(
        "r",
        "versand",
        { id: "a", system: "erp", writes: ["auftrag"] },
        { ...sells, reads: ["auftrag"], writes: [] },
      ),
    );
    const found = next(built).steps;
    expect(found.map(({ places, ways }) => [places.map((one) => one.step), ways.length])).toEqual([
      [["erfassen", "b"], 2],
      [["bestellen"], 1],
    ]);
    expect(found[0]?.marks).toHaveLength(3);
  });

  test("what one of the two systems never gets is one more sentence there, said once", () => {
    const part = masterData("teil", { leading: "erp", consumers: ["shop"] });
    const besides = (...items: readonly ModelElement[]) =>
      next(worked(part, ...items)).steps.map((one) => [one.rule, one.besides]);
    const packs = { id: "packen", system: "wms", reads: ["auftrag"] };
    expect(besides(work("p", "auftrag", sells, types), work("q", "versand", sells, packs))).toEqual(
      [
        ["handover", [{ data: "data:teil", to: "element:shop" }]],
        ["handover", [{ data: "data:kunde", to: "element:wms" }]],
      ],
    );
    // A step that needs it there is a problem of its own, which says it.
    const needs = work("r", "auftrag", { id: "lesen", system: "shop", reads: ["teil"] });
    expect(besides(work("p", "auftrag", sells, types), needs)).toEqual([
      ["handover", []],
      ["undelivered", []],
    ]);
    // It moves to an earlier handover that comes; one that was put aside does not come back for that.
    const late = work("q", "versand", sells, packs);
    const putAside = new Set(marksOf(next(worked(late))));
    const both = worked(late, work("p", "angebot", { ...sells, id: "x" }, { ...packs, id: "y" }));
    expect(next(worked(late)).steps[0]?.besides).toHaveLength(1);
    expect(next(both, { putAside }).steps.map(({ places }) => places)).toEqual([
      [expect.objectContaining({ process: "process:p" })],
    ]);
  });

  describe("what goes missing beside a handover that was put aside (#983)", () => {
    const parts = ["teil", "preis"].map((id) =>
      masterData(id, { leading: "erp", consumers: ["shop"] }),
    );
    const [teil, preis] = parts as [ModelElement, ModelElement];
    const byHand = work("p", "auftrag", sells, types);
    /** What is shown of `now` to whoever has put aside all of `before`. */
    const after = (before: readonly ModelElement[], now: readonly ModelElement[]) =>
      next(worked(...now), { putAside: new Set(marksOf(next(worked(...before)))) }).steps.map(
        ({ rule, besides }) => [rule, ...besides.map(({ data }) => data)],
      );

    test("more of it brings the step back, also in place of another one; less of it does not", () => {
      expect(after([byHand], [byHand, teil])).toEqual([["handover", "data:teil"]]);
      expect(after([byHand, teil], [byHand, teil, preis])).toEqual([
        ["handover", "data:preis", "data:teil"],
      ]);
      expect(after([byHand, teil], [byHand, preis])).toEqual([["handover", "data:preis"]]);
      expect(after([byHand, teil], [byHand, teil])).toEqual([]);
      expect(after([byHand, teil, preis], [byHand, teil])).toEqual([]);
      expect(after([byHand, teil], [byHand])).toEqual([]);
    });

    test("it is known wherever it is said: a handover that comes or goes before it changes nothing", () => {
      const earlier = work("q", "angebot", { ...sells, id: "x" }, { ...types, id: "y" });
      expect(after([byHand, teil, earlier], [byHand, teil])).toEqual([]);
      const one = next(worked(byHand, teil, earlier), {
        putAside: new Set(marksOf(next(worked(byHand, teil)))),
      }).steps;
      expect(one.map(({ places }) => places.map(({ process }) => process))).toEqual([
        ["process:q"],
      ]);
      expect(after([byHand, teil, earlier], [byHand, teil, preis, earlier])).toEqual([
        ["handover", "data:preis", "data:teil"],
      ]);
    });

    test("said by a step of its own for a while, it is known still; once it has arrived, it is new", () => {
      const needs = work("r", "auftrag", { id: "lesen", system: "shop", reads: ["teil"] });
      const seen = (items: readonly ModelElement[], putAside: readonly string[]) =>
        next(worked(...items), { putAside: new Set(putAside) }).kept;
      const aside = marksOf(next(worked(byHand, teil)));
      const kept = seen([byHand, teil, needs], aside);
      expect(kept).toEqual(aside);
      const putAside = new Set(kept);
      expect(next(worked(byHand, teil, needs), { putAside }).steps.map(({ rule }) => rule)).toEqual(
        ["undelivered"],
      );
      expect(next(worked(byHand, teil), { putAside }).steps).toEqual([]);
      const arrived = new Set(seen([byHand], aside));
      expect(next(worked(byHand, teil), { putAside: arrived }).steps).toHaveLength(1);
    });

    test("put aside with 0.6.5, the step stays so without missing data, else it comes back once", () => {
      const old = (...items: readonly ModelElement[]) =>
        marksOf(next(worked(...items))).filter((mark) => !mark.startsWith("besides "));
      const shown = (items: readonly ModelElement[], putAside: readonly string[]) =>
        next(worked(...items), { putAside: new Set(putAside) }).steps;
      expect(shown([byHand], old(byHand))).toEqual([]);
      const [again] = shown([byHand, teil], old(byHand, teil));
      expect(again?.besides).toHaveLength(1);
      expect(shown([byHand, teil], again?.marks ?? [])).toEqual([]);
    });
  });

  test("a local tool waits for its review; by hand into and out of it is one step and tells it", () => {
    const used = worked(work("p", "auftrag", { id: "fuehren", system: "vertrieb.liste" }));
    expect(next(used).steps).toMatchObject([
      {
        rule: "localTool",
        places: [{ process: "process:p", step: "fuehren", tool: "element:vertrieb.liste" }],
      },
    ]);
    const carried = worked(
      work(
        "p",
        "auftrag",
        sells,
        { id: "liste", system: "vertrieb.liste", reads: ["auftrag"], writes: ["lieferschein"] },
        { id: "buchen", system: "erp", reads: ["lieferschein"] },
      ),
      work("q", "versand", { id: "schauen", system: "vertrieb.liste" }),
    );
    expect(next(carried).steps).toMatchObject([
      {
        rule: "handover",
        tool: "element:vertrieb.liste",
        places: [{ step: "liste" }, { step: "buchen" }],
        ways: [
          { from: "element:shop", to: "element:vertrieb.liste" },
          { from: "element:vertrieb.liste", to: "element:erp" },
        ],
      },
    ]);
  });

  test("data that is needed in a system and that nothing brings there", () => {
    // Transaction data (C4V-PR-005), and master data a named user never gets (C4V-MD-003).
    const reads = { id: "lesen", system: "wms", reads: ["auftrag", "kunde"] };
    expect(next(worked(work("p", "auftrag", reads))).steps).toMatchObject([
      {
        rule: "undelivered",
        places: [{ process: "process:p", step: "lesen" }],
        ways: [
          { from: "element:shop", data: "data:auftrag", to: "element:wms" },
          { from: "element:erp", data: "data:kunde", to: "element:wms" },
        ],
      },
    ]);
    // Named as a user, but no step on this value stream needs it there.
    expect(steps(worked(work("p", "auftrag", { id: "packen", system: "wms" })))).toEqual([]);
    // It gets there and is only not named as a user: an entry is missing, not the data.
    const received = worked(
      work("p", "auftrag", { id: "lesen", system: "shop", reads: ["kunde"] }),
      iface("erp_shop", "erp", "shop", { protocol: "rest", carries: ["kunde"] }),
    );
    expect(steps(received)).toEqual([]);
    // With two leading systems nobody can say where it comes from.
    const groups = worked(
      ...[group("teil.a", { leading: "erp" }), group("teil.b", { leading: "shop" })],
      masterData("teil"),
      work("p", "auftrag", { id: "lesen", system: "wms", reads: ["teil"] }),
    );
    expect(next(groups).steps[0]?.ways).toEqual([{ data: "data:teil", to: "element:wms" }]);
  });

  test("nothing is called undelivered that is entered there, or of which nobody has said where it is kept", () => {
    const reads = { id: "lesen", system: "wms", reads: ["auftrag"] };
    const enters = { id: "tippen", system: "wms", writes: ["auftrag"] };
    // By another process, also one that is not on this value stream; not by an archived one.
    expect(steps(worked(work("p", "auftrag", reads), work("q", "angebot", enters)))).toEqual([]);
    const elsewhere = (properties: Record<string, string>) =>
      worked(
        work("p", "auftrag", reads),
        process("fern", { department: "vertrieb", properties, steps: [enters] }),
      );
    expect(steps(elsewhere({}))).toEqual([]);
    expect(steps(elsewhere({ lifecycle: "end_of_life" }))).toEqual([["undelivered", "p"]]);
    // Without an origin it may well come into being right there.
    const nowhere = worked(
      ...[transactionData("notiz"), masterData("farbe")],
      work("p", "auftrag", { id: "lesen", system: "wms", reads: ["notiz", "farbe"] }),
    );
    expect(steps(nowhere)).toEqual([]);
  });

  test("of master data that arrives in part, the part that is missing is named", () => {
    const built = worked(
      masterData("teil"),
      ...["stamm", "preise"].map((id) =>
        group(`teil.${id}`, { leading: "erp", consumers: ["wms"] }),
      ),
      iface("erp_wms", "erp", "wms", { protocol: "rest", carries: ["teil.stamm"] }),
      work("p", "auftrag", { id: "lesen", system: "wms", reads: ["teil"] }),
    );
    expect(next(built).steps.map(({ rule, ways }) => [rule, ways])).toEqual([
      ["undelivered", [{ from: "element:erp", data: "data:teil.preise", to: "element:wms" }]],
    ]);
  });

  describe("master data of two parts, of which one arrives (#907)", () => {
    const PARTS = [
      masterData("teil"),
      ...["stamm", "preise"].map((id) =>
        group(`teil.${id}`, { leading: "erp", consumers: ["wms"] }),
      ),
      iface("erp_wms", "erp", "wms", { protocol: "rest", carries: ["teil.stamm"] }),
    ];
    const reads = (...data: readonly string[]) =>
      work("p", "auftrag", { id: "lesen", system: "wms", reads: data });
    /** A process elsewhere that enters `writes` in `system`. */
    const enters = (
      writes: readonly string[],
      { system: at = "wms", ...properties }: Record<string, string> = {},
    ) =>
      process("fern", {
        ...{ department: "vertrieb", properties },
        steps: [{ id: "tippen", system: at, writes }],
      });
    const named = (...items: readonly ModelElement[]) =>
      next(worked(...PARTS, ...items)).steps.map(({ rule, ways, besides }) => [
        rule,
        ways.map(({ data }) => data),
        // `kunde` of the systems above never gets to `wms` either.
        besides.flatMap(({ data }) => (data === "data:kunde" ? [] : [data])),
      ]);
    const PRICES = [["undelivered", ["data:teil.preise"], []]];

    test.each([
      ["nothing", [], PRICES],
      ["the part that arrives anyway", ["teil.stamm"], PRICES],
      ["the missing part", ["teil.preise"], []],
      ["the whole object", ["teil"], []],
    ])("the missing one is named unless it is entered there: %s", (_, writes, expected) => {
      expect(named(reads("teil"), enters(writes))).toEqual(expected);
      expect(named(reads("teil.preise"), enters(writes))).toEqual(expected);
      expect(named(reads("teil.stamm"), enters(writes))).toEqual([]);
    });

    test("only what is entered in the same system counts, and not by an archived process", () => {
      expect(named(reads("teil"), enters(["teil"], { system: "shop" }))).toEqual(PRICES);
      expect(named(reads("teil"), enters(["teil"], { lifecycle: "end_of_life" }))).toEqual(PRICES);
    });

    test("where no single part is known to be missing, any part that is entered there answers the object", () => {
      const farbe = [
        ...[masterData("farbe"), group("farbe.a", { leading: "erp" })],
        group("farbe.b", { leading: "erp" }),
      ];
      expect(named(...farbe, reads("farbe"))).toEqual([["undelivered", ["data:farbe"], []]]);
      expect(named(...farbe, reads("farbe"), enters(["farbe.a"]))).toEqual([]);
      // One that is read by itself is not answered by the other.
      expect(named(...farbe, reads("farbe.b"), enters(["farbe.a"]))).toEqual([
        ["undelivered", ["data:farbe.b"], []],
      ]);
    });

    test("whoever reads one part needs that one, also where the system is a user of the whole object", () => {
      const ofObject = [
        masterData("ware", { consumers: ["wms"] }),
        ...["a", "b"].map((id) => group(`ware.${id}`, { leading: "erp" })),
      ];
      const WARE = [["undelivered", ["data:ware"], []]];
      expect(named(...ofObject, reads("ware.b"))).toEqual(WARE);
      expect(named(...ofObject, reads("ware.b"), enters(["ware.a"]))).toEqual(WARE);
      expect(named(...ofObject, reads("ware.b"), enters(["ware.b"]))).toEqual([]);
      expect(named(...ofObject, reads("ware"), enters(["ware.a"]))).toEqual([]);
    });

    test("of a whole object that is written, only the part that is read is carried over", () => {
      const carried = (read: string, ...writes: readonly (readonly string[])[]) =>
        named(
          system("crm"),
          work(
            "p",
            "auftrag",
            ...writes.map((all, at) => ({ id: `pflegen${at}`, system: "crm", writes: all })),
            { id: "lesen", system: "wms", reads: [read] },
          ),
        );
      expect(carried("teil.stamm", ["teil"])).toEqual([
        ["handover", ["data:teil.stamm"], ["data:teil.preise"]],
      ]);
      // Both are written where the object comes from, in one step or in two.
      expect(carried("teil", ["teil.preise"], ["teil.stamm"])).toEqual([
        ["handover", ["data:teil"], []],
      ]);
    });

    test("one part carried over by hand does not hide that the other never arrives", () => {
      const carried = (writes: string) =>
        work(
          "p",
          "auftrag",
          { id: "pflegen", system: "crm", writes: [writes] },
          { id: "lesen", system: "wms", reads: ["teil"] },
        );
      const byHand = (writes: string, ...more: readonly ModelElement[]) =>
        named(system("crm"), carried(writes), ...more);
      expect(byHand("teil.stamm")).toEqual([["handover", ["data:teil"], ["data:teil.preise"]]]);
      expect(byHand("teil.preise")).toEqual([["handover", ["data:teil"], []]]);
      expect(byHand("teil")).toEqual([["handover", ["data:teil"], []]]);
      // Entered there: nothing is missing, beside a handover as little as by itself.
      expect(byHand("teil.stamm", enters(["teil.preise"]))).toEqual([
        ["handover", ["data:teil"], []],
      ]);
    });
  });

  describe("a whole object and its parts, of which nothing arrives (#923)", () => {
    /** `wms` is a user of the object and of `parts`; `b` is led by `leads`. */
    const wares = (parts: readonly string[], leads = "erp") => [
      masterData("ware", { consumers: ["wms"] }),
      ...["a", "b"].map((id) =>
        group(`ware.${id}`, {
          leading: id === "b" ? leads : "erp",
          consumers: parts.includes(id) ? ["wms"] : [],
        }),
      ),
    ];
    const read = (...all: readonly string[]) =>
      work("p", "auftrag", ...all.map((data) => ({ id: data, system: "wms", reads: [data] })));
    const only = (...items: readonly ModelElement[]) => {
      const { steps: found } = next(worked(...items));
      expect(found).toHaveLength(1);
      return found[0];
    };
    const waysOf = (...items: readonly ModelElement[]) =>
      only(...items)?.ways.map(({ from, data }) => [data, from]);

    test("are named once, as the object, whichever of them the steps read", () => {
      const WHOLE = [["data:ware", "element:erp"]];
      for (const all of [["ware"], ["ware.a", "ware.b"], ["ware.b", "ware"]])
        expect(waysOf(...wares(["a", "b"]), read(...all)), all.join()).toEqual(WHOLE);
      expect(waysOf(...wares(["a"]), read("ware"))).toEqual(WHOLE);
      // Each place stays, and with it what somebody has put aside.
      const step = only(...wares(["a", "b"]), read("ware.a", "ware.b"));
      expect(step?.places.map((one) => one.step)).toEqual(["ware.a", "ware.b"]);
      expect(step?.marks).toHaveLength(4);
    });

    test("a part that is read alone is named, for another one may be there", () => {
      const A = [["data:ware.a", "element:erp"]];
      const enters = (...writes: readonly string[]) =>
        work("q", "angebot", { id: "tippen", system: "wms", writes });
      expect(waysOf(...wares(["a", "b"]), read("ware.a"))).toEqual(A);
      expect(waysOf(...wares(["a", "b"]), read("ware.a"), enters("ware.b"))).toEqual(A);
      expect(waysOf(...wares(["a", "b"]), read("ware.a", "ware"), enters("ware.b"))).toEqual(A);
      expect(waysOf(...wares(["a", "b"], "shop"), read("ware.a"))).toEqual(A);
      // The object stands for `b`, of which nobody has said that it is used there. With that every part is missing …
      const both = [...wares(["a"]), read("ware.a", "ware.b")];
      expect(waysOf(...both)).toEqual([["data:ware", "element:erp"]]);
      // … but not when there is a third one: then neither says everything.
      expect(waysOf(...both, group("ware.c", { leading: "erp" }))).toEqual([
        ["data:ware", "element:erp"],
        ["data:ware.a", "element:erp"],
      ]);
    });

    test("are named by their parts when these come from different systems", () => {
      expect(waysOf(...wares(["a", "b"], "shop"), read("ware"))).toEqual([
        ["data:ware.a", "element:erp"],
        ["data:ware.b", "element:shop"],
      ]);
      // With one part alone, not everything would be said.
      expect(waysOf(...wares(["a"], "shop"), read("ware"))).toEqual([
        ["data:ware", undefined],
        ["data:ware.a", "element:erp"],
      ]);
    });

    test("only some parts are missing: these are named", () => {
      const arrives = iface("erp_wms", "erp", "wms", { protocol: "rest", carries: ["ware.a"] });
      expect(waysOf(...wares(["a", "b"]), arrives, read("ware"))).toEqual([
        ["data:ware.b", "element:erp"],
      ]);
    });

    test("beside a handover they are named once, too", () => {
      const step = only(
        ...wares(["a", "b"]),
        work("p", "auftrag", sells, { id: "packen", system: "wms", reads: ["auftrag"] }),
      );
      expect(step?.besides.map(({ data }) => data)).toEqual(["data:kunde", "data:ware"]);
    });
  });

  describe("a user of a whole object of which one part arrives (#938)", () => {
    const built = (read: string, ...more: readonly ModelElement[]) =>
      worked(
        masterData("ware", { consumers: ["wms"] }),
        ...["a", "b"].map((id) => group(`ware.${id}`, { leading: "erp" })),
        iface("erp_wms", "erp", "wms", { protocol: "rest", carries: ["ware.a"] }),
        work("p", "auftrag", { id: "lesen", system: "wms", reads: [read] }),
        ...more,
      );
    const enters = (id: string) =>
      work("q", "angebot", { id: "tippen", system: "wms", writes: [id] });

    test("the part that is read and never arrives is named", () => {
      expect(next(built("ware.b")).steps.map(({ rule, ways }) => [rule, ways])).toEqual([
        ["undelivered", [{ from: "element:erp", data: "data:ware.b", to: "element:wms" }]],
      ]);
    });

    test("a system that reads only what it gets, or the whole without saying more, needs nothing", () => {
      expect(steps(built("ware.a"))).toEqual([]);
      expect(steps(built("ware"))).toEqual([]);
      expect(steps(built("ware.b", enters("ware.b")))).toEqual([]);
      expect(steps(built("ware.b", enters("ware")))).toEqual([]);
      expect(steps(built("ware.b", enters("ware.a")))).toEqual([["undelivered", "p"]]);
      // Carried there by hand, the step of that handover says it.
      const byHand = work(
        "q",
        "angebot",
        { id: "pflegen", system: "shop", writes: ["ware.b"] },
        { id: "holen", system: "wms", reads: ["ware.b"] },
      );
      expect(steps(built("ware.b", byHand))).toEqual([["handover", "q"]]);
    });

    test("nothing is claimed while an interface into the system does not say what it carries", () => {
      const silent = iface("shop_wms", "shop", "wms", { protocol: "rest" });
      expect(steps(built("ware.b", silent))).toEqual([]);
    });
  });

  test("a header and its line on the same way are named once, as the header (#938)", () => {
    const waysOf = (...items: readonly ModelElement[]) =>
      next(worked(...items)).steps.map(({ rule, ways, places }) => [
        rule,
        ways.map(({ data }) => data),
        places.length,
      ]);
    const line = transactionData("position", { partOf: "auftrag" });
    const reads = [
      { id: "eins", system: "wms", reads: ["position"] },
      { id: "zwei", system: "wms", reads: ["auftrag"] },
    ];
    expect(waysOf(line, work("p", "auftrag", ...reads))).toEqual([
      ["undelivered", ["data:auftrag"], 2],
    ]);
    // A line that is created elsewhere comes another way.
    const own = transactionData("position", { partOf: "auftrag", origin: "erp" });
    expect(waysOf(own, work("p", "auftrag", ...reads))).toEqual([
      ["undelivered", ["data:position", "data:auftrag"], 2],
    ]);
    // Headers in a circle do not make each other disappear.
    const circle = [
      transactionData("eins", { partOf: "zwei", origin: "shop" }),
      transactionData("zwei", { partOf: "eins", origin: "shop" }),
    ];
    expect(
      waysOf(...circle, work("p", "auftrag", { id: "x", system: "wms", reads: ["eins", "zwei"] })),
    ).toEqual([["undelivered", ["data:eins"], 1]]);
  });

  test("by hand, an object and its part, or a header and its line, are named once (#938)", () => {
    const waysOf = (...items: readonly ModelElement[]) =>
      next(worked(...items)).steps.map(({ rule, ways, marks }) => [
        rule,
        ways.map(({ data }) => data),
        marks.length,
      ]);
    const carried = (written: readonly string[], read: readonly string[]) =>
      work(
        "p",
        "auftrag",
        { id: "pflegen", system: "shop", writes: written },
        { id: "lesen", system: "erp", reads: read },
      );
    const ware = [masterData("ware"), group("ware.a", { leading: "shop" })];
    expect(waysOf(...ware, carried(["ware"], ["ware.a", "ware"]))).toEqual([
      ["handover", ["data:ware"], 2],
    ]);
    const line = transactionData("position", { partOf: "auftrag" });
    expect(waysOf(line, carried(["auftrag", "position"], ["position", "auftrag"]))).toEqual([
      ["handover", ["data:auftrag"], 2],
    ]);
    // Only one part is carried: that one is named, and not the whole of it.
    const arrives = iface("shop_erp", "shop", "erp", { protocol: "rest", carries: ["ware.b"] });
    expect(
      waysOf(
        ...[...ware, group("ware.b", { leading: "shop" }), arrives],
        carried(["ware.a"], ["ware", "ware.a"]),
      ),
    ).toEqual([["handover", ["data:ware.a"], 2]]);
    // Two parts and no whole stay two.
    expect(
      waysOf(
        ...ware,
        group("ware.b", { leading: "shop" }),
        carried(["ware.a", "ware.b"], ["ware.a", "ware.b"]),
      ),
    ).toEqual([["handover", ["data:ware.a", "data:ware.b"], 2]]);
  });

  test("without an entry as a user nobody knows that a system needs more than the part it gets", () => {
    const gets = (read: string) =>
      worked(
        ...[masterData("teil"), group("teil.stamm", { leading: "erp" })],
        group("teil.preise", { leading: "erp" }),
        iface("erp_wms", "erp", "wms", { protocol: "rest", carries: ["teil.stamm"] }),
        work("p", "auftrag", { id: "lesen", system: "wms", reads: [read] }),
      );
    expect(steps(gets("teil"))).toEqual([]);
    expect(steps(gets("teil.stamm"))).toEqual([]);
    expect(next(gets("teil.preise")).steps.map(({ ways }) => ways.map(({ data }) => data))).toEqual(
      [["data:teil.preise"]],
    );
  });

  test("a line is there with its header, whoever has entered that", () => {
    const built = (...writes: readonly string[]) =>
      worked(
        transactionData("position", { partOf: "auftrag" }),
        work("p", "auftrag", { id: "lesen", system: "wms", reads: ["position"] }),
        work("q", "angebot", { id: "tippen", system: "wms", writes }),
      );
    expect(steps(built())).toEqual([["undelivered", "p"]]);
    expect(steps(built("auftrag"))).toEqual([]);
    // Carried over by hand, the line comes along as well, whichever step reads it.
    const byHand = worked(
      transactionData("position", { partOf: "auftrag" }),
      work(
        "p",
        "auftrag",
        sells,
        { id: "holen", system: "wms", reads: ["auftrag"] },
        { id: "lesen", system: "wms", reads: ["position"] },
      ),
    );
    expect(next(byHand).steps.map(({ rule, ways }) => [rule, ways.length])).toEqual([
      ["handover", 1],
    ]);
  });

  test("the order of the rules, at most three, and how many more there are", () => {
    const built = model(
      ...SYSTEMS,
      work("p", "auftrag", { id: "lesen", system: "wms", reads: ["auftrag"] }),
      work("q", "auftrag", { id: "fuehren", system: "vertrieb.liste" }),
      work("r", "versand", sells, types),
      at("versand", "s", { properties: { ...DONE, review_status: "rework" } }),
    );
    const all = [
      ["rework", "s"],
      ["handover", "r"],
      ["localTool", "q"],
      ["undelivered", "p"],
      ["writeInstruction", "p", "q", "r", "s"],
      ["placeProcess", "o2c.angebot"],
    ];
    expect(steps(built)).toEqual(all.slice(0, 3));
    expect(next(built)).toMatchObject({ putAside: 0 });
    expect(next(built).more.map(({ rule }) => rule)).toEqual(all.slice(3).map(([rule]) => rule));
    const putAside = new Set(next(built).steps.flatMap(({ marks }) => marks));
    expect(steps(built, { putAside })).toEqual(all.slice(3));
    expect(next(built, { putAside })).toMatchObject({ more: [], putAside: 3 });
  });

  test("an archived process hands nothing over", () => {
    const { properties, ...rest } = work("p", "auftrag", sells, types) as never as {
      properties: object;
    };
    const old = { ...rest, properties: { ...properties, lifecycle: "end_of_life" } } as never;
    expect(steps(worked(old))).toEqual([]);
  });
});

test("the processes stand in the order of the flow, whatever their keys say", () => {
  const built = withStream(
    ...[at("versand", "a"), at("auftrag", "m"), at("angebot", "viel")],
    at("auftrag", "z", { triggers: ["m"] }),
  );
  expect(steps(built)).toEqual([["writeInstruction", "viel", "z", "m", "a"]]);
  expect(next(built).processes.map((one) => one.process)).toEqual([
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
  const reported = new Map<ElementKey, readonly OpenReports[]>([["process:a", ONE]]);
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

test("a called process brings its instruction, and its department sees to it", () => {
  const built = full(
    at("auftrag", "a", { calls: "b" }),
    proc("b", { department: "einkauf" }),
    document("einkauf.b", { kind: "work_instruction", describes: [{ target: "process:b" }] }),
  );
  const documents = new Map([
    ...stands(FULL_STANDS),
    ["document:einkauf.b" as DocumentKey, { state: "approved", changed: true } as const],
  ]);
  expect(next(built, { documents }).steps).toMatchObject([
    {
      rule: "instructionChanged",
      places: [{ process: "process:a", document: "document:einkauf.b", department: "org:einkauf" }],
    },
  ]);
});

test("one text for three processes is one thing to do", () => {
  const describes = ["a", "b", "c"].map((id) => ({ target: `process:${id}` }));
  const built = full(
    ...["a", "b", "c"].map((id) => at("auftrag", id)),
    instruction("alle", "a", { describes }),
  );
  const input = { documents: stands({ ...FULL_STANDS, alle: "changed" }) };
  const found = next(built, input);
  expect(found.steps.map(({ places }) => places.map((one) => [one.process, one.document]))).toEqual(
    [[["process:a", key("alle")]]],
  );
  const aside = next(built, { ...input, putAside: new Set(marksOf(found)) });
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
  const reports = new Map<ElementKey, readonly OpenReports[]>([["process:a", ONE]]);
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

describe("putting a step aside", () => {
  const built = full(...["a", "b", "c", "d"].map((id) => at("auftrag", id)));
  const documents = stands(FULL_STANDS);

  test("it goes, is counted, and what is of long ago does no harm", () => {
    const [first] = next(built, { documents }).steps;
    const putAside = new Set([...(first?.marks ?? []), "nameResponsible process:a 1x", "goal"]);
    expect(next(built, { documents, putAside })).toMatchObject({ steps: [], putAside: 1 });
  });

  test("one that has got more to it comes back with what is new", () => {
    const less = full(at("auftrag", "a"), at("auftrag", "b"));
    const putAside = new Set(marksOf(next(less, { documents })));
    expect(steps(built, { documents, putAside })).toEqual([["writeInstruction", "c", "d"]]);
    expect(next(built, { documents, putAside }).putAside).toBe(1);
  });

  test("it comes back when what it rests on changes", () => {
    const text = full(at("auftrag", "a"), instruction("a", "a", { content: "eins" }));
    const other = full(at("auftrag", "a"), instruction("a", "a", { content: "zwei" }));
    const changed = { documents: stands({ ...FULL_STANDS, a: "changed" }) };
    const putAside = new Set(marksOf(next(text, changed)));
    expect(next(text, { ...changed, putAside }).steps).toEqual([]);
    expect(next(other, { ...changed, putAside }).steps).toHaveLength(1);
  });

  describe("every change and every report speaks for itself, and none hides behind another (#951)", () => {
    const built = full(
      at("auftrag", "a"),
      instruction("a", "a", { content: "eins" }),
      instruction("a2", "a", { content: "zwei" }),
    );
    const input = (changed: readonly string[], ...reported: readonly ElementKey[]) => ({
      documents: stands({
        ...FULL_STANDS,
        ...{ a: "approved", a2: "approved" },
        ...Object.fromEntries(changed.map((id) => [id, "changed"])),
      }),
      reports: new Map(reported.map((one): [ElementKey, readonly OpenReports[]] => [one, ONE])),
    });
    type Input = ReturnType<typeof input>;
    const shown = (now: Input, putAside: readonly string[]) =>
      next(built, { ...now, putAside: new Set(putAside) }).steps.map(({ rule, places }) => [
        rule,
        ...places.map((one) => one.document ?? one.process),
      ]);
    const marksIn = (now: Input) => marksOf(next(built, now));
    const PROCESS = "process:a" as const;
    const REPORTS = [PROCESS, key("a"), key("a2")] as const;

    test("a new report brings the step back, whichever text it is about and whatever came first", () => {
      for (const first of REPORTS)
        for (const second of REPORTS.filter((one) => one !== first)) {
          const putAside = marksIn(input([], first));
          expect(shown(input([], first), putAside)).toEqual([]);
          expect(shown(input([], first, second), putAside), `${first} ${second}`).toEqual([
            ["reportOpen", second],
          ]);
          // Put aside together, they stay so in whatever order they are told.
          const both = marksIn(input([], first, second));
          expect(shown(input([], second, first), both)).toEqual([]);
        }
    });

    describe("several reports at one place: only what is new brings the step back (#983)", () => {
      const at = (...open: readonly OpenReports[]) => ({
        ...input([]),
        reports: new Map<ElementKey, readonly OpenReports[]>([[PROCESS, open]]),
      });
      const [first, last] = ["2026-12-01", "2026-12-02"] as const;
      const of = (count: number, latest: string, step?: string): OpenReports => ({
        ...{ step, count, latest },
      });
      const BACK = [["reportOpen", PROCESS]];

      test.each<[string, OpenReports[], OpenReports[], typeof BACK]>([
        ["one more on the same day", [of(1, first)], [of(2, first)], BACK],
        ["one more on a later day", [of(1, first)], [of(2, last)], BACK],
        ["one answered, another one on a later day", [of(1, first)], [of(1, last)], BACK],
        ["two of three answered, another one on a later day", [of(3, first)], [of(2, last)], BACK],
        ["one of two answered", [of(2, first)], [of(1, first)], []],
        ["the last one of two answered", [of(2, last)], [of(1, first)], []],
        ["all answered", [of(2, first)], [], []],
        ["one at another step", [of(1, first, "a")], [of(1, first, "a"), of(1, first, "b")], BACK],
        ["one at the process itself", [of(1, first, "a")], [of(1, first), of(1, first, "a")], BACK],
        ["one of two steps answered", [of(1, first, "a"), of(1, last)], [of(1, first, "a")], []],
        [
          "told in another order",
          [of(1, first, "a"), of(1, last)],
          [of(1, last), of(1, first, "a")],
          [],
        ],
        // What a reader is told is the same: how many, and since which day (ADR-0052).
        ["one answered, another one on the same day", [of(1, first)], [of(1, first)], []],
      ])("%s", (_, before, now, found) => {
        expect(shown(at(...now), marksIn(at(...before)))).toEqual(found);
      });

      /** Opens the page: what the browser keeps from then on. */
      const seen = (now: Input, putAside: readonly string[]) =>
        next(built, { ...now, putAside: new Set(putAside) }).kept;

      test("what is open when the page is opened is what is known: one more is new, also on the same day", () => {
        const kept = seen(at(of(1, first)), marksIn(at(of(2, last))));
        expect(kept).toEqual(marksIn(at(of(1, first))));
        expect(shown(at(of(1, first)), kept)).toEqual([]);
        for (const now of [of(2, first), of(1, last)]) expect(shown(at(now), kept)).toEqual(BACK);
        // All answered: the next one is new whatever its day.
        expect(seen(at(), kept)).toEqual([]);
      });

      test("a new one that was seen and is answered leaves the older one put aside", () => {
        const aside = marksIn(at(of(1, first)));
        const kept = seen(at(of(2, last)), aside);
        expect(shown(at(of(2, last)), kept)).toEqual(BACK);
        expect(shown(at(of(1, first)), kept)).toEqual([]);
      });

      test("put aside again, what was known before hides nothing, also while a text is not known", () => {
        const unread = (now: Input) => ({ ...now, documents: stands({ a: "approved" }) });
        const before = marksIn(at(of(2, first)));
        const kept = [...before, ...marksIn(at(of(1, last)))];
        expect(next(built, unread(at(of(1, last)))).unknown).toBe(true);
        for (const now of [kept, seen(unread(at(of(1, last))), kept)])
          expect(shown(unread(at(of(2, last))), now)).toEqual(BACK);
      });

      test("while the reports are not known, nothing of them is forgotten", () => {
        const aside = marksIn(at(of(2, first)));
        const { reports: _, ...rest } = at();
        const found = valueStreamNextSteps(built, "valueStream:o2c", {
          ...rest,
          putAside: new Set(aside),
        });
        expect(found?.kept).toEqual(aside);
      });

      test("put aside with 0.6.5: one place stays so, several of one process come back once", () => {
        const now = at(of(1, first, "a"));
        const old = ["reportOpen process:a a:1:2026-12-01"];
        expect([shown(now, old), seen(now, old)]).toEqual([[], old]);
        const two = at(of(1, first, "a"), of(1, first, "b"));
        const joined = ["reportOpen process:a a:1:2026-12-01,b:1:2026-12-01"];
        expect([shown(two, joined), seen(two, joined)]).toEqual([BACK, []]);
        expect(shown(two, [...joined, ...marksIn(two)])).toEqual([]);
      });

      test("whatever comes and goes, only what looks no newer than what is known stays hidden", () => {
        // Every way of a new report, an answer to any, the next day, a look at the page and putting aside, seven in a row.
        type State = {
          readonly day: number;
          readonly open: readonly { readonly day: number; readonly known: boolean }[];
          readonly kept: readonly string[];
          /** What the page has shown last while it was put aside. */
          readonly base?: OpenReports | undefined;
        };
        const days = [first, last, "2026-12-03"];
        const told = ({ open }: State): OpenReports[] =>
          open.length === 0
            ? []
            : [of(open.length, days[Math.max(...open.map(({ day }) => day))] ?? "")];
        const wrong: string[] = [];
        const walk = (state: State, path: string) => {
          const [now] = told(state);
          const input = at(...told(state));
          const isShown = shown(input, state.kept).length > 0;
          const isNew = state.open.some(({ known }) => !known);
          const looksKnown =
            now !== undefined &&
            state.base !== undefined &&
            now.count <= state.base.count &&
            now.latest <= state.base.latest;
          if (isShown && !isNew) wrong.push(`${path}: back for nothing`);
          if (!isShown && isNew && !looksKnown) wrong.push(`${path}: hidden`);
          if (path.length === 6 || wrong.length > 5) return;
          if (state.open.length < 3)
            walk({ ...state, open: [...state.open, { day: state.day, known: false }] }, `${path}+`);
          state.open.forEach((_, one) => {
            walk({ ...state, open: state.open.filter((__, two) => one !== two) }, `${path}${one}`);
          });
          if (state.day < 2) walk({ ...state, day: state.day + 1 }, `${path}>`);
          const kept = seen(input, state.kept);
          const base = now === undefined ? undefined : isShown ? state.base : now;
          walk({ ...state, kept, base }, `${path}o`);
          if (isShown)
            walk(
              {
                ...state,
                kept: [...state.kept, ...marksIn(input)],
                open: state.open.map((one) => ({ ...one, known: true })),
                base: now,
              },
              `${path}a`,
            );
        };
        walk({ day: 0, open: [], kept: [] }, "");
        expect(wrong).toEqual([]);
      });

      test("the place is one, shown or put aside, never both", () => {
        const [some, all] = [at(of(2, first, "a")), at(of(2, first, "a"), of(1, first, "b"))];
        expect(next(built, all).steps.map(({ places }) => places.length)).toEqual([1]);
        const again = next(built, { ...all, putAside: new Set(marksIn(some)) });
        expect([again.steps.length, again.putAside]).toEqual([1, 0]);
        const aside = next(built, { ...all, putAside: new Set(marksIn(all)) });
        expect([aside.steps.length, aside.putAside]).toEqual([0, 1]);
      });
    });

    test("so does a second instruction that changes, and a report behind a changed one", () => {
      expect(shown(input(["a", "a2"]), marksIn(input(["a"])))).toEqual([
        ["instructionChanged", key("a2")],
      ]);
      expect(shown(input(["a"], key("a")), marksIn(input(["a"])))).toEqual([
        ["reportOpen", key("a")],
      ]);
    });

    test("the changes are one step, the reports another; one put aside leaves the other", () => {
      const all = input(["a", "a2"], ...REPORTS);
      const [changes, reports] = [
        ["instructionChanged", key("a"), key("a2")],
        ["reportOpen", PROCESS, key("a"), key("a2")],
      ];
      expect(shown(all, [])).toEqual([changes, reports]);
      const [first, second] = next(built, all).steps;
      expect(shown(all, first?.marks ?? [])).toEqual([reports]);
      expect(shown(all, second?.marks ?? [])).toEqual([changes]);
      // Settled, the change takes nothing along that nobody has seen.
      expect(shown(input([], ...REPORTS), first?.marks ?? [])).toEqual([reports]);
    });

    test("a report on an instruction of two processes is there, whatever else is wrong at one of them", () => {
      const shared = full(
        at("auftrag", "a"),
        at("auftrag", "b"),
        instruction("eigen", "a"),
        document("vertrieb.alle", {
          kind: "work_instruction",
          describes: ["a", "b"].map((id) => ({ target: `process:${id}` })),
        }),
      );
      const documents = stands({ ...FULL_STANDS, eigen: "changed", alle: "approved" });
      const reports = new Map<ElementKey, readonly OpenReports[]>([[key("alle"), ONE]]);
      expect(steps(shared, { documents, reports })).toEqual([
        ["instructionChanged", "a"],
        ["reportOpen", "a"],
      ]);
    });

    test("while the reports or a text are not known, nobody can say that something is settled", () => {
      const documents = stands({ ...FULL_STANDS, z1: "changed", z2: "changed", a: "changed" });
      // Beside a change that is known, which alone makes „still right“ open.
      expect(next(built, { documents: input(["a", "a2"]).documents }).unknown).toBe(false);
      expect(
        next(built, { documents: input(["a", "a2"]).documents, reports: undefined as never })
          .unknown,
      ).toBe(true);
      expect(next(built, { documents }).unknown).toBe(true);
    });

    test("where instructions are not judged, a report does not bring up a change", () => {
      const never = { ...built, workInstructionWarnings: { company: "never" } } as CompanyModel;
      expect(steps(never, input(["a"]))).toEqual([]);
      expect(next(never, input(["a"], PROCESS)).steps.map(({ rule }) => rule)).toEqual([
        "reportOpen",
      ]);
    });

    test("another process has its own", () => {
      const two = full(at("auftrag", "a"), at("auftrag", "b"), instruction("a"), instruction("b"));
      const documents = stands({ ...FULL_STANDS, a: "changed", b: "approved" });
      const reports = new Map<ElementKey, readonly OpenReports[]>([["process:b", ONE]]);
      expect(steps(two, { documents, reports })).toEqual([
        ["instructionChanged", "a"],
        ["reportOpen", "b"],
      ]);
    });
  });

  test("a step about a process comes back when the process is another one", () => {
    const one = full(at("auftrag", "a"));
    const [step] = next(one, { documents }).steps;
    const putAside = new Set(step?.marks);
    expect(next(one, { documents, putAside }).kept).toEqual([...putAside]);
    for (const other of [
      full(at("auftrag", "a", { name: "Anders" })),
      full(at("auftrag", "a", { reads: [], calls: "z1" })),
      full(at("auftrag", "a", { properties: { ...DONE, business_owner: "Andere Leitung" } })),
    ])
      expect(next(other, { documents, putAside }).putAside).toBe(0);
    // No names in what a browser keeps, and the form it had in 0.6.3: what was put aside there stays aside.
    expect(step?.marks).toEqual([expect.stringMatching(/^writeInstruction process:a \w+$/)]);
  });

  test("a changed step that was put aside comes back when another one changes", () => {
    const changed = { documents: stands({ ...FULL_STANDS, a: "changed" }) };
    const built = full(at("auftrag", "a"), instruction("a"));
    const putAside = new Set(marksOf(next(built, changed)));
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
