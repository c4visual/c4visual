import { ROUTES as API } from "@c4visual/api-contract";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { InterviewReviewService } from "../ai/interview-review.ts";
import {
  type InterviewProposalAccess,
  requireInterviewProposal,
  revokeInterviewProposalAccess,
} from "../ai/proposal-access.ts";
import { principalOf, requireAuth } from "../auth/access.ts";
import type { Database } from "../db/client.ts";
import { ApiProblem } from "../errors.ts";
import type { ModelService } from "../model/model-service.ts";
import type { Acting, ProposalService } from "../proposals/proposal-service.ts";
import { reviewEtag } from "../proposals/review.ts";
import { type RecordAudit, recordAuditSafely } from "../write/audit.ts";
import { addContractRoute } from "./descriptors.ts";
import { notModified } from "./model.ts";

/** Session-only conversation transport (ADR-0017, reference read-only); it never restores a workspace grant. */
export function registerInterviewProposalRoutes(
  app: FastifyInstance,
  deps: {
    readonly db: Database;
    readonly proposals: ProposalService;
    readonly models: ModelService;
    readonly engineVersion: string;
    readonly recordAudit: RecordAudit;
    readonly now?: () => Date;
  },
) {
  const now = deps.now ?? (() => new Date());
  const interviewReview = new InterviewReviewService(deps.db, deps.models, now);
  const transport = { transport: "interview" } as const;
  function acting(
    request: FastifyRequest,
    id?: string,
  ): Acting & { proposalAccess: InterviewProposalAccess } {
    const auth = requireAuth(request);
    if (auth.via !== "session" || auth.sessionHash === undefined)
      throw new ApiProblem("session_required", "An existing login session is required");
    return {
      principal: principalOf(request),
      transport: "interview",
      proposalAccess: {
        kind: "interview-proposal",
        loginSessionHash: auth.sessionHash,
        ...(id === undefined ? {} : { interviewId: id }),
      },
    };
  }
  addContractRoute(
    app,
    API.proposalInterview,
    async ({ params }, request, reply) => {
      reply.header("cache-control", "no-store");
      const reader = acting(request);
      return interviewReview.read(params.number, {
        userId: reader.principal.userId,
        loginSessionHash: reader.proposalAccess.loginSessionHash,
      });
    },
    transport,
  );
  async function bound(request: FastifyRequest, id: string) {
    const reader = acting(request, id);
    const number = await requireInterviewProposal(
      deps.db,
      reader.principal.userId,
      reader.proposalAccess,
      now,
    );
    return { reader, number };
  }
  addContractRoute(
    app,
    API.myInterviewProposals,
    async ({ query }, request, reply) => {
      reply.header("cache-control", "no-store");
      return deps.proposals.list(query, acting(request));
    },
    transport,
  );
  addContractRoute(
    app,
    API.interviewProposal,
    async ({ params }, request, reply) => {
      reply.header("cache-control", "no-store");
      const { reader, number } = await bound(request, params.id);
      return deps.proposals.read(number, reader);
    },
    transport,
  );
  addContractRoute(
    app,
    API.interviewProposalReview,
    async ({ params }, request, reply) => {
      reply.header("cache-control", "no-store");
      const { reader, number } = await bound(request, params.id);
      const heads = await deps.proposals.reviewHeads(number, reader);
      // A matching ETag must not authorize a closed/revoked conversation after the awaited heads.
      await deps.proposals.requireReadable(number, reader);
      if (notModified(request, reply, reviewEtag(heads, deps.engineVersion), "no-store"))
        return reply;
      return deps.proposals.review(heads, reader);
    },
    transport,
  );
  addContractRoute(
    app,
    API.interviewProposalComments,
    async ({ params }, request, reply) => {
      reply.header("cache-control", "no-store");
      const { reader, number } = await bound(request, params.id);
      return deps.proposals.comments(number, reader);
    },
    transport,
  );
  addContractRoute(
    app,
    API.createInterviewProposalComment,
    async ({ params, body }, request, reply) => {
      reply.header("cache-control", "no-store");
      const { reader, number } = await bound(request, params.id);
      return deps.proposals.addComment({ ...reader, number, body: body.body });
    },
    transport,
  );
  addContractRoute(
    app,
    API.revokeInterviewProposalAccess,
    async ({ params }, request, reply) => {
      reply.header("cache-control", "no-store");
      const reader = acting(request, params.id);
      const result = await revokeInterviewProposalAccess(
        deps.db,
        params.id,
        reader.principal.userId,
        reader.proposalAccess.loginSessionHash,
        now,
      );
      if (result.changed)
        await recordAuditSafely(
          deps.recordAudit,
          {
            type: "interview-proposal-revoke",
            actor: { userId: reader.principal.userId, tokenId: null, transport: "interview" },
            interviewId: result.identity.id,
            userId: result.identity.userId,
            department: result.identity.department,
          },
          request.log,
        );
      return result.response;
    },
    transport,
  );
}
