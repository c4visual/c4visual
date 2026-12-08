// MCP sign-in with the company login (ADR-0034): C4visual is the OAuth 2.1 authorization server of
// its own MCP endpoint, in front of whatever sign-in the install has (OIDC or the local admin).
// MCP clients register themselves (RFC 7591), the user approves them on the consent page with a
// login session, and the client redeems the code with PKCE (S256) for an access token that only
// `/mcp` accepts and a refresh token that rotates. Each approval becomes one row in `api_tokens`
// (an "OAuth connection"), so the token pages list it and its owner and admins revoke it there.

import { createHash, randomBytes } from "node:crypto";
import { OAUTH_SCOPES, type OAuthRefusal, type OAuthScope } from "@c4visual/api-contract";
import {
  and,
  count,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  notInArray,
  or,
  sql,
} from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { apiTokens, oauthClients, oauthCodes, oauthRefreshHistory } from "../db/schema.ts";
import { type AuthContext, loadAuthContext } from "./grants.ts";
import type { Role } from "./roles.ts";
import { hashToken } from "./sessions.ts";

/** How long an access token is valid (`expires_in`). */
export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60;
/** How long a connection lasts from the approval; refreshes do not extend it. */
export const CONNECTION_TTL_DAYS = 90;
/** How long an authorization code can be redeemed. */
export const CODE_TTL_MS = 5 * 60 * 1000;
/** A registered client that was never approved is deleted after this. */
export const UNUSED_CLIENT_TTL_MS = 24 * 60 * 60 * 1000;
/**
 * A client without a connection is deleted this long after its last connection could have ended
 * ({@link CONNECTION_TTL_DAYS} after its last approval), so a client whose connection just ended
 * is still known when its user approves it again.
 */
export const IDLE_CLIENT_TTL_DAYS = 30;
/** Registrations that were never approved, at most; more answer 503 until some are pruned. */
export const MAX_UNUSED_CLIENTS = 1000;
/**
 * Replaced refresh tokens kept per connection (`oauth_refresh_history`), at most: a refresh beyond
 * them ends the connection, so a client refreshing in a loop cannot grow the table without bound.
 * A client that refreshes once an hour replaces about 2,160 in a connection's 90 days.
 */
export const MAX_SUPERSEDED_REFRESH_TOKENS = 4096;
export const MAX_REDIRECT_URIS = 10;
export const MAX_REDIRECT_URI_LENGTH = 2000;
export const MAX_CLIENT_NAME_LENGTH = 80;

/**
 * What each role may grant an MCP client (`OAUTH_SCOPES`: `commit` adds nothing on `/mcp`, where
 * every write is a proposal, ADR-0024): viewer `read`; keyuser and up `read` and `propose`.
 */
const ROLE_OAUTH_SCOPES: Readonly<Record<Role, readonly OAuthScope[]>> = {
  viewer: ["read"],
  keyuser: ["read", "propose"],
  expert: ["read", "propose"],
  admin: ["read", "propose"],
};

const DAY_MS = 24 * 60 * 60 * 1000;
const LAST_USED_RESOLUTION_MS = 60_000;
const ACCESS_TOKEN_PATTERN = /^c4va_[A-Za-z0-9_-]{43}$/;
const REFRESH_TOKEN_PATTERN = /^c4vr_[A-Za-z0-9_-]{43}$/;
const CODE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const CLIENT_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;
/** RFC 7636: 43 to 128 characters of the unreserved set. S256 gives 43. */
const CODE_CHALLENGE_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/;
const CODE_VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/;
/** Never accepted as a redirect URI scheme: they run code, show local data or are not a target. */
const FORBIDDEN_SCHEMES = new Set([
  "javascript:",
  "data:",
  "file:",
  "blob:",
  "about:",
  "vbscript:",
  "filesystem:",
  "ws:",
  "wss:",
  "ftp:",
]);

/**
 * An OAuth error answer (RFC 6749 §5.2, RFC 7591 §3.2.2, RFC 7009): its `error` code, a
 * description safe to show and the HTTP status.
 */
export class OAuthError extends Error {
  readonly error: string;
  readonly status: number;

  constructor(error: string, description: string, status = 400) {
    super(description);
    this.name = "OAuthError";
    this.error = error;
    this.status = status;
  }

  /** The JSON body of the answer. */
  get body(): { error: string; error_description: string } {
    return { error: this.error, error_description: this.message };
  }
}

function random(bytes: number): string {
  return randomBytes(bytes).toString("base64url");
}

/** `name` without control characters and surrounding blanks, at most the limit; `null` if empty. */
function cleanName(name: unknown): string | null {
  if (typeof name !== "string") return null;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: removing them is the point
  const cleaned = name.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim();
  return cleaned === "" ? null : cleaned.slice(0, MAX_CLIENT_NAME_LENGTH);
}

function isLoopbackHost(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

/**
 * Why `uri` cannot be a redirect URI, or `null` if it can (OAuth 2.1 §2.3.1, RFC 8252 for native
 * clients): an absolute URI without a fragment or user info; `https`, `http` on a loopback host
 * only, or a private-use scheme of a native app (`cursor://…`, `com.example.app:/…`), never a
 * scheme that runs code or shows local data.
 */
export function redirectUriProblem(uri: unknown): string | null {
  if (typeof uri !== "string" || uri === "") return "must be a non-empty string";
  if (uri.length > MAX_REDIRECT_URI_LENGTH) {
    return `must be at most ${MAX_REDIRECT_URI_LENGTH} characters`;
  }
  let url: URL;
  try {
    url = new URL(uri);
  } catch {
    return "must be an absolute URI";
  }
  if (url.hash !== "" || uri.includes("#")) return "must not have a fragment";
  if (url.username !== "" || url.password !== "") return "must not carry user info";
  if (url.protocol === "https:") return url.hostname === "" ? "must name a host" : null;
  if (url.protocol === "http:") {
    return isLoopbackHost(url.hostname) ? null : "http is allowed for loopback addresses only";
  }
  if (FORBIDDEN_SCHEMES.has(url.protocol)) return `the scheme ${url.protocol} is not allowed`;
  return null;
}

/**
 * Whether the authorization request's `redirect_uri` is one the client registered: the same text,
 * except that a loopback `http` URI may use another port (RFC 8252 §7.3: native apps pick a free
 * port when they start).
 */
export function redirectUriRegistered(registered: readonly string[], requested: string): boolean {
  if (registered.includes(requested)) return true;
  let url: URL;
  try {
    url = new URL(requested);
  } catch {
    return false;
  }
  if (url.protocol !== "http:" || !isLoopbackHost(url.hostname)) return false;
  return registered.some((candidate) => {
    let other: URL;
    try {
      other = new URL(candidate);
    } catch {
      return false;
    }
    return (
      other.protocol === "http:" &&
      other.hostname === url.hostname &&
      other.pathname === url.pathname &&
      other.search === url.search
    );
  });
}

/** Where the consent page says the code goes: the redirect URI's host, or its scheme. */
export function redirectTarget(uri: string): string {
  const url = new URL(uri);
  return url.host === "" ? url.protocol.replace(/:$/, "") : url.host;
}

/** A registered client as RFC 7591 §3.2.1 answers it. */
export interface ClientRegistration {
  readonly client_id: string;
  readonly client_id_issued_at: number;
  readonly client_name?: string;
  readonly redirect_uris: readonly string[];
  readonly grant_types: readonly string[];
  readonly response_types: readonly string[];
  readonly token_endpoint_auth_method: "none";
}

/**
 * Registers an MCP client (RFC 7591), always as a public client: whatever `token_endpoint_auth_method`
 * it asks for, it gets `none` and no secret (RFC 7591 lets the server replace a value). Refuses
 * redirect URIs {@link redirectUriProblem} rejects, more than {@link MAX_REDIRECT_URIS}, grant types
 * other than `authorization_code` and `refresh_token` and response types other than `code`.
 * Prunes stale clients first; refuses with 503 while {@link MAX_UNUSED_CLIENTS} were never approved.
 */
export async function registerClient(
  db: Database,
  metadata: unknown,
  now = new Date(),
): Promise<ClientRegistration> {
  if (typeof metadata !== "object" || metadata === null || Array.isArray(metadata)) {
    throw new OAuthError("invalid_client_metadata", "The body must be a JSON object");
  }
  const body = metadata as Record<string, unknown>;
  const uris = body.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0) {
    throw new OAuthError("invalid_redirect_uri", "redirect_uris must name at least one URI");
  }
  if (uris.length > MAX_REDIRECT_URIS) {
    throw new OAuthError(
      "invalid_redirect_uri",
      `redirect_uris may name at most ${MAX_REDIRECT_URIS} URIs`,
    );
  }
  for (const uri of uris) {
    const problem = redirectUriProblem(uri);
    if (problem !== null) {
      throw new OAuthError("invalid_redirect_uri", `Redirect URI ${problem}`);
    }
  }
  const grantTypes = body.grant_types ?? ["authorization_code"];
  if (
    !Array.isArray(grantTypes) ||
    !grantTypes.every((type) => type === "authorization_code" || type === "refresh_token")
  ) {
    throw new OAuthError(
      "invalid_client_metadata",
      "grant_types may name authorization_code and refresh_token only",
    );
  }
  const responseTypes = body.response_types ?? ["code"];
  if (!Array.isArray(responseTypes) || !responseTypes.every((type) => type === "code")) {
    throw new OAuthError("invalid_client_metadata", "response_types may name code only");
  }

  await pruneOAuth(db, now);
  const [unused] = await db
    .select({ count: count() })
    .from(oauthClients)
    .where(isNull(oauthClients.lastAuthorizedAt));
  if ((unused?.count ?? 0) >= MAX_UNUSED_CLIENTS) {
    throw new OAuthError(
      "temporarily_unavailable",
      "Too many client registrations; try again later",
      503,
    );
  }

  const id = random(16);
  const name = cleanName(body.client_name);
  const redirectUris = [...new Set(uris as string[])];
  await db.insert(oauthClients).values({ id, name, redirectUris, createdAt: now });
  return {
    client_id: id,
    client_id_issued_at: Math.floor(now.getTime() / 1000),
    ...(name === null ? {} : { client_name: name }),
    redirect_uris: redirectUris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  };
}

/** A registered client, as the authorization request needs it. */
export interface OAuthClient {
  readonly id: string;
  readonly name: string | null;
  readonly redirectUris: readonly string[];
}

/** The client with `clientId`, or `null`. */
export async function findClient(db: Database, clientId: unknown): Promise<OAuthClient | null> {
  if (typeof clientId !== "string" || !CLIENT_ID_PATTERN.test(clientId)) return null;
  const [client] = await db
    .select({
      id: oauthClients.id,
      name: oauthClients.name,
      redirectUris: oauthClients.redirectUris,
    })
    .from(oauthClients)
    .where(eq(oauthClients.id, clientId));
  return client ?? null;
}

/** The parameters of an authorization request (`/oauth/authorize`), as strings or absent. */
export interface AuthorizationParams {
  readonly response_type?: string | undefined;
  readonly client_id?: string | undefined;
  readonly redirect_uri?: string | undefined;
  readonly code_challenge?: string | undefined;
  readonly code_challenge_method?: string | undefined;
  readonly state?: string | undefined;
  readonly scope?: string | undefined;
  readonly resource?: string | undefined;
}

/**
 * What an authorization request comes to: the consent page for a valid one, or `invalid` with
 * the reason the consent page shows as an error. An invalid request is never redirected to the
 * client: clients register anonymously, so a redirect before a signed-in user's allow or
 * deny would send anyone's browser to any registered URL (RFC 9700 §4.11.2: the server may tell
 * the user instead of redirecting).
 */
export type AuthorizationCheck =
  | {
      readonly kind: "consent";
      readonly client: OAuthClient;
      readonly redirectUri: string;
      readonly codeChallenge: string;
      /** What the client asked for, of {@link OAUTH_SCOPES}; `read` if it named none of them. */
      readonly requested: readonly OAuthScope[];
    }
  | { readonly kind: "invalid"; readonly reason: Exclude<OAuthRefusal, "invalid_scope"> };

/**
 * The scopes of `scope` (space-separated) that C4visual knows, in {@link OAUTH_SCOPES} order;
 * `read` if it names none of them. Unknown scopes (`offline_access`, `openid`) are ignored: the
 * token endpoint answers what was granted (RFC 6749 §3.3).
 */
export function requestedScopes(scope: string | undefined): OAuthScope[] {
  const words = new Set((scope ?? "").split(" ").filter((word) => word !== ""));
  const known = OAUTH_SCOPES.filter((name) => words.has(name));
  return known.length === 0 ? ["read"] : known;
}

/** The requested scopes the user's role allows; empty for a user without a role. */
export function grantableScopes(requested: readonly OAuthScope[], role: Role | null): OAuthScope[] {
  if (role === null) return [];
  const allowed = ROLE_OAUTH_SCOPES[role];
  return requested.filter((scope) => allowed.includes(scope));
}

/**
 * The resource identifiers (RFC 8707) of this server, as {@link resourceMatches} takes them: the
 * MCP endpoint (`<issuer>/mcp`, what the path-aware protected resource metadata names) and the
 * server itself (`<issuer>`, what the metadata at the well-known root names). Tokens for either
 * are accepted on `/mcp` only.
 */
export interface OAuthServer {
  readonly issuer: string;
  /** `<issuer>/mcp`. */
  readonly resource: string;
}

const SLASH = 0x2f;

/**
 * Whether `resource` (RFC 8707), when given, names this server or its MCP endpoint, trailing
 * slashes aside. The slashes are trimmed by a loop: the value is the request's own, and its time
 * stays linear in its length.
 */
function resourceMatches(resource: string | undefined, server: OAuthServer): boolean {
  if (resource === undefined || resource === "") return true;
  let end = resource.length;
  while (end > 0 && resource.charCodeAt(end - 1) === SLASH) end -= 1;
  const named = resource.slice(0, end);
  return named === server.resource || named === server.issuer;
}

/** The client's redirect URI with the authorization response's parameters (RFC 9207's `iss` too). */
export function redirectWith(
  redirectUri: string,
  parameters: Readonly<Record<string, string | undefined>>,
  issuer: string,
): string {
  const url = new URL(redirectUri);
  for (const [name, value] of Object.entries(parameters)) {
    if (value !== undefined) url.searchParams.set(name, value);
  }
  url.searchParams.set("iss", issuer);
  return url.href;
}

/**
 * Checks an authorization request (OAuth 2.1 §4.1.1): a known client and one of its redirect
 * URIs, `response_type=code`, a PKCE `code_challenge` with `code_challenge_method=S256` and a
 * `resource` that names the MCP endpoint; anything else is `invalid` with its reason.
 */
export async function checkAuthorization(
  db: Database,
  params: AuthorizationParams,
  server: OAuthServer,
): Promise<AuthorizationCheck> {
  const client = await findClient(db, params.client_id);
  if (client === null) return { kind: "invalid", reason: "invalid_client" };
  const redirectUri = params.redirect_uri;
  if (
    redirectUri === undefined ||
    redirectUriProblem(redirectUri) !== null ||
    !redirectUriRegistered(client.redirectUris, redirectUri)
  ) {
    return { kind: "invalid", reason: "invalid_redirect_uri" };
  }
  if (params.response_type !== "code") {
    return { kind: "invalid", reason: "unsupported_response_type" };
  }
  if (
    params.code_challenge === undefined ||
    !CODE_CHALLENGE_PATTERN.test(params.code_challenge) ||
    params.code_challenge_method !== "S256"
  ) {
    return { kind: "invalid", reason: "invalid_request" };
  }
  if (!resourceMatches(params.resource, server))
    return { kind: "invalid", reason: "invalid_target" };
  return {
    kind: "consent",
    client,
    redirectUri,
    codeChallenge: params.code_challenge,
    requested: requestedScopes(params.scope),
  };
}

/**
 * Stores an authorization code for an approved request and returns it; marks the client as used
 * first, so the prune that runs here never deletes the client being approved. `null` when the
 * client is gone by now (pruned or deleted since the request was checked). The code is
 * redeemable once, for {@link CODE_TTL_MS}.
 */
export async function issueCode(
  db: Database,
  grant: {
    readonly clientId: string;
    readonly userId: string;
    readonly redirectUri: string;
    readonly codeChallenge: string;
    readonly scopes: readonly OAuthScope[];
  },
  now = new Date(),
): Promise<string | null> {
  const [client] = await db
    .update(oauthClients)
    .set({ lastAuthorizedAt: now })
    .where(eq(oauthClients.id, grant.clientId))
    .returning({ id: oauthClients.id });
  if (client === undefined) return null;
  await pruneOAuth(db, now);
  const code = random(32);
  await db.insert(oauthCodes).values({
    codeHash: hashToken(code),
    clientId: grant.clientId,
    userId: grant.userId,
    redirectUri: grant.redirectUri,
    codeChallenge: grant.codeChallenge,
    scopes: [...grant.scopes],
    createdAt: now,
    expiresAt: new Date(now.getTime() + CODE_TTL_MS),
  });
  return code;
}

/**
 * Deletes an authorization code {@link issueCode} just stored: the approving login ended before
 * the code was answered, so nothing it issued stays redeemable.
 */
export async function discardCode(db: Database, code: string): Promise<void> {
  await db.delete(oauthCodes).where(eq(oauthCodes.codeHash, hashToken(code)));
}

/** A token endpoint answer (RFC 6749 §5.1). */
export interface TokenResponse {
  readonly access_token: string;
  readonly token_type: "Bearer";
  readonly expires_in: number;
  readonly refresh_token: string;
  readonly scope: string;
}

/** An OAuth connection the token endpoint created or ended: for the audit log. */
export interface ConnectionEvent {
  readonly tokenId: string;
  readonly userId: string;
  readonly name: string;
  readonly scopes: readonly OAuthScope[];
  readonly expiresAt: Date;
}

function newTokens(now: Date) {
  const accessToken = `c4va_${random(32)}`;
  const refreshToken = `c4vr_${random(32)}`;
  return {
    accessToken,
    refreshToken,
    accessExpiresAt: new Date(now.getTime() + ACCESS_TOKEN_TTL_SECONDS * 1000),
  };
}

function tokenResponse(
  tokens: ReturnType<typeof newTokens>,
  scopes: readonly string[],
  now: Date,
  connectionEnds: Date,
): TokenResponse {
  // An access token never outlives its connection.
  const seconds = Math.min(
    ACCESS_TOKEN_TTL_SECONDS,
    Math.floor((connectionEnds.getTime() - now.getTime()) / 1000),
  );
  return {
    access_token: tokens.accessToken,
    token_type: "Bearer",
    expires_in: Math.max(seconds, 1),
    refresh_token: tokens.refreshToken,
    scope: scopes.join(" "),
  };
}

/** The connection's name in the token lists: the client's own name plus "(OAuth)". */
export function connectionName(clientName: string | null): string {
  return `${clientName ?? "MCP"} (OAuth)`;
}

function scopesOf(stored: readonly string[]): OAuthScope[] {
  return OAUTH_SCOPES.filter((scope) => stored.includes(scope));
}

/** Base64url SHA-256 of the verifier: the S256 challenge (RFC 7636 §4.2). */
function s256(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

/**
 * Redeems an authorization code (grant type `authorization_code`): once, within its lifetime, by
 * the client it was issued to, with the same redirect URI and the PKCE verifier of its challenge.
 * Creates the connection (replacing an earlier one of the same user and client) and answers its
 * first tokens. A code redeemed a second time ends the connection the first redemption created
 * (RFC 6749 §4.1.2), which `revoked` reports.
 */
export async function redeemCode(
  db: Database,
  request: {
    readonly code: string | undefined;
    readonly clientId: string | undefined;
    readonly redirectUri: string | undefined;
    readonly codeVerifier: string | undefined;
    readonly resource: string | undefined;
  },
  server: OAuthServer,
  now = new Date(),
): Promise<
  | {
      readonly tokens: TokenResponse;
      readonly created: ConnectionEvent;
      readonly replaced: readonly ConnectionEvent[];
    }
  | { readonly revoked: ConnectionEvent; readonly error: OAuthError }
> {
  const invalidGrant = (description: string) => new OAuthError("invalid_grant", description);
  if (request.clientId === undefined) {
    throw new OAuthError("invalid_request", "client_id is required");
  }
  if (request.code === undefined || !CODE_PATTERN.test(request.code)) {
    throw invalidGrant("Unknown or expired authorization code");
  }
  if (request.codeVerifier === undefined || !CODE_VERIFIER_PATTERN.test(request.codeVerifier)) {
    throw new OAuthError("invalid_request", "A PKCE code_verifier is required");
  }
  if (!resourceMatches(request.resource, server)) {
    throw new OAuthError("invalid_target", `resource must be ${server.resource}`);
  }
  const codeHash = hashToken(request.code);
  const [code] = await db
    .update(oauthCodes)
    .set({ usedAt: now })
    .where(
      and(
        eq(oauthCodes.codeHash, codeHash),
        isNull(oauthCodes.usedAt),
        gt(oauthCodes.expiresAt, now),
      ),
    )
    .returning();
  if (code === undefined) {
    // A second redemption: whoever redeemed it first may not be the client (RFC 6749 §10.5).
    const [used] = await db
      .select({ tokenId: oauthCodes.tokenId })
      .from(oauthCodes)
      .where(eq(oauthCodes.codeHash, codeHash));
    const error = invalidGrant("Unknown, expired or already used authorization code");
    if (!used?.tokenId) throw error;
    const [revoked] = await db.delete(apiTokens).where(eq(apiTokens.id, used.tokenId)).returning({
      tokenId: apiTokens.id,
      userId: apiTokens.userId,
      name: apiTokens.name,
      scopes: apiTokens.scopes,
      expiresAt: apiTokens.expiresAt,
    });
    if (revoked === undefined) throw error;
    return {
      revoked: {
        ...revoked,
        scopes: scopesOf(revoked.scopes),
        expiresAt: revoked.expiresAt ?? now,
      },
      error,
    };
  }
  if (code.clientId !== request.clientId)
    throw invalidGrant("The code was issued to another client");
  if (code.redirectUri !== request.redirectUri) {
    throw invalidGrant("redirect_uri differs from the authorization request");
  }
  if (s256(request.codeVerifier) !== code.codeChallenge) {
    throw invalidGrant("The PKCE code_verifier does not match the code_challenge");
  }

  const [client] = await db
    .select({ name: oauthClients.name })
    .from(oauthClients)
    .where(eq(oauthClients.id, code.clientId));
  const scopes = scopesOf(code.scopes);
  const tokens = newTokens(now);
  const expiresAt = new Date(now.getTime() + CONNECTION_TTL_DAYS * DAY_MS);
  const name = connectionName(client?.name ?? null);
  // One transaction, the code's row first: an offboarding that deletes the code
  // (`deleteUnlinkedOAuthCodes`, ahead of its token revoke) either came first, and nothing here
  // changes (the existing connection stays), or waits for this to commit and then finds the code
  // linked to the new connection, which the revoke that follows it ends.
  const connected = await db.transaction(async (tx) => {
    // Before that, one exchange at a time per user and client (a transaction-scoped advisory
    // lock): two codes of the same approval redeemed at once lock different code rows, and with
    // no connection yet neither would see the other's; the second now replaces the first's.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${connectionLockKey(code.userId, code.clientId)}, 0))`,
    );
    const [held] = await tx
      .select({ codeHash: oauthCodes.codeHash })
      .from(oauthCodes)
      .where(and(eq(oauthCodes.codeHash, codeHash), isNull(oauthCodes.tokenId)))
      .for("update");
    if (held === undefined) return null;
    // One connection per user and client: approving the client again replaces the earlier one.
    const replaced = await tx
      .delete(apiTokens)
      .where(and(eq(apiTokens.userId, code.userId), eq(apiTokens.oauthClientId, code.clientId)))
      .returning({
        tokenId: apiTokens.id,
        userId: apiTokens.userId,
        name: apiTokens.name,
        scopes: apiTokens.scopes,
        expiresAt: apiTokens.expiresAt,
      });
    const [row] = await tx
      .insert(apiTokens)
      .values({
        userId: code.userId,
        name,
        tokenHash: hashToken(tokens.accessToken),
        scopes,
        createdAt: now,
        expiresAt,
        oauthClientId: code.clientId,
        accessExpiresAt: tokens.accessExpiresAt,
        refreshTokenHash: hashToken(tokens.refreshToken),
      })
      .returning({ id: apiTokens.id });
    if (!row) throw new Error("insert returned no OAuth connection");
    await tx.update(oauthCodes).set({ tokenId: row.id }).where(eq(oauthCodes.codeHash, codeHash));
    return { row, replaced };
  });
  // The code was deleted after it was redeemed above: the user's sessions ended or their tokens
  // were revoked meanwhile. No connection was made or replaced.
  if (connected === null) throw invalidGrant("Unknown, expired or already used authorization code");
  const { row, replaced } = connected;
  return {
    tokens: tokenResponse(tokens, scopes, now, expiresAt),
    created: { tokenId: row.id, userId: code.userId, name, scopes, expiresAt },
    replaced: replaced.map((event) => ({
      ...event,
      scopes: scopesOf(event.scopes),
      expiresAt: event.expiresAt ?? expiresAt,
    })),
  };
}

/**
 * The key of the advisory lock (`hashtextextended(key, 0)`) that a code exchange holds for its
 * transaction: one exchange at a time per user and client.
 */
export function connectionLockKey(userId: string, clientId: string): string {
  return `oauth-connection:${userId}:${clientId}`;
}

/**
 * Refreshes a connection (grant type `refresh_token`): the client's current refresh token gets a
 * new access token and a new refresh token, and the old refresh token stops working (rotation,
 * OAuth 2.1 §4.3.1). The connection keeps its scopes and its end. A replaced refresh token
 * presented again, however many refreshes ago it was replaced, means it was copied: the
 * connection ends (`revoked`, reason `replay`). A connection that already replaced
 * {@link MAX_SUPERSEDED_REFRESH_TOKENS} refresh tokens ends on its next refresh (reason `limit`).
 */
export async function refreshConnection(
  db: Database,
  request: {
    readonly refreshToken: string | undefined;
    readonly clientId: string | undefined;
    readonly resource: string | undefined;
  },
  server: OAuthServer,
  now = new Date(),
): Promise<
  | { readonly tokens: TokenResponse }
  | {
      readonly revoked: ConnectionEvent;
      readonly reason: "replay" | "limit";
      readonly error: OAuthError;
    }
> {
  const { clientId } = request;
  if (clientId === undefined) {
    throw new OAuthError("invalid_request", "client_id is required");
  }
  if (!resourceMatches(request.resource, server)) {
    throw new OAuthError("invalid_target", `resource must be ${server.resource}`);
  }
  const invalid = new OAuthError("invalid_grant", "Unknown, expired or revoked refresh token");
  if (request.refreshToken === undefined || !REFRESH_TOKEN_PATTERN.test(request.refreshToken)) {
    throw invalid;
  }
  const presented = hashToken(request.refreshToken);
  const tokens = newTokens(now);
  const event = {
    tokenId: apiTokens.id,
    userId: apiTokens.userId,
    name: apiTokens.name,
    scopes: apiTokens.scopes,
    expiresAt: apiTokens.expiresAt,
  };
  // One transaction: the rotation holds the connection's row lock until the replaced token is in
  // the history, so refreshes of one connection count and insert one after the other.
  const rotated = await db.transaction(async (tx) => {
    const [row] = await tx
      .update(apiTokens)
      .set({
        tokenHash: hashToken(tokens.accessToken),
        accessExpiresAt: tokens.accessExpiresAt,
        refreshTokenHash: hashToken(tokens.refreshToken),
        previousRefreshTokenHash: presented,
      })
      .where(
        and(
          eq(apiTokens.refreshTokenHash, presented),
          eq(apiTokens.oauthClientId, clientId),
          gt(apiTokens.expiresAt, now),
        ),
      )
      .returning(event);
    if (row === undefined) return null;
    const [kept] = await tx
      .select({ count: count() })
      .from(oauthRefreshHistory)
      .where(eq(oauthRefreshHistory.tokenId, row.tokenId));
    if ((kept?.count ?? 0) >= MAX_SUPERSEDED_REFRESH_TOKENS) {
      await tx.delete(apiTokens).where(eq(apiTokens.id, row.tokenId));
      return { row, full: true };
    }
    await tx
      .insert(oauthRefreshHistory)
      .values({ refreshTokenHash: presented, tokenId: row.tokenId, createdAt: now });
    return { row, full: false };
  });
  if (rotated !== null) {
    const { row } = rotated;
    if (rotated.full) {
      return {
        revoked: { ...row, scopes: scopesOf(row.scopes), expiresAt: row.expiresAt ?? now },
        reason: "limit",
        error: invalid,
      };
    }
    return {
      tokens: tokenResponse(tokens, scopesOf(row.scopes), now, row.expiresAt ?? now),
    };
  }
  const [replayed] = await db
    .delete(apiTokens)
    .where(and(isNotNull(apiTokens.oauthClientId), supersededBy(presented)))
    .returning(event);
  if (replayed === undefined) throw invalid;
  return {
    revoked: {
      ...replayed,
      scopes: scopesOf(replayed.scopes),
      expiresAt: replayed.expiresAt ?? now,
    },
    reason: "replay",
    error: invalid,
  };
}

/**
 * The connections that replaced the refresh token of `hash`: in the history, or in
 * `previous_refresh_token_hash` for a connection last refreshed before the history existed.
 */
function supersededBy(hash: string) {
  return or(
    eq(apiTokens.previousRefreshTokenHash, hash),
    inArray(
      apiTokens.id,
      sql`(select ${oauthRefreshHistory.tokenId} from ${oauthRefreshHistory} where ${oauthRefreshHistory.refreshTokenHash} = ${hash})`,
    ),
  );
}

/**
 * Revokes the connection of an access or refresh token (RFC 7009) of `clientId`: the whole
 * connection ends, also for a refresh token the connection has replaced. `null` when no
 * connection of that client has the token (the endpoint answers 200 anyway, RFC 7009 §2.2).
 */
export async function revokeConnectionToken(
  db: Database,
  token: string | undefined,
  clientId: string | undefined,
): Promise<ConnectionEvent | null> {
  if (token === undefined || clientId === undefined) return null;
  if (!ACCESS_TOKEN_PATTERN.test(token) && !REFRESH_TOKEN_PATTERN.test(token)) return null;
  const hash = hashToken(token);
  const [deleted] = await db
    .delete(apiTokens)
    .where(
      and(
        eq(apiTokens.oauthClientId, clientId),
        or(eq(apiTokens.tokenHash, hash), eq(apiTokens.refreshTokenHash, hash), supersededBy(hash)),
      ),
    )
    .returning({
      tokenId: apiTokens.id,
      userId: apiTokens.userId,
      name: apiTokens.name,
      scopes: apiTokens.scopes,
      expiresAt: apiTokens.expiresAt,
    });
  if (deleted === undefined) return null;
  return {
    ...deleted,
    scopes: scopesOf(deleted.scopes),
    expiresAt: deleted.expiresAt ?? new Date(),
  };
}

/**
 * The owner of an unexpired OAuth access token, with their current grants (resolved now, as for
 * an API token), the connection's scopes and its id; `null` otherwise. Only `/mcp` calls this: the
 * token's audience is the MCP endpoint (RFC 8707), every other route refuses it.
 */
export async function resolveOAuthAccessToken(
  db: Database,
  token: string,
  now = new Date(),
): Promise<AuthContext | null> {
  if (!ACCESS_TOKEN_PATTERN.test(token)) return null;
  const [found] = await db
    .select({ id: apiTokens.id, userId: apiTokens.userId, scopes: apiTokens.scopes })
    .from(apiTokens)
    .where(
      and(
        eq(apiTokens.tokenHash, hashToken(token)),
        isNotNull(apiTokens.oauthClientId),
        gt(apiTokens.accessExpiresAt, now),
        gt(apiTokens.expiresAt, now),
      ),
    );
  if (!found) return null;
  await db
    .update(apiTokens)
    .set({ lastUsedAt: now })
    .where(
      and(
        eq(apiTokens.id, found.id),
        or(
          isNull(apiTokens.lastUsedAt),
          lt(apiTokens.lastUsedAt, new Date(now.getTime() - LAST_USED_RESOLUTION_MS)),
        ),
      ),
    );
  return {
    ...(await loadAuthContext(db, found.userId, "token")),
    tokenId: found.id,
    scopes: scopesOf(found.scopes),
  };
}

/** Whether `token` has the form of an OAuth access token (`c4va_…`). */
export function isOAuthAccessToken(token: string): boolean {
  return ACCESS_TOKEN_PATTERN.test(token);
}

/**
 * Deletes what no longer counts: expired codes, ended connections, clients never approved within
 * {@link UNUSED_CLIENT_TTL_MS} and clients without a connection {@link IDLE_CLIENT_TTL_DAYS} after
 * their last connection could have ended ({@link CONNECTION_TTL_DAYS} plus
 * {@link IDLE_CLIENT_TTL_DAYS} after their last approval). Runs on every registration and
 * approval.
 */
export async function pruneOAuth(db: Database, now = new Date()): Promise<void> {
  await db.delete(oauthCodes).where(lte(oauthCodes.expiresAt, now));
  await db
    .delete(apiTokens)
    .where(and(isNotNull(apiTokens.oauthClientId), lte(apiTokens.expiresAt, now)));
  const connected = db
    .select({ id: apiTokens.oauthClientId })
    .from(apiTokens)
    .where(isNotNull(apiTokens.oauthClientId));
  await db
    .delete(oauthClients)
    .where(
      and(
        notInArray(oauthClients.id, connected),
        or(
          and(
            isNull(oauthClients.lastAuthorizedAt),
            lte(oauthClients.createdAt, new Date(now.getTime() - UNUSED_CLIENT_TTL_MS)),
          ),
          lte(
            oauthClients.lastAuthorizedAt,
            new Date(now.getTime() - (CONNECTION_TTL_DAYS + IDLE_CLIENT_TTL_DAYS) * DAY_MS),
          ),
        ),
      ),
    );
}
