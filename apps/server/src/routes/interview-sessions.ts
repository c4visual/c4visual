import {
  ROUTES as API,
  INTERVIEW_NOTICE_VERSION,
  type InterviewSessionResponse,
  type InterviewStatus,
} from "@c4visual/api-contract";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { interviewBudgetState } from "../ai/budget-state.ts";
import type { InterviewDraftService } from "../ai/interview-drafts.ts";
import { invitationOut } from "../ai/invitations.ts";
import { resumeInterviewSession } from "../ai/session-replan.ts";
import type { InterviewSessionStore, SessionSnapshot } from "../ai/session-store.ts";
import type { InterviewReplan } from "../ai/session-types.ts";
import { describeAiSettings } from "../ai/settings.ts";
import { principalOf, requireAuth } from "../auth/access.ts";
import type { Principal } from "../auth/permissions.ts";
import { authorizeChange } from "../auth/permissions.ts";
import type { Database } from "../db/client.ts";
import { interviews } from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import type { ModelService } from "../model/model-service.ts";
import { addContractRoute } from "./descriptors.ts";

/** The statuses whose disclosure read can return a session, the only ones that show a budget. */
const STARTED: readonly InterviewStatus[] = ["active", "paused", "confirmed", "submitting"];

export function registerInterviewSessionRoutes(
  app: FastifyInstance,
  deps: {
    readonly db: Database;
    readonly models: ModelService;
    readonly sessions: InterviewSessionStore;
    readonly keyConfigured: boolean;
    readonly defaultModel: string;
    readonly now?: () => Date;
    readonly replan?: InterviewReplan;
    readonly drafts: InterviewDraftService;
    readonly principal: (request: FastifyRequest) => Promise<Principal | null>;
    /** Email notifications are configured (ADR-0036): only then a begin stores the mail choice. */
    readonly mail?: boolean;
  },
) {
  const owner = (request: FastifyRequest) => requireAuth(request).userId;
  async function access(id: string, request: FastifyRequest, action: "read" | "propose") {
    const snapshot = await deps.sessions.read(id, owner(request));
    const permission = authorizeChange(principalOf(request), {
      action,
      target: "main",
      paths: [`departments/${snapshot.interview.department}/interview.c4v`],
      transport: "interview",
    });
    if (!permission.allowed)
      throw new ApiProblem("forbidden", "Interview access is unavailable", {
        reason: permission.reason,
      });
    return snapshot;
  }
  function loginSessionHash(request: FastifyRequest): string {
    const auth = requireAuth(request);
    if (auth.via !== "session" || auth.sessionHash === undefined)
      throw new ApiProblem("session_required", "An existing login session is required");
    return auth.sessionHash;
  }
  // Only the identity names the session: the response comes from the final disclosure read.
  async function output(
    snapshot: Pick<SessionSnapshot, "interview">,
    request: FastifyRequest,
  ): Promise<InterviewSessionResponse> {
    const availability = await describeAiSettings(
      deps.db,
      deps.keyConfigured,
      deps.defaultModel,
      deps.now?.(),
    );
    // The budget needs only the identity and the settings: read before the disclosure read, and
    // dropped below when that read returns no session. A not yet started or ended interview
    // (an idle tab polls those too) shows no budget, so it runs no budget query.
    const budgetState = STARTED.includes(snapshot.interview.status)
      ? await interviewBudgetState(
          deps.db,
          snapshot.interview.id,
          availability.settings,
          deps.now?.(),
        )
      : undefined;
    // Last disclosure read follows every other await. A cancelled/expired snapshot is never
    // made readable by an unrelated architecture role or another invitation's grant.
    const current = await deps.sessions.readForAuthenticatedParticipant(
      snapshot.interview.id,
      snapshot.interview.userId,
      loginSessionHash(request),
    );
    const row = current.session;
    // An interview that reads documents also needs their switch (ADR-0017, 2026-12-28).
    const aiAvailable =
      availability.aiAvailable &&
      (current.interview.documents.length === 0 || availability.settings.processDraftsEnabled);
    const budget = row === null ? undefined : budgetState;
    return {
      invitation: invitationOut(current.interview),
      aiAvailable,
      dataNotice: availability.dataNotice,
      session:
        row === null
          ? null
          : {
              firstStartedAt: row.firstStartedAt.toISOString(),
              lastParticipantActivityAt: row.lastParticipantActivityAt.toISOString(),
              revision: row.revision,
              generation: row.generation,
              leaseExpiresAt: row.leaseExpiresAt?.toISOString() ?? null,
              turnRunning: row.activeTurnId !== null,
              replanState: row.replanState,
              needsReconfirmation: row.needsReconfirmation,
              noticeAccepted: row.noticeVersion === INTERVIEW_NOTICE_VERSION,
              originalBaseCommit: row.originalBaseCommit,
              acceptedBaseCommit: row.acceptedBaseCommit,
              candidateMainCommit: row.candidateMainCommit,
              contentPrunedAt: row.contentPrunedAt?.toISOString() ?? null,
              transcript: [...row.content.transcript],
              summaries: [...row.content.summaries],
              openPoints: [...row.content.openPoints],
              replanIssues: [...row.replanIssues],
              ...(row.content.draft === undefined
                ? {}
                : { processSummaries: [...row.content.draft.processSummaries] }),
              ...(budget === undefined ? {} : { budget }),
              canOpen:
                aiAvailable &&
                current.interview.status === "active" &&
                row.noticeVersion === INTERVIEW_NOTICE_VERSION &&
                row.content.transcript.length === 0 &&
                row.content.providerHistory.length === 0,
            },
    }; // Deliberate projection: no providerHistory, operations, XML, lease hash or write token.
  }
  const transport = { transport: "interview" } as const;
  addContractRoute(
    app,
    API.interviewSession,
    async ({ params }, request, reply) => {
      reply.header("cache-control", "no-store");
      return output(await deps.sessions.read(params.id, owner(request)), request);
    },
    transport,
  );
  addContractRoute(
    app,
    API.beginInterview,
    async ({ params, body }, request, reply) => {
      reply.header("cache-control", "no-store");
      const snapshot = await access(params.id, request, "propose");
      const compiled = await deps.models.getCompiled("main");
      if (
        compiled?.result.model.elements[`org:${snapshot.interview.department}`]?.kind !==
        "department"
      )
        throw new ApiProblem("not_found", "No such department on main");
      await deps.sessions.begin(
        params.id,
        owner(request),
        body.noticeVersion,
        compiled.commit,
        body.documents,
      );
      // The participant's own choice beside the notice (ADR-0036, default off): stored on their
      // interview once the begin went through. Left out, an earlier choice stays; with mail off
      // nothing is stored, since the notice offered no choice.
      if (deps.mail === true && body.mailNotifications !== undefined) {
        await deps.db
          .update(interviews)
          .set({ mailNotifications: body.mailNotifications })
          .where(and(eq(interviews.id, params.id), eq(interviews.userId, owner(request))));
      }
      return output(await deps.sessions.read(params.id, owner(request)), request);
    },
    transport,
  );
  addContractRoute(
    app,
    API.acquireInterviewWriter,
    async ({ params, body }, request, reply) => {
      reply.header("cache-control", "no-store");
      await access(params.id, request, "propose");
      const result = await deps.sessions.acquire(params.id, owner(request), body);
      return { ...result, leaseExpiresAt: result.leaseExpiresAt.toISOString() };
    },
    transport,
  );
  addContractRoute(
    app,
    API.heartbeatInterviewWriter,
    async ({ params, body }, request, reply) => {
      reply.header("cache-control", "no-store");
      await access(params.id, request, "propose");
      const result = await deps.sessions.heartbeat(params.id, owner(request), body.writer);
      return { leaseExpiresAt: result.leaseExpiresAt.toISOString() };
    },
    transport,
  );
  addContractRoute(
    app,
    API.pauseInterview,
    async ({ params, body }, request, reply) => {
      reply.header("cache-control", "no-store");
      await access(params.id, request, "propose");
      await deps.sessions.pause(params.id, owner(request), body.writer);
      return output(await deps.sessions.read(params.id, owner(request)), request);
    },
    transport,
  );
  addContractRoute(
    app,
    API.resumeInterview,
    async ({ params, body }, request, reply) => {
      reply.header("cache-control", "no-store");
      const controller = new AbortController();
      const aborted = () => controller.abort();
      const closed = () => {
        if (!reply.raw.writableEnded) controller.abort();
      };
      request.raw.once("aborted", aborted);
      reply.raw.once("close", closed);
      if (request.raw.aborted || reply.raw.destroyed) controller.abort();
      try {
        await access(params.id, request, "propose");
        const pinnedMain = await deps.models.resolve("main");
        const snapshot = await resumeInterviewSession({
          store: deps.sessions,
          interviewId: params.id,
          userId: owner(request),
          writer: body.writer,
          pinnedMain,
          loginSessionHash: loginSessionHash(request),
          signal: controller.signal,
          replan:
            deps.replan ??
            deps.drafts.replan(
              {
                userId: owner(request),
                loginSessionHash: loginSessionHash(request),
                principal: () => deps.principal(request),
              },
              body.writer,
            ),
        });
        return output(snapshot, request);
      } finally {
        request.raw.off("aborted", aborted);
        reply.raw.off("close", closed);
      }
    },
    transport,
  );
}
