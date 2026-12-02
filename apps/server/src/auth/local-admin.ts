import type { LocalAdminConfig } from "../config.ts";
import type { Database } from "../db/client.ts";
import { roleAssignments, users } from "../db/schema.ts";
import { DEFAULT_SCRYPT_PARAMS, hashPassword, safeEqual, verifyPassword } from "./password.ts";

/** `users.provider` of the local bootstrap admin. */
export const LOCAL_PROVIDER = "local";

export interface LocalAdmin {
  readonly username: string;
  /** Constant-time credential check: always runs scrypt, whether or not the username matches. */
  verify(username: string, password: string): Promise<boolean>;
}

/** The local bootstrap admin from the configuration, or `null` if it is disabled. */
export function createLocalAdmin(
  config: LocalAdminConfig | null,
  scryptParams = DEFAULT_SCRYPT_PARAMS,
): LocalAdmin | null {
  if (config === null) return null;
  // A plain password from the environment is hashed once, in memory, with a random salt.
  const hash =
    "passwordHash" in config
      ? Promise.resolve(config.passwordHash)
      : hashPassword(config.password, scryptParams);
  // Avoid an unhandled rejection before the first login; verify() still awaits (and throws).
  hash.catch(() => {});
  return {
    username: config.username,
    async verify(username, password) {
      const usernameMatches = safeEqual(username, config.username);
      const passwordMatches = await verifyPassword(password, await hash);
      return usernameMatches && passwordMatches;
    },
  };
}

/** Creates or updates the local admin's user row and admin grant; returns the user id. */
export async function upsertLocalAdmin(
  db: Database,
  username: string,
  now = new Date(),
): Promise<string> {
  const [user] = await db
    .insert(users)
    .values({
      provider: LOCAL_PROVIDER,
      subject: username,
      displayName: username,
      lastLoginAt: now,
    })
    .onConflictDoUpdate({
      target: [users.provider, users.subject],
      set: { lastLoginAt: now, mailPaused: false },
    })
    .returning({ id: users.id });
  if (!user) throw new Error("upsert of the local admin returned no row");
  await db
    .insert(roleAssignments)
    .values({ userId: user.id, role: "admin", department: null })
    .onConflictDoNothing();
  return user.id;
}
