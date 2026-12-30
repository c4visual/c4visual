/**
 * Presentation rules of "Direkte Rollen" (docs/design/README.md, "Administration · Direkte
 * Rollen"): the order of the list and of the person select, how a
 * failed call reads, and the extra lines of the remove confirmation. Pure functions; no React.
 */
import {
  type AdminUser,
  type RoleAssignment,
  type RoleAssignmentsResponse,
  USER_ROLES,
  type UserRole,
} from "@c4visual/api-contract";
import { z } from "zod";
import { ApiRequestError } from "../../lib/api";
import { ownerName } from "./all-tokens";

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Sorted by person (in the locale's order), then role (Betrachter to Administrator), then
 * department (none first); ties by id. The server sends them by user id.
 */
export function sortAssignments(
  assignments: readonly RoleAssignment[],
  locale: string,
): readonly RoleAssignment[] {
  const collator = new Intl.Collator(locale, { sensitivity: "base" });
  const rank = (role: UserRole) => USER_ROLES.indexOf(role);
  return [...assignments].sort(
    (a, b) =>
      collator.compare(ownerName(a.user), ownerName(b.user)) ||
      byId(a.user.id, b.user.id) ||
      rank(a.role) - rank(b.role) ||
      (a.department ?? "").localeCompare(b.department ?? "", locale) ||
      byId(a.id, b.id),
  );
}

/**
 * The public demo's shared visitor (`visitor`, ADR-0037) named `name`, the UI language's text,
 * instead of the server's stored English name; any other user unchanged.
 */
export function namedVisitorUser(user: AdminUser, name: string): AdminUser {
  return user.visitor === true ? { ...user, displayName: name } : user;
}

/** The answer with the visitor named as {@link namedVisitorUser} names it; else unchanged. */
export function namedVisitor(
  response: RoleAssignmentsResponse,
  name: string,
): RoleAssignmentsResponse {
  const named = (user: AdminUser): AdminUser => namedVisitorUser(user, name);
  if (!response.users.some((user) => user.visitor === true)) return response;
  return {
    assignments: response.assignments.map((assignment) => ({
      ...assignment,
      user: named(assignment.user),
    })),
    users: response.users.map(named),
  };
}

/** The person select of "Rolle zuweisen": every known user by name, then id. */
export function sortUsers(users: readonly AdminUser[], locale: string): readonly AdminUser[] {
  const collator = new Intl.Collator(locale, { sensitivity: "base" });
  return [...users].sort(
    (a, b) => collator.compare(ownerName(a), ownerName(b)) || byId(a.id, b.id),
  );
}

/**
 * An option of the person select: the name, and the email when it is not the name already, so
 * two people of the same name can be told apart ("Anna Weber · anna.weber@example.com").
 */
export function userOption(user: AdminUser): string {
  const name = ownerName(user);
  return user.email !== null && user.email !== name ? `${name} · ${user.email}` : name;
}

/** Why a create failed: a field the server refused, a duplicate, a user gone, or anything else. */
export type AssignmentProblem =
  | { readonly kind: "person" }
  | { readonly kind: "department" }
  | { readonly kind: "conflict" }
  | { readonly kind: "personGone" }
  | { readonly kind: "unknown" }
  | { readonly kind: "failed" };

const BadRequestDetails = z.object({
  issues: z.array(z.object({ path: z.array(z.union([z.string(), z.number()])) })).optional(),
});

/** The problem of a failed `createRoleAssignment` call. */
export function assignmentProblem(error: unknown): AssignmentProblem {
  if (!(error instanceof ApiRequestError)) return { kind: "failed" };
  switch (error.code) {
    case "conflict":
      return { kind: "conflict" };
    case "not_found":
      return { kind: "personGone" };
    case "bad_request": {
      const details = BadRequestDetails.safeParse(error.details);
      const fields = new Set(
        (details.success ? (details.data.issues ?? []) : []).map((issue) => String(issue.path[0])),
      );
      if (fields.has("userId")) return { kind: "person" };
      if (fields.has("department")) return { kind: "department" };
      return { kind: "failed" };
    }
    case "outcome_unknown":
      return { kind: "unknown" };
    default:
      return { kind: "failed" };
  }
}

/**
 * The extra lines of the remove confirmation for an admin assignment: the admin's own (`self`),
 * and the local admin's, which comes back at its next sign-in (`localAdmin`).
 */
export type UnassignNote = "self" | "localAdmin";

export function unassignNotes(
  assignment: RoleAssignment,
  sessionUserId: string | undefined,
): readonly UnassignNote[] {
  if (assignment.role !== "admin") return [];
  return [
    ...(assignment.user.id === sessionUserId ? (["self"] as const) : []),
    ...(assignment.user.local ? (["localAdmin"] as const) : []),
  ];
}
