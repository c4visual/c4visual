import { ROUTES as API } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth/access.ts";
import type { WaitingService } from "../waiting/service.ts";
import { addContractRoute } from "./descriptors.ts";

/** „Zu erledigen“ (#573): the list of a department or of the Experts, and the number at „Mein Bereich“. */
export function registerWaitingRoutes(
  app: FastifyInstance,
  deps: { readonly waiting: WaitingService },
): void {
  addContractRoute(app, API.waiting, ({ params, query }, request) =>
    deps.waiting.list(params.ref, query.for, requireAuth(request)),
  );
  addContractRoute(app, API.waitingCount, ({ params }, request) =>
    deps.waiting.count(params.ref, requireAuth(request)),
  );
}
