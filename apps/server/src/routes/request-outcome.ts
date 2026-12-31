import { ROUTES as API } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth/access.ts";
import { ApiProblem } from "../errors.ts";
import { addContractRoute } from "./descriptors.ts";
import { type RequestMemory, rightsOf } from "./request-memory.ts";

/** `requestOutcome`: how a save whose answer got lost has ended (#939). Only the person who sent it is answered. */
export function registerRequestOutcomeRoute(app: FastifyInstance, memory: RequestMemory): void {
  addContractRoute(
    app,
    API.requestOutcome,
    async ({ params }, request) => {
      const outcome = await memory.outcome({
        userId: requireAuth(request).userId,
        id: params.id.toLowerCase(),
        rights: rightsOf(request),
      });
      if (outcome === undefined)
        throw new ApiProblem("not_found", "Nothing is known of this request");
      return outcome;
    },
    // It can hold what a person wrote, as a comment.
    { noStore: true },
  );
}
