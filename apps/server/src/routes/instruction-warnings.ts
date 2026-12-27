import { ROUTES as API } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import { principalOf } from "../auth/access.ts";
import { authorOf } from "../auth/author.ts";
import type { Database } from "../db/client.ts";
import type { CommitChangesDependencies } from "../write/commit-changes.ts";
import { changeInstructionWarnings } from "../write/instruction-warnings.ts";
import { addContractRoute } from "./descriptors.ts";

/**
 * `setInstructionWarnings` (admin, session only; ADR-0050): the choices of Administration ·
 * Arbeitsanweisungen as one commit on `main` (`write/instruction-warnings.ts`).
 */
export function registerInstructionWarningsRoutes(
  app: FastifyInstance,
  deps: CommitChangesDependencies & { readonly db: Database },
): void {
  addContractRoute(app, API.setInstructionWarnings, async ({ body }, request) => {
    const principal = principalOf(request);
    const result = await changeInstructionWarnings(deps, {
      principal,
      company: body.company,
      departments: body.departments,
      author: await authorOf(deps.db, principal.userId),
    });
    request.log.info({ ref: "main", commit: result.commit }, "instruction warnings set");
    return result;
  });
}
