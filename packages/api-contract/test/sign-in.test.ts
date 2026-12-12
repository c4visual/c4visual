import {
  API_ERROR_CODES,
  API_ERROR_STATUS,
  AuthMethods,
  EndSessionUrl,
  isOidcLoginError,
  LOGIN_FAILURE_WINDOW_SECONDS,
  LOGIN_MAX_FAILURES,
  LOGIN_PAGE_PARAMS,
  LOGIN_PAGE_PATH,
  LogoutResponse,
  loginPageHref,
  NoContent,
  OIDC_LOGIN_ERRORS,
  OidcLoginQuery,
  parseRequest,
  Redirect,
  ROUTES,
  readLoginPageSearch,
  routeUrl,
  SIGNED_OUT_PAGE,
  safeReturnTo,
  TooManyAttemptsDetails,
} from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";

// the auth routes the server served before the contract described them,
// and the sign-in page the server sends browsers to.

describe("the local login's throttle", () => {
  test("login answers 429 too_many_attempts beside invalid_credentials", () => {
    const { login } = ROUTES;
    expect([login.method, login.path, login.role, login.tokenScope, login.status]).toEqual([
      "POST",
      "/api/v1/auth/login",
      "public",
      "none",
      200,
    ]);
    // rate_limited: the public demo also limits every attempt (ADR-0037).
    expect(login.errors).toEqual([
      "invalid_credentials",
      "password_change_required",
      "rate_limited",
      "too_many_attempts",
    ]);
    expect(API_ERROR_STATUS.too_many_attempts).toBe(429);
    // Appended: codes are never renamed or reordered.
    expect(API_ERROR_CODES.indexOf("too_many_attempts")).toBe(
      API_ERROR_CODES.indexOf("invalid_password") + 2,
    );
  });

  test("its details name the wait in whole seconds, at least one", () => {
    expect(TooManyAttemptsDetails.parse({ retryAfterSeconds: 600 })).toEqual({
      retryAfterSeconds: 600,
    });
    for (const details of [
      {},
      { retryAfterSeconds: 0 },
      { retryAfterSeconds: 1.5 },
      { retryAfterSeconds: 1, address: "203.0.113.7" },
    ]) {
      expect(TooManyAttemptsDetails.safeParse(details).success).toBe(false);
    }
  });

  test("the limit: 10 failures per client address in 10 minutes", () => {
    expect([LOGIN_MAX_FAILURES, LOGIN_FAILURE_WINDOW_SECONDS]).toEqual([10, 600]);
  });
});

describe("sign-in routes", () => {
  test("authMethods, oidcLogin and oidcCallback: public, appended as one block", () => {
    const expected = {
      authMethods: ["GET", "/api/v1/auth/methods", 200, []],
      oidcLogin: ["GET", "/api/v1/auth/oidc/login", 302, ["oidc_disabled"]],
      oidcCallback: ["GET", "/api/v1/auth/oidc/callback", 302, ["oidc_disabled"]],
    } as const;
    for (const [name, [method, path, status, errors]] of Object.entries(expected)) {
      const route = ROUTES[name as keyof typeof expected];
      expect(
        [route.method, route.path, route.role, route.tokenScope, route.status, route.errors],
        name,
      ).toEqual([method, path, "public", "none", status, errors]);
    }
    expect(ROUTES.authMethods.response).toBe(AuthMethods);
    expect(ROUTES.oidcLogin.response).toBe(Redirect);
    expect(ROUTES.oidcCallback.response).toBe(Redirect);
    // The callback's query is the IdP's authorization response: the server reads it as it came.
    expect(ROUTES.oidcCallback).not.toHaveProperty("request");
    const names = Object.keys(ROUTES);
    const first = names.indexOf("authMethods");
    expect(first).toBeGreaterThan(names.indexOf("decideOAuthAuthorization"));
    expect(names.slice(first, first + 3)).toEqual(Object.keys(expected));
  });

  test("the OIDC login URL carries returnTo; an unusable one never fails the navigation", () => {
    expect(routeUrl(ROUTES.oidcLogin, { query: { returnTo: "/r/main/landscape" } })).toBe(
      "/api/v1/auth/oidc/login?returnTo=%2Fr%2Fmain%2Flandscape",
    );
    expect(routeUrl(ROUTES.oidcLogin, { query: {} })).toBe("/api/v1/auth/oidc/login");
    const parse = (query: unknown) => parseRequest(ROUTES.oidcLogin, { query });
    expect(parse({ returnTo: "/r/main" })).toMatchObject({
      success: true,
      data: { query: { returnTo: "/r/main" } },
    });
    for (const query of [{}, { returnTo: ["/a", "/b"] }, { returnTo: 7 }]) {
      const parsed = parse(query);
      expect(parsed.success, JSON.stringify(query)).toBe(true);
      if (parsed.success) expect(parsed.data.query.returnTo, JSON.stringify(query)).toBeUndefined();
    }
    expect(OidcLoginQuery.parse({ returnTo: "/x", code: "c" })).toEqual({ returnTo: "/x" });
  });

  test("authMethods: unknown OIDC presets read as generic", () => {
    expect(AuthMethods.parse({ local: true, oidc: null })).toEqual({ local: true, oidc: null });
    for (const [provider, expected] of [
      ["entra-id", "entra-id"],
      ["generic", "generic"],
      ["keycloak", "generic"],
    ]) {
      expect(
        AuthMethods.parse({
          local: false,
          oidc: { provider, loginUrl: ROUTES.oidcLogin.path },
        }).oidc?.provider,
        provider,
      ).toBe(expected);
    }
    expect(AuthMethods.safeParse({ local: true }).success).toBe(false);
  });

  test("logout: 204 without a body or 200 with the IdP's end-session page", () => {
    expect(ROUTES.logout.status).toBe(200);
    expect(ROUTES.logout.response).toBe(LogoutResponse);
    expect(LogoutResponse.parse(undefined)).toBeUndefined();
    expect(NoContent.safeParse(undefined).success).toBe(true);
    const endSessionUrl = "https://login.example.com/logout?id_token_hint=t";
    expect(LogoutResponse.parse({ endSessionUrl })).toEqual({ endSessionUrl });
    expect(LogoutResponse.safeParse({}).success).toBe(false);
  });

  test("the end-session page is https, http only at a loopback IdP", () => {
    for (const url of [
      "https://login.example.com/logout",
      "http://localhost:8080/logout",
      "http://127.0.0.1:3997/logout",
      "http://[::1]/logout",
    ]) {
      expect(EndSessionUrl.safeParse(url).success, url).toBe(true);
    }
    for (const url of [
      "http://login.example.com/logout",
      "javascript:alert(1)",
      "ftp://login.example.com/",
      "/logout",
      "",
    ]) {
      expect(EndSessionUrl.safeParse(url).success, url).toBe(false);
    }
  });

  test("oidc_disabled is appended after invalid_import, a 404", () => {
    expect(API_ERROR_CODES.indexOf("oidc_disabled")).toBe(
      API_ERROR_CODES.indexOf("invalid_import") + 1,
    );
    expect(API_ERROR_STATUS.oidc_disabled).toBe(404);
  });
});

describe("sign-in page", () => {
  test("path, param names and the signed-out page", () => {
    expect(LOGIN_PAGE_PATH).toBe("/login");
    expect(LOGIN_PAGE_PARAMS).toEqual({
      returnTo: "returnTo",
      error: "error",
      method: "method",
      signedOut: "signedOut",
    });
    expect(SIGNED_OUT_PAGE).toBe("/login?signedOut=true");
  });

  test("loginPageHref: error before returnTo, returnTo made safe and encoded", () => {
    expect(loginPageHref()).toBe("/login");
    expect(loginPageHref({ error: "oidc_state" })).toBe("/login?error=oidc_state");
    expect(loginPageHref({ error: "oidc_failed", returnTo: "/r/main/process/o2c" })).toBe(
      "/login?error=oidc_failed&returnTo=%2Fr%2Fmain%2Fprocess%2Fo2c",
    );
    expect(loginPageHref({ returnTo: "//evil.example" })).toBe("/login?returnTo=%2F");
    expect(loginPageHref({ method: "local" })).toBe("/login?method=local");
  });

  test("readLoginPageSearch reads what loginPageHref writes", () => {
    const search = {
      error: "oidc_denied",
      returnTo: "/r/main",
      method: "local",
      signedOut: true,
    } as const;
    const query = (loginPageHref(search).split("?")[1] ?? "").split("&").map((pair) => {
      const [name = "", value = ""] = pair.split("=");
      return [name, decodeURIComponent(value)] as const;
    });
    expect(readLoginPageSearch(Object.fromEntries(query))).toEqual(search);
    // A router that parses values as JSON hands over `true`.
    expect(readLoginPageSearch({ signedOut: true }).signedOut).toBe(true);
    expect(
      readLoginPageSearch({ returnTo: 5, error: "Bad Code!", method: "oidc", signedOut: "yes" }),
    ).toEqual({ returnTo: undefined, error: undefined, method: undefined, signedOut: undefined });
  });

  test("the OIDC login error codes", () => {
    expect(OIDC_LOGIN_ERRORS).toEqual([
      "oidc_unavailable",
      "oidc_state",
      "oidc_denied",
      "oidc_failed",
    ]);
    expect(isOidcLoginError("oidc_state")).toBe(true);
    expect(isOidcLoginError("oidc_disabled")).toBe(false);
    expect(isOidcLoginError(undefined)).toBe(false);
  });

  test("safeReturnTo keeps app-relative paths and refuses everything else", () => {
    expect(safeReturnTo("/r/main/process/o2c")).toBe("/r/main/process/o2c");
    expect(safeReturnTo("/r/scenario%2Ferp-2027/landscape?x=1#a")).toBe(
      "/r/scenario%2Ferp-2027/landscape?x=1#a",
    );
    for (const unsafe of [
      undefined,
      42,
      "",
      "r/main",
      "//evil.example",
      "https://evil.example/",
      "/\\evil.example",
      "/r/main\n",
      "/login",
      "/login?returnTo=%2F",
      "/login/x",
      `/${"a".repeat(2048)}`,
    ]) {
      expect(safeReturnTo(unsafe), String(unsafe)).toBe("/");
    }
    expect(safeReturnTo("/loginx")).toBe("/loginx");
  });
});
