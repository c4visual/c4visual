import { ROUTES as API } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import { principalOf, transportOf } from "../auth/access.ts";
import { hasRole } from "../auth/roles.ts";
import type { KnowledgeEntrance } from "../knowledge/entrance.ts";
import type { KnowledgeSourceService } from "../knowledge/sources.ts";
import { addContractRoute } from "./descriptors.ts";
import { sendPicture } from "./pictures.ts";

/**
 * Knowledge sources (ADR-0053). The roles come from the contract; what a token gets, and who sees a prepared state, decides
 * `KnowledgeSourceService`. No route brings content in.
 */
export function registerKnowledgeRoutes(
  app: FastifyInstance,
  deps: {
    readonly sources: KnowledgeSourceService;
    readonly entrance: KnowledgeEntrance;
    /** Whether the knowledge container is connected. */
    readonly container: () => Promise<boolean>;
  },
): void {
  const { sources, entrance } = deps;

  addContractRoute(app, API.knowledgeSources, async ({ query }, request) => {
    const principal = principalOf(request);
    const maintains =
      principal.tokenId === null && principal.role !== null && hasRole(principal.role, "expert");
    return {
      sources: await sources.list({ principal }, query),
      ...(maintains ? { container: await deps.container() } : {}),
    };
  });

  addContractRoute(app, API.knowledgeSource, ({ params }, request) =>
    sources.one({ principal: principalOf(request) }, params.id),
  );

  addContractRoute(app, API.createKnowledgeSource, ({ body }, request) =>
    sources.create(principalOf(request), transportOf(request), body),
  );

  addContractRoute(app, API.updateKnowledgeSource, ({ params, body }, request) =>
    sources.update(principalOf(request), transportOf(request), params.id, body),
  );

  addContractRoute(app, API.deleteKnowledgeSource, async ({ params }, request) => {
    await sources.delete(principalOf(request), transportOf(request), params.id);
    return undefined;
  });

  addContractRoute(app, API.setKnowledgeBasis, ({ params, body }, request) =>
    sources.setBasis(principalOf(request), transportOf(request), params.id, body),
  );

  addContractRoute(app, API.setKnowledgeAi, ({ params, body }, request) =>
    sources.setAi(principalOf(request), transportOf(request), params.id, body.ai),
  );

  addContractRoute(app, API.knowledgeTree, ({ params, query }, request) =>
    sources.tree({ principal: principalOf(request) }, params.id, query),
  );

  addContractRoute(app, API.knowledgePage, ({ params, query }, request) =>
    sources.page({ principal: principalOf(request) }, params.id, params.page, {
      prepared: query.prepared !== undefined,
    }),
  );

  addContractRoute(
    app,
    API.knowledgePicture,
    ({ params, query }, request, reply) =>
      sendPicture(request, reply, params.hash, (content) =>
        sources.picture({ principal: principalOf(request) }, params.id, params.hash, {
          prepared: query.prepared !== undefined,
          content,
        }),
      ),
    { compress: false },
  );

  addContractRoute(app, API.moveKnowledgeSource, ({ params, body }, request) =>
    sources.move(principalOf(request), transportOf(request), params.id, body),
  );

  addContractRoute(app, API.removeKnowledgePage, async ({ params, query }, request) => {
    await entrance.removePage(principalOf(request), transportOf(request), params.id, {
      address: params.page,
      prepared: query.prepared !== undefined,
    });
    return undefined;
  });

  addContractRoute(app, API.knowledgeState, ({ params }, request) =>
    sources.openState({ principal: principalOf(request) }, params.id),
  );

  addContractRoute(app, API.useKnowledgeState, async ({ params, body }, request) => {
    const principal = principalOf(request);
    await entrance.use(principal, transportOf(request), params.id, body);
    return sources.one({ principal }, params.id);
  });

  addContractRoute(app, API.refuseKnowledgeState, async ({ params, body }, request) => {
    await entrance.refuse(principalOf(request), transportOf(request), params.id, body.state);
    return undefined;
  });
}
