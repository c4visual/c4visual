import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq, inArray, isNull, lte, ne, or, type SQL, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { apiTokens, oauthCodes, sessions, users } from "../db/schema.ts";
import { type AuthContext, authContextOf, effectiveRoles, loadAuthContext } from "./grants.ts";
import { LOCAL_ACCOUNT_PROVIDER } from "./local-accounts.ts";
import { LOCAL_PROVIDER } from "./local-admin.ts";

/**
 * Sessions and API tokens are looked up by this hash, so the database never holds a usable
 * token. SHA-256 suffices: the tokens are 256-bit random values, not passwords.
 */
export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export interface NewSession {
  readonly userId: string;
  readonly ttlHours: number;
  /** The ID token of an OIDC login, for RP-initiated logout. */
  readonly idToken?: string | null;
}

export async function createSession(
  db: Database,
  session: NewSession,
  now = new Date(),
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + session.ttlHours * 60 * 60 * 1000);
  await db.insert(sessions).values({
    tokenHash: hashToken(token),
    userId: session.userId,
    expiresAt,
    idToken: session.idToken ?? null,
  });
  return { token, expiresAt };
}

/**
 * The caller of an unexpired session, or `null`. `now` is a time or a clock (the access hook's
 * injected one); default: the system clock.
 */
export async function resolveSession(
  db: Database,
  token: string,
  now?: Date | (() => Date),
): Promise<AuthContext | null> {
  return resolveSessionHash(db, hashToken(token), now);
}

/** Internal exact-login lookup for work that waited after request authentication. Never a DTO. */
export async function resolveSessionHash(
  db: Database,
  sessionHash: string,
  now: Date | (() => Date) = () => new Date(),
): Promise<AuthContext | null> {
  if (!/^[0-9a-f]{64}$/.test(sessionHash)) return null;
  const clock = typeof now === "function" ? now : () => now;
  const [session] = await db
    .select({ userId: sessions.userId, expiresAt: sessions.expiresAt })
    .from(sessions)
    .where(eq(sessions.tokenHash, sessionHash));
  if (!session || !(session.expiresAt > clock())) return null;
  const auth = await loadAuthContext(db, session.userId, "session");
  // Role lookup waits on SQL too. A deleted/expired login must not return from that await.
  const [current] = await db
    .select({ expiresAt: sessions.expiresAt })
    .from(sessions)
    .where(and(eq(sessions.tokenHash, sessionHash), eq(sessions.userId, session.userId)));
  return current && current.expiresAt > clock() ? { ...auth, sessionHash } : null;
}

/**
 * {@link resolveSessionHash} for a caller that knows the login's user: its roles and its exact
 * login in one statement, so no logout or expiry can fall between the two reads, with the clock
 * read after the statement returns. `null` when the login is not `userId`'s or ended.
 */
export async function resolveUserSessionHash(
  db: Database,
  sessionHash: string,
  userId: string,
  now: () => Date,
): Promise<AuthContext | null> {
  if (!/^[0-9a-f]{64}$/.test(sessionHash)) return null;
  const roles = effectiveRoles(db, userId).as("effective_roles");
  const rows = await db
    .select({ expiresAt: sessions.expiresAt, role: roles.role, department: roles.department })
    .from(sessions)
    .leftJoin(roles, sql`true`)
    .where(and(eq(sessions.tokenHash, sessionHash), eq(sessions.userId, userId)));
  const [login] = rows;
  if (login === undefined || !(login.expiresAt > now())) return null;
  const grants = rows.flatMap(({ role, department }) =>
    role === null ? [] : [{ role, department }],
  );
  return { ...authContextOf(userId, grants, "session"), sessionHash };
}

/** Deletes a session; returns its user and OIDC ID token, or `null` if there was none. */
export async function deleteSession(
  db: Database,
  token: string,
): Promise<{ userId: string; idToken: string | null } | null> {
  const [deleted] = await db
    .delete(sessions)
    .where(eq(sessions.tokenHash, hashToken(token)))
    .returning({ userId: sessions.userId, idToken: sessions.idToken });
  return deleted ?? null;
}

/**
 * Ends every login session of one user in one statement (an admin offboarding a leaver):
 * how many were open, or `null` if there is no such user. Each cookie answers 401 from its next
 * request; the user's API tokens stay. Then it deletes the user's MCP authorization codes that
 * no connection is linked to yet (`deleteUnlinkedOAuthCodes`): a code issued by one of those
 * sessions would still give a new connection.
 * Sessions go first: an approval checks its session again after storing its code, so a code is
 * either deleted here or discarded by the approval. It also pauses the account's notification mails
 * (`users.mail_paused`, ADR-0036) until its next sign-in: a role from an IdP group mapping lives
 * on in the stored groups, and a mail needs neither a session nor a token.
 */
export async function endUserSessions(db: Database, userId: string): Promise<number | null> {
  const [user] = await db
    .update(users)
    .set({ mailPaused: true })
    .where(eq(users.id, userId))
    .returning({ id: users.id });
  if (user === undefined) return null;
  const ended = await db
    .delete(sessions)
    .where(eq(sessions.userId, userId))
    .returning({ userId: sessions.userId });
  await deleteUnlinkedOAuthCodes(db, userId);
  return ended.length;
}

/**
 * Deletes a user's MCP authorization codes (ADR-0034) that no connection is linked to: the
 * pending ones, which would still give a new connection, and ones whose redemption has not linked
 * its connection yet, so that redemption finds its code gone and ends the connection it made. A
 * code linked to its connection stays: presented again, it ends that connection (RFC 6749
 * §4.1.2), so it must outlive the sessions that issued it.
 */
export async function deleteUnlinkedOAuthCodes(db: Database, userId: string): Promise<void> {
  await db.delete(oauthCodes).where(and(eq(oauthCodes.userId, userId), isNull(oauthCodes.tokenId)));
}

export async function deleteExpiredSessions(db: Database, now = new Date()): Promise<void> {
  await db.delete(sessions).where(lte(sessions.expiresAt, now));
}

/** The sign-in methods configured now: the local admin's username and the normalized OIDC issuer. */
export interface ConfiguredProviders {
  /** `null`: the local admin is disabled. */
  readonly localAdmin: string | null;
  /** `null`: OIDC is disabled. */
  readonly oidcIssuer: string | null;
  /** Local accounts are on (`C4V_LOCAL_ACCOUNTS`, ADR-0038). Left out: off. */
  readonly localAccounts?: boolean;
}

/**
 * The users who can no longer sign in with the current configuration: local users other than the
 * configured admin (e.g. after `C4V_ADMIN_USERNAME` changed or the local admin was disabled),
 * local accounts while they are off (ADR-0038), and OIDC users of an issuer that is no longer
 * configured (or of any issuer when OIDC is disabled).
 */
function staleUserCondition(current: ConfiguredProviders): SQL | undefined {
  const local = eq(users.provider, LOCAL_PROVIDER);
  const staleLocal: SQL | undefined =
    current.localAdmin === null ? local : and(local, ne(users.subject, current.localAdmin));
  const account = eq(users.provider, LOCAL_ACCOUNT_PROVIDER);
  const staleAccount: SQL | undefined = current.localAccounts === true ? undefined : account;
  const external = and(
    ne(users.provider, LOCAL_PROVIDER),
    ne(users.provider, LOCAL_ACCOUNT_PROVIDER),
  );
  const staleExternal: SQL | undefined =
    current.oidcIssuer === null ? external : and(external, ne(users.provider, current.oidcIssuer));
  return or(staleLocal, staleAccount, staleExternal);
}

/**
 * Revokes the sessions of users who can no longer sign in with the current configuration (see
 * `staleUserCondition`). Runs at startup, next to `revokeStaleApiTokens`.
 */
export async function revokeStaleSessions(
  db: Database,
  current: ConfiguredProviders,
): Promise<void> {
  const stale = db.select({ id: users.id }).from(users).where(staleUserCondition(current));
  await db.delete(sessions).where(inArray(sessions.userId, stale));
}

/** An API token that `revokeStaleApiTokens` deleted: never the token or its hash. */
export interface RevokedApiToken {
  readonly id: string;
  readonly name: string;
  /** The owner's user id. */
  readonly userId: string;
  /** The owner's sign-in provider (`local` or an OIDC issuer) that is no longer configured. */
  readonly provider: string;
}

/**
 * Revokes the API tokens of users who can no longer sign in with the current configuration (see
 * `staleUserCondition`), so a removed sign-in provider leaves no token behind that its owner
 * could not revoke. Runs at startup, which logs one line
 * per returned token. Deleted, not suspended: a provider that comes back restores nothing, its
 * users create new tokens. Returned ordered by provider, owner, creation and id.
 */
export async function revokeStaleApiTokens(
  db: Database,
  current: ConfiguredProviders,
): Promise<RevokedApiToken[]> {
  const stale = await db
    .select({
      id: apiTokens.id,
      name: apiTokens.name,
      userId: apiTokens.userId,
      provider: users.provider,
    })
    .from(apiTokens)
    .innerJoin(users, eq(users.id, apiTokens.userId))
    .where(staleUserCondition(current))
    .orderBy(
      asc(users.provider),
      asc(apiTokens.userId),
      asc(apiTokens.createdAt),
      asc(apiTokens.id),
    );
  if (stale.length === 0) return [];
  const deleted = await db
    .delete(apiTokens)
    .where(
      inArray(
        apiTokens.id,
        stale.map((token) => token.id),
      ),
    )
    .returning({ id: apiTokens.id });
  const ids = new Set(deleted.map((token) => token.id));
  return stale.filter((token) => ids.has(token.id));
}
