import { ROUTES as API, SWITCHABLE_AREAS } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import { areaStates, switchArea } from "../areas/areas.ts";
import { requireAuth, transportOf } from "../auth/access.ts";
import type { Database } from "../db/client.ts";
import { ApiProblem } from "../errors.ts";
import type { ModelService } from "../model/model-service.ts";
import { type RecordAudit, recordAuditSafely } from "../write/audit.ts";
import { addContractRoute } from "./descriptors.ts";

/** Administration · Funktionen (ADR-0055): which areas the app shows. Admins only, in a login session; everybody else learns it with the session. */
export function registerAreaRoutes(
  app: FastifyInstance,
  deps: {
    readonly db: Database;
    readonly models: Pick<ModelService, "getCompiled">;
    readonly recordAudit: RecordAudit;
  },
): void {
  const { db, models, recordAudit } = deps;
  addContractRoute(app, API.areas, () => areaStates(db, () => models.getCompiled("main")));
  addContractRoute(app, API.switchArea, async ({ params: { area }, body: { on } }, request) => {
    if (!(SWITCHABLE_AREAS as readonly string[]).includes(area)) {
      throw new ApiProblem("not_found", "This area has no switch");
    }
    if (await switchArea(db, area, on)) {
      const { userId, tokenId } = requireAuth(request);
      const actor = { userId, tokenId, transport: transportOf(request) };
      await recordAuditSafely(recordAudit, { type: "area-switch", actor, area, on }, request.log, {
        area,
      });
    }
    // The numbers of the page may take a compile: whoever switched does not wait for them.
    return undefined;
  });
}
