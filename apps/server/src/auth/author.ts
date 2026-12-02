import type { Signature } from "@c4visual/workspace";
import { eq } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { users } from "../db/schema.ts";

/** Characters git can't keep in an identity. */
const IDENT_UNSAFE = /[<>\n\r\0]/g;

/**
 * The commit author of a write: the authenticated user (overview §5, ADR-0021), `displayName`,
 * else the subject. Users without an email (the local admin, IdPs without the claim) get
 * `<user id>@users.c4visual.invalid`.
 */
export async function authorOf(db: Database, userId: string): Promise<Signature> {
  const [user] = await db
    .select({ displayName: users.displayName, email: users.email, subject: users.subject })
    .from(users)
    .where(eq(users.id, userId));
  const name = (user?.displayName ?? user?.subject ?? "").replace(IDENT_UNSAFE, "").trim();
  const email = (user?.email ?? "").replace(IDENT_UNSAFE, "").trim();
  return {
    name: name === "" ? `user ${userId}` : name,
    email: email === "" ? `${userId}@users.c4visual.invalid` : email,
  };
}
