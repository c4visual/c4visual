import { merge } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { ast, propertyValueDiagnostics } from "../src/index.js";
import { build, buildClean } from "./build-helpers.js";
import { only, summary } from "./link-helpers.js";

// `propertyScale` (spec §5): the values of a property from lowest to highest. The builder
// takes the scales of catalog files; a value outside its property's scale is C4V-VAL-003
// (`propertyValueDiagnostics`, after the merge); one in a department file is C4V-FILE-002.

const SCALE = `propertyScale criticality "niedrig", "mittel", "hoch"`;

/** The C4V-VAL-003 findings of the files, with the scales the merge keeps. */
async function outsideScale(files: Readonly<Record<string, string>>): Promise<unknown[]> {
  const built = await build(files);
  const { model } = merge(built.partials);
  return summary(propertyValueDiagnostics(built.workspace.files, model));
}

describe("propertyScale: syntax and builder", () => {
  test("a catalog file declares the values in order, keyed by an identifier or a string", async () => {
    const built = await buildClean({
      "catalog/scales.c4v": `${SCALE}\npropertyScale "contract end" "2026", "2027"`,
    });
    const [partial] = built.partials;
    expect(partial?.elements).toEqual([]);
    expect(partial?.propertyScales).toEqual([
      {
        property: "criticality",
        values: ["niedrig", "mittel", "hoch"],
        provenance: {
          file: "catalog/scales.c4v",
          range: { start: { line: 0, character: 0 }, end: { line: 0, character: 53 } },
          selectionRange: { start: { line: 0, character: 14 }, end: { line: 0, character: 25 } },
        },
      },
      {
        property: "contract end",
        values: ["2026", "2027"],
        provenance: {
          file: "catalog/scales.c4v",
          range: { start: { line: 1, character: 0 }, end: { line: 1, character: 43 } },
          selectionRange: { start: { line: 1, character: 14 }, end: { line: 1, character: 28 } },
        },
      },
    ]);
  });

  test("a file without scales has no propertyScales", async () => {
    const built = await buildClean({ "catalog/x.c4v": `capability c "C"` });
    expect(built.partials[0]).not.toHaveProperty("propertyScales");
  });

  test("it needs at least one value and sits at the top level only", async () => {
    const withoutValues = await build({ "catalog/x.c4v": `propertyScale criticality` });
    expect(withoutValues.workspace.diagnostics.map((d) => d.code)).toEqual(["C4V-SYN-001"]);
    const inBlock = await build({
      "catalog/x.c4v": `capability c "C" { ${SCALE} }`,
    });
    expect(inBlock.workspace.diagnostics.map((d) => d.code)).toContain("C4V-SYN-001");
  });

  test("in a department file it is C4V-FILE-002 at its key and does not count", async () => {
    const built = await build({
      "departments/einkauf/einkauf.c4v": `department einkauf "Einkauf" {}\n${SCALE}`,
    });
    expect(only(built.workspace, "C4V-FILE-002")).toEqual([
      {
        code: "C4V-FILE-002",
        params: { kind: "propertyScale", id: "criticality" },
        at: "departments/einkauf/einkauf.c4v:1:14",
      },
    ]);
    expect(built.partials[0]).not.toHaveProperty("propertyScales");
    const declarations = built.workspace.files[0]?.ast.declarations ?? [];
    expect(declarations.filter(ast.isPropertyScale)).toHaveLength(1);
  });
});

describe("C4V-VAL-003: a property value outside its scale", () => {
  test("values on the scale and properties without a scale are fine", async () => {
    expect(
      await outsideScale({
        "catalog/scales.c4v": SCALE,
        "catalog/capabilities.c4v": `capability a "A" { properties { criticality "hoch" gdpr "x" } }`,
      }),
    ).toEqual([]);
  });

  test("no scale, no check", async () => {
    expect(
      await outsideScale({
        "catalog/capabilities.c4v": `capability a "A" { properties { criticality "kritisch" } }`,
      }),
    ).toEqual([]);
  });

  test("a value outside is a warning at the value, targeting its element, in every file", async () => {
    const built = await build({
      "catalog/scales.c4v": SCALE,
      "catalog/capabilities.c4v": `capability a "A" {\n  properties { criticality "Hoch" }\n}`,
      "departments/einkauf/einkauf.c4v": `department einkauf "Einkauf" {
  local system tabelle "Tabelle" { properties { criticality "kritisch" } }
}`,
    });
    const { model } = merge(built.partials);
    const diagnostics = propertyValueDiagnostics(built.workspace.files, model);
    expect(diagnostics.map((d) => d.severity)).toEqual(["warning", "warning"]);
    expect(diagnostics[0]?.source.range).toEqual({
      start: { line: 1, character: 27 },
      end: { line: 1, character: 33 },
    });
    expect(summary(diagnostics)).toEqual([
      {
        code: "C4V-VAL-003",
        params: {
          value: "Hoch",
          property: "criticality",
          expected: ["niedrig", "mittel", "hoch"],
          suggestion: "hoch",
        },
        at: "catalog/capabilities.c4v:1:27",
        target: "capability:a",
      },
      {
        code: "C4V-VAL-003",
        params: {
          value: "kritisch",
          property: "criticality",
          expected: ["niedrig", "mittel", "hoch"],
        },
        at: "departments/einkauf/einkauf.c4v:1:60",
        target: "element:einkauf.tabelle",
      },
    ]);
  });

  test("only the value that counts is checked: the first one per key of a block", async () => {
    expect(
      await outsideScale({
        "catalog/scales.c4v": SCALE,
        "catalog/x.c4v": `capability a "A" {
  properties { criticality "hoch" }
  properties { criticality "sehr hoch" }
}`,
      }),
    ).toEqual([]);
  });

  test("a part is checked as itself; a department contribution's properties are not", async () => {
    const findings = await outsideScale({
      "catalog/scales.c4v": SCALE,
      "catalog/systems.c4v": `system erp "ERP" { module pps "PPS" { properties { criticality "max" } } }`,
      "departments/einkauf/a.c4v": `department einkauf "Einkauf" {}`,
      "departments/einkauf/b.c4v": `department einkauf { properties { criticality "max" } }`,
    });
    expect(findings).toEqual([
      expect.objectContaining({ at: "catalog/systems.c4v:0:63", target: "element:erp.pps" }),
    ]);
  });

  test("the first scale of a property counts (the merge reports the others)", async () => {
    const built = await build({
      "catalog/a.c4v": SCALE,
      "catalog/b.c4v": `propertyScale criticality "low", "high"\ncapability c "C" { properties { criticality "low" } }`,
    });
    const { model, diagnostics } = merge(built.partials);
    expect(diagnostics.map((d) => d.code)).toEqual(["C4V-VAL-004"]);
    expect(summary(propertyValueDiagnostics(built.workspace.files, model))).toEqual([
      expect.objectContaining({ params: expect.objectContaining({ value: "low" }) }),
    ]);
  });
});
