import { and, eq, isNull, sql } from "drizzle-orm";
import { union } from "drizzle-orm/pg-core";
import type { Database } from "../db/client.ts";
import { localAccounts, roleAssignments, roleMappings, users } from "../db/schema.ts";

// Whether a department has somebody who approves its documents (ADR-0051 §4). The one answer wherever Experts step
// in for a department that has nobody.

/**
 * The departments (ids) with at least one KeyUser: an account that holds the role for the department, assigned directly or through
 * a mapped group of its last sign-in, and that is still here. An account counts as gone once an admin ended its sessions
 * (`users.mail_paused`, until its next sign-in) or disabled it: the groups of a company login are only those of the last
 * sign-in, so the role alone does not say that somebody left. One query.
 */
export async function departmentsWithKeyUser(db: Database): Promise<ReadonlySet<string>> {
  const direct = db
    .select({ userId: roleAssignments.userId, department: roleAssignments.department })
    .from(roleAssignments)
    .where(eq(roleAssignments.role, "keyuser"));
  const mapped = db
    .select({ userId: users.id, department: roleMappings.department })
    .from(roleMappings)
    .innerJoin(users, sql`${roleMappings.idpGroup} = any(${users.groups})`)
    .where(eq(roleMappings.role, "keyuser"));
  const held = union(direct, mapped).as("held");
  const rows = await db
    .selectDistinct({ department: held.department })
    .from(held)
    .innerJoin(users, eq(users.id, held.userId))
    .leftJoin(localAccounts, eq(localAccounts.userId, users.id))
    .where(and(eq(users.mailPaused, false), isNull(localAccounts.disabledAt)));
  return new Set(rows.flatMap(({ department }) => department ?? []));
}

/** Whether the department `id` has a KeyUser ({@link departmentsWithKeyUser}). */
export async function hasKeyUser(db: Database, id: string): Promise<boolean> {
  return (await departmentsWithKeyUser(db)).has(id);
}
