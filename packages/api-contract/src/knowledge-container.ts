import { z } from "zod";
import { KnowledgeJobKind, KnowledgeVersion } from "./knowledge-jobs";
import { IsoDateTime } from "./primitives";

// Administration → „Wissens-Container“ (ADR-0053 §3): whether the optional second container is there, and its jobs.

/** The variables that connect the two, for a page that names what to set. */
export const KNOWLEDGE_VARIABLES = {
  profiles: "COMPOSE_PROFILES",
  token: "C4V_KNOWLEDGE_TOKEN",
  tokenFile: "C4V_KNOWLEDGE_TOKEN_FILE",
} as const;

/**
 * `off`: the server has no credential; `waiting`: it has one, and no container has asked yet; `connected`;
 * `unreachable`: it has not asked for a while; `version`: it is of another version and gets no job.
 */
export const KNOWLEDGE_CONTAINER_STATES = [
  "off",
  "waiting",
  "connected",
  "unreachable",
  "version",
] as const;

export const KnowledgeContainerState = z.enum(KNOWLEDGE_CONTAINER_STATES);

export type KnowledgeContainerState = z.infer<typeof KnowledgeContainerState>;

/** Why the search goes by words alone: switched off, no container in touch, one with too little memory, one that reads a file, a model that does not work. `on`: it also goes by meaning. */
export const KNOWLEDGE_MEANING_STATES = [
  "on",
  "off",
  "no-container",
  "memory",
  "busy",
  "broken",
] as const;

export const KNOWLEDGE_JOB_STATUSES = ["waiting", "running", "done", "failed"] as const;

/**
 * Why a job failed: `unreachable` (the container was gone three times without a new batch), `stalled` (it held the
 * job without progress), `refused` (the server did not take what it sent), `error` (the container gave up), `limit` (what it fills reached a limit of the install),
 * `file-too-large` and `file-too-slow` (reading the file took more memory or time than one file may take) and
 * `file-needed-again` (container or server stopped while a file passed through, which nobody keeps).
 */
export const KNOWLEDGE_JOB_REASONS = [
  "unreachable",
  "stalled",
  "refused",
  "error",
  "limit",
  "file-too-large",
  "file-too-slow",
  "file-needed-again",
] as const;

export const KnowledgeJobReason = z.enum(KNOWLEDGE_JOB_REASONS);

export type KnowledgeJobReason = z.infer<typeof KnowledgeJobReason>;

export const KnowledgeJobStatus = z.object({
  id: z.uuid(),
  kind: KnowledgeJobKind,
  status: z.enum(KNOWLEDGE_JOB_STATUSES),
  reason: KnowledgeJobReason.nullable(),
  createdAt: IsoDateTime,
  /** When it was given out for the first time. */
  startedAt: IsoDateTime.nullable(),
  endedAt: IsoDateTime.nullable(),
  /** Batches stored so far. */
  batches: z.int().min(0),
});

export type KnowledgeJobStatus = z.infer<typeof KnowledgeJobStatus>;

/** Answer of `knowledgeContainer` and `startKnowledgeSelfTest`. */
export const KnowledgeContainerResponse = z.object({
  state: KnowledgeContainerState,
  /** Of a connected one: it has not asked for longer than it ever waits, or not since the server started. It may restart, or have gone. */
  quiet: z.boolean(),
  /**
   * The server has just started, and the container may not have asked since: `state` and `quiet` are what is known from
   * before, and nothing to act on yet.
   */
  awaited: z.boolean(),
  /** The search by meaning, which needs the container: `no-container` whenever that is not connected or `quiet`. */
  meaning: z.enum(KNOWLEDGE_MEANING_STATES),
  /** The server's own version. */
  serverVersion: z.string(),
  /** The container's, as of its last contact. */
  version: KnowledgeVersion.nullable(),
  lastContactAt: IsoDateTime.nullable(),
  /**
   * When somebody asked for jobs without the right credential, in the last minutes and with no right request since. It
   * may be the container, or anybody else who reaches the server.
   */
  refusedAt: IsoDateTime.nullable(),
  /** Running jobs first, then the waiting ones, the oldest first. */
  jobs: z.array(KnowledgeJobStatus),
  /** The last self-test that ended. */
  selfTest: KnowledgeJobStatus.nullable(),
});

export type KnowledgeContainerResponse = z.infer<typeof KnowledgeContainerResponse>;
