import { ROUTES as API } from "@c4visual/api-contract";
import { asc, eq, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { requireAuth, transportOf } from "../auth/access.ts";
import type { Database } from "../db/client.ts";
import { roleMappings } from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import { type RecordAudit, type RoleMappingEvent, recordAuditSafely } from "../write/audit.ts";
import { addContractRoute } from "./descriptors.ts";

const mappingId = z.uuid();

const mappingColumns = {
  id: roleMappings.id,
  group: roleMappings.idpGroup,
  role: roleMappings.role,
  department: roleMappings.department,
  createdAt: roleMappings.createdAt,
};

/** A mapping as the contract lists it (`RoleMapping`): the date as ISO text. */
function mappingOut(row: {
  readonly id: string;
  readonly group: string;
  readonly role: (typeof roleMappings.$inferSelect)["role"];
  readonly department: string | null;
  readonly createdAt: Date;
}) {
  return { ...row, createdAt: row.createdAt.toISOString() };
}

/**
 * Admin-only role mapping (ADR-0008): IdP group (or app role) → role, plus a department for
 * keyusers (the contract's `CreateRoleMappingRequest` checks that rule). Changes apply to every
 * user at their next request; the users' groups are those of their last login. Every create and
 * delete calls the audit port (`role-mapping-create`, `role-mapping-delete`) with the mapping; a
 * failed record is logged at error and the change stands.
 */
export function registerRoleMappingRoutes(
  app: FastifyInstance,
  deps: { readonly db: Database; readonly recordAudit: RecordAudit },
) {
  const { db, recordAudit } = deps;

  async function audit(
    request: FastifyRequest,
    type: RoleMappingEvent["type"],
    mapping: { readonly id: string; readonly group: string } & Pick<
      RoleMappingEvent,
      "role" | "department"
    >,
  ) {
    const auth = requireAuth(request);
    await recordAuditSafely(
      recordAudit,
      {
        type,
        actor: { userId: auth.userId, tokenId: auth.tokenId, transport: transportOf(request) },
        mappingId: mapping.id,
        group: mapping.group,
        role: mapping.role,
        department: mapping.department,
      },
      request.log,
      { mappingId: mapping.id },
    );
  }

  addContractRoute(app, API.listRoleMappings, async () => {
    const rows = await db
      .select(mappingColumns)
      .from(roleMappings)
      .orderBy(
        asc(roleMappings.idpGroup),
        asc(roleMappings.role),
        sql`${roleMappings.department} asc nulls first`,
      );
    return { mappings: rows.map(mappingOut) };
  });

  addContractRoute(app, API.createRoleMapping, async ({ body }, request) => {
    const { group, role, department } = body;
    const [mapping] = await db
      .insert(roleMappings)
      .values({ idpGroup: group, role, department: department ?? null })
      .onConflictDoNothing()
      .returning(mappingColumns);
    if (!mapping) throw new ApiProblem("conflict", "This mapping exists already");
    request.log.info({ mappingId: mapping.id }, "role mapping created");
    await audit(request, "role-mapping-create", mapping);
    return mappingOut(mapping);
  });

  addContractRoute(app, API.deleteRoleMapping, async ({ params }, request) => {
    // Ids are UUIDs; any other text names no mapping.
    const deleted = mappingId.safeParse(params.id).success
      ? await db
          .delete(roleMappings)
          .where(eq(roleMappings.id, params.id))
          .returning(mappingColumns)
      : [];
    const [mapping] = deleted;
    if (mapping === undefined) throw new ApiProblem("not_found", "No such role mapping");
    request.log.info({ mappingId: params.id }, "role mapping deleted");
    await audit(request, "role-mapping-delete", mapping);
    return undefined;
  });
}
