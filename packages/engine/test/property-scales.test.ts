import { compile, createCompiler } from "@c4visual/engine";
import type { Diagnostic } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { at, fileSet } from "./helpers";

// `propertyScale` through the whole pipeline. The merged model carries the scales (also
// after the BPMN step names are filled in), C4V-VAL-004 comes from the merge and C4V-VAL-003 from
// the check of the property values against the merged scales, also in the incremental compiler
// when only the file with the scale changes.

const ORG = `company muster "Muster GmbH" { }`;
const SCALE = `propertyScale criticality "niedrig", "mittel", "hoch"`;
const CAPABILITIES = `capability a "A" { properties { criticality "kritisch" } }`;

/** The VAL findings as `code file:range`. */
function findings(diagnostics: readonly Diagnostic[]): string[] {
  return diagnostics
    .filter((d) => d.code.startsWith("C4V-VAL-"))
    .map((d) => `${d.code} ${d.source?.file}:${d.source === undefined ? "" : at(d.source.range)}`);
}

describe("propertyScale in the compile", () => {
  test("the model carries the scale; a value outside it is C4V-VAL-003", async () => {
    const result = await compile(
      fileSet({
        "catalog/org.c4v": ORG,
        "catalog/scales.c4v": SCALE,
        "catalog/capabilities.c4v": CAPABILITIES,
      }),
    );
    expect(result.model.propertyScales?.criticality?.values).toEqual(["niedrig", "mittel", "hoch"]);
    expect(findings(result.diagnostics)).toEqual([
      "C4V-VAL-003 catalog/capabilities.c4v:0:44-0:54",
    ]);
    expect(result.diagnostics.find((d) => d.code === "C4V-VAL-003")).toMatchObject({
      severity: "warning",
      target: "capability:a",
      params: { value: "kritisch", property: "criticality" },
    });
  });

  test("a second scale of the property is C4V-VAL-004; the first one checks the values", async () => {
    const result = await compile(
      fileSet({
        "catalog/org.c4v": ORG,
        "catalog/a.c4v": `propertyScale criticality "kritisch", "unkritisch"`,
        "catalog/b.c4v": SCALE,
        "catalog/capabilities.c4v": CAPABILITIES,
      }),
    );
    expect(findings(result.diagnostics)).toEqual(["C4V-VAL-004 catalog/b.c4v:0:14-0:25"]);
  });

  test("the incremental compiler rechecks every value when a scale changes", async () => {
    const compiler = createCompiler();
    const files = fileSet({
      "catalog/org.c4v": ORG,
      "catalog/scales.c4v": SCALE,
      "catalog/capabilities.c4v": CAPABILITIES,
    });
    const loaded = await compiler.load(files);
    expect(findings(loaded.diagnostics)).toEqual([
      "C4V-VAL-003 catalog/capabilities.c4v:0:44-0:54",
    ]);
    const widened = await compiler.update({
      upsert: [["catalog/scales.c4v", `propertyScale criticality "mittel", "kritisch"`]],
      delete: [],
    });
    expect(findings(widened.diagnostics)).toEqual([]);
    expect(widened).toStrictEqual(
      await compile(
        new Map([
          ...files,
          ["catalog/scales.c4v", `propertyScale criticality "mittel", "kritisch"`],
        ]),
      ),
    );
    const removed = await compiler.update({ upsert: [], delete: ["catalog/scales.c4v"] });
    expect(removed.model).not.toHaveProperty("propertyScales");
    expect(findings(removed.diagnostics)).toEqual([]);
  });
});
