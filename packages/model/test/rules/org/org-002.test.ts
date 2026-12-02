import { describe, expect, test } from "vitest";
import { org002 } from "../../../src/rules/org/org-002";
import { company, department, model, range } from "../../builders";

describe("C4V-ORG-002: exactly one company", () => {
  test("one company has no finding", () => {
    expect(org002.check(model(company("muster"), department("it")))).toEqual([]);
  });

  test("no company is a workspace-level finding without target and source", () => {
    expect(org002.check(model(department("it")))).toStrictEqual([
      { code: "C4V-ORG-002", severity: "error", params: { companies: 0 } },
    ]);
    expect(org002.check(model())).toHaveLength(1);
  });

  test("several companies: every declaration gets a finding with the count", () => {
    const findings = org002.check(
      model(company("zweite", { file: "catalog/z.c4v" }), company("muster", { line: 4 })),
    );
    expect(findings).toStrictEqual([
      {
        code: "C4V-ORG-002",
        severity: "error",
        params: { companies: 2 },
        target: "org:muster",
        source: { file: "catalog/organization.c4v", range: range(4) },
      },
      {
        code: "C4V-ORG-002",
        severity: "error",
        params: { companies: 2 },
        target: "org:zweite",
        source: { file: "catalog/z.c4v", range: range(0) },
      },
    ]);
  });
});
