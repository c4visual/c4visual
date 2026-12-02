import {
  AdminUser,
  CreateRoleAssignmentRequest,
  EndUserSessionsResponse,
  NoContent,
  parseRequest,
  RevokeUserApiTokensResponse,
  ROUTES,
  RoleAssignment,
  RoleAssignmentsResponse,
  type RouteResponse,
  UserAccess,
  UserParams,
} from "@c4visual/api-contract";
import { describe, expect, expectTypeOf, test } from "vitest";

const USER_ID = "0b6f2d3e-1c4a-4e8b-9a7d-5f3c2b1a0e9d";

const USER = {
  id: USER_ID,
  displayName: "Anna Weber",
  email: "anna@example.com",
  lastLoginAt: "2026-11-01T08:00:00.000Z",
  local: false,
};

const ASSIGNMENT = {
  id: "4a1f0c52-8d7e-4c1b-9f2a-3e5d6c7b8a90",
  user: USER,
  role: "keyuser",
  department: "vertrieb",
  createdAt: "2026-11-05T09:00:00.000Z",
};

describe("offboarding routes: admins only, session only", () => {
  test("method, path, role, scope and status", () => {
    const table = Object.fromEntries(
      (
        [
          "listRoleAssignments",
          "createRoleAssignment",
          "deleteRoleAssignment",
          "revokeUserApiTokens",
          "endUserSessions",
          "userAccess",
        ] as const
      ).map((name) => {
        const route = ROUTES[name];
        return [name, [route.method, route.path, route.role, route.tokenScope, route.status]];
      }),
    );
    expect(table).toEqual({
      listRoleAssignments: ["GET", "/api/v1/admin/role-assignments", "admin", "none", 200],
      createRoleAssignment: ["POST", "/api/v1/admin/role-assignments", "admin", "none", 201],
      deleteRoleAssignment: ["DELETE", "/api/v1/admin/role-assignments/:id", "admin", "none", 204],
      revokeUserApiTokens: ["DELETE", "/api/v1/admin/users/:id/api-tokens", "admin", "none", 200],
      endUserSessions: ["DELETE", "/api/v1/admin/users/:id/sessions", "admin", "none", 200],
      userAccess: ["GET", "/api/v1/admin/users/:id/access", "admin", "none", 200],
    });
    expect(ROUTES.deleteRoleAssignment.response).toBe(NoContent);
    expectTypeOf<
      RouteResponse<typeof ROUTES.revokeUserApiTokens>
    >().toEqualTypeOf<RevokeUserApiTokensResponse>();
    expectTypeOf<
      RouteResponse<typeof ROUTES.endUserSessions>
    >().toEqualTypeOf<EndUserSessionsResponse>();
    expect(ROUTES.endUserSessions.request.params).toBe(UserParams);
    expect(EndUserSessionsResponse.parse({ ended: 2 })).toEqual({ ended: 2 });
    expect(EndUserSessionsResponse.safeParse({ ended: -1 }).success).toBe(false);
    expectTypeOf<RouteResponse<typeof ROUTES.userAccess>>().toEqualTypeOf<UserAccess>();
    expect(ROUTES.userAccess.request.params).toBe(UserParams);
    expect(ROUTES.userAccess.errors).toEqual(["not_found"]);
  });
});

describe("CreateRoleAssignmentRequest", () => {
  test("a user id and a role; the department is set exactly for keyusers", () => {
    expect(
      CreateRoleAssignmentRequest.parse({
        userId: USER_ID,
        role: "keyuser",
        department: "einkauf",
      }),
    ).toEqual({ userId: USER_ID, role: "keyuser", department: "einkauf" });
    for (const role of ["viewer", "expert", "admin"]) {
      expect(CreateRoleAssignmentRequest.parse({ userId: USER_ID, role }), role).toEqual({
        userId: USER_ID,
        role,
      });
    }
  });

  test.each([
    ["a keyuser without a department", { userId: USER_ID, role: "keyuser" }],
    ["a department on an expert", { userId: USER_ID, role: "expert", department: "einkauf" }],
  ])("the department rule refuses %s, at the department", (_case, body) => {
    const result = parseRequest(ROUTES.createRoleAssignment, { body });
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.details).toEqual({
      issues: [
        {
          part: "body",
          path: ["department"],
          message: "is required for keyuser assignments and not allowed for other roles",
        },
      ],
    });
  });

  test.each([
    ["a user id that is no UUID", { userId: "anna", role: "viewer" }],
    ["a missing user", { role: "viewer" }],
    ["an unknown role", { userId: USER_ID, role: "root" }],
    ["an invalid department", { userId: USER_ID, role: "keyuser", department: "../catalog" }],
    ["an unknown key", { userId: USER_ID, role: "viewer", group: "g" }],
    ["no body", undefined],
  ])("refuses %s", (_case, body) => {
    expect(CreateRoleAssignmentRequest.safeParse(body).success).toBe(false);
  });
});

describe("role assignment answers", () => {
  test("assignments with their users, and every known user", () => {
    const local = { ...USER, displayName: "admin", email: null, local: true };
    const admin = { ...ASSIGNMENT, user: local, role: "admin", department: null };
    const answer = { assignments: [admin, ASSIGNMENT], users: [local, USER] };
    expect(RoleAssignmentsResponse.parse(answer)).toEqual(answer);
    expect(AdminUser.safeParse({ ...USER, local: undefined }).success).toBe(false);
    for (const change of [{ role: "root" }, { user: undefined }, { createdAt: "today" }]) {
      expect(
        RoleAssignment.safeParse({ ...ASSIGNMENT, ...change }).success,
        JSON.stringify(change),
      ).toBe(false);
    }
  });

  test("revoking all tokens of a user answers the count; the :id is opaque text", () => {
    expect(RevokeUserApiTokensResponse.parse({ revoked: 3 })).toEqual({ revoked: 3 });
    expect(RevokeUserApiTokensResponse.safeParse({ revoked: -1 }).success).toBe(false);
    expect(UserParams.parse({ id: "nope" })).toEqual({ id: "nope" });
  });
});

describe("UserAccess", () => {
  test("the person, the groups of their last sign-in, the matching mappings, open sessions", () => {
    const mapping = {
      id: "6c2e9b1d-0f4a-4d3b-8e7c-1a2b3c4d5e6f",
      group: "C4visual.Vertrieb",
      role: "keyuser",
      department: "vertrieb",
      createdAt: "2026-11-05T09:00:00.000Z",
    };
    const answer = { user: USER, groups: ["C4visual.Vertrieb"], mappings: [mapping], sessions: 2 };
    expect(UserAccess.parse(answer)).toEqual(answer);
    for (const change of [{ sessions: -1 }, { sessions: 1.5 }, { groups: [1] }, { user: null }]) {
      expect(UserAccess.safeParse({ ...answer, ...change }).success, JSON.stringify(change)).toBe(
        false,
      );
    }
  });
});
