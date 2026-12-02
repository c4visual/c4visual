import { ROUTES as API } from "@c4visual/api-contract";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { InterviewDraftActor } from "../ai/interview-drafts.ts";
import type { InterviewSubmissionService } from "../ai/interview-submit.ts";
import { requireAuth } from "../auth/access.ts";
import type { Principal } from "../auth/permissions.ts";
import { ApiProblem } from "../errors.ts";
import { addContractRoute } from "./descriptors.ts";

export function registerInterviewSubmissionRoutes(
  app: FastifyInstance,
  deps: {
    readonly submissions: InterviewSubmissionService;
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
  const transport = { transport: "interview" } as const;
  const privateReply = (reply: { header(name: string, value: string): unknown }) => {
    reply.header("cache-control", "no-store");
  };
  addContractRoute(
    app,
    API.acquireInterviewReviewWriter,
    async ({ params, body }, request, reply) => {
      privateReply(reply);
      return deps.submissions.acquireWriter(actor(request), params.id, body);
    },
    transport,
  );
  addContractRoute(
    app,
    API.prepareInterviewConfirmation,
    async ({ params, body }, request, reply) => {
      privateReply(reply);
      return deps.submissions.prepare({ actor: actor(request), id: params.id, request: body });
    },
    transport,
  );
  addContractRoute(
    app,
    API.confirmInterview,
    async ({ params, body }, request, reply) => {
      privateReply(reply);
      return deps.submissions.confirm({ actor: actor(request), id: params.id, request: body });
    },
    transport,
  );
  addContractRoute(
    app,
    API.reopenInterview,
    async ({ params, body }, request, reply) => {
      privateReply(reply);
      await deps.submissions.reopen({ actor: actor(request), id: params.id, request: body });
      return undefined;
    },
    transport,
  );
  addContractRoute(
    app,
    API.submitInterview,
    async ({ params, body }, request, reply) => {
      privateReply(reply);
      return deps.submissions.submit({ actor: actor(request), id: params.id, request: body });
    },
    transport,
  );
  addContractRoute(
    app,
    API.interviewSubmission,
    async ({ params }, request, reply) => {
      privateReply(reply);
      return deps.submissions.status(actor(request), params.id);
    },
    transport,
  );
}
