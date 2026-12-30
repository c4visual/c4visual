import { describe, expect, test } from "vitest";
import { val007 } from "../../../src/rules/val/val-007";
import { model, module, process, range, role, system } from "../../builders";

describe("C4V-VAL-007: end-of-life system that processes still use", () => {
  const o2c = process("o2c", {
    department: "vertrieb",
    steps: [{ id: "auftrag", system: "altsystem" }],
  });

  test("an end-of-life system with a process step on it is an info", () => {
    const found = val007.check(
      model(system("altsystem", { line: 4, properties: { lifecycle: "end_of_life" } }), o2c),
    );
    expect(found).toStrictEqual([
      {
        code: "C4V-VAL-007",
        severity: "info",
        params: { system: "element:altsystem" },
        target: "element:altsystem",
        source: { file: "catalog/systems.c4v", range: range(4) },
      },
    ]);
  });

  test("a step on one of its parts counts for the system", () => {
    const found = val007.check(
      model(
        system("erp", { properties: { lifecycle: "end_of_life" } }),
        module("erp.pps"),
        process("p2p", { department: "einkauf", steps: [{ id: "bedarf", system: "erp.pps" }] }),
      ),
    );
    expect(found.map((finding) => finding.target)).toEqual(["element:erp"]);
  });

  test("an archived process does not use it, one beside it that runs does (#784)", () => {
    const ended = system("altsystem", { properties: { lifecycle: "end_of_life" } });
    const archived = process("alt", {
      department: "vertrieb",
      properties: { lifecycle: "end_of_life" },
      steps: [{ id: "fax", system: "altsystem" }],
    });
    expect(val007.check(model(ended, archived))).toEqual([]);
    expect(val007.check(model(ended, archived, o2c))).toHaveLength(1);
  });

  test("off without the key, for other phases, and when only roles use the system", () => {
    expect(val007.check(model(system("altsystem"), o2c))).toEqual([]);
    expect(
      val007.check(model(system("altsystem", { properties: { lifecycle: "phase_out" } }), o2c)),
    ).toEqual([]);
    expect(
      val007.check(
        model(
          system("altsystem", { properties: { lifecycle: "end_of_life" } }),
          role("vertrieb.innendienst", { uses: ["altsystem"] }),
        ),
      ),
    ).toEqual([]);
  });
});
