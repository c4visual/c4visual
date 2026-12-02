import { describe, expect, test } from "vitest";
import {
  decodeAuthorizationRequest,
  encodeAuthorizationRequest,
  MAX_ENCODED_AUTHORIZATION_REQUEST,
  OAUTH_REFUSALS,
  OAuthAuthorizationQuery,
  OAuthConsent,
  OAuthDecisionRequest,
  OAuthRedirect,
  ROUTES,
} from "../src/index";

const REQUEST = {
  response_type: "code",
  client_id: "A1b2C3d4E5f6G7h8I9j0Kl",
  redirect_uri: "https://claude.ai/api/mcp/auth_callback",
  code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
  code_challenge_method: "S256",
  state: "123",
  scope: "read propose",
  resource: "https://c4visual.example.com/mcp",
};

describe("the consent page's request parameter", () => {
  test("round-trips the parameters as text, also a numeric state and non-ASCII", () => {
    for (const query of [
      REQUEST,
      { ...REQUEST, state: "Zustand äöü € 😀" },
      { client_id: "x" },
      {},
      // Every remainder of the base64 groups.
      { state: "a" },
      { state: "ab" },
      { state: "abc" },
    ]) {
      const encoded = encodeAuthorizationRequest(query);
      expect(encoded, JSON.stringify(query)).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(decodeAuthorizationRequest(encoded)).toEqual(query);
    }
  });

  test("is base64url of the JSON, as any decoder reads it", () => {
    // `{"state":"123"}`, as `Buffer.from(…).toString("base64url")` writes it.
    expect(encodeAuthorizationRequest({ state: "123" })).toBe("eyJzdGF0ZSI6IjEyMyJ9");
  });

  test("refuses what is too long or no such request", () => {
    expect(
      encodeAuthorizationRequest({ state: "s".repeat(MAX_ENCODED_AUTHORIZATION_REQUEST) }),
    ).toBe(null);
    for (const value of [
      undefined,
      42,
      "",
      "not base64!",
      "A",
      // `[1,2]`, `{"state":7}` and `{` as base64url.
      "WzEsMl0",
      "eyJzdGF0ZSI6N30",
      "ew",
      "x".repeat(MAX_ENCODED_AUTHORIZATION_REQUEST + 1),
    ]) {
      expect(decodeAuthorizationRequest(value), String(value)).toBeNull();
    }
  });
});

describe("the consent API's requests", () => {
  test("are strict: an unknown key is refused, not dropped", () => {
    expect(OAuthAuthorizationQuery.parse(REQUEST)).toEqual(REQUEST);
    expect(OAuthAuthorizationQuery.safeParse({ ...REQUEST, prompt: "none" }).success).toBe(false);
    const decision = { ...REQUEST, decision: "allow" };
    expect(OAuthDecisionRequest.parse(decision)).toEqual(decision);
    expect(OAuthDecisionRequest.safeParse({ ...decision, prompt: "none" }).success).toBe(false);
    expect(OAuthDecisionRequest.safeParse({ ...REQUEST, decision: "maybe" }).success).toBe(false);
  });

  test("a consent page's request with an unknown key is no such request", () => {
    const encoded = encodeAuthorizationRequest({ ...REQUEST, prompt: "none" } as typeof REQUEST);
    expect(decodeAuthorizationRequest(encoded)).toBeNull();
  });
});

describe("routes", () => {
  test("the consent page's API: viewer, session only", () => {
    for (const route of [ROUTES.oauthAuthorization, ROUTES.decideOAuthAuthorization]) {
      expect([route.path, route.role, route.tokenScope, route.status]).toEqual([
        "/api/v1/oauth/authorization",
        "viewer",
        "none",
        200,
      ]);
    }
    expect(ROUTES.oauthAuthorization.method).toBe("GET");
    expect(ROUTES.decideOAuthAuthorization.method).toBe("POST");
  });

  test("a consent names at least one scope; a redirect its target", () => {
    const consent = {
      status: "consent",
      client: { name: null, redirectTarget: "claude.ai" },
      scopes: ["read"],
    };
    expect(OAuthConsent.parse(consent)).toEqual(consent);
    expect(OAuthConsent.safeParse({ ...consent, scopes: [] }).success).toBe(false);
    expect(OAuthConsent.safeParse({ ...consent, scopes: ["commit"] }).success).toBe(false);
    expect(OAuthRedirect.safeParse({ status: "redirect", redirectTo: "" }).success).toBe(false);
  });

  test("the check answers a consent only; the redirect comes with the decision", () => {
    expect(ROUTES.oauthAuthorization.response).toBe(OAuthConsent);
    expect(ROUTES.decideOAuthAuthorization.response).toBe(OAuthRedirect);
    // Every refusal is an error text on the consent page, whose route takes `?error=<reason>`.
    expect([...OAUTH_REFUSALS]).toEqual([
      "invalid_client",
      "invalid_redirect_uri",
      "unsupported_response_type",
      "invalid_request",
      "invalid_target",
      "invalid_scope",
    ]);
    for (const reason of OAUTH_REFUSALS) expect(reason).toMatch(/^[a-z_]{1,64}$/);
  });
});
