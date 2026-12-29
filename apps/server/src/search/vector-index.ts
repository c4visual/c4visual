import { existsSync } from "node:fs";
import { Worker } from "node:worker_threads";
import { KNOWLEDGE_VECTOR_BYTES } from "@c4visual/api-contract";
import { sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { searchPassages, searchVectors } from "../db/schema.ts";
import type { VectorAnswer, VectorOrder } from "./vector-worker.ts";
import type { Near, VectorBatch } from "./vectors.ts";

// The vectors of `search_vectors` in the memory of one worker thread (#665): 200,000 passages take 50 MB there. They are read from the database when they are first
// needed, new ones are added as they come, and all are read again after passages have gone.

/** The model whose numbers can be compared. Another one, or other numbers of it, needs another name here: all passages are computed anew then. */
export const SEARCH_MODEL = "snowflake-arctic-embed-m-v2.0 int8 256";

/** The worker's bundle next to `server.mjs` (vite.config.ts `VECTOR_WORKER_FILE`). */
export const VECTOR_WORKER_BUNDLE = "vector-worker.mjs";
/** Vectors read at once. */
const ROWS = 5000;

const workerUrl = () => {
  const bundled = new URL(`./${VECTOR_WORKER_BUNDLE}`, import.meta.url);
  return existsSync(bundled) ? bundled : new URL("./vector-worker-source.ts", import.meta.url);
};

export const pageOwner = (page: number | string) => `p${page}`;
export const documentOwner = (document: string) => `d${document}`;

export interface NewVector {
  readonly passage: number;
  readonly owner: string;
  readonly vector: Uint8Array;
}

export class VectorIndex {
  private readonly db: Database;
  private readonly log: { error(object: object, message: string): void };
  private worker: Worker | undefined;
  private readonly asked = new Map<number, (near: readonly Near[] | null) => void>();
  private lastId = 0;
  /** The reading that is going on. */
  private reading: Promise<boolean> | undefined;
  /** What came while the vectors were read: the reading may have been past them. */
  private meanwhile: VectorBatch[] | undefined;
  /** Passages have gone since the last reading began. */
  private isStale = false;
  /** The worker has them and answers, also while they are read anew. */
  private isLoaded = false;
  private isClosed = false;

  constructor(deps: {
    readonly db: Database;
    readonly log: { error(object: object, message: string): void };
  }) {
    this.db = deps.db;
    this.log = deps.log;
  }

  /** Reads the vectors when that is needed; `false` when it failed, and the next call tries again. */
  load(): Promise<boolean> {
    if (this.reading !== undefined) return this.reading;
    if (this.isLoaded && !this.isStale) return Promise.resolve(true);
    this.isStale = false;
    this.meanwhile = [];
    this.reading = this.read()
      .catch((error: unknown) => {
        this.log.error({ err: error }, "knowledge search: vectors not read");
        return false;
      })
      .then((isRead) => {
        this.reading = undefined;
        this.meanwhile = undefined;
        // More has gone meanwhile: once again. After a failure the next search does that.
        if (isRead && this.isStale) void this.load();
        if (!isRead) this.isStale = true;
        return isRead;
      });
    return this.reading;
  }

  /** Whether a question would be answered at once. */
  get isReady(): boolean {
    return this.isLoaded;
  }

  /** Passages have gone. Until all are read again, a search leaves out what it does not find any more. */
  passagesGone(): void {
    if (!this.isLoaded && this.reading === undefined) return;
    this.isStale = true;
    void this.load();
  }

  add(vectors: readonly NewVector[]): void {
    // Whoever reads later finds them in the database.
    if (vectors.length === 0) return;
    const batch = batchOf(vectors);
    this.meanwhile?.push(batch);
    if (this.isLoaded) this.post({ kind: "add", to: "used", ...batch });
  }

  /** The nearest owners among `allowed`; `null` when the vectors are not there. */
  async nearest(
    question: Int8Array,
    allowed: readonly string[],
    limit: number,
  ): Promise<readonly Near[] | null> {
    if (!this.isLoaded) return null;
    this.lastId += 1;
    const id = this.lastId;
    return new Promise((resolve) => {
      this.asked.set(id, resolve);
      this.post({ kind: "nearest", id, question, allowed, limit });
    });
  }

  async close(): Promise<void> {
    this.isClosed = true;
    await this.worker?.terminate();
  }

  private async read(): Promise<boolean> {
    this.post({ kind: "renew" });
    const { worker } = this;
    let last = 0;
    for (;;) {
      const { rows } = (await this.db.execute(sql`
        select v.passage, p.page, p.document, v.vector from ${searchVectors} v join ${searchPassages} p on p.id = v.passage
        where v.passage > ${last} and v.model = ${SEARCH_MODEL} order by v.passage limit ${ROWS}`)) as unknown as {
        rows: {
          passage: string;
          page: string | null;
          document: string | null;
          vector: Uint8Array;
        }[];
      };
      // Closed, or another worker, which has nothing of what came before.
      if (this.isClosed || this.worker !== worker) return false;
      if (rows.length === 0) break;
      last = Number(rows.at(-1)?.passage);
      const vectors = rows.map(({ passage, page, document, vector }) => ({
        passage: Number(passage),
        owner: page === null ? documentOwner(document ?? "") : pageOwner(page),
        vector,
      }));
      this.post({ kind: "add", to: "new", ...batchOf(vectors) });
    }
    for (const batch of this.meanwhile ?? []) this.post({ kind: "add", to: "new", ...batch });
    this.post({ kind: "use" });
    this.isLoaded = true;
    return true;
  }

  private post(order: VectorOrder): void {
    this.worker ??= this.start();
    this.worker.postMessage(order);
  }

  private start(): Worker {
    const worker = new Worker(workerUrl(), { name: "knowledge-vectors" });
    worker.unref();
    worker.on("message", ({ id, near }: VectorAnswer) => {
      this.asked.get(id)?.(near);
      this.asked.delete(id);
    });
    worker.on("error", (error) => {
      this.log.error({ err: error }, "knowledge search: comparing vectors failed");
    });
    worker.on("exit", () => {
      if (this.worker !== worker) return;
      this.worker = undefined;
      this.isLoaded = false;
      for (const answer of this.asked.values()) answer(null);
      this.asked.clear();
    });
    return worker;
  }
}

function batchOf(vectors: readonly NewVector[]): VectorBatch {
  const numbers = new Int8Array(vectors.length * KNOWLEDGE_VECTOR_BYTES);
  for (const [at, { vector }] of vectors.entries())
    numbers.set(
      new Int8Array(vector.buffer, vector.byteOffset, vector.byteLength),
      at * KNOWLEDGE_VECTOR_BYTES,
    );
  return {
    passages: Float64Array.from(vectors, ({ passage }) => passage),
    owners: vectors.map(({ owner }) => owner),
    vectors: numbers,
  };
}
