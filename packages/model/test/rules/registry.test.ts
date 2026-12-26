import { compareDiagnostics, RULES, runRules } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { company, department, iface, model, system } from "../builders";
import { musterMasterData } from "../fixtures/muster-master-data";

describe("RULES", () => {
  test("holds every rule once, in code order", () => {
    const codes = RULES.map((rule) => rule.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes).toEqual([...codes].sort());
    for (const code of codes) expect(code).toMatch(/^C4V-[A-Z]+-\d{3}$/);
    expect(codes).toEqual(
      expect.arrayContaining([
        "C4V-CAP-001",
        "C4V-DOC-001",
        "C4V-DOC-002",
        "C4V-DOC-003",
        "C4V-DOC-005",
        "C4V-DOC-006",
        "C4V-IF-001",
        "C4V-IF-002",
        "C4V-IF-003",
        "C4V-KPI-001",
        "C4V-KPI-002",
        "C4V-KPI-003",
        "C4V-KPI-004",
        "C4V-KPI-005",
        "C4V-KPI-006",
        "C4V-KPI-007",
        "C4V-KPI-008",
        "C4V-KPI-009",
        "C4V-KPI-010",
        "C4V-KPI-011",
        "C4V-KPI-012",
        "C4V-KPI-013",
        "C4V-KPI-014",
        "C4V-KPI-015",
        "C4V-LOC-001",
        "C4V-LOC-002",
        "C4V-MD-001",
        "C4V-MD-002",
        "C4V-MD-003",
        "C4V-MD-004",
        "C4V-MD-005",
        "C4V-MD-006",
        "C4V-MD-007",
        "C4V-MD-008",
        "C4V-MD-009",
        "C4V-MD-010",
        "C4V-ORG-001",
        "C4V-ORG-002",
        "C4V-OT-001",
        "C4V-PR-003",
        "C4V-PR-005",
        "C4V-PR-006",
        "C4V-PR-009",
        "C4V-PR-010",
        "C4V-PR-011",
        "C4V-SRC-001",
        "C4V-SRC-002",
        "C4V-SRC-003",
        "C4V-SRC-004",
        "C4V-SRC-005",
        "C4V-SRC-006",
        "C4V-SRC-007",
        "C4V-SRC-008",
        "C4V-SRC-009",
        "C4V-SRC-010",
        "C4V-SRC-011",
        "C4V-SRC-012",
        "C4V-SRC-013",
        "C4V-SRC-014",
        "C4V-SRC-015",
        "C4V-SRC-016",
        "C4V-SRC-017",
        "C4V-SRC-018",
        "C4V-SRC-019",
        "C4V-SRC-020",
        "C4V-SYS-001",
        "C4V-SYS-002",
        "C4V-VS-001",
        "C4V-VS-002",
        "C4V-VS-003",
        "C4V-VS-004",
        "C4V-VS-005",
        "C4V-VS-006",
        "C4V-VS-007",
        "C4V-VS-008",
        "C4V-VS-009",
      ]),
    );
  });

  test("severities follow spec §15", () => {
    const severities = Object.fromEntries(RULES.map((rule) => [rule.code, rule.severity]));
    expect(severities).toMatchObject({
      "C4V-CAP-001": "info",
      "C4V-DOC-001": "error",
      "C4V-DOC-002": "info",
      "C4V-DOC-003": "warning",
      "C4V-DOC-005": "warning",
      "C4V-DOC-006": "warning",
      "C4V-OT-001": "warning",
      "C4V-PR-003": "warning",
      "C4V-PR-005": "warning",
      "C4V-PR-006": "error",
      "C4V-PR-009": "error",
      "C4V-PR-010": "warning",
      "C4V-PR-011": "warning",
      "C4V-IF-001": "warning",
      "C4V-IF-002": "info",
      "C4V-IF-003": "error",
      "C4V-KPI-001": "warning",
      "C4V-KPI-002": "info",
      "C4V-KPI-003": "error",
      "C4V-KPI-004": "warning",
      "C4V-KPI-005": "error",
      "C4V-KPI-006": "warning",
      "C4V-KPI-007": "warning",
      "C4V-KPI-008": "warning",
      "C4V-KPI-009": "warning",
      "C4V-KPI-010": "info",
      "C4V-KPI-011": "warning",
      "C4V-KPI-012": "warning",
      "C4V-KPI-013": "warning",
      "C4V-KPI-014": "error",
      "C4V-KPI-015": "warning",
      "C4V-LOC-001": "warning",
      "C4V-LOC-002": "warning",
      "C4V-MD-001": "error",
      "C4V-MD-002": "error",
      "C4V-MD-003": "warning",
      "C4V-MD-004": "warning",
      "C4V-MD-005": "error",
      "C4V-MD-006": "error",
      "C4V-MD-007": "error",
      "C4V-MD-008": "info",
      "C4V-MD-009": "info",
      "C4V-MD-010": "info",
      "C4V-ORG-001": "error",
      "C4V-ORG-002": "error",
      "C4V-SRC-001": "warning",
      "C4V-SRC-002": "warning",
      "C4V-SRC-003": "warning",
      "C4V-SRC-004": "warning",
      "C4V-SRC-005": "warning",
      "C4V-SRC-006": "error",
      "C4V-SRC-007": "info",
      "C4V-SRC-008": "error",
      "C4V-SRC-009": "info",
      "C4V-SRC-010": "info",
      "C4V-SRC-011": "warning",
      "C4V-SRC-012": "info",
      "C4V-SRC-013": "warning",
      "C4V-SRC-014": "error",
      "C4V-SRC-015": "info",
      "C4V-SRC-016": "warning",
      "C4V-SRC-017": "warning",
      "C4V-SRC-018": "warning",
      "C4V-SRC-019": "warning",
      "C4V-SRC-020": "info",
      "C4V-SYS-001": "warning",
      "C4V-SYS-002": "info",
      "C4V-VS-001": "warning",
      "C4V-VS-002": "warning",
      "C4V-VS-003": "warning",
      "C4V-VS-004": "info",
      "C4V-VS-005": "info",
      "C4V-VS-006": "info",
      "C4V-VS-007": "warning",
      "C4V-VS-008": "warning",
      "C4V-VS-009": "warning",
    });
  });
});

describe("runRules", () => {
  const faulty = model(
    department("a", { partOf: "a" }),
    system("erp"),
    system("einkauf.erp", { local: true }),
    iface("loop", "erp", "erp", { protocol: "manual" }),
  );

  test("returns the findings of all rules, sorted, each with its rule's code and severity", () => {
    const findings = runRules(faulty);
    expect(findings).toEqual([...findings].sort(compareDiagnostics));
    expect(new Set(findings.map((d) => d.code))).toEqual(
      new Set([
        "C4V-IF-001",
        "C4V-IF-002",
        "C4V-IF-003",
        "C4V-LOC-001",
        "C4V-LOC-002",
        "C4V-ORG-001",
        "C4V-ORG-002",
        "C4V-SYS-001",
        "C4V-SYS-002",
      ]),
    );
    const severity = new Map(RULES.map((rule) => [rule.code, rule.severity]));
    for (const finding of findings) expect(finding.severity).toBe(severity.get(finding.code));
  });

  test("runs only the given rules", () => {
    const org = RULES.filter((rule) => rule.code.startsWith("C4V-ORG-"));
    expect(runRules(faulty, org).map((d) => d.code)).toEqual(["C4V-ORG-002", "C4V-ORG-001"]);
    expect(runRules(model(company("muster")), [])).toEqual([]);
  });
});

describe("Stammdaten rules", () => {
  test("on the example's master data only C4V-MD-003 fires, once: webshop ← Kundenstamm", () => {
    const md = RULES.filter((rule) => rule.code.startsWith("C4V-MD-"));
    expect(runRules(musterMasterData(), md).map((d) => [d.code, d.target, d.params])).toEqual([
      ["C4V-MD-003", "data:kunde", { data: "data:kunde", consumer: "element:webshop" }],
    ]);
  });
});
