import {
  KNOWLEDGE_LEASE_HEADER,
  KNOWLEDGE_VERSION_HEADER,
  type KnowledgeRefusal,
  KnowledgeVersion,
} from "@c4visual/api-contract";
import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { safeEqual } from "../auth/password.ts";
import type { ContainerPresence } from "./presence.ts";
import type { HeldJob, KnowledgeJobs } from "./service.ts";

/** Waiting requests at once: one per lane and one for texts, and as many again while a container is replaced. */
export const KNOWLEDGE_MAX_WAITING = 6;
/** Other requests at once: they may carry a picture or a batch, which stand in memory. */
export const KNOWLEDGE_MAX_REQUESTS = 8;

const STATUS: Readonly<Record<KnowledgeRefusal["refused"], number>> = {
  credential: 401,
  "not-set-up": 401,
  version: 409,
  busy: 429,
  closing: 503,
  "lease-lost": 409,
  "no-input": 409,
  gap: 409,
  batch: 422,
  limit: 422,
  incomplete: 422,
};

/**
 * Runs `then` once when the request is over, however it ends. The answer's `close` alone is not enough: for one that waits
 * behind another on the same connection Node never emits it when the connection goes away first.
 */
export function whenOver(request: FastifyRequest, reply: FastifyReply, then: () => void): void {
  const { socket } = request.raw;
  let isOver = false;
  const over = () => {
    if (isOver) return;
    isOver = true;
    reply.raw.off("close", over);
    socket.off("close", over);
    then();
  };
  reply.raw.once("close", over);
  socket.once("close", over);
  if (socket.destroyed) over();
}

/** Answers the container with a fixed code. */
export function refuse(reply: FastifyReply, refusal: KnowledgeRefusal): FastifyReply {
  return reply.code(STATUS[refusal.refused]).send(refusal);
}

const JobParams = z.object({ id: z.uuid() });
const Lease = z.uuid();

/** The run a request names, by its address and its header; `null` when either is not of the right form. */
export function heldJobOf(request: FastifyRequest): HeldJob | null {
  const params = JobParams.safeParse(request.params);
  const lease = Lease.safeParse(request.headers[KNOWLEDGE_LEASE_HEADER]);
  return params.success && lease.success ? { id: params.data.id, lease: lease.data } : null;
}

/**
 * What a request of the knowledge container must have before its body is read (`registerAccessControl`), in this
 * order: the credential, the server's version, a place among the requests of the moment and, on the routes of a
 * job, the job itself. So somebody who has the credential but no job gets nothing expensive done.
 */
export function knowledgeGuard(deps: {
  readonly token: string | null;
  readonly version: string;
  readonly presence: ContainerPresence;
  readonly jobs: KnowledgeJobs;
  readonly closing: AbortSignal;
}): (request: FastifyRequest, reply: FastifyReply) => Promise<FastifyReply | undefined> {
  const open = { waiting: 0, other: 0 };
  return async (request, reply) => {
    const { authorization } = request.headers;
    const token = /^Bearer (\S+)$/.exec(authorization ?? "")?.[1];
    if (deps.token === null || token === undefined || !safeEqual(token, deps.token)) {
      deps.presence.refused();
      return refuse(reply, { refused: deps.token === null ? "not-set-up" : "credential" });
    }
    const version = KnowledgeVersion.safeParse(request.headers[KNOWLEDGE_VERSION_HEADER]);
    if (!version.success || !deps.presence.seen(version.data)) {
      return refuse(reply, { refused: "version", server: deps.version });
    }
    if (deps.closing.aborted) return refuse(reply, { refused: "closing" });
    const isJob = "id" in ((request.params ?? {}) as object);
    const kind = isJob ? "other" : "waiting";
    if (open[kind] >= (isJob ? KNOWLEDGE_MAX_REQUESTS : KNOWLEDGE_MAX_WAITING)) {
      return refuse(reply, { refused: "busy" });
    }
    open[kind] += 1;
    whenOver(request, reply, () => {
      open[kind] -= 1;
    });
    if (!isJob) return undefined;
    const held = heldJobOf(request);
    if (held !== null && (await deps.jobs.holds(held))) return undefined;
    return refuse(reply, { refused: "lease-lost" });
  };
}
