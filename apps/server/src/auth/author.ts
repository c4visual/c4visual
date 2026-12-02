import type { Signature } from "@c4visual/workspace";
import { eq } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { users } from "../db/schema.ts";

/** Characters git can't keep in an identity. */
const IDENT_UNSAFE = /[<>\n\r\0]/g;
/**
 * What git strips from both ends of an identity's name and email (ident.c, `crud`): control
 * characters, space and `,:;<>"\'`. A trailing `.` stays.
 */
const IDENT_CRUD_EDGES = /^[\0-\x20,:;<>"\\']+|[\0-\x20,:;<>"\\']+$/g;

/**
 * The text a commit stores for an identity's name or email: the characters git can't keep
 * removed, then, until nothing changes, the workspace's trim (`toGitIdent`, Unicode white space)
 * and what git strips from both ends. A frozen signature compared with the commit it wrote (the
 * interview submission) must be in this form, or it never matches; the result is its own form.
 */
export function gitIdentText(value: string): string {
  let text = value.replace(IDENT_UNSAFE, "");
  for (let before = ""; before !== text; ) {
    before = text;
    text = text.trim().replace(IDENT_CRUD_EDGES, "");
  }
  return text;
}

/**
 * The commit author of a write: the authenticated user (overview §5, ADR-0021), `displayName`,
 * else the subject, in the form git stores (`gitIdentText`). Users without an email (the local
 * admin, IdPs without the claim) get `<user id>@users.c4visual.invalid`.
 */
export async function authorOf(db: Database, userId: string): Promise<Signature> {
  const [user] = await db
    .select({ displayName: users.displayName, email: users.email, subject: users.subject })
    .from(users)
    .where(eq(users.id, userId));
  const name = gitIdentText(user?.displayName ?? user?.subject ?? "");
  const email = gitIdentText(user?.email ?? "");
  return {
    name: name === "" ? `user ${userId}` : name,
    email: email === "" ? `${userId}@users.c4visual.invalid` : email,
  };
}
