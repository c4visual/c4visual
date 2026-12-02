import { randomInt } from "node:crypto";
import { normalizeLocalUsername, type UserRole } from "@c4visual/api-contract";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { localAccounts, roleAssignments, users } from "../db/schema.ts";
import type { LocalAdmin } from "./local-admin.ts";
import {
  DEFAULT_SCRYPT_PARAMS,
  hashPassword,
  type ScryptParams,
  safeEqual,
  verifyPassword,
} from "./password.ts";
import { ROLES } from "./roles.ts";

// Local accounts (ADR-0038): people an admin creates in the app, for an install without a company
// login. A `users` row of provider `local-account` plus its credential in `local_accounts`. Roles
// and department scope are the direct role assignments of any user: no authorization path knows
// local accounts (invariant 8).

/** `users.provider` of a local account. Never an OIDC issuer (those are URLs) and not `local`. */
export const LOCAL_ACCOUNT_PROVIDER = "local-account";

/** Letters and digits that are not mistaken for each other when read aloud or typed (no l, o, 0, 1, i). */
const ONE_TIME_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const ONE_TIME_GROUPS = 4;
const ONE_TIME_GROUP_LENGTH = 5;

/**
 * A one-time password: four groups of five characters (`k7mfq-x2wpd-9hrtc-b4nzs`), about 99 bits
 * from the system's random source. The person replaces it at the first sign-in.
 */
export function generateOneTimePassword(): string {
  const groups: string[] = [];
  for (let group = 0; group < ONE_TIME_GROUPS; group += 1) {
    let text = "";
    for (let index = 0; index < ONE_TIME_GROUP_LENGTH; index += 1) {
      text += ONE_TIME_ALPHABET[randomInt(ONE_TIME_ALPHABET.length)];
    }
    groups.push(text);
  }
  return groups.join("-");
}

/** What a user name and password check found. */
export type LoginOutcome =
  /** The bootstrap admin of the environment. */
  | { readonly kind: "admin" }
  /** An enabled local account, with the hash the password matched (the compare-and-swap of a change). */
  | {
      readonly kind: "account";
      readonly userId: string;
      readonly username: string;
      readonly passwordHash: string;
      readonly mustChangePassword: boolean;
    }
  /** Unknown user, wrong password, a disabled account, or local accounts off. */
  | { readonly kind: "refused" };

/**
 * One place checks a user name and password (ADR-0038): the bootstrap admin first, else a local
 * account. After initialization each verification runs scrypt once, using the admin's hash, an
 * account's stored hash (also when disabled), or a stand-in hash for an unknown name or accounts
 * switched off. With both local methods off, verification refuses without scrypt. These are KDF
 * counts, not a guarantee of equal request timings. New-password hashing goes through here too,
 * so the shared gate bounds password work after startup.
 */
export interface Credentials {
  verify(username: string, password: string): Promise<LoginOutcome>;
  /** Checks the local account's password (one scrypt run while a local method is enabled). */
  verifyAccount(userId: string, password: string): Promise<LoginOutcome>;
  hash(password: string): Promise<string>;
}

export interface CredentialsOptions {
  readonly db: Database;
  readonly localAdmin: LocalAdmin | null;
  /** Local accounts are on (`LocalAccountsConfig.enabled`). */
  readonly localAccounts: boolean;
  readonly scryptParams?: ScryptParams;
}

interface AccountRow {
  readonly userId: string;
  readonly username: string;
  readonly passwordHash: string;
  readonly mustChangePassword: boolean;
  readonly disabledAt: Date | null;
}

const accountColumns = {
  userId: users.id,
  username: users.subject,
  passwordHash: localAccounts.passwordHash,
  mustChangePassword: localAccounts.mustChangePassword,
  disabledAt: localAccounts.disabledAt,
};

/**
 * Prepares the stand-in hash before credentials can serve attempts. The app awaits this
 * at startup, outside the request gate; initialization failure stops construction. No hash is
 * prepared when neither managed accounts nor the bootstrap admin can sign in.
 */
export async function createCredentials(options: CredentialsOptions): Promise<Credentials> {
  const { db, localAdmin } = options;
  const params = options.scryptParams ?? DEFAULT_SCRYPT_PARAMS;
  const standIn =
    options.localAccounts || localAdmin !== null
      ? await hashPassword(generateOneTimePassword(), params)
      : undefined;

  async function check(account: AccountRow | undefined, password: string): Promise<LoginOutcome> {
    if (standIn === undefined) return { kind: "refused" };
    const usable = options.localAccounts && account !== undefined;
    const matches = await verifyPassword(password, usable ? account.passwordHash : standIn);
    if (!usable || !matches || account.disabledAt !== null) return { kind: "refused" };
    return {
      kind: "account",
      userId: account.userId,
      username: account.username,
      passwordHash: account.passwordHash,
      mustChangePassword: account.mustChangePassword,
    };
  }

  return {
    async verify(username, password) {
      // Every name gets the lookup, the admin's too; active local methods add one verification KDF.
      const [account] = await db
        .select(accountColumns)
        .from(localAccounts)
        .innerJoin(users, eq(users.id, localAccounts.userId))
        .where(
          and(
            eq(users.provider, LOCAL_ACCOUNT_PROVIDER),
            eq(users.subject, normalizeLocalUsername(username)),
          ),
        );
      if (localAdmin !== null && safeEqual(username, localAdmin.username)) {
        return (await localAdmin.verify(username, password))
          ? { kind: "admin" }
          : { kind: "refused" };
      }
      return check(account, password);
    },
    async verifyAccount(userId, password) {
      const [account] = await db
        .select(accountColumns)
        .from(localAccounts)
        .innerJoin(users, eq(users.id, localAccounts.userId))
        .where(and(eq(users.provider, LOCAL_ACCOUNT_PROVIDER), eq(users.id, userId)));
      return check(account, password);
    },
    hash: (password) => hashPassword(password, params),
  };
}

/** A local account as the admins' page lists it: never the hash. */
export interface LocalAccountInfo {
  readonly id: string;
  readonly username: string;
  readonly displayName: string | null;
  readonly email: string | null;
  readonly roles: ReadonlyArray<{ readonly role: UserRole; readonly department: string | null }>;
  readonly createdAt: Date;
  readonly lastLoginAt: Date | null;
  readonly disabled: boolean;
  readonly mustChangePassword: boolean;
}

const infoColumns = {
  id: users.id,
  username: users.subject,
  displayName: users.displayName,
  email: users.email,
  createdAt: users.createdAt,
  lastLoginAt: users.lastLoginAt,
  disabledAt: localAccounts.disabledAt,
  mustChangePassword: localAccounts.mustChangePassword,
};

const isAccount = eq(users.provider, LOCAL_ACCOUNT_PROVIDER);

async function withRoles(
  db: Database,
  rows: ReadonlyArray<{
    readonly id: string;
    readonly username: string;
    readonly displayName: string | null;
    readonly email: string | null;
    readonly createdAt: Date;
    readonly lastLoginAt: Date | null;
    readonly disabledAt: Date | null;
    readonly mustChangePassword: boolean;
  }>,
): Promise<LocalAccountInfo[]> {
  const roles =
    rows.length === 0
      ? []
      : await db
          .select({
            userId: roleAssignments.userId,
            role: roleAssignments.role,
            department: roleAssignments.department,
          })
          .from(roleAssignments)
          .where(
            inArray(
              roleAssignments.userId,
              rows.map((row) => row.id),
            ),
          )
          .orderBy(sql`${roleAssignments.department} asc nulls first`);
  // By role (viewer to admin), then department (none first).
  const ranked = [...roles].sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role));
  return rows.map(({ disabledAt, ...row }) => ({
    ...row,
    disabled: disabledAt !== null,
    roles: ranked
      .filter((role) => role.userId === row.id)
      .map(({ role, department }) => ({ role, department })),
  }));
}

/** Every local account with its direct roles, by user name. */
export async function listLocalAccounts(db: Database): Promise<LocalAccountInfo[]> {
  const rows = await db
    .select(infoColumns)
    .from(localAccounts)
    .innerJoin(users, eq(users.id, localAccounts.userId))
    .where(isAccount)
    .orderBy(asc(users.subject));
  return withRoles(db, rows);
}

/** One local account, or `null`: no such user, or not a local account. */
export async function findLocalAccount(db: Database, id: string): Promise<LocalAccountInfo | null> {
  const rows = await db
    .select(infoColumns)
    .from(localAccounts)
    .innerJoin(users, eq(users.id, localAccounts.userId))
    .where(and(isAccount, eq(users.id, id)));
  const [account] = await withRoles(db, rows);
  return account ?? null;
}

/** Whether `userId` is a local account (the session's `localAccount`). */
export async function isLocalAccount(db: Database, userId: string): Promise<boolean> {
  const [user] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(isAccount, eq(users.id, userId)));
  return user !== undefined;
}

export interface NewLocalAccount {
  readonly username: string;
  readonly displayName: string;
  readonly email: string | null;
  readonly role: UserRole;
  readonly department: string | null;
  /** The hash of the one-time password (or, with `mustChangePassword` false, the password). */
  readonly passwordHash: string;
  /**
   * `false`: the password is ready to use, no one-time password to replace. Only the quick start's
   * logins (src/quickstart/, ADR-0038 amendment of 2026-11-27); an admin's "Konto anlegen" always
   * gives a one-time password. Default `true`.
   */
  readonly mustChangePassword?: boolean;
}

/**
 * Creates the user, its credential (a one-time password unless `mustChangePassword` is false) and
 * its first direct role in one transaction: the new account's id and the role assignment's, or
 * `null` when the user name is taken.
 */
export async function createLocalAccount(
  db: Database,
  account: NewLocalAccount,
  now = new Date(),
): Promise<{ readonly id: string; readonly assignmentId: string } | null> {
  return db.transaction(async (tx) => {
    const [user] = await tx
      .insert(users)
      .values({
        provider: LOCAL_ACCOUNT_PROVIDER,
        subject: account.username,
        displayName: account.displayName,
        email: account.email,
        createdAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: users.id });
    if (user === undefined) return null;
    await tx.insert(localAccounts).values({
      userId: user.id,
      passwordHash: account.passwordHash,
      mustChangePassword: account.mustChangePassword ?? true,
      passwordChangedAt: now,
    });
    const [assignment] = await tx
      .insert(roleAssignments)
      .values({ userId: user.id, role: account.role, department: account.department })
      .returning({ id: roleAssignments.id });
    if (assignment === undefined) throw new Error("insert of a role assignment returned no row");
    return { id: user.id, assignmentId: assignment.id };
  });
}

/** Stores a new one-time password (an admin's reset); `false`: no such account. */
export async function setOneTimePassword(
  db: Database,
  userId: string,
  passwordHash: string,
  now = new Date(),
): Promise<boolean> {
  const updated = await db
    .update(localAccounts)
    .set({ passwordHash, mustChangePassword: true, passwordChangedAt: now })
    .where(eq(localAccounts.userId, userId))
    .returning({ userId: localAccounts.userId });
  return updated.length > 0;
}

/**
 * Replaces the password the person just proved (`currentHash`) by their own choice; `false` when
 * the stored hash is another by now (a reset or a second change won the race): nothing changed.
 */
export async function replacePassword(
  db: Database,
  userId: string,
  currentHash: string,
  passwordHash: string,
  now = new Date(),
): Promise<boolean> {
  const updated = await db
    .update(localAccounts)
    .set({ passwordHash, mustChangePassword: false, passwordChangedAt: now })
    .where(
      and(
        eq(localAccounts.userId, userId),
        eq(localAccounts.passwordHash, currentHash),
        isNull(localAccounts.disabledAt),
      ),
    )
    .returning({ userId: localAccounts.userId });
  return updated.length > 0;
}

/**
 * Disables (`now`) or enables (`null`) an account; `changed` is false when it was in that state
 * already. `null`: no such account.
 */
export async function setLocalAccountDisabled(
  db: Database,
  userId: string,
  disabledAt: Date | null,
): Promise<{ readonly changed: boolean } | null> {
  const [current] = await db
    .select({ disabledAt: localAccounts.disabledAt })
    .from(localAccounts)
    .where(eq(localAccounts.userId, userId));
  if (current === undefined) return null;
  if ((current.disabledAt === null) === (disabledAt === null)) return { changed: false };
  await db.update(localAccounts).set({ disabledAt }).where(eq(localAccounts.userId, userId));
  return { changed: true };
}

/**
 * Deletes only a local account that never signed in. The user lock serializes its sign-in update
 * and FK-backed role inserts; DELETE RETURNING captures only assignments actually removed here.
 * SQL-only transaction: failed deletion rolls back role removal; audit happens after commit.
 */
export async function deleteUnusedLocalAccount(
  db: Database,
  userId: string,
): Promise<
  | {
      readonly kind: "deleted";
      readonly roles: readonly Pick<
        typeof roleAssignments.$inferSelect,
        "id" | "userId" | "role" | "department"
      >[];
    }
  | { readonly kind: "signed-in" }
  | { readonly kind: "missing" }
> {
  return db.transaction(async (tx) => {
    const [account] = await tx
      .select({ id: users.id, lastLoginAt: users.lastLoginAt })
      .from(users)
      .where(and(isAccount, eq(users.id, userId)))
      .for("update");
    if (account === undefined) return { kind: "missing" };
    if (account.lastLoginAt !== null) return { kind: "signed-in" };
    const roles = await tx
      .delete(roleAssignments)
      .where(eq(roleAssignments.userId, userId))
      .returning({
        id: roleAssignments.id,
        userId: roleAssignments.userId,
        role: roleAssignments.role,
        department: roleAssignments.department,
      });
    const deleted = await tx
      .delete(users)
      .where(and(isAccount, eq(users.id, userId), isNull(users.lastLoginAt)))
      .returning({ id: users.id });
    if (deleted.length !== 1) throw new Error("Locked unused local account was not deleted");
    return { kind: "deleted", roles };
  });
}

/**
 * Signs a local account in: runs `start` (the new session's insert) in one transaction, but only
 * while the account still has `passwordHash`, the hash the password was checked against, and is
 * enabled; `null` when it changed since that check, and nothing is written. The check takes a
 * while (scrypt), and "Deaktivieren", "Passwort zurücksetzen" and a password change may come in
 * meanwhile. Each of them updates the account's row before it ends the person's sessions, and this
 * holds that row (`FOR SHARE`) until the session is in: such a change either waits and then ends
 * this session too, or came first, and the sign-in finds the row changed.
 *
 * It also records the sign-in, which like every sign-in ends the pause of the person's
 * notification mails (`users.mail_paused`, ADR-0036) that `endUserSessions` set: a password
 * reset, "Deaktivieren", or an admin's "Sitzungen beenden".
 */
export async function signInLocalAccount<T>(
  db: Database,
  account: { readonly userId: string; readonly passwordHash: string },
  now: Date,
  start: (tx: Database) => Promise<T>,
): Promise<T | null> {
  return db.transaction(async (tx) => {
    // The user's row first, as `deleteUnusedLocalAccount` locks it: one order of locks.
    await tx
      .select({ id: users.id })
      .from(users)
      .where(and(isAccount, eq(users.id, account.userId)))
      .for("update");
    const [held] = await tx
      .select({ userId: localAccounts.userId })
      .from(localAccounts)
      .where(
        and(
          eq(localAccounts.userId, account.userId),
          eq(localAccounts.passwordHash, account.passwordHash),
          isNull(localAccounts.disabledAt),
        ),
      )
      .for("share");
    if (held === undefined) return null;
    await tx
      .update(users)
      .set({ lastLoginAt: now, mailPaused: false })
      .where(eq(users.id, account.userId));
    return start(tx);
  });
}
