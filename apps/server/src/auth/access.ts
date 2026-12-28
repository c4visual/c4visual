import {
  isRouteTokenScope,
  KNOWLEDGE_JOBS_PREFIX,
  type MissingScopeDetails,
  type RouteTokenScope,
  type TokenScope,
} from "@c4visual/api-contract";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Database } from "../db/client.ts";
import { ApiProblem, apiError } from "../errors.ts";
import { isLoopbackHost } from "../loopback.ts";
import { resolveApiToken } from "./api-tokens.ts";
import { clientKey } from "./client-key.ts";
import type { SessionCookie } from "./cookie.ts";
import type { AuthContext } from "./grants.ts";
import { isOAuthAccessToken, resolveOAuthAccessToken } from "./oauth.ts";
import {
  type Grant,
  type Principal,
  principalFromAuth,
  TRANSPORTS,
  type Transport,
} from "./permissions.ts";
import { type PublicDemoAccess, VISITOR_SCOPES, visitorMayCall } from "./public-demo.ts";
import { hasRole, isRouteRole, type RouteRole } from "./roles.ts";
import { resolveSession, resolveUserSessionHash } from "./sessions.ts";

declare module "fastify" {
  interface FastifyContextConfig {
    /** The route's required role, from its RouteDescriptor (see routes/descriptors.ts). */
    role?: RouteRole;
    /**
     * The scope an API token needs on the route, or `none` (session only), from its
     * RouteDescriptor (ADR-0024). Required: startup refuses a route without one.
     */
    tokenScope?: RouteTokenScope;
    /** How requests reach the route (ADR-0021); `rest` if absent. Never taken from a request. */
    transport?: Transport;
    /**
     * Also admit principals that hold a grant bound to the route's transport, whatever their role
     * (ADR-0021); the handler then calls `authorizeChange` for the concrete action and target.
     */
    grantAware?: boolean;
    /**
     * A public route other sites call by design (the OAuth endpoints, ADR-0034): no `Origin`
     * check on its writes. From its RouteDescriptor.
     */
    crossOrigin?: boolean;
    /** Only the knowledge container's credential opens the route (ADR-0053 §3). From its RouteDescriptor. */
    credential?: "knowledge";
  }

  interface FastifyRequest {
    /** The caller. Set on every route that requires a role; `null` on public routes. */
    auth: AuthContext | null;
  }
}

/**
 * The token of an `Authorization: Bearer <token>` header; `undefined` without the header, `null`
 * for any other or malformed authorization header.
 */
function bearerToken(request: FastifyRequest): string | null | undefined {
  const header = request.headers.authorization;
  if (header === undefined) return undefined;
  const match = /^Bearer +(\S+) *$/i.exec(header);
  return match?.[1] ?? null;
}

/**
 * The API token of an `Authorization: Basic` header (ADR-0024): the password; the user name is
 * ignored. `null` without the header, for any other scheme (`Bearer` included) and for a header
 * without a password.
 */
function basicPassword(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (header === undefined) return null;
  const match = /^Basic +([A-Za-z0-9+/]+={0,2}) *$/i.exec(header);
  if (!match?.[1]) return null;
  const credentials = Buffer.from(match[1], "base64").toString("utf8");
  const colon = credentials.indexOf(":");
  const password = colon === -1 ? "" : credentials.slice(colon + 1);
  return password === "" ? null : password;
}

/**
 * The live transport-bound grants of a user (ADR-0021): ADR-0017 interview invitations. The
 * default source has none.
 */
export type GrantSource = (userId: string) => Promise<readonly Grant[]>;

export const NO_GRANTS: GrantSource = async () => [];

/** The realm of the `WWW-Authenticate` challenges (ADR-0024). */
export const AUTH_REALM = "C4visual";

/**
 * The challenge of a 401 on `/mcp` (ADR-0024), so an MCP client knows to send a bearer token.
 * With MCP sign-in (ADR-0034) {@link mcpChallenge} adds `resource_metadata`.
 */
export const MCP_CHALLENGE = `Bearer realm="${AUTH_REALM}"`;

/**
 * The challenge of a 401 on `/mcp`: {@link MCP_CHALLENGE} or {@link INVALID_TOKEN_CHALLENGE}, plus
 * the protected resource metadata URL (RFC 9728 §5.1) when MCP sign-in is on (ADR-0034), where an
 * MCP client finds C4visual as its authorization server.
 */
export function mcpChallenge(invalidToken: boolean, resourceMetadataUrl: string | null): string {
  const base = invalidToken ? INVALID_TOKEN_CHALLENGE : MCP_CHALLENGE;
  return resourceMetadataUrl === null
    ? base
    : `${base}, resource_metadata="${resourceMetadataUrl}"`;
}

/**
 * The challenge of every 401 on `/git` (ADR-0024): git then asks its credential helper for a user
 * name and a password, and the password is the API token.
 */
export const GIT_CHALLENGE = `Basic realm="${AUTH_REALM}"`;

/** The challenge for a missing, expired or revoked API token (RFC 6750), on every route. */
export const INVALID_TOKEN_CHALLENGE = `Bearer realm="${AUTH_REALM}", error="invalid_token"`;

/**
 * Whether a state-changing request with a session cookie comes from the app's own pages.
 * `SameSite=Lax` keeps other sites out, but not other origins of the same site: an app on a
 * sibling subdomain of the company domain, or on another port of the host, could post the routes
 * that take no JSON body (archive a scenario, withdraw a proposal, sync the mirror, load the
 * demo). A browser names the page's origin on every such request (`Origin`); the request is the
 * app's own when that is
 *
 * - the origin of `C4V_PUBLIC_URL` (`ownOrigin`), or
 * - the host the request itself went to (`request.host`: the `Host` header, or behind a trusted
 *   proxy its `X-Forwarded-Host`), with the public URL's scheme or on a loopback host. This is the
 *   app opened under another of its names: `pnpm dev` behind Vite's proxy, the host's own
 *   `http://127.0.0.1:3000` beside an https public URL, a LAN name during evaluation. A page of a
 *   sibling origin has another host, and a plain-http page of the same host does not pass for an
 *   https install.
 *
 * No `Origin` header: not a browser's cross-origin request (curl, tests, a navigation never
 * posts JSON); admitted, as on `/mcp`. `Origin: null` (a sandboxed frame) is refused.
 *
 * `anyScheme`: the request's own host passes over either scheme. The public sign-in routes take
 * it: a login from a plain-http page of the install's own host must reach the route, which warns
 * that the browser drops the `Secure` cookie; there is no session yet for such a page to use.
 */
export function sameOriginRequest(
  request: FastifyRequest,
  ownOrigin: string | null,
  options: { readonly anyScheme?: boolean } = {},
): boolean {
  const { origin } = request.headers;
  if (origin === undefined) return true;
  if (ownOrigin !== null && origin === ownOrigin) return true;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.origin === "null" || url.host !== request.host) return false;
  if (ownOrigin === null || options.anyScheme === true) return true;
  return url.protocol === new URL(ownOrigin).protocol || isLoopbackHost(url.hostname);
}

/** Whether `url` is a route of the knowledge container (ADR-0053 §3), in any letter case. */
function belowKnowledgeJobs(url: string): boolean {
  return `${url}/`.toLowerCase().startsWith(`${KNOWLEDGE_JOBS_PREFIX}/`);
}

/** Methods that change nothing: no `Origin` check (browsers send none on a same-origin GET). */
const SAFE_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD", "OPTIONS"]);

function unauthenticated(reply: FastifyReply, message: string) {
  return reply.code(401).send(apiError("unauthenticated", message));
}

/**
 * Central role and token-scope enforcement (ADR-0008, ADR-0024, overview §6). Every route must
 * declare a required role and a token scope, checked when the route is registered; one hook
 * enforces them on every request, in this order:
 *
 * - 401 without a valid session cookie or API token (`Authorization: Bearer`). An authorization
 *   header takes precedence over the cookie; an invalid one is never retried with the cookie and
 *   gets `WWW-Authenticate: Bearer realm="C4visual", error="invalid_token"`. Every 401 of an
 *   `mcp` route carries `WWW-Authenticate: Bearer realm="C4visual"` at least, with MCP sign-in
 *   (ADR-0034) also `resource_metadata`. Only `mcp` routes take an OAuth access token (`c4va_…`,
 *   its audience is the MCP endpoint); every other route answers it 401 `invalid_token`.
 * - 403 `forbidden` for a session cookie on a request other than GET, HEAD or OPTIONS whose
 *   `Origin` header names another origin than the app's ({@link sameOriginRequest}): the
 *   handler never runs. API tokens are not checked: a browser never adds one by itself. Public
 *   routes get the same check on such a request, with or without a cookie: the sign-in routes
 *   (login, logout, the demo's visitor session) set or clear the session cookie. Only the
 *   routes marked `crossOrigin` (the OAuth endpoints MCP clients post to) skip it.
 * - 403 `session_required` for an API token on a session-only route (`tokenScope: none`) or any
 *   interview route (ADR-0024), before grants are loaded or the handler runs.
 * - 403 `forbidden` if the caller's highest role is below the required one.
 * - 403 `forbidden` with `details.scope` if the API token lacks the route's scope. Sessions
 *   carry every scope.
 *
 * Routes of the `git` transport (`/git`, ADR-0024) take only HTTP Basic with an API token as the
 * password: cookies and bearer tokens are ignored there (a browser session can never fetch or
 * push), and every 401 carries `WWW-Authenticate: Basic realm="C4visual"`.
 *
 * The routes of the knowledge container (`credential: "knowledge"`, ADR-0053 §3) are handled before all of this by
 * `deps.knowledge`: its credential opens them and nothing else, and opens nothing else.
 *
 * In a public demo (`deps.publicDemo`, ADR-0037) a session of the shared visitor is a viewer like
 * any other for the checks above, and is narrowed before them: 429 `rate_limited` (with
 * `Retry-After`) beyond the visitors' request limit per address, 403 `forbidden` on every route
 * outside `visitorMayCall` (reads over REST and its own identity), and the scope `read` alone
 * instead of a session's every scope, so a `propose` or `commit` route would refuse it by scope
 * too.
 *
 * Routes flagged `grantAware` (ADR-0021) load the caller's grants (`deps.grants`) into
 * `request.auth.grants` and also admit a caller who holds a grant bound to the route's transport,
 * with or without a role: grants add to the role, as in `authorizeChange` (a viewer invited to
 * the interview is admitted to a keyuser-level interview route). Every other route checks the
 * route's role alone and answers 403 to a caller without a role.
 *
 * Register before any route.
 */
export function registerAccessControl(
  app: FastifyInstance,
  deps: {
    readonly db: Database;
    readonly cookie: SessionCookie;
    /** Default: {@link NO_GRANTS}. */
    readonly grants?: GrantSource;
    /**
     * Clock of API token expiry and last use and of session expiry. Default: the system
     * clock.
     */
    readonly now?: () => Date;
    /**
     * MCP sign-in (ADR-0034): the protected resource metadata URL that 401s of `/mcp` name. `null`
     * or absent: MCP sign-in is off, `/mcp` takes no OAuth access token.
     */
    readonly resourceMetadataUrl?: string | null;
    /** The public demo (ADR-0037): its visitor and the visitors' request limit. Absent: off. */
    readonly publicDemo?: PublicDemoAccess | null;
    /**
     * `C4V_PUBLIC_URL`: its origin is the app's own for the `Origin` check of cookie requests.
     * Absent: only the request's own host counts.
     */
    readonly publicUrl?: string;
    /**
     * Admits a request to the routes of the knowledge container (ADR-0053 §3), or answers it. Absent: nothing opens
     * them.
     */
    readonly knowledge?: (
      request: FastifyRequest,
      reply: FastifyReply,
    ) => Promise<FastifyReply | undefined>;
  },
): void {
  const grantsOf = deps.grants ?? NO_GRANTS;
  const now = deps.now ?? (() => new Date());
  const resourceMetadataUrl = deps.resourceMetadataUrl ?? null;
  const publicDemo = deps.publicDemo ?? null;
  const ownOrigin = deps.publicUrl === undefined ? null : new URL(deps.publicUrl).origin;
  app.decorateRequest("auth", null);

  app.addHook("onRoute", (route) => {
    const method = Array.isArray(route.method) ? route.method.join(",") : route.method;
    if (!isRouteRole(route.config?.role)) {
      throw new Error(
        `Route ${method} ${route.url} declares no required role; register it with addRoute()`,
      );
    }
    if (!isRouteTokenScope(route.config?.tokenScope)) {
      throw new Error(
        `Route ${method} ${route.url} declares no token scope (read, propose, commit or none)`,
      );
    }
    const transport = route.config?.transport;
    if (transport !== undefined && !(TRANSPORTS as readonly string[]).includes(transport)) {
      throw new Error(`Route ${route.url} declares an unknown transport ${String(transport)}`);
    }
    // One rule of the reverse proxy closes the prefix, so nothing else may stand below it, and no route of the
    // container beside it.
    if ((route.config?.credential === "knowledge") !== belowKnowledgeJobs(route.url)) {
      throw new Error(
        `Route ${method} ${route.url}: exactly the routes below ${KNOWLEDGE_JOBS_PREFIX} are the knowledge container's`,
      );
    }
  });

  app.addHook("onRequest", async (request, reply) => {
    if (request.is404) return;
    // Before everything else: no cookie, API token or OAuth token counts here.
    if (request.routeOptions.config.credential === "knowledge") {
      if (deps.knowledge !== undefined) return deps.knowledge(request, reply);
      return unauthenticated(reply, "Only for the knowledge container");
    }
    const required = request.routeOptions.config.role;
    if (required === "public") {
      if (
        !SAFE_METHODS.has(request.method) &&
        request.routeOptions.config.crossOrigin !== true &&
        !sameOriginRequest(request, ownOrigin, { anyScheme: true })
      ) {
        request.log.warn(
          { origin: request.headers.origin?.slice(0, 200), host: request.host },
          "cross-origin request refused",
        );
        return reply.code(403).send(apiError("forbidden", "Origin not allowed"));
      }
      return;
    }
    const { tokenScope } = request.routeOptions.config;
    // Unreachable thanks to the onRoute checks; fail closed anyway.
    if (!isRouteRole(required)) throw new Error("route without a required role");
    if (!isRouteTokenScope(tokenScope)) throw new Error("route without a token scope");
    const transport = transportOf(request);

    let auth: AuthContext | null;
    const bearer = bearerToken(request);
    if (transport === "git") {
      const token = basicPassword(request);
      auth = token === null ? null : await resolveApiToken(deps.db, token, now());
      if (auth === null) {
        reply.header("www-authenticate", GIT_CHALLENGE);
        return unauthenticated(
          reply,
          token === null
            ? "An API token is required (HTTP Basic, the token as the password)"
            : "Invalid or expired API token",
        );
      }
    } else if (bearer !== undefined) {
      if (bearer === null) auth = null;
      else if (isOAuthAccessToken(bearer)) {
        // The access token of an OAuth connection is for the MCP endpoint only (ADR-0034).
        auth =
          transport === "mcp" && resourceMetadataUrl !== null
            ? await resolveOAuthAccessToken(deps.db, bearer, now())
            : null;
      } else auth = await resolveApiToken(deps.db, bearer, now());
      if (auth === null) {
        reply.header(
          "www-authenticate",
          transport === "mcp" ? mcpChallenge(true, resourceMetadataUrl) : INVALID_TOKEN_CHALLENGE,
        );
        return unauthenticated(reply, "Invalid or expired API token");
      }
    } else {
      const token = deps.cookie.read(request);
      auth = token === null ? null : await resolveSession(deps.db, token, now);
      if (auth === null) {
        if (request.cookies[deps.cookie.name] !== undefined) deps.cookie.clear(reply);
        if (transport === "mcp") {
          reply.header("www-authenticate", mcpChallenge(false, resourceMetadataUrl));
        }
        return unauthenticated(reply, "Login required");
      }
      if (!SAFE_METHODS.has(request.method) && !sameOriginRequest(request, ownOrigin)) {
        request.log.warn(
          {
            userId: auth.userId,
            origin: request.headers.origin?.slice(0, 200),
            host: request.host,
          },
          "cross-origin request refused",
        );
        return reply.code(403).send(apiError("forbidden", "Origin not allowed"));
      }
    }
    // Logs of this request carry the user id (and nothing else about the user).
    request.log = request.log.child({ userId: auth.userId });
    reply.log = request.log;
    if (auth.via === "token" && (tokenScope === "none" || transport === "interview")) {
      return reply
        .code(403)
        .send(apiError("session_required", "This route needs a login session, not an API token"));
    }
    if (publicDemo !== null && auth.userId === publicDemo.visitorId()) {
      // The public demo's visitor (ADR-0037): a real viewer, narrowed to reads.
      if (!publicDemo.requests.take(clientKey(request.ip))) {
        reply.header("retry-after", publicDemo.requests.retryAfterSeconds());
        return reply
          .code(429)
          .send(apiError("rate_limited", "Too many requests; try again in a minute"));
      }
      const route = { method: request.method, url: request.routeOptions.url ?? "", tokenScope };
      if (!visitorMayCall({ ...route, transport })) {
        return reply.code(403).send(apiError("forbidden", "The public demo is read-only"));
      }
      auth = { ...auth, scopes: VISITOR_SCOPES, visitor: true };
    }
    const { grantAware } = request.routeOptions.config;
    if (grantAware === true) {
      auth = { ...auth, grants: await grantsOf(auth.userId) };
    }
    const admitted =
      required === "authenticated" ||
      (auth.role !== null && hasRole(auth.role, required)) ||
      (grantAware === true && (auth.grants ?? []).some((grant) => grant.transport === transport));
    if (!admitted) {
      return reply.code(403).send(apiError("forbidden", `Requires role ${required}`));
    }
    if (tokenScope !== "none" && !auth.scopes.includes(tokenScope)) {
      return reply.code(403).send(
        apiError("forbidden", `The API token lacks the scope ${tokenScope}`, {
          scope: tokenScope,
        }),
      );
    }
    request.auth = auth;
  });
}

/** The transport of the route that serves `request`: its descriptor's, else `rest`. */
export function transportOf(request: FastifyRequest): Transport {
  return request.routeOptions.config.transport ?? "rest";
}

/**
 * The principal of a route that requires a role (`requireAuth`), on the route's transport: what
 * a handler passes to `authorizeChange`.
 */
export function principalOf(request: FastifyRequest): Principal {
  return principalFromAuth(requireAuth(request), transportOf(request));
}

/** The caller of a route that requires a role (access control has already checked it). */
export function requireAuth(request: FastifyRequest): AuthContext {
  if (request.auth === null) throw new Error("requireAuth() called on a public route");
  return request.auth;
}

/**
 * For a route whose scope depends on the request body (ADR-0024): the descriptor declares the
 * lowest scope, and the handler calls this for the higher case (a proposal refresh with
 * resolutions needs `commit`). Sessions carry every scope.
 *
 * @throws ApiProblem 403 `forbidden` with `MissingScopeDetails { scope }`, as the access hook
 */
export function requireTokenScope(request: FastifyRequest, scope: TokenScope): void {
  if (requireAuth(request).scopes.includes(scope)) return;
  const details: MissingScopeDetails = { scope };
  throw new ApiProblem("forbidden", `The API token lacks the scope ${scope}`, details);
}

/**
 * Fresh role/grants for an existing exact login after awaited work; API tokens never qualify.
 *
 * Two reads, in this order: the grants, then the roles and the exact login of the
 * request's user in one statement, with the clock checked after it. A logout, expiry,
 * offboarding or role withdrawal committed before that statement is seen, also one committed
 * while the grants were read. The interview checks this on every observed event of a turn, so
 * it reads no login before the grants: such a read decided nothing the last one does not.
 */
export async function livePrincipalOf(
  request: FastifyRequest,
  db: Database,
  grantsOf: GrantSource = NO_GRANTS,
  now: () => Date = () => new Date(),
): Promise<Principal | null> {
  const original = request.auth;
  if (original?.via !== "session" || original.sessionHash === undefined) return null;
  const grants = await grantsOf(original.userId);
  const current = await resolveUserSessionHash(db, original.sessionHash, original.userId, now);
  if (current === null) return null;
  return principalFromAuth({ ...current, grants }, transportOf(request));
}
