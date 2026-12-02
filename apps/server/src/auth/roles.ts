/** Roles in ascending order of rights (ADR-0008). */
export const ROLES = ["viewer", "keyuser", "expert", "admin"] as const;

export type Role = (typeof ROLES)[number];

/** A role floor, `public`, or explicit identity-only `authenticated` (not a user role). */
export type RouteRole = Role | "public" | "authenticated";

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

export function isRouteRole(value: unknown): value is RouteRole {
  return value === "public" || value === "authenticated" || isRole(value);
}

/** True if `actual` is at least `required` in the order viewer < keyuser < expert < admin. */
export function hasRole(actual: Role, required: Role): boolean {
  return ROLES.indexOf(actual) >= ROLES.indexOf(required);
}

/** The highest of the given roles, or `null` if there are none. */
export function highestRole(roles: Iterable<Role>): Role | null {
  let highest: Role | null = null;
  for (const role of roles) {
    if (highest === null || hasRole(role, highest)) highest = role;
  }
  return highest;
}
