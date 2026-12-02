import type { AdminApiToken, AdminUser, RoleAssignment, UserRole } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import { revokeAllOffers } from "../src/features/admin/all-tokens";
import {
  assignmentProblem,
  namedVisitor,
  sortAssignments,
  sortUsers,
  unassignNotes,
  userOption,
} from "../src/features/admin/role-assignments";
import { departmentProblems } from "../src/features/admin/role-mappings";
import { type ApiFailure, ApiRequestError } from "../src/lib/api";

const UUID = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;

function user(n: number, displayName: string | null, overrides: Partial<AdminUser> = {}) {
  return { id: UUID(n), displayName, email: null, lastLoginAt: null, local: false, ...overrides };
}

function assignment(
  n: number,
  owner: AdminUser,
  role: UserRole,
  department: string | null = null,
): RoleAssignment {
  return { id: UUID(20 + n), user: owner, role, department, createdAt: "2026-11-05T09:00:00Z" };
}

const ANNA = user(1, "Anna Weber", { email: "anna@example.com" });
const BEN = user(2, "ben krause");
const ZOE = user(3, null, { email: "zoe@example.com" });

describe("direct roles: order and names", () => {
  test("by person (case ignored), then role from viewer to admin, then department", () => {
    const sorted = sortAssignments(
      [
        assignment(1, ZOE, "viewer"),
        assignment(2, BEN, "admin"),
        assignment(3, ANNA, "keyuser", "vertrieb"),
        assignment(4, BEN, "viewer"),
        assignment(5, ANNA, "keyuser", "einkauf"),
      ],
      "de",
    );
    expect(sorted.map((item) => item.id)).toEqual([5, 3, 4, 2, 1].map((n) => UUID(20 + n)));
  });

  test("the person select: by name, the email beside a name, the email alone without one", () => {
    expect(sortUsers([ZOE, BEN, ANNA], "de").map(userOption)).toEqual([
      "Anna Weber · anna@example.com",
      "ben krause",
      "zoe@example.com",
    ]);
  });
});

describe("direct roles: problems and notes", () => {
  test("a failed create reads as its field, a duplicate, a person gone, or a failure", () => {
    const error = (status: number, code: ApiFailure, details?: unknown) =>
      new ApiRequestError(code, status, code, details);
    const issues = (field: string) => ({ issues: [{ part: "body", path: [field], message: "x" }] });
    expect(assignmentProblem(error(409, "conflict"))).toEqual({ kind: "conflict" });
    expect(assignmentProblem(error(404, "not_found"))).toEqual({ kind: "personGone" });
    expect(assignmentProblem(error(400, "bad_request", issues("userId")))).toEqual({
      kind: "person",
    });
    expect(assignmentProblem(error(400, "bad_request", issues("department")))).toEqual({
      kind: "department",
    });
    expect(assignmentProblem(error(500, "internal_error"))).toEqual({ kind: "failed" });
    expect(assignmentProblem(new Error("offline"))).toEqual({ kind: "failed" });
  });

  test("the department rule is the mappings' one", () => {
    expect(departmentProblems({ role: "viewer", department: "", other: "" })).toEqual({
      department: false,
      other: undefined,
    });
    expect(departmentProblems({ role: "keyuser", department: "", other: "" })).toEqual({
      department: true,
      other: undefined,
    });
    expect(departmentProblems({ role: "keyuser", department: "", other: "system" })).toEqual({
      department: false,
      other: "reserved",
    });
  });

  test("an admin role warns for one's own and the local admin's; other roles not", () => {
    const local = user(4, "admin", { local: true });
    expect(unassignNotes(assignment(1, ANNA, "admin"), ANNA.id)).toEqual(["self"]);
    expect(unassignNotes(assignment(2, local, "admin"), ANNA.id)).toEqual(["localAdmin"]);
    expect(unassignNotes(assignment(3, local, "admin"), local.id)).toEqual(["self", "localAdmin"]);
    expect(unassignNotes(assignment(4, ANNA, "expert"), ANNA.id)).toEqual([]);
    expect(unassignNotes(assignment(5, ANNA, "admin"), undefined)).toEqual([]);
  });
});

describe("Alle Tokens widerrufen", () => {
  const token = (n: number, owner: AdminUser): AdminApiToken => ({
    id: UUID(40 + n),
    name: `t${n}`,
    scopes: ["read"],
    createdAt: "2026-11-01T00:00:00Z",
    expiresAt: null,
    lastUsedAt: null,
    owner: { id: owner.id, displayName: owner.displayName, email: owner.email, lastLoginAt: null },
  });

  test("on the first shown row of a person with two or more tokens, counted over all", () => {
    const all = [token(1, ANNA), token(2, ANNA), token(3, BEN), token(4, ZOE), token(5, ZOE)];
    expect([...revokeAllOffers(all, all)]).toEqual([
      [UUID(41), 2],
      [UUID(44), 2],
    ]);
    // A search shows one of Zoe's tokens: the offer still counts both.
    expect([...revokeAllOffers([all[4] as AdminApiToken], all)]).toEqual([[UUID(45), 2]]);
  });
});

describe("the public demo's visitor", () => {
  test("is named in the UI language in both lists; an answer without it stays as it is", () => {
    const visitor = user(3, "Public demo visitor", { visitor: true });
    const response = {
      assignments: [assignment(1, ANNA, "admin"), assignment(2, visitor, "viewer")],
      users: [ANNA, visitor],
    };
    const named = namedVisitor(response, "Gast der öffentlichen Demo");
    expect(named.users.map((person) => person.displayName)).toEqual([
      "Anna Weber",
      "Gast der öffentlichen Demo",
    ]);
    expect(named.assignments.map((row) => row.user.displayName)).toEqual([
      "Anna Weber",
      "Gast der öffentlichen Demo",
    ]);
    const without = { assignments: [assignment(1, ANNA, "admin")], users: [ANNA, BEN] };
    expect(namedVisitor(without, "Gast der öffentlichen Demo")).toBe(without);
  });
});
