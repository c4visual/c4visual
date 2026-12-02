import { describe, expect, test } from "vitest";
import { sys001 } from "../../../src/rules/sys/sys-001";
import { model, module, range, system } from "../../builders";

describe("C4V-SYS-001: internal system without owner", () => {
  test("an internal system without owner is a warning", () => {
    expect(sys001.check(model(system("erp", { line: 3 }), module("erp.pps")))).toStrictEqual([
      {
        code: "C4V-SYS-001",
        severity: "warning",
        params: { system: "element:erp" },
        target: "element:erp",
        source: { file: "catalog/systems.c4v", range: range(3) },
      },
    ]);
  });

  test("systems with owner, external systems and local systems are fine", () => {
    const fine = model(
      system("erp", { owner: "it" }),
      system("speditionsportal", { external: true }),
      // A local system's owner defaults to the declaring department.
      system("einkauf.bewertung", { local: true }),
    );
    expect(sys001.check(fine)).toEqual([]);
  });

  test("findings are sorted by source", () => {
    const findings = sys001.check(
      model(system("b", { line: 1 }), system("a", { line: 2 }), system("c", { file: "a.c4v" })),
    );
    expect(findings.map((d) => d.target)).toEqual(["element:c", "element:b", "element:a"]);
  });
});
