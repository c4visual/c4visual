import { createHash } from "node:crypto";
import {
  DocumentBatch,
  FileJobParameters,
  type KNOWLEDGE_PICTURE_LOSSES,
  KNOWLEDGE_ZIP_FILES_MAX,
  type KnowledgeEndReason,
  type KnowledgeFileReason,
  type KnowledgeJobKind,
  type KnowledgeJobOffer,
  type KnowledgeJobReason,
  type KnowledgeLane,
  type KnowledgeLost,
  type KnowledgePictureAnswer,
  ProbeBatch,
  SelfTestBatch,
  SelfTestParameters,
} from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { knowledgeJobs } from "../db/schema.ts";
import type { KnowledgeEntrance } from "../knowledge/entrance.ts";
import type { KnowledgeFiles } from "../knowledge/files.ts";
import { cleanPicture, InvalidPicture } from "../pictures/clean.ts";
import { type OnSiteRest, type SiteEntrance, siteJob, siteLookJob } from "./sites.ts";

export type KnowledgeJobRow = typeof knowledgeJobs.$inferSelect;

/**
 * Counts what a handler stores, in the handler's own transaction and as its last step, so that content and job cannot
 * drift apart. It throws when the job is not the run's any more, and the handler lets everything be undone.
 */
export type Within = (tx: Database) => Promise<void>;

/** `ended`: what the job fills has reached a limit and takes nothing more, so trying again helps nobody. */
export type TakenPicture =
  { readonly answer: KnowledgePictureAnswer; readonly kept?: unknown } | "ended";
export type TakenBatch = "stored" | "refused" | "ended";

/**
 * What the server does with what the container sends for one kind of job. Everything it gets is foreign input:
 * a kind that does not know what it was sent refuses it, and the container never learns more than that.
 *
 * A handler opens its transactions itself, because checking may take seconds and holds no connection meanwhile. It locks
 * what the job fills first and the job's row last, through {@link Within}: never the other way round.
 */
export interface KnowledgeJobHandler {
  readonly lane: KnowledgeLane;
  /** Its input is a file that passes through: never given out again. */
  readonly passesInput: boolean;
  /** How long it may wait for the container at most; absent: as long as it takes. */
  readonly maxWaitMs?: number;
  /**
   * The most batches and the most pictures one run may send. A picture whose answer got lost is sent again and counts
   * again, so the limit is not the exact number.
   */
  limits(job: KnowledgeJobRow): { readonly batches: number; readonly pictures: number };
  /** What the container learns about the job. */
  offer(job: KnowledgeJobRow): KnowledgeJobOffer["job"];
  /** Cleans a picture and puts it where the job's batches may name it. */
  addPicture(job: KnowledgeJobRow, bytes: Buffer): Promise<TakenPicture>;
  /** Checks batch `number` and stores it together with `counted`, or not at all. */
  addBatch(
    job: KnowledgeJobRow,
    number: number,
    body: unknown,
    counted: Within,
  ): Promise<TakenBatch>;
  /** What the container does next, for a kind whose steps the server knows. */
  next?(job: KnowledgeJobRow): Promise<object>;
  /**
   * Ends what the job filled, together with `settled`: read to its end, or failed for good. `false`: it is not complete.
   * What has ended before stays as it is; `settled` runs all the same.
   */
  end(
    job: KnowledgeJobRow,
    how: "complete" | "failed",
    settled: Within,
    /** Why it failed. */
    reason?: KnowledgeJobReason,
  ): Promise<boolean>;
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
export const selfTest = (db: Database): KnowledgeJobHandler => ({
  lane: "other",
  passesInput: false,
  maxWaitMs: 5 * 60_000,
  limits: (job) => ({ batches: SelfTestParameters.parse(job.parameters).batches, pictures: 5 }),
  offer: (job) => ({ kind: "self-test", parameters: SelfTestParameters.parse(job.parameters) }),
  async addPicture(_job, bytes) {
    const cleaned = cleanedPicture(bytes);
    if ("lost" in cleaned) return { answer: { lost: cleaned.lost } };
    return { answer: { hash: cleaned.hash }, kept: { picture: cleaned.hash } };
  },
  async addBatch(job, number, body, counted) {
    const parsed = SelfTestBatch.safeParse(body);
    if (!parsed.success) return "refused";
    const { challenge, batches } = SelfTestParameters.parse(job.parameters);
    if (parsed.data.answer !== selfTestAnswer(challenge, number)) return "refused";
    const sent = (job.kept as { readonly picture?: string } | null)?.picture ?? null;
    // Only the last batch names the picture, and only the address the server gave.
    const isLast = number === batches;
    if (parsed.data.picture !== (isLast ? sent : null) || (isLast && sent === null))
      return "refused";
    await db.transaction(counted);
    return "stored";
  },
  async end(job, how, settled) {
    if (how === "complete" && job.lastBatch !== SelfTestParameters.parse(job.parameters).batches)
      return false;
    await db.transaction(settled);
    return true;
  },
});

/** What the server does with what one reader takes out of a file: a {@link KnowledgeJobHandler} without what all files share. */
export type FileReaderHandler = Pick<
  KnowledgeJobHandler,
  "limits" | "addPicture" | "addBatch" | "end"
>;

/** The reader `probe`: one batch that says how long the file was and its SHA-256, kept with the job. */
const probe = (db: Database): FileReaderHandler => ({
  limits: () => ({ batches: 1, pictures: 0 }),
  addPicture: async () => ({ answer: { lost: "type" } }),
  async addBatch(job, _number, body, counted) {
    const parsed = ProbeBatch.safeParse(body);
    if (!parsed.success || parsed.data.bytes !== FileJobParameters.parse(job.parameters).bytes)
      return "refused";
    await db.transaction(async (tx) => {
      await tx.update(knowledgeJobs).set({ kept: parsed.data }).where(eq(knowledgeJobs.id, job.id));
      await counted(tx);
    });
    return "stored";
  },
  async end(job, how, settled) {
    if (how === "complete" && job.lastBatch !== 1) return false;
    await db.transaction(settled);
    return true;
  },
});

/** What people read about a file that did not come through. */
const FILE_REASONS: Readonly<Partial<Record<KnowledgeJobReason, KnowledgeFileReason>>> = {
  "file-too-large": "too-large",
  "file-too-slow": "too-slow",
  "file-needed-again": "needed-again",
};

/** What a lost picture is called on a page, and what the container hears. */
const PICTURE_LOSSES: Readonly<
  Partial<Record<KnowledgeLost["code"], (typeof KNOWLEDGE_PICTURE_LOSSES)[number]>>
> = {
  "picture-type": "type",
  "picture-animated": "animated",
  "picture-too-large": "dimensions",
};

/** One file of an upload (#661): its pages go into the prepared state that is the job's subject, beside those of the other files. */
export const documentFile = (
  files: Pick<KnowledgeFiles, "addPages" | "addPicture" | "end" | "giveUp">,
): FileReaderHandler => ({
  // A batch for each page at most, and one that says how many there are.
  limits: () => ({ batches: 2 * KNOWLEDGE_ZIP_FILES_MAX + 1, pictures: 100_000 }),
  async addPicture(job, bytes) {
    const state = subjectOf(job);
    const taken = await files.addPicture(state, bytes);
    if ("hash" in taken) return { answer: { hash: taken.hash } };
    if ("lost" in taken) return { answer: { lost: PICTURE_LOSSES[taken.lost] ?? "broken" } };
    await files.giveUp(state, taken.limit);
    return "ended";
  },
  async addBatch(job, number, body, counted) {
    const parsed = DocumentBatch.safeParse(body);
    if (!parsed.success) return "refused";
    return files.addPages(subjectOf(job), number, parsed.data, counted);
  },
  end: (job, how, settled, reason) =>
    files.end(subjectOf(job), how, FILE_REASONS[reason ?? "error"] ?? "error", settled),
});

/** What people read about a list that did not come through: the job's own words are for admins. */
const LIST_REASONS: Readonly<Partial<Record<KnowledgeJobReason, KnowledgeEndReason>>> = {
  "file-too-large": "list-too-large",
  "file-too-slow": "list-too-slow",
  "file-needed-again": "list-cut-off",
};

/** The list of tables and columns of a system: its parts go into the prepared state that is the job's subject. */
export const dictionaryFile = (
  entrance: Pick<KnowledgeEntrance, "addTables" | "end" | "holdsTables">,
): FileReaderHandler => ({
  // Each brings a table at least, and how many columns may come the entrance counts.
  limits: () => ({ batches: 100_000, pictures: 0 }),
  addPicture: async () => ({ answer: { lost: "type" } }),
  addBatch: (job, number, body, counted) =>
    entrance.addTables(subjectOf(job), number, body, counted),
  async end(job, how, settled, reason) {
    const state = subjectOf(job);
    if (how === "complete") {
      if (!(await entrance.holdsTables(state))) return false;
      await entrance.end(state, "complete", undefined, { within: settled });
    } else
      await entrance.end(state, "failed", LIST_REASONS[reason ?? "error"] ?? "reader", {
        within: settled,
      });
    return true;
  },
});

function subjectOf({ id, subject }: KnowledgeJobRow): string {
  if (subject === null) throw new Error(`the job ${id} names no state`);
  return subject;
}

/** What is done with a file, by its reader. */
export type FileReaderHandlers = Readonly<Record<FileJobParameters["reader"], FileReaderHandler>>;

/**
 * A file that passes through the server into a process of its own in the container (`file-passage.ts`). What comes back goes to the
 * handler of its reader.
 */
export const fileJob = (readers: FileReaderHandlers): KnowledgeJobHandler => {
  const of = (job: KnowledgeJobRow) => readers[FileJobParameters.parse(job.parameters).reader];
  return {
    lane: "other",
    passesInput: true,
    limits: (job) => of(job).limits(job),
    offer: (job) => ({ kind: "file", parameters: FileJobParameters.parse(job.parameters) }),
    addPicture: (job, bytes) => of(job).addPicture(job, bytes),
    addBatch: (job, number, body, counted) => of(job).addBatch(job, number, body, counted),
    end: (job, ...rest) => of(job).end(job, ...rest),
  };
};

export const knowledgeJobHandlers = (
  db: Database,
  entrance: SiteEntrance & Parameters<typeof dictionaryFile>[0],
  files: Parameters<typeof documentFile>[0],
  onSiteRest?: OnSiteRest,
): Readonly<Record<KnowledgeJobKind, KnowledgeJobHandler>> => ({
  "self-test": selfTest(db),
  file: fileJob({
    probe: probe(db),
    dictionary: dictionaryFile(entrance),
    document: documentFile(files),
  }),
  "site-look": siteLookJob(db),
  site: siteJob(db, entrance, onSiteRest),
});
