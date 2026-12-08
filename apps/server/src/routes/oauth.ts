import {
  ROUTES as API,
  encodeAuthorizationRequest,
  OAUTH_SCOPES,
  type OAuthRefusal,
  type OAuthRefusedDetails,
} from "@c4visual/api-contract";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { livePrincipalOf, requireAuth } from "../auth/access.ts";
import {
  type AuthorizationParams,
  type ConnectionEvent,
  checkAuthorization,
  discardCode,
  grantableScopes,
  issueCode,
  OAuthError,
  type OAuthServer,
  redeemCode,
  redirectTarget,
  redirectWith,
  refreshConnection,
  registerClient,
  revokeConnectionToken,
} from "../auth/oauth.ts";
import type { Database } from "../db/client.ts";
import { ApiProblem } from "../errors.ts";
import { type AuditActor, type RecordAudit, recordAuditSafely } from "../write/audit.ts";
import { addContractRoute, addRoute, ROUTES } from "./descriptors.ts";

/** Body limit of a client registration and of a token or revocation request. */
const OAUTH_BODY_LIMIT = 16 * 1024;

/** The parameters of an authorization request the consent page gets; others are ignored. */
const AUTHORIZATION_PARAMETERS = [
  "response_type",
  "client_id",
  "redirect_uri",
  "code_challenge",
  "code_challenge_method",
  "state",
  "scope",
  "resource",
] as const;

/** The resource name the protected resource metadata gives (RFC 9728 `resource_name`). */
const RESOURCE_NAME = "C4visual";

/** The issuer and the MCP endpoint of a deployment at `publicUrl` (ADR-0034). */
export function oauthServer(publicUrl: string): OAuthServer & {
  /** The path-aware protected resource metadata of `/mcp` (RFC 9728 §3.1), named in its 401s. */
  readonly resourceMetadataUrl: string;
} {
  const issuer = publicUrl.replace(/\/+$/, "");
  return {
    issuer,
    resource: `${issuer}/mcp`,
    resourceMetadataUrl: `${issuer}/.well-known/oauth-protected-resource/mcp`,
  };
}

/** A form body (`application/x-www-form-urlencoded`) as one string per name; repeated names fail. */
function parseForm(body: string): Record<string, string> | null {
  const form: Record<string, string> = {};
  for (const [name, value] of new URLSearchParams(body)) {
    if (Object.hasOwn(form, name)) return null;
    form[name] = value;
  }
  return form;
}

/** The `client_id` of an `Authorization: Basic` header (a client that sends one with no secret). */
function basicClientId(request: FastifyRequest): string | undefined {
  const match = /^Basic +([A-Za-z0-9+/]+={0,2}) *$/i.exec(request.headers.authorization ?? "");
  if (!match?.[1]) return undefined;
  const credentials = Buffer.from(match[1], "base64").toString("utf8");
  const colon = credentials.indexOf(":");
  try {
    // RFC 6749 §2.3.1: the client id is form-encoded before it goes into the header.
    const id = decodeURIComponent(colon === -1 ? credentials : credentials.slice(0, colon));
    return id === "" ? undefined : id;
  } catch {
    return undefined;
  }
}

function sendOAuthError(reply: FastifyReply, error: OAuthError) {
  return reply
    .code(error.status)
    .header("cache-control", "no-store")
    .header("pragma", "no-cache")
    .send(error.body);
}

/** The text of a form field, `undefined` if it is missing or empty. */
function field(form: Readonly<Record<string, string>>, name: string): string | undefined {
  const value = form[name];
  return value === undefined || value === "" ? undefined : value;
}

/**
 * MCP sign-in with the company login (ADR-0034): C4visual as the OAuth 2.1 authorization server
 * of its MCP endpoint, in front of the install's sign-in (OIDC or the local admin).
 *
 * - `GET /.well-known/oauth-protected-resource/mcp` (and at the root): the protected resource
 *   metadata (RFC 9728), naming C4visual as the authorization server; 401s of `/mcp` name it.
 * - `GET /.well-known/oauth-authorization-server`: the authorization server metadata (RFC 8414).
 * - `POST /oauth/register`: dynamic client registration (RFC 7591), public clients only.
 * - `GET /oauth/authorize`: the authorization endpoint. It checks the request and sends the
 *   browser to the web app's consent page `/oauth/consent`, which calls the contract routes
 *   `oauthAuthorization` and `decideOAuthAuthorization` with the user's session. The browser
 *   goes to the client's redirect URI only with the signed-in user's decision (the code, or
 *   `access_denied`); every refusal before that is an error text on the consent page.
 * - `POST /oauth/token`: `authorization_code` with PKCE (S256) and `refresh_token` (rotating).
 * - `POST /oauth/revoke`: token revocation (RFC 7009), which ends the whole connection.
 *
 * Every connection is a row of `api_tokens`: its creation and its end by the client, by a second
 * code redemption or by a replayed refresh token reach the audit port (`token-create`,
 * `token-revoke`); its owner and admins revoke it in the token pages.
 */
export function registerOAuthRoutes(
  app: FastifyInstance,
  deps: {
    readonly db: Database;
    readonly publicUrl: string;
    readonly recordAudit: RecordAudit;
    /** Clock of codes, tokens and connections. Default: the system clock. */
    readonly now?: () => Date;
  },
): void {
  const { db, recordAudit } = deps;
  const now = deps.now ?? (() => new Date());
  const server = oauthServer(deps.publicUrl);
  const { issuer } = server;

  const protectedResource = (resource: string) => ({
    resource,
    authorization_servers: [issuer],
    scopes_supported: [...OAUTH_SCOPES],
    bearer_methods_supported: ["header"],
    resource_name: RESOURCE_NAME,
  });
  addRoute(app, ROUTES.oauthProtectedResourceMcp, async () => protectedResource(server.resource));
  addRoute(app, ROUTES.oauthProtectedResource, async () => protectedResource(issuer));
  addRoute(app, ROUTES.oauthAuthorizationServer, async () => ({
    issuer,
    authorization_endpoint: `${issuer}/oauth/authorize`,
    token_endpoint: `${issuer}/oauth/token`,
    registration_endpoint: `${issuer}/oauth/register`,
    revocation_endpoint: `${issuer}/oauth/revoke`,
    scopes_supported: [...OAUTH_SCOPES],
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: ["none"],
    revocation_endpoint_auth_methods_supported: ["none"],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
  }));

  addRoute(
    app,
    ROUTES.oauthRegister,
    async (request, reply) => {
      try {
        const registration = await registerClient(db, request.body, now());
        request.log.info({ clientId: registration.client_id }, "oauth client registered");
        return reply.code(201).header("cache-control", "no-store").send(registration);
      } catch (error) {
        if (error instanceof OAuthError) return sendOAuthError(reply, error);
        throw error;
      }
    },
    { bodyLimit: OAUTH_BODY_LIMIT },
  );

  // The authorization endpoint: no session needed here. A request it refuses goes to the consent
  // page's error (`?error=<reason>`), a valid one to the consent page, whose sign-in guard asks
  // for the session. Never to the client's redirect URI: anyone may register a client, so
  // that would forward anyone's browser to any registered URL, without sign-in or consent.
  addRoute(app, ROUTES.oauthAuthorize, async (request, reply) => {
    const query = (request.query ?? {}) as Record<string, unknown>;
    const params: Record<string, string> = {};
    let repeated = false;
    for (const name of AUTHORIZATION_PARAMETERS) {
      const value = query[name];
      if (typeof value === "string") params[name] = value;
      else if (value !== undefined) repeated = true;
    }
    const refuse = (reason: OAuthRefusal) => {
      request.log.info({ reason }, "oauth authorization request refused");
      return reply.redirect(`${issuer}/oauth/consent?error=${reason}`, 302);
    };
    const checked = await checkAuthorization(db, params, server);
    if (checked.kind === "invalid") return refuse(checked.reason);
    // A repeated parameter, or a request too long for the consent page's URL.
    const encoded = repeated ? null : encodeAuthorizationRequest(params);
    if (encoded === null) return refuse("invalid_request");
    return reply.redirect(`${issuer}/oauth/consent?request=${encoded}`, 302);
  });

  // The consent page (the web app's `/oauth/consent`) with the user's session. A refused request
  // is `bad_request` with its reason, which the page shows; only a decision redirects.
  const refused = (reason: OAuthRefusal) => {
    const details: OAuthRefusedDetails = { reason };
    return new ApiProblem("bad_request", "Invalid authorization request", details);
  };
  const check = async (params: AuthorizationParams, request: FastifyRequest) => {
    const checked = await checkAuthorization(db, params, server);
    if (checked.kind === "invalid") throw refused(checked.reason);
    const scopes = grantableScopes(checked.requested, requireAuth(request).role);
    // The role allows none of the requested scopes (a viewer asked for `propose` only).
    if (scopes.length === 0) throw refused("invalid_scope");
    return { ...checked, scopes };
  };

  addContractRoute(app, API.oauthAuthorization, async ({ query }, request) => {
    const checked = await check(query, request);
    return {
      status: "consent" as const,
      client: { name: checked.client.name, redirectTarget: redirectTarget(checked.redirectUri) },
      scopes: checked.scopes,
    };
  });

  addContractRoute(app, API.decideOAuthAuthorization, async ({ body }, request) => {
    const { decision, ...params } = body;
    const checked = await check(params, request);
    const auth = requireAuth(request);
    if (decision === "deny") {
      request.log.info({ clientId: checked.client.id }, "oauth authorization denied");
      return {
        status: "redirect" as const,
        redirectTo: redirectWith(
          checked.redirectUri,
          {
            error: "access_denied",
            error_description: "The user denied the request",
            state: params.state,
          },
          issuer,
        ),
      };
    }
    const code = await issueCode(
      db,
      {
        clientId: checked.client.id,
        userId: auth.userId,
        redirectUri: checked.redirectUri,
        codeChallenge: checked.codeChallenge,
        scopes: checked.scopes,
      },
      now(),
    );
    // Pruned or deleted since the check above.
    if (code === null) throw refused("invalid_client");
    // The approving login, checked again after the code is stored: a sign-out, "Sitzungen
    // beenden" or a disable that ended it meanwhile deletes the user's codes after their
    // sessions, so a code stored before that is deleted with them, and one stored after is
    // discarded here (ADR-0034).
    if ((await livePrincipalOf(request, db, undefined, now)) === null) {
      await discardCode(db, code);
      throw new ApiProblem("unauthenticated", "Login session ended");
    }
    request.log.info(
      { clientId: checked.client.id, scopes: checked.scopes },
      "oauth authorization approved",
    );
    return {
      status: "redirect" as const,
      redirectTo: redirectWith(checked.redirectUri, { code, state: params.state }, issuer),
    };
  });

  const auditRevoke = (request: FastifyRequest, event: ConnectionEvent, actor: AuditActor | null) =>
    recordAuditSafely(
      recordAudit,
      {
        type: "token-revoke",
        actor,
        tokenId: event.tokenId,
        tokenName: event.name,
        ownerId: event.userId,
      },
      request.log,
      { tokenId: event.tokenId },
    );

  // Token and revocation requests are form bodies; this parser serves these routes only, so no
  // other route reads a form a foreign page could post.
  app.register(async (scope) => {
    scope.addContentTypeParser(
      "application/x-www-form-urlencoded",
      { parseAs: "string", bodyLimit: OAUTH_BODY_LIMIT },
      (_request, body, done) => {
        const form = parseForm(String(body));
        done(null, form ?? { __repeated: "true" });
      },
    );

    /**
     * The form of a token or revocation request, or the OAuth error it gets. Every value is text:
     * a body of another type (JSON, which the app's default parser reads) with a list, a number
     * or an object as a value is refused before any handler reads it.
     */
    const formOf = (request: FastifyRequest): Record<string, string> => {
      const form: unknown = request.body;
      const notForm = () =>
        new OAuthError("invalid_request", "The body must be application/x-www-form-urlencoded");
      if (typeof form !== "object" || form === null || Array.isArray(form)) throw notForm();
      const fields: Record<string, string> = {};
      for (const [name, value] of Object.entries(form)) {
        if (typeof value !== "string") throw notForm();
        fields[name] = value;
      }
      if (fields.__repeated !== undefined) {
        throw new OAuthError("invalid_request", "A parameter is repeated");
      }
      return fields;
    };

    addRoute(
      scope,
      ROUTES.oauthToken,
      async (request, reply) => {
        try {
          const form = formOf(request);
          const clientId = field(form, "client_id") ?? basicClientId(request);
          const resource = field(form, "resource");
          const grantType = field(form, "grant_type");
          let tokens: object;
          if (grantType === "authorization_code") {
            const redeemed = await redeemCode(
              db,
              {
                code: field(form, "code"),
                clientId,
                redirectUri: field(form, "redirect_uri"),
                codeVerifier: field(form, "code_verifier"),
                resource,
              },
              server,
              now(),
            );
            if ("revoked" in redeemed) {
              request.log.warn(
                { tokenId: redeemed.revoked.tokenId, userId: redeemed.revoked.userId },
                "oauth connection ended: an authorization code was redeemed again",
              );
              await auditRevoke(request, redeemed.revoked, null);
              throw redeemed.error;
            }
            const { created } = redeemed;
            const actor: AuditActor = { userId: created.userId, tokenId: null, transport: "rest" };
            for (const replaced of redeemed.replaced) await auditRevoke(request, replaced, actor);
            request.log.info(
              { tokenId: created.tokenId, userId: created.userId, scopes: created.scopes },
              "oauth connection created",
            );
            await recordAuditSafely(
              recordAudit,
              {
                type: "token-create",
                actor,
                tokenId: created.tokenId,
                tokenName: created.name,
                scopes: created.scopes,
                expiresAt: created.expiresAt,
              },
              request.log,
              { tokenId: created.tokenId },
            );
            tokens = redeemed.tokens;
          } else if (grantType === "refresh_token") {
            const refreshed = await refreshConnection(
              db,
              { refreshToken: field(form, "refresh_token"), clientId, resource },
              server,
              now(),
            );
            if ("revoked" in refreshed) {
              request.log.warn(
                { tokenId: refreshed.revoked.tokenId, userId: refreshed.revoked.userId },
                refreshed.reason === "replay"
                  ? "oauth connection ended: a replaced refresh token was used again"
                  : "oauth connection ended: it replaced as many refresh tokens as a connection may",
              );
              await auditRevoke(request, refreshed.revoked, null);
              throw refreshed.error;
            }
            tokens = refreshed.tokens;
          } else if (grantType === undefined) {
            throw new OAuthError("invalid_request", "grant_type is required");
          } else {
            throw new OAuthError(
              "unsupported_grant_type",
              "Only authorization_code and refresh_token are supported",
            );
          }
          return reply
            .header("cache-control", "no-store")
            .header("pragma", "no-cache")
            .send(tokens);
        } catch (error) {
          if (error instanceof OAuthError) return sendOAuthError(reply, error);
          throw error;
        }
      },
      { bodyLimit: OAUTH_BODY_LIMIT },
    );

    addRoute(
      scope,
      ROUTES.oauthRevoke,
      async (request, reply) => {
        try {
          const form = formOf(request);
          const token = field(form, "token");
          if (token === undefined) throw new OAuthError("invalid_request", "token is required");
          const clientId = field(form, "client_id") ?? basicClientId(request);
          const revoked = await revokeConnectionToken(db, token, clientId);
          if (revoked !== null) {
            request.log.info(
              { tokenId: revoked.tokenId, userId: revoked.userId },
              "oauth connection revoked by its client",
            );
            await auditRevoke(request, revoked, {
              userId: revoked.userId,
              tokenId: revoked.tokenId,
              transport: "rest",
            });
          }
          // RFC 7009 §2.2: also for a token that is unknown or already revoked.
          return reply.code(200).header("cache-control", "no-store").send();
        } catch (error) {
          if (error instanceof OAuthError) return sendOAuthError(reply, error);
          throw error;
        }
      },
      { bodyLimit: OAUTH_BODY_LIMIT },
    );
  });
}
