import type { Database } from "../db/client.ts";
import { users } from "../db/schema.ts";
import type { OidcIdentity } from "./oidc.ts";

/**
 * Creates or updates the user of an OIDC login, identified by issuer + subject. Name and email
 * are refreshed from the claims; the groups replace those of the previous login, so a user
 * removed from an IdP group loses its mapped role at the next login. A sign-in also lifts the
 * pause of the notification mails that an admin's "end sessions" set (`users.mail_paused`,
 * ADR-0036). Returns the user id.
 */
export async function upsertOidcUser(
  db: Database,
  identity: OidcIdentity,
  now = new Date(),
): Promise<string> {
  const profile = {
    displayName: identity.displayName,
    email: identity.email,
    groups: [...identity.groups],
    lastLoginAt: now,
    mailPaused: false,
  };
  const [user] = await db
    .insert(users)
    .values({ provider: identity.issuer, subject: identity.subject, ...profile })
    .onConflictDoUpdate({ target: [users.provider, users.subject], set: profile })
    .returning({ id: users.id });
  if (!user) throw new Error("upsert of an OIDC user returned no row");
  return user.id;
}
