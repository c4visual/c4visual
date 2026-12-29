import { z } from "zod";
import { KNOWLEDGE_BATCH_LIMITS, KnowledgeLost } from "./knowledge";
import { KnowledgeSiteParameters, MediaWikiRun } from "./knowledge-site";
import { PictureHash } from "./pictures";

// What the knowledge container and the server say to each other (ADR-0053 §3). The container asks, the server
// never calls it. Everything the container sends is foreign input: strict shapes, numbers and fixed codes, no
// free text. These are no routes of the REST API: only the container's credential opens them.

/** Everything the container may ask lies below this, so that a reverse proxy closes it with one rule. */
export const KNOWLEDGE_JOBS_PREFIX = "/internal/knowledge";

export const KNOWLEDGE_JOBS_PATHS = {
  wait: `${KNOWLEDGE_JOBS_PREFIX}/jobs/wait`,
  renew: `${KNOWLEDGE_JOBS_PREFIX}/jobs/:id/renew`,
  next: `${KNOWLEDGE_JOBS_PREFIX}/jobs/:id/next`,
  /** The one request that is a GET: the file that passes through, as raw bytes, once. */
  input: `${KNOWLEDGE_JOBS_PREFIX}/jobs/:id/input`,
  picture: `${KNOWLEDGE_JOBS_PREFIX}/jobs/:id/pictures`,
  batch: `${KNOWLEDGE_JOBS_PREFIX}/jobs/:id/batches/:number`,
  end: `${KNOWLEDGE_JOBS_PREFIX}/jobs/:id/end`,
  /** No job: the texts the search by meaning needs numbers for (`KnowledgeTextsRequest`). */
  texts: `${KNOWLEDGE_JOBS_PREFIX}/texts/next`,
} as const;

/** Beside `authorization: Bearer <credential>`: the version on every request, the lease on those of a job. */
export const KNOWLEDGE_VERSION_HEADER = "x-c4visual-version";
export const KNOWLEDGE_LEASE_HEADER = "x-c4visual-lease";

/** Bytes of one batch as JSON. */
export const KNOWLEDGE_BATCH_BYTES = 4 * 1024 * 1024;

/** The shortest credential both sides take. */
export const KNOWLEDGE_TOKEN_MIN_LENGTH = 32;

/** Milliseconds both sides reckon with. */
export const KNOWLEDGE_TIMES = {
  /** How long the server holds a waiting request open. */
  wait: 25_000,
  /** How long a job belongs to the container without a sign of life. */
  lease: 60_000,
  /** How often the container renews it. */
  renew: 15_000,
  /** How long a job may be renewed without a new batch or picture. */
  stall: 10 * 60_000,
} as const;

/** A version as {@link KNOWLEDGE_VERSION_HEADER} carries it; it reaches the log and the page for admins. */
export const KnowledgeVersion = z.string().regex(/^[0-9A-Za-z.+-]{1,64}$/);

/** The container works on one job of each lane at a time: a long wiki run holds up no file. */
export const KNOWLEDGE_LANES = ["wiki", "other"] as const;

export const KnowledgeLane = z.enum(KNOWLEDGE_LANES);

export type KnowledgeLane = z.infer<typeof KnowledgeLane>;

export const KNOWLEDGE_JOB_KINDS = ["self-test", "file", "site-look", "site"] as const;

export const KnowledgeJobKind = z.enum(KNOWLEDGE_JOB_KINDS);

export type KnowledgeJobKind = z.infer<typeof KnowledgeJobKind>;

/** The self-test: batches made from a random number, the last one names a picture sent before. */
export const SelfTestParameters = z.strictObject({
  challenge: z.string().regex(/^[0-9a-f]{64}$/),
  batches: z.int().min(1).max(10),
});

export type SelfTestParameters = z.infer<typeof SelfTestParameters>;

export const SelfTestBatch = z.strictObject({
  /** SHA-256 of `<challenge>:<number>`, in hex. */
  answer: z.string().regex(/^[0-9a-f]{64}$/),
  picture: PictureHash.nullable(),
});

export type SelfTestBatch = z.infer<typeof SelfTestBatch>;

/**
 * What is done with a file. `probe` reads nothing out of it: it says how long the file is and its SHA-256. `dictionary` reads the list of
 * tables and columns of a system (`DictionaryBatch`).
 */
export const KNOWLEDGE_FILE_READERS = ["probe", "dictionary", "pdf"] as const;

const fileBytes = z
  .int()
  .positive()
  .max(1024 ** 3);

/** A file somebody uploads, on its way through the server into a process of its own in the container. Each reader may have fields of its own. */
export const FileJobParameters = z.discriminatedUnion("reader", [
  z.strictObject({ reader: z.literal("probe"), bytes: fileBytes }),
  z.strictObject({ reader: z.literal("dictionary"), bytes: fileBytes }),
  z.strictObject({
    reader: z.literal("pdf"),
    bytes: fileBytes,
    /** A person has confirmed for this file that its licence or a contract allows a copy, though the file says "copying not allowed". */
    copyAllowed: z.boolean(),
    /** Whether its pictures come along. */
    pictures: z.boolean(),
  }),
]);

export type FileJobParameters = z.infer<typeof FileJobParameters>;

/** The one batch of the reader `probe`. */
export const ProbeBatch = z.strictObject({
  bytes: z.int().min(0),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

export type ProbeBatch = z.infer<typeof ProbeBatch>;

/** The most pages of one file. Reckoned: 2,000 pages took 10 seconds (#658). */
export const KNOWLEDGE_FILE_PAGES = 5000;

/**
 * Why a file is not read. `restricted`: a PDF file that opens without a password and says that its text must not be copied; nothing but this is
 * known of it until a person has confirmed the right to do so.
 */
export const KNOWLEDGE_FILE_PROBLEMS = [
  "type",
  "damaged",
  "encrypted",
  "restricted",
  "too-many-pages",
] as const;

/** One page of a PDF file. What it is called in its source, and where it stands, the server makes of the file and these numbers. */
export const PdfPage = z.strictObject({
  number: z.int().min(1).max(KNOWLEDGE_FILE_PAGES),
  /** The page its chapter begins on, by the file's outline; an earlier one. */
  chapter: z.int().min(1).max(KNOWLEDGE_FILE_PAGES).nullable(),
  title: z.string().min(1).max(KNOWLEDGE_BATCH_LIMITS.title).nullable(),
  text: z.string().max(KNOWLEDGE_BATCH_LIMITS.text),
  tables: z.int().min(0).max(10_000),
  lost: z.array(KnowledgeLost).max(20),
});

export type PdfPage = z.infer<typeof PdfPage>;

/** A batch of the reader `pdf`: pages in their order, and as the last one how many the file has, or alone why it was not read. */
export const PdfBatch = z.union([
  z.strictObject({ pages: z.array(PdfPage).min(1).max(KNOWLEDGE_BATCH_LIMITS.pages) }),
  z.strictObject({ total: z.int().min(1).max(KNOWLEDGE_FILE_PAGES) }),
  z.strictObject({ problem: z.enum(KNOWLEDGE_FILE_PROBLEMS) }),
]);

export type PdfBatch = z.infer<typeof PdfBatch>;
/** The reading of a site; `hasRead`: a run before this one has read pages of it. */
export const SiteJobParameters = KnowledgeSiteParameters.extend({
  hasRead: z.boolean(),
  /** Over its interface; `null`: page by page. */
  mediaWiki: MediaWikiRun.nullable().default(null),
  /** Its list is on the server already. */
  hasList: z.boolean().default(false),
});

export type SiteJobParameters = z.infer<typeof SiteJobParameters>;

export const WaitForJobRequest = z.strictObject({ lane: KnowledgeLane });

/** A job for the container. `next` is the number of the batch it goes on with. */
export const KnowledgeJobOffer = z.object({
  id: z.uuid(),
  lease: z.uuid(),
  next: z.int().positive(),
  job: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("self-test"), parameters: SelfTestParameters }),
    z.object({ kind: z.literal("file"), parameters: FileJobParameters }),
    z.object({ kind: z.literal("site-look"), parameters: KnowledgeSiteParameters }),
    z.object({ kind: z.literal("site"), parameters: SiteJobParameters }),
  ]),
});

export type KnowledgeJobOffer = z.infer<typeof KnowledgeJobOffer>;

export const KnowledgeJobParams = z.strictObject({ id: z.uuid() });

export const KnowledgeBatchParams = z.strictObject({
  id: z.uuid(),
  number: z.coerce.number().int().min(1).max(10_000_000),
});

/** Why the server kept no picture; the job goes on without it. */
export const KNOWLEDGE_PICTURE_LOSSES = [
  "type",
  "broken",
  "animated",
  "dimensions",
  "refused",
] as const;

export const KnowledgePictureAnswer = z.union([
  z.object({ hash: PictureHash }),
  z.object({ lost: z.enum(KNOWLEDGE_PICTURE_LOSSES) }),
]);

export type KnowledgePictureAnswer = z.infer<typeof KnowledgePictureAnswer>;

/**
 * Why the container gave a job up: the server took no batch, something went wrong, the file was not to be read in the
 * memory or in the time one file may take, or it did not arrive whole.
 */
export const KNOWLEDGE_FAILURES = [
  "refused",
  "error",
  "file-too-large",
  "file-too-slow",
  "file-needed-again",
] as const;

export const EndJobRequest = z.discriminatedUnion("outcome", [
  z.strictObject({ outcome: z.literal("done") }),
  z.strictObject({ outcome: z.literal("failed"), reason: z.enum(KNOWLEDGE_FAILURES) }),
]);

export type EndJobRequest = z.infer<typeof EndJobRequest>;

/**
 * Why the server refused a request of the container:
 *
 * - `credential`: missing or wrong. `not-set-up`: the server has none itself.
 * - `version`: the two are of different versions; the answer names the server's.
 * - `busy`: too many requests at once. `closing`: the server stops.
 * - `lease-lost`: the job is not the container's any more; it drops it.
 * - `no-input`: there is no file for the job, or it has been fetched already.
 * - `gap`: a batch whose number does not follow. `batch`: one the job does not take. `limit`: more batches or
 *   pictures than the job may have. `incomplete`: "done", but something is missing.
 */
export const KNOWLEDGE_REFUSALS = [
  "credential",
  "not-set-up",
  "version",
  "busy",
  "closing",
  "lease-lost",
  "no-input",
  "gap",
  "batch",
  "limit",
  "incomplete",
] as const;

export const KnowledgeRefusal = z.object({
  refused: z.enum(KNOWLEDGE_REFUSALS),
  /** The server's version, with `version`. */
  server: KnowledgeVersion.optional(),
});

export type KnowledgeRefusal = z.infer<typeof KnowledgeRefusal>;
