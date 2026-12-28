import { finished } from "node:stream/promises";
import {
  EndJobRequest,
  KNOWLEDGE_BATCH_BYTES,
  KnowledgeBatchParams,
  type KnowledgeRefusal,
  KnowledgeTextsRequest,
  WaitForJobRequest,
} from "@c4visual/api-contract";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { FilePassages } from "../knowledge-jobs/file-passage.ts";
import { heldJobOf, refuse, whenOver } from "../knowledge-jobs/guard.ts";
import { Seldom } from "../knowledge-jobs/seldom.ts";
import { type HeldJob, type KnowledgeJobs, KnowledgeRefused } from "../knowledge-jobs/service.ts";
import type { Meaning } from "../search/meaning.ts";
import { addRoute, ROUTES, type RouteDescriptor } from "./descriptors.ts";

/** Bodies that hold a word or two. */
const SMALL_BODY = 16 * 1024;

/**
 * What the knowledge container asks (ADR-0053 §3). `knowledgeGuard` has admitted the request before a handler runs.
 * These routes are neither in the contract of the REST API nor open to anybody else; failures are fixed codes.
 */
export function registerKnowledgeJobRoutes(
  app: FastifyInstance,
  deps: {
    readonly jobs: KnowledgeJobs;
    readonly files: FilePassages;
    readonly meaning: Meaning;
    readonly closing: AbortSignal;
    /** Bytes of one picture. */
    readonly maxPictureBytes: number;
  },
): void {
  const { jobs } = deps;
  const seldom = new Seldom(60_000);

  const refused = (
    request: FastifyRequest,
    reply: FastifyReply,
    code: KnowledgeRefusal["refused"],
  ) => {
    if (seldom.may(code))
      request.log.warn({ refused: code }, "request of the knowledge container refused");
    return refuse(reply, { refused: code });
  };

  /** A handler of a job's route: a {@link KnowledgeRefused} becomes its code. */
  const add = (
    scope: FastifyInstance,
    route: RouteDescriptor,
    bodyLimit: number,
    handler: (request: FastifyRequest, held: HeldJob) => Promise<object>,
  ) =>
    addRoute(
      scope,
      route,
      async (request, reply) => {
        const held = heldJobOf(request);
        if (held === null) return refused(request, reply, "lease-lost");
        try {
          return await handler(request, held);
        } catch (error) {
          if (error instanceof KnowledgeRefused) return refused(request, reply, error.refusal);
          throw error;
        }
      },
      // A request every few seconds, for ever: only what goes wrong is logged.
      { bodyLimit, logLevel: "warn", compress: false },
    );

  addRoute(
    app,
    ROUTES.knowledgeJobWait,
    async (request, reply) => {
      const body = WaitForJobRequest.safeParse(request.body);
      if (!body.success) return refused(request, reply, "batch");
      const gone = new AbortController();
      whenOver(request, reply, () => gone.abort());
      const offer = await jobs.wait(body.data.lane, AbortSignal.any([gone.signal, deps.closing]));
      if (offer === null) return reply.code(204).send();
      return offer;
    },
    { bodyLimit: SMALL_BODY, logLevel: "warn", compress: false },
  );

  // The search by meaning. Its texts are a question somebody asks or a passage: neither body nor answer is ever logged.
  addRoute(
    app,
    ROUTES.knowledgeTexts,
    async (request, reply) => {
      const body = KnowledgeTextsRequest.safeParse(request.body);
      if (!body.success) return refused(request, reply, "batch");
      const gone = new AbortController();
      whenOver(request, reply, () => gone.abort());
      try {
        const signal = AbortSignal.any([gone.signal, deps.closing]);
        return (await deps.meaning.next(body.data, signal)) ?? reply.code(204).send();
      } catch (error) {
        if (error instanceof KnowledgeRefused) return refused(request, reply, error.refusal);
        throw error;
      }
    },
    { bodyLimit: SMALL_BODY, logLevel: "warn", compress: false },
  );

  add(app, ROUTES.knowledgeJobRenew, SMALL_BODY, async (_request, held) => {
    await jobs.renew(held);
    return {};
  });

  add(app, ROUTES.knowledgeJobNext, SMALL_BODY, (_request, held) => jobs.next(held));

  // The file that passes through. Its length is promised, so the container notices when it was cut off.
  addRoute(
    app,
    ROUTES.knowledgeJobInput,
    async (request, reply) => {
      const held = heldJobOf(request);
      const isThere =
        held !== null &&
        (await deps.files
          .fetch(held.id, async (file, cut) => {
            cut.addEventListener("abort", () => reply.raw.destroy(), { once: true });
            // An error in the stream cuts the connection: without its end the answer counts as broken off.
            const over = finished(reply.raw);
            reply.type("application/octet-stream").send(file);
            await over;
          })
          .catch(() => {
            reply.raw.destroy();
            return true;
          }));
      // Never the reply: with a container that went away in the middle it would never settle.
      return isThere ? undefined : refused(request, reply, "no-input");
    },
    { logLevel: "warn", compress: false },
  );

  add(app, ROUTES.knowledgeJobBatch, KNOWLEDGE_BATCH_BYTES, async (request, held) => {
    const params = KnowledgeBatchParams.safeParse(request.params);
    if (!params.success) throw new KnowledgeRefused("gap");
    await jobs.addBatch(held, params.data.number, request.body);
    return {};
  });

  add(app, ROUTES.knowledgeJobEnd, SMALL_BODY, async (request, held) => {
    const body = EndJobRequest.safeParse(request.body);
    if (!body.success) throw new KnowledgeRefused("batch");
    await jobs.end(held, body.data);
    return {};
  });

  // Raw bytes are taken here only.
  app.register(async (scope) => {
    scope.addContentTypeParser(
      "application/octet-stream",
      { parseAs: "buffer", bodyLimit: deps.maxPictureBytes },
      (_request, body, done) => done(null, body),
    );
    add(scope, ROUTES.knowledgeJobPicture, deps.maxPictureBytes, async (request, held) => {
      if (!Buffer.isBuffer(request.body)) throw new KnowledgeRefused("batch");
      return jobs.addPicture(held, request.body);
    });
  });
}
