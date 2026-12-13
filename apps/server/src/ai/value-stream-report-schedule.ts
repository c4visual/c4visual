// The weekly schedule of the value stream reports (#398, ADR-0045 update 2026-12-12): an admin
// schedules a value stream's report on a weekday; an in-process job checks every hour and runs
// the report as author `schedule` from the weekday's 00:00 UTC on, only when `main` moved since the
// stream's last report, only while the AI is on, inside the report budget of #397. A database
// lease per schedule keeps two server processes from running the same report twice. The
// schedule is app data, never in git.

import { randomUUID } from "node:crypto";
import {
  ValueStreamReportBlock,
  ValueStreamReportFailure,
  type ValueStreamReportRunOutcome,
  type ValueStreamReportRunReason,
  type ValueStreamReportSchedule,
  type ValueStreamReportSchedulesResponse,
} from "@c4visual/api-contract";
import type { Locale } from "@c4visual/i18n";
import { and, asc, desc, eq, isNull, lte, or } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { valueStreamReportSchedules, valueStreamReports } from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import type { CompiledRef } from "../model/model-service.ts";
import { type AuditActor, type RecordAudit, recordAuditSafely } from "../write/audit.ts";
import { readAiSettings } from "./settings.ts";
import type { ValueStreamReportService } from "./value-stream-report.ts";

/** How often the job checks the schedules. */
export const VALUE_STREAM_REPORT_SCHEDULE_INTERVAL_MS = 60 * 60_000;
/**
 * How long one check holds its schedule's lease: well beyond a report call (120 s, its count and
 * retries). A process that dies mid-check leaves the schedule to the next check after it.
 */
export const VALUE_STREAM_REPORT_LEASE_MS = 15 * 60_000;

const DAY_MS = 24 * 60 * 60_000;

/**
 * The first instant after `since` that is 00:00 UTC on `weekday` (1 Monday … 7 Sunday): from it a
 * schedule is due. A schedule saved on its weekday runs the next week.
 */
export function nextRunAt(weekday: number, since: Date): Date {
  const midnight = Date.UTC(since.getUTCFullYear(), since.getUTCMonth(), since.getUTCDate());
  const today = since.getUTCDay() === 0 ? 7 : since.getUTCDay();
  const days = (weekday - today + 7) % 7 || 7;
  return new Date(midnight + days * DAY_MS);
}

type ScheduleRow = typeof valueStreamReportSchedules.$inferSelect;

/** From when a schedule is due: the weekday after its last used run or its last save. */
function dueFrom(row: ScheduleRow): Date {
  const since =
    row.lastRunAt !== null && row.lastRunAt > row.updatedAt ? row.lastRunAt : row.updatedAt;
  return nextRunAt(row.weekday, since);
}

/** What one check found; `consumed`: it used the week's run. */
export interface ScheduleDecision {
  readonly outcome: ValueStreamReportRunOutcome;
  readonly reason: ValueStreamReportRunReason | null;
  readonly report: string | null;
  readonly consumed: boolean;
}

/** The mails a check asks for (`MailService`'s queue methods); absent: no mail. */
export interface ScheduleMail {
  queueValueStreamReport(report: {
    readonly reportId: string;
    readonly valueStream: string;
    readonly valueStreamName: string;
    readonly score: number | null;
    readonly previousScore: number | null;
  }): Promise<number>;
  queueValueStreamReportSkipped(skip: {
    readonly valueStream: string;
    readonly valueStreamName: string;
    readonly reason: ValueStreamReportRunReason;
  }): Promise<number>;
  readonly enabled: boolean;
}

export interface ValueStreamReportSchedulerOptions {
  readonly db: Database;
  readonly reports: ValueStreamReportService;
  /** `main`'s compile (`ModelService.getCompiled("main")`). */
  readonly compiledMain: () => Promise<CompiledRef | null>;
  /** The report's language: `defaultLocale` of `c4visual.json` on `main`. */
  readonly workspaceLocale: () => Promise<Locale | undefined>;
  readonly mail?: ScheduleMail;
  /** Whether a provider key is configured. */
  readonly keyConfigured: boolean;
  readonly defaultModel?: string;
  readonly recordAudit: RecordAudit;
  readonly now?: () => Date;
  readonly leaseMs?: number;
  /**
   * Aborted when the server closes: the check stops, and a schedule whose check it cut short stays
   * due, its outcome unrecorded, for the next start.
   */
  readonly signal?: AbortSignal;
  readonly log: {
    info(object: object, message: string): void;
    warn(object: object, message: string): void;
    error(object: object, message: string): void;
  };
}

/** The schedules, their setting and the hourly check. Authorization is the routes'. */
export class ValueStreamReportScheduler {
  private readonly options: ValueStreamReportSchedulerOptions;

  constructor(options: ValueStreamReportSchedulerOptions) {
    this.options = options;
  }

  private now(): Date {
    return this.options.now?.() ?? new Date();
  }

  private answer(row: ScheduleRow): ValueStreamReportSchedule {
    return {
      valueStream: row.valueStream as ValueStreamReportSchedule["valueStream"],
      weekday: row.weekday,
      updatedAt: row.updatedAt.toISOString(),
      nextRunAt: dueFrom(row).toISOString(),
      lastRun:
        row.lastCheckedAt === null || row.lastOutcome === null
          ? null
          : {
              at: row.lastCheckedAt.toISOString(),
              outcome: row.lastOutcome,
              reason: row.lastReason,
              report: row.lastReportId,
            },
    };
  }

  /** Every schedule (admins), whether the job runs reports now and whether mail is set up. */
  async list(): Promise<ValueStreamReportSchedulesResponse> {
    const rows = await this.options.db
      .select()
      .from(valueStreamReportSchedules)
      .orderBy(asc(valueStreamReportSchedules.valueStream));
    const settings = await readAiSettings(this.options.db, this.options.defaultModel);
    return {
      schedules: rows.map((row) => this.answer(row)),
      active: settings.enabled && this.options.keyConfigured,
      mail: this.options.mail?.enabled === true,
    };
  }

  /**
   * Sets a value stream's schedule (weekly on `weekday`) or removes it (`null`), and records one
   * `value-stream-report-schedule` audit event. Turning one on needs the value stream on `main`
   * (`element_not_found`); turning one off needs nothing. A changed weekday runs from its next
   * occurrence on; the last check stays.
   */
  async set(input: {
    readonly valueStream: string;
    readonly weekday: number | null;
    readonly actor: AuditActor;
  }): Promise<ValueStreamReportSchedule | null> {
    const { db } = this.options;
    let saved: ScheduleRow | null = null;
    if (input.weekday === null) {
      await db
        .delete(valueStreamReportSchedules)
        .where(eq(valueStreamReportSchedules.valueStream, input.valueStream));
    } else {
      const main = await this.options.compiledMain();
      const element = main?.result.model.elements[input.valueStream as never] as
        | { readonly kind: string }
        | undefined;
      if (
        !input.valueStream.startsWith("valueStream:") ||
        element === undefined ||
        element.kind !== "valueStream"
      )
        throw new ApiProblem("element_not_found", "main has no such value stream");
      const now = this.now();
      const [row] = await db
        .insert(valueStreamReportSchedules)
        .values({ valueStream: input.valueStream, weekday: input.weekday, updatedAt: now })
        .onConflictDoUpdate({
          target: valueStreamReportSchedules.valueStream,
          set: { weekday: input.weekday, updatedAt: now },
        })
        .returning();
      saved = row ?? null;
    }
    await recordAuditSafely(
      this.options.recordAudit,
      {
        type: "value-stream-report-schedule",
        actor: input.actor,
        valueStream: input.valueStream,
        weekday: input.weekday,
      },
      this.options.log,
    );
    return saved === null ? null : this.answer(saved);
  }

  /**
   * One check of every due schedule, one after another; answers how many it checked. A schedule
   * another process holds is left alone. Never rejects for one schedule's failure: it is logged
   * and the lease released.
   */
  async runDue(): Promise<number> {
    const now = this.now();
    const rows = await this.options.db
      .select()
      .from(valueStreamReportSchedules)
      .orderBy(asc(valueStreamReportSchedules.valueStream));
    let checked = 0;
    for (const row of rows) {
      if (this.options.signal?.aborted) break;
      if (dueFrom(row) > now) continue;
      if (await this.runOne(row.valueStream)) checked += 1;
    }
    return checked;
  }

  /** Takes the lease of one schedule, checks it if it is still due, records and releases. */
  private async runOne(valueStream: string): Promise<boolean> {
    const { db } = this.options;
    const now = this.now();
    const leaseMs = this.options.leaseMs ?? VALUE_STREAM_REPORT_LEASE_MS;
    // A token of this claim alone: the run finds its schedule by it, also after an F2 rename
    // moved the schedule to the value stream's new key while the report was made (#435).
    const lease = randomUUID();
    const [claimed] = await db
      .update(valueStreamReportSchedules)
      .set({ leaseOwner: lease, leaseUntil: new Date(now.getTime() + leaseMs) })
      .where(
        and(
          eq(valueStreamReportSchedules.valueStream, valueStream),
          or(
            isNull(valueStreamReportSchedules.leaseUntil),
            lte(valueStreamReportSchedules.leaseUntil, now),
          ),
        ),
      )
      .returning();
    if (claimed === undefined) return false;
    const mine = eq(valueStreamReportSchedules.leaseOwner, lease);
    // Another process may have checked it between the read and the claim.
    if (dueFrom(claimed) > now) {
      await db
        .update(valueStreamReportSchedules)
        .set({ leaseOwner: null, leaseUntil: null })
        .where(mine);
      return false;
    }
    const release = () =>
      db.update(valueStreamReportSchedules).set({ leaseOwner: null, leaseUntil: null }).where(mine);
    let decision: ScheduleDecision;
    try {
      decision = await this.decide(valueStream);
    } catch (error) {
      if (!this.options.signal?.aborted)
        this.options.log.error({ err: error, valueStream }, "scheduled value stream report failed");
      await release();
      return false;
    }
    // A shutdown cut the check short: what it found is the shutdown's, not the schedule's.
    if (this.options.signal?.aborted && decision.outcome !== "created") {
      await release();
      return false;
    }
    const at = this.now();
    await db
      .update(valueStreamReportSchedules)
      .set({
        leaseOwner: null,
        leaseUntil: null,
        lastCheckedAt: at,
        lastOutcome: decision.outcome,
        lastReason: decision.reason,
        lastReportId: decision.report,
        ...(decision.consumed ? { lastRunAt: at } : {}),
      })
      .where(mine);
    this.options.log.info(
      { valueStream, outcome: decision.outcome, reason: decision.reason, report: decision.report },
      "scheduled value stream report checked",
    );
    return true;
  }

  /**
   * The check of one schedule: no `main` or no such value stream uses the week's run; the
   * stream's last report on `main`'s head means `unchanged` (nothing sent, also while the AI is
   * off); the AI off or without a key and a token limit skip (tried again next hour; a limit
   * mails the admins, at most once a week each); otherwise the report as author `schedule`, and
   * its mail to the Experts and admins.
   */
  async decide(valueStream: string): Promise<ScheduleDecision> {
    const { db } = this.options;
    const consumedAs = (
      outcome: ValueStreamReportRunOutcome,
      reason: ValueStreamReportRunReason | null,
      report: string | null = null,
    ): ScheduleDecision => ({ outcome, reason, report, consumed: true });
    const skipped = (reason: ValueStreamReportRunReason): ScheduleDecision => ({
      outcome: "skipped",
      reason,
      report: null,
      consumed: false,
    });
    const main = await this.options.compiledMain();
    if (main === null) return consumedAs("skipped", "no_main");
    const element = main.result.model.elements[valueStream as never] as
      | { readonly kind: string; readonly name?: string }
      | undefined;
    if (element === undefined || element.kind !== "valueStream")
      return consumedAs("skipped", "no_value_stream");
    const name = element.name ?? valueStream;
    const [last] = await db
      .select({ commit: valueStreamReports.commit, score: valueStreamReports.score })
      .from(valueStreamReports)
      .where(eq(valueStreamReports.valueStream, valueStream))
      .orderBy(desc(valueStreamReports.createdAt), desc(valueStreamReports.id))
      .limit(1);
    if (last !== undefined && last.commit === main.commit) return consumedAs("unchanged", null);
    const settings = await readAiSettings(db, this.options.defaultModel);
    if (!settings.enabled) return skipped("disabled");
    if (!this.options.keyConfigured) return skipped("missing_key");
    const skipForBudget = async (scope: ValueStreamReportBlock) => {
      await this.options.mail
        ?.queueValueStreamReportSkipped({ valueStream, valueStreamName: name, reason: scope })
        .catch((error: unknown) => {
          this.options.log.error({ err: error, valueStream }, "report skip mail not queued");
        });
      return skipped(scope);
    };
    const locale = (await this.options.workspaceLocale()) ?? "de";
    let created: Awaited<ReturnType<ValueStreamReportService["create"]>>;
    try {
      created = await this.options.reports.create({ valueStream, locale, actor: null });
    } catch (error) {
      if (!(error instanceof ApiProblem)) throw error;
      const details = (error.details ?? {}) as Record<string, unknown>;
      switch (error.code) {
        case "ai_unavailable":
          return skipped(details.availability === "missing_key" ? "missing_key" : "disabled");
        case "ai_budget_exhausted": {
          const scope = ValueStreamReportBlock.safeParse(details.scope);
          const skip = await skipForBudget(scope.success ? scope.data : "report");
          // Refused after the token count, the context went to the provider: trying again every
          // hour would send it every hour, so this uses the week's run (#423).
          return details.sent === true ? { ...skip, consumed: true } : skip;
        }
        case "ai_report_failed": {
          const reason = ValueStreamReportFailure.safeParse(details.reason);
          return consumedAs("failed", reason.success ? reason.data : "provider");
        }
        case "ref_not_found":
          return consumedAs("skipped", "no_main");
        case "element_not_found":
          return consumedAs("skipped", "no_value_stream");
        default:
          throw error;
      }
    }
    if (created.cached) return consumedAs("unchanged", null, created.report.id);
    await this.options.mail
      ?.queueValueStreamReport({
        reportId: created.report.id,
        // The key the report was stored under: a rename while it was made moved it (#435).
        valueStream: created.report.valueStream,
        valueStreamName: name,
        score: created.report.score,
        previousScore: last?.score ?? null,
      })
      .catch((error: unknown) => {
        this.options.log.error({ err: error, valueStream }, "report mail not queued");
      });
    return consumedAs("created", null, created.report.id);
  }
}

/** Runs the check now and every `intervalMs` (hourly); checks never overlap. */
export function scheduleValueStreamReports(options: {
  readonly run: () => Promise<number>;
  readonly log: { error(details: object, message: string): void };
  readonly intervalMs?: number;
}) {
  let running: Promise<void> | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  const run = () => {
    running ??= (async () => {
      try {
        await options.run();
      } catch (error) {
        options.log.error({ err: error }, "value stream report schedule failed");
      }
    })().finally(() => {
      running = undefined;
    });
    return running;
  };
  return {
    run,
    start() {
      if (timer !== undefined) return;
      timer = setInterval(
        () => void run(),
        options.intervalMs ?? VALUE_STREAM_REPORT_SCHEDULE_INTERVAL_MS,
      );
      timer.unref();
    },
    async stop() {
      clearInterval(timer);
      timer = undefined;
      await running;
    },
  };
}
