import {
  CreateRoleMappingRequest,
  DepartmentId,
  parseRequest,
  ROUTES,
  RoleMapping,
  RoleMappingParams,
  RoleMappingsResponse,
} from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";

const MAPPING = {
  id: "0b6f2d3e-1c4a-4e8b-9a7d-5f3c2b1a0e9d",
  group: "einkauf-keyusers",
  role: "keyuser",
  department: "einkauf",
  createdAt: "2026-11-05T09:00:00.000Z",
};

describe("CreateRoleMappingRequest", () => {
  test("trims the group; the department is set exactly for keyusers", () => {
    expect(
      CreateRoleMappingRequest.parse({
        group: " einkauf-keyusers ",
        role: "keyuser",
        department: "einkauf",
      }),
    ).toEqual({ group: "einkauf-keyusers", role: "keyuser", department: "einkauf" });
    for (const role of ["viewer", "expert", "admin"]) {
      expect(CreateRoleMappingRequest.parse({ group: "g", role }), role).toEqual({
        group: "g",
        role,
      });
      expect(CreateRoleMappingRequest.parse({ group: "g", role, department: null }), role).toEqual({
        group: "g",
        role,
        department: null,
      });
    }
  });

  // ADR-0008: a KeyUser grant is scoped to one department; the other roles are not.
  test.each([
    ["a keyuser without a department", { group: "g", role: "keyuser" }],
    ["a keyuser with a null department", { group: "g", role: "keyuser", department: null }],
    ["a department on a viewer", { group: "g", role: "viewer", department: "einkauf" }],
    ["a department on an expert", { group: "g", role: "expert", department: "einkauf" }],
    ["a department on an admin", { group: "g", role: "admin", department: "einkauf" }],
  ])("the department rule refuses %s, at the department", (_case, body) => {
    const result = parseRequest(ROUTES.createRoleMapping, { body });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error).toEqual({
      code: "bad_request",
      message: "Invalid request",
      details: {
        issues: [
          {
            part: "body",
            path: ["department"],
            message: "is required for keyuser mappings and not allowed for other roles",
          },
        ],
      },
    });
  });

  test.each([
    ["an invalid department id", { group: "g", role: "keyuser", department: "../catalog" }],
    ["a department with a hyphen", { group: "g", role: "keyuser", department: "ein-kauf" }],
    ["an org key as department", { group: "g", role: "keyuser", department: "org:einkauf" }],
    ["an unknown role", { group: "g", role: "root" }],
    ["an empty group", { group: "  ", role: "viewer" }],
    ["a group over 256 characters", { group: "g".repeat(257), role: "viewer" }],
    ["a missing group", { role: "viewer" }],
    ["an unknown key", { group: "g", role: "viewer", users: [] }],
    ["no body", undefined],
  ])("refuses %s", (_case, body) => {
    expect(CreateRoleMappingRequest.safeParse(body).success).toBe(false);
  });

  test("department ids are DSL identifiers of at most 64 characters", () => {
    // Also ids off the lower_snake_case convention: it is no rule. Reserved keywords
    // pass too; only the web dialog rejects them.
    for (const id of [
      "einkauf",
      "_intern",
      "Werk2",
      "Einkauf",
      "EinKauf_2",
      "department",
      "a".repeat(64),
    ]) {
      expect(DepartmentId.safeParse(id).success, id).toBe(true);
    }
    for (const id of ["", "2werk", "ein kauf", "einkauf/", "a".repeat(65)]) {
      expect(DepartmentId.safeParse(id).success, id).toBe(false);
    }
  });
});

describe("role mapping answers", () => {
  test("a mapping has its id, group, role, department (or null) and creation time", () => {
    const admin = { ...MAPPING, group: "C4visual.Admin", role: "admin", department: null };
    expect(RoleMappingsResponse.parse({ mappings: [admin, MAPPING] })).toEqual({
      mappings: [admin, MAPPING],
    });
    for (const change of [{ role: "root" }, { department: undefined }, { createdAt: "today" }]) {
      expect(RoleMapping.safeParse({ ...MAPPING, ...change }).success, JSON.stringify(change)).toBe(
        false,
      );
    }
  });

  test("the :id param is opaque text: the server answers an unknown one not_found", () => {
    expect(RoleMappingParams.parse({ id: "nope" })).toEqual({ id: "nope" });
    expect(RoleMappingParams.safeParse({}).success).toBe(false);
  });
});
