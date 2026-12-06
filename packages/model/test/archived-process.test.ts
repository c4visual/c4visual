import { activeProcesses, isArchivedProcess, portfolioFields } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { processHandOffs } from "../src/analysis/process-handoffs";
import { pr003 } from "../src/rules/pr/pr-003";
import { vs002 } from "../src/rules/vs/vs-002";
import { vs003 } from "../src/rules/vs/vs-003";
import { vs004 } from "../src/rules/vs/vs-004";
import { vs005 } from "../src/rules/vs/vs-005";
import { vs006 } from "../src/rules/vs/vs-006";
import { vs007 } from "../src/rules/vs/vs-007";
import { model, process, range, system, transactionData } from "./builders";
import { proc, withStream } from "./rules/vs/fixture";

// An archived process: `lifecycle end_of_life` on a process (spec §5 and §13, spec 1.3, ADR-0009
// update 2026-12-06, #272). It leaves the hand-offs, the value-stream findings and C4V-PR-003.

const ARCHIVED = { properties: { lifecycle: "end_of_life" } } as const;

describe("lifecycle on a process", () => {
  test("lifecycle and lifecycle_until are well-known on processes, nothing else is", () => {
    const p = process("p", {
      department: "x",
      properties: {
        lifecycle: "phase_out",
        lifecycle_until: "2027-06-30",
        criticality: "high",
      },
    });
    expect(portfolioFields(model(p), p)).toEqual([
      { key: "lifecycle", type: "value", raw: "phase_out", value: "phase_out" },
      { key: "lifecycle_until", type: "date", raw: "2027-06-30", value: "2027-06-30" },
    ]);
  });

  test("only end_of_life archives; other values, none and other kinds do not", () => {
    const archived = process("a", { department: "x", ...ARCHIVED });
    const phaseOut = process("b", { department: "x", properties: { lifecycle: "phase_out" } });
    const plain = process("c", { department: "x" });
    const retired = system("erp", ARCHIVED);
    const m = model(archived, phaseOut, plain, retired);
    expect(isArchivedProcess(m, archived)).toBe(true);
    expect(isArchivedProcess(m, phaseOut)).toBe(false);
    expect(isArchivedProcess(m, plain)).toBe(false);
    expect(isArchivedProcess(m, retired)).toBe(false);
    expect(activeProcesses(m).map((p) => p.key)).toEqual(["process:b", "process:c"]);
  });

  test("under a declared lifecycle scale only the value written end_of_life archives", () => {
    const archived = process("a", { department: "x", ...ARCHIVED });
    const own = process("b", { department: "x", properties: { lifecycle: "abgeschaltet" } });
    const base = model(archived, own);
    const scaled = {
      ...base,
      propertyScales: {
        lifecycle: {
          property: "lifecycle",
          values: ["aktiv", "abgeschaltet", "end_of_life"],
          provenance: { file: "catalog/scales.c4v", range: range(0), selectionRange: range(0) },
        },
      },
    };
    expect(isArchivedProcess(scaled, archived)).toBe(true);
    expect(isArchivedProcess(scaled, own)).toBe(false);
  });
});

describe("an archived process leaves the hand-offs", () => {
  const m = withStream(
    proc("erfassen", {
      stages: ["o2c.auftrag"],
      writes: ["kundenauftrag"],
      triggers: ["alt"],
      notTriggers: ["alt"],
    }),
    proc("alt", {
      ...ARCHIVED,
      stages: ["o2c.versand"],
      reads: ["kundenauftrag"],
      triggers: ["liefern"],
    }),
    proc("liefern", { stages: ["o2c.versand"] }),
  );
  const handOffs = processHandOffs(m);

  test("it is no follow-up, decline, predecessor or hint of another process", () => {
    expect(handOffs["process:erfassen"]).toEqual({
      places: [{ valueStream: "valueStream:o2c", stage: "stage:o2c.auftrag", order: 1 }],
      followUps: [],
      predecessors: [],
      declined: [],
      hints: [],
    });
    expect(handOffs["process:liefern"]?.predecessors).toEqual([]);
  });

  test("its own entry is empty, its place included", () => {
    expect(handOffs["process:alt"]).toEqual({
      places: [],
      followUps: [],
      predecessors: [],
      declined: [],
      hints: [],
    });
  });

  test("it gets no hint and gives none (C4V-VS-004)", () => {
    expect(vs004.check(m)).toEqual([]);
  });

  test("a stage only it sits on is empty (C4V-VS-005)", () => {
    const only = withStream(
      proc("erfassen", { stages: ["o2c.angebot"] }),
      proc("liefern", { stages: ["o2c.auftrag"] }),
      proc("alt", { ...ARCHIVED, stages: ["o2c.versand"] }),
    );
    expect(vs005.check(only).map((d) => d.target)).toEqual(["stage:o2c.versand"]);
  });
});

describe("an archived process gets no value-stream finding", () => {
  test("C4V-VS-002, -003, -006 and -007 skip it", () => {
    const m = withStream(
      proc("alt", {
        ...ARCHIVED,
        stages: ["o2c.angebot", "o2c.auftrag"],
        triggers: ["alt", "neu"],
        notTriggers: ["neu"],
      }),
      proc("neu", { stages: ["o2c.versand"] }),
      proc("ohne", { ...ARCHIVED }),
    );
    for (const rule of [vs002, vs003, vs006, vs007]) expect(rule.check(m), rule.code).toEqual([]);
  });
});

describe("an archived process has no Medienbruch (C4V-PR-003)", () => {
  const steps = [
    { id: "w", system: "a", writes: ["d"], line: 4 },
    { id: "r", system: "b", reads: ["d"], line: 5 },
  ];
  test("the same steps give one while the process is active", () => {
    const elements = [system("a"), system("b"), transactionData("d")];
    expect(pr003.check(model(...elements, process("p", { department: "x", steps })))).toHaveLength(
      1,
    );
    expect(
      pr003.check(model(...elements, process("p", { department: "x", steps, ...ARCHIVED }))),
    ).toEqual([]);
  });
});
