import { ROUTES as API } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import { listAuditEvents, listAuditUsers } from "../audit/store.ts";
import type { Database } from "../db/client.ts";
import { addContractRoute } from "./descriptors.ts";

/**
 * The audit log for admins (ADR-0021, ADR-0024): `GET /api/v1/admin/audit`, admins only, from a
 * login session only. Newest first, with filters, cursor paging and the display names of the
 * actors, token owners and proposals; the answer carries the configured retention. Beside it
 * `GET /api/v1/admin/users`, the people its PERSON filter offers, deleted actors included.
 */
export function registerAuditRoutes(
  app: FastifyInstance,
  deps: { readonly db: Database; readonly retentionDays: number },
) {
  const { db, retentionDays } = deps;

  addContractRoute(app, API.listAuditEvents, async ({ query }) => {
    const page = await listAuditEvents(db, query);
    return { ...page, retentionDays };
  });

  addContractRoute(app, API.listAuditUsers, async () => ({ users: await listAuditUsers(db) }));
}
