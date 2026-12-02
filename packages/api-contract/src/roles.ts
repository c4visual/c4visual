import { z } from "zod";

/**
 * User roles ([ADR-0008](../../../docs/adr/0008-roles-department-scope-oidc.md)) in ascending order
 * of rights: every role includes the rights of the roles before it.
 *
 * Named `UserRole` because `@c4visual/model` already exports `Role` (the DSL `role` element).
 */
export const USER_ROLES = ["viewer", "keyuser", "expert", "admin"] as const;

export type UserRole = (typeof USER_ROLES)[number];

export const UserRole = z.enum(USER_ROLES);

/** A role floor, `public`, or explicit identity-only `authenticated` (not a user role). */
export type RouteRole = UserRole | "public" | "authenticated";

export function isUserRole(value: unknown): value is UserRole {
  return typeof value === "string" && (USER_ROLES as readonly string[]).includes(value);
}

export function isRouteRole(value: unknown): value is RouteRole {
  return value === "public" || value === "authenticated" || isUserRole(value);
}

/** True if `actual` is at least `required` in the order viewer < keyuser < expert < admin. */
export function hasRole(actual: UserRole, required: UserRole): boolean {
  return USER_ROLES.indexOf(actual) >= USER_ROLES.indexOf(required);
}

/**
 * True if a caller with the given role may call a route that requires `required`. `role` is the
 * session's role: `null` for a user without any role, `undefined` without a session. The web app
 * uses this to hide unavailable actions; the server enforces the same rule.
 */
export function roleAllows(required: RouteRole, role: UserRole | null | undefined): boolean {
  if (required === "public") return true;
  if (required === "authenticated") return role !== undefined;
  return role !== null && role !== undefined && hasRole(role, required);
}
