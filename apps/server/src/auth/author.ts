import type { Signature } from "@c4visual/workspace";
import { eq } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { users } from "../db/schema.ts";

/** Characters git can't keep in an identity. */
const IDENT_UNSAFE = /[<>\n\r\0]/g;
/**
 * What current Git strips from both ends of an identity's name and email (ident.c, `crud`).
 */
const IDENT_CRUD_EDGES = /^[\0-\x20,:;<>"\\']+|[\0-\x20,:;<>"\\']+$/g;
// Older Git also strips periods, including adjacent punctuation newly exposed at an edge.
const LEGACY_IDENT_EDGES = /^[\0-\x20.,:;<>"\\']+|[\0-\x20.,:;<>"\\']+$/g;

/**
 * Prepare a name or email before writing or freezing it. Alternate the workspace's
 * Unicode trim with Git's edge trimming until the result is its own form.
 */
export function gitIdentText(value: string): string {
  let text = value.replace(IDENT_UNSAFE, "");
  for (let before = ""; before !== text; ) {
    before = text;
    text = text.trim().replace(IDENT_CRUD_EDGES, "");
  }
  return text;
}

/** Match the spelling written by either Git, including after an upgrade during recovery. */
export function matchesGitIdentity(
  frozen: Pick<Signature, "name" | "email">,
  recorded: Pick<Signature, "name" | "email">,
): boolean {
  const name = gitIdentText(frozen.name);
  const email = gitIdentText(frozen.email);
  return (
    (recorded.name === name && recorded.email === email) ||
    (recorded.name === name.replace(LEGACY_IDENT_EDGES, "") &&
      recorded.email === email.replace(LEGACY_IDENT_EDGES, ""))
  );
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
