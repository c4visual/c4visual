// The calls behind the drafts of documents and of test cases (#577, #578): one provider call without tools for a row of
// `document_drafts`, in the background, on the ledger as `draft`. What it answers or why it failed is stored in the row.

import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import {
  DOCUMENT_DRAFT_LIMITS,
  type DocumentDraftFailure,
  type DocumentDraftFullDetails,
} from "@c4visual/api-contract";
import { and, eq, gt, inArray, lte, notInArray, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { documentDrafts } from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import { runBudgetedCall } from "./budget.ts";
import type { FrozenBudgetRequest, KnownBudgetUsage } from "./budget-request.ts";
import {
  type InterviewAnthropic,
  InterviewAnthropicError,
  type InterviewAnthropicProblem,
  type InterviewAnthropicResult,
  isProviderFailure,
} from "./interview-anthropic.ts";
import type { AiProviderStatus } from "./provider-status.ts";

/** One call may take this long: many pages are read and a whole text is written. */
export const DOCUMENT_DRAFT_TIMEOUT_MS = 300_000;

/**
 * What a call that was ended counts for each second it ran, as output: the provider says how much it wrote only at its
 * end. More than a model writes, so nothing that was used is left out, and the rest of the reservation goes back.
 */
const OUTPUT_TOKENS_PER_SECOND = 100;

/** Taken by whatever counts drafts before it adds one, so that a limit holds with requests sent at once. */
export const DRAFTS_LOCK = sql`select pg_advisory_xact_lock(hashtextextended('c4v:document-drafts', 0))`;

export type DraftRow = typeof documentDrafts.$inferSelect;
export type DraftUse = DraftRow["use"];

export const draftFull = (limit: DocumentDraftFullDetails["limit"], max: number) =>
  new ApiProblem("document_draft_full", `The drafts take no more: ${limit}`, {
    limit,
    max,
  } satisfies DocumentDraftFullDetails);
export const draftRunning = () => new ApiProblem("conflict", "The draft is being made");
/** Its answer was paid for and nobody has seen it: whoever starts it again does not know that it is there (#1041). */
export const draftReady = () => new ApiProblem("conflict", "The draft is ready");

export interface DraftRunsDeps {
  readonly db: Database;
  /** The provider client of the configured key; `null` without a key. */
  readonly anthropic: InterviewAnthropic | null;
  readonly log: {
    error(object: object, message: string): void;
    info(object: object, message: string): void;
  };
  readonly providerStatus?: AiProviderStatus;
  /** Aborted when the server closes: a running call stops. */
  readonly signal: AbortSignal;
  readonly limits?: { readonly running: number; readonly runningInAll: number };
  readonly now?: () => Date;
  /** `RETRIES_MS`, which tests make short. */
  readonly retriesMs?: readonly number[];
}

export interface DraftCall<T> {
  /** Built in the background, since it may read files. Without `tools`. */
  readonly request: () => Promise<Record<string, unknown>>;
  /** The result of the answer's text, or `undefined` for one that cannot be used. */
  readonly parse: (answer: string) => T | undefined;
  /** Files are sent along: then a request the provider refuses is a file it cannot read. */
  readonly sendsFiles: boolean;
}

/** Why a call is ended whose draft stays: an admin switched the drafts off. */
const SWITCHED_OFF = Symbol("switched off");
/** The waits before the end of a draft is stored again, when the database did not take it. */
const RETRIES_MS = [1_000, 5_000, 20_000] as const;

export class DraftRuns {
  private readonly deps: DraftRunsDeps;
  private readonly limits: { readonly running: number; readonly runningInAll: number };
  /** The calls of this process, by draft. One process per install. */
  private readonly calls = new Map<
    string,
    { readonly abort: AbortController; done: Promise<void> }
  >();
  /** Set running by {@link begin}, their call about to be made by {@link run}. */
  private readonly starting = new Map<string, AbortController>();

  constructor(deps: DraftRunsDeps) {
    this.deps = deps;
    this.limits = deps.limits ?? DOCUMENT_DRAFT_LIMITS;
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  /**
   * Sets a draft running, with what belongs to this start. One at a time for a person, a few for the install: interviews
   * share the provider's limits with them. `check` runs once it is set and before that is stored: from there on nothing
   * joins the draft or leaves it, and what it throws leaves the draft as it was. {@link run} has to follow at once.
   *
   * @throws ApiProblem `conflict` when it runs already or is ready, `document_draft_full` (`running`, `busy`)
   */
  async begin(
    row: Pick<DraftRow, "id" | "createdBy">,
    set: Partial<Pick<DraftRow, "note" | "base" | "subject">>,
    check?: (tx: Database) => Promise<void>,
  ): Promise<DraftRow> {
    const abort = new AbortController();
    const begun = this.deps.db.transaction(async (tx) => {
      await tx.execute(DRAFTS_LOCK);
      // The former call may still be storing its end, which would be taken for this one's.
      if (this.isMade(row.id)) throw draftRunning();
      await this.interruptLost(tx);
      const others = await tx
        .select({ id: documentDrafts.id, createdBy: documentDrafts.createdBy })
        .from(documentDrafts)
        .where(and(eq(documentDrafts.state, "running"), gt(documentDrafts.expiresAt, this.now())));
      if (others.some(({ id }) => id === row.id)) throw draftRunning();
      if (
        others.filter(({ createdBy }) => createdBy === row.createdBy).length >= this.limits.running
      )
        throw draftFull("running", this.limits.running);
      if (others.length >= this.limits.runningInAll)
        throw draftFull("busy", this.limits.runningInAll);
      const [started] = await tx
        .update(documentDrafts)
        .set({ ...set, state: "running", failure: null, result: null })
        .where(
          and(
            eq(documentDrafts.id, row.id),
            notInArray(documentDrafts.state, ["running", "ready"]),
          ),
        )
        .returning();
      // It does not run, as was just seen: another start was faster and it is done, or it was discarded. The page loads it and sees which.
      if (started === undefined) throw draftReady();
      await check?.(tx);
      // Before anybody else can read the row as running.
      this.starting.set(row.id, abort);
      return started;
    });
    return begun.catch((error: unknown) => {
      if (this.starting.get(row.id) === abort) this.starting.delete(row.id);
      throw error;
    });
  }

  /**
   * Whether one of `rows` reads as running although this process makes no call for it: its end could not be stored. Then
   * it is interrupted now, so it can be started again and holds no place of the others; the caller reads anew.
   */
  async endLost(rows: readonly Pick<DraftRow, "id" | "state">[]): Promise<boolean> {
    if (!rows.some(({ id, state }) => state === "running" && !this.isMade(id))) return false;
    await this.deps.db.transaction(async (tx) => {
      await tx.execute(DRAFTS_LOCK);
      await this.interruptLost(tx);
    });
    return true;
  }

  private isMade(id: string): boolean {
    return this.calls.has(id) || this.starting.has(id);
  }

  /** Under {@link DRAFTS_LOCK}: so no draft is set running between the look and the update. */
  private async interruptLost(tx: Database): Promise<void> {
    const running = await tx
      .select({ id: documentDrafts.id })
      .from(documentDrafts)
      .where(eq(documentDrafts.state, "running"));
    const lost = running.map(({ id }) => id).filter((id) => !this.isMade(id));
    if (lost.length === 0) return;
    await tx
      .update(documentDrafts)
      .set({ state: "failed", failure: { reason: "interrupted" } })
      .where(and(inArray(documentDrafts.id, lost), eq(documentDrafts.state, "running")));
    this.deps.log.info({ drafts: lost.length }, "drafts without a call ended");
  }

  /** Makes the call for a draft that {@link begin} set running; returns at once. */
  run<T extends DraftRow["result"]>(id: string, call: DraftCall<T>): void {
    const abort = this.starting.get(id) ?? new AbortController();
    const done = this.work(id, call, abort.signal).finally(() => this.calls.delete(id));
    this.calls.set(id, { abort, done });
    this.starting.delete(id);
  }

  /** Ends the call of a draft that is gone. What it used until now counts, the rest goes back to the limits. */
  stop(id: string): void {
    (this.calls.get(id)?.abort ?? this.starting.get(id))?.abort();
  }

  /** Ends every call when an admin switches the drafts off: counted like a discarded one, the draft reads as `disabled`. */
  switchedOff(): void {
    for (const { abort } of this.calls.values()) abort.abort(SWITCHED_OFF);
  }

  /** Waits for the calls of this process: before the database closes, and in tests. */
  async settled(): Promise<void> {
    await Promise.all([...this.calls.values()].map(({ done }) => done));
  }

  /** At the start of the server: what a former process was making comes no more. */
  async endInterrupted(): Promise<void> {
    await this.deps.db
      .update(documentDrafts)
      .set({ state: "failed", failure: { reason: "interrupted" } })
      .where(eq(documentDrafts.state, "running"));
  }

  /** Deletes the drafts whose time is over, of every use, and ends those without a call; how many it deleted. */
  async prune(): Promise<number> {
    const gone = await this.deps.db
      .delete(documentDrafts)
      .where(lte(documentDrafts.expiresAt, this.now()))
      .returning({ id: documentDrafts.id });
    for (const { id } of gone) this.stop(id);
    await this.deps.db.transaction(async (tx) => {
      await tx.execute(DRAFTS_LOCK);
      await this.interruptLost(tx);
    });
    return gone.length;
  }

  /** Never rejects: what goes wrong is the draft's failure. */
  private async work<T extends DraftRow["result"]>(
    id: string,
    call: DraftCall<T>,
    discarded: AbortSignal,
  ): Promise<void> {
    const { db, log } = this.deps;
    let ended: { readonly result: T } | { readonly failure: DocumentDraftFailure };
    try {
      ended = await this.call(call, discarded);
    } catch (error) {
      log.error({ err: error, draft: id }, "draft failed");
      ended = { failure: { reason: "provider" } };
    }
    if (discarded.aborted) {
      if (discarded.reason !== SWITCHED_OFF) return;
      ended = { failure: { reason: "disabled" } };
    }
    for (let tries = 0; ; tries++) {
      try {
        // A draft that was deleted meanwhile has no row any more.
        await db
          .update(documentDrafts)
          .set(
            "failure" in ended
              ? { state: "failed", failure: ended.failure }
              : { state: "ready", result: ended.result },
          )
          .where(and(eq(documentDrafts.id, id), eq(documentDrafts.state, "running")));
        log.info(
          { draft: id, ...("failure" in ended ? { failure: ended.failure.reason } : {}) },
          "draft ended",
        );
        return;
      } catch (error) {
        log.error({ err: error, draft: id }, "the end of a draft was not stored");
      }
      const wait = (this.deps.retriesMs ?? RETRIES_MS)[tries];
      // The last one gives up: whoever reads the draft next, or the next prune, ends it.
      if (wait === undefined || this.deps.signal.aborted) return;
      await sleep(wait, undefined, { signal: this.deps.signal }).catch(() => undefined);
    }
  }

  private async call<T>(
    { request, parse, sendsFiles }: DraftCall<T>,
    discarded: AbortSignal,
  ): Promise<{ readonly result: T } | { readonly failure: DocumentDraftFailure }> {
    const { anthropic, now } = this.deps;
    if (anthropic === null) return { failure: { reason: "disabled" } };
    const signal = AbortSignal.any([this.deps.signal, discarded]);
    const asked = await request();
    // Discarded, or the server closes, while the request was put together: nothing is sent.
    if (signal.aborted) return { failure: { reason: "interrupted" } };
    let counting: InterviewAnthropicProblem | undefined;
    let input = 0;
    const outcome = await runBudgetedCall<InterviewAnthropicResult>(this.deps.db, {
      callId: randomUUID(),
      // Each start is a draft of its own for the limit: a second try is not refused for what the first one used.
      interviewId: randomUUID(),
      purpose: "draft",
      request: asked,
      count: async (body) => {
        try {
          input = await anthropic.countTokens(body, signal);
          return input;
        } catch (error) {
          if (error instanceof InterviewAnthropicError) counting = error.problem;
          throw error;
        }
      },
      generate: async (body: FrozenBudgetRequest) => {
        const started = performance.now();
        const result = await anthropic.generate(body, { signal });
        const usage =
          result.usage ??
          (discarded.aborted
            ? endedUsage(input, performance.now() - started, body.max_tokens)
            : undefined);
        return { value: result, ...(usage === undefined ? {} : { usage }) };
      },
      ...(now ? { now } : {}),
    });
    if (outcome.kind === "budget_exhausted") {
      const { scope } = outcome;
      return {
        failure: {
          reason: "budget",
          scope: scope === "draft_month" || scope === "month" ? scope : "draft",
        },
      };
    }
    if (outcome.kind === "ai_disabled") return { failure: { reason: "disabled" } };
    if (outcome.kind !== "completed" && outcome.kind !== "usage_unknown")
      return { failure: this.failed(counting, sendsFiles) };
    const { message, problem } = outcome.value;
    if (problem !== undefined || message === null)
      return { failure: this.failed(problem, sendsFiles) };
    const result = parse(
      message.content.flatMap((block) => (block.type === "text" ? [block.text] : [])).join(""),
    );
    return result === undefined ? { failure: { reason: "invalid_response" } } : { result };
  }

  /** What a stop of the provider means for the person; one an admin can act on is kept for the admin's page. */
  private failed(
    problem: InterviewAnthropicProblem | undefined,
    sendsFiles: boolean,
  ): DocumentDraftFailure {
    if (this.deps.signal.aborted) return { reason: "interrupted" };
    // The provider takes this request without files, so it is a file it cannot read: no matter for an admin.
    if (problem === "request_rejected" && sendsFiles) return { reason: "files_refused" };
    if (isProviderFailure(problem)) this.deps.providerStatus?.recordFailure(problem, this.now());
    if (problem === "refusal" || problem === "max_tokens") return { reason: problem };
    return {
      reason:
        problem === undefined || problem === "provider_error" || isProviderFailure(problem)
          ? "provider"
          : "invalid_response",
    };
  }
}

/** What a call that was ended after `ms` counts: all of its input, and the output it can have written at most. */
export function endedUsage(input: number, ms: number, maxOutput: number): KnownBudgetUsage {
  return {
    inputTokens: input,
    cacheReadInputTokens: 0,
    cacheCreationInputTokens: 0,
    outputTokens: Math.min(maxOutput, Math.ceil((ms / 1000) * OUTPUT_TOKENS_PER_SECOND)),
  };
}
