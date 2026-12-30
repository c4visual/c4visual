import { ROUTES as API, type KnowledgeContainerResponse } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import { requireAuth } from "../auth/access.ts";
import { ApiProblem } from "../errors.ts";
import type { ContainerPresence } from "../knowledge-jobs/presence.ts";
import type { KnowledgeJobs } from "../knowledge-jobs/service.ts";
import type { Meaning } from "../search/meaning.ts";
import { addContractRoute } from "./descriptors.ts";

/**
 * Administration → „Wissens-Container“ (ADR-0053 §3): whether it is there, its jobs and the self-test. Admins only,
 * session only, as the mirror's status. The credential comes from the environment and stands in no answer.
 */
export function registerKnowledgeContainerRoutes(
  app: FastifyInstance,
  deps: {
    readonly presence: ContainerPresence;
    readonly jobs: KnowledgeJobs;
    readonly meaning: Pick<Meaning, "state">;
    readonly version: string;
  },
): void {
  const { presence, jobs } = deps;

  const answer = async (): Promise<KnowledgeContainerResponse> => {
    const listed = await jobs.list();
    // Read at one moment, so what is said of the search by meaning fits what is said of the container.
    const { state, quiet, awaited, contact } = await presence.state();
    return {
      ...{ state, quiet, awaited, meaning: deps.meaning.state },
      serverVersion: deps.version,
      version: contact?.version ?? null,
      lastContactAt: contact?.at.toISOString() ?? null,
      refusedAt: presence.refusedAt?.toISOString() ?? null,
      ...listed,
    };
  };

  addContractRoute(app, API.knowledgeContainer, answer);

  addContractRoute(app, API.startKnowledgeSelfTest, async (_input, request) => {
    if ((await presence.state()).state !== "connected") {
      throw new ApiProblem("conflict", "The knowledge container is not connected");
    }
    await jobs.addSelfTest(requireAuth(request).userId);
    request.log.info("self-test of the knowledge container started");
    return answer();
  });
}
