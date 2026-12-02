import {
  type CompanyModel,
  type Diagnostic,
  departmentFindingFilter,
  type OrgKey,
} from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { department, group, iface, masterData, model, range, system } from "../builders";

function workspace(): CompanyModel {
  return model(
    department("einkauf"),
    department("vertrieb"),
    system("erp", { owner: "it" }),
    system("bde", { owner: "einkauf" }),
    system("einkauf.tabelle", { local: true }),
    iface("erp_bde", "erp", "bde", { owner: "einkauf" }),
    masterData("material"),
    group("material.dispo", { leading: "erp", maintainedBy: ["einkauf"] }),
    group("material.vertrieb", { leading: "erp", maintainedBy: ["vertrieb"] }),
    masterData("lieferant", { leading: "erp", maintainedBy: ["einkauf"] }),
    masterData("kunde", { leading: "erp", maintainedBy: ["vertrieb"] }),
  );
}

/** A finding about `target` (or none), located in `file` (or nowhere). */
function finding(target?: string, file?: string): Diagnostic {
  return {
    code: "C4V-TEST-001",
    severity: "warning",
    params: {},
    ...(target === undefined ? {} : { target }),
    ...(file === undefined ? {} : { source: { file, range: range(0) } }),
  } as Diagnostic;
}

function concerns(departments: readonly OrgKey[], diagnostic: Diagnostic): boolean {
  return departmentFindingFilter(workspace(), departments)(diagnostic);
}

describe("departmentFindingFilter", () => {
  test("findings located in the department's folder", () => {
    expect(concerns(["org:einkauf"], finding(undefined, "departments/einkauf/x.c4v"))).toBe(true);
    expect(concerns(["org:einkauf"], finding("element:erp", "departments/einkauf/a/b.bpmn"))).toBe(
      true,
    );
    expect(concerns(["org:einkauf"], finding(undefined, "departments/einkaufx/x.c4v"))).toBe(false);
    expect(concerns(["org:einkauf"], finding(undefined, "catalog/einkauf.c4v"))).toBe(false);
  });

  test("the folder also counts for a department the model does not declare", () => {
    expect(concerns(["org:lager"], finding(undefined, "departments/lager/lager.c4v"))).toBe(true);
  });

  test("findings about elements declared in the department, the department itself included", () => {
    expect(concerns(["org:einkauf"], finding("org:einkauf", "catalog/x.c4v"))).toBe(true);
    expect(concerns(["org:einkauf"], finding("element:einkauf.tabelle", "catalog/x.c4v"))).toBe(
      true,
    );
    expect(concerns(["org:vertrieb"], finding("org:einkauf"))).toBe(false);
  });

  test("findings about systems, interfaces and Stammdaten the department owns", () => {
    expect(concerns(["org:einkauf"], finding("element:bde", "catalog/systems.c4v"))).toBe(true);
    expect(concerns(["org:einkauf"], finding("interface:erp_bde"))).toBe(true);
    expect(concerns(["org:einkauf"], finding("element:erp", "catalog/systems.c4v"))).toBe(false);
  });

  test("findings about the attribute groups it maintains and their object", () => {
    expect(concerns(["org:einkauf"], finding("data:material.dispo"))).toBe(true);
    expect(concerns(["org:einkauf"], finding("data:material"))).toBe(true);
    expect(concerns(["org:einkauf"], finding("data:material.vertrieb"))).toBe(false);
  });

  test("findings about an object without groups that it maintains", () => {
    expect(concerns(["org:einkauf"], finding("data:lieferant"))).toBe(true);
    expect(concerns(["org:einkauf"], finding("data:kunde"))).toBe(false);
  });

  test("object-level maintainedBy next to groups does not count (C4V-MD-005)", () => {
    const m = model(
      department("einkauf"),
      masterData("material", { maintainedBy: ["einkauf"] }),
      group("material.dispo", { leading: "erp", maintainedBy: ["vertrieb"] }),
    );
    const filter = departmentFindingFilter(m, ["org:einkauf"]);
    expect(filter(finding("data:material"))).toBe(false);
    expect(filter(finding("data:material.dispo"))).toBe(false);
  });

  test("any of several departments", () => {
    expect(concerns(["org:vertrieb", "org:einkauf"], finding("element:bde"))).toBe(true);
    expect(concerns(["org:vertrieb", "org:einkauf"], finding("data:kunde"))).toBe(true);
    expect(concerns(["org:vertrieb", "org:einkauf"], finding("element:erp"))).toBe(false);
    expect(concerns([], finding("element:bde", "departments/einkauf/x.c4v"))).toBe(false);
  });

  test("findings without target or source, and targets that do not resolve", () => {
    expect(concerns(["org:einkauf"], finding())).toBe(false);
    expect(concerns(["org:einkauf"], finding("element:gibtsnicht"))).toBe(false);
    expect(concerns(["org:einkauf"], finding("__proto__"))).toBe(false);
    expect(concerns(["org:einkauf"], finding("constructor"))).toBe(false);
  });
});
