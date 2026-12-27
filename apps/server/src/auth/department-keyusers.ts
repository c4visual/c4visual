import { and, eq, isNull, sql } from "drizzle-orm";
import { union } from "drizzle-orm/pg-core";
import type { Database } from "../db/client.ts";
import { localAccounts, roleAssignments, roleMappings, users } from "../db/schema.ts";

// Whether a department has somebody who approves its documents (ADR-0051 §4). The one answer wherever Experts step
// in for a department that has nobody.

/** The KeyUsers (user ids) of each department (id) that has any. */
export type DepartmentKeyUsers = ReadonlyMap<string, ReadonlySet<string>>;

/**
 * The KeyUsers of every department: an account that holds the role for the department, assigned directly or through
 * a mapped group of its last sign-in, and that is still here. An account counts as gone once an admin ended its sessions
 * (`users.mail_paused`, until its next sign-in) or disabled it: the groups of a company login are only those of the last
 * sign-in, so the role alone does not say that somebody left. One query.
 */
export async function departmentKeyUsers(db: Database): Promise<DepartmentKeyUsers> {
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
    .selectDistinct({ department: held.department, userId: held.userId })
    .from(held)
    .innerJoin(users, eq(users.id, held.userId))
    .leftJoin(localAccounts, eq(localAccounts.userId, users.id))
    .where(and(eq(users.mailPaused, false), isNull(localAccounts.disabledAt)));
  const departments = new Map<string, Set<string>>();
  for (const { department, userId } of rows) {
    if (department === null) continue;
    departments.set(department, (departments.get(department) ?? new Set()).add(userId));
  }
  return departments;
}

/** The departments (ids) with at least one KeyUser ({@link departmentKeyUsers}). */
export async function departmentsWithKeyUser(db: Database): Promise<ReadonlySet<string>> {
  return new Set((await departmentKeyUsers(db)).keys());
}

/**
 * Whether the department has a KeyUser other than the author of a proposal (#573). It decides who is asked, never who may: the only
 * KeyUser of a department may approve their own text (ADR-0051), but asking them alone would give nobody else a look at it.
 */
export function hasOtherKeyUser(
  keyUsers: DepartmentKeyUsers,
  department: string,
  author: string,
): boolean {
  return [...(keyUsers.get(department) ?? [])].some((userId) => userId !== author);
}

/** Whether the department `id` has a KeyUser ({@link departmentsWithKeyUser}). */
export async function hasKeyUser(db: Database, id: string): Promise<boolean> {
  return (await departmentsWithKeyUser(db)).has(id);
}
