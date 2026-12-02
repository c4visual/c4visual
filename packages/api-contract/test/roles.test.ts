import {
  hasRole,
  isRouteRole,
  isUserRole,
  roleAllows,
  USER_ROLES,
  UserRole,
} from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";

describe("roles", () => {
  test("are the four roles of ADR-0008 in ascending order of rights", () => {
    expect(USER_ROLES).toEqual(["viewer", "keyuser", "expert", "admin"]);
    expect(UserRole.options).toEqual([...USER_ROLES]);
  });

  test("hasRole: every role includes the rights of the lower ones", () => {
    expect(hasRole("admin", "viewer")).toBe(true);
    expect(hasRole("expert", "keyuser")).toBe(true);
    expect(hasRole("expert", "expert")).toBe(true);
    expect(hasRole("keyuser", "expert")).toBe(false);
    expect(hasRole("viewer", "keyuser")).toBe(false);
  });

  test("roleAllows: public routes for everyone, role routes need a high enough role", () => {
    expect(roleAllows("public", undefined)).toBe(true);
    expect(roleAllows("public", null)).toBe(true);
    expect(roleAllows("viewer", undefined)).toBe(false);
    expect(roleAllows("viewer", null)).toBe(false);
    expect(roleAllows("viewer", "viewer")).toBe(true);
    expect(roleAllows("expert", "keyuser")).toBe(false);
    expect(roleAllows("expert", "admin")).toBe(true);
  });

  test("guards", () => {
    expect(isUserRole("keyuser")).toBe(true);
    expect(isUserRole("public")).toBe(false);
    expect(isUserRole(undefined)).toBe(false);
    expect(isRouteRole("public")).toBe(true);
    expect(isRouteRole("admin")).toBe(true);
    expect(isRouteRole("root")).toBe(false);
  });
});
