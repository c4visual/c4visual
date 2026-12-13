import { describe, expect, test } from "vitest";
import {
  declaresTarget,
  stageTarget,
  targetFit,
  valueStreamHasTarget,
} from "../../src/analysis/value-stream-targets";
import { model, module, stage, system, valueStream } from "../builders";

// The target of a stage (spec 1.4): inheritance from the stream, the stage's own `expects`, the
// `avoids` of both, and how a step's system fits.

const STREAM = valueStream("o2c", {
  expectsCategories: ["erp"],
  avoidsSystems: ["excel"],
  guidelines: ["Aufträge nur im ERP"],
});

describe("stageTarget", () => {
  test("a stage without expects inherits its stream's; avoids and guidelines add up", () => {
    const own = stage("o2c.angebot", 0, {
      avoidsCategories: ["office"],
      avoidsSystems: ["excel", "mail"],
      guidelines: ["Kundendaten nur im CRM"],
    });
    expect(stageTarget(STREAM, own)).toEqual({
      valueStream: "valueStream:o2c",
      stage: "stage:o2c.angebot",
      expectsCategories: ["erp"],
      expectsSystems: [],
      avoidsCategories: ["office"],
      avoidsSystems: ["element:excel", "element:mail"],
      guidelines: ["Aufträge nur im ERP", "Kundendaten nur im CRM"],
    });
  });

  test("a guideline of the stream and the stage counts once (#432)", () => {
    const target = stageTarget(
      STREAM,
      stage("o2c.angebot", 0, { guidelines: ["Aufträge nur im ERP"] }),
    );
    expect(target.guidelines).toEqual(["Aufträge nur im ERP"]);
  });

  test("a stage's expects (by system alone) replaces the stream's categories", () => {
    const target = stageTarget(STREAM, stage("o2c.angebot", 0, { expectsSystems: ["crm"] }));
    expect(target.expectsCategories).toEqual([]);
    expect(target.expectsSystems).toEqual(["element:crm"]);
  });

  test("guidelines alone declare no target", () => {
    expect(declaresTarget(valueStream("v", { guidelines: ["G"] }))).toBe(false);
    expect(
      valueStreamHasTarget({
        valueStream: valueStream("v"),
        stages: [stage("v.a", 0, { avoidsCategories: ["office"] })],
      }),
    ).toBe(true);
    expect(valueStreamHasTarget({ valueStream: valueStream("v"), stages: [stage("v.a", 0)] })).toBe(
      false,
    );
  });
});

describe("targetFit", () => {
  const built = model(
    system("erp", { category: "erp" }),
    module("erp.vertrieb"),
    system("excel", { category: "spreadsheet" }),
    system("vertrieb.tool", { category: "erp", local: true }),
  );
  const target = stageTarget(STREAM, stage("o2c.angebot", 0));

  test("a module counts as its system", () => {
    expect(targetFit(built, target, "element:erp.vertrieb")).toEqual({
      fit: "expected",
      system: "element:erp",
      avoidedSystems: [],
      avoidedCategories: [],
    });
  });

  test("avoided, local and a dangling key", () => {
    expect(targetFit(built, target, "element:excel")?.fit).toBe("avoided");
    expect(targetFit(built, target, "element:vertrieb.tool")?.fit).toBe("local");
    expect(targetFit(built, target, "element:fehlt")).toBeUndefined();
  });
});
