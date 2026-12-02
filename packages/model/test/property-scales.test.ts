import { merge, type PartialModel, type PropertyScale, propertyScaleOf } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { capability, partialModel, range } from "./builders";

// `propertyScale` in the merge (spec §5, §14 step 4): the first declaration of a property
// counts, by file and then position; every further one is C4V-VAL-004 at its property key.

function scale(property: string, values: readonly string[], file: string, line = 0): PropertyScale {
  return {
    property,
    values,
    provenance: { file, range: range(line, 0, 40), selectionRange: range(line, 14, 25) },
  };
}

function withScales(partial: PartialModel, ...scales: PropertyScale[]): PartialModel {
  return { ...partial, propertyScales: scales };
}

describe("merge: property scales", () => {
  test("a model without scales has no propertyScales", () => {
    const { model } = merge([partialModel("catalog/capabilities.c4v", capability("a"))]);
    expect(model).not.toHaveProperty("propertyScales");
    expect(propertyScaleOf(model, "criticality")).toBeUndefined();
  });

  test("scales of every file, by property in code-unit order", () => {
    const criticality = scale("criticality", ["niedrig", "mittel", "hoch"], "catalog/b.c4v");
    const lifecycle = scale("lifecycle", ["plan", "active", "retire"], "catalog/a.c4v");
    const { model, diagnostics } = merge([
      withScales(partialModel("catalog/b.c4v"), criticality),
      withScales(partialModel("catalog/a.c4v"), lifecycle),
    ]);
    expect(diagnostics).toEqual([]);
    expect(Object.keys(model.propertyScales ?? {})).toEqual(["criticality", "lifecycle"]);
    expect(propertyScaleOf(model, "criticality")).toEqual(criticality);
    expect(propertyScaleOf(model, "__proto__")).toBeUndefined();
  });

  test("a scale of the property `__proto__` is an own entry like any other", () => {
    const proto = scale("__proto__", ["a", "b"], "catalog/a.c4v");
    const { model } = merge([withScales(partialModel("catalog/a.c4v"), proto)]);
    expect(Object.keys(model.propertyScales ?? {})).toEqual(["__proto__"]);
    expect(propertyScaleOf(model, "__proto__")).toEqual(proto);
    expect(Object.getPrototypeOf(model.propertyScales)).toBe(Object.prototype);
  });

  test("a property declared again: the first by file, then position, counts (C4V-VAL-004)", () => {
    const first = scale("criticality", ["niedrig", "hoch"], "catalog/a.c4v", 2);
    const sameFile = scale("criticality", ["x"], "catalog/a.c4v", 5);
    const otherFile = scale("criticality", ["low", "high"], "catalog/b.c4v");
    const { model, diagnostics } = merge([
      withScales(partialModel("catalog/b.c4v"), otherFile),
      withScales(partialModel("catalog/a.c4v"), sameFile, first),
    ]);
    expect(propertyScaleOf(model, "criticality")).toEqual(first);
    expect(diagnostics).toEqual([
      {
        code: "C4V-VAL-004",
        severity: "warning",
        params: { property: "criticality", file: "catalog/a.c4v" },
        source: { file: "catalog/a.c4v", range: range(5, 14, 25) },
      },
      {
        code: "C4V-VAL-004",
        severity: "warning",
        params: { property: "criticality", file: "catalog/a.c4v" },
        source: { file: "catalog/b.c4v", range: range(0, 14, 25) },
      },
    ]);
  });
});
