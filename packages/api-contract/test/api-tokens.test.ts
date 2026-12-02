import {
  AdminApiToken,
  AdminApiTokensResponse,
  API_TOKEN_DEFAULT_DAYS,
  API_TOKEN_MAX_DAYS,
  ApiToken,
  ApiTokenParams,
  ApiTokensResponse,
  allowedTokenScopes,
  CreateApiTokenRequest,
  CreatedApiToken,
  parseRequest,
  ROUTES,
  TOKEN_SCOPES,
  type TokenScope,
  USER_ROLES,
} from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";

/** Every non-empty subset of the scopes, in `TOKEN_SCOPES` order. */
const SCOPE_SETS: readonly (readonly TokenScope[])[] = [1, 2, 3, 4, 5, 6, 7].map((bits) =>
  TOKEN_SCOPES.filter((_, index) => (bits >> index) & 1),
);

const TOKEN = {
  id: "4a1f0c52-8d7e-4c1b-9f2a-3e5d6c7b8a90",
  name: "Claude Code",
  scopes: ["read"],
  createdAt: "2026-11-05T09:00:00.000Z",
  expiresAt: "2027-02-03T09:00:00.000Z",
  lastUsedAt: null,
};

const SECRET = `c4v_${"A".repeat(43)}`;

describe("CreateApiTokenRequest", () => {
  test("defaults to [read] and 90 days; trims the name", () => {
    expect(CreateApiTokenRequest.parse({ name: "  Claude Code " })).toEqual({
      name: "Claude Code",
      expiresInDays: 90,
      scopes: ["read"],
    });
    expect(API_TOKEN_DEFAULT_DAYS).toBe(90);
    expect(API_TOKEN_MAX_DAYS).toBe(365);
  });

  test("takes 1 to 365 whole days and a name of 1 to 100 characters", () => {
    for (const expiresInDays of [1, 365]) {
      expect(CreateApiTokenRequest.safeParse({ name: "x", expiresInDays }).success).toBe(true);
    }
    for (const body of [
      { name: "x", expiresInDays: 0 },
      { name: "x", expiresInDays: 366 },
      { name: "x", expiresInDays: 1.5 },
      { name: "x", expiresInDays: "30" },
      { name: "   " },
      { name: "x".repeat(101) },
      {},
      { name: "x", owner: "someone-else" },
    ]) {
      expect(CreateApiTokenRequest.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
  });

  test("takes a non-empty list of distinct known scopes", () => {
    for (const scopes of SCOPE_SETS) {
      expect(CreateApiTokenRequest.parse({ name: "x", scopes }).scopes).toEqual(scopes);
    }
    for (const scopes of [[], ["merge"], ["none"], ["read", "read"], "read", [null]]) {
      const result = CreateApiTokenRequest.safeParse({ name: "x", scopes });
      expect(result.success, JSON.stringify(scopes)).toBe(false);
    }
  });

  // ADR-0024: viewer read; keyuser read, propose; expert and admin all three. The schema takes any
  // scope set; the server refuses a set above the caller's role with these same limits.
  test("scopes per role: allowedTokenScopes admits exactly the sets of ADR-0024", () => {
    const admitted = Object.fromEntries(
      USER_ROLES.map((role) => [
        role,
        SCOPE_SETS.filter((scopes) => scopes.every((s) => allowedTokenScopes(role).includes(s))),
      ]),
    );
    expect(admitted).toEqual({
      viewer: [["read"]],
      keyuser: [["read"], ["propose"], ["read", "propose"]],
      expert: SCOPE_SETS,
      admin: SCOPE_SETS,
    });
    // The default is something every role may create.
    const defaults = CreateApiTokenRequest.parse({ name: "x" }).scopes;
    for (const role of USER_ROLES) {
      expect(
        defaults.every((scope) => allowedTokenScopes(role).includes(scope)),
        role,
      ).toBe(true);
    }
  });

  test("parseRequest fills the defaults for the handler", () => {
    expect(parseRequest(ROUTES.createApiToken, { body: { name: "CLI" } })).toEqual({
      success: true,
      data: {
        params: undefined,
        query: undefined,
        body: { name: "CLI", expiresInDays: 90, scopes: ["read"] },
      },
    });
    expect(parseRequest(ROUTES.createApiToken, {}).success).toBe(false);
  });
});

describe("token answers", () => {
  test("a listed token never carries the secret; the create answer does, once", () => {
    expect(ApiToken.parse({ ...TOKEN, token: SECRET })).toEqual(TOKEN);
    expect(ApiTokensResponse.parse({ tokens: [TOKEN] })).toEqual({ tokens: [TOKEN] });
    expect(CreatedApiToken.parse({ ...TOKEN, token: SECRET })).toEqual({ ...TOKEN, token: SECRET });
    for (const token of [undefined, "c4v_short", `x4v_${"A".repeat(43)}`]) {
      expect(CreatedApiToken.safeParse({ ...TOKEN, token }).success, String(token)).toBe(false);
    }
  });

  test("dates are ISO text; expiry and last use may be null; scopes are known and non-empty", () => {
    expect(
      ApiToken.safeParse({ ...TOKEN, expiresAt: null, lastUsedAt: TOKEN.createdAt }).success,
    ).toBe(true);
    for (const change of [
      { createdAt: "2026-11-05" },
      { lastUsedAt: undefined },
      { scopes: [] },
      { scopes: ["none"] },
      { id: "1" },
    ]) {
      expect(ApiToken.safeParse({ ...TOKEN, ...change }).success, JSON.stringify(change)).toBe(
        false,
      );
    }
  });

  test("the :id param is opaque text: the server answers an unknown one not_found", () => {
    expect(ApiTokenParams.parse({ id: "not-a-uuid" })).toEqual({ id: "not-a-uuid" });
    expect(ApiTokenParams.safeParse({ id: "" }).success).toBe(false);
  });
});

describe("the admins' overview (ADR-0024)", () => {
  const OWNER = {
    id: "9b2e7c1d-3f4a-4e5b-8c6d-7e8f9a0b1c2d",
    displayName: "Erika Muster",
    email: "erika@example.com",
    lastLoginAt: "2026-10-01T08:00:00.000Z",
  };

  test("a token with its owner; never the secret", () => {
    const listed = { ...TOKEN, owner: OWNER };
    expect(AdminApiToken.parse({ ...listed, token: SECRET })).toEqual(listed);
    expect(AdminApiTokensResponse.parse({ tokens: [listed] })).toEqual({ tokens: [listed] });
    expect(ROUTES.listAllApiTokens.response).toBe(AdminApiTokensResponse);
  });

  test("the owner's name, email and last sign-in may be null; the owner itself may not", () => {
    const unknown = { ...OWNER, displayName: null, email: null, lastLoginAt: null };
    expect(AdminApiToken.safeParse({ ...TOKEN, owner: unknown }).success).toBe(true);
    for (const owner of [
      undefined,
      { ...OWNER, id: "1" },
      { ...OWNER, lastLoginAt: "2026-10-01" },
      { ...OWNER, displayName: undefined },
    ]) {
      expect(AdminApiToken.safeParse({ ...TOKEN, owner }).success, JSON.stringify(owner)).toBe(
        false,
      );
    }
  });
});
