import { ROUTES as API } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import { principalOf, transportOf } from "../auth/access.ts";
import { authorOf } from "../auth/author.ts";
import type { Database } from "../db/client.ts";
import { commitEdits, type EditDependencies, editOrigin, previewEdits } from "../write/edits.ts";
import { addContractRoute, BODY_OVERHEAD } from "./descriptors.ts";

export interface EditRouteDependencies extends EditDependencies {
  readonly db: Database;
}

/**
 * The edit routes (ADR-0022): guided forms and the review queue send edit operations.
 * `previewEdits` (keyuser, token scope `read`) plans them on the ref's head and answers the
 * `EditPreview`; `commitEdits` (expert, `commit`) re-plans on the current head and commits only
 * the previewed plan. Handlers translate only: the principal (`principalOf`), the route's
 * transport (`transportOf`) and the author (`authorOf` the user); `write/edits.ts` plans,
 * authorizes, gates and commits. Both take `extraChanges` (generated files), so their body
 * limit is the change-set routes' (the upload limit, JSON escaping doubling text at worst).
 */
export function registerEditRoutes(app: FastifyInstance, deps: EditRouteDependencies): void {
  const bodyLimit = deps.limits.maxBytes * 2 + BODY_OVERHEAD;

  addContractRoute(
    app,
    API.previewEdits,
    async ({ params, body }, request) =>
      previewEdits(deps, {
        principal: principalOf(request),
        transport: transportOf(request),
        ref: params.ref,
        operations: body.operations,
        extraChanges: body.extraChanges,
      }),
    { bodyLimit, fileLimits: deps.limits },
  );

  addContractRoute(
    app,
    API.commitEdits,
    async ({ params, body }, request) => {
      const principal = principalOf(request);
      const committed = await commitEdits(deps, {
        principal,
        transport: transportOf(request),
        ref: params.ref,
        operations: body.operations,
        extraChanges: body.extraChanges,
        expectedHead: body.expectedHead,
        planHash: body.planHash,
        message: body.message,
        author: await authorOf(deps.db, principal.userId),
      });
      request.log.info(
        {
          ref: params.ref,
          commit: committed.commit,
          origin: editOrigin(body.operations),
          operations: body.operations.length,
        },
        "edits committed",
      );
      return committed;
    },
    { bodyLimit, fileLimits: deps.limits },
  );
}
