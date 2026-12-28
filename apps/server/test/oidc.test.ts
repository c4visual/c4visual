import { safeReturnTo } from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { encodePendingLogin } from "../src/auth/cookie.ts";
import { hasGroupsOverage, readGroups } from "../src/auth/oidc.ts";
import type { Role } from "../src/auth/roles.ts";
import { apiTokens, roleMappings, sessions, users } from "../src/db/schema.ts";
import { buildInfo } from "../src/version.ts";
import type { AuditEvent } from "../src/write/audit.ts";
import { login, type TestServer, type TestServerOptions, useTestServer } from "./helpers.ts";
import { MockOidcProvider, SIGNED_OUT_URL } from "./mock-oidc-provider.ts";
import { oidcLogin, startOidcLogin } from "./oidc-login.ts";

const startServer = useTestServer();
let provider: MockOidcProvider;

beforeAll(async () => {
  provider = await MockOidcProvider.start();
});
afterAll(() => provider.close());
beforeEach(() => provider.reset());

function withOidc(
  options: TestServerOptions & { oidc?: Parameters<MockOidcProvider["config"]>[0] } = {},
) {
  const { oidc, ...rest } = options;
  return startServer({ ...rest, config: { oidc: provider.config(oidc), ...rest.config } });
}

async function mapGroup(server: TestServer, group: string, role: Role, department?: string) {
  await server.db
    .insert(roleMappings)
    .values({ idpGroup: group, role, department: department ?? null });
}

async function sessionOf(server: TestServer, cookie: string | null) {
  const response = await server.app.inject({
    method: "GET",
    url: "/api/v1/session",
    headers: cookie ? { cookie } : {},
  });
  return { status: response.statusCode, body: response.json() };
}

describe("GET /api/v1/auth/oidc/login", () => {
  test("redirects to the IdP with PKCE S256, state, nonce and the configured scopes", async () => {
    const { app } = await withOidc();
    const response = await app.inject({ method: "GET", url: "/api/v1/auth/oidc/login" });
    expect(response.statusCode).toBe(302);
    const location = new URL(response.headers.location ?? "");
    expect(`${location.origin}${location.pathname}`).toBe(`${provider.issuer}/authorize`);
    const query = Object.fromEntries(location.searchParams);
    expect(query).toMatchObject({
      client_id: "c4visual",
      response_type: "code",
      redirect_uri: "http://localhost:3000/api/v1/auth/oidc/callback",
      scope: "openid profile email",
      code_challenge_method: "S256",
    });
    expect(query.code_challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(query.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(query.nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const [state] = response.cookies;
    expect(state).toMatchObject({ name: "c4v_oidc", httpOnly: true, sameSite: "Lax", path: "/" });
    expect(state?.maxAge).toBe(600);
    // The verifier and the state stay server-side signed; the cookie value is not readable
    // as the challenge.
    expect(state?.value).not.toContain(query.code_challenge);
  });

  test("answers 404 when OIDC is disabled", async () => {
    const { app } = await startServer();
    for (const url of ["/api/v1/auth/oidc/login", "/api/v1/auth/oidc/callback?code=x&state=y"]) {
      const response = await app.inject({ method: "GET", url });
      expect(response.statusCode).toBe(404);
      expect(response.json()).toMatchObject({ code: "oidc_disabled" });
    }
  });

  test("redirects to the login page when discovery fails, keeping returnTo", async () => {
    const issuer = provider.issuer.replace("/realms/c4v", "/realms/none");
    const { app, logs } = await withOidc({ oidc: { issuer } });
    const response = await app.inject({ method: "GET", url: "/api/v1/auth/oidc/login" });
    expect(response.statusCode).toBe(302);
    expect(response.headers.location).toBe(
      "http://localhost:3000/login?error=oidc_unavailable&returnTo=%2F",
    );
    expect(logs.join("")).toContain("oidc discovery failed");

    const deepLink = await app.inject({
      method: "GET",
      url: "/api/v1/auth/oidc/login?returnTo=%2Fr%2Fmain%2Fprocess%2Fo2c",
    });
    expect(deepLink.headers.location).toBe(
      "http://localhost:3000/login?error=oidc_unavailable&returnTo=%2Fr%2Fmain%2Fprocess%2Fo2c",
    );
    const unsafe = await app.inject({
      method: "GET",
      url: "/api/v1/auth/oidc/login?returnTo=%2F%2Fevil.example",
    });
    expect(unsafe.headers.location).toBe(
      "http://localhost:3000/login?error=oidc_unavailable&returnTo=%2F",
    );
  });
});

describe("OIDC login", () => {
  test("creates the user and a session, then returns to the requested page", async () => {
    provider.user = {
      sub: "abc-123",
      name: "Erika Mustermann",
      email: "erika@example.com",
      groups: ["c4v-experts"],
    };
    const server = await withOidc();
    await mapGroup(server, "c4v-experts", "expert");
    const result = await oidcLogin(server.app, { returnTo: "/views/landscape?audience=expert" });

    expect(result.response.statusCode).toBe(302);
    expect(result.response.headers.location).toBe(
      "http://localhost:3000/views/landscape?audience=expert",
    );
    expect(result.response.cookies).toContainEqual(
      expect.objectContaining({ name: "c4v_oidc", value: "" }),
    );
    expect(await sessionOf(server, result.cookie)).toEqual({
      status: 200,
      body: {
        user: { id: expect.any(String), displayName: "Erika Mustermann" },
        build: buildInfo(),
        role: "expert",
        departments: [],
        aiAvailable: false,
        aiUses: { documentDrafts: false, processDrafts: false },
        gitHttp: true,
        mcpOAuth: true,
      },
    });
    const [user] = await server.db.select().from(users);
    expect(user).toMatchObject({
      provider: provider.issuer,
      subject: "abc-123",
      email: "erika@example.com",
      groups: ["c4v-experts"],
    });
    const [stored] = await server.db.select().from(sessions);
    expect(stored?.idToken).toMatch(/^eyJ/);
  });

  test("an OIDC sign-in is a login event of the user with the method oidc; a failed one records nothing", async () => {
    const events: AuditEvent[] = [];
    const server = await withOidc({
      signInAudit: true,
      deps: { recordAudit: async (event) => void events.push(event) },
    });
    const result = await oidcLogin(server.app);
    expect(result.cookie).not.toBeNull();
    const [user] = await server.db.select({ id: users.id }).from(users);
    expect(events).toEqual([
      {
        type: "login",
        actor: { userId: user?.id, tokenId: null, transport: "rest" },
        method: "oidc",
      },
    ]);
    // A callback without the login state starts no session and is no sign-in.
    const failed = await server.app.inject({
      method: "GET",
      url: "/api/v1/auth/oidc/callback?code=x&state=y",
    });
    expect(failed.headers.location).toBe("http://localhost:3000/login?error=oidc_state");
    expect(events).toHaveLength(1);
  });

  test("sends the PKCE verifier and the client secret to the token endpoint", async () => {
    const server = await withOidc();
    const result = await oidcLogin(server.app);
    expect(result.cookie).not.toBeNull();
    const [request] = provider.tokenRequests;
    expect(request?.get("code_verifier")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(request?.get("client_secret")).toBe("test-client-secret");
    expect(request?.get("redirect_uri")).toBe("http://localhost:3000/api/v1/auth/oidc/callback");
  });

  test("works as a public client without a secret", async () => {
    const publicProvider = await MockOidcProvider.start({ clientSecret: null });
    try {
      const server = await startServer({ config: { oidc: publicProvider.config() } });
      const result = await oidcLogin(server.app);
      expect(result.cookie).not.toBeNull();
      expect(publicProvider.tokenRequests[0]?.get("client_secret")).toBeNull();
    } finally {
      await publicProvider.close();
    }
  });

  test("defaults to / for unsafe return paths and the sign-in page", async () => {
    const server = await withOidc();
    for (const returnTo of [
      "https://evil.example",
      "//evil.example/x",
      "/\\evil.example",
      "/login?signedOut=true",
    ]) {
      const result = await oidcLogin(server.app, { returnTo });
      expect(result.response.headers.location, returnTo).toBe("http://localhost:3000/");
    }
  });

  test("updates name, email and groups at the next login, keeping the user", async () => {
    const server = await withOidc();
    await mapGroup(server, "readers", "viewer");
    await mapGroup(server, "writers", "expert");
    provider.user = { sub: "u1", name: "Old Name", email: "old@example.com", groups: ["writers"] };
    const first = await oidcLogin(server.app);
    expect((await sessionOf(server, first.cookie)).body.role).toBe("expert");

    provider.user = { sub: "u1", name: "New Name", groups: ["readers"] };
    const second = await oidcLogin(server.app, { cookie: first.cookie ?? "" });
    const rows = await server.db.select().from(users);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ displayName: "New Name", email: null, groups: ["readers"] });
    expect((await sessionOf(server, second.cookie)).body.role).toBe("viewer");
    // The previous session was replaced.
    expect((await sessionOf(server, first.cookie)).status).toBe(401);
  });

  test("logs a user without mapped groups in, without access", async () => {
    provider.user = { sub: "nobody", groups: ["unmapped"] };
    const server = await withOidc();
    const result = await oidcLogin(server.app);
    expect(result.cookie).not.toBeNull();
    expect((await sessionOf(server, result.cookie)).status).toBe(403);
  });

  test("keeps the local admin login working next to OIDC", async () => {
    const server = await withOidc();
    const cookie = await login(server.app);
    expect((await sessionOf(server, cookie)).body.role).toBe("admin");
  });
});

describe("OIDC callback validation", () => {
  async function expectRejected(server: TestServer, url: string, cookie: string | undefined) {
    const response = await server.app.inject({
      method: "GET",
      url,
      ...(cookie ? { headers: { cookie } } : {}),
    });
    expect(response.statusCode).toBe(302);
    expect(response.cookies.find((c) => c.name === "c4v_session")).toBeUndefined();
    expect(await server.db.select().from(sessions)).toHaveLength(0);
    return response.headers.location;
  }

  test.each([
    ["a wrong nonce", { nonce: "another-nonce" }],
    ["a wrong audience", { aud: "another-client" }],
    ["a wrong issuer", { iss: "http://127.0.0.1:1/realms/evil" }],
    ["an expired ID token", { exp: Math.floor(Date.now() / 1000) - 3600 }],
  ])("rejects an ID token with %s", async (_case, overrides) => {
    provider.idTokenOverrides = overrides;
    const server = await withOidc();
    const result = await oidcLogin(server.app);
    expect(result.cookie).toBeNull();
    expect(result.response.headers.location).toBe(
      "http://localhost:3000/login?error=oidc_failed&returnTo=%2F",
    );
    expect(await server.db.select().from(users)).toHaveLength(0);
  });

  test("rejects an ID token with an invalid signature", async () => {
    provider.signWithForeignKey = true;
    const server = await withOidc();
    const result = await oidcLogin(server.app);
    expect(result.cookie).toBeNull();
    expect(result.response.headers.location).toBe(
      "http://localhost:3000/login?error=oidc_failed&returnTo=%2F",
    );
  });

  test("rejects a callback without the state cookie", async () => {
    const server = await withOidc();
    const start = await server.app.inject({ method: "GET", url: "/api/v1/auth/oidc/login" });
    const authorization = await fetch(start.headers.location ?? "", { redirect: "manual" });
    const callback = new URL(authorization.headers.get("location") ?? "");
    const location = await expectRejected(server, `${callback.pathname}${callback.search}`, "");
    expect(location).toBe("http://localhost:3000/login?error=oidc_state");
  });

  test("rejects a callback whose state does not match the cookie (login CSRF)", async () => {
    const server = await withOidc();
    // The attacker's own authorization response, replayed into the victim's browser.
    const attacker = await server.app.inject({ method: "GET", url: "/api/v1/auth/oidc/login" });
    const authorization = await fetch(attacker.headers.location ?? "", { redirect: "manual" });
    const callback = new URL(authorization.headers.get("location") ?? "");
    const victim = await server.app.inject({ method: "GET", url: "/api/v1/auth/oidc/login" });
    const state = victim.cookies.find((c) => c.name === "c4v_oidc");
    const location = await expectRejected(
      server,
      `${callback.pathname}${callback.search}`,
      `c4v_oidc=${state?.value}`,
    );
    expect(location).toBe("http://localhost:3000/login?error=oidc_state&returnTo=%2F");
  });

  test("rejects a tampered or expired state cookie", async () => {
    const server = await withOidc();
    await server.app.ready();
    const pending = {
      state: "s".repeat(43),
      nonce: "n".repeat(43),
      codeVerifier: "v".repeat(43),
      returnTo: "/",
    };
    const url = `/api/v1/auth/oidc/callback?code=abc&state=${pending.state}`;
    const expired = server.app.signCookie(
      encodePendingLogin({ ...pending, expiresAt: Date.now() - 1000 }),
    );
    const unsigned = encodePendingLogin({ ...pending, expiresAt: Date.now() + 60_000 });
    for (const cookie of [`c4v_oidc=${expired}`, `c4v_oidc=${unsigned}`, "c4v_oidc=garbage"]) {
      expect(await expectRejected(server, url, cookie)).toBe(
        "http://localhost:3000/login?error=oidc_state",
      );
    }
  });

  test("rejects a replayed callback: the IdP redeems a code only once", async () => {
    const server = await withOidc();
    const start = await server.app.inject({ method: "GET", url: "/api/v1/auth/oidc/login" });
    const state = start.cookies.find((c) => c.name === "c4v_oidc");
    const authorization = await fetch(start.headers.location ?? "", { redirect: "manual" });
    const callback = new URL(authorization.headers.get("location") ?? "");
    // A captured callback URL plus a captured state cookie.
    const replay = () =>
      server.app.inject({
        method: "GET",
        url: `${callback.pathname}${callback.search}`,
        headers: { cookie: `c4v_oidc=${state?.value}` },
      });
    expect((await replay()).headers.location).toBe("http://localhost:3000/");
    expect((await replay()).headers.location).toBe(
      "http://localhost:3000/login?error=oidc_failed&returnTo=%2F",
    );
  });

  test("reports an error from the IdP as oidc_denied", async () => {
    provider.authorizationError = "access_denied";
    const server = await withOidc();
    const result = await oidcLogin(server.app);
    expect(result.cookie).toBeNull();
    expect(result.callbackUrl.searchParams.get("error")).toBe("access_denied");
    expect(result.response.headers.location).toBe(
      "http://localhost:3000/login?error=oidc_denied&returnTo=%2F",
    );
  });

  test.each([
    [
      "oidc_denied",
      () => {
        provider.authorizationError = "access_denied";
      },
    ],
    [
      "oidc_failed",
      () => {
        provider.idTokenOverrides = { nonce: "another-nonce" };
      },
    ],
  ])("a failed login (%s) keeps the deep link for the retry", async (code, fail) => {
    fail();
    const server = await withOidc();
    const returnTo = "/r/scenario%2Ferp-2027/process/o2c?step=s1#bpmn";
    const result = await oidcLogin(server.app, { returnTo });
    expect(result.cookie).toBeNull();
    expect(result.response.headers.location).toBe(
      `http://localhost:3000/login?error=${code}&returnTo=${encodeURIComponent(returnTo)}`,
    );
    const location = new URL(result.response.headers.location ?? "");
    expect(Object.fromEntries(location.searchParams)).toEqual({ error: code, returnTo });

    // Trying again from there leads to the deep link.
    provider.reset();
    const retry = await oidcLogin(server.app, {
      returnTo: location.searchParams.get("returnTo") ?? "",
    });
    expect(retry.cookie).not.toBeNull();
    expect(retry.response.headers.location).toBe(`http://localhost:3000${returnTo}`);
  });

  test("a foreign login state keeps the returnTo of the browser's own login", async () => {
    const server = await withOidc();
    const attacker = await server.app.inject({ method: "GET", url: "/api/v1/auth/oidc/login" });
    const authorization = await fetch(attacker.headers.location ?? "", { redirect: "manual" });
    const callback = new URL(authorization.headers.get("location") ?? "");
    const victim = await server.app.inject({
      method: "GET",
      url: "/api/v1/auth/oidc/login?returnTo=%2Fr%2Fmain%2Fcapabilities",
    });
    const state = victim.cookies.find((c) => c.name === "c4v_oidc");
    const location = await expectRejected(
      server,
      `${callback.pathname}${callback.search}`,
      `c4v_oidc=${state?.value}`,
    );
    expect(location).toBe(
      "http://localhost:3000/login?error=oidc_state&returnTo=%2Fr%2Fmain%2Fcapabilities",
    );
  });

  describe("a stale callback in a signed-in browser", () => {
    // An older sign-in's page (another tab, the back button): its callback, never finished.
    async function staleCallback(server: TestServer): Promise<string> {
      const older = await startOidcLogin(server.app);
      const authorization = await fetch(older.authorizationUrl, { redirect: "manual" });
      const callback = new URL(authorization.headers.get("location") ?? "");
      // The query's returnTo is never trusted.
      callback.searchParams.set("returnTo", "/r/main/evil");
      return `${callback.pathname}${callback.search}`;
    }

    async function expectAppOpened(server: TestServer, url: string, cookie: string) {
      const before = await server.db.select({ tokenHash: sessions.tokenHash }).from(sessions);
      const response = await server.app.inject({ method: "GET", url, headers: { cookie } });
      expect(response.statusCode).toBe(302);
      expect(response.cookies.find((c) => c.name === "c4v_session")).toBeUndefined();
      expect(response.cookies).toContainEqual(
        expect.objectContaining({ name: "c4v_oidc", value: "" }),
      );
      expect(await server.db.select({ tokenHash: sessions.tokenHash }).from(sessions)).toEqual(
        before,
      );
      const output = server.logs.join("");
      expect(output).toContain("oidc callback with a stale login state in a signed-in browser");
      expect(output).not.toContain("oidc login failed");
      return response.headers.location;
    }

    test("without a login state opens the app at /, with no new session and no error", async () => {
      const server = await withOidc();
      const url = await staleCallback(server);
      const signedIn = await oidcLogin(server.app);
      expect(signedIn.cookie).not.toBeNull();
      const location = await expectAppOpened(server, url, signedIn.cookie ?? "");
      expect(location).toBe("http://localhost:3000/");
      // Still signed in (403: the user's groups map to no role), not 401.
      expect((await sessionOf(server, signedIn.cookie)).status).toBe(403);
      const line = server.logs.find((l) => l.includes("stale login state"));
      expect(JSON.parse(line ?? "{}")).toMatchObject({ level: 30, code: "oidc_state" });
      expect(line).not.toContain(new URL(`http://x${url}`).searchParams.get("state") ?? "<state>");
    });

    test("with another login's state opens the app at that login's returnTo", async () => {
      const server = await withOidc();
      const url = await staleCallback(server);
      const signedIn = await oidcLogin(server.app);
      const pending = await startOidcLogin(server.app, { returnTo: "/r/main/capabilities" });
      const location = await expectAppOpened(
        server,
        url,
        `${signedIn.cookie}; ${pending.stateCookie}`,
      );
      expect(location).toBe("http://localhost:3000/r/main/capabilities");
    });

    test("an expired or unknown session still goes to the sign-in page", async () => {
      const server = await withOidc();
      const url = await staleCallback(server);
      const signedIn = await oidcLogin(server.app);
      expect(signedIn.cookie).not.toBeNull();
      await server.db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) });
      for (const cookie of [signedIn.cookie ?? "", "c4v_session=garbage"]) {
        const response = await server.app.inject({ method: "GET", url, headers: { cookie } });
        expect(response.headers.location).toBe("http://localhost:3000/login?error=oidc_state");
      }
    });
  });

  test("uses the configured public URL for error and return redirects", async () => {
    const server = await withOidc({ config: { publicUrl: "https://c4v.example.com/arch/" } });
    provider.authorizationError = "access_denied";
    const start = await server.app.inject({ method: "GET", url: "/api/v1/auth/oidc/login" });
    const state = start.cookies.find((c) => c.name === "__Host-c4v_oidc");
    expect(state).toMatchObject({ secure: true });
    const authorization = await fetch(start.headers.location ?? "", { redirect: "manual" });
    const callback = new URL(authorization.headers.get("location") ?? "");
    const response = await server.app.inject({
      method: "GET",
      url: `${callback.pathname}${callback.search}`,
      headers: { cookie: `__Host-c4v_oidc=${state?.value}` },
    });
    expect(response.headers.location).toBe(
      "https://c4v.example.com/arch/login?error=oidc_denied&returnTo=%2F",
    );
  });
});

describe("role mapping", () => {
  test("unions the roles of all mapped groups and collects keyuser departments", async () => {
    const server = await withOidc();
    await mapGroup(server, "einkauf-keyusers", "keyuser", "einkauf");
    await mapGroup(server, "vertrieb-keyusers", "keyuser", "vertrieb");
    await mapGroup(server, "everyone", "viewer");
    await mapGroup(server, "architects", "expert");
    provider.user = { sub: "k1", groups: ["vertrieb-keyusers", "einkauf-keyusers", "everyone"] };
    const keyuser = await oidcLogin(server.app);
    expect((await sessionOf(server, keyuser.cookie)).body).toMatchObject({
      role: "keyuser",
      departments: ["org:einkauf", "org:vertrieb"],
    });

    provider.user = { sub: "e1", groups: ["architects", "einkauf-keyusers"] };
    const expert = await oidcLogin(server.app);
    expect((await sessionOf(server, expert.cookie)).body).toMatchObject({
      role: "expert",
      departments: ["org:einkauf"],
    });
  });

  test("matches groups exactly, case-sensitively", async () => {
    const server = await withOidc();
    await mapGroup(server, "Architects", "expert");
    provider.user = { sub: "e1", groups: ["architects", "Architects "] };
    const result = await oidcLogin(server.app);
    expect((await sessionOf(server, result.cookie)).status).toBe(403);
  });

  test("applies a deleted mapping to open sessions at once", async () => {
    const server = await withOidc();
    await mapGroup(server, "architects", "expert");
    await mapGroup(server, "everyone", "viewer");
    provider.user = { sub: "e1", groups: ["architects", "everyone"] };
    const result = await oidcLogin(server.app);
    expect((await sessionOf(server, result.cookie)).body.role).toBe("expert");
    await server.db.delete(roleMappings).where(eq(roleMappings.idpGroup, "architects"));
    expect((await sessionOf(server, result.cookie)).body.role).toBe("viewer");
  });

  test("reads the groups from a nested claim path", async () => {
    const server = await withOidc({ oidc: { groupsClaim: "realm_access.roles" } });
    await mapGroup(server, "c4v-admin", "admin");
    provider.user = { sub: "a1", realm_access: { roles: ["c4v-admin", "offline_access"] } };
    const result = await oidcLogin(server.app);
    expect((await sessionOf(server, result.cookie)).body.role).toBe("admin");
  });

  test("reads Entra ID app roles from the roles claim", async () => {
    const server = await withOidc({ oidc: { provider: "entra-id", groupsClaim: "roles" } });
    await mapGroup(server, "C4visual.Expert", "expert");
    provider.user = { sub: "e1", roles: ["C4visual.Expert"], groups: ["ignored"] };
    const result = await oidcLogin(server.app);
    expect((await sessionOf(server, result.cookie)).body.role).toBe("expert");
  });

  test("falls back to the userinfo endpoint when the ID token has no groups", async () => {
    const server = await withOidc();
    await mapGroup(server, "architects", "expert");
    provider.user = { sub: "e1" };
    provider.userinfo = { groups: ["architects"], name: "From Userinfo" };
    const result = await oidcLogin(server.app);
    expect(provider.userinfoRequests).toBe(1);
    expect((await sessionOf(server, result.cookie)).body).toMatchObject({
      role: "expert",
      user: { displayName: "From Userinfo" },
    });
  });

  test("does not ask userinfo when the ID token carries the groups claim", async () => {
    const server = await withOidc();
    provider.user = { sub: "e1", groups: [] };
    await oidcLogin(server.app);
    expect(provider.userinfoRequests).toBe(0);
  });

  test("grants nothing and warns on an Entra ID groups overage", async () => {
    const server = await withOidc({ oidc: { provider: "entra-id" } });
    await mapGroup(server, "architects", "expert");
    provider.user = {
      sub: "e1",
      _claim_names: { groups: "src1" },
      _claim_sources: { src1: { endpoint: "https://graph.microsoft.com/v1.0/users/x" } },
    };
    const result = await oidcLogin(server.app);
    expect(provider.userinfoRequests).toBe(0);
    expect((await sessionOf(server, result.cookie)).status).toBe(403);
    expect(server.logs.join("")).toContain("oidc groups overage");
  });
});

describe("logout", () => {
  test("returns the IdP's end-session URL for an OIDC session", async () => {
    const server = await withOidc();
    const { cookie } = await oidcLogin(server.app);
    const [stored] = await server.db.select({ idToken: sessions.idToken }).from(sessions);
    const response = await server.app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: { cookie: cookie ?? "" },
    });
    expect(response.statusCode).toBe(200);
    const url = new URL(response.json().endSessionUrl);
    expect(`${url.origin}${url.pathname}`).toBe(`${provider.issuer}/logout`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: "c4visual",
      id_token_hint: stored?.idToken,
      post_logout_redirect_uri: SIGNED_OUT_URL,
    });
    expect(await server.db.select().from(sessions)).toHaveLength(0);
    expect((await sessionOf(server, cookie)).status).toBe(401);
  });

  test("the IdP sends the browser back to the web app's signed-out page", async () => {
    const server = await withOidc();
    const { cookie } = await oidcLogin(server.app);
    const response = await server.app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: { cookie: cookie ?? "" },
    });
    // The mock IdP redirects only to an exactly registered post-logout URL, like Entra ID.
    const endSession = await fetch(response.json().endSessionUrl, { redirect: "manual" });
    expect(endSession.status).toBe(302);
    expect(endSession.headers.get("location")).toBe("http://localhost:3000/login?signedOut=true");
  });

  test("answers 204 when the IdP has no end-session endpoint", async () => {
    const plain = await MockOidcProvider.start({ endSession: false });
    try {
      const server = await startServer({ config: { oidc: plain.config() } });
      const { cookie } = await oidcLogin(server.app);
      const response = await server.app.inject({
        method: "POST",
        url: "/api/v1/auth/logout",
        headers: { cookie: cookie ?? "" },
      });
      expect(response.statusCode).toBe(204);
    } finally {
      await plain.close();
    }
  });

  test("answers 204 when the IdP's end-session URL breaks the contract's https rule", async () => {
    const insecure = await MockOidcProvider.start({
      endSessionEndpoint: "http://idp.example.com/logout",
    });
    try {
      const server = await startServer({ config: { oidc: insecure.config() } });
      const { cookie } = await oidcLogin(server.app);
      const response = await server.app.inject({
        method: "POST",
        url: "/api/v1/auth/logout",
        headers: { cookie: cookie ?? "" },
      });
      expect(response.statusCode).toBe(204);
      expect(await server.db.select().from(sessions)).toHaveLength(0);
      const output = server.logs.join("");
      expect(output).toContain("oidc end session URL refused");
      expect(output).not.toContain("idp.example.com");
    } finally {
      await insecure.close();
    }
  });

  test("answers 204 for the local admin even with OIDC enabled", async () => {
    const server = await withOidc();
    const cookie = await login(server.app);
    const response = await server.app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: { cookie },
    });
    expect(response.statusCode).toBe(204);
  });
});

describe("GET /api/v1/auth/methods", () => {
  test("lists the enabled login methods", async () => {
    // Three configurations on one database: the methods come from the config only, and two more
    // test databases meant two more PGlite boots, which took this test past its 5 s on the 2-vCPU
    // CI runner while every package's tests ran at once.
    const local = await startServer();
    const database = { db: local.db, client: local.client };
    const both = await withOidc({ database, oidc: { provider: "entra-id" } });
    const oidcOnly = await withOidc({ database, config: { localAdmin: null } });
    const methods = async (server: TestServer) =>
      (await server.app.inject({ method: "GET", url: "/api/v1/auth/methods" })).json();
    // Without OIDC, local accounts are on (`auto`, ADR-0038); with it, off.
    expect(await methods(local)).toEqual({ local: true, localAccounts: true, oidc: null });
    expect(await methods(both)).toEqual({
      local: true,
      oidc: { provider: "entra-id", loginUrl: "/api/v1/auth/oidc/login" },
    });
    expect(await methods(oidcOnly)).toMatchObject({ local: false });
  });
});

describe("startup", () => {
  test("keeps OIDC sessions across restarts and revokes them when the issuer changes", async () => {
    provider.user = { sub: "v1", groups: ["everyone"] };
    const first = await withOidc();
    await mapGroup(first, "everyone", "viewer");
    const { cookie } = await oidcLogin(first.app);
    const database = { db: first.db, client: first.client };

    const same = await withOidc({ database });
    expect((await sessionOf(same, cookie)).status).toBe(200);

    const other = await withOidc({ database, oidc: { issuer: "https://idp.example.com/other" } });
    expect((await sessionOf(other, cookie)).status).toBe(401);
  });

  test("revokes OIDC users' API tokens when the issuer changes; its return restores none", async () => {
    provider.user = { sub: "v1", groups: ["everyone"] };
    const first = await withOidc();
    await mapGroup(first, "everyone", "viewer");
    const { cookie } = await oidcLogin(first.app);
    const created = await first.app.inject({
      method: "POST",
      url: "/api/v1/api-tokens",
      headers: cookie ? { cookie } : {},
      payload: { name: "MCP laptop" },
    });
    expect(created.statusCode).toBe(201);
    const token = created.json().token as string;
    const bearer = async (server: TestServer) =>
      (
        await server.app.inject({
          method: "GET",
          url: "/api/v1/session",
          headers: { authorization: `Bearer ${token}` },
        })
      ).statusCode;
    const database = { db: first.db, client: first.client };

    expect(await bearer(await withOidc({ database }))).toBe(200);
    const other = await withOidc({ database, oidc: { issuer: "https://idp.example.com/other" } });
    expect(await bearer(other)).toBe(401);
    expect(await first.db.select().from(apiTokens)).toHaveLength(0);
    const [user] = await first.db
      .select({ id: users.id, provider: users.provider })
      .from(users)
      .where(eq(users.subject, "v1"));
    const logged = other.logs
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((line) => line.msg === "api token revoked: sign-in provider no longer configured");
    expect(logged).toMatchObject([
      { userId: user?.id, tokenName: "MCP laptop", provider: user?.provider },
    ]);
    expect(other.logs.join("")).not.toContain(token);

    expect(await bearer(await withOidc({ database }))).toBe(401);
  });

  test("revokes OIDC sessions when OIDC is disabled", async () => {
    const first = await withOidc();
    const { cookie } = await oidcLogin(first.app);
    const disabled = await startServer({ database: { db: first.db, client: first.client } });
    expect((await sessionOf(disabled, cookie)).status).toBe(401);
  });
});

describe("logging", () => {
  test("logs no tokens, codes, names, emails or group names", async () => {
    provider.user = {
      sub: "subject-1",
      name: "Erika Mustermann",
      email: "erika@example.com",
      groups: ["secret-project-group"],
    };
    const server = await withOidc();
    const result = await oidcLogin(server.app);
    const [stored] = await server.db.select({ idToken: sessions.idToken }).from(sessions);
    const output = server.logs.join("");
    for (const secret of [
      result.callbackUrl.searchParams.get("code") ?? "<code>",
      result.callbackUrl.searchParams.get("state") ?? "<state>",
      stored?.idToken ?? "<id token>",
      "Erika Mustermann",
      "erika@example.com",
      "secret-project-group",
      "test-client-secret",
    ]) {
      expect(output).not.toContain(secret);
    }
    expect(output).toContain("/api/v1/auth/oidc/callback?[redacted]");
    expect(output).toContain("oidc user logged in");
  });
});

describe("claims helpers", () => {
  test("readGroups accepts arrays and single strings and ignores other values", () => {
    expect(readGroups({ groups: ["b", "a", "b", 7, "", null] }, "groups")).toEqual(["a", "b"]);
    expect(readGroups({ groups: "only" }, "groups")).toEqual(["only"]);
    expect(readGroups({ groups: { a: 1 } }, "groups")).toEqual([]);
    expect(readGroups({}, "groups")).toBeUndefined();
    expect(readGroups({ groups: ["x".repeat(257), "ok"] }, "groups")).toEqual(["ok"]);
  });

  test("readGroups prefers an exact claim name over a dotted path", () => {
    const claims = { "https://example.com/groups": ["namespaced"], a: { b: ["nested"] } };
    expect(readGroups(claims, "https://example.com/groups")).toEqual(["namespaced"]);
    expect(readGroups(claims, "a.b")).toEqual(["nested"]);
    expect(readGroups(claims, "a.__proto__")).toBeUndefined();
    expect(readGroups({ a: ["x"] }, "a.length")).toBeUndefined();
  });

  test("hasGroupsOverage detects Entra ID's overage indicators", () => {
    expect(hasGroupsOverage({ _claim_names: { groups: "src1" } }, "groups")).toBe(true);
    expect(hasGroupsOverage({ hasgroups: true }, "groups")).toBe(true);
    expect(hasGroupsOverage({ groups: ["a"] }, "groups")).toBe(false);
    expect(hasGroupsOverage({ _claim_names: { groups: "src1" } }, "roles")).toBe(false);
  });

  test("safeReturnTo keeps app-relative paths only, never the sign-in page", () => {
    expect(safeReturnTo("/views/x?y=1#z")).toBe("/views/x?y=1#z");
    expect(safeReturnTo("/logins")).toBe("/logins");
    for (const value of [
      "/login",
      "/login?signedOut=true",
      "/login#x",
      "/login/",
      undefined,
      42,
      "",
      "views",
      "//evil.example",
      "/\\evil.example",
      "https://evil.example",
      "/a\nb",
      `/${"x".repeat(2048)}`,
    ]) {
      expect(safeReturnTo(value), String(value)).toBe("/");
    }
  });
});
