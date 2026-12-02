import { compile } from "@c4visual/engine";
import type { FileSet } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { at, fileSet } from "./helpers";

// The builder drops a closed-set value it does not know (asset `kind`, `level` outside 0-4,
// process `category`, interface `trigger`). Where the value feeds an analysis, the drop changes
// the analysis: here C4V-OT-001 (shop floor connected directly to a level-4 system), which
// depends on the ISA-95 level that `kind` and `level` set. C4V-VAL-001 reports every such drop at
// the value, so no analysis change goes unreported (and the ADR-0021 gate sees a new error).

const ORG = `company muster "Muster GmbH" { }`;
const IT = `department it "IT" { role admin "Admin" { uses erp, ot } }`;
const OT_FILE = "catalog/ot.c4v";

/** A workspace with one OT element `ot` connected directly to the ERP (level 4). */
function workspace(otElement: string): FileSet {
  return fileSet({
    "catalog/org.c4v": ORG,
    "catalog/systems.c4v": `system erp "ERP" { category erp owner it }`,
    [OT_FILE]: [
      otElement,
      `interface ot_erp ot -> erp "Maschinendaten" { protocol opcua trigger event }`,
    ].join("\n"),
    "departments/it/it.c4v": IT,
  });
}

async function codes(files: FileSet): Promise<string[]> {
  return (await compile(files)).diagnostics.map((d) => `${d.code} ${d.target ?? "-"}`);
}

describe("a misspelled closed value is reported where it drops C4V-OT-001", () => {
  const cases = [
    {
      name: "asset kind without a level (kind default: plc -> level 1)",
      correct: `asset ot "SPS" { kind plc }`,
      misspelled: `asset ot "SPS" { kind plcc }`,
      keyword: "kind",
      value: "plcc",
      range: "0:22-0:26",
      suggestion: "plc",
    },
    {
      name: "asset level outside 0-4 on a kind without a default",
      correct: `asset ot "Anlage" { kind other level 1 }`,
      misspelled: `asset ot "Anlage" { kind other level 11 }`,
      keyword: "level",
      value: "11",
      range: "0:37-0:39",
      suggestion: "1",
    },
    {
      name: "system level outside 0-4 (falls back to the category default 4)",
      correct: `system ot "Leitstand" { category other owner it level 1 }`,
      misspelled: `system ot "Leitstand" { category other owner it level 11 }`,
      keyword: "level",
      value: "11",
      range: "0:54-0:56",
      suggestion: "1",
    },
  ];

  for (const { name, correct, misspelled, keyword, value, range, suggestion } of cases) {
    test(name, async () => {
      expect(await codes(workspace(correct))).toContain("C4V-OT-001 interface:ot_erp");

      const typo = await compile(workspace(misspelled));
      const codesOfTypo = typo.diagnostics.map((d) => d.code);
      // The builder still drops the value, so the OT-001 warning goes; the error takes its place.
      expect(codesOfTypo).not.toContain("C4V-OT-001");
      const found = typo.diagnostics.filter((d) => d.code === "C4V-VAL-001");
      expect(found.map((d) => ({ ...d, source: d.source && at(d.source.range) }))).toEqual([
        {
          code: "C4V-VAL-001",
          severity: "error",
          params: { value, keyword, expected: expect.any(Array), suggestion },
          target: "element:ot",
          source: range,
        },
      ]);
      expect(found[0]?.source?.file).toBe(OT_FILE);
    });
  }
});

describe("misspelled closed values without an analysis effect are reported too", () => {
  test("process category and interface trigger: dropped from the model, reported at the value", async () => {
    const files = (trigger: string, category: string): FileSet =>
      fileSet({
        "catalog/org.c4v": ORG,
        "catalog/systems.c4v": [
          `system erp "ERP" { category erp owner it }`,
          `system mes "MES" { category mes owner it }`,
          `interface erp_mes erp -> mes "Auftraege" { protocol rest trigger ${trigger} }`,
        ].join("\n"),
        "departments/it/it.c4v": [
          `department it "IT" {`,
          `  role admin "Admin" { uses erp, mes }`,
          `  process p "P" { category ${category} }`,
          `}`,
        ].join("\n"),
      });
    const right = await compile(files("event", "core"));
    const typo = await compile(files("manchmal", "kern"));
    // The model stays well-formed: both values are dropped, as before.
    expect(right.model.elements["interface:erp_mes"]?.trigger).toEqual({ kind: "event" });
    expect(typo.model.elements["interface:erp_mes"]?.trigger).toBeUndefined();
    expect(right.model.elements["process:p"]?.category).toBe("core");
    expect(typo.model.elements["process:p"]?.category).toBeUndefined();
    // No rule or analysis reads these values; the only new findings are the two errors.
    expect(right.diagnostics.filter((d) => d.code === "C4V-VAL-001")).toEqual([]);
    expect(
      typo.diagnostics
        .filter((d) => d.code === "C4V-VAL-001")
        .map((d) => [d.params.keyword, d.params.value, d.target]),
    ).toEqual([
      ["trigger", "manchmal", "interface:erp_mes"],
      ["category", "kern", "process:p"],
    ]);
    expect(typo.diagnostics.filter((d) => d.code !== "C4V-VAL-001").map((d) => d.code)).toEqual(
      right.diagnostics.map((d) => d.code),
    );
  });
});
