import type { RoleMapping } from "@c4visual/api-contract";
import type { CompanyModel } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import {
  departmentChoices,
  formProblems,
  lookUpDepartment,
  mappingDepartment,
  mappingProblem,
  removalNotes,
  takenDepartmentIds,
  typedDepartmentProblem,
} from "../src/features/admin/role-mappings";
import { ApiRequestError } from "../src/lib/api";
import { compiledExample } from "./example";

const admin = (id: string): RoleMapping => ({
  id,
  group: `g-${id}`,
  role: "admin",
  department: null,
  createdAt: "2026-11-05T13:20:00.000Z",
});

describe("role mapping rules", () => {
  test("departments of main by name, with the id a grant stores", async () => {
    const { model } = await compiledExample();
    const choices = departmentChoices(model, "de");
    expect(choices.map((choice) => choice.id)).toEqual([
      "einkauf",
      "geschaeftsfuehrung",
      "it",
      "konstruktion",
      "logistik",
      "produktion",
      "vertrieb",
    ]);
    expect(choices[1]?.name).toBe("Geschäftsführung");
    expect(departmentChoices(undefined, "de")).toEqual([]);

    expect(lookUpDepartment(choices, "vertrieb")).toEqual({ kind: "known", name: "Vertrieb" });
    expect(lookUpDepartment(choices, "werk2")).toEqual({ kind: "unknown" });
    expect(lookUpDepartment([], "werk2")).toEqual({ kind: "unknown" });
    expect(lookUpDepartment(undefined, "werk2")).toEqual({ kind: "pending" });
  });

  test("the department rule: required for Key-User, ignored for the other roles", () => {
    const form = { group: "G", department: "", other: "" };
    expect(formProblems({ ...form, role: "keyuser" })).toEqual({
      group: false,
      department: true,
      other: undefined,
    });
    expect(formProblems({ ...form, role: "keyuser", department: "vertrieb" })).toEqual({
      group: false,
      department: false,
      other: undefined,
    });
    // A typed id stands in for the choice, and is checked itself.
    expect(formProblems({ ...form, role: "keyuser", other: " qualitaet " })).toEqual({
      group: false,
      department: false,
      other: undefined,
    });
    expect(formProblems({ ...form, role: "keyuser", other: "Qualität" }).other).toBe("invalid");
    expect(formProblems({ ...form, role: "keyuser", other: "system" }).other).toBe("reserved");
    // Whitespace alone is no typed id.
    expect(formProblems({ ...form, role: "keyuser", other: "  " }).department).toBe(true);
    expect(formProblems({ ...form, role: "expert", other: "Qualität" })).toEqual({
      group: false,
      department: false,
      other: undefined,
    });
    expect(formProblems({ ...form, group: "   ", role: "viewer" }).group).toBe(true);
    expect(formProblems({ ...form, group: "x".repeat(257), role: "viewer" }).group).toBe(true);
  });

  test("the ids a new department cannot take: main's top-level elements, with their names", async () => {
    const { model } = await compiledExample();
    const taken = takenDepartmentIds(model);
    // Systems, actors, zones and assets of the catalog.
    expect(taken.get("erp")).toBe("ERP");
    expect(taken.get("kunde")).toBe("Kunde");
    expect(taken.get("ot_werk_b")).toBe("Fertigungsnetz Werk B");
    expect(taken.get("cnc_01")).toBe("5-Achs-Fräszentrum");
    // Not parts or local elements (dotted keys), not departments, not other namespaces.
    expect([...taken.keys()].filter((id) => id.includes("."))).toEqual([]);
    expect(taken.has("lieferantenbewertung")).toBe(false);
    expect(taken.has("vertrieb")).toBe(false);
    expect(taken.has("o2c")).toBe(false);
    expect(takenDepartmentIds(undefined).size).toBe(0);

    // An id that is a department of main too (C4V-ID-003 on main already): that department exists.
    const clash = {
      elements: {
        "element:erp": { key: "element:erp", kind: "system", name: "ERP" },
        "element:mes": { key: "element:mes", kind: "system", name: "MES" },
        "org:erp": { key: "org:erp", kind: "department", name: "ERP-Team" },
      },
    } as unknown as CompanyModel;
    expect([...takenDepartmentIds(clash)]).toEqual([["mes", "MES"]]);
  });

  test("a typed department id is a lower_snake_case DSL identifier and no keyword", () => {
    for (const id of ["qualitaet", "werk_2", "_intern", "a".repeat(64)]) {
      expect(typedDepartmentProblem(id), id).toBeUndefined();
    }
    for (const id of ["Qualitaet", "werk-2", "2werk", "qualität", "a b", "", "a".repeat(65)]) {
      expect(typedDepartmentProblem(id), id).toBe("invalid");
    }
    for (const id of ["department", "system", "manual", "process"]) {
      expect(typedDepartmentProblem(id), id).toBe("reserved");
    }
    // A Windows device name: departments/<id>/ could not be checked out there.
    for (const id of ["con", "prn", "aux", "nul", "com1", "com9", "lpt1", "lpt9"]) {
      expect(typedDepartmentProblem(id), id).toBe("device");
    }
    for (const id of ["controlling", "con_2", "com10", "com", "aux_lager"]) {
      expect(typedDepartmentProblem(id), id).toBeUndefined();
    }

    // The id of a top-level element of main is taken (C4V-ID-003); a keyword stays `reserved`.
    const taken = new Map([
      ["erp", "ERP"],
      ["system", "System"],
    ]);
    expect(typedDepartmentProblem("erp", taken)).toBe("taken");
    expect(typedDepartmentProblem("system", taken)).toBe("reserved");
    expect(typedDepartmentProblem("qualitaet", taken)).toBeUndefined();
    expect(typedDepartmentProblem("erp")).toBeUndefined();
    expect(
      formProblems({ group: "G", role: "keyuser", department: "", other: " erp " }, taken),
    ).toMatchObject({ department: false, other: "taken" });
    expect(
      formProblems({ group: "G", role: "viewer", department: "", other: "erp" }, taken).other,
    ).toBeUndefined();

    expect(mappingDepartment({ department: "vertrieb", other: "" })).toBe("vertrieb");
    expect(mappingDepartment({ department: "", other: " qualitaet " })).toBe("qualitaet");
  });

  test("failed calls: conflict, the refused field, forbidden, anything else", () => {
    const error = (code: ConstructorParameters<typeof ApiRequestError>[0], details?: unknown) =>
      new ApiRequestError(code, 400, code, details);
    expect(mappingProblem(error("conflict"))).toEqual({ kind: "conflict" });
    expect(mappingProblem(error("forbidden"))).toEqual({ kind: "forbidden" });
    const issues = (field: string) => ({ issues: [{ path: [field], message: "invalid" }] });
    expect(mappingProblem(error("bad_request", issues("group")))).toEqual({ kind: "group" });
    expect(mappingProblem(error("bad_request", issues("department")))).toEqual({
      kind: "department",
    });
    expect(mappingProblem(error("bad_request", issues("role")))).toEqual({ kind: "failed" });
    expect(mappingProblem(error("internal_error"))).toEqual({ kind: "failed" });
    expect(mappingProblem(new Error("offline"))).toEqual({ kind: "failed" });
  });

  test("removing an admin mapping: own role, local admin, last admin mapping", () => {
    const viewer: RoleMapping = { ...admin("v"), role: "viewer" };
    expect(removalNotes(viewer, [viewer], false)).toEqual([]);
    expect(removalNotes(admin("a"), [admin("a")], true)).toEqual(["self", "localAdminStays"]);
    expect(removalNotes(admin("a"), [admin("a")], false)).toEqual(["self", "lastAdmin"]);
    expect(removalNotes(admin("a"), [admin("a"), admin("b")], false)).toEqual(["self"]);
    // Unknown login methods: no claim either way.
    expect(removalNotes(admin("a"), [admin("a")], undefined)).toEqual(["self"]);
  });
});
