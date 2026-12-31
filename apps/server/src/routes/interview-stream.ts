import { PassThrough } from "node:stream";
import { ROUTES as API, type InterviewStreamEvent } from "@c4visual/api-contract";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { InterviewAgent } from "../ai/interview-agent.ts";
import type { InterviewDraftActor, InterviewDraftService } from "../ai/interview-drafts.ts";
import { InterviewEventWriter, interviewTextChunks } from "../ai/interview-event-writer.ts";
import type { InterviewSessionStore } from "../ai/session-store.ts";
import { requireAuth } from "../auth/access.ts";
import { authorizeChange, type Principal } from "../auth/permissions.ts";
import { hashToken } from "../auth/sessions.ts";
import { ApiProblem } from "../errors.ts";
import type { Stopping } from "../stopping.ts";
import { addContractRoute, RESPONSE_STARTED } from "./descriptors.ts";

/** Only explicit protocol codes, never an upstream message/details object or stack. */
function failureReason(error: unknown): Extract<InterviewStreamEvent, { type: "error" }>["reason"] {
  if (!(error instanceof ApiProblem)) return "unavailable";
  if (error.code === "bad_request") return "invalid_request";
  if (error.code === "conflict" && typeof error.details === "object" && error.details !== null) {
    const reason: unknown = Reflect.get(error.details, "reason");
    switch (reason) {
      case "request_changed":
      case "revision_changed":
      case "turn_running":
      case "not_ready":
      case "writer_lost":
        return reason;
    }
  }
  return "unavailable";
}

export function registerInterviewStreamRoutes(
  app: FastifyInstance,
  deps: {
    readonly stopping: Pick<Stopping, "first">;
    readonly agent: InterviewAgent;
    readonly sessions: InterviewSessionStore;
    readonly drafts: InterviewDraftService;
    readonly principal: (request: FastifyRequest) => Promise<Principal | null>;
    readonly now?: () => Date;
  },
): void {
  let closing = false;
  const active = new Set<AbortController>();
  deps.stopping.first(() => {
    closing = true;
    for (const controller of active) controller.abort();
  });
  addContractRoute(
    app,
    API.interviewTurn,
    async ({ params, body }, request, reply) => {
      // Auth may have awaited SQL before the stop. Never enter a new turn after its abort sweep.
      if (closing) throw new ApiProblem("service_unavailable", "Interview streaming is closing");
      const auth = requireAuth(request);
      if (auth.via !== "session" || auth.sessionHash === undefined)
        throw new ApiProblem("session_required", "Login required");
      const actor: InterviewDraftActor = {
        userId: auth.userId,
        loginSessionHash: auth.sessionHash,
        principal: () => deps.principal(request),
      };
      const controller = new AbortController();
      active.add(controller);
      const output = new PassThrough({ highWaterMark: 8192 });
      const abort = () => controller.abort();
      const close = () => {
        if (!reply.raw.writableEnded) abort();
      };
      request.raw.once("aborted", abort);
      reply.raw.once("close", close);
      const timeout = setTimeout(abort, 600_000);
      let turnId: string | null = null;
      let revision = body.revision;
      let incompleteUnicode = "";
      const guard = async (event?: Pick<InterviewStreamEvent, "type" | "turnId">) => {
        const nonterminal =
          event !== undefined && ["started", "text", "tool", "draft"].includes(event.type);
        if (controller.signal.aborted) throw new ApiProblem("conflict", "Stream ended");
        const principal = await actor.principal();
        if (principal === null || principal.userId !== actor.userId || principal.tokenId !== null)
          throw new ApiProblem("unauthenticated", "Login ended");
        // Last asynchronous disclosure boundary: current exact login and canonical lifetime,
        // locked, without the session's content. Its locked policy is the AI check: no
        // separate settings read, and a disable committed before the lock stops the event.
        const snapshot = await deps.sessions.readForDisclosure(
          params.id,
          actor.userId,
          actor.loginSessionHash,
        );
        if (nonterminal && !snapshot.policy.enabled)
          throw new ApiProblem("forbidden", "Interview AI stopped");
        const row = snapshot.session;
        if (
          !row ||
          (nonterminal && row.activeTurnId !== event?.turnId) ||
          snapshot.interview.status !== "active" ||
          row.generation !== body.writer.generation ||
          row.leaseHash !== hashToken(body.writer.token) ||
          row.leaseExpiresAt === null ||
          row.leaseExpiresAt <= (deps.now?.() ?? new Date()) ||
          !authorizeChange(principal, {
            action: "propose",
            transport: "interview",
            target: "main",
            paths: [`departments/${snapshot.interview.department}/interview.c4v`],
          }).allowed
        )
          throw new ApiProblem("forbidden", "Interview access ended");
        return { revision: row.revision };
      };
      const events = new InterviewEventWriter({ output, signal: controller.signal, guard });
      const identity = () => ({
        interviewId: params.id,
        requestId: body.requestId,
        turnId,
        revision,
      });
      try {
        if (request.raw.aborted || reply.raw.destroyed) abort();
        // Keep ordinary status/error behavior before choosing streaming response headers.
        await deps.sessions.checkWriter(params.id, actor.userId, body.writer);
        await guard();
        if (controller.signal.aborted) throw new ApiProblem("conflict", "Stream ended");
        reply.header("cache-control", "no-store").header("x-accel-buffering", "no");
        reply.type("text/event-stream; charset=utf-8").send(output);
        try {
          const result = await deps.agent.turn({
            id: params.id,
            actor,
            ...body,
            signal: controller.signal,
            observe: async (event, signal) => {
              turnId = event.turnId;
              revision = event.revision;
              if (event.type === "draft") {
                const current = await deps.drafts.preview(actor, params.id, signal);
                if (signal.aborted || controller.signal.aborted) throw new Error("Stream ended");
                revision = current.revision;
                await events.send(
                  {
                    ...identity(),
                    turnId: event.turnId,
                    type: "draft",
                    stale: current.stale,
                    previewAvailable: current.preview !== null,
                  },
                  signal,
                );
              } else {
                await events.send({ ...identity(), ...event }, signal);
              }
            },
            onText: async (delta, signal) => {
              let text = incompleteUnicode + delta;
              incompleteUnicode = "";
              const last = text.charCodeAt(text.length - 1);
              if (last >= 0xd800 && last <= 0xdbff) {
                incompleteUnicode = text.slice(-1);
                text = text.slice(0, -1);
              }
              for (const chunk of interviewTextChunks(text)) {
                if (turnId === null || signal.aborted) throw new Error("Stream ended");
                await events.send({ ...identity(), turnId, type: "text", text: chunk }, signal);
              }
            },
          });
          turnId = result.turnId;
          revision = result.revision;
          if (incompleteUnicode) throw new Error("Incomplete stream text");
          await events.send({
            ...identity(),
            turnId,
            type: "complete",
            outcome: result.kind,
            turnRevision: result.revision,
            ...(result.reason ? { reason: result.reason } : {}),
            ...(result.budgetScope ? { budgetScope: result.budgetScope } : {}),
          });
        } catch (error) {
          if (!controller.signal.aborted) {
            try {
              await events.send({
                ...identity(),
                type: "error",
                reason: failureReason(error),
              });
            } catch {
              /* Permission/connection loss withholds even the minimal event. */
            }
          }
        }
        if (!output.destroyed) output.end();
        // Never the reply: after a disconnect it would never resolve (descriptors.ts).
        return RESPONSE_STARTED;
      } finally {
        active.delete(controller);
        clearTimeout(timeout);
        controller.abort();
        request.raw.off("aborted", abort);
        reply.raw.off("close", close);
        // A disconnect cancels only this request; never cancel another tab's newer turn.
        if (reply.raw.destroyed && !output.destroyed) output.destroy();
      }
    },
    // Never compressed: a compressing stream would hold events back.
    { transport: "interview", bodyLimit: 100_000, compress: false },
  );
}
