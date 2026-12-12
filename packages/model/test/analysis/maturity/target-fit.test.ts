import { describe, expect, test } from "vitest";
import { maturityWeightPercent } from "../../../src/analysis/value-stream-maturity";
import type { CompanyModel, ModelElement } from "../../../src/model";
import { model, process, stage, system, type TargetOptions, valueStream } from "../../builders";
import { assessed, counts, DATA, dimensionOf } from "./fixture";

// The „Zielbild“ dimension (spec 1.4): the share of the steps with a system that run in an
// expected system or category; present only on a stream that declares `expects` or `avoids`.

const SYSTEMS: readonly ModelElement[] = [
  system("erp", { category: "erp" }),
  system("crm", { category: "crm" }),
  system("excel", { category: "spreadsheet" }),
  system("vertrieb.liste", { category: "crm", local: true }),
];

function o2c(
  targets: { readonly stream?: TargetOptions; readonly angebot?: TargetOptions } = {},
): ModelElement[] {
  return [
    valueStream("o2c", { name: "Order-to-Cash", ...targets.stream }),
    stage("o2c.angebot", 0, { name: "Angebot", ...targets.angebot }),
    stage("o2c.auftrag", 1, { name: "Auftrag" }),
    stage("o2c.versand", 2, { name: "Versand" }),
  ];
}

/** Two processes: `anbieten` on angebot, `erfassen` on auftrag, with steps in `systems`. */
function processes(
  angebot: readonly (string | undefined)[],
  auftrag: readonly (string | undefined)[],
): ModelElement[] {
  const steps = (systems: readonly (string | undefined)[]) =>
    systems.map((key, index) => ({ id: `s${index + 1}`, name: "Schritt", system: key }));
  return [
    process("anbieten", {
      department: "vertrieb",
      stages: ["o2c.angebot"],
      triggers: ["erfassen"],
      steps: steps(angebot),
    }),
    process("erfassen", {
      department: "vertrieb",
      stages: ["o2c.auftrag"],
      steps: steps(auftrag),
    }),
  ];
}

function built(...elements: readonly ModelElement[]): CompanyModel {
  return model(...SYSTEMS, ...DATA, ...elements);
}

describe("maturity: the target fit („Zielbild“)", () => {
  test("is absent on a stream without expects or avoids; the six weigh as before", () => {
    const maturity = assessed(
      built(...o2c({ stream: { guidelines: ["Nur im ERP"] } }), ...processes(["excel"], ["erp"])),
    );
    expect(maturity.dimensions.map((entry) => entry.dimension)).toEqual([
      "coverage",
      "flow",
      "systemSupport",
      "data",
      "steering",
      "consistency",
    ]);
  });

  test("counts the steps with a system; misses are losses with reason, step and systems", () => {
    const dimension = dimensionOf(
      built(
        ...o2c({
          stream: { expectsCategories: ["erp", "crm"], avoidsCategories: ["spreadsheet"] },
        }),
        ...processes(["crm", "excel", undefined], ["erp", "vertrieb.liste"]),
      ),
      "targetFit",
    );
    expect(dimension.weight).toBe(15);
    expect(counts(dimension)).toEqual([["stepsOnTarget", 2, 4]]);
    expect(dimension.score).toBe(0.5);
    expect(dimension.losses).toEqual([
      {
        reason: "stepOnAvoidedSystem",
        key: "process:anbieten",
        step: "s2",
        related: ["stage:o2c.angebot", "element:excel"],
        categories: ["spreadsheet"],
      },
      {
        reason: "stepOnLocalSystem",
        key: "process:erfassen",
        step: "s2",
        related: ["stage:o2c.auftrag", "element:vertrieb.liste"],
      },
    ]);
  });

  test("a stage's expects replaces the stream's; a stage outside names what it expects", () => {
    const dimension = dimensionOf(
      built(
        ...o2c({
          stream: { expectsCategories: ["erp"] },
          angebot: { expectsSystems: ["crm"] },
        }),
        ...processes(["crm", "erp"], ["erp", "crm"]),
      ),
      "targetFit",
    );
    expect(counts(dimension)).toEqual([["stepsOnTarget", 2, 4]]);
    expect(dimension.losses).toEqual([
      {
        reason: "stepOutsideTarget",
        key: "process:anbieten",
        step: "s2",
        related: ["stage:o2c.angebot", "element:erp", "element:crm"],
      },
      {
        reason: "stepOutsideTarget",
        key: "process:erfassen",
        step: "s2",
        related: ["stage:o2c.auftrag", "element:crm"],
        categories: ["erp"],
      },
    ]);
  });

  test("a target on one stage only: the other stages' steps count nothing", () => {
    const maturity = assessed(
      built(...o2c({ angebot: { expectsSystems: ["crm"] } }), ...processes(["crm"], ["excel"])),
    );
    const dimension = maturity.dimensions.find((entry) => entry.dimension === "targetFit");
    expect(dimension === undefined ? undefined : counts(dimension)).toEqual([
      ["stepsOnTarget", 1, 1],
    ]);
  });

  test("weighs 15 beside the 100 of the others", () => {
    const without = assessed(built(...o2c(), ...processes(["excel"], ["erp"])));
    const missing = assessed(
      built(...o2c({ stream: { expectsCategories: ["erp"] } }), ...processes(["excel"], ["erp"])),
    );
    const weighted = (maturity: typeof without) =>
      maturity.dimensions.reduce((sum, entry) => sum + entry.weight * entry.score, 0);
    // The six dimensions score the same with and without the target.
    expect(missing.dimensions.slice(0, 6)).toEqual(without.dimensions);
    const fit = missing.dimensions[6];
    expect(fit?.score).toBe(0.5);
    expect(without.score).toBeCloseTo(1 + (9 * weighted(without)) / 100, 1);
    expect(missing.score).toBeCloseTo(1 + (9 * weighted(missing)) / 115, 1);
  });

  test("is deterministic", () => {
    const elements = [
      ...o2c({ stream: { expectsCategories: ["erp"], avoidsSystems: ["excel"] } }),
      ...processes(["excel", "crm"], ["erp", "vertrieb.liste"]),
    ];
    expect(assessed(built(...elements))).toEqual(assessed(built(...[...elements].reverse())));
  });
});

describe("maturityWeightPercent", () => {
  test("a dimension's share of the weights present: 20 % of 100, 17 % of 115", () => {
    const six = [20, 20, 20, 15, 10, 15].map((weight) => ({ weight }));
    const seven = [...six, { weight: 15 }];
    expect(six.map((entry) => maturityWeightPercent(six, entry))).toEqual([20, 20, 20, 15, 10, 15]);
    expect(seven.map((entry) => maturityWeightPercent(seven, entry))).toEqual([
      17, 17, 17, 13, 9, 13, 13,
    ]);
  });
});
