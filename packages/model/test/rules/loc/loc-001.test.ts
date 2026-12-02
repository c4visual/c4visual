import { describe, expect, test } from "vitest";
import { loc001 } from "../../../src/rules/loc/loc-001";
import {
  group,
  iface,
  masterData,
  model,
  module,
  process,
  range,
  role,
  system,
  transactionData,
} from "../../builders";

describe("C4V-LOC-001: local element awaiting review", () => {
  test("a local system is a warning naming its department", () => {
    const local = system("einkauf.lieferantenbewertung", { local: true, line: 12 });
    expect(loc001.check(model(local))).toStrictEqual([
      {
        code: "C4V-LOC-001",
        severity: "warning",
        params: { element: "element:einkauf.lieferantenbewertung", department: "org:einkauf" },
        target: "element:einkauf.lieferantenbewertung",
        source: { file: "departments/einkauf/einkauf.c4v", range: range(12) },
      },
    ]);
  });

  test("every local kind is reported: system, interface, masterData, transactionData", () => {
    const findings = loc001.check(
      model(
        system("einkauf.tool", { local: true, line: 1 }),
        iface("einkauf.export", "erp", "einkauf.tool", { local: true, line: 2 }),
        masterData("einkauf.rabatte", { local: true, line: 3 }),
        transactionData("produktion.schichten", { local: true }),
      ),
    );
    expect(findings.map((d) => d.params)).toEqual([
      { element: "element:einkauf.tool", department: "org:einkauf" },
      { element: "interface:einkauf.export", department: "org:einkauf" },
      { element: "data:einkauf.rabatte", department: "org:einkauf" },
      { element: "data:produktion.schichten", department: "org:produktion" },
    ]);
  });

  test("catalog elements, parts of local elements, roles and processes are not reported", () => {
    const fine = model(
      system("erp"),
      masterData("material", { leading: "erp" }),
      // Reviewed together with their local element.
      module("einkauf.tool.auswertung", { local: true }),
      group("einkauf.rabatte.staffel", { local: true }),
      role("einkauf.einkaeufer"),
      process("p2p", { department: "einkauf" }),
    );
    expect(loc001.check(fine)).toEqual([]);
  });
});
