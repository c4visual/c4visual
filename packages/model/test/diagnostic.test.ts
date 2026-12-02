import { compareDiagnostics, type Diagnostic, SEVERITIES } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { range } from "./builders";

const at = (file: string, line: number, character = 0) => ({
  file,
  range: range(line, character, character + 3),
});

describe("Diagnostic", () => {
  test("is plain JSON: code, severity, params, target, source, no message", () => {
    const diagnostic: Diagnostic = {
      code: "C4V-MD-002",
      severity: "error",
      params: { group: "data:material.dispo", systems: ["element:erp", "element:plm"], count: 2 },
      target: "data:material.dispo",
      source: at("catalog/masterdata.c4v", 17, 2),
    };
    expect(JSON.parse(JSON.stringify(diagnostic))).toStrictEqual(diagnostic);
    expect(Object.keys(diagnostic).sort()).toEqual([
      "code",
      "params",
      "severity",
      "source",
      "target",
    ]);
  });

  test("severities are error, warning, info", () => {
    expect(SEVERITIES).toEqual(["error", "warning", "info"]);
  });
});

describe("compareDiagnostics", () => {
  const base = { severity: "warning", params: {} } as const;

  test("orders by source (none first, then file and range), code, target, params", () => {
    const sorted: Diagnostic[] = [
      { ...base, code: "C4V-ORG-002" },
      { ...base, code: "C4V-IF-001", source: at("catalog/interfaces.c4v", 3) },
      { ...base, code: "C4V-IF-002", source: at("catalog/interfaces.c4v", 3) },
      { ...base, code: "C4V-IF-001", source: at("catalog/interfaces.c4v", 3, 4) },
      { ...base, code: "C4V-IF-001", source: at("catalog/interfaces.c4v", 12) },
      { ...base, code: "C4V-MD-003", source: at("catalog/masterdata.c4v", 1) },
      {
        ...base,
        code: "C4V-MD-003",
        source: at("catalog/masterdata.c4v", 1),
        target: "data:kunde",
      },
      {
        ...base,
        code: "C4V-MD-003",
        source: at("catalog/masterdata.c4v", 1),
        target: "data:kunde",
        params: { consumer: "element:mes" },
      },
      {
        ...base,
        code: "C4V-MD-003",
        source: at("catalog/masterdata.c4v", 1),
        target: "data:kunde",
        params: { consumer: "element:webshop" },
      },
      { ...base, code: "C4V-LOC-001", source: at("departments/einkauf/einkauf.c4v", 0) },
    ];
    expect([...sorted].reverse().sort(compareDiagnostics)).toEqual(sorted);
  });

  test("compares ranges by start, then end", () => {
    const short: Diagnostic = { ...base, code: "C4V-PR-003", source: at("a.c4v", 2, 4) };
    const long: Diagnostic = { ...short, source: { file: "a.c4v", range: range(2, 4, 9) } };
    expect(compareDiagnostics(short, long)).toBeLessThan(0);
    expect(compareDiagnostics(long, short)).toBeGreaterThan(0);
  });

  test("treats params with different property order as equal", () => {
    const a: Diagnostic = { ...base, code: "C4V-PR-003", params: { from: "x", to: "y" } };
    const b: Diagnostic = { ...base, code: "C4V-PR-003", params: { to: "y", from: "x" } };
    expect(compareDiagnostics(a, b)).toBe(0);
  });
});
