import { randomBytes, randomUUID } from "node:crypto";
import {
  type EndJobRequest,
  KNOWLEDGE_TIMES,
  type KnowledgeJobKind,
  type KnowledgeJobOffer,
  type KnowledgeJobReason,
  type KnowledgeJobStatus,
  type KnowledgeLane,
  type KnowledgePictureAnswer,
  type KnowledgeRefusal,
} from "@c4visual/api-contract";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  notInArray,
  sql,
} from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { findErrorCode } from "../db/errors.ts";
import { knowledgeJobs } from "../db/schema.ts";
import {
  type KnowledgeJobHandler,
  type KnowledgeJobRow,
  SELF_TEST_BATCHES,
  type TakenBatch,
} from "./kinds.ts";
import { Seldom } from "./seldom.ts";

/** How often leases are looked at. */
export const KNOWLEDGE_WATCH_MS = 5_000;
/** Failures in a row without a new batch that end a job. */
export const KNOWLEDGE_MAX_FAILURES = 3;
/** How long an ended job is listed. */
const KEEP_MS = 30 * 24 * 60 * 60_000;
/** How often ended jobs are deleted. */
const PRUNE_MS = 60 * 60_000;

const UNIQUE_VIOLATION: ReadonlySet<string> = new Set(["23505"]);
const OPEN = ["waiting", "running"] as const;

/** A request of the container that the server does not take: a fixed code, nothing else. */
export class KnowledgeRefused extends Error {
  readonly refusal: KnowledgeRefusal["refused"];
  constructor(refusal: KnowledgeRefusal["refused"]) {
    super(refusal);
    this.name = "KnowledgeRefused";
    this.refusal = refusal;
  }
}

/** Which run of which job a request belongs to. */
export interface HeldJob {
  readonly id: string;
  readonly lease: string;
}

export interface KnowledgeJobsOptions {
  readonly db: Database;
  readonly log: {
    info(object: object, message: string): void;
    warn(object: object, message: string): void;
    error(object: object, message: string): void;
  };
  readonly now?: () => Date;
  /** Whether container and server are of different versions just now (`ContainerPresence.isUpdating`). */
  readonly isUpdating?: () => boolean;
  /** Tests bring kinds of their own. */
  readonly handlers: Readonly<Record<KnowledgeJobKind, KnowledgeJobHandler>>;
}

/**
 * The jobs of the knowledge container (ADR-0053 §3): the one writer of `knowledge_jobs`. A job belongs to the
 * container for as long as it renews its lease and gets on; otherwise it waits again and goes on after the last
 * stored batch. Leases run out only while this process was watching, so a stop of the server or of its database is
 * no failure of the container.
 */
export class KnowledgeJobs {
  readonly #options: KnowledgeJobsOptions;
  readonly #handlers: Readonly<Record<KnowledgeJobKind, KnowledgeJobHandler>>;
  readonly #waiting = new Set<() => void>();
  readonly #errors = new Seldom(60_000);
  #watchedAt: number | null = null;
  #prunedAt = 0;
  #closed = false;

  constructor(options: KnowledgeJobsOptions) {
    this.#options = options;
    this.#handlers = options.handlers;
  }

  #now(): Date {
    return this.#options.now?.() ?? new Date();
  }

  // ------------------------------------------------------------------------------------- the server's side

  /** Puts a job in the line and wakes the container. */
  async add(job: {
    readonly kind: KnowledgeJobKind;
    readonly parameters: unknown;
    readonly subject?: string;
    readonly createdBy: string | null;
    /** The transaction in which what it fills comes into being. */
    readonly tx?: Database;
  }): Promise<string> {
    const handler = this.#handlers[job.kind];
    const [row] = await (job.tx ?? this.#options.db)
      .insert(knowledgeJobs)
      .values({
        kind: job.kind,
        lane: handler.lane,
        passesInput: handler.passesInput,
        parameters: job.parameters,
        subject: job.subject ?? null,
        createdBy: job.createdBy,
        createdAt: this.#now(),
      })
      .returning({ id: knowledgeJobs.id });
    if (row === undefined) throw new Error("insert of a knowledge job returned no row");
    this.#wake();
    return row.id;
  }

  /** Starts a self-test, unless one waits or runs. */
  async addSelfTest(createdBy: string | null): Promise<void> {
    const parameters = { challenge: randomBytes(32).toString("hex"), batches: SELF_TEST_BATCHES };
    try {
      await this.add({ kind: "self-test", parameters, createdBy });
    } catch (error) {
      if (findErrorCode(error, UNIQUE_VIOLATION) === undefined) throw error;
    }
  }

  /** Whether a job of `kind` waits or runs. */
  async isOpen(kind: KnowledgeJobKind): Promise<boolean> {
    const [row] = await this.#options.db
      .select({ id: knowledgeJobs.id })
      .from(knowledgeJobs)
      .where(and(eq(knowledgeJobs.kind, kind), inArray(knowledgeJobs.status, [...OPEN])))
      .limit(1);
    return row !== undefined;
  }

  /** The file of `job` is still on its way, which the server itself sees: a slow line is no run that stands still. */
  async progressed(job: string): Promise<void> {
    await this.#options.db
      .update(knowledgeJobs)
      .set({ progressAt: this.#now() })
      .where(and(eq(knowledgeJobs.id, job), eq(knowledgeJobs.status, "running")));
  }

  /** The file of `job` did not arrive whole: it ends at once, whoever holds it. */
  async cutOff(job: string): Promise<void> {
    const [row] = await this.#options.db
      .select()
      .from(knowledgeJobs)
      .where(and(eq(knowledgeJobs.id, job), inArray(knowledgeJobs.status, [...OPEN])));
    if (row !== undefined) await this.#aside(row, this.#endFailed(row, "file-needed-again"));
    this.#wake();
  }

  /** Ends the job that fills `subject`, because a person says so. Its run hears of it with the next thing it sends. */
  async stop(subject: string): Promise<void> {
    await this.#options.db
      .update(knowledgeJobs)
      .set({ status: "done", endedAt: this.#now(), ...NO_LEASE })
      .where(and(eq(knowledgeJobs.subject, subject), inArray(knowledgeJobs.status, [...OPEN])));
    this.#wake();
  }

  /** What the jobs that wait or run fill: it must stay until they have ended. */
  async heldSubjects(db: Database = this.#options.db): Promise<ReadonlySet<string>> {
    const rows = await db
      .select({ subject: knowledgeJobs.subject })
      .from(knowledgeJobs)
      .where(and(isNotNull(knowledgeJobs.subject), inArray(knowledgeJobs.status, [...OPEN])));
    return new Set(rows.flatMap(({ subject }) => (subject === null ? [] : [subject])));
  }

  /** What an admin sees: the open jobs and the last self-test that ended. */
  async list(): Promise<{
    readonly jobs: KnowledgeJobStatus[];
    readonly selfTest: KnowledgeJobStatus | null;
  }> {
    const { db } = this.#options;
    const open = await db
      .select()
      .from(knowledgeJobs)
      .where(inArray(knowledgeJobs.status, [...OPEN]))
      .orderBy(asc(knowledgeJobs.createdAt), asc(knowledgeJobs.id));
    const [last] = await db
      .select()
      .from(knowledgeJobs)
      .where(and(eq(knowledgeJobs.kind, "self-test"), isNotNull(knowledgeJobs.endedAt)))
      .orderBy(desc(knowledgeJobs.endedAt))
      .limit(1);
    const running = open.filter((job) => job.status === "running");
    const waiting = open.filter((job) => job.status === "waiting");
    return {
      jobs: [...running, ...waiting].map(statusOf),
      selfTest: last === undefined ? null : statusOf(last),
    };
  }

  // ---------------------------------------------------------------------------------- the container's side

  /**
   * The next job of `lane`, or `null` after a while without one, when `signal` ends the wait and when the server
   * stops.
   */
  async wait(lane: KnowledgeLane, signal: AbortSignal): Promise<KnowledgeJobOffer | null> {
    const until = performance.now() + KNOWLEDGE_TIMES.wait;
    while (!this.#closed && !signal.aborted) {
      // Registered before the look, so a job added in between wakes this wait.
      const { woken, forget } = this.#woken(until - performance.now(), signal);
      try {
        const offer = await this.#give(lane);
        if (offer !== null) {
          if (!signal.aborted && !this.#closed) return offer;
          // Nobody is there to take it: the next one gets it, and it is no failure.
          await this.#giveBack(offer);
          return null;
        }
        if (performance.now() >= until) return null;
        await woken;
      } finally {
        forget();
      }
    }
    return null;
  }

  /** Whether `held` is the run that holds the job now, before anything else of its request is read. */
  async holds(held: HeldJob): Promise<boolean> {
    const [row] = await this.#options.db
      .select({ id: knowledgeJobs.id })
      .from(knowledgeJobs)
      .where(this.#mine(held))
      .limit(1);
    return row !== undefined;
  }

  /** A sign of life. A run that does not get on is not renewed any more. */
  async renew(held: HeldJob): Promise<void> {
    const now = this.#now();
    const renewed = await this.#options.db
      .update(knowledgeJobs)
      .set({ leaseUntil: new Date(now.getTime() + KNOWLEDGE_TIMES.lease) })
      .where(
        and(
          this.#mine(held),
          gt(knowledgeJobs.progressAt, new Date(now.getTime() - KNOWLEDGE_TIMES.stall)),
        ),
      )
      .returning({ id: knowledgeJobs.id });
    if (renewed.length === 0) throw new KnowledgeRefused("lease-lost");
  }

  async addPicture(held: HeldJob, bytes: Buffer): Promise<KnowledgePictureAnswer> {
    const { db } = this.#options;
    const now = this.#now();
    const [before] = await db.select().from(knowledgeJobs).where(this.#mine(held)).limit(1);
    if (before === undefined) throw new KnowledgeRefused("lease-lost");
    const handler = this.#handlers[before.kind];
    // Counted before the work, so pictures sent at the same time cannot pass the limit together. One too many
    // is no progress, or it would keep the job for ever.
    const [job] = await db
      .update(knowledgeJobs)
      .set({ pictures: sql`${knowledgeJobs.pictures} + 1`, ...this.#progress(now) })
      .where(and(this.#mine(held), lt(knowledgeJobs.pictures, handler.limits(before).pictures)))
      .returning();
    if (job === undefined) throw new KnowledgeRefused("limit");
    const taken = await handler.addPicture(job, bytes);
    if (taken === "ended") return this.#endAtLimit(job);
    const { answer, kept } = taken;
    if (kept !== undefined) await db.update(knowledgeJobs).set({ kept }).where(this.#mine(held));
    return answer;
  }

  /** What the run does next; a kind that has no such steps refuses to say. */
  async next(held: HeldJob): Promise<object> {
    const [job] = await this.#options.db
      .select()
      .from(knowledgeJobs)
      .where(this.#mine(held))
      .limit(1);
    if (job === undefined) throw new KnowledgeRefused("lease-lost");
    const next = await this.#handlers[job.kind].next?.(job);
    if (next === undefined) throw new KnowledgeRefused("batch");
    return next;
  }

  /** Stores batch `number`. One that is stored already changes nothing and is answered as the first time. */
  async addBatch(held: HeldJob, number: number, body: unknown): Promise<void> {
    const { db } = this.#options;
    const [before] = await db.select().from(knowledgeJobs).where(this.#mine(held)).limit(1);
    if (before === undefined) throw new KnowledgeRefused("lease-lost");
    if (!follows(before, number)) return;
    const handler = this.#handlers[before.kind];
    if (number > handler.limits(before).batches) throw new KnowledgeRefused("limit");
    let taken: TakenBatch;
    try {
      taken = await handler.addBatch(before, number, body, async (tx) => {
        const counted = await tx
          .update(knowledgeJobs)
          .set({ lastBatch: number, failures: 0, ...this.#progress(this.#now()) })
          .where(and(this.#mine(held), eq(knowledgeJobs.lastBatch, number - 1)))
          .returning({ id: knowledgeJobs.id });
        if (counted.length > 0) return;
        const [job] = await tx.select().from(knowledgeJobs).where(this.#mine(held));
        throw job === undefined ? new KnowledgeRefused("lease-lost") : new StoredMeanwhile();
      });
    } catch (error) {
      // The same batch came twice at once, and the other one was faster.
      if (error instanceof StoredMeanwhile) return;
      throw error;
    }
    if (taken === "ended") return this.#endAtLimit(before);
    if (taken === "refused") throw new KnowledgeRefused("batch");
  }

  /** The container has finished the job or given it up. */
  async end(held: HeldJob, request: EndJobRequest): Promise<void> {
    const [job] = await this.#options.db
      .select()
      .from(knowledgeJobs)
      .where(this.#mine(held))
      .limit(1);
    if (job === undefined) throw new KnowledgeRefused("lease-lost");
    if (request.outcome === "failed") await this.#fail(job, request.reason);
    else {
      const complete = await this.#handlers[job.kind].end(job, "complete", (tx) =>
        this.#settle(tx, job, { status: "done", endedAt: this.#now() }),
      );
      if (!complete) throw new KnowledgeRefused("incomplete");
      this.#options.log.info(
        { job: job.id, kind: job.kind, status: "done" },
        "knowledge job ended",
      );
    }
    this.#wake();
  }

  // ----------------------------------------------------------------------------------------------- watching

  /**
   * Takes jobs back whose lease has run out. When the last look is too long ago (at the start, or after the
   * database was away), nobody could renew anything meanwhile: every run gets a new full lease instead.
   */
  async watch(): Promise<void> {
    const { db } = this.#options;
    const now = this.#now();
    const last = this.#watchedAt;
    const watched = last !== null && now.getTime() - last <= KNOWLEDGE_TIMES.lease / 2;
    if (last === null) await this.#endCutOff();
    if (!watched) {
      await db
        .update(knowledgeJobs)
        .set(this.#progress(now))
        .where(eq(knowledgeJobs.status, "running"));
    }
    const expired = await db
      .select()
      .from(knowledgeJobs)
      .where(and(eq(knowledgeJobs.status, "running"), lt(knowledgeJobs.leaseUntil, now)));
    for (const job of expired) {
      const stalled =
        job.progressAt !== null &&
        job.progressAt.getTime() <= now.getTime() - KNOWLEDGE_TIMES.stall;
      // Nobody could renew it while the two were of different versions: it waits for the updated container.
      const taken =
        this.#options.isUpdating?.() === true && !job.passesInput
          ? this.#settle(db, job, { status: "waiting" }, now)
          : this.#fail(job, stalled ? "stalled" : "unreachable", now);
      await this.#aside(job, taken);
    }
    await this.#endUnwanted(now);
    if (now.getTime() - this.#prunedAt >= PRUNE_MS) {
      this.#prunedAt = now.getTime();
      await db
        .delete(knowledgeJobs)
        .where(lt(knowledgeJobs.endedAt, new Date(now.getTime() - KEEP_MS)));
    }
    // Only now, so a look that failed on the way counts as none.
    this.#watchedAt = now.getTime();
    this.#wake();
  }

  /** The server has no credential for a container any more: what is still open would stay so for ever. */
  async endAll(): Promise<void> {
    const open = await this.#options.db
      .select()
      .from(knowledgeJobs)
      .where(inArray(knowledgeJobs.status, [...OPEN]));
    for (const job of open)
      await this.#aside(job, this.#endFailed(job, job.reason ?? "unreachable"));
  }

  /** The server stops: every waiting request is answered at once, and no job is given out any more. */
  close(): void {
    this.#closed = true;
    this.#wake();
  }

  /** At the start: a file that was passing through is gone, so its job cannot go on. */
  async #endCutOff(): Promise<void> {
    const cutOff = await this.#options.db
      .select()
      .from(knowledgeJobs)
      .where(and(eq(knowledgeJobs.passesInput, true), inArray(knowledgeJobs.status, [...OPEN])));
    for (const job of cutOff) await this.#aside(job, this.#endFailed(job, "file-needed-again"));
  }

  /** Jobs that waited longer than their kind makes sense for: nobody looks for a self-test's answer days later. */
  async #endUnwanted(now: Date): Promise<void> {
    for (const [kind, handler] of Object.entries(this.#handlers)) {
      if (handler.maxWaitMs === undefined) continue;
      const waited = await this.#options.db
        .select()
        .from(knowledgeJobs)
        .where(
          and(
            eq(knowledgeJobs.kind, kind as KnowledgeJobKind),
            eq(knowledgeJobs.status, "waiting"),
            lt(knowledgeJobs.createdAt, new Date(now.getTime() - handler.maxWaitMs)),
          ),
        );
      // The reason of its last run says more than that it waited since.
      for (const job of waited)
        await this.#aside(job, this.#endFailed(job, job.reason ?? "unreachable"));
    }
  }

  /**
   * Work on a job beside its run. That the run was faster is no error, and one job that cannot be ended must not keep the
   * others from being looked at.
   */
  async #aside(job: KnowledgeJobRow, work: Promise<void>): Promise<void> {
    try {
      await work;
    } catch (error) {
      if (error instanceof KnowledgeRefused || !this.#errors.may(job.kind)) return;
      this.#options.log.error({ err: error, job: job.id }, "knowledge job not ended");
    }
  }

  /** One failure more: the job waits again, or it was the last one it may have. */
  async #fail(job: KnowledgeJobRow, reason: KnowledgeJobReason, expiredAt?: Date): Promise<void> {
    if (job.passesInput) {
      // What the container says about the file counts; for everything else the file is missing now.
      const gone = reason === "unreachable" || reason === "stalled";
      return this.#endFailed(job, gone ? "file-needed-again" : reason, expiredAt);
    }
    if (job.failures + 1 >= KNOWLEDGE_MAX_FAILURES) return this.#endFailed(job, reason, expiredAt);
    const again = { status: "waiting", failures: job.failures + 1, reason } as const;
    await this.#settle(this.#options.db, job, again, expiredAt);
    this.#options.log.warn(
      { job: job.id, kind: job.kind, reason, failures: again.failures },
      "knowledge job failed, waits again",
    );
  }

  async #endFailed(
    job: KnowledgeJobRow,
    reason: KnowledgeJobReason,
    expiredAt?: Date,
  ): Promise<void> {
    const settled = (tx: Database) =>
      this.#settle(tx, job, { status: "failed", reason, endedAt: this.#now() }, expiredAt);
    await this.#handlers[job.kind].end(job, "failed", settled, reason);
    this.#options.log.warn({ job: job.id, kind: job.kind, reason }, "knowledge job failed");
  }

  /** What the job fills takes nothing more: the job ends for good, and the container hears why. */
  async #endAtLimit(job: KnowledgeJobRow): Promise<never> {
    await this.#endFailed(job, "limit");
    this.#wake();
    throw new KnowledgeRefused("limit");
  }

  /** Takes the job from the run that `job` was read with, and from no later one. */
  async #settle(
    tx: Database,
    job: KnowledgeJobRow,
    values: Partial<KnowledgeJobRow>,
    expiredAt?: Date,
  ): Promise<void> {
    const settled = await tx
      .update(knowledgeJobs)
      .set({ ...values, lease: null, leaseUntil: null })
      .where(
        and(
          eq(knowledgeJobs.id, job.id),
          eq(knowledgeJobs.status, job.status),
          job.lease === null ? isNull(knowledgeJobs.lease) : eq(knowledgeJobs.lease, job.lease),
          expiredAt === undefined ? undefined : lt(knowledgeJobs.leaseUntil, expiredAt),
        ),
      )
      .returning({ id: knowledgeJobs.id });
    if (settled.length === 0) throw new KnowledgeRefused("lease-lost");
  }

  // ------------------------------------------------------------------------------------------------- leases

  /** Gives the oldest waiting job of `lane` out, unless one of the lane runs. */
  async #give(lane: KnowledgeLane): Promise<KnowledgeJobOffer | null> {
    const now = this.#now();
    const lease = randomUUID();
    try {
      const job = await this.#options.db.transaction(async (tx) => {
        const running = tx
          .select({ lane: knowledgeJobs.lane })
          .from(knowledgeJobs)
          .where(eq(knowledgeJobs.status, "running"));
        const [next] = await tx
          .select()
          .from(knowledgeJobs)
          .where(
            and(
              eq(knowledgeJobs.status, "waiting"),
              eq(knowledgeJobs.lane, lane),
              notInArray(knowledgeJobs.lane, running),
            ),
          )
          .orderBy(asc(knowledgeJobs.createdAt), asc(knowledgeJobs.id))
          .limit(1)
          .for("update", { skipLocked: true });
        if (next === undefined) return null;
        const [given] = await tx
          .update(knowledgeJobs)
          .set({
            status: "running",
            startedAt: next.startedAt ?? now,
            lease,
            pictures: 0,
            reason: null,
            ...this.#progress(now),
          })
          .where(eq(knowledgeJobs.id, next.id))
          .returning();
        return given ?? null;
      });
      if (job === null) return null;
      return {
        id: job.id,
        lease,
        next: job.lastBatch + 1,
        job: this.#handlers[job.kind].offer(job),
      };
    } catch (error) {
      // Another request of the lane was faster (`knowledge_jobs_running_idx`).
      if (findErrorCode(error, UNIQUE_VIOLATION) !== undefined) return null;
      throw error;
    }
  }

  async #giveBack(held: HeldJob): Promise<void> {
    await this.#options.db
      .update(knowledgeJobs)
      .set({ status: "waiting", ...NO_LEASE })
      .where(this.#mine(held));
    this.#wake();
  }

  /** The time is no part of it: only {@link watch} takes a lease back, because it knows whether anybody could renew. */
  #mine(held: HeldJob) {
    return and(
      eq(knowledgeJobs.id, held.id),
      eq(knowledgeJobs.lease, held.lease),
      eq(knowledgeJobs.status, "running"),
    );
  }

  #progress(now: Date) {
    return { progressAt: now, leaseUntil: new Date(now.getTime() + KNOWLEDGE_TIMES.lease) };
  }

  /** Resolves with the next {@link #wake}, after `ms` or with `signal`. */
  #woken(ms: number, signal: AbortSignal) {
    const { promise, resolve } = Promise.withResolvers<void>();
    const timer = setTimeout(resolve, Math.max(0, ms));
    timer.unref();
    this.#waiting.add(resolve);
    signal.addEventListener("abort", () => resolve(), { once: true });
    const forget = () => {
      clearTimeout(timer);
      this.#waiting.delete(resolve);
    };
    return { woken: promise, forget };
  }

  #wake(): void {
    for (const resolve of [...this.#waiting]) resolve();
  }
}

const NO_LEASE = { lease: null, leaseUntil: null } as const;

/** Undoes a batch that another request has stored meanwhile. */
class StoredMeanwhile extends Error {}

/** Whether `number` is the next batch of the job; `false`: it is stored already. */
function follows(job: KnowledgeJobRow, number: number): boolean {
  if (number <= job.lastBatch) return false;
  if (number > job.lastBatch + 1) throw new KnowledgeRefused("gap");
  return true;
}

function statusOf(job: KnowledgeJobRow): KnowledgeJobStatus {
  return {
    id: job.id,
    kind: job.kind,
    status: job.status,
    reason: job.status === "failed" ? job.reason : null,
    createdAt: job.createdAt.toISOString(),
    startedAt: job.startedAt?.toISOString() ?? null,
    endedAt: job.endedAt?.toISOString() ?? null,
    batches: job.lastBatch,
  };
}
