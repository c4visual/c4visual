import { type CompanyModel, systemOf } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { actor, asset, component, container, model, module, system, zone } from "../builders";

function landscape(): CompanyModel {
  return model(
    system("erp"),
    module("erp.pps"),
    container("erp.app"),
    component("erp.app.api"),
    system("einkauf.lieferantenbewertung", { local: true }),
    module("einkauf.lieferantenbewertung.auswertung", { local: true }),
    asset("cnc_01", { kind: "machine" }),
    actor("kunde"),
    zone("ot_werk_b"),
  );
}

describe("systemOf", () => {
  const m = landscape();

  test("a system is its own system", () => {
    expect(systemOf(m, "element:erp")).toBe("element:erp");
  });

  test("modules and containers collapse to their system", () => {
    expect(systemOf(m, "element:erp.pps")).toBe("element:erp");
    expect(systemOf(m, "element:erp.app")).toBe("element:erp");
  });

  test("components collapse to the system of their container", () => {
    expect(systemOf(m, "element:erp.app.api")).toBe("element:erp");
  });

  test("parts of local systems collapse to the local system", () => {
    expect(systemOf(m, "element:einkauf.lieferantenbewertung.auswertung")).toBe(
      "element:einkauf.lieferantenbewertung",
    );
  });

  test("assets, actors and zones stay themselves", () => {
    expect(systemOf(m, "element:cnc_01")).toBe("element:cnc_01");
    expect(systemOf(m, "element:kunde")).toBe("element:kunde");
    expect(systemOf(m, "element:ot_werk_b")).toBe("element:ot_werk_b");
  });

  test("unresolved keys are returned as they are", () => {
    expect(systemOf(m, "element:unbekannt")).toBe("element:unbekannt");
    // A part whose parent does not resolve collapses as far as the model goes.
    expect(systemOf(model(component("crm.app.api")), "element:crm.app.api")).toBe(
      "element:crm.app",
    );
  });
});
