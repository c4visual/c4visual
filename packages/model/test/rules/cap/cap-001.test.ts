import { describe, expect, test } from "vitest";
import { cap001 } from "../../../src/rules/cap/cap-001";
import { capability, model, module, process, range, system } from "../../builders";
import { musterMaschinenbau } from "../../fixtures/muster-fertigung";

describe("C4V-CAP-001 leaf capability without support", () => {
  test("is an info", () => {
    expect(cap001.code).toBe("C4V-CAP-001");
    expect(cap001.severity).toBe("info");
  });

  test("fires exactly for qualitaetspruefung in the example", () => {
    const m = musterMaschinenbau();
    const qualitaetspruefung = m.elements["capability:qualitaetspruefung"];
    expect(cap001.check(m)).toEqual([
      {
        code: "C4V-CAP-001",
        severity: "info",
        params: { capability: "capability:qualitaetspruefung" },
        target: "capability:qualitaetspruefung",
        source: {
          file: "catalog/capabilities.c4v",
          range: qualitaetspruefung?.provenance.selectionRange,
        },
      },
    ]);
  });

  test("reports leaves only: parents aggregate their children", () => {
    const m = model(
      capability("l1", { line: 1 }),
      capability("covered", { parent: "l1", line: 2 }),
      capability("gap", { parent: "l1", line: 3 }),
      capability("empty_parent", { line: 4 }),
      capability("gap_child", { parent: "empty_parent", line: 5 }),
      capability("lonely", { line: 6 }),
      module("erp.pps", { supports: ["covered"] }),
      system("erp"),
    );
    const finding = (key: string, line: number) => ({
      code: "C4V-CAP-001",
      severity: "info",
      params: { capability: key },
      target: key,
      source: { file: "catalog/capabilities.c4v", range: range(line) },
    });
    expect(cap001.check(m)).toEqual([
      finding("capability:gap", 3),
      finding("capability:gap_child", 5),
      finding("capability:lonely", 6),
    ]);
  });

  test("a process alone does not support a capability; a local system does", () => {
    const m = model(
      capability("a"),
      capability("b"),
      process("p", { department: "x", capabilities: ["a"] }),
      system("x.tool", { local: true, supports: ["b"] }),
    );
    expect(cap001.check(m).map((d) => d.target)).toEqual(["capability:a"]);
  });
});
