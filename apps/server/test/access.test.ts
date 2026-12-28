import type { FastifyRequest } from "fastify";
import { describe, expect, test } from "vitest";
import {
  type GrantSource,
  principalOf,
  sameOriginRequest,
  transportOf,
} from "../src/auth/access.ts";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { authorizeChange, type Grant } from "../src/auth/permissions.ts";
import { ROLES, type Role } from "../src/auth/roles.ts";
import { addRoute, type RouteDescriptor } from "../src/routes/descriptors.ts";
import { buildInfo } from "../src/version.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";

const startServer = useTestServer();

const probes = ROLES.map(
  (role): RouteDescriptor => ({
    method: "GET",
    url: `/api/v1/test/${role}`,
    role,
    tokenScope: "read",
  }),
);

function withProbes(): Promise<TestServer> {
  return startServer({
    routes: (app) => {
      for (const probe of probes) addRoute(app, probe, async () => ({ ok: true }));
    },
  });
}

describe("central role enforcement", () => {
  test("answers 401 on every role route without a session", async () => {
    const server = await withProbes();
    for (const probe of probes) {
      const response = await server.app.inject({ method: "GET", url: probe.url });
      expect(response.statusCode, probe.url).toBe(401);
      expect(response.json()).toEqual({ code: "unauthenticated", message: "Login required" });
    }
  });

  test.each(ROLES)("lets a %s through exactly the routes up to its role", async (granted) => {
    const server = await withProbes();
    const grant: { role: Role; department?: string } =
      granted === "keyuser" ? { role: granted, department: "einkauf" } : { role: granted };
    const { cookie } = await sessionFor(server, [grant]);
    for (const probe of probes) {
      const response = await server.app.inject({
        method: "GET",
        url: probe.url,
        headers: { cookie },
      });
      const allowed = ROLES.indexOf(granted) >= ROLES.indexOf(probe.role as Role);
      expect(response.statusCode, `${granted} on ${probe.url}`).toBe(allowed ? 200 : 403);
      if (!allowed) expect(response.json()).toMatchObject({ code: "forbidden" });
    }
  });

  test("uses the highest of several grants", async () => {
    const server = await withProbes();
    const { cookie } = await sessionFor(server, [
      { role: "viewer" },
      { role: "keyuser", department: "einkauf" },
      { role: "expert" },
    ]);
    const expert = await server.app.inject({
      method: "GET",
      url: "/api/v1/test/expert",
      headers: { cookie },
    });
    const admin = await server.app.inject({
      method: "GET",
      url: "/api/v1/test/admin",
      headers: { cookie },
    });
    expect([expert.statusCode, admin.statusCode]).toEqual([200, 403]);
  });

  test("answers 403 to a logged-in user without any grant", async () => {
    const server = await withProbes();
    const { cookie } = await sessionFor(server, []);
    const response = await server.app.inject({
      method: "GET",
      url: "/api/v1/test/viewer",
      headers: { cookie },
    });
    expect(response.statusCode).toBe(403);
  });

  test("enforces roles on the HEAD routes Fastify derives from GET routes", async () => {
    const server = await withProbes();
    const response = await server.app.inject({ method: "HEAD", url: "/api/v1/test/viewer" });
    expect(response.statusCode).toBe(401);
  });

  test("lets public routes through without a session", async () => {
    const server = await withProbes();
    const response = await server.app.inject({ method: "GET", url: "/api/v1/health" });
    expect(response.statusCode).toBe(200);
  });

  test("answers 404, not 401, for unknown routes", async () => {
    const server = await withProbes();
    const response = await server.app.inject({ method: "GET", url: "/api/v1/nope" });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ code: "not_found", message: "Not found" });
  });

  test("refuses to register a route without a required role", async () => {
    const server = await startServer();
    const register = async () => {
      server.app.get("/api/v1/unguarded", async () => ({ leaked: true }));
      await server.app.ready();
    };
    await expect(register()).rejects.toThrow(/declares no required role/);
  });

  test.each([
    ["no", undefined],
    ["an unknown", "merge"],
  ])("refuses to register a route with %s token scope (ADR-0024)", async (_case, tokenScope) => {
    const server = await startServer();
    const register = async () => {
      server.app.route({
        method: "GET",
        url: "/api/v1/test/unscoped",
        config: { role: "viewer", tokenScope: tokenScope as never },
        handler: async () => ({}),
      });
      await server.app.ready();
    };
    await expect(register()).rejects.toThrow(/declares no token scope/);
  });
});

describe("grantAware routes (ADR-0021)", () => {
  const VERTRIEB_INVITATION: Grant = {
    actions: ["read", "propose"],
    department: "vertrieb",
    transport: "interview",
  };
  /** An interview-like route: admits grant holders, then asks authorizeChange about the path. */
  const interview: RouteDescriptor = {
    method: "POST",
    url: "/api/v1/test/interview",
    role: "keyuser",
    tokenScope: "propose",
    transport: "interview",
    grantAware: true,
  };
  /** The same route without the flag. */
  const plain: RouteDescriptor = {
    method: "POST",
    url: "/api/v1/test/interview-plain",
    role: "keyuser",
    tokenScope: "propose",
    transport: "interview",
  };
  /** Flagged, but over REST: the interview grant is bound to another transport. */
  const rest: RouteDescriptor = {
    method: "POST",
    url: "/api/v1/test/rest-grant-aware",
    role: "keyuser",
    tokenScope: "propose",
    grantAware: true,
  };

  async function withGrants(grantsByUser: Map<string, readonly Grant[]>) {
    const loaded: string[] = [];
    const grants: GrantSource = async (userId) => {
      loaded.push(userId);
      return grantsByUser.get(userId) ?? [];
    };
    const server = await startServer({
      deps: { grants },
      routes: (app) => {
        for (const route of [interview, plain, rest]) {
          addRoute(app, route, async (request) => {
            const { path } = request.body as { path: string };
            return authorizeChange(principalOf(request), {
              action: "propose",
              target: "main",
              paths: [path],
              transport: transportOf(request),
            });
          });
        }
      },
    });
    return { server, loaded };
  }

  const post = (server: TestServer, url: string, cookie: string, path: string) =>
    server.app.inject({ method: "POST", url, headers: { cookie }, payload: { path } });

  test("admit a role:null principal with a matching grant; the handler decides the action", async () => {
    const grants = new Map<string, readonly Grant[]>();
    const { server, loaded } = await withGrants(grants);
    const invitee = await sessionFor(server, []);
    grants.set(invitee.userId, [VERTRIEB_INVITATION]);

    const own = await post(server, interview.url, invitee.cookie, "departments/vertrieb/v.c4v");
    expect(own.statusCode).toBe(200);
    expect(own.json()).toEqual({ allowed: true });
    const other = await post(server, interview.url, invitee.cookie, "departments/einkauf/e.c4v");
    expect(other.statusCode).toBe(200);
    expect(other.json()).toEqual({ allowed: false, reason: "department" });
    expect(loaded).toEqual([invitee.userId, invitee.userId]);
  });

  test("every other route still answers 403 to a role:null principal", async () => {
    const grants = new Map<string, readonly Grant[]>();
    const { server, loaded } = await withGrants(grants);
    const invitee = await sessionFor(server, []);
    grants.set(invitee.userId, [VERTRIEB_INVITATION]);
    const path = "departments/vertrieb/v.c4v";

    const unflagged = await post(server, plain.url, invitee.cookie, path);
    expect(unflagged.statusCode).toBe(403);
    expect(unflagged.json()).toMatchObject({ code: "forbidden" });
    // Grants are read on grantAware routes only.
    expect(loaded).toEqual([]);
    // A grant bound to `interview` does not open a route of another transport.
    expect((await post(server, rest.url, invitee.cookie, path)).statusCode).toBe(403);
    // No grant at all: refused like before.
    const stranger = await sessionFor(server, []);
    expect((await post(server, interview.url, stranger.cookie, path)).statusCode).toBe(403);
  });

  test("grants add to a role: a viewer with a matching grant is admitted", async () => {
    const grants = new Map<string, readonly Grant[]>();
    const { server } = await withGrants(grants);
    const viewer = await sessionFor(server, [{ role: "viewer" }]);
    grants.set(viewer.userId, [VERTRIEB_INVITATION]);
    const path = "departments/vertrieb/v.c4v";
    const admitted = await post(server, interview.url, viewer.cookie, path);
    expect(admitted.statusCode).toBe(200);
    expect(admitted.json()).toEqual({ allowed: true });
    // The grant opens grantAware routes of its transport only; elsewhere the role decides.
    expect((await post(server, plain.url, viewer.cookie, path)).statusCode).toBe(403);
    expect((await post(server, rest.url, viewer.cookie, path)).statusCode).toBe(403);
  });

  test("without a matching grant, a principal with a role is checked against the route's role", async () => {
    const grants = new Map<string, readonly Grant[]>();
    const { server } = await withGrants(grants);
    const viewer = await sessionFor(server, [{ role: "viewer" }]);
    const path = "departments/vertrieb/v.c4v";
    expect((await post(server, interview.url, viewer.cookie, path)).statusCode).toBe(403);

    const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
    const response = await post(server, interview.url, keyuser.cookie, path);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ allowed: true });
  });

  test("refuses to register a route with an unknown transport", async () => {
    const server = await startServer();
    const register = async () => {
      server.app.route({
        method: "GET",
        url: "/api/v1/test/smoke-signal",
        config: { role: "viewer", tokenScope: "read", transport: "smoke" as never },
        handler: async () => ({}),
      });
      await server.app.ready();
    };
    await expect(register()).rejects.toThrow(/unknown transport/);
  });
});

describe("interview transport is session-only", () => {
  const routes: RouteDescriptor[] = [
    {
      method: "GET",
      url: "/api/v1/test/interview-read",
      role: "viewer",
      tokenScope: "read",
      transport: "interview",
      grantAware: true,
    },
    {
      method: "POST",
      url: "/api/v1/test/interview-propose",
      role: "keyuser",
      tokenScope: "propose",
      transport: "interview",
      grantAware: true,
    },
    {
      method: "POST",
      url: "/api/v1/test/interview-role",
      role: "expert",
      tokenScope: "propose",
      transport: "interview",
    },
  ];

  test.each(["expert", "grant-only"] as const)(
    "refuses an API token from %s before loading grants or calling handlers",
    async (kind) => {
      const loaded: string[] = [];
      const handled: string[] = [];
      const grants: GrantSource = async (userId) => {
        loaded.push(userId);
        return [{ actions: ["read", "propose"], department: "vertrieb", transport: "interview" }];
      };
      const server = await startServer({
        deps: { grants },
        routes: (app) => {
          for (const route of routes) {
            addRoute(app, route, async () => {
              handled.push(route.url);
              return { ok: true };
            });
          }
        },
      });
      const caller = await sessionFor(server, kind === "expert" ? [{ role: "expert" }] : []);
      // Seed a token directly to cover an account that currently has no app role.
      const { token } = await createApiToken(server.db, {
        userId: caller.userId,
        name: "interview boundary",
        expiresInDays: 1,
        scopes: ["read", "propose", "commit"],
      });
      for (const route of routes) {
        const response = await server.app.inject({
          method: route.method,
          url: route.url,
          headers: { authorization: `Bearer ${token}`, cookie: caller.cookie },
        });
        expect(response.statusCode, route.url).toBe(403);
        expect(response.json()).toMatchObject({ code: "session_required" });
      }
      expect(loaded).toEqual([]);
      expect(handled).toEqual([]);
      // No cookie fallback for the token; without the header, sessions retain their rights.
      for (const route of routes) {
        const response = await server.app.inject({
          method: route.method,
          url: route.url,
          headers: { cookie: caller.cookie },
        });
        const allowed = kind === "expert" || route.grantAware === true;
        expect(response.statusCode, route.url).toBe(allowed ? 200 : 403);
      }
    },
  );
});

describe("GET /api/v1/session", () => {
  test("returns the caller's role and keyuser departments, sorted", async () => {
    const server = await startServer();
    const { cookie, userId } = await sessionFor(server, [
      { role: "keyuser", department: "vertrieb" },
      { role: "keyuser", department: "einkauf" },
    ]);
    const response = await server.app.inject({
      method: "GET",
      url: "/api/v1/session",
      headers: { cookie },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      user: { id: userId, displayName: null },
      build: buildInfo(),
      role: "keyuser",
      departments: ["org:einkauf", "org:vertrieb"],
      aiAvailable: false,
      aiUses: { documentDrafts: false, processDrafts: false },
      gitHttp: true,
      mcpOAuth: true,
    });
  });
});

// SameSite=Lax keeps other sites out, not other origins of the same site (a sibling
// subdomain, another port). The routes without a JSON body could be posted from there.
describe("Origin of requests with a session cookie", () => {
  const OWN = "http://localhost:3000";

  /** A server with state-changing probes that count their runs; the public URL is {@link OWN}. */
  async function withWriteProbes() {
    const runs: string[] = [];
    const server = await startServer({
      routes: (app) => {
        for (const method of ["POST", "PUT", "PATCH", "DELETE", "GET"] as const) {
          addRoute(
            app,
            { method, url: "/api/v1/test/write", role: "viewer", tokenScope: "read" },
            async () => {
              runs.push(method);
              return { ok: true };
            },
          );
        }
      },
    });
    const { cookie, userId } = await sessionFor(server, [{ role: "admin" }]);
    const call = (method: string, headers: Record<string, string>) =>
      server.app.inject({ method: method as "POST", url: "/api/v1/test/write", headers });
    return { server, cookie, userId, runs, call };
  }

  test("a request from another origin is 403 before the handler runs", async () => {
    const { server, cookie, userId, runs, call } = await withWriteProbes();
    for (const origin of [
      "https://evil.example",
      // Same site, other origins: a sibling host, another port, the other scheme.
      "http://wiki.localhost:3000",
      "http://localhost:8080",
      "https://localhost:3000",
      // A sandboxed frame.
      "null",
      "not a url",
    ]) {
      for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
        const response = await call(method, { cookie, origin, "sec-fetch-site": "cross-site" });
        expect(response.statusCode, `${method} from ${origin}`).toBe(403);
        expect(response.json()).toEqual({
          code: "forbidden",
          message: "Origin not allowed",
        });
      }
    }
    expect(runs).toEqual([]);
    const refused = server.logs
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((line) => line.msg === "cross-origin request refused");
    expect(refused[0]).toMatchObject({ level: 40, userId, origin: "https://evil.example" });
  });

  test("the app's own pages pass: the public URL's origin, or no Origin header", async () => {
    const { cookie, runs, call } = await withWriteProbes();
    expect((await call("POST", { cookie })).statusCode).toBe(200);
    expect((await call("POST", { cookie, origin: OWN })).statusCode).toBe(200);
    // Behind a proxy that rewrites Host, the public URL still names the app.
    expect(
      (await call("DELETE", { cookie, origin: OWN, host: "c4visual-internal:3000" })).statusCode,
    ).toBe(200);
    expect(runs).toEqual(["POST", "POST", "DELETE"]);
  });

  test("the app opened under another of its names passes: the origin is the request's own host", async () => {
    const { cookie, runs, call } = await withWriteProbes();
    // `pnpm dev`: the page comes from Vite, which proxies /api with the page's Host.
    const dev = await call("POST", {
      cookie,
      origin: "http://localhost:5173",
      host: "localhost:5173",
    });
    expect(dev.statusCode).toBe(200);
    const lan = await call("POST", {
      cookie,
      origin: "http://c4visual.lan:3000",
      host: "c4visual.lan:3000",
    });
    expect(lan.statusCode).toBe(200);
    // Another port of that host is another origin.
    const otherPort = await call("POST", {
      cookie,
      origin: "http://c4visual.lan:8080",
      host: "c4visual.lan:3000",
    });
    expect(otherPort.statusCode).toBe(403);
    expect(runs).toEqual(["POST", "POST"]);
  });

  test("reads and API tokens are not checked", async () => {
    const { server, cookie, userId, runs, call } = await withWriteProbes();
    const foreign = { origin: "https://evil.example" };
    expect((await call("GET", { cookie, ...foreign })).statusCode).toBe(200);
    expect((await call("HEAD", { cookie, ...foreign })).statusCode).toBe(200);
    // A browser never adds an Authorization header by itself.
    const { token } = await createApiToken(server.db, {
      userId,
      name: "script",
      scopes: ["read"],
      expiresInDays: 1,
    });
    const byToken = await call("POST", { authorization: `Bearer ${token}`, ...foreign });
    expect(byToken.statusCode).toBe(200);
    expect(runs).toEqual(["GET", "GET", "POST"]);
  });

  test("a route without a body does not run for a sibling site (withdrawProposal)", async () => {
    const server = await startServer();
    const { cookie } = await sessionFor(server, [{ role: "admin" }]);
    const withdraw = (headers: Record<string, string>) =>
      server.app.inject({
        method: "POST",
        url: "/api/v1/proposals/999999/withdraw",
        headers: { cookie, ...headers },
      });
    // The handler ran: it looked the proposal up.
    const own = await withdraw({ origin: OWN });
    expect([own.statusCode, own.json().code]).toEqual([404, "proposal_not_found"]);
    const foreignHeaders: Array<Record<string, string>> = [
      { origin: "https://evil.example", "sec-fetch-site": "cross-site" },
      { origin: "http://wiki.localhost:3000", "content-type": "text/plain" },
    ];
    for (const headers of foreignHeaders) {
      const foreign = await withdraw(headers);
      expect([foreign.statusCode, foreign.json().code]).toEqual([403, "forbidden"]);
    }
  });

  // The sign-in routes are public but set or clear the session cookie: a page of another origin
  // (a plain form of any site, a fetch of a sibling host) must not sign anyone in or out.
  test("the public sign-in routes take writes from the app's own pages only", async () => {
    const server = await startServer();
    const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
    const post = (url: string, headers: Record<string, string>, payload?: string) =>
      server.app.inject({
        method: "POST",
        url,
        headers,
        ...(payload === undefined ? {} : { payload }),
      });
    const foreignHeaders: Array<Record<string, string>> = [
      { origin: "https://evil.example", "content-type": "text/plain" },
      { origin: "http://wiki.localhost:3000", cookie },
    ];
    for (const url of [
      "/api/v1/auth/logout",
      "/api/v1/auth/demo-session",
      "/api/v1/auth/login",
      "/api/v1/auth/login/password",
    ]) {
      for (const headers of foreignHeaders) {
        const foreign = await post(url, headers, "x=1");
        expect([foreign.statusCode, foreign.json().code], url).toEqual([403, "forbidden"]);
        expect(foreign.cookies, url).toEqual([]);
      }
    }
    // The session is untouched by the sibling's logout.
    const session = await server.app.inject({
      method: "GET",
      url: "/api/v1/session",
      headers: { cookie },
    });
    expect(session.statusCode).toBe(200);
    // The app's own pages and clients without Origin (curl, the CLI) pass: the handlers run.
    expect((await post("/api/v1/auth/demo-session", { origin: OWN })).statusCode).toBe(404);
    expect((await post("/api/v1/auth/logout", { origin: OWN, cookie })).statusCode).toBe(204);
    // The OAuth endpoints are posted by MCP clients from anywhere.
    const token = await post(
      "/oauth/token",
      { origin: "https://claude.ai", "content-type": "application/x-www-form-urlencoded" },
      "grant_type=password",
    );
    expect([token.statusCode, token.json().error]).toEqual([400, "unsupported_grant_type"]);
  });

  test("a logout without a session cookie clears none", async () => {
    const server = await startServer();
    const response = await server.app.inject({ method: "POST", url: "/api/v1/auth/logout" });
    expect(response.statusCode).toBe(204);
    expect(response.headers["set-cookie"]).toBeUndefined();
  });

  test("sameOriginRequest: an https install takes no plain-http page of its host, except on this machine", () => {
    const request = (origin: string | undefined, host: string) =>
      ({ headers: origin === undefined ? {} : { origin }, host }) as unknown as FastifyRequest;
    const own = "https://c4visual.example.com";
    const cases: Array<[string | undefined, string, boolean]> = [
      [undefined, "c4visual.example.com", true],
      [own, "c4visual.example.com", true],
      [own, "c4visual-internal:3000", true],
      // The host's own check beside the proxy: browsers treat loopback as secure.
      ["http://127.0.0.1:3000", "127.0.0.1:3000", true],
      ["http://localhost:3000", "localhost:3000", true],
      ["http://[::1]:3000", "[::1]:3000", true],
      // The same host over plain http: a downgraded page must not post to the https app.
      ["http://c4visual.example.com", "c4visual.example.com", false],
      ["https://wiki.example.com", "c4visual.example.com", false],
      ["https://c4visual.example.com:8443", "c4visual.example.com", false],
      ["https://c4visual.example.com.evil.example", "c4visual.example.com", false],
      ["null", "c4visual.example.com", false],
    ];
    for (const [origin, host, same] of cases) {
      expect(sameOriginRequest(request(origin, host), own), `${origin} to ${host}`).toBe(same);
    }
    // Without a public URL (a test's own access control) only the request's host counts.
    expect(sameOriginRequest(request("http://a.example", "a.example"), null)).toBe(true);
    expect(sameOriginRequest(request("http://b.example", "a.example"), null)).toBe(false);
  });
});
