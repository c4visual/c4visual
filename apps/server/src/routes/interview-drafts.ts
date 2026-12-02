import { ROUTES as API } from "@c4visual/api-contract";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { InterviewDraftActor, InterviewDraftService } from "../ai/interview-drafts.ts";
import { requireAuth } from "../auth/access.ts";
import type { Principal } from "../auth/permissions.ts";
import { ApiProblem } from "../errors.ts";
import { addContractRoute } from "./descriptors.ts";

export function registerInterviewDraftRoutes(
  app: FastifyInstance,
  deps: {
    readonly drafts: InterviewDraftService;
    readonly principal: (request: FastifyRequest) => Promise<Principal | null>;
  },
) {
  const actor = (request: FastifyRequest): InterviewDraftActor => {
    const auth = requireAuth(request);
    if (auth.via !== "session" || auth.sessionHash === undefined)
      throw new ApiProblem("session_required", "An existing login session is required");
    return {
      userId: auth.userId,
      loginSessionHash: auth.sessionHash,
      principal: () => deps.principal(request),
    };
  };
  const controlled = async <T>(
    request: FastifyRequest,
    reply: FastifyReply,
    run: (signal: AbortSignal) => Promise<T>,
  ) => {
    reply.header("cache-control", "no-store");
    const controller = new AbortController();
    const abort = () => controller.abort();
    const close = () => {
      if (!reply.raw.writableEnded) controller.abort();
    };
    request.raw.once("aborted", abort);
    reply.raw.once("close", close);
    if (request.raw.aborted || reply.raw.destroyed) controller.abort();
    try {
      return await run(controller.signal);
    } finally {
      request.raw.off("aborted", abort);
      reply.raw.off("close", close);
    }
  };
  const transport = { transport: "interview" } as const;
  addContractRoute(
    app,
    API.interviewDraftPreview,
    async ({ params }, request, reply) =>
      controlled(request, reply, (signal) =>
        deps.drafts.preview(actor(request), params.id, signal),
      ),
    transport,
  );
  addContractRoute(
    app,
    API.correctInterviewDraft,
    async ({ params, body }, request, reply) =>
      controlled(request, reply, (signal) =>
        deps.drafts.correct({
          actor: actor(request),
          id: params.id,
          writer: body.writer,
          revision: body.revision,
          requestId: body.requestId,
          change: { operations: body.operations },
          signal,
        }),
      ),
    transport,
  );
  addContractRoute(
    app,
    API.setInterviewProcess,
    async ({ params, body }, request, reply) =>
      controlled(request, reply, (signal) =>
        deps.drafts.correct({
          actor: actor(request),
          id: params.id,
          writer: body.writer,
          revision: body.revision,
          requestId: body.requestId,
          change: { description: body.description },
          signal,
        }),
      ),
    transport,
  );
}
