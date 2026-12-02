import { describe, expect, test } from "vitest";
import { sys002 } from "../../../src/rules/sys/sys-002";
import {
  actor,
  asset,
  component,
  container,
  department,
  iface,
  masterData,
  model,
  module,
  process,
  range,
  role,
  system,
} from "../../builders";

describe("C4V-SYS-002: system not used by any role, actor, department or process", () => {
  test("an unused system is an info", () => {
    expect(sys002.check(model(system("altsystem", { line: 2 })))).toStrictEqual([
      {
        code: "C4V-SYS-002",
        severity: "info",
        params: { system: "element:altsystem" },
        target: "element:altsystem",
        source: { file: "catalog/systems.c4v", range: range(2) },
      },
    ]);
  });

  test("usage by a role, actor, department or process step counts, also through parts", () => {
    const used = model(
      system("crm"),
      system("webshop"),
      system("dms"),
      system("erp"),
      module("erp.pps"),
      system("mes"),
      container("mes.app"),
      component("mes.app.api"),
      role("vertrieb.innendienst", { uses: ["crm"] }),
      actor("kunde", { uses: ["webshop"] }),
      department("vertrieb", { uses: ["dms"] }),
      process("p2p", { department: "einkauf", steps: [{ id: "bedarf", system: "erp.pps" }] }),
      role("produktion.planer", { uses: ["mes.app.api"] }),
    );
    expect(sys002.check(used)).toEqual([]);
  });

  test("interface endpoints, middleware and leading systems are not usage", () => {
    const findings = sys002.check(
      model(
        system("erp"),
        system("edi"),
        system("plm"),
        iface("erp_plm", "erp", "plm", { middleware: "edi", carries: ["material"] }),
        masterData("material", { leading: "plm" }),
        asset("bde"),
      ),
    );
    expect(findings.map((d) => d.target)).toEqual(["element:edi", "element:erp", "element:plm"]);
  });
});
