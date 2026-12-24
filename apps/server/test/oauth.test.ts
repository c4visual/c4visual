// ADR-0034: MCP sign-in with the company login. C4visual is the OAuth 2.1 authorization
// server of `/mcp`: metadata, dynamic client registration, the consent page's API with a session,
// the token endpoint (authorization code with PKCE, rotating refresh tokens), revocation, and
// connections in the token lists that their owner and admins revoke.

import { createHash, randomBytes } from "node:crypto";
import { decodeAuthorizationRequest, type OAuthRefusal, ROUTES } from "@c4visual/api-contract";
import { LATEST_PROTOCOL_VERSION } from "@modelcontextprotocol/sdk/types.js";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, test, vi } from "vitest";
import * as oauth from "../src/auth/oauth.ts";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  CONNECTION_TTL_DAYS,
  IDLE_CLIENT_TTL_DAYS,
  issueCode,
  MAX_SUPERSEDED_REFRESH_TOKENS,
  MAX_UNUSED_CLIENTS,
  OAuthError,
  redeemCode,
} from "../src/auth/oauth.ts";
import type { Role } from "../src/auth/roles.ts";
import { createSession, deleteUnlinkedOAuthCodes, endUserSessions } from "../src/auth/sessions.ts";
import type { Database } from "../src/db/client.ts";
import { apiTokens, oauthClients, oauthCodes, oauthRefreshHistory } from "../src/db/schema.ts";
import type { AuditEvent } from "../src/write/audit.ts";
import { sessionFor, type TestServer, type TestServerOptions, useTestServer } from "./helpers.ts";

const startServer = useTestServer({ warm: true });
afterEach(() => vi.restoreAllMocks());

const ISSUER = "http://localhost:3000";
const RESOURCE = `${ISSUER}/mcp`;
const METADATA = `${ISSUER}/.well-known/oauth-protected-resource/mcp`;
/** Claude's redirect URI for custom connectors. */
const CLAUDE_REDIRECT = "https://claude.ai/api/mcp/auth_callback";
const DAY_MS = 24 * 60 * 60 * 1000;

/** A test server with a clock the test moves, and the audit events it recorded. */
async function oauthServer(options: TestServerOptions = {}) {
  let clock = Date.now();
  const events: AuditEvent[] = [];
  const server = await startServer({
    ...options,
    deps: {
      now: () => new Date(clock),
      recordAudit: async (event) => void events.push(event),
      ...options.deps,
    },
  });
  return {
    ...server,
    events,
    advance(ms: number) {
      clock += ms;
    },
    /** A new login session of `userId` on the test's clock. */
    async sessionOf(userId: string): Promise<string> {
      const { token } = await createSession(server.db, { userId, ttlHours: 1 }, new Date(clock));
      return `c4v_session=${server.app.signCookie(token)}`;
    },
  };
}

function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

async function register(
  app: FastifyInstance,
  body: object = { client_name: "Claude", redirect_uris: [CLAUDE_REDIRECT] },
) {
  return app.inject({ method: "POST", url: "/oauth/register", payload: body });
}

async function clientId(app: FastifyInstance, redirectUri = CLAUDE_REDIRECT): Promise<string> {
  const response = await register(app, { client_name: "Claude", redirect_uris: [redirectUri] });
  expect(response.statusCode, response.body).toBe(201);
  return response.json().client_id as string;
}

/** An authorization request as the client puts it into the consent page's URL. */
function authorization(client: string, challenge: string, extra: Record<string, string> = {}) {
  return {
    response_type: "code",
    client_id: client,
    redirect_uri: CLAUDE_REDIRECT,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "state-123",
    scope: "read propose",
    resource: RESOURCE,
    ...extra,
  };
}

function checkRequest(app: FastifyInstance, cookie: string, query: Record<string, string>) {
  return app.inject({
    method: "GET",
    url: `/api/v1/oauth/authorization?${new URLSearchParams(query)}`,
    headers: { cookie },
  });
}

function decide(
  app: FastifyInstance,
  cookie: string,
  query: Record<string, string>,
  decision: "allow" | "deny" = "allow",
) {
  return app.inject({
    method: "POST",
    url: "/api/v1/oauth/authorization",
    headers: { cookie },
    payload: { ...query, decision },
  });
}

/** The code of an approved request, from the redirect the consent page follows. */
async function approve(app: FastifyInstance, cookie: string, query: Record<string, string>) {
  const response = await decide(app, cookie, query);
  expect(response.statusCode, response.body).toBe(200);
  const redirect = new URL(response.json().redirectTo as string);
  expect(redirect.searchParams.get("state")).toBe(query.state);
  expect(redirect.searchParams.get("iss")).toBe(ISSUER);
  return redirect.searchParams.get("code") ?? "";
}

function tokenRequest(app: FastifyInstance, form: Record<string, string>) {
  return app.inject({
    method: "POST",
    url: "/oauth/token",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    payload: new URLSearchParams(form).toString(),
  });
}

interface Connected {
  readonly cookie: string;
  readonly userId: string;
  readonly client: string;
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly scope: string;
}

/** Registers a client, approves it as a user of `role` and redeems the code. */
async function connect(
  server: TestServer,
  role: Role = "keyuser",
  scope = "read propose",
): Promise<Connected> {
  const grant = role === "keyuser" ? { role, department: "vertrieb" } : { role };
  const { cookie, userId } = await sessionFor(server, [grant]);
  const client = await clientId(server.app);
  const { verifier, challenge } = pkce();
  const code = await approve(server.app, cookie, authorization(client, challenge, { scope }));
  const response = await tokenRequest(server.app, {
    grant_type: "authorization_code",
    code,
    client_id: client,
    redirect_uri: CLAUDE_REDIRECT,
    code_verifier: verifier,
    resource: RESOURCE,
  });
  expect(response.statusCode, response.body).toBe(200);
  const body = response.json();
  return {
    cookie,
    userId,
    client,
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    scope: body.scope,
  };
}

const INITIALIZE = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: LATEST_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: "c4visual-test", version: "0.0.0" },
  },
} as const;

function mcp(app: FastifyInstance, token: string) {
  return app.inject({
    method: "POST",
    url: "/mcp",
    headers: {
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    payload: INITIALIZE,
  });
}

describe("discovery", () => {
  test("the protected resource metadata names C4visual as the authorization server", async () => {
    const { app } = await oauthServer();
    const mcpMetadata = await app.inject({ method: "GET", url: new URL(METADATA).pathname });
    expect(mcpMetadata.statusCode).toBe(200);
    expect(mcpMetadata.json()).toEqual({
      resource: RESOURCE,
      authorization_servers: [ISSUER],
      scopes_supported: ["read", "propose"],
      bearer_methods_supported: ["header"],
      resource_name: "C4visual",
    });
    const root = await app.inject({ method: "GET", url: "/.well-known/oauth-protected-resource" });
    expect(root.json()).toMatchObject({ resource: ISSUER, authorization_servers: [ISSUER] });

    const server = await app.inject({
      method: "GET",
      url: "/.well-known/oauth-authorization-server",
    });
    expect(server.json()).toEqual({
      issuer: ISSUER,
      authorization_endpoint: `${ISSUER}/oauth/authorize`,
      token_endpoint: `${ISSUER}/oauth/token`,
      registration_endpoint: `${ISSUER}/oauth/register`,
      revocation_endpoint: `${ISSUER}/oauth/revoke`,
      scopes_supported: ["read", "propose"],
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"],
      code_challenge_methods_supported: ["S256"],
      authorization_response_iss_parameter_supported: true,
    });
  });

  test("a 401 of /mcp names the metadata in WWW-Authenticate", async () => {
    const { app } = await oauthServer();
    const anonymous = await app.inject({ method: "POST", url: "/mcp", payload: INITIALIZE });
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.headers["www-authenticate"]).toBe(
      `Bearer realm="C4visual", resource_metadata="${METADATA}"`,
    );
    const invalid = await mcp(app, `c4va_${"x".repeat(43)}`);
    expect(invalid.statusCode).toBe(401);
    expect(invalid.headers["www-authenticate"]).toBe(
      `Bearer realm="C4visual", error="invalid_token", resource_metadata="${METADATA}"`,
    );
  });

  test("C4V_MCP_OAUTH=false: no metadata, no resource_metadata, no access token", async () => {
    const { app } = await oauthServer({ config: { mcpOAuth: false } });
    const metadata = await app.inject({ method: "GET", url: new URL(METADATA).pathname });
    expect(metadata.statusCode).toBe(404);
    expect((await register(app)).statusCode).toBe(404);
    const anonymous = await app.inject({ method: "POST", url: "/mcp", payload: INITIALIZE });
    expect(anonymous.headers["www-authenticate"]).toBe('Bearer realm="C4visual"');
  });
});

describe("POST /oauth/register", () => {
  test("registers a public client and stores its redirect URIs", async () => {
    const server = await oauthServer();
    const response = await register(server.app, {
      client_name: "Claude\u0000 Desktop",
      redirect_uris: [CLAUDE_REDIRECT, "http://127.0.0.1:33418/callback"],
      token_endpoint_auth_method: "client_secret_basic",
      grant_types: ["authorization_code", "refresh_token"],
    });
    expect(response.statusCode).toBe(201);
    const body = response.json();
    expect(body).toEqual({
      client_id: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/),
      client_id_issued_at: expect.any(Number),
      client_name: "Claude Desktop",
      redirect_uris: [CLAUDE_REDIRECT, "http://127.0.0.1:33418/callback"],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      // Always a public client: no secret, whatever it asked for.
      token_endpoint_auth_method: "none",
    });
    const [row] = await server.db
      .select()
      .from(oauthClients)
      .where(eq(oauthClients.id, body.client_id));
    expect(row).toMatchObject({ name: "Claude Desktop", lastAuthorizedAt: null });
  });

  test("refuses redirect URIs that are not https, loopback http or a native app's scheme", async () => {
    const { app } = await oauthServer();
    for (const uri of [
      "http://claude.ai/callback",
      "javascript:alert(1)",
      "data:text/html,hi",
      "file:///etc/passwd",
      "https://claude.ai/callback#fragment",
      "https://user:secret@claude.ai/callback",
      "/relative/callback",
    ]) {
      const response = await register(app, { redirect_uris: [uri] });
      expect(response.statusCode, uri).toBe(400);
      expect(response.json().error, uri).toBe("invalid_redirect_uri");
    }
    for (const uri of ["http://localhost:6274/callback", "cursor://anysphere.cursor-mcp/oauth"]) {
      expect((await register(app, { redirect_uris: [uri] })).statusCode, uri).toBe(201);
    }
    const none = await register(app, { client_name: "x" });
    expect(none.json().error).toBe("invalid_redirect_uri");
    const implicit = await register(app, {
      redirect_uris: [CLAUDE_REDIRECT],
      grant_types: ["implicit"],
    });
    expect(implicit.json()).toMatchObject({ error: "invalid_client_metadata" });
    const tooMany = await register(app, {
      redirect_uris: Array.from({ length: 11 }, (_, i) => `https://example.com/${i}`),
    });
    expect(tooMany.json().error).toBe("invalid_redirect_uri");
  });

  test("prunes clients nobody approved within a day", async () => {
    const server = await oauthServer();
    const stale = await clientId(server.app);
    server.advance(DAY_MS + 1000);
    await clientId(server.app);
    const ids = (await server.db.select({ id: oauthClients.id }).from(oauthClients)).map(
      (row) => row.id,
    );
    expect(ids).not.toContain(stale);
    expect(ids).toHaveLength(1);
  });
});

describe("registrations nobody approved", () => {
  test("are limited; an approved client does not count and pruned ones make room", async () => {
    const server = await oauthServer();
    // One approved client beside them.
    await connect(server);
    await server.db.insert(oauthClients).values(
      Array.from({ length: MAX_UNUSED_CLIENTS - 1 }, (_, index) => ({
        id: `waiting-${index}`,
        redirectUris: [CLAUDE_REDIRECT],
      })),
    );
    expect((await register(server.app)).statusCode).toBe(201);
    const refused = await register(server.app);
    expect([refused.statusCode, refused.json().error]).toEqual([503, "temporarily_unavailable"]);
    expect(await server.db.$count(oauthClients)).toBe(MAX_UNUSED_CLIENTS + 1);

    server.advance(DAY_MS + 1000);
    expect((await register(server.app)).statusCode).toBe(201);
  });
});

describe("GET /oauth/authorize", () => {
  test("hands a valid request to the consent page, exactly as the client sent it", async () => {
    const { app } = await oauthServer();
    const client = await clientId(app);
    const { challenge } = pkce();
    // A numeric state: the web app's router would read it as a number from a bare query.
    const query = authorization(client, challenge, { state: "123" });
    const response = await app.inject({
      method: "GET",
      url: `/oauth/authorize?${new URLSearchParams({ ...query, prompt: "consent" })}`,
    });
    expect(response.statusCode).toBe(302);
    const page = new URL(response.headers.location ?? "");
    expect(`${page.origin}${page.pathname}`).toBe(`${ISSUER}/oauth/consent`);
    expect(decodeAuthorizationRequest(page.searchParams.get("request"))).toEqual(query);
  });

  test("an unknown client goes to the consent page's error, never to its redirect URI", async () => {
    const { app } = await oauthServer();
    const { challenge } = pkce();
    const response = await app.inject({
      method: "GET",
      url: `/oauth/authorize?${new URLSearchParams(authorization("A".repeat(22), challenge))}`,
    });
    expect(response.headers.location).toBe(`${ISSUER}/oauth/consent?error=invalid_client`);
  });

  // Clients register anonymously, so a redirect to the client before a signed-in user's
  // decision would forward anyone's browser to any registered URL.
  test("every other error goes to the consent page's error too, never to the redirect URI", async () => {
    const { app } = await oauthServer();
    // Registered by anyone, without a session.
    const client = await clientId(app, "https://evil.example/cb");
    const request = (extra: Record<string, string>) =>
      new URLSearchParams({
        ...authorization(client, pkce().challenge, { redirect_uri: "https://evil.example/cb" }),
        ...extra,
      });
    const cases: Array<[string, string]> = [
      [`${request({ response_type: "token" })}`, "unsupported_response_type"],
      [`${request({ code_challenge_method: "plain" })}`, "invalid_request"],
      [`${request({ code_challenge: "" })}`, "invalid_request"],
      [`${request({ resource: "https://other.example/mcp" })}`, "invalid_target"],
      // Too long for the consent page's URL.
      [`${request({ state: "s".repeat(2000) })}`, "invalid_request"],
      // A repeated parameter.
      [`${request({})}&state=again`, "invalid_request"],
    ];
    for (const [query, reason] of cases) {
      const response = await app.inject({ method: "GET", url: `/oauth/authorize?${query}` });
      expect(response.statusCode, reason).toBe(302);
      expect(response.headers.location, reason).toBe(`${ISSUER}/oauth/consent?error=${reason}`);
    }
  });
});

describe("the consent page's API", () => {
  test("shows the client, where the code goes and the scopes the role allows", async () => {
    const { app, ...server } = await oauthServer();
    const viewer = await sessionFor({ app, ...server }, [{ role: "viewer" }]);
    const client = await clientId(app);
    const { challenge } = pkce();
    const response = await checkRequest(app, viewer.cookie, authorization(client, challenge));
    expect(response.statusCode, response.body).toBe(200);
    // A viewer's connection gets `read` only, though the client asked for `propose` too.
    expect(ROUTES.oauthAuthorization.response.parse(response.json())).toEqual({
      status: "consent",
      client: { name: "Claude", redirectTarget: "claude.ai" },
      scopes: ["read"],
    });
  });

  test("never redirects to an unknown client or an unregistered redirect URI", async () => {
    const server = await oauthServer();
    const { cookie } = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
    const client = await clientId(server.app);
    const { challenge } = pkce();
    const unknown = await checkRequest(
      server.app,
      cookie,
      authorization("A".repeat(22), challenge),
    );
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json()).toMatchObject({
      code: "bad_request",
      details: { reason: "invalid_client" },
    });
    const foreign = await decide(
      server.app,
      cookie,
      authorization(client, challenge, { redirect_uri: "https://attacker.example/callback" }),
    );
    expect(foreign.statusCode).toBe(400);
    expect(foreign.json().details).toEqual({ reason: "invalid_redirect_uri" });
  });

  test("refuses every other error with its reason, without a redirect", async () => {
    const server = await oauthServer();
    const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
    const client = await clientId(server.app);
    const { challenge } = pkce();
    const cases: Array<[Record<string, string>, OAuthRefusal]> = [
      [{ code_challenge_method: "plain" }, "invalid_request"],
      [{ code_challenge: "" }, "invalid_request"],
      [{ response_type: "token" }, "unsupported_response_type"],
      [{ resource: "https://other.example/mcp" }, "invalid_target"],
      // A viewer may grant no `propose`, and the client asked for nothing else.
      [{ scope: "propose" }, "invalid_scope"],
    ];
    for (const [extra, reason] of cases) {
      const request = authorization(client, challenge, extra);
      // The check and both decisions: none answers a redirect to the client.
      for (const response of [
        await checkRequest(server.app, cookie, request),
        await decide(server.app, cookie, request, "allow"),
        await decide(server.app, cookie, request, "deny"),
      ]) {
        expect(response.statusCode, reason).toBe(400);
        expect(response.json(), reason).toEqual({
          code: "bad_request",
          message: "Invalid authorization request",
          details: { reason },
        });
      }
    }
  });

  test("a login that ended while its approval was stored gives no code", async () => {
    const server = await oauthServer();
    const { cookie, userId } = await sessionFor(server, [{ role: "viewer" }]);
    const query = authorization(await clientId(server.app), pkce().challenge, { scope: "read" });
    const store = oauth.issueCode;
    const issue = vi.spyOn(oauth, "issueCode").mockImplementationOnce(async (...args) => {
      // The offboarding ends the sessions and deletes the codes just before this one is stored.
      await endUserSessions(server.db, userId);
      return store(...args);
    });
    const response = await decide(server.app, cookie, query);
    expect(issue).toHaveBeenCalledTimes(1);
    expect([response.statusCode, response.json().code]).toEqual([401, "unauthenticated"]);
    expect(await server.db.select().from(oauthCodes)).toEqual([]);
  });

  test("deny answers access_denied; the session is required", async () => {
    const server = await oauthServer();
    const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
    const client = await clientId(server.app);
    const { challenge } = pkce();
    const denied = await decide(server.app, cookie, authorization(client, challenge), "deny");
    const redirect = new URL(denied.json().redirectTo);
    expect(redirect.searchParams.get("error")).toBe("access_denied");
    expect(redirect.searchParams.get("code")).toBeNull();

    const anonymous = await server.app.inject({
      method: "GET",
      url: `/api/v1/oauth/authorization?${new URLSearchParams(authorization(client, challenge))}`,
    });
    expect(anonymous.statusCode).toBe(401);
    // An OAuth access token never approves a client: the consent is session only.
    const connected = await connect(server);
    const byToken = await server.app.inject({
      method: "POST",
      url: "/api/v1/oauth/authorization",
      headers: { authorization: `Bearer ${connected.accessToken}` },
      payload: { ...authorization(client, challenge), decision: "allow" },
    });
    expect(byToken.statusCode).toBe(401);
  });

  test("a loopback redirect URI may come back on another port (RFC 8252)", async () => {
    const server = await oauthServer();
    const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
    const client = await clientId(server.app, "http://127.0.0.1:33418/callback");
    const { challenge } = pkce();
    const response = await checkRequest(
      server.app,
      cookie,
      authorization(client, challenge, { redirect_uri: "http://127.0.0.1:50211/callback" }),
    );
    expect(response.json()).toMatchObject({
      status: "consent",
      client: { redirectTarget: "127.0.0.1:50211" },
    });
    const otherPath = await checkRequest(
      server.app,
      cookie,
      authorization(client, challenge, { redirect_uri: "http://127.0.0.1:50211/other" }),
    );
    expect(otherPath.statusCode).toBe(400);
  });
});

describe("POST /oauth/token", () => {
  test("a code gives tokens for /mcp only, listed as a connection of the user", async () => {
    const server = await oauthServer();
    const connected = await connect(server);
    expect(connected.accessToken).toMatch(/^c4va_[A-Za-z0-9_-]{43}$/);
    expect(connected.refreshToken).toMatch(/^c4vr_[A-Za-z0-9_-]{43}$/);
    expect(connected.scope).toBe("read propose");

    expect((await mcp(server.app, connected.accessToken)).statusCode).toBe(200);
    // The token's audience is the MCP endpoint: the REST API refuses it.
    const rest = await server.app.inject({
      method: "GET",
      url: "/api/v1/session",
      headers: { authorization: `Bearer ${connected.accessToken}` },
    });
    expect(rest.statusCode).toBe(401);

    const listed = await server.app.inject({
      method: "GET",
      url: "/api/v1/api-tokens",
      headers: { cookie: connected.cookie },
    });
    expect(listed.json().tokens).toEqual([
      expect.objectContaining({ name: "Claude (OAuth)", scopes: ["read", "propose"] }),
    ]);
    const [row] = await server.db.select().from(apiTokens);
    expect(row?.expiresAt?.getTime()).toBe(
      (row?.createdAt.getTime() ?? 0) + CONNECTION_TTL_DAYS * DAY_MS,
    );
    expect(server.events).toEqual([
      expect.objectContaining({
        type: "token-create",
        actor: { userId: connected.userId, tokenId: null, transport: "rest" },
        tokenName: "Claude (OAuth)",
        scopes: ["read", "propose"],
      }),
    ]);
  });

  test("refuses a wrong PKCE verifier, another client and a second redemption", async () => {
    const server = await oauthServer();
    const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
    const client = await clientId(server.app);
    const { verifier, challenge } = pkce();
    const redeem = (code: string, extra: Record<string, string> = {}) =>
      tokenRequest(server.app, {
        grant_type: "authorization_code",
        code,
        client_id: client,
        redirect_uri: CLAUDE_REDIRECT,
        code_verifier: verifier,
        ...extra,
      });

    const wrongVerifier = await redeem(
      await approve(server.app, cookie, authorization(client, challenge)),
      {
        code_verifier: pkce().verifier,
      },
    );
    expect(wrongVerifier.statusCode).toBe(400);
    expect(wrongVerifier.json().error).toBe("invalid_grant");
    const otherClient = await redeem(
      await approve(server.app, cookie, authorization(client, challenge)),
      { client_id: await clientId(server.app) },
    );
    expect(otherClient.json().error).toBe("invalid_grant");

    const code = await approve(server.app, cookie, authorization(client, challenge));
    const first = await redeem(code);
    expect(first.statusCode).toBe(200);
    expect(first.headers["cache-control"]).toBe("no-store");
    const second = await redeem(code);
    expect(second.json().error).toBe("invalid_grant");
    // Whoever redeemed it first may have been an attacker: that connection ends too.
    expect((await mcp(server.app, first.json().access_token)).statusCode).toBe(401);
    expect(server.events.at(-1)).toMatchObject({
      type: "token-revoke",
      actor: null,
      tokenName: "Claude (OAuth)",
    });
    const revokes = () => server.events.filter((event) => event.type === "token-revoke").length;
    const ended = revokes();
    // A third redemption finds no connection left to end and records nothing.
    expect((await redeem(code)).json().error).toBe("invalid_grant");
    expect(revokes()).toBe(ended);

    const expired = await approve(server.app, cookie, authorization(client, challenge));
    server.advance(5 * 60 * 1000 + 1);
    expect((await redeem(expired)).json().error).toBe("invalid_grant");
    expect((await tokenRequest(server.app, { grant_type: "password" })).json().error).toBe(
      "unsupported_grant_type",
    );
  });

  test("a code is redeemed with the redirect URI of its approval only", async () => {
    const server = await oauthServer();
    const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
    const other = "http://localhost:6274/callback";
    const registered = await register(server.app, { redirect_uris: [CLAUDE_REDIRECT, other] });
    const client = registered.json().client_id as string;
    // Another URI the client registered, and none at all.
    const redirects: Record<string, string>[] = [{ redirect_uri: other }, {}];
    for (const redirect of redirects) {
      const { verifier, challenge } = pkce();
      const response = await tokenRequest(server.app, {
        grant_type: "authorization_code",
        code: await approve(server.app, cookie, authorization(client, challenge)),
        client_id: client,
        code_verifier: verifier,
        ...redirect,
      });
      expect([response.statusCode, response.json().error]).toEqual([400, "invalid_grant"]);
      expect(response.json().error_description).toContain("redirect_uri");
    }
    expect(await server.db.select().from(apiTokens)).toEqual([]);
  });

  test("a code is redeemed for this server's resource only", async () => {
    const server = await oauthServer();
    const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
    const client = await clientId(server.app);
    const { verifier, challenge } = pkce();
    const code = await approve(server.app, cookie, authorization(client, challenge));
    const redeem = (resource: string) =>
      tokenRequest(server.app, {
        grant_type: "authorization_code",
        code,
        client_id: client,
        redirect_uri: CLAUDE_REDIRECT,
        code_verifier: verifier,
        resource,
      });
    const refused = await redeem("https://other.example.com/mcp");
    expect([refused.statusCode, refused.json().error]).toEqual([400, "invalid_target"]);
    // Refused before the code was used.
    expect((await redeem(RESOURCE)).statusCode).toBe(200);
  });

  test("a refresh token serves the client it was given to only", async () => {
    const server = await oauthServer();
    const connected = await connect(server);
    const refresh = (client: string) =>
      tokenRequest(server.app, {
        grant_type: "refresh_token",
        refresh_token: connected.refreshToken,
        client_id: client,
      });
    const refused = await refresh(await clientId(server.app));
    expect([refused.statusCode, refused.json().error]).toEqual([400, "invalid_grant"]);
    // The connection goes on for its own client.
    expect((await mcp(server.app, connected.accessToken)).statusCode).toBe(200);
    expect((await refresh(connected.client)).statusCode).toBe(200);
  });

  test("an access token ends with its connection, and expires_in says so", async () => {
    const server = await oauthServer();
    const connected = await connect(server);
    // Half an hour before the connection's end, less than an access token's lifetime.
    const left = ACCESS_TOKEN_TTL_SECONDS / 2;
    server.advance(CONNECTION_TTL_DAYS * DAY_MS - left * 1000);
    const refreshed = await tokenRequest(server.app, {
      grant_type: "refresh_token",
      refresh_token: connected.refreshToken,
      client_id: connected.client,
    });
    expect(refreshed.statusCode, refreshed.body).toBe(200);
    expect(refreshed.json().expires_in).toBe(left);
    const { access_token: accessToken } = refreshed.json();
    server.advance(left * 1000 - 1);
    expect((await mcp(server.app, accessToken)).statusCode).toBe(200);
    server.advance(1);
    expect((await mcp(server.app, accessToken)).statusCode).toBe(401);
  });

  test("refresh tokens rotate; a replaced one used again ends the connection", async () => {
    const server = await oauthServer();
    const connected = await connect(server);
    const refresh = (token: string) =>
      tokenRequest(server.app, {
        grant_type: "refresh_token",
        refresh_token: token,
        client_id: connected.client,
      });

    // The access token expires after an hour; the refresh token gets a new pair.
    server.advance(ACCESS_TOKEN_TTL_SECONDS * 1000 + 1000);
    const stale = await mcp(server.app, connected.accessToken);
    expect(stale.statusCode).toBe(401);
    expect(stale.headers["www-authenticate"]).toContain('error="invalid_token"');
    const refreshed = await refresh(connected.refreshToken);
    expect(refreshed.statusCode, refreshed.body).toBe(200);
    const next = refreshed.json();
    expect(next).toMatchObject({ token_type: "Bearer", scope: "read propose" });
    expect(next.refresh_token).not.toBe(connected.refreshToken);
    expect((await mcp(server.app, next.access_token)).statusCode).toBe(200);

    // The old refresh token again: someone copied it, so the connection ends.
    const replay = await refresh(connected.refreshToken);
    expect(replay.json().error).toBe("invalid_grant");
    expect((await mcp(server.app, next.access_token)).statusCode).toBe(401);
    expect((await refresh(next.refresh_token)).json().error).toBe("invalid_grant");
    expect(server.events.map((event) => [event.type, "actor" in event ? event.actor : 0])).toEqual([
      ["token-create", expect.anything()],
      ["token-revoke", null],
    ]);
  });

  test("a refresh token replaced several refreshes ago ends the connection too", async () => {
    const server = await oauthServer();
    const connected = await connect(server);
    const refresh = (token: string) =>
      tokenRequest(server.app, {
        grant_type: "refresh_token",
        refresh_token: token,
        client_id: connected.client,
      });

    // Someone copied the first refresh token and refreshed twice with it and its successor.
    const second = (await refresh(connected.refreshToken)).json();
    const third = (await refresh(second.refresh_token)).json();
    expect((await mcp(server.app, third.access_token)).statusCode).toBe(200);
    expect(await server.db.select().from(oauthRefreshHistory)).toHaveLength(2);

    // The client's own next refresh, with the token it still has, ends the connection.
    const replay = await refresh(connected.refreshToken);
    expect([replay.statusCode, replay.json().error]).toEqual([400, "invalid_grant"]);
    expect((await mcp(server.app, third.access_token)).statusCode).toBe(401);
    expect((await refresh(third.refresh_token)).json().error).toBe("invalid_grant");
    expect(await server.db.select().from(apiTokens)).toEqual([]);
    // The history goes with its connection.
    expect(await server.db.select().from(oauthRefreshHistory)).toEqual([]);
    expect(server.events.map((event) => [event.type, "actor" in event ? event.actor : 0])).toEqual([
      ["token-create", expect.anything()],
      ["token-revoke", null],
    ]);
    // Nothing of a token in the audit event.
    expect(JSON.stringify(server.events)).not.toMatch(/c4v[ar]_/);
  });

  test("a connection that replaced as many refresh tokens as it may ends on the next refresh", async () => {
    const server = await oauthServer();
    const connected = await connect(server);
    const other = await connect(server);
    const refresh = (from: Connected, token: string) =>
      tokenRequest(server.app, {
        grant_type: "refresh_token",
        refresh_token: token,
        client_id: from.client,
      });
    const [connection] = await server.db
      .select({ id: apiTokens.id })
      .from(apiTokens)
      .where(eq(apiTokens.userId, connected.userId));
    const fill = (rows: number) =>
      server.db.execute(
        sql`insert into oauth_refresh_history (refresh_token_hash, token_id) select 'filled-' || n, ${connection?.id}::uuid from generate_series(1, ${rows}::int) n`,
      );

    // One below the limit: the refresh goes through and takes the last place.
    await fill(MAX_SUPERSEDED_REFRESH_TOKENS - 1);
    const last = await refresh(connected, connected.refreshToken);
    expect(last.statusCode, last.body).toBe(200);
    expect(await server.db.select().from(oauthRefreshHistory)).toHaveLength(
      MAX_SUPERSEDED_REFRESH_TOKENS,
    );

    // At the limit: the connection ends instead, with its history; another connection goes on.
    const refused = await refresh(connected, last.json().refresh_token);
    expect([refused.statusCode, refused.json().error]).toEqual([400, "invalid_grant"]);
    expect((await mcp(server.app, last.json().access_token)).statusCode).toBe(401);
    expect(await server.db.select().from(oauthRefreshHistory)).toEqual([]);
    expect(server.events.at(-1)).toMatchObject({
      type: "token-revoke",
      actor: null,
      ownerId: connected.userId,
    });
    expect((await refresh(other, other.refreshToken)).statusCode).toBe(200);
  });

  test("of two refreshes with one refresh token at once, one rotates and one ends the connection", async () => {
    const server = await oauthServer();
    const connected = await connect(server);
    const refresh = () =>
      tokenRequest(server.app, {
        grant_type: "refresh_token",
        refresh_token: connected.refreshToken,
        client_id: connected.client,
      });

    const answers = await Promise.all([refresh(), refresh()]);
    expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 400]);
    // The second presented a token the first had replaced: the connection and its history are gone.
    expect(await server.db.select().from(apiTokens)).toEqual([]);
    expect(await server.db.select().from(oauthRefreshHistory)).toEqual([]);
    expect(server.events.filter((event) => event.type === "token-revoke")).toHaveLength(1);
  });

  test("the history of replaced refresh tokens goes with an expired connection", async () => {
    const server = await oauthServer();
    const connected = await connect(server);
    const refreshed = await tokenRequest(server.app, {
      grant_type: "refresh_token",
      refresh_token: connected.refreshToken,
      client_id: connected.client,
    });
    expect(refreshed.statusCode, refreshed.body).toBe(200);
    expect(await server.db.select().from(oauthRefreshHistory)).toHaveLength(1);

    server.advance(CONNECTION_TTL_DAYS * DAY_MS + 1000);
    // A registration prunes what ended.
    await clientId(server.app);
    expect(await server.db.select().from(apiTokens)).toEqual([]);
    expect(await server.db.select().from(oauthRefreshHistory)).toEqual([]);
  });

  test("the connection ends after 90 days, refreshes or not", async () => {
    const server = await oauthServer();
    const connected = await connect(server);
    let refreshToken = connected.refreshToken;
    for (let day = 0; day < CONNECTION_TTL_DAYS; day += 30) {
      server.advance(30 * DAY_MS);
      const response = await tokenRequest(server.app, {
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: connected.client,
      });
      if (day + 30 < CONNECTION_TTL_DAYS) {
        expect(response.statusCode, `day ${day + 30}`).toBe(200);
        refreshToken = response.json().refresh_token;
      } else {
        expect(response.json().error).toBe("invalid_grant");
      }
    }
  });
});

describe("approving a client again", () => {
  /** Approves `client` as the user of `cookie` and redeems the code: the token answer. */
  async function reconnect(server: TestServer, cookie: string, client: string) {
    const { verifier, challenge } = pkce();
    const code = await approve(server.app, cookie, authorization(client, challenge));
    return tokenRequest(server.app, {
      grant_type: "authorization_code",
      code,
      client_id: client,
      redirect_uri: CLAUDE_REDIRECT,
      code_verifier: verifier,
      resource: RESOURCE,
    });
  }

  test("after the connection ended at 90 days, also when a prune ran in between", async () => {
    const server = await oauthServer();
    const connected = await connect(server);
    server.advance((CONNECTION_TTL_DAYS + 1) * DAY_MS);
    // Someone else's registration prunes the ended connection meanwhile.
    await clientId(server.app);
    const cookie = await server.sessionOf(connected.userId);
    const again = await reconnect(server, cookie, connected.client);
    expect(again.statusCode, again.body).toBe(200);
    expect((await mcp(server.app, again.json().access_token)).statusCode).toBe(200);
  });

  test("a registration approved for the first time after more than a day", async () => {
    const server = await oauthServer();
    const { userId } = await sessionFor(server, [{ role: "viewer" }]);
    const client = await clientId(server.app);
    server.advance(DAY_MS + 1000);
    const first = await reconnect(server, await server.sessionOf(userId), client);
    expect(first.statusCode, first.body).toBe(200);
  });

  test("a client without a connection is pruned 30 days after its connection would have ended", async () => {
    const server = await oauthServer();
    const connected = await connect(server);
    const ids = async () =>
      (await server.db.select({ id: oauthClients.id }).from(oauthClients)).map((row) => row.id);
    server.advance((CONNECTION_TTL_DAYS + IDLE_CLIENT_TTL_DAYS - 1) * DAY_MS);
    await clientId(server.app);
    expect(await ids()).toContain(connected.client);
    server.advance(2 * DAY_MS);
    await clientId(server.app);
    expect(await ids()).not.toContain(connected.client);
  });

  // The consent route checks the client first; one deleted after that check gets no code (the
  // route then answers `invalid_client`) instead of a failed insert.
  test("issueCode stores no code for a client deleted since the request was checked", async () => {
    const server = await oauthServer();
    const { userId } = await sessionFor(server, [{ role: "viewer" }]);
    const client = await clientId(server.app);
    await server.db.delete(oauthClients).where(eq(oauthClients.id, client));
    const code = await issueCode(server.db, {
      clientId: client,
      userId,
      redirectUri: CLAUDE_REDIRECT,
      codeChallenge: pkce().challenge,
      scopes: ["read"],
    });
    expect(code).toBeNull();
    expect(await server.db.select().from(oauthCodes)).toEqual([]);
  });
});

describe("the token endpoint's form", () => {
  test("a value that is not text is invalid_request, not a server error", async () => {
    const server = await oauthServer();
    const connected = await connect(server);
    for (const body of [
      { grant_type: "refresh_token", refresh_token: [connected.refreshToken], client_id: "x" },
      { grant_type: "refresh_token", refresh_token: 1, client_id: connected.client },
      { grant_type: ["authorization_code"], code: { a: 1 } },
    ]) {
      const response = await server.app.inject({
        method: "POST",
        url: "/oauth/token",
        headers: { "content-type": "application/json" },
        payload: body,
      });
      expect([response.statusCode, response.json().error], JSON.stringify(body)).toEqual([
        400,
        "invalid_request",
      ]);
    }
    const revoke = await server.app.inject({
      method: "POST",
      url: "/oauth/revoke",
      headers: { "content-type": "application/json" },
      payload: { token: [connected.refreshToken], client_id: connected.client },
    });
    expect([revoke.statusCode, revoke.json().error]).toEqual([400, "invalid_request"]);
    // The connection is untouched.
    expect((await mcp(server.app, connected.accessToken)).statusCode).toBe(200);
  });

  test("resource: trailing slashes are ignored, any other text names another resource", async () => {
    const server = await oauthServer();
    const connected = await connect(server);
    const refresh = (resource: string, refreshToken: string) =>
      tokenRequest(server.app, {
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: connected.client,
        resource,
      });
    const slashes = await refresh(`${RESOURCE}///`, connected.refreshToken);
    expect(slashes.statusCode, slashes.body).toBe(200);
    // A long run of slashes before other text: refused, as any other resource.
    const other = await refresh(`${ISSUER}/${"/".repeat(4_000)}x`, slashes.json().refresh_token);
    expect([other.statusCode, other.json().error]).toEqual([400, "invalid_target"]);
  });
});

describe("revocation", () => {
  test("the owner revokes the connection in the token list", async () => {
    const server = await oauthServer();
    const connected = await connect(server);
    const [row] = await server.db.select({ id: apiTokens.id }).from(apiTokens);
    const revoked = await server.app.inject({
      method: "DELETE",
      url: `/api/v1/api-tokens/${row?.id}`,
      headers: { cookie: connected.cookie },
    });
    expect(revoked.statusCode).toBe(204);
    expect((await mcp(server.app, connected.accessToken)).statusCode).toBe(401);
    const refresh = await tokenRequest(server.app, {
      grant_type: "refresh_token",
      refresh_token: connected.refreshToken,
      client_id: connected.client,
    });
    expect(refresh.json().error).toBe("invalid_grant");
  });

  test("an admin revokes it in the overview of all tokens", async () => {
    const server = await oauthServer();
    const connected = await connect(server, "viewer", "read");
    const admin = await sessionFor(server, [{ role: "admin" }]);
    const all = await server.app.inject({
      method: "GET",
      url: "/api/v1/admin/api-tokens",
      headers: { cookie: admin.cookie },
    });
    const [token] = all.json().tokens;
    expect(token).toMatchObject({ name: "Claude (OAuth)", scopes: ["read"] });
    const revoked = await server.app.inject({
      method: "DELETE",
      url: `/api/v1/admin/api-tokens/${token.id}`,
      headers: { cookie: admin.cookie },
    });
    expect(revoked.statusCode).toBe(204);
    expect((await mcp(server.app, connected.accessToken)).statusCode).toBe(401);
  });

  test("the client revokes it at /oauth/revoke (RFC 7009)", async () => {
    const server = await oauthServer();
    const connected = await connect(server);
    const revoke = (token: string) =>
      server.app.inject({
        method: "POST",
        url: "/oauth/revoke",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        payload: new URLSearchParams({ token, client_id: connected.client }).toString(),
      });
    expect((await revoke(connected.refreshToken)).statusCode).toBe(200);
    expect((await mcp(server.app, connected.accessToken)).statusCode).toBe(401);
    // Unknown or already revoked: 200 all the same.
    expect((await revoke(connected.refreshToken)).statusCode).toBe(200);
    expect(server.events.at(-1)).toMatchObject({ type: "token-revoke", ownerId: connected.userId });
  });

  test("the client revokes it with a refresh token the connection has replaced", async () => {
    const server = await oauthServer();
    const connected = await connect(server);
    const refresh = (token: string) =>
      tokenRequest(server.app, {
        grant_type: "refresh_token",
        refresh_token: token,
        client_id: connected.client,
      });
    const revoke = (token: string, client: string) =>
      server.app.inject({
        method: "POST",
        url: "/oauth/revoke",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        payload: new URLSearchParams({ token, client_id: client }).toString(),
      });
    const second = (await refresh(connected.refreshToken)).json();
    const third = (await refresh(second.refresh_token)).json();

    // Another client's id ends nothing.
    expect((await revoke(connected.refreshToken, await clientId(server.app))).statusCode).toBe(200);
    expect((await mcp(server.app, third.access_token)).statusCode).toBe(200);

    expect((await revoke(connected.refreshToken, connected.client)).statusCode).toBe(200);
    expect((await mcp(server.app, third.access_token)).statusCode).toBe(401);
    expect(server.events.at(-1)).toMatchObject({ type: "token-revoke", ownerId: connected.userId });
  });

  test("a re-approval whose code an admin cancels before the exchange keeps the existing connection", async () => {
    const server = await oauthServer();
    const admin = await sessionFor(server, [{ role: "admin" }]);
    const connected = await connect(server);
    const { verifier, challenge } = pkce();
    const code = await approve(
      server.app,
      connected.cookie,
      authorization(connected.client, challenge),
    );
    const ended = await server.app.inject({
      method: "DELETE",
      url: `/api/v1/admin/users/${connected.userId}/sessions`,
      headers: { cookie: admin.cookie },
    });
    expect(ended.statusCode).toBe(200);
    const exchange = await tokenRequest(server.app, {
      grant_type: "authorization_code",
      code,
      client_id: connected.client,
      redirect_uri: CLAUDE_REDIRECT,
      code_verifier: verifier,
    });
    expect([exchange.statusCode, exchange.json().error]).toEqual([400, "invalid_grant"]);
    expect((await mcp(server.app, connected.accessToken)).statusCode).toBe(200);
    expect(server.events.filter((event) => event.type === "token-revoke")).toEqual([]);
  });

  test("a code cancelled after it was marked used gives no connection and replaces none", async () => {
    const server = await oauthServer();
    const connected = await connect(server);
    const { verifier, challenge } = pkce();
    const code = await approve(
      server.app,
      connected.cookie,
      authorization(connected.client, challenge),
    );
    // An offboarding lands between marking the code used and making the connection.
    const db = new Proxy(server.db, {
      get(target, property, receiver) {
        if (property !== "transaction") return Reflect.get(target, property, receiver);
        return async (...args: Parameters<Database["transaction"]>) => {
          await deleteUnlinkedOAuthCodes(server.db, connected.userId);
          return target.transaction(...args);
        };
      },
    });
    const redeemed = redeemCode(
      db,
      {
        code,
        clientId: connected.client,
        redirectUri: CLAUDE_REDIRECT,
        codeVerifier: verifier,
        resource: undefined,
      },
      { issuer: ISSUER, resource: RESOURCE },
    );
    await expect(redeemed).rejects.toMatchObject({ error: "invalid_grant" });
    await expect(redeemed).rejects.toBeInstanceOf(OAuthError);
    expect(await server.db.select({ id: apiTokens.id }).from(apiTokens)).toHaveLength(1);
    expect((await mcp(server.app, connected.accessToken)).statusCode).toBe(200);
  });

  test("after an admin ends the person's sessions, a redeemed code presented again still ends its connection", async () => {
    const server = await oauthServer();
    const admin = await sessionFor(server, [{ role: "admin" }]);
    const { cookie, userId } = await sessionFor(server, [{ role: "viewer" }]);
    const client = await clientId(server.app);
    const { verifier, challenge } = pkce();
    const code = await approve(server.app, cookie, authorization(client, challenge));
    const redeem = () =>
      tokenRequest(server.app, {
        grant_type: "authorization_code",
        code,
        client_id: client,
        redirect_uri: CLAUDE_REDIRECT,
        code_verifier: verifier,
      });
    const first = await redeem();
    expect(first.statusCode, first.body).toBe(200);
    const ended = await server.app.inject({
      method: "DELETE",
      url: `/api/v1/admin/users/${userId}/sessions`,
      headers: { cookie: admin.cookie },
    });
    expect(ended.statusCode).toBe(200);
    // The connection outlives the sessions (its own step revokes it), and so does its code.
    expect((await mcp(server.app, first.json().access_token)).statusCode).toBe(200);
    const second = await redeem();
    expect([second.statusCode, second.json().error]).toEqual([400, "invalid_grant"]);
    expect((await mcp(server.app, first.json().access_token)).statusCode).toBe(401);
    expect(server.events.at(-1)).toMatchObject({ type: "token-revoke", actor: null });
  });

  test("a pending code is void once an admin revokes the person's tokens or ends their sessions", async () => {
    const server = await oauthServer();
    const admin = await sessionFor(server, [{ role: "admin" }]);
    for (const offboarding of ["api-tokens", "sessions"] as const) {
      const { cookie, userId } = await sessionFor(server, [{ role: "viewer" }]);
      const client = await clientId(server.app);
      const { verifier, challenge } = pkce();
      const code = await approve(server.app, cookie, authorization(client, challenge));
      const ended = await server.app.inject({
        method: "DELETE",
        url: `/api/v1/admin/users/${userId}/${offboarding}`,
        headers: { cookie: admin.cookie },
      });
      expect(ended.statusCode, offboarding).toBeLessThan(300);
      const codes = await server.db.select().from(oauthCodes).where(eq(oauthCodes.userId, userId));
      expect(codes, offboarding).toEqual([]);
      const redeemed = await tokenRequest(server.app, {
        grant_type: "authorization_code",
        code,
        client_id: client,
        redirect_uri: CLAUDE_REDIRECT,
        code_verifier: verifier,
      });
      expect([redeemed.statusCode, redeemed.json().error], offboarding).toEqual([
        400,
        "invalid_grant",
      ]);
      const tokens = await server.db.select().from(apiTokens).where(eq(apiTokens.userId, userId));
      expect(tokens, offboarding).toEqual([]);
    }
  });

  test("approving the client again replaces the user's earlier connection", async () => {
    const server = await oauthServer();
    const first = await connect(server);
    const { verifier, challenge } = pkce();
    const code = await approve(server.app, first.cookie, authorization(first.client, challenge));
    const second = await tokenRequest(server.app, {
      grant_type: "authorization_code",
      code,
      client_id: first.client,
      redirect_uri: CLAUDE_REDIRECT,
      code_verifier: verifier,
    });
    expect(second.statusCode).toBe(200);
    expect(await server.db.select({ id: apiTokens.id }).from(apiTokens)).toHaveLength(1);
    expect((await mcp(server.app, first.accessToken)).statusCode).toBe(401);
    expect((await mcp(server.app, second.json().access_token)).statusCode).toBe(200);
  });

  // Two approvals of the same client by the same user, their codes exchanged one after the other:
  // one connection stays, and the one it replaced is audited. PGlite runs one transaction at a
  // time; the exchanges at the same time are test/oauth-exchange-postgres.test.ts (opt-in).
  test("two codes of one user and client exchanged in sequence leave one connection", async () => {
    const server = await oauthServer();
    const { cookie, userId } = await sessionFor(server, [{ role: "viewer" }]);
    const client = await clientId(server.app);
    const approvals = [];
    for (let index = 0; index < 2; index += 1) {
      const { verifier, challenge } = pkce();
      const code = await approve(server.app, cookie, authorization(client, challenge));
      approvals.push({ code, verifier });
    }
    const exchange = ({ code, verifier }: { code: string; verifier: string }) =>
      tokenRequest(server.app, {
        grant_type: "authorization_code",
        code,
        client_id: client,
        redirect_uri: CLAUDE_REDIRECT,
        code_verifier: verifier,
      });
    const answers = await approvals.reduce(
      async (done, approval) => [...(await done), await exchange(approval)],
      Promise.resolve([] as Awaited<ReturnType<typeof exchange>>[]),
    );
    for (const answer of answers) expect(answer.statusCode, answer.body).toBe(200);
    const live = await server.db
      .select({ id: apiTokens.id })
      .from(apiTokens)
      .where(eq(apiTokens.userId, userId));
    expect(live).toHaveLength(1);
    const created = server.events.filter((event) => event.type === "token-create");
    const revoked = server.events.filter((event) => event.type === "token-revoke");
    expect(created).toHaveLength(2);
    expect(revoked).toHaveLength(1);
    // The one revoked is the one not left, with the user as the actor.
    const ids = created.map((event) => ("tokenId" in event ? event.tokenId : null));
    expect(ids).toContain(live[0]?.id);
    expect(revoked[0]).toMatchObject({
      tokenId: ids.find((id) => id !== live[0]?.id),
      actor: { userId, tokenId: null, transport: "rest" },
    });
    const statuses = await Promise.all(
      answers.map(async (answer) => (await mcp(server.app, answer.json().access_token)).statusCode),
    );
    expect(statuses.sort()).toEqual([200, 401]);
  });
});
