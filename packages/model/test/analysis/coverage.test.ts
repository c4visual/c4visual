import { type CapabilityCoverage, type CapabilityKey, capabilityCoverage } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { capability, model, module, process, system } from "../builders";
import { musterMaschinenbau } from "../fixtures/muster-fertigung";

function coverageOf(
  coverage: readonly CapabilityCoverage[],
  key: CapabilityKey,
): CapabilityCoverage {
  const found = coverage.find((entry) => entry.capability === key);
  if (found === undefined) throw new Error(`No coverage for ${key}`);
  return found;
}

describe("capabilityCoverage on the example workspace", () => {
  const coverage = capabilityCoverage(musterMaschinenbau());

  test("lists every capability once, sorted by key", () => {
    const keys = coverage.map((entry) => entry.capability);
    expect(keys).toHaveLength(20);
    expect([...keys].sort()).toEqual(keys);
  });

  test("Qualitätsprüfung is the only gap; Fertigung aggregates it", () => {
    expect(coverage.filter((entry) => entry.status === "gap").map((e) => e.capability)).toEqual([
      "capability:qualitaetspruefung",
    ]);
    expect(coverageOf(coverage, "capability:qualitaetspruefung")).toEqual({
      capability: "capability:qualitaetspruefung",
      parent: "capability:fertigung",
      children: [],
      supportedBy: [],
      processes: [],
      aggregatedSupportedBy: [],
      aggregatedProcesses: [],
      systems: [],
      status: "gap",
      gaps: ["capability:qualitaetspruefung"],
    });
    const fertigung = coverageOf(coverage, "capability:fertigung");
    expect(fertigung.supportedBy).toEqual([]);
    expect(fertigung.aggregatedSupportedBy).toEqual(["element:erp.pps", "element:mes"]);
    expect(fertigung.systems).toEqual(["element:erp", "element:mes"]);
    expect(fertigung.aggregatedProcesses).toEqual(["process:plan_to_produce"]);
    expect(fertigung.gaps).toEqual(["capability:qualitaetspruefung"]);
  });

  test("Bestandsführung is supported twice: ERP Einkauf and WMS", () => {
    const entry = coverageOf(coverage, "capability:bestandsfuehrung");
    expect(entry.supportedBy).toEqual(["element:erp.einkauf", "element:wms"]);
    expect(entry.systems).toEqual(["element:erp", "element:wms"]);
    expect(entry.status).toBe("overlap");
  });

  test("a module and its own system count as one supporting system", () => {
    const entry = coverageOf(coverage, "capability:auftragsabwicklung");
    expect(entry.supportedBy).toEqual(["element:erp.vertrieb"]);
    expect(entry.processes).toEqual(["process:o2c"]);
    expect(entry.status).toBe("single");
  });

  test("is plain JSON", () => {
    expect(JSON.parse(JSON.stringify(coverage))).toStrictEqual(coverage);
  });
});

describe("capabilityCoverage", () => {
  test("parents aggregate support and processes of all descendants", () => {
    const coverage = capabilityCoverage(
      model(
        capability("l1"),
        capability("l2", { parent: "l1" }),
        capability("l3a", { parent: "l2" }),
        capability("l3b", { parent: "l2" }),
        system("erp", { supports: ["l1", "l3a"] }),
        module("erp.pps", { supports: ["l3a"] }),
        system("mes", { supports: ["l3a"] }),
        process("p", { department: "d", capabilities: ["l3b", "l2"] }),
      ),
    );
    expect(coverage.map((e) => [e.capability, e.status, e.gaps])).toEqual([
      ["capability:l1", "overlap", ["capability:l3b"]],
      ["capability:l2", "overlap", ["capability:l3b"]],
      ["capability:l3a", "overlap", []],
      ["capability:l3b", "gap", ["capability:l3b"]],
    ]);
    const l1 = coverageOf(coverage, "capability:l1");
    expect(l1.children).toEqual(["capability:l2"]);
    expect(l1.supportedBy).toEqual(["element:erp"]);
    expect(l1.aggregatedSupportedBy).toEqual(["element:erp", "element:erp.pps", "element:mes"]);
    expect(l1.systems).toEqual(["element:erp", "element:mes"]);
    expect(l1.processes).toEqual([]);
    expect(l1.aggregatedProcesses).toEqual(["process:p"]);
  });

  test("a parent whose children are all gaps is a gap itself", () => {
    const coverage = capabilityCoverage(
      model(capability("l1"), capability("a", { parent: "l1" }), capability("b", { parent: "l1" })),
    );
    expect(coverageOf(coverage, "capability:l1")).toMatchObject({
      status: "gap",
      gaps: ["capability:a", "capability:b"],
    });
  });

  test("ignores support for capabilities that do not exist", () => {
    const coverage = capabilityCoverage(model(capability("a"), system("erp", { supports: ["x"] })));
    expect(coverage.map((e) => e.capability)).toEqual(["capability:a"]);
  });
});
