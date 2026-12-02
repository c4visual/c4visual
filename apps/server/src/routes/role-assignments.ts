import { ROUTES as API } from "@c4visual/api-contract";
import { and, asc, count, eq, gt, inArray, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireAuth, transportOf } from "../auth/access.ts";
import { LOCAL_PROVIDER } from "../auth/local-admin.ts";
import { PUBLIC_DEMO_PROVIDER } from "../auth/public-demo.ts";
import { endUserSessions } from "../auth/sessions.ts";
import type { Database } from "../db/client.ts";
import { roleAssignments, roleMappings, sessions, users } from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import { type RecordAudit, type RoleAssignmentEvent, recordAuditSafely } from "../write/audit.ts";
import { addContractRoute } from "./descriptors.ts";

const uuid = z.uuid();

const userColumns = {
  id: users.id,
  displayName: users.displayName,
  email: users.email,
  lastLoginAt: users.lastLoginAt,
  local: sql<boolean>`${users.provider} = ${LOCAL_PROVIDER}`,
  visitor: sql<boolean>`${users.provider} = ${PUBLIC_DEMO_PROVIDER}`,
};

type UserRow = {
  readonly id: string;
  readonly displayName: string | null;
  readonly email: string | null;
  readonly lastLoginAt: Date | null;
  readonly local: boolean;
  readonly visitor: boolean;
};

/**
 * A user as the contract lists it (`AdminUser`): the date as ISO text, `visitor` only for the
 * public demo's visitor.
 */
function userOut(row: UserRow) {
  const { visitor, ...user } = row;
  return {
    ...user,
    lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
    ...(visitor ? { visitor: true as const } : {}),
  };
}

const assignmentColumns = {
  id: roleAssignments.id,
  userId: roleAssignments.userId,
  role: roleAssignments.role,
  department: roleAssignments.department,
  createdAt: roleAssignments.createdAt,
};

type AssignmentRow = {
  readonly id: string;
  readonly role: (typeof roleAssignments.$inferSelect)["role"];
  readonly department: string | null;
  readonly createdAt: Date;
};

/** An assignment as the contract lists it (`RoleAssignment`): with its user, dates as ISO text. */
function assignmentOut(row: AssignmentRow, user: UserRow) {
  return {
    id: row.id,
    user: userOut(user),
    role: row.role,
    department: row.department,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Admin-only direct role assignments (ADR-0008): a role given to one user, whatever their
 * IdP groups say, a KeyUser assignment with its department (the contract's
 * `CreateRoleAssignmentRequest` checks that rule). Changes apply at the user's next request, also
 * on their API tokens. Every create and delete calls the audit port (`role-assignment-create`,
 * `role-assignment-delete`) with the assignment; a failed record is logged at error and the change
 * stands. The local admin's own admin assignment comes back at its next sign-in
 * (`upsertLocalAdmin`). The other offboarding step of this page: an admin ends every login
 * session of one user (`/api/v1/admin/users/:id/sessions`), one `sessions-end` event with
 * the count. The person-centred access view reads what these lists lack: the IdP groups of
 * the person's last sign-in, the role mappings matching them and their open sessions
 * (`/api/v1/admin/users/:id/access`).
 */
export function registerRoleAssignmentRoutes(
  app: FastifyInstance,
  deps: {
    readonly db: Database;
    readonly recordAudit: RecordAudit;
    /** The clock that decides which sessions are still open (`userAccess`). */
    readonly now?: () => Date;
  },
) {
  const { db, recordAudit } = deps;
  const now = deps.now ?? (() => new Date());

  async function audit(
    request: FastifyRequest,
    type: RoleAssignmentEvent["type"],
    assignment: { readonly id: string; readonly userId: string } & Pick<
      RoleAssignmentEvent,
      "role" | "department"
    >,
  ) {
    const auth = requireAuth(request);
    await recordAuditSafely(
      recordAudit,
      {
        type,
        actor: { userId: auth.userId, tokenId: auth.tokenId, transport: transportOf(request) },
        assignmentId: assignment.id,
        userId: assignment.userId,
        role: assignment.role,
        department: assignment.department,
      },
      request.log,
      { assignmentId: assignment.id },
    );
  }

  addContractRoute(app, API.listRoleAssignments, async () => {
    const [rows, known] = await Promise.all([
      db
        .select({ ...assignmentColumns, user: userColumns })
        .from(roleAssignments)
        .innerJoin(users, eq(users.id, roleAssignments.userId))
        .orderBy(
          asc(roleAssignments.userId),
          asc(roleAssignments.role),
          sql`${roleAssignments.department} asc nulls first`,
        ),
      db.select(userColumns).from(users).orderBy(asc(users.createdAt), asc(users.id)),
    ]);
    return {
      assignments: rows.map((row) => assignmentOut(row, row.user)),
      users: known.map(userOut),
    };
  });

  addContractRoute(app, API.createRoleAssignment, async ({ body }, request) => {
    const { userId, role, department } = body;
    const [user] = await db.select(userColumns).from(users).where(eq(users.id, userId));
    if (user === undefined) throw new ApiProblem("not_found", "No such user");
    const [assignment] = await db
      .insert(roleAssignments)
      .values({ userId, role, department: department ?? null })
      .onConflictDoNothing()
      .returning(assignmentColumns);
    if (!assignment) throw new ApiProblem("conflict", "This assignment exists already");
    request.log.info({ assignmentId: assignment.id, userId }, "role assignment created");
    await audit(request, "role-assignment-create", assignment);
    return assignmentOut(assignment, user);
  });

  addContractRoute(app, API.deleteRoleAssignment, async ({ params }, request) => {
    // Ids are UUIDs; any other text names no assignment.
    const deleted = uuid.safeParse(params.id).success
      ? await db
          .delete(roleAssignments)
          .where(eq(roleAssignments.id, params.id))
          .returning(assignmentColumns)
      : [];
    const [assignment] = deleted;
    if (assignment === undefined) throw new ApiProblem("not_found", "No such role assignment");
    request.log.info(
      { assignmentId: params.id, userId: assignment.userId },
      "role assignment deleted",
    );
    await audit(request, "role-assignment-delete", assignment);
    return undefined;
  });

  addContractRoute(app, API.endUserSessions, async ({ params }, request) => {
    // Ids are UUIDs; any other text names no user.
    const ended = uuid.safeParse(params.id).success ? await endUserSessions(db, params.id) : null;
    if (ended === null) throw new ApiProblem("not_found", "No such user");
    request.log.info({ userId: params.id, ended }, "all sessions of a user ended by an admin");
    const auth = requireAuth(request);
    await recordAuditSafely(
      recordAudit,
      {
        type: "sessions-end",
        actor: { userId: auth.userId, tokenId: auth.tokenId, transport: transportOf(request) },
        userId: params.id,
        count: ended,
      },
      request.log,
      { userId: params.id },
    );
    return { ended };
  });

  addContractRoute(app, API.userAccess, async ({ params }) => {
    // Ids are UUIDs; any other text names no user.
    if (!uuid.safeParse(params.id).success) throw new ApiProblem("not_found", "No such user");
    const [user] = await db
      .select({ ...userColumns, groups: users.groups })
      .from(users)
      .where(eq(users.id, params.id));
    if (user === undefined) throw new ApiProblem("not_found", "No such user");
    const { groups, ...person } = user;
    const [mapped, [open]] = await Promise.all([
      groups.length === 0
        ? []
        : db
            .select({
              id: roleMappings.id,
              group: roleMappings.idpGroup,
              role: roleMappings.role,
              department: roleMappings.department,
              createdAt: roleMappings.createdAt,
            })
            .from(roleMappings)
            // Matched exactly (case-sensitive), as `effectiveRoles` matches them.
            .where(inArray(roleMappings.idpGroup, groups))
            .orderBy(
              asc(roleMappings.idpGroup),
              asc(roleMappings.role),
              sql`${roleMappings.department} asc nulls first`,
            ),
      db
        .select({ open: count() })
        .from(sessions)
        .where(and(eq(sessions.userId, params.id), gt(sessions.expiresAt, now()))),
    ]);
    return {
      user: userOut(person),
      groups: [...new Set(groups)].sort(),
      mappings: mapped.map((mapping) => ({
        ...mapping,
        createdAt: mapping.createdAt.toISOString(),
      })),
      sessions: open?.open ?? 0,
    };
  });
}
