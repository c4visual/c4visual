import { createHash } from "node:crypto";
import {
  type KNOWLEDGE_PICTURE_LOSSES,
  type KnowledgeJobKind,
  type KnowledgeJobOffer,
  type KnowledgeLane,
  type KnowledgePictureAnswer,
  SelfTestBatch,
  SelfTestParameters,
} from "@c4visual/api-contract";
import type { Database } from "../db/client.ts";
import type { knowledgeJobs } from "../db/schema.ts";
import { cleanPicture, InvalidPicture } from "../pictures/clean.ts";

export type KnowledgeJobRow = typeof knowledgeJobs.$inferSelect;

/** What a checked picture means for its job; `kept` replaces what the job remembers. */
export interface TakenPicture {
  readonly answer: KnowledgePictureAnswer;
  readonly kept?: unknown;
}

/**
 * What the server does with what the container sends for one kind of job. Everything it gets is foreign input:
 * a kind that does not know what it was sent refuses it (`false`), and the container never learns more than that.
 */
export interface KnowledgeJobHandler {
  readonly lane: KnowledgeLane;
  /** Its input is a file that passes through: never given out again. */
  readonly passesInput: boolean;
  /** How long it may wait for the container at most; absent: as long as it takes. */
  readonly maxWaitMs?: number;
  /** The most batches and the most pictures one run may send. */
  limits(job: KnowledgeJobRow): { readonly batches: number; readonly pictures: number };
  /** What the container learns about the job. */
  offer(job: KnowledgeJobRow): KnowledgeJobOffer["job"];
  /** Cleans a picture and puts it where the job's batches may name it. */
  addPicture(job: KnowledgeJobRow, bytes: Buffer): Promise<TakenPicture>;
  /**
   * Checks a batch, which may take seconds, so no transaction is open and no row locked. Answers what
   * {@link storeBatch} needs, or `null` for a batch it does not take.
   */
  checkBatch(job: KnowledgeJobRow, number: number, body: unknown): Promise<unknown | null>;
  /** Stores a checked batch in the transaction that also counts it. */
  storeBatch(tx: Database, job: KnowledgeJobRow, number: number, checked: unknown): Promise<void>;
  /** Whether everything is there when the container says "done"; ends what the job filled. */
  complete(tx: Database, job: KnowledgeJobRow): Promise<boolean>;
  /** The job failed for good: drops or closes what it filled. */
  failed(tx: Database, job: KnowledgeJobRow): Promise<void>;
}

/** A cleaned picture's address, or why there is none (`pictures/clean.ts`). */
export function cleanedPicture(
  bytes: Buffer,
):
  | { readonly hash: string; readonly picture: ReturnType<typeof cleanPicture> }
  | { readonly lost: (typeof KNOWLEDGE_PICTURE_LOSSES)[number] } {
  try {
    const picture = cleanPicture(bytes);
    return { hash: createHash("sha256").update(picture.bytes).digest("hex"), picture };
  } catch (error) {
    if (error instanceof InvalidPicture) return { lost: error.reason };
    throw error;
  }
}

/** Batches of one self-test. */
export const SELF_TEST_BATCHES = 3;

/** What the container has to answer in batch `number` of a self-test. */
export function selfTestAnswer(challenge: string, number: number): string {
  return createHash("sha256").update(`${challenge}:${number}`).digest("hex");
}

/**
 * The self-test (Administration → „Wissens-Container“): a job, a picture and some batches travel the whole way. The
 * container proves with each batch that it got the job's random number, and with the last one that it got the
 * address of the picture as the server cleaned it. Nothing of it is kept.
 */
export const selfTest: KnowledgeJobHandler = {
  lane: "other",
  passesInput: false,
  maxWaitMs: 5 * 60_000,
  limits: (job) => ({ batches: SelfTestParameters.parse(job.parameters).batches, pictures: 1 }),
  offer: (job) => ({ kind: "self-test", parameters: SelfTestParameters.parse(job.parameters) }),
  async addPicture(_job, bytes) {
    const cleaned = cleanedPicture(bytes);
    if ("lost" in cleaned) return { answer: { lost: cleaned.lost } };
    return { answer: { hash: cleaned.hash }, kept: { picture: cleaned.hash } };
  },
  async checkBatch(job, number, body) {
    const parsed = SelfTestBatch.safeParse(body);
    if (!parsed.success) return null;
    const { challenge, batches } = SelfTestParameters.parse(job.parameters);
    if (parsed.data.answer !== selfTestAnswer(challenge, number)) return null;
    const sent = (job.kept as { readonly picture?: string } | null)?.picture ?? null;
    // Only the last batch names the picture, and only the address the server gave.
    const expected = number === batches ? sent : null;
    if (parsed.data.picture !== expected || (number === batches && sent === null)) return null;
    return parsed.data;
  },
  async storeBatch() {},
  async complete(_tx, job) {
    return job.lastBatch === SelfTestParameters.parse(job.parameters).batches;
  },
  async failed() {},
};

export const KNOWLEDGE_JOB_HANDLERS: Readonly<Record<KnowledgeJobKind, KnowledgeJobHandler>> = {
  "self-test": selfTest,
};
