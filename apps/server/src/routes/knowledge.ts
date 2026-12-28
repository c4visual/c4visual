import { ROUTES as API } from "@c4visual/api-contract";
import type { FastifyInstance } from "fastify";
import { principalOf, transportOf } from "../auth/access.ts";
import { hasRole } from "../auth/roles.ts";
import type { KnowledgeEntrance } from "../knowledge/entrance.ts";
import type { KnowledgeSourceService } from "../knowledge/sources.ts";
import { type FilePassages, requirePlace } from "../knowledge-jobs/file-passage.ts";
import type { SiteUpdates } from "../knowledge-jobs/site-updates.ts";
import type { KnowledgeSites } from "../knowledge-jobs/sites.ts";
import { addContractRoute } from "./descriptors.ts";
import { sendPicture } from "./pictures.ts";

/**
 * Knowledge sources (ADR-0053). The roles come from the contract; what a token gets, and who sees a prepared state, decides
 * `KnowledgeSourceService`. No route brings content in: it comes through the jobs of the knowledge container, and the bytes of a file go through
 * `knowledge-uploads.ts`.
 */
export function registerKnowledgeRoutes(
  app: FastifyInstance,
  deps: {
    readonly sources: KnowledgeSourceService;
    readonly entrance: KnowledgeEntrance;
    readonly files: FilePassages;
    /** Bytes of the file of a dictionary. */
    readonly dictionaryBytes: number;
    /** Whether the knowledge container is connected. */
    readonly container: () => Promise<boolean>;
    readonly sites: KnowledgeSites;
    readonly updates: SiteUpdates;
    /** Ends a job that still fills a state that is refused or deleted. */
    readonly stopFilling: (state: string) => Promise<void>;
  },
): void {
  const { sources, entrance, sites, updates } = deps;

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
    const states = await sources.delete(principalOf(request), transportOf(request), params.id);
    for (const state of states) await deps.stopFilling(state);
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

  addContractRoute(app, API.placeDictionaryFile, async ({ params: { id }, body }, request) => {
    const principal = principalOf(request);
    const { bytes, ...answers } = body;
    await sources.requireRoomForList(principal, id);
    const { userId } = principal;
    const place = await requirePlace(deps.files, {
      parameters: { bytes, reader: "dictionary" },
      maxBytes: deps.dictionaryBytes,
      by: userId,
      subject: () => entrance.open(id, { kind: "person", userId }, { uploaded: true, answers }),
    });
    // The answers are for this file and hold once it is in use. Only a "no" holds at once, also for the list there is.
    if (!answers.ai) await sources.setAi(principal, transportOf(request), id, false);
    return { place };
  });

  addContractRoute(app, API.searchDictionary, ({ params, body }, request) =>
    sources.tables({ principal: principalOf(request) }, params.id, body),
  );

  addContractRoute(app, API.dictionaryTable, ({ params, query }, request) =>
    sources.table({ principal: principalOf(request) }, params.id, params.table, {
      prepared: query.prepared !== undefined,
      ref: query.ref,
    }),
  );

  addContractRoute(app, API.dictionaryDifferences, ({ params, query }, request) =>
    sources.differences({ principal: principalOf(request) }, params.id, {
      prepared: query.prepared !== undefined,
      ref: query.ref,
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
    await deps.stopFilling(body.state);
    return undefined;
  });

  addContractRoute(app, API.knowledgeSite, ({ params }) => sites.of(params.id));

  addContractRoute(app, API.lookAtKnowledgeSite, ({ params, body }, request) =>
    sites.look(principalOf(request), params.id, body),
  );

  addContractRoute(app, API.knowledgeSiteLook, ({ params }) =>
    sites.lookOf(params.id, params.look),
  );

  addContractRoute(app, API.startKnowledgeSite, ({ params, body }, request) =>
    sites.start(principalOf(request), transportOf(request), params.id, body),
  );

  addContractRoute(app, API.pauseKnowledgeSite, ({ params }) => sites.pause(params.id));

  addContractRoute(app, API.continueKnowledgeSite, ({ params }, request) =>
    sites.goOn(principalOf(request), transportOf(request), params.id),
  );

  addContractRoute(app, API.knowledgeUpdates, ({ params }) => updates.of(params.id));

  addContractRoute(app, API.scheduleKnowledgeUpdates, ({ params, body }, request) =>
    updates.schedule(principalOf(request), transportOf(request), params.id, body.every),
  );

  addContractRoute(app, API.startKnowledgeUpdate, ({ params, body }, request) =>
    updates.start(principalOf(request), transportOf(request), params.id, body.all),
  );
}
