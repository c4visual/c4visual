import { expect, test } from "vitest";
import { hasRole, highestRole, isRouteRole, ROLES } from "../src/auth/roles.ts";

test("orders roles viewer < keyuser < expert < admin", () => {
  expect(ROLES).toEqual(["viewer", "keyuser", "expert", "admin"]);
  expect(hasRole("admin", "viewer")).toBe(true);
  expect(hasRole("expert", "expert")).toBe(true);
  expect(hasRole("keyuser", "expert")).toBe(false);
  expect(hasRole("viewer", "keyuser")).toBe(false);
});

test("picks the highest role", () => {
  expect(highestRole(["keyuser", "admin", "viewer"])).toBe("admin");
  expect(highestRole(["viewer"])).toBe("viewer");
  expect(highestRole([])).toBeNull();
});

test("knows the route roles", () => {
  expect(isRouteRole("public")).toBe(true);
  expect(isRouteRole("expert")).toBe(true);
  expect(isRouteRole("root")).toBe(false);
  expect(isRouteRole(undefined)).toBe(false);
});
