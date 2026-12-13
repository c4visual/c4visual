import { describe, expect, test } from "vitest";
import {
  MATURITY_DIMENSIONS,
  MAX_MATURITY_LOSSES,
  maturityDimensionPercent,
  valueStreamMaturities,
  valueStreamMaturity,
} from "../../../src/analysis/value-stream-maturity";
import type { CompanyModel, ModelElement } from "../../../src/model";
import { field, measure, model, process, system, valueStream } from "../../builders";
import { assessed, O2C, proc, withStream } from "./fixture";

// The score as a whole (#396): its bounds and rounding, the weights, streams that are not
// assessable yet, archived processes left out, and determinism.

/** A stream every criterion counts as fully met. */
function mature(): CompanyModel {
  return withStream(
    system("crm"),
    field("angebot.nummer", { description: "Nummer" }),
    field("kundenauftrag.nummer", { description: "Nummer" }),
    field("kunde.nummer", { description: "Nummer" }),
    measure("angebote", { department: "vertrieb", from: "angebot" }),
    measure("auftraege", { department: "vertrieb", from: "kundenauftrag" }),
    process("anbieten", {
      department: "vertrieb",
      stages: ["o2c.angebot"],
      bpmnFile: "a.bpmn",
      triggers: ["erfassen"],
      properties: { business_owner: "Vertrieb", lifecycle: "active", review_status: "approved" },
      steps: [{ id: "s", system: "crm", writes: ["angebot"] }],
    }),
    process("erfassen", {
      department: "vertrieb",
      stages: ["o2c.auftrag"],
      bpmnFile: "e.bpmn",
      triggers: ["liefern"],
      properties: { business_owner: "Vertrieb", lifecycle: "active", review_status: "approved" },
      steps: [{ id: "s", system: "crm", reads: ["angebot"], writes: ["kundenauftrag"] }],
    }),
    process("liefern", {
      department: "vertrieb",
      stages: ["o2c.versand"],
      bpmnFile: "l.bpmn",
      properties: { business_owner: "Vertrieb", lifecycle: "active", review_status: "approved" },
      steps: [{ id: "s", system: "crm", reads: ["kundenauftrag"] }],
    }),
  );
}

describe("maturity: the score", () => {
  test("the weights of the six dimensions add up to 100; the target fit weighs 15 beside them", () => {
    expect(MATURITY_DIMENSIONS.map((entry) => [entry.dimension, entry.weight])).toEqual([
      ["coverage", 20],
      ["flow", 20],
      ["systemSupport", 20],
      ["data", 15],
      ["steering", 10],
      ["consistency", 15],
      ["targetFit", 15],
    ]);
    const always = MATURITY_DIMENSIONS.filter((entry) => !("onlyWithTarget" in entry));
    expect(always.reduce((sum, entry) => sum + entry.weight, 0)).toBe(100);
    expect(MATURITY_DIMENSIONS.filter((entry) => "onlyWithTarget" in entry)).toHaveLength(1);
  });

  test("a stream that meets every criterion scores 10.0", () => {
    const maturity = assessed(mature());
    expect(maturity.dimensions.map((entry) => entry.score)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(maturity.score).toBe(10);
  });

  test("a stream that meets nothing countable scores at least 1.0", () => {
    // One process without steps: system support and data count nothing and score 0, coverage
    // and steering little; consistency is met, flow too.
    const maturity = assessed(withStream(proc("erfassen", { stages: ["o2c.auftrag"] })));
    expect(maturity.score).toBeGreaterThanOrEqual(1);
    expect(maturity.score).toBeLessThan(10);
    const bare = assessed(
      model(
        ...O2C,
        process("erfassen", {
          department: "vertrieb",
          stages: ["o2c.auftrag"],
          bpmnFile: "e.bpmn",
          properties: { business_owner: "Vertrieb" },
        }),
      ),
    );
    // coverage (1/3 + 1 + 1 + 0) / 4 = 7/12 (no review status: not approved), flow 1, support 0,
    // data 0, steering 1/2, consistency 1: 1 + 9 × (20 × 7/12 + 20 + 10 × 1/2 + 15) / 100 = 5.65
    // → 5.7.
    expect(bare.dimensions.map((entry) => entry.score)).toEqual([0.583, 1, 0, 0, 0.5, 1]);
    expect(bare.score).toBe(5.7);
  });

  test("the score has one decimal", () => {
    const maturity = assessed(withStream(proc("erfassen", { stages: ["o2c.auftrag"] })));
    expect(Math.round(maturity.score * 10) / 10).toBe(maturity.score);
    expect(String(maturity.score)).toMatch(/^\d+(\.\d)?$/);
  });

  test("a stream without stages or processes is not assessable yet", () => {
    const answers = valueStreamMaturities(
      model(valueStream("leer"), ...O2C, proc("pflegen", { category: "support" })),
    );
    expect(answers).toEqual([
      // Same file and line in the fixture: by key.
      { valueStream: "valueStream:leer", assessable: false, reason: "noStages" },
      { valueStream: "valueStream:o2c", assessable: false, reason: "noProcesses" },
    ]);
    expect(valueStreamMaturity(model(...O2C), "valueStream:fehlt")).toBeUndefined();
  });

  test("archived processes are left out", () => {
    const archived = proc("alt", {
      stages: ["o2c.versand"],
      properties: { lifecycle: "end_of_life" },
    });
    expect(assessed(model(...Object.values(mature().elements), archived))).toEqual(
      assessed(mature()),
    );
    expect(valueStreamMaturity(withStream(archived), "valueStream:o2c")).toEqual({
      valueStream: "valueStream:o2c",
      assessable: false,
      reason: "noProcesses",
    });
  });

  test("losses are capped per dimension, lossCount counts them all", () => {
    const steps = Array.from({ length: MAX_MATURITY_LOSSES + 5 }, (_, index) => ({
      id: `s${String(index).padStart(3, "0")}`,
    }));
    const support = assessed(
      withStream(process("erfassen", { department: "vertrieb", stages: ["o2c.auftrag"], steps })),
    ).dimensions.find((entry) => entry.dimension === "systemSupport");
    expect(support?.losses).toHaveLength(MAX_MATURITY_LOSSES);
    expect(support?.lossCount).toBe(MAX_MATURITY_LOSSES + 5);
  });

  test("deterministic: the same model in any element order gives the same answer", () => {
    const base = mature();
    const elements = Object.values(base.elements) as ModelElement[];
    const reversed: Record<string, ModelElement> = {};
    for (const element of [...elements].reverse()) reversed[element.key] = element;
    const shuffled = { ...base, elements: reversed as CompanyModel["elements"] };
    expect(JSON.stringify(valueStreamMaturities(shuffled))).toBe(
      JSON.stringify(valueStreamMaturities(base)),
    );
    const partial = withStream(
      proc("erfassen", { stages: ["o2c.auftrag"], writes: ["kundenauftrag"] }),
      proc("liefern", { stages: ["o2c.versand"], reads: ["kundenauftrag"] }),
      proc("anbieten", { stages: ["o2c.angebot"] }),
    );
    const again: Record<string, ModelElement> = {};
    const list = Object.values(partial.elements) as ModelElement[];
    for (const index of [3, 0, 5, 1, 4, 2]) {
      for (const element of list.filter((_, at) => at % 6 === index)) again[element.key] = element;
    }
    expect(
      valueStreamMaturities({ ...partial, elements: again as CompanyModel["elements"] }),
    ).toEqual(valueStreamMaturities(partial));
  });
});

describe("a dimension's percent (#422)", () => {
  const counted = (pairs: readonly (readonly [number, number])[]) => {
    const criteria = pairs.map(([met, total], index) => ({
      criterion: MATURITY_DIMENSIONS[0].criteria[index % MATURITY_DIMENSIONS[0].criteria.length]!,
      met,
      total,
    }));
    const counting = criteria.filter((entry) => entry.total > 0);
    const mean =
      counting.reduce((sum, entry) => sum + entry.met / entry.total, 0) / counting.length;
    // The score as the analysis gives it: three decimals.
    return { score: Math.round(mean * 1000) / 1000, criteria };
  };

  test.each([
    [[[13, 23]], 57],
    [[[5, 11]], 45],
    [
      [
        [1, 2],
        [0, 0],
      ],
      50,
    ],
  ] as const)("comes from the counts, never the rounded score: %j is %i %", (pairs, percent) => {
    expect(maturityDimensionPercent(counted(pairs))).toBe(percent);
  });

  test("a dimension that counts nothing is its score's percent", () => {
    expect(maturityDimensionPercent({ score: 0, criteria: [] })).toBe(0);
  });
});
