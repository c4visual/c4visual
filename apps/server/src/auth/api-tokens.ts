import { randomBytes } from "node:crypto";
import { and, asc, eq, gt, isNull, lt, or } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { apiTokens, users } from "../db/schema.ts";
import { type AuthContext, loadAuthContext } from "./grants.ts";
import { TOKEN_SCOPES, type TokenScope } from "./permissions.ts";
import { deleteUnlinkedOAuthCodes, hashToken } from "./sessions.ts";

/** Recognizable prefix (secret scanners, logs): `c4v_` + 32 random bytes in base64url. */
const TOKEN_PATTERN = /^c4v_[A-Za-z0-9_-]{43}$/;
/** `last_used_at` is updated at most this often per token, not on every request. */
const LAST_USED_RESOLUTION_MS = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** An API token as listed: never the token itself. */
export interface ApiTokenInfo {
  readonly id: string;
  readonly name: string;
  /** What the token may do (ADR-0024), in `TOKEN_SCOPES` order; fixed at creation. */
  readonly scopes: readonly TokenScope[];
  readonly createdAt: Date;
  readonly expiresAt: Date | null;
  readonly lastUsedAt: Date | null;
}

const infoColumns = {
  id: apiTokens.id,
  name: apiTokens.name,
  scopes: apiTokens.scopes,
  createdAt: apiTokens.createdAt,
  expiresAt: apiTokens.expiresAt,
  lastUsedAt: apiTokens.lastUsedAt,
};

/**
 * Stored scopes as `TokenScope`s, once each, in `TOKEN_SCOPES` order. The column's check
 * constraint admits only known scopes; anything else would be dropped here (fail closed).
 */
function scopesOf(stored: readonly string[]): TokenScope[] {
  return TOKEN_SCOPES.filter((scope) => stored.includes(scope));
}

function infoOf(row: Omit<ApiTokenInfo, "scopes"> & { readonly scopes: readonly string[] }) {
  return { ...row, scopes: scopesOf(row.scopes) };
}

/**
 * Creates a token with the given scopes (non-empty; stored once each, in `TOKEN_SCOPES` order);
 * the plain token is returned only here, the database keeps its hash. The caller checks the
 * scopes against the owner's role.
 */
export async function createApiToken(
  db: Database,
  request: {
    readonly userId: string;
    readonly name: string;
    readonly expiresInDays: number;
    readonly scopes: readonly TokenScope[];
  },
  now = new Date(),
): Promise<{ token: string; info: ApiTokenInfo }> {
  const scopes = scopesOf(request.scopes);
  if (scopes.length === 0) throw new Error("an API token needs at least one scope");
  const token = `c4v_${randomBytes(32).toString("base64url")}`;
  const [row] = await db
    .insert(apiTokens)
    .values({
      userId: request.userId,
      name: request.name,
      tokenHash: hashToken(token),
      scopes,
      createdAt: now,
      expiresAt: new Date(now.getTime() + request.expiresInDays * DAY_MS),
    })
    .returning(infoColumns);
  if (!row) throw new Error("insert returned no API token");
  return { token, info: infoOf(row) };
}

/** The user's own tokens, oldest first. */
export async function listApiTokens(db: Database, userId: string): Promise<ApiTokenInfo[]> {
  const rows = await db
    .select(infoColumns)
    .from(apiTokens)
    .where(eq(apiTokens.userId, userId))
    .orderBy(asc(apiTokens.createdAt), asc(apiTokens.id));
  return rows.map(infoOf);
}

/** A token `revokeApiToken` or `revokeAnyApiToken` deleted: its owner and name, for the audit. */
export interface RevokedToken {
  readonly ownerId: string;
  readonly name: string;
}

/** Deletes one of the user's tokens; `null` if the user has no token with that id. */
export async function revokeApiToken(
  db: Database,
  userId: string,
  id: string,
): Promise<RevokedToken | null> {
  const [deleted] = await db
    .delete(apiTokens)
    .where(and(eq(apiTokens.id, id), eq(apiTokens.userId, userId)))
    .returning({ ownerId: apiTokens.userId, name: apiTokens.name });
  return deleted ?? null;
}

/** An API token in the admins' overview: {@link ApiTokenInfo} plus its owner. */
export interface AdminApiTokenInfo extends ApiTokenInfo {
  readonly owner: {
    readonly id: string;
    readonly displayName: string | null;
    readonly email: string | null;
    readonly lastLoginAt: Date | null;
  };
}

/** Every user's tokens with their owners, oldest first; expired ones too. For admins. */
export async function listAllApiTokens(db: Database): Promise<AdminApiTokenInfo[]> {
  const rows = await db
    .select({
      ...infoColumns,
      ownerId: users.id,
      displayName: users.displayName,
      email: users.email,
      lastLoginAt: users.lastLoginAt,
    })
    .from(apiTokens)
    .innerJoin(users, eq(users.id, apiTokens.userId))
    .orderBy(asc(apiTokens.createdAt), asc(apiTokens.id));
  return rows.map(({ ownerId, displayName, email, lastLoginAt, ...info }) => ({
    ...infoOf(info),
    owner: { id: ownerId, displayName, email, lastLoginAt },
  }));
}

/**
 * Deletes any user's token (an admin's revoke); its owner and name, or `null` if no token has
 * that id. The token answers 401 from its next request on.
 */
export async function revokeAnyApiToken(db: Database, id: string): Promise<RevokedToken | null> {
  const [deleted] = await db
    .delete(apiTokens)
    .where(eq(apiTokens.id, id))
    .returning({ ownerId: apiTokens.userId, name: apiTokens.name });
  return deleted ?? null;
}

/** A token `revokeUserApiTokens` deleted: its id and name, for the audit. */
export interface RevokedUserToken {
  readonly id: string;
  readonly name: string;
}

/**
 * Deletes every token of one user in one statement (an admin offboarding a leaver): the
 * deleted tokens by id, or `null` if there is no such user. Each answers 401 from its next request.
 * The user's MCP authorization codes that no connection is linked to yet (ADR-0034,
 * `deleteUnlinkedOAuthCodes`) go first: each would still give a new connection, and a redemption
 * that raced this delete finds its code gone and ends its connection.
 */
export async function revokeUserApiTokens(
  db: Database,
  userId: string,
): Promise<RevokedUserToken[] | null> {
  const [user] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId));
  if (user === undefined) return null;
  await deleteUnlinkedOAuthCodes(db, userId);
  const deleted = await db
    .delete(apiTokens)
    .where(eq(apiTokens.userId, userId))
    .returning({ id: apiTokens.id, name: apiTokens.name });
  return deleted.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Days an expired token stays listed before {@link pruneExpiredApiTokens} deletes it: long
 * enough for its owner and the admins to see it expired, short enough that `api_tokens` and the
 * admins' overview do not fill up with dead tokens. Fixed, documented in docs/operate/install.md.
 */
export const EXPIRED_TOKEN_RETENTION_DAYS = 90;

/**
 * Deletes every token that expired more than {@link EXPIRED_TOKEN_RETENTION_DAYS} days before
 * `now`, and the expired OAuth connections (ADR-0034) that `pruneOAuth` has not removed yet (it
 * drops them at the next MCP registration or approval); how many it deleted. A token without an
 * expiry stays. Not audited: an expired token cuts off no client, and its creation is in the log.
 */
export async function pruneExpiredApiTokens(db: Database, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - EXPIRED_TOKEN_RETENTION_DAYS * DAY_MS);
  const deleted = await db
    .delete(apiTokens)
    .where(lt(apiTokens.expiresAt, cutoff))
    .returning({ id: apiTokens.id });
  return deleted.length;
}

/**
 * The owner of an unexpired API token, with their current grants (resolved now, so a dropped
 * role applies at once), the token's scopes and its id; `null` otherwise.
 */
export async function resolveApiToken(
  db: Database,
  token: string,
  now = new Date(),
): Promise<AuthContext | null> {
  if (!TOKEN_PATTERN.test(token)) return null;
  const [found] = await db
    .select({ id: apiTokens.id, userId: apiTokens.userId, scopes: apiTokens.scopes })
    .from(apiTokens)
    .where(
      and(
        eq(apiTokens.tokenHash, hashToken(token)),
        // OAuth connections (ADR-0034) are no API tokens: only `/mcp` takes their access tokens.
        isNull(apiTokens.oauthClientId),
        or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, now)),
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
