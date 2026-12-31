import { ROUTES as API, type KnowledgeSeenAnswers } from "@c4visual/api-contract";
import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import { principalOf, requireAuth, transportOf } from "../auth/access.ts";
import { clientKey } from "../auth/client-key.ts";
import { hasRole } from "../auth/roles.ts";
import { ApiProblem } from "../errors.ts";
import type { KnowledgeEntrance } from "../knowledge/entrance.ts";
import type { KnowledgeFiles } from "../knowledge/files.ts";
import type { KnowledgeSourceService } from "../knowledge/sources.ts";
import { type FilePassages, requirePlace } from "../knowledge-jobs/file-passage.ts";
import type { SiteUpdates } from "../knowledge-jobs/site-updates.ts";
import type { KnowledgeSites } from "../knowledge-jobs/sites.ts";
import type { CompiledRef, ModelService } from "../model/model-service.ts";
import type { KnowledgeSearch } from "../search/knowledge-search.ts";
import type { PassageIndex } from "../search/passage-index.ts";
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
    /** The files of a prepared state. */
    readonly uploaded: KnowledgeFiles;
    /** Bytes of one of them. */
    readonly fileBytes: number;
    /** Bytes of one picture. */
    readonly pictureBytes: number;
    /** What a zip may hold. */
    readonly zip: { readonly files: number; readonly unpackedBytes: number };
    /** Bytes of the file of a dictionary. */
    readonly dictionaryBytes: number;
    /** Whether the knowledge container is connected. */
    readonly container: () => Promise<boolean>;
    readonly sites: KnowledgeSites;
    readonly search: KnowledgeSearch;
    readonly index: PassageIndex;
    readonly models: () => Pick<ModelService, "getCompiled">;
    readonly updates: SiteUpdates;
    /** Ends a job that still fills a state that is refused or deleted. */
    readonly stopFilling: (state: string) => Promise<void>;
  },
): void {
  const { sources, entrance, sites, updates, uploaded } = deps;

  addContractRoute(app, API.knowledgeSources, async ({ query }, request) => {
    const principal = principalOf(request);
    const maintains =
      principal.tokenId === null && principal.role !== null && hasRole(principal.role, "expert");
    return {
      sources: await sources.list({ principal }, query),
      ...(maintains ? { container: await deps.container() } : {}),
    };
  });

  // Never logs its body, and neither does anything it calls: what people search for is theirs.
  addContractRoute(app, API.searchKnowledge, async ({ body }, request) => {
    const { userId, visitor } = requireAuth(request);
    return deps.search.search(
      { principal: principalOf(request) },
      body,
      // The visitors of a public demo are one user: they queue by address, as their request limit counts.
      visitor === true ? `visitor:${clientKey(request.ip)}` : userId,
      () => request.raw.socket?.destroyed === true,
    );
  });

  const indexed = async (log: FastifyBaseLogger) => {
    let main: CompiledRef | null = null;
    let isRead = true;
    try {
      main = await deps.models().getCompiled("main");
    } catch (error) {
      // The pages are counted all the same, and the index can be made anew.
      log.error(
        { err: error },
        "knowledge search: main could not be read, its documents are not counted",
      );
      isRead = false;
    }
    const { complete, ...counted } = await deps.index.progress(main);
    return { ...counted, complete: complete && isRead };
  };
  addContractRoute(app, API.knowledgeIndex, (_input, request) => indexed(request.log));
  addContractRoute(app, API.rebuildKnowledgeIndex, async (_input, request) => {
    await deps.index.rebuild();
    request.log.info("index of the knowledge search is made anew");
    return indexed(request.log);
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
    for (const state of states) {
      deps.files.release(state);
      await deps.stopFilling(state);
    }
    return undefined;
  });

  addContractRoute(app, API.setKnowledgeBasis, ({ params, body }, request) =>
    sources.setBasis(principalOf(request), transportOf(request), params.id, body),
  );

  addContractRoute(app, API.setKnowledgeAi, ({ params, body }, request) =>
    sources.setAi(principalOf(request), transportOf(request), params.id, body.ai, body.seen),
  );

  addContractRoute(app, API.knowledgeTree, ({ params, query }, request) =>
    sources.tree({ principal: principalOf(request) }, params.id, query),
  );

  addContractRoute(app, API.knowledgePage, ({ params, query }, request) =>
    sources.page({ principal: principalOf(request) }, params.id, params.page, {
      prepared: query.prepared !== undefined,
    }),
  );

  addContractRoute(app, API.knowledgePageInUse, ({ params }, request) =>
    sources.pageInUse({ principal: principalOf(request) }, params.id, params.page),
  );

  addContractRoute(app, API.placeDictionaryFile, async ({ params: { id }, body }, request) => {
    const principal = principalOf(request);
    const { bytes, seen, ...answers } = body;
    let held: KnowledgeSeenAnswers | undefined;
    await sources.requireRoomForList(principal, id);
    const { userId } = principal;
    const place = await requirePlace(deps.files, {
      parameters: { bytes, reader: "dictionary" },
      maxBytes: deps.dictionaryBytes,
      by: userId,
      // Before a byte is read: what held when the place was given out has to hold still, or somebody has answered since, and the list is not prepared (#1016).
      subject: () =>
        entrance.open(id, { kind: "person", userId }, { uploaded: true, answers, seen: held }),
      // The answers are for this file and hold once it is in use. Only a "no" holds at once, also for the list there is, and it does not wait for a file that may never come (#999),
      // nor for what else is asked again.
      before: async () => {
        if (!answers.ai) await sources.setAi(principal, transportOf(request), id, false);
        held = await sources.heldFor(id, seen, answers);
      },
    });
    return { place };
  });

  addContractRoute(app, API.knowledgeFiles, ({ params }, request) =>
    uploaded.list(principalOf(request), params.id),
  );

  addContractRoute(app, API.openKnowledgeFiles, async ({ params: { id }, body }, request) => {
    const principal = principalOf(request);
    // As for a dictionary the answers hold once the files are in use, only a "no" holds at once. Here nothing has to come first: it is saved with the state.
    try {
      await uploaded.open(principal, id, body, async (tx) => {
        if (!body.ai) await sources.sayNo(tx, principal, transportOf(request), id);
      });
    } catch (error) {
      // Nothing is prepared, since somebody has changed another answer. The "no" does not wait until the person has looked at that: it is never refused.
      if (!body.ai && error instanceof ApiProblem && error.code === "knowledge_answers_changed")
        await sources.setAi(principal, transportOf(request), id, false);
      throw error;
    }
    return uploaded.list(principal, id);
  });

  addContractRoute(app, API.placeKnowledgeFile, async ({ params: { id, file }, body }, request) => {
    const principal = principalOf(request);
    const { name, state, begin } = await uploaded.sending(principal, id, file, body);
    const { bytes, pictures, copyConfirmed: copyAllowed } = body;
    const place = await requirePlace(deps.files, {
      parameters: {
        ...{ reader: "document", name, bytes, pictures, copyAllowed },
        ...{ pictureBytes: deps.pictureBytes, zip: deps.zip },
      },
      maxBytes: deps.fileBytes,
      by: principal.userId,
      of: [state, file],
      subject: begin,
    });
    return { place };
  });

  addContractRoute(
    app,
    API.changeKnowledgeFile,
    async ({ params: { id, file }, body }, request) => {
      const principal = principalOf(request);
      await uploaded.correct(principal, transportOf(request), id, file, body);
      if (body.leftOut) deps.files.release(file);
      return uploaded.list(principal, id);
    },
  );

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

  addContractRoute(app, API.knowledgeChanges, ({ params, query }, request) =>
    sources.changes({ principal: principalOf(request) }, params.id, query),
  );

  addContractRoute(app, API.useKnowledgeState, async ({ params, body }, request) => {
    const principal = principalOf(request);
    await entrance.use(principal, transportOf(request), params.id, body, () => {
      const { taken } = deps.files;
      return taken?.of[0] === body.state ? taken.of[1] : undefined;
    });
    deps.files.release(body.state);
    return sources.one({ principal }, params.id);
  });

  addContractRoute(app, API.refuseKnowledgeState, async ({ params, body }, request) => {
    await entrance.refuse(principalOf(request), transportOf(request), params.id, body.state);
    deps.files.release(body.state);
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
