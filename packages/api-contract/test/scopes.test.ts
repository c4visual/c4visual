import {
  allowedTokenScopes,
  DEFAULT_TOKEN_SCOPES,
  isRouteTokenScope,
  isTokenScope,
  MissingScopeDetails,
  ROLE_TOKEN_SCOPES,
  ROUTE_TOKEN_SCOPES,
  TOKEN_SCOPES,
  TokenScope,
  USER_ROLES,
} from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";

describe("token scopes (ADR-0024)", () => {
  test("are read, propose and commit; routes may also ask for none (session only)", () => {
    expect(TOKEN_SCOPES).toEqual(["read", "propose", "commit"]);
    expect(TokenScope.options).toEqual([...TOKEN_SCOPES]);
    expect(ROUTE_TOKEN_SCOPES).toEqual(["read", "propose", "commit", "none"]);
    expect(TOKEN_SCOPES.every(isTokenScope)).toBe(true);
    expect(ROUTE_TOKEN_SCOPES.every(isRouteTokenScope)).toBe(true);
    for (const value of ["none", "merge", "READ", "", undefined, null, 1]) {
      expect(isTokenScope(value), String(value)).toBe(false);
    }
    expect(isRouteTokenScope("merge")).toBe(false);
    expect(isRouteTokenScope(undefined)).toBe(false);
  });

  test("a role limits the scopes its tokens may carry; the default is read", () => {
    expect(ROLE_TOKEN_SCOPES).toEqual({
      viewer: ["read"],
      keyuser: ["read", "propose"],
      expert: ["read", "propose", "commit"],
      admin: ["read", "propose", "commit"],
    });
    expect(Object.keys(ROLE_TOKEN_SCOPES)).toEqual([...USER_ROLES]);
    expect(DEFAULT_TOKEN_SCOPES).toEqual(["read"]);
    for (const role of USER_ROLES) {
      expect(allowedTokenScopes(role), role).toBe(ROLE_TOKEN_SCOPES[role]);
      expect(ROLE_TOKEN_SCOPES[role], role).toEqual(
        expect.arrayContaining([...DEFAULT_TOKEN_SCOPES]),
      );
    }
  });

  test("MissingScopeDetails names one scope", () => {
    expect(MissingScopeDetails.parse({ scope: "commit" })).toEqual({ scope: "commit" });
    expect(MissingScopeDetails.safeParse({ scope: "none" }).success).toBe(false);
    expect(MissingScopeDetails.safeParse({}).success).toBe(false);
  });
});
