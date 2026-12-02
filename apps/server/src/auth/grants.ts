import { eq, sql } from "drizzle-orm";
import { union } from "drizzle-orm/pg-core";
import type { Database } from "../db/client.ts";
import { roleAssignments, roleMappings, users } from "../db/schema.ts";
import { type Grant, TOKEN_SCOPES, type TokenScope } from "./permissions.ts";
import { highestRole, type Role } from "./roles.ts";

/** Who is calling, resolved on every request that requires a role. */
export interface AuthContext {
  readonly userId: string;
  /** The highest effective role; `null` if the user has none (logged in, but no access). */
  readonly role: Role | null;
  /** Departments of the user's effective `keyuser` grants, sorted. */
  readonly departments: readonly string[];
  /** How the caller authenticated: a login session (cookie) or an API token (Bearer). */
  readonly via: "session" | "token";
  /** The API token's id (`via: "token"`), for the audit; `null` for a session. */
  readonly tokenId: string | null;
  /** Internal login identity for disclosure/write-time fencing; never a public DTO or log field. */
  readonly sessionHash?: string;
  /**
   * What the caller may do at most (ADR-0024): a session has every scope, a token the scopes it
   * was created with. The role still decides on top (effective rights = grants ∩ scopes).
   */
  readonly scopes: readonly TokenScope[];
  /**
   * Transport-bound grants (ADR-0021, interview invitations), loaded by access control on
   * `grantAware` routes only. Absent: none.
   */
  readonly grants?: readonly Grant[];
  /**
   * The shared visitor of a public demo (ADR-0037), set by access control: its scopes are `read`
   * alone and only the routes of `visitorMayCall` admit it. Absent for everyone else.
   */
  readonly visitor?: true;
}

/**
 * The user's effective role and keyuser departments: the union of their direct grants
 * (`role_assignments`) and the role mappings of the IdP groups from their last login. Resolved
 * on every request, so a changed or deleted mapping applies at once, also to open sessions and
 * API tokens. Every scope and no token id, as for a session: `resolveApiToken` narrows both.
 */
export async function loadAuthContext(
  db: Database,
  userId: string,
  via: AuthContext["via"],
): Promise<AuthContext> {
  return authContextOf(userId, await effectiveRoles(db, userId), via);
}

/** The query of {@link loadAuthContext}: one row per role grant. Also a subquery (`.as()`). */
export function effectiveRoles(db: Database, userId: string) {
  const direct = db
    .select({ role: roleAssignments.role, department: roleAssignments.department })
    .from(roleAssignments)
    .where(eq(roleAssignments.userId, userId));
  const mapped = db
    .select({ role: roleMappings.role, department: roleMappings.department })
    .from(roleMappings)
    .innerJoin(users, sql`${roleMappings.idpGroup} = any(${users.groups})`)
    .where(eq(users.id, userId));
  return union(direct, mapped);
}

/** What {@link loadAuthContext} makes of the rows of {@link effectiveRoles}. */
export function authContextOf(
  userId: string,
  grants: ReadonlyArray<{ readonly role: Role; readonly department: string | null }>,
  via: AuthContext["via"],
): AuthContext {
  const departments = new Set(
    grants.flatMap((grant) =>
      grant.role === "keyuser" && grant.department ? [grant.department] : [],
    ),
  );
  return {
    userId,
    role: highestRole(grants.map((grant) => grant.role)),
    departments: [...departments].sort(),
    via,
    tokenId: null,
    scopes: TOKEN_SCOPES,
  };
}
