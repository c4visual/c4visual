import { randomBytes, randomUUID } from "node:crypto";
import {
  AiSettings,
  INTERVIEW_NOTICE_VERSION,
  InterviewProposalEvidence,
  type InterviewStatus,
} from "@c4visual/api-contract";
import { and, DrizzleQueryError, eq, getTableColumns, isNotNull, sql } from "drizzle-orm";
import { hashToken } from "../auth/sessions.ts";
import type { Database } from "../db/client.ts";
import {
  aiSettings,
  interviewProposalEvidence,
  interviewSessions,
  interviewSubmissionAttempts,
  interviews,
  interviewTurns,
  proposalEvents,
  proposalOperations,
  proposals,
  sessions,
} from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import {
  freezeInterviewIntent,
  interviewResultHash,
  prepareInterviewSnapshot,
  requireInterviewSnapshot,
} from "./interview-confirmation.ts";
import { draftIntentHash } from "./interview-draft-plan.ts";
import type {
  ConfirmedInterviewSnapshot,
  InterviewConfirmationSnapshot,
  InterviewSubmissionExecution,
  InterviewSubmissionIntent,
  InterviewSubmissionReceipt,
} from "./interview-submit-types.ts";
import {
  effectiveStartedDeadline,
  sessionCleanupDeadline,
  startedSessionDeadline,
} from "./session-deadlines.ts";
import {
  type LeanSession,
  leanSessionColumns,
  materializeInterviewExpiry,
} from "./session-fence.ts";
import {
  emptySessionContent,
  type InterviewSessionContent,
  type InterviewSessionOpenPoint,
  type SessionTurnStopReason,
} from "./session-types.ts";

export const INTERVIEW_LEASE_MS = 60_000;
/** How often the end of a turn tries to release it (`releaseTurn`): a fixed number, no timer. */
export const TURN_RELEASE_ATTEMPTS = 3;
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Identity = typeof interviews.$inferSelect;
type Session = typeof interviewSessions.$inferSelect;
export interface SessionSnapshot {
  readonly interview: Identity;
  readonly session: Session | null;
}
/** A session row without its content: what a liveness check or a fence probe compares. */
type LiveSession = LeanSession;
/** {@link SessionSnapshot} with the session row without its content. */
export interface LeanSessionSnapshot {
  readonly interview: Identity;
  readonly session: LiveSession | null;
}
/** {@link InterviewSessionStore.readLive}: one plain read, never a publication boundary. */
export interface LiveSnapshot {
  readonly interview: Identity;
  readonly session: LiveSession;
  readonly policy: AiSettings;
}
/** {@link InterviewSessionStore.probeTurn} and {@link InterviewSessionStore.probeForParticipant}:
 * one plain read without content, never a publication or disclosure boundary. */
export interface SessionProbe {
  readonly interview: Identity;
  readonly session: LiveSession | null;
}
/** {@link InterviewSessionStore.readForDisclosure}: the locked final disclosure read without content. */
export interface DisclosureSnapshot extends SessionProbe {
  readonly policy: AiSettings;
}
/** {@link InterviewSessionStore.readForReview}: the locked review read, with the intent's digest. */
export interface ReviewSnapshot extends SessionSnapshot {
  readonly session: Session;
  /** {@link intentDigest} of this content, computed in the same transaction. */
  readonly intentDigest: string;
}
/** {@link InterviewSessionStore.probeReview}: one plain read without content, never a boundary. */
export interface ReviewProbe {
  readonly interview: Identity;
  readonly session: LiveSession;
  readonly intentDigest: string;
}
export interface SessionWriter {
  readonly token: string;
  readonly generation: number;
}
export interface SessionTurnFence extends SessionWriter {
  readonly interviewId: string;
  readonly userId: string;
  readonly turnId: string;
  readonly revision: number;
}
/** `S`: the session row with its content (`locked`) or without it (`lockedLean`). */
interface Locked<S extends LiveSession = Session> {
  readonly tx: Transaction;
  readonly now: Date;
  readonly policy: AiSettings;
  readonly interview: Identity;
  readonly session: S | null;
}
/**
 * The draft intent's digest, computed by PostgreSQL: SHA-256 of the content without its
 * transcript and provider history, the fields `freezeInterviewIntent` leaves out. Equal jsonb has
 * equal text, so an unchanged intent keeps its digest and any change to the intent changes it; a
 * check compares it without loading the content (about 25 KB per read).
 */
const intentDigest = sql<string>`encode(sha256(convert_to((${interviewSessions.content} - 'transcript' - 'providerHistory')::text, 'UTF8')), 'hex')`;
const mutable = (status: InterviewStatus) => ["active", "paused", "confirmed"].includes(status);
const conflict = (reason: string) =>
  new ApiProblem("conflict", "Interview state changed", { reason });
const available = (policy: AiSettings, keyConfigured: boolean) => {
  if (!policy.enabled || !keyConfigured)
    throw new ApiProblem("service_unavailable", "Interview AI is unavailable", {
      reason: policy.enabled ? "missing_key" : "disabled",
    });
};
/**
 * The identity and session fields of a review action that sets `active`. Leaving `paused` is
 * the participant's return, as `resume` is: it establishes activity and the active deadline, so
 * the paused deadline is never replaced by the shorter active one counted from the pause.
 */
function activation(
  lock: Pick<Locked<LiveSession>, "interview" | "policy">,
  row: LiveSession,
  now: Date,
) {
  if (lock.interview.status !== "paused")
    return { interview: { status: "active" as const, updatedAt: now }, session: {} };
  const deadline = startedSessionDeadline(row.firstStartedAt, now, false, lock.policy.retention);
  return {
    interview: { status: "active" as const, updatedAt: now, expiresAt: deadline.expiresAt },
    session: { lastParticipantActivityAt: now, deadlineKind: deadline.deadlineKind },
  };
}
function requireWriter<S extends LiveSession>(
  lock: Pick<Locked<S>, "now" | "interview" | "session">,
  writer: SessionWriter,
): S {
  const row = lock.session;
  if (!row || !mutable(lock.interview.status)) throw conflict("not_active");
  if (
    row.generation !== writer.generation ||
    row.leaseHash !== hashToken(writer.token) ||
    row.leaseExpiresAt === null ||
    row.leaseExpiresAt <= lock.now
  )
    throw conflict("writer_lost");
  return row;
}
/**
 * The writer this token and generation name, also once its lease has run out: only a takeover, a
 * pause, a submission or an ended lifetime changes them, so no other tab can own it meanwhile
 * (#394). Its lease may be renewed ({@link renewLease}); every other action still needs a live one.
 */
function sameWriter(row: LiveSession, writer: SessionWriter): boolean {
  return (
    row.leaseHash !== null &&
    row.generation === writer.generation &&
    row.leaseHash === hashToken(writer.token)
  );
}
/**
 * Renews the lease of {@link sameWriter}. A lease that had run out ends what it fenced, as the
 * expiry did: a claimed turn stays aborted and a replan claim goes back to `replan_required`, so a
 * renewal never revives either. The confirmation and `needsReconfirmation` stay as they are. The
 * caller cancels the local work when {@link endsClaims} said so.
 */
async function renewLease(
  lock: Locked<LiveSession>,
  row: LiveSession,
  now: Date = lock.now,
): Promise<Date> {
  const leaseExpiresAt = new Date(now.getTime() + INTERVIEW_LEASE_MS);
  const lapsed = row.leaseExpiresAt === null || row.leaseExpiresAt <= now;
  await lock.tx
    .update(interviewSessions)
    .set({
      leaseExpiresAt,
      ...(lapsed
        ? {
            activeTurnId: null,
            replanClaimId: null,
            replanState: row.replanState === "replanning" ? "replan_required" : row.replanState,
          }
        : {}),
    })
    .where(eq(interviewSessions.interviewId, lock.interview.id));
  if (lapsed)
    await lock.tx
      .update(interviewTurns)
      .set({ status: "aborted", finishedAt: now })
      .where(
        and(
          eq(interviewTurns.interviewId, lock.interview.id),
          eq(interviewTurns.status, "claimed"),
        ),
      );
  return leaseExpiresAt;
}
/** Whether {@link renewLease} ends a turn or a replan claim: the lease had run out under one. */
function endsClaims(row: LiveSession, now: Date): boolean {
  return (
    (row.activeTurnId !== null || row.replanClaimId !== null) &&
    (row.leaseExpiresAt === null || row.leaseExpiresAt <= now)
  );
}
/** SQL authority, shared by every process. Never holds a transaction across model/provider work. */
interface SessionStoreOptions {
  readonly db: Database;
  readonly keyConfigured: boolean;
  readonly now?: () => Date;
  /**
   * Best-effort local physical cancellation, after durable invalidation commits. `writer`: a
   * takeover or pause replaced only the writer generation, so the participant's read-only preview
   * keeps running; `session`: expiry ended the participant's access to the whole session.
   */
  readonly cancelLocal?: (id: string, scope: "writer" | "session") => void;
  readonly log?: { error(details: object, message: string): void };
}

export class InterviewSessionStore {
  private readonly options: SessionStoreOptions;
  constructor(options: SessionStoreOptions) {
    this.options = options;
  }

  private cancelLocal(id: string, scope: "writer" | "session"): void {
    try {
      this.options.cancelLocal?.(id, scope);
    } catch {
      this.options.log?.error(
        { interviewId: id },
        "Local interview cancellation failed; durable fence remains active",
      );
    }
  }

  /** Every locked access: identity FOR UPDATE, policy FOR SHARE, then the session row FOR UPDATE
   * with materialized expiry, in one transaction. */
  private locked<T>(id: string, userId: string, run: (lock: Locked) => Promise<T>): Promise<T> {
    // `content: true` selects the whole row, so the callback receives the type it declares.
    return this.transact(id, userId, true, run as (lock: Locked<LiveSession>) => Promise<T>);
  }

  /** The same locks and expiry as `locked`, but the session row is selected without its content:
   * for callbacks that never read or merge the content. */
  private lockedLean<T>(
    id: string,
    userId: string,
    run: (lock: Locked<LiveSession>) => Promise<T>,
  ): Promise<T> {
    return this.transact(id, userId, false, run);
  }

  private async transact<T>(
    id: string,
    userId: string,
    content: boolean,
    run: (lock: Locked<LiveSession>) => Promise<T>,
  ): Promise<T> {
    let cancelled = false;
    const result = await this.options.db
      .transaction(async (tx) => {
        const [identity] = await tx
          .select()
          .from(interviews)
          .where(eq(interviews.id, id))
          .for("update");
        if (!identity || identity.userId !== userId)
          throw new ApiProblem("not_found", "No such interview");
        const [settings] = await tx
          .select()
          .from(aiSettings)
          .where(eq(aiSettings.id, 1))
          .for("share");
        const policy = AiSettings.parse(settings?.settings);
        const clock = () => this.options.now?.() ?? new Date();
        const expired = content
          ? await materializeInterviewExpiry(tx, identity, policy, clock)
          : await materializeInterviewExpiry(tx, identity, policy, clock, false);
        const { now, interview, session } = expired;
        cancelled = expired.invalidated;
        // A refusal after materialized expiry must not roll back that expiry/fence.
        try {
          return { value: await run({ tx, now, policy, interview, session: session ?? null }) };
        } catch (error) {
          if (error instanceof ApiProblem && (cancelled || interview.status !== identity.status))
            return { error };
          throw error;
        }
      })
      .catch((error: unknown) => {
        if (error instanceof DrizzleQueryError) {
          // The original error contains SQL parameters and may include retained provider blocks.
          this.options.log?.error(
            { dependency: "interview_storage", interviewId: id },
            "Interview SQL operation failed",
          );
          throw new ApiProblem("service_unavailable", "Interview state storage is unavailable", {
            dependency: "interview_storage",
          });
        }
        throw error;
      });
    if (cancelled) this.cancelLocal(id, "session");
    if ("error" in result) throw result.error;
    return result.value;
  }

  /** The locked read of the identity and the session row without its content: its
   * callers check the department and the status, and a disclosure reads again. */
  read(id: string, userId: string): Promise<LeanSessionSnapshot> {
    return this.lockedLean(id, userId, async ({ interview, session }) => ({ interview, session }));
  }

  /** Read disclosure is lifetime-scoped even when submitting must await cross-store recovery. */
  readForParticipant(id: string, userId: string): Promise<SessionSnapshot> {
    return this.locked(id, userId, async ({ interview, session, policy, now }) => {
      const visible =
        session !== null &&
        session.contentPrunedAt === null &&
        (mutable(interview.status) || interview.status === "submitting") &&
        effectiveStartedDeadline({ ...interview, ...session }, policy.retention).expiresAt > now;
      return { interview, session: visible ? session : null };
    });
  }

  /** The caller already holds identity/policy/session locks. Exact login is locked last so a
   * completed logout cannot be followed by a draft publication or private disclosure. */
  private async loginAtBoundary(
    lock: Locked<LiveSession>,
    userId: string,
    loginSessionHash: string,
  ): Promise<Date> {
    if (!/^[0-9a-f]{64}$/.test(loginSessionHash))
      throw new ApiProblem("forbidden", "Live interview login is unavailable");
    const [login] = await lock.tx
      .select({ expiresAt: sessions.expiresAt })
      .from(sessions)
      .where(and(eq(sessions.tokenHash, loginSessionHash), eq(sessions.userId, userId)))
      .for("share");
    const now = this.options.now?.() ?? new Date();
    if (!Number.isFinite(now.getTime())) throw new RangeError("Invalid session clock");
    if (!login || login.expiresAt <= now)
      throw new ApiProblem("forbidden", "Live interview login is unavailable");
    return now;
  }

  private async publicationBoundary(
    lock: Locked<LiveSession>,
    userId: string,
    writer: SessionWriter,
    loginSessionHash?: string,
  ): Promise<Date> {
    if (loginSessionHash === undefined) return lock.now; // Trusted internal lifecycle calls; authenticated routes bind it.
    const now = await this.loginAtBoundary(lock, userId, loginSessionHash);
    const row = requireWriter({ ...lock, now }, writer);
    if (
      effectiveStartedDeadline({ ...lock.interview, ...row }, lock.policy.retention).expiresAt <=
      now
    )
      throw conflict("not_active");
    return now;
  }

  /** Final private disclosure: lifetime and exact login are checked after the last SQL lock wait.
   * No principal callback or other asynchronous assembly may follow this read before projection. */
  readForAuthenticatedParticipant(
    id: string,
    userId: string,
    loginSessionHash: string,
  ): Promise<SessionSnapshot> {
    return this.locked(id, userId, async (lock) => {
      const now = await this.loginAtBoundary(lock, userId, loginSessionHash);
      const { interview, session, policy } = lock;
      const visible =
        session !== null &&
        session.contentPrunedAt === null &&
        (mutable(interview.status) || interview.status === "submitting") &&
        effectiveStartedDeadline({ ...interview, ...session }, policy.retention).expiresAt > now;
      return { interview, session: visible ? session : null };
    });
  }

  /**
   * The stream's final disclosure read (the transport's guard): the same locks, expiry,
   * exact-login lock and visibility as {@link readForAuthenticatedParticipant}, but the session row
   * without its content, and the policy it locked (so the guard reads no separate settings).
   */
  readForDisclosure(
    id: string,
    userId: string,
    loginSessionHash: string,
  ): Promise<DisclosureSnapshot> {
    return this.lockedLean(id, userId, async (lock) => {
      const now = await this.loginAtBoundary(lock, userId, loginSessionHash);
      const { interview, session, policy } = lock;
      const visible =
        session !== null &&
        session.contentPrunedAt === null &&
        (mutable(interview.status) || interview.status === "submitting") &&
        effectiveStartedDeadline({ ...interview, ...session }, policy.retention).expiresAt > now;
      return { interview, session: visible ? session : null, policy };
    });
  }

  /** One plain statement outside a transaction; as in `locked`, a SQL error never carries its
   * parameters into a log or response. */
  private async plain<T>(id: string, query: () => Promise<T>): Promise<T> {
    try {
      return await query();
    } catch (error) {
      if (!(error instanceof DrizzleQueryError)) throw error;
      this.options.log?.error(
        { dependency: "interview_storage", interviewId: id },
        "Interview SQL operation failed",
      );
      throw new ApiProblem("service_unavailable", "Interview state storage is unavailable", {
        dependency: "interview_storage",
      });
    }
  }

  private clock(): Date {
    const now = this.options.now?.() ?? new Date();
    if (!Number.isFinite(now.getTime())) throw new RangeError("Invalid session clock");
    return now;
  }

  /**
   * The fence probe of a running turn's checks: the checks of {@link readTurn} (writer,
   * availability, active status, ready replan, revision, active turn and the claimed turn row)
   * from ONE plain SELECT of the interview, its session row without content, the policy and the
   * turn, with the clock read after it. It sees every takeover, pause, AI disable or newer
   * publication committed before it. It is a check, never a boundary: `publishTurn` rechecks the
   * same fence under its locks, and a probe materializes no expiry (an ended lifetime reads as
   * `not_active`; the next locked access materializes it). The callers check the principal (live
   * login, roles, grants) beside it.
   */
  async probeTurn(fence: SessionTurnFence): Promise<SessionProbe> {
    const rows: {
      interview: Identity;
      session: LiveSession | null;
      settings: unknown;
      turn: { status: string; generation: number; revision: number } | null;
    }[] = await this.plain(fence.interviewId, () =>
      this.options.db
        .select({
          interview: getTableColumns(interviews),
          session: leanSessionColumns,
          settings: aiSettings.settings,
          turn: {
            status: interviewTurns.status,
            generation: interviewTurns.generation,
            revision: interviewTurns.revision,
          },
        })
        .from(interviews)
        .leftJoin(interviewSessions, eq(interviewSessions.interviewId, interviews.id))
        .leftJoin(aiSettings, eq(aiSettings.id, 1))
        .leftJoin(interviewTurns, eq(interviewTurns.id, fence.turnId))
        .where(eq(interviews.id, fence.interviewId)),
    );
    const [found] = rows;
    if (!found || found.interview.userId !== fence.userId)
      throw new ApiProblem("not_found", "No such interview");
    const now = this.clock();
    const policy = AiSettings.parse(found.settings ?? undefined);
    const { interview, session, turn } = found;
    if (
      session !== null &&
      mutable(interview.status) &&
      effectiveStartedDeadline({ ...interview, ...session }, policy.retention).expiresAt <= now
    )
      throw conflict("not_active");
    const row = requireWriter({ now, interview, session }, fence);
    available(policy, this.options.keyConfigured);
    if (
      interview.status !== "active" ||
      row.replanState !== "ready" ||
      row.revision !== fence.revision ||
      row.activeTurnId !== fence.turnId ||
      turn?.status !== "claimed" ||
      turn.generation !== fence.generation ||
      turn.revision !== fence.revision
    )
      throw conflict("turn_changed");
    return { interview, session: row };
  }

  /**
   * The fence probe of a participant preview's checks: the identity and visibility of
   * {@link readForParticipant} (a visible, unpruned session within its lifetime) from ONE plain
   * SELECT without content, with the clock read after it. A check, never a disclosure: the
   * preview's answer comes from the locked {@link readForAuthenticatedParticipant}.
   */
  async probeForParticipant(id: string, userId: string): Promise<SessionProbe> {
    const rows: { interview: Identity; session: LiveSession | null; settings: unknown }[] =
      await this.plain(id, () =>
        this.options.db
          .select({
            interview: getTableColumns(interviews),
            session: leanSessionColumns,
            settings: aiSettings.settings,
          })
          .from(interviews)
          .leftJoin(interviewSessions, eq(interviewSessions.interviewId, interviews.id))
          .leftJoin(aiSettings, eq(aiSettings.id, 1))
          .where(eq(interviews.id, id)),
      );
    const [found] = rows;
    if (!found || found.interview.userId !== userId)
      throw new ApiProblem("not_found", "No such interview");
    const now = this.clock();
    const policy = AiSettings.parse(found.settings ?? undefined);
    const { interview, session } = found;
    const visible =
      session !== null &&
      session.contentPrunedAt === null &&
      (mutable(interview.status) || interview.status === "submitting") &&
      effectiveStartedDeadline({ ...interview, ...session }, policy.retention).expiresAt > now;
    return { interview, session: visible ? session : null };
  }

  /**
   * The per-event liveness read of a running turn (`assertLive`): ONE plain SELECT of the
   * policy, the interview, its session row without content and the exact login, with no lock and
   * no transaction, and the clock read after it. It sees every logout, invitation revocation,
   * takeover or AI disable committed before it. It is a check, never a boundary: publications and
   * the stream's final disclosure keep their locked reads, and it materializes no expiry (a
   * lifetime that ended reads as not live; the next locked access materializes it). `null`: no
   * live session of this user's exact login.
   */
  async readLive(
    id: string,
    userId: string,
    loginSessionHash: string,
  ): Promise<LiveSnapshot | null> {
    if (!/^[0-9a-f]{64}$/.test(loginSessionHash)) return null;
    const rows: {
      interview: Identity;
      session: LiveSession | null;
      settings: unknown;
      loginExpiresAt: Date | null;
    }[] = await this.plain(id, () =>
      this.options.db
        .select({
          interview: getTableColumns(interviews),
          session: leanSessionColumns,
          settings: aiSettings.settings,
          loginExpiresAt: sessions.expiresAt,
        })
        .from(interviews)
        .leftJoin(interviewSessions, eq(interviewSessions.interviewId, interviews.id))
        .leftJoin(aiSettings, eq(aiSettings.id, 1))
        .leftJoin(
          sessions,
          and(eq(sessions.tokenHash, loginSessionHash), eq(sessions.userId, userId)),
        )
        .where(eq(interviews.id, id)),
    );
    const [row] = rows;
    if (!row || row.interview.userId !== userId || row.settings === null) return null;
    const policy = AiSettings.parse(row.settings);
    const { interview, session } = row;
    const now = this.clock();
    const live =
      row.loginExpiresAt !== null &&
      row.loginExpiresAt > now &&
      session !== null &&
      session.contentPrunedAt === null &&
      mutable(interview.status) &&
      effectiveStartedDeadline({ ...interview, ...session }, policy.retention).expiresAt > now;
    return live ? { interview, session, policy } : null;
  }

  /** Called at startup/daily too; logical expiry is already enforced on every service access. */
  maintain(id: string, userId: string) {
    return this.lockedLean(id, userId, async (lock) => {
      const row = lock.session;
      if (!row) return false;
      let logicalSubmissionExpiry: Date | null = null;
      let maintenanceNow = lock.now;
      if (lock.interview.status === "submitting") {
        const [pending] = await lock.tx
          .select()
          .from(interviewSubmissionAttempts)
          .where(
            and(
              eq(interviewSubmissionAttempts.interviewId, id),
              eq(interviewSubmissionAttempts.state, "pending"),
            ),
          )
          .for("update");
        const now = this.options.now?.() ?? new Date();
        maintenanceNow = now;
        const deadline = effectiveStartedDeadline(
          { ...lock.interview, ...row },
          lock.policy.retention,
        ).expiresAt;
        // Reads still mask expired submitting contents without blindly changing identity. Only
        // maintenance after actual failed recovery can settle it at its finite logical deadline.
        // An in-flight recovery keeps its input/consent until it finishes or its lease expires.
        if (
          !pending ||
          pending.executionVersion === 0 ||
          pending.executionTokenHash !== null ||
          (pending.executionExpiresAt !== null && pending.executionExpiresAt > now) ||
          deadline > now ||
          deadline.getTime() + lock.policy.retention.expiredCleanupDays * 86400000 > now.getTime()
        )
          return false;
        logicalSubmissionExpiry = deadline;
        await lock.tx
          .update(interviews)
          .set({ status: "expired", expiresAt: deadline, updatedAt: now })
          .where(eq(interviews.id, id));
        await lock.tx
          .update(interviewSessions)
          .set({ terminalAt: deadline })
          .where(eq(interviewSessions.interviewId, id));
      }
      // Pending attempts must retain their recovery input. Once recovery settles them, a later
      // sweep must still prune it even when the session's own transcript was already removed.
      if (row.contentPrunedAt !== null) {
        await this.quarantineExpiredRecovery(lock);
        await this.markUnavailableEvidence(lock);
        const pruned = await lock.tx
          .update(interviewSubmissionAttempts)
          .set({ intent: null })
          .where(
            and(
              eq(interviewSubmissionAttempts.interviewId, id),
              sql`${interviewSubmissionAttempts.intent} is not null`,
              sql`(${interviewSubmissionAttempts.state} in ('aborted','quarantined') or (${interviewSubmissionAttempts.state} = 'completed' and (exists (select 1 from ${interviewProposalEvidence} where ${interviewProposalEvidence.attemptId} = ${interviewSubmissionAttempts.id}) or not exists (select 1 from ${proposals} where ${proposals.number} = ${interviewSubmissionAttempts.proposalNumber}))))`,
            ),
          )
          .returning({ id: interviewSubmissionAttempts.id });
        return pruned.length > 0 || logicalSubmissionExpiry !== null;
      }
      let proposalClosedAt: Date | null = null;
      let missingSubmittedProposal = false;
      if (lock.interview.status === "submitted" && row.proposalNumber !== null) {
        const [proposal] = await lock.tx
          .select()
          .from(proposals)
          .where(
            and(
              eq(proposals.number, row.proposalNumber),
              eq(proposals.origin, "interview"),
              eq(proposals.originRef, id),
            ),
          );
        missingSubmittedProposal = proposal === undefined;
        if (proposal?.status === "merged") proposalClosedAt = proposal.mergedAt;
        else if (proposal?.status === "declined" || proposal?.status === "withdrawn")
          proposalClosedAt = proposal.closedAt;
      }
      // A partial restore without its proposal row has no verifiable closure date. Bound raw
      // retention from the known submission time; do not invent a closure or erase its receipt.
      const cleanupAt =
        missingSubmittedProposal && row.terminalAt !== null
          ? new Date(
              row.terminalAt.getTime() +
                lock.policy.retention.closedProposalTranscriptDays * 86400000,
            )
          : sessionCleanupDeadline(
              {
                status: logicalSubmissionExpiry === null ? lock.interview.status : "expired",
                terminalAt: logicalSubmissionExpiry ?? row.terminalAt,
                proposalClosedAt,
              },
              lock.policy.retention,
            );
      if (cleanupAt === null || cleanupAt > maintenanceNow) return false;
      await lock.tx
        .update(interviewSessions)
        .set({
          content: emptySessionContent(),
          confirmation: null,
          replanIssues: [],
          contentPrunedAt: maintenanceNow,
          terminalAt: logicalSubmissionExpiry ?? row.terminalAt,
          generation: row.generation + 1,
          revision: row.revision + 1,
          activeTurnId: null,
          replanClaimId: null,
          leaseHash: null,
          leaseExpiresAt: null,
        })
        .where(eq(interviewSessions.interviewId, id));
      await this.quarantineExpiredRecovery(lock);
      await this.markUnavailableEvidence(lock);
      await lock.tx
        .update(interviewSubmissionAttempts)
        .set({ intent: null })
        .where(
          and(
            eq(interviewSubmissionAttempts.interviewId, id),
            sql`(${interviewSubmissionAttempts.state} in ('aborted','quarantined') or (${interviewSubmissionAttempts.state} = 'completed' and (exists (select 1 from ${interviewProposalEvidence} where ${interviewProposalEvidence.attemptId} = ${interviewSubmissionAttempts.id}) or not exists (select 1 from ${proposals} where ${proposals.number} = ${interviewSubmissionAttempts.proposalNumber}))))`,
          ),
        );
      return true; // No identity, proposal, audit, turn idempotency or budget row is deleted.
    });
  }

  /** A still-pending attempted claim whose token was released records unsuccessful recovery.
   * This also covers the first recovery after0018 migration (version0→1), without assuming a
   * counter value means a specific producer. At finite cleanup it stays private/enduringly
   * unique, never a successful submission and never adoption/deletion of unknown Git content. */
  private async quarantineExpiredRecovery(lock: Locked<LiveSession>) {
    const attempts = await lock.tx
      .select()
      .from(interviewSubmissionAttempts)
      .where(
        and(
          eq(interviewSubmissionAttempts.interviewId, lock.interview.id),
          eq(interviewSubmissionAttempts.state, "pending"),
        ),
      )
      .for("update");
    const now = this.options.now?.() ?? new Date();
    for (const attempt of attempts) {
      if (
        attempt.executionVersion === 0 ||
        attempt.executionTokenHash !== null ||
        (attempt.executionExpiresAt !== null && attempt.executionExpiresAt > now)
      )
        continue;
      await lock.tx
        .update(interviewSubmissionAttempts)
        .set({
          state: "quarantined",
          intent: null,
          executionTokenHash: null,
          executionExpiresAt: null,
          updatedAt: now,
        })
        .where(eq(interviewSubmissionAttempts.id, attempt.id));
    }
  }

  /** A missing/corrupt restore cannot force indefinite raw-intent retention or fake evidence.
   * Recovery attempts a real backfill before maintenance; finite cleanup records this honest limit. */
  private async markUnavailableEvidence(lock: Locked<LiveSession>) {
    const completed = await lock.tx
      .select()
      .from(interviewSubmissionAttempts)
      .where(
        and(
          eq(interviewSubmissionAttempts.interviewId, lock.interview.id),
          eq(interviewSubmissionAttempts.state, "completed"),
        ),
      )
      .for("update");
    for (const attempt of completed) {
      if (attempt.proposalNumber === null || attempt.proposalCommit === null) continue;
      const [proposal] = await lock.tx
        .select({ number: proposals.number })
        .from(proposals)
        .where(eq(proposals.number, attempt.proposalNumber));
      if (!proposal) {
        // This static marker is written after the content-prune reset and retained on repeat sweeps.
        await lock.tx
          .update(interviewSessions)
          .set({ replanIssues: [{ kind: "replan", reason: "submission_evidence_unavailable" }] })
          .where(eq(interviewSessions.interviewId, lock.interview.id));
        continue;
      }
      await lock.tx
        .insert(interviewProposalEvidence)
        .values({
          attemptId: attempt.id,
          proposalNumber: attempt.proposalNumber,
          commit: attempt.proposalCommit,
          evidence: {
            state: "unavailable",
            reason: "evidence_unavailable",
            confirmationHash: attempt.confirmationHash,
            planHash: attempt.planHash,
            resultHash: attempt.resultHash,
          },
          createdAt: lock.now,
        })
        .onConflictDoNothing();
    }
  }

  /**
   * Human begins after disclosure. A retry does not overwrite first-start, content or consent. A
   * session that accepted an older notice accepts the current one here; only the notice
   * version and its acceptance time change.
   */
  async begin(id: string, userId: string, noticeVersion: string, pinnedMain: string | null) {
    if (noticeVersion !== INTERVIEW_NOTICE_VERSION) throw conflict("notice_changed");
    return this.lockedLean(id, userId, async (lock) => {
      const { tx, now, policy, interview, session } = lock;
      available(policy, this.options.keyConfigured);
      if (session && mutable(interview.status)) {
        if (session.noticeVersion === noticeVersion) return { interview, session };
        const [accepted] = await tx
          .update(interviewSessions)
          .set({ noticeVersion, noticeAcceptedAt: now })
          .where(eq(interviewSessions.interviewId, id))
          .returning(leanSessionColumns);
        if (!accepted) throw new Error("Notice acceptance returned no row");
        return { interview, session: accepted };
      }
      if (interview.status !== "invited") throw conflict("not_invited");
      const deadline = startedSessionDeadline(now, now, false, policy.retention);
      const [created] = await tx
        .insert(interviewSessions)
        .values({
          interviewId: id,
          firstStartedAt: now,
          lastParticipantActivityAt: now,
          noticeVersion,
          noticeAcceptedAt: now,
          originalBaseCommit: pinnedMain,
          acceptedBaseCommit: pinnedMain,
          candidateMainCommit: pinnedMain,
          content: emptySessionContent(),
          deadlineKind: deadline.deadlineKind,
        })
        .returning(leanSessionColumns);
      const [active] = await tx
        .update(interviews)
        .set({ status: "active", updatedAt: now, expiresAt: deadline.expiresAt })
        .where(eq(interviews.id, id))
        .returning();
      if (!created || !active) throw new Error("Session start returned no row");
      return { interview: active, session: created };
    });
  }

  /** No token in read-only responses. A still-live other tab requires explicit takeover. */
  async acquire(
    id: string,
    userId: string,
    input: { readonly takeover: boolean; readonly writer?: SessionWriter },
    /** Internal deterministic review entry, never accepted from a client mode/flag. */
    reviewLoginSessionHash?: string,
  ) {
    let invalidated = false;
    const result = await this.lockedLean(id, userId, async (lock) => {
      const { tx, session, interview, policy } = lock;
      if (reviewLoginSessionHash === undefined) available(policy, this.options.keyConfigured);
      if (!session || !mutable(interview.status)) throw conflict("not_active");
      const now =
        reviewLoginSessionHash === undefined
          ? lock.now
          : await this.loginAtBoundary(lock, userId, reviewLoginSessionHash);
      if (effectiveStartedDeadline({ ...interview, ...session }, policy.retention).expiresAt <= now)
        throw conflict("not_active");
      // The tab's own writer renews its lease, also a lapsed one (#394): the confirmation stays.
      const owns = input.writer !== undefined && sameWriter(session, input.writer);
      if (
        !owns &&
        !input.takeover &&
        session.leaseExpiresAt !== null &&
        session.leaseExpiresAt > now
      )
        return { writable: false as const, writer: null, leaseExpiresAt: session.leaseExpiresAt };
      if (owns) {
        invalidated = endsClaims(session, now);
        const leaseExpiresAt = await renewLease(lock, session, now);
        return { writable: true as const, writer: input.writer ?? null, leaseExpiresAt };
      }
      const token = randomBytes(32).toString("base64url");
      const generation = session.generation + 1;
      const leaseExpiresAt = new Date(now.getTime() + INTERVIEW_LEASE_MS);
      await tx
        .update(interviewSessions)
        .set({
          generation,
          confirmation: null,
          needsReconfirmation:
            session.needsReconfirmation || session.confirmation?.confirmedAt != null,
          leaseHash: hashToken(token),
          leaseExpiresAt,
          activeTurnId: null,
          replanClaimId: null,
          replanState:
            session.replanState === "replanning" ? "replan_required" : session.replanState,
        })
        .where(eq(interviewSessions.interviewId, id));
      await tx
        .update(interviewTurns)
        .set({ status: "aborted", finishedAt: now })
        .where(and(eq(interviewTurns.interviewId, id), eq(interviewTurns.status, "claimed")));
      invalidated = true;
      return { writable: true as const, writer: { token, generation }, leaseExpiresAt };
    });
    if (invalidated) this.cancelLocal(id, "writer");
    return result;
  }

  /**
   * Renews the writer's lease, also one that ran out while the tab's timers slept (#394); a
   * replaced writer (takeover, pause) is refused as `writer_lost`. No participant activity,
   * first-start or retention extension.
   */
  async heartbeat(id: string, userId: string, writer: SessionWriter) {
    let invalidated = false;
    const result = await this.lockedLean(id, userId, async (lock) => {
      const row = lock.session;
      if (!row || !mutable(lock.interview.status)) throw conflict("not_active");
      if (!sameWriter(row, writer)) throw conflict("writer_lost");
      invalidated = endsClaims(row, lock.now);
      return { leaseExpiresAt: await renewLease(lock, row) };
    });
    if (invalidated) this.cancelLocal(id, "writer");
    return result;
  }

  async pause(id: string, userId: string, writer: SessionWriter) {
    const result = await this.lockedLean(id, userId, async (lock) => {
      const row = requireWriter(lock, writer);
      if (lock.interview.status === "paused") return;
      const deadline = startedSessionDeadline(
        row.firstStartedAt,
        lock.now,
        true,
        lock.policy.retention,
      );
      await lock.tx
        .update(interviews)
        .set({ status: "paused", updatedAt: lock.now, expiresAt: deadline.expiresAt })
        .where(eq(interviews.id, id));
      await lock.tx
        .update(interviewSessions)
        .set({
          lastParticipantActivityAt: lock.now,
          deadlineKind: deadline.deadlineKind,
          generation: row.generation + 1,
          leaseHash: null,
          leaseExpiresAt: null,
          activeTurnId: null,
          replanClaimId: null,
          replanState: row.replanState === "replanning" ? "replan_required" : row.replanState,
        })
        .where(eq(interviewSessions.interviewId, id));
      await lock.tx
        .update(interviewTurns)
        .set({ status: "aborted", finishedAt: lock.now })
        .where(and(eq(interviewTurns.interviewId, id), eq(interviewTurns.status, "claimed")));
    });
    this.cancelLocal(id, "writer");
    return result;
  }

  /** A participant resume pins exactly one main SHA; stale nonempty content stays accepted on its old base. */
  resume(
    id: string,
    userId: string,
    writer: SessionWriter,
    candidateMainCommit: string | null,
    loginSessionHash?: string,
  ) {
    return this.locked(id, userId, async (lock) => {
      const row = requireWriter(lock, writer);
      available(lock.policy, this.options.keyConfigured);
      if (row.activeTurnId !== null) throw conflict("turn_running");
      if (row.replanState === "replanning") throw conflict("replan_running");
      const now = await this.publicationBoundary(lock, userId, writer, loginSessionHash);
      const moved = candidateMainCommit !== row.acceptedBaseCommit;
      const empty = row.content.operations.length === 0 && row.content.generatedBpmn.length === 0;
      const ready = !moved || empty;
      const deadline = startedSessionDeadline(
        row.firstStartedAt,
        now,
        false,
        lock.policy.retention,
      );
      const needsReconfirmation =
        row.needsReconfirmation || (moved && lock.interview.status === "confirmed");
      const [identity] = await lock.tx
        .update(interviews)
        .set({
          status: lock.interview.status === "confirmed" && !moved ? "confirmed" : "active",
          expiresAt: deadline.expiresAt,
          updatedAt: now,
        })
        .where(eq(interviews.id, id))
        .returning();
      const [session] = await lock.tx
        .update(interviewSessions)
        .set({
          candidateMainCommit,
          lastParticipantActivityAt: now,
          deadlineKind: deadline.deadlineKind,
          replanState: ready ? "ready" : "replan_required",
          replanClaimId: null,
          replanIssues: [],
          needsReconfirmation,
          ...(moved && empty
            ? { acceptedBaseCommit: candidateMainCommit, revision: row.revision + 1 }
            : {}),
        })
        .where(eq(interviewSessions.interviewId, id))
        .returning();
      if (!identity || !session) throw new Error("Session resume returned no row");
      return { interview: identity, session };
    });
  }

  /** Durable replay claim is committed before invoking the off-thread adapter. */
  claimReplan(id: string, userId: string, writer: SessionWriter, loginSessionHash?: string) {
    return this.locked(id, userId, async (lock) => {
      const row = requireWriter(lock, writer);
      available(lock.policy, this.options.keyConfigured);
      if (row.activeTurnId !== null) throw conflict("turn_running");
      if (row.replanState !== "replan_required" && row.replanState !== "refused")
        throw conflict("replan_not_required");
      await this.publicationBoundary(lock, userId, writer, loginSessionHash);
      const claimId = randomUUID();
      await lock.tx
        .update(interviewSessions)
        .set({ replanState: "replanning", replanClaimId: claimId })
        .where(eq(interviewSessions.interviewId, id));
      return {
        claimId,
        revision: row.revision,
        input: {
          interviewId: id,
          department: `org:${lock.interview.department}` as const,
          originalBaseCommit: row.originalBaseCommit,
          acceptedBaseCommit: row.acceptedBaseCommit,
          candidateMainCommit: row.candidateMainCommit,
          revision: row.revision,
          generation: row.generation,
          content: row.content,
        },
      };
    });
  }

  finishReplan(
    id: string,
    userId: string,
    writer: SessionWriter,
    claim: {
      readonly claimId: string;
      readonly revision: number;
      readonly candidateMainCommit: string | null;
    },
    result:
      | { readonly ok: true; readonly content: InterviewSessionContent }
      | { readonly ok: false; readonly issues: readonly InterviewSessionOpenPoint[] },
    loginSessionHash?: string,
  ) {
    return this.lockedLean(id, userId, async (lock) => {
      const row = requireWriter(lock, writer);
      available(lock.policy, this.options.keyConfigured);
      if (
        row.activeTurnId !== null ||
        row.replanState !== "replanning" ||
        row.replanClaimId !== claim.claimId ||
        row.revision !== claim.revision ||
        row.candidateMainCommit !== claim.candidateMainCommit
      )
        throw conflict("replan_changed");
      await this.publicationBoundary(lock, userId, writer, loginSessionHash);
      await lock.tx
        .update(interviewSessions)
        .set(
          result.ok
            ? {
                replanState: "ready",
                replanClaimId: null,
                replanIssues: [],
                content: result.content,
                acceptedBaseCommit: row.candidateMainCommit,
                revision: row.revision + 1,
              }
            : { replanState: "refused", replanClaimId: null, replanIssues: [...result.issues] },
        )
        .where(eq(interviewSessions.interviewId, id));
      return result.ok;
    });
  }

  /** Durable request key is recorded before provider work. Never returns launch permission twice. */
  claimTurn(
    id: string,
    userId: string,
    writer: SessionWriter,
    input: { readonly requestId: string; readonly inputHash: string; readonly revision: number },
  ) {
    return this.lockedLean(id, userId, async (lock) => {
      const row = requireWriter(lock, writer);
      available(lock.policy, this.options.keyConfigured);
      const [existing] = await lock.tx
        .select()
        .from(interviewTurns)
        .where(
          and(eq(interviewTurns.interviewId, id), eq(interviewTurns.requestId, input.requestId)),
        );
      if (existing) {
        if (existing.inputHash !== input.inputHash) throw conflict("request_changed");
        return { launch: false as const, turn: existing, fence: null };
      }
      if (lock.interview.status !== "active" || row.replanState !== "ready")
        throw conflict("not_ready");
      // Consent covers the data a turn sends: an older notice is accepted again first.
      if (row.noticeVersion !== INTERVIEW_NOTICE_VERSION) throw conflict("notice_changed");
      if (row.revision !== input.revision) throw conflict("revision_changed");
      if (row.activeTurnId !== null) throw conflict("turn_running");
      const turnId = randomUUID();
      const [turn] = await lock.tx
        .insert(interviewTurns)
        .values({
          id: turnId,
          interviewId: id,
          requestId: input.requestId,
          inputHash: input.inputHash,
          generation: row.generation,
          revision: row.revision,
          createdAt: lock.now,
        })
        .returning();
      if (!turn) throw new Error("Turn claim returned no row");
      const deadline = startedSessionDeadline(
        row.firstStartedAt,
        lock.now,
        false,
        lock.policy.retention,
      );
      await lock.tx
        .update(interviews)
        .set({ updatedAt: lock.now, expiresAt: deadline.expiresAt })
        .where(eq(interviews.id, id));
      await lock.tx
        .update(interviewSessions)
        .set({
          activeTurnId: turnId,
          lastParticipantActivityAt: lock.now,
          deadlineKind: deadline.deadlineKind,
        })
        .where(eq(interviewSessions.interviewId, id));
      const fence: SessionTurnFence = {
        ...writer,
        interviewId: id,
        userId,
        turnId,
        revision: row.revision,
      };
      return { launch: true as const, turn, fence };
    });
  }

  /** Deterministic lease acquisition for human review/submit, including AI-off or exhausted budgets. */
  acquireReview(
    id: string,
    userId: string,
    input: { readonly takeover: boolean; readonly writer?: SessionWriter },
    loginSessionHash: string,
  ) {
    return this.acquire(id, userId, input, loginSessionHash);
  }

  /** Human review has no provider/key/budget dependency and may replay a stale accepted draft.
   * It returns the content's {@link intentDigest}, which {@link probeReview} compares. */
  readForReview(
    id: string,
    userId: string,
    writer: SessionWriter,
    loginSessionHash: string,
  ): Promise<ReviewSnapshot> {
    return this.locked(id, userId, async (lock) => {
      const row = requireWriter(lock, writer);
      if (row.activeTurnId !== null) throw conflict("turn_running");
      if (row.replanState === "replanning") throw conflict("replan_running");
      await this.publicationBoundary(lock, userId, writer, loginSessionHash);
      // The row is locked: the digest is of the content this read returns.
      const [digest] = await lock.tx
        .select({ intentDigest })
        .from(interviewSessions)
        .where(eq(interviewSessions.interviewId, id));
      if (!digest) throw conflict("not_active");
      return { interview: lock.interview, session: row, intentDigest: digest.intentDigest };
    });
  }

  /**
   * The fence probe of the review's checks around the confirmation and submit worker waits:
   * the checks of {@link readForReview} (writer, no running turn or replan, the exact
   * login, the lifetime) from ONE plain SELECT of the interview, its session row without content,
   * the policy, the login and the content's {@link intentDigest}, with the clock read after it.
   * It is a check, never a boundary: `prepareConfirmation` and `claimSubmission` compare revision,
   * base commits and intent again under their locks, and it materializes no expiry (an ended
   * lifetime refuses as `not_active`; the next locked access materializes it). The caller checks
   * the principal (roles, grants) beside it.
   */
  async probeReview(
    id: string,
    userId: string,
    writer: SessionWriter,
    loginSessionHash: string,
  ): Promise<ReviewProbe> {
    if (!/^[0-9a-f]{64}$/.test(loginSessionHash))
      throw new ApiProblem("forbidden", "Live interview login is unavailable");
    const rows: {
      interview: Identity;
      session: LiveSession | null;
      settings: unknown;
      loginExpiresAt: Date | null;
      intentDigest: string | null;
    }[] = await this.plain(id, () =>
      this.options.db
        .select({
          interview: getTableColumns(interviews),
          session: leanSessionColumns,
          settings: aiSettings.settings,
          loginExpiresAt: sessions.expiresAt,
          intentDigest,
        })
        .from(interviews)
        .leftJoin(interviewSessions, eq(interviewSessions.interviewId, interviews.id))
        .leftJoin(aiSettings, eq(aiSettings.id, 1))
        .leftJoin(
          sessions,
          and(eq(sessions.tokenHash, loginSessionHash), eq(sessions.userId, userId)),
        )
        .where(eq(interviews.id, id)),
    );
    const [found] = rows;
    if (!found || found.interview.userId !== userId)
      throw new ApiProblem("not_found", "No such interview");
    const now = this.clock();
    const policy = AiSettings.parse(found.settings ?? undefined);
    const { interview, session } = found;
    const row = requireWriter({ now, interview, session }, writer);
    if (row.activeTurnId !== null) throw conflict("turn_running");
    if (row.replanState === "replanning") throw conflict("replan_running");
    if (found.loginExpiresAt === null || found.loginExpiresAt <= now)
      throw new ApiProblem("forbidden", "Live interview login is unavailable");
    if (effectiveStartedDeadline({ ...interview, ...row }, policy.retention).expiresAt <= now)
      throw conflict("not_active");
    if (found.intentDigest === null) throw conflict("not_active");
    return { interview, session: row, intentDigest: found.intentDigest };
  }

  /** Commit a worker-verified review version; no compiler/provider/Git work runs under this lock. */
  prepareConfirmation(
    id: string,
    userId: string,
    writer: SessionWriter,
    input: {
      readonly revision: number;
      readonly originalBaseCommit: string | null;
      readonly intentHash: string;
      readonly baseCommit: string;
      readonly content: InterviewSessionContent;
    },
    loginSessionHash: string,
  ): Promise<InterviewConfirmationSnapshot> {
    return this.locked(id, userId, async (lock) => {
      const row = requireWriter(lock, writer);
      if (row.activeTurnId !== null || row.replanState === "replanning")
        throw conflict("turn_running");
      if (
        row.revision !== input.revision ||
        row.originalBaseCommit !== input.originalBaseCommit ||
        draftIntentHash(freezeInterviewIntent(row.content)) !== input.intentHash
      )
        throw conflict("revision_changed");
      const now = await this.publicationBoundary(lock, userId, writer, loginSessionHash);
      const intent = freezeInterviewIntent(input.content);
      if (
        row.confirmation !== null &&
        row.confirmation.revision === row.revision &&
        row.confirmation.generation === row.generation &&
        row.confirmation.baseCommit === input.baseCommit &&
        row.confirmation.resultHash === interviewResultHash(intent)
      ) {
        requireInterviewSnapshot(row.confirmation);
        return row.confirmation;
      }
      const revision = row.revision + 1;
      const content = { ...row.content, ...intent };
      const confirmation = prepareInterviewSnapshot({
        revision,
        generation: row.generation,
        originalBaseCommit: row.originalBaseCommit,
        baseCommit: input.baseCommit,
        content,
        now,
      });
      const activated = activation(lock, row, now);
      await lock.tx
        .update(interviewSessions)
        .set({
          ...activated.session,
          content,
          revision,
          confirmation,
          acceptedBaseCommit: input.baseCommit,
          candidateMainCommit: input.baseCommit,
          replanState: "ready",
          replanClaimId: null,
          replanIssues: [],
          needsReconfirmation: row.needsReconfirmation || lock.interview.status === "confirmed",
        })
        .where(eq(interviewSessions.interviewId, id));
      await lock.tx.update(interviews).set(activated.interview).where(eq(interviews.id, id));
      return confirmation;
    });
  }

  /** Explicit ID/hash consent records only the exact prepared version, never a new model summary. */
  confirm(
    id: string,
    userId: string,
    writer: SessionWriter,
    input: {
      readonly revision: number;
      readonly confirmationId: string;
      readonly confirmationHash: string;
    },
    loginSessionHash: string,
  ): Promise<ConfirmedInterviewSnapshot> {
    return this.locked(id, userId, async (lock) => {
      const row = requireWriter(lock, writer);
      const snapshot = row.confirmation;
      if (row.activeTurnId !== null || row.replanState !== "ready") throw conflict("turn_running");
      if (
        snapshot === null ||
        row.revision !== input.revision ||
        snapshot.revision !== row.revision ||
        snapshot.generation !== row.generation ||
        snapshot.id !== input.confirmationId ||
        snapshot.confirmationHash !== input.confirmationHash ||
        snapshot.baseCommit !== row.acceptedBaseCommit ||
        draftIntentHash(snapshot.intent) !== draftIntentHash(freezeInterviewIntent(row.content))
      )
        throw conflict("confirmation_changed");
      requireInterviewSnapshot(snapshot);
      const now = await this.publicationBoundary(lock, userId, writer, loginSessionHash);
      if (snapshot.confirmedAt !== null && lock.interview.status === "confirmed")
        return { ...snapshot, confirmedAt: snapshot.confirmedAt };
      const confirmation = { ...snapshot, confirmedAt: now.toISOString() };
      const deadline = startedSessionDeadline(
        row.firstStartedAt,
        now,
        false,
        lock.policy.retention,
      );
      await lock.tx
        .update(interviewSessions)
        .set({
          confirmation,
          needsReconfirmation: false,
          lastParticipantActivityAt: now,
          deadlineKind: deadline.deadlineKind,
        })
        .where(eq(interviewSessions.interviewId, id));
      await lock.tx
        .update(interviews)
        .set({ status: "confirmed", expiresAt: deadline.expiresAt, updatedAt: now })
        .where(eq(interviews.id, id));
      return confirmation;
    });
  }

  /** Back-to-conversation is explicit, invalidates consent and leaves every accepted intent intact. */
  reopen(
    id: string,
    userId: string,
    writer: SessionWriter,
    revision: number,
    loginSessionHash: string,
  ) {
    return this.lockedLean(id, userId, async (lock) => {
      const row = requireWriter(lock, writer);
      if (row.revision !== revision) throw conflict("revision_changed");
      if (row.activeTurnId !== null || row.replanState === "replanning")
        throw conflict("turn_running");
      const now = await this.publicationBoundary(lock, userId, writer, loginSessionHash);
      const activated = activation(lock, row, now);
      await lock.tx
        .update(interviewSessions)
        .set({
          ...activated.session,
          confirmation: null,
          revision:
            row.revision +
            (row.confirmation !== null || lock.interview.status === "confirmed" ? 1 : 0),
          needsReconfirmation: row.needsReconfirmation || lock.interview.status === "confirmed",
          replanState: "ready",
        })
        .where(eq(interviewSessions.interviewId, id));
      await lock.tx.update(interviews).set(activated.interview).where(eq(interviews.id, id));
    });
  }

  /** A refused current-main replay becomes indexed open points while the last accepted intent stays. */
  refuseConfirmation(
    id: string,
    userId: string,
    writer: SessionWriter,
    revision: number,
    candidateMainCommit: string | null,
    issues: readonly InterviewSessionOpenPoint[],
    loginSessionHash: string,
  ) {
    return this.lockedLean(id, userId, async (lock) => {
      const row = requireWriter(lock, writer);
      if (
        row.revision !== revision ||
        row.activeTurnId !== null ||
        row.replanState === "replanning"
      )
        throw conflict("revision_changed");
      const now = await this.publicationBoundary(lock, userId, writer, loginSessionHash);
      const activated = activation(lock, row, now);
      await lock.tx
        .update(interviewSessions)
        .set({
          ...activated.session,
          confirmation: null,
          revision: row.revision + 1,
          candidateMainCommit,
          replanState: "ready",
          replanClaimId: null,
          replanIssues: [...issues],
          needsReconfirmation: row.needsReconfirmation || lock.interview.status === "confirmed",
        })
        .where(eq(interviewSessions.interviewId, id));
      await lock.tx.update(interviews).set(activated.interview).where(eq(interviews.id, id));
    });
  }

  /** Minimal durable receipt lookup remains possible after submission ends the propose grant. */
  submission(id: string, userId: string, loginSessionHash: string) {
    return this.lockedLean(id, userId, async (lock) => {
      const [attempt] = await lock.tx
        .select()
        .from(interviewSubmissionAttempts)
        .where(
          and(
            eq(interviewSubmissionAttempts.interviewId, id),
            sql`${interviewSubmissionAttempts.state} in ('pending','completed','quarantined')`,
          ),
        );
      // Even a minimal receipt is disclosed only after the last SQL wait and fresh login clock.
      await this.loginAtBoundary(lock, userId, loginSessionHash);
      return attempt ?? null;
    });
  }

  /** The only confirmed-to-submitting transition commits frozen intent before any proposal write.
   * The launching caller's first execution claim (version 1 with a fresh lease) commits in the
   * same transaction, so recovery never sees a live attempt as unclaimed. A producer that crashes
   * right after the claim becomes recoverable once that lease expires. */
  claimSubmission(
    id: string,
    userId: string,
    writer: SessionWriter,
    input: {
      readonly revision: number;
      readonly confirmationId: string;
      readonly confirmationHash: string;
      readonly intent: InterviewSubmissionIntent;
    },
    loginSessionHash: string,
  ) {
    return this.locked(id, userId, async (lock) => {
      const [existing] = await lock.tx
        .select()
        .from(interviewSubmissionAttempts)
        .where(
          and(
            eq(interviewSubmissionAttempts.interviewId, id),
            sql`${interviewSubmissionAttempts.state} in ('pending','completed','quarantined')`,
          ),
        );
      if (existing) {
        await this.loginAtBoundary(lock, userId, loginSessionHash);
        return { launch: false as const, attempt: existing };
      }
      const row = requireWriter(lock, writer),
        confirmation = row.confirmation;
      if (
        lock.interview.status !== "confirmed" ||
        row.activeTurnId !== null ||
        row.replanState !== "ready" ||
        row.needsReconfirmation ||
        confirmation === null ||
        confirmation.confirmedAt === null ||
        row.revision !== input.revision ||
        confirmation.id !== input.confirmationId ||
        confirmation.confirmationHash !== input.confirmationHash ||
        confirmation.revision !== row.revision ||
        confirmation.generation !== row.generation ||
        confirmation.baseCommit !== row.acceptedBaseCommit ||
        draftIntentHash(confirmation.intent) !== draftIntentHash(freezeInterviewIntent(row.content))
      )
        throw conflict("confirmation_changed");
      requireInterviewSnapshot(confirmation);
      const { intent } = input,
        { plan } = intent;
      if (
        draftIntentHash(intent.confirmation) !== draftIntentHash(confirmation) ||
        plan.originalBaseCommit !== row.originalBaseCommit ||
        plan.resultHash !== confirmation.resultHash ||
        plan.planHash !== plan.intent.planHash ||
        plan.resultHash !== interviewResultHash(plan.intent) ||
        draftIntentHash({
          operations: plan.intent.operations,
          generatedBpmn: plan.intent.generatedBpmn,
        }) !==
          draftIntentHash({
            operations: confirmation.intent.operations,
            generatedBpmn: confirmation.intent.generatedBpmn,
          }) ||
        plan.contentHash !== draftIntentHash({ baseCommit: plan.baseCommit, changes: plan.changes })
      )
        throw conflict("confirmation_changed");
      const now = await this.publicationBoundary(lock, userId, writer, loginSessionHash);
      const token = randomBytes(32).toString("hex");
      const [attempt] = await lock.tx
        .insert(interviewSubmissionAttempts)
        .values({
          executionVersion: 1,
          executionTokenHash: hashToken(token),
          executionExpiresAt: new Date(now.getTime() + INTERVIEW_LEASE_MS),
          interviewId: id,
          confirmationId: confirmation.id,
          revision: row.revision,
          generation: row.generation,
          confirmationHash: confirmation.confirmationHash,
          baseCommit: plan.baseCommit,
          planHash: plan.planHash,
          resultHash: plan.resultHash,
          contentHash: plan.contentHash,
          intent,
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      if (!attempt) throw new Error("Missing submission attempt");
      await lock.tx
        .update(interviews)
        .set({ status: "submitting", updatedAt: now })
        .where(eq(interviews.id, id));
      await lock.tx
        .update(interviewSessions)
        .set({ activeTurnId: null, replanClaimId: null, leaseHash: null, leaseExpiresAt: null })
        .where(eq(interviewSessions.interviewId, id));
      const execution: InterviewSubmissionExecution = {
        attemptId: attempt.id,
        version: attempt.executionVersion,
        token,
      };
      return { launch: true as const, attempt, execution };
    });
  }

  /** Short SQL execution ownership, independent of a browser lease and never held across I/O.
   * Recovery's takeover of an expired or released claim; a migrated 0018 row (version 0, no
   * lease) is claimable at once. The live producer's first claim comes from `claimSubmission`. */
  claimSubmissionExecution(id: string, userId: string, attemptId: string) {
    return this.lockedLean(id, userId, async (lock) => {
      const [attempt] = await lock.tx
        .select()
        .from(interviewSubmissionAttempts)
        .where(
          and(
            eq(interviewSubmissionAttempts.id, attemptId),
            eq(interviewSubmissionAttempts.interviewId, id),
          ),
        )
        .for("update");
      const now = this.options.now?.() ?? new Date();
      if (attempt?.state !== "pending" || attempt.intent === null) return null;
      if (attempt.executionExpiresAt !== null && attempt.executionExpiresAt > now) return null;
      const token = randomBytes(32).toString("hex"),
        version = attempt.executionVersion + 1;
      await lock.tx
        .update(interviewSubmissionAttempts)
        .set({
          executionVersion: version,
          executionTokenHash: hashToken(token),
          executionExpiresAt: new Date(now.getTime() + INTERVIEW_LEASE_MS),
        })
        .where(eq(interviewSubmissionAttempts.id, attempt.id));
      return { attemptId, version, token } satisfies InterviewSubmissionExecution;
    });
  }
  checkSubmissionExecution(id: string, userId: string, execution: InterviewSubmissionExecution) {
    return this.lockedLean(id, userId, async (lock) => {
      const [attempt] = await lock.tx
        .select()
        .from(interviewSubmissionAttempts)
        .where(
          and(
            eq(interviewSubmissionAttempts.id, execution.attemptId),
            eq(interviewSubmissionAttempts.interviewId, id),
          ),
        )
        .for("update");
      const now = this.options.now?.() ?? new Date();
      if (
        attempt?.state !== "pending" ||
        attempt.executionVersion !== execution.version ||
        attempt.executionTokenHash !== hashToken(execution.token) ||
        attempt.executionExpiresAt === null ||
        attempt.executionExpiresAt <= now
      )
        throw conflict("submission_execution_lost");
      await lock.tx
        .update(interviewSubmissionAttempts)
        .set({ executionExpiresAt: new Date(now.getTime() + INTERVIEW_LEASE_MS) })
        .where(eq(interviewSubmissionAttempts.id, attempt.id));
      return attempt;
    });
  }

  releaseSubmissionExecution(id: string, userId: string, execution: InterviewSubmissionExecution) {
    return this.lockedLean(id, userId, async (lock) => {
      await lock.tx
        .update(interviewSubmissionAttempts)
        .set({ executionTokenHash: null, executionExpiresAt: null })
        .where(
          and(
            eq(interviewSubmissionAttempts.id, execution.attemptId),
            eq(interviewSubmissionAttempts.interviewId, id),
            eq(interviewSubmissionAttempts.state, "pending"),
            eq(interviewSubmissionAttempts.executionVersion, execution.version),
            eq(interviewSubmissionAttempts.executionTokenHash, hashToken(execution.token)),
          ),
        );
    });
  }

  /** Called only after recovery proved the owned branch absent/base-only and CAS-removed it.
   * Returning to editing invalidates consent; it never extends a participant deadline. */
  abortSubmission(id: string, userId: string, execution: InterviewSubmissionExecution) {
    return this.lockedLean(id, userId, async (lock) => {
      const [attempt] = await lock.tx
        .select()
        .from(interviewSubmissionAttempts)
        .where(
          and(
            eq(interviewSubmissionAttempts.id, execution.attemptId),
            eq(interviewSubmissionAttempts.interviewId, id),
          ),
        )
        .for("update");
      const now = this.options.now?.() ?? new Date();
      if (
        attempt?.state !== "pending" ||
        attempt.executionVersion !== execution.version ||
        attempt.executionTokenHash !== hashToken(execution.token) ||
        attempt.executionExpiresAt === null ||
        attempt.executionExpiresAt <= now
      )
        throw conflict("submission_execution_lost");
      if (attempt.proposalNumber !== null) {
        const [proposal] = await lock.tx
          .select()
          .from(proposals)
          .where(eq(proposals.number, attempt.proposalNumber))
          .for("update");
        if (
          proposal &&
          (proposal.origin !== "interview" ||
            proposal.originRef !== id ||
            proposal.createdBy !== userId ||
            proposal.status !== "open" ||
            proposal.baseCommit !== attempt.baseCommit ||
            proposal.headCommit !== attempt.baseCommit)
        )
          throw conflict("submission_changed");
        if (proposal)
          await lock.tx.delete(proposals).where(eq(proposals.number, attempt.proposalNumber));
      }
      await lock.tx
        .update(interviewSubmissionAttempts)
        .set({
          state: "aborted",
          executionTokenHash: null,
          executionExpiresAt: null,
          updatedAt: now,
        })
        .where(eq(interviewSubmissionAttempts.id, attempt.id));
      const row = lock.session;
      if (
        row &&
        lock.interview.status === "submitting" &&
        row.generation === attempt.generation &&
        row.revision === attempt.revision &&
        row.contentPrunedAt === null
      ) {
        const deadline = effectiveStartedDeadline(
          { ...lock.interview, ...row },
          lock.policy.retention,
        );
        const live = deadline.expiresAt > now;
        await lock.tx
          .update(interviews)
          .set({
            status: live ? "active" : "expired",
            updatedAt: now,
            expiresAt: deadline.expiresAt,
          })
          .where(eq(interviews.id, id));
        await lock.tx
          .update(interviewSessions)
          .set({
            confirmation: null,
            needsReconfirmation: true,
            generation: row.generation + 1,
            revision: row.revision + 1,
            terminalAt: live ? row.terminalAt : deadline.expiresAt,
            leaseHash: null,
            leaseExpiresAt: null,
            activeTurnId: null,
            replanClaimId: null,
          })
          .where(eq(interviewSessions.interviewId, id));
      }
    });
  }

  /** Complete only the recoverably verified SQL/Git association; no cookie is needed to finish
   * an already authorized durable attempt. New content writes never enter through this method. */
  completeSubmission(id: string, userId: string, receipt: InterviewSubmissionReceipt) {
    return this.locked(id, userId, async (lock) => {
      const [attempt] = await lock.tx
        .select()
        .from(interviewSubmissionAttempts)
        .where(
          and(
            eq(interviewSubmissionAttempts.id, receipt.attemptId),
            eq(interviewSubmissionAttempts.interviewId, id),
          ),
        )
        .for("update");
      if (!attempt) throw conflict("submission_changed");
      if (attempt.state === "completed") {
        if (
          attempt.proposalNumber !== receipt.proposalNumber ||
          attempt.proposalCommit !== receipt.commit
        )
          throw conflict("submission_changed");
        return attempt;
      }
      const execution = receipt.execution;
      if (
        attempt.executionVersion !== execution.version ||
        attempt.executionTokenHash !== hashToken(execution.token) ||
        attempt.executionExpiresAt === null ||
        attempt.executionExpiresAt <= (this.options.now?.() ?? new Date())
      )
        throw conflict("submission_execution_lost");
      const row = lock.session,
        intent = attempt.intent;
      if (
        attempt.state !== "pending" ||
        intent === null ||
        !["submitting", "cancelled", "expired", "abandoned"].includes(lock.interview.status) ||
        row === null ||
        (lock.interview.status === "submitting" &&
          (row.revision !== attempt.revision || row.generation !== attempt.generation)) ||
        attempt.proposalNumber !== receipt.proposalNumber ||
        attempt.contentHash !== receipt.contentHash ||
        (lock.interview.status === "submitting" &&
          row.confirmation?.confirmationHash !== attempt.confirmationHash)
      )
        throw conflict("submission_changed");
      const [proposal] = await lock.tx
        .select()
        .from(proposals)
        .where(eq(proposals.number, receipt.proposalNumber))
        .for("update");
      const operations = await lock.tx
        .select()
        .from(proposalOperations)
        .where(eq(proposalOperations.number, receipt.proposalNumber));
      const events = await lock.tx
        .select()
        .from(proposalEvents)
        .where(eq(proposalEvents.number, receipt.proposalNumber));
      if (
        proposal?.origin !== "interview" ||
        proposal.originRef !== id ||
        proposal.createdBy !== userId ||
        proposal.targetRef !== "main" ||
        proposal.baseCommit !== intent.plan.baseCommit ||
        proposal.headCommit !== receipt.commit ||
        proposal.status !== "open" ||
        operations.length !== 1 ||
        draftIntentHash({
          operations: operations[0]?.operations,
          summaries: operations[0]?.summaries,
          extraPaths: operations[0]?.extraPaths,
        }) !==
          draftIntentHash({
            operations: intent.plan.intent.operations,
            summaries: intent.plan.intent.summaries,
            extraPaths: intent.plan.intent.generatedBpmn.map((file) => file.path).sort(),
          }) ||
        events.length !== 1 ||
        events[0]?.type !== "created" ||
        events[0].actor !== userId ||
        events[0].data.commit !== receipt.commit
      )
        throw conflict("submission_changed");
      const now = this.options.now?.() ?? new Date();
      if (!Number.isFinite(now.getTime())) throw new RangeError("Invalid submission clock");
      if (attempt.executionExpiresAt === null || attempt.executionExpiresAt <= now)
        throw conflict("submission_execution_lost");
      const evidence = InterviewProposalEvidence.parse({
        confirmationHash: attempt.confirmationHash,
        planHash: attempt.planHash,
        resultHash: attempt.resultHash,
        summaries: intent.plan.intent.summaries,
        openPoints: intent.plan.intent.openPoints,
        processSummaries: intent.plan.intent.draft?.processSummaries ?? [],
        ...(intent.plan.intent.draft?.preview.findings === undefined
          ? {}
          : { findings: intent.plan.intent.draft.preview.findings }),
      });
      await lock.tx.insert(interviewProposalEvidence).values({
        attemptId: attempt.id,
        proposalNumber: receipt.proposalNumber,
        commit: receipt.commit,
        evidence,
        createdAt: now,
      });
      const terminal = lock.interview.status !== "submitting";
      await lock.tx
        .update(interviewSessions)
        .set(
          terminal
            ? { proposalNumber: receipt.proposalNumber }
            : {
                proposalNumber: receipt.proposalNumber,
                terminalAt: now,
                generation: row.generation + 1,
                revision: row.revision + 1,
                activeTurnId: null,
                replanClaimId: null,
                leaseHash: null,
                leaseExpiresAt: null,
                acceptedBaseCommit: intent.plan.baseCommit,
                content: { ...row.content, ...intent.plan.intent },
              },
        )
        .where(eq(interviewSessions.interviewId, id));
      if (!terminal)
        await lock.tx
          .update(interviews)
          .set({ status: "submitted", updatedAt: now })
          .where(eq(interviews.id, id));
      const [completed] = await lock.tx
        .update(interviewSubmissionAttempts)
        .set({
          state: "completed",
          proposalCommit: receipt.commit,
          completedAt: now,
          updatedAt: now,
          executionTokenHash: null,
          executionExpiresAt: null,
        })
        .where(eq(interviewSubmissionAttempts.id, attempt.id))
        .returning();
      if (!completed) throw new Error("Missing completed submission");
      return completed;
    });
  }

  /** Live internal writer read without extending participant activity or the lease. */
  readForWriter(id: string, userId: string, writer: SessionWriter): Promise<SessionSnapshot> {
    return this.locked(id, userId, async (lock) => {
      requireWriter(lock, writer);
      available(lock.policy, this.options.keyConfigured);
      return { interview: lock.interview, session: lock.session };
    });
  }

  /** The checks of {@link readForWriter} (writer, availability) with the session row without its
   * content: for callers that need only the identity or the row's fields. */
  checkWriter(id: string, userId: string, writer: SessionWriter): Promise<LeanSessionSnapshot> {
    return this.lockedLean(id, userId, async (lock) => {
      requireWriter(lock, writer);
      available(lock.policy, this.options.keyConfigured);
      return { interview: lock.interview, session: lock.session };
    });
  }

  /** Live internal draft read; no lease/activity extension and no transaction across worker work. */
  readTurn(fence: SessionTurnFence): Promise<SessionSnapshot> {
    return this.locked(fence.interviewId, fence.userId, async (lock) => {
      const row = requireWriter(lock, fence);
      available(lock.policy, this.options.keyConfigured);
      if (
        lock.interview.status !== "active" ||
        row.replanState !== "ready" ||
        row.revision !== fence.revision ||
        row.activeTurnId !== fence.turnId
      )
        throw conflict("turn_changed");
      const [turn] = await lock.tx
        .select()
        .from(interviewTurns)
        .where(eq(interviewTurns.id, fence.turnId));
      if (
        turn?.status !== "claimed" ||
        turn.generation !== fence.generation ||
        turn.revision !== fence.revision
      )
        throw conflict("turn_changed");
      return { interview: lock.interview, session: row };
    });
  }

  /** Complete snapshot replacement is internal; the caller validates worker, gate and paths first.
   * `content` as a function derives the new content from the locked current one (the history
   * publication), so no separate read of the content precedes the publication; a complete
   * replacement selects the locked row without its content. */
  publishTurn(
    fence: SessionTurnFence,
    content:
      | InterviewSessionContent
      | ((current: InterviewSessionContent) => InterviewSessionContent),
    loginSessionHash?: string,
  ): Promise<SessionTurnFence> {
    if (typeof content === "function")
      return this.locked(fence.interviewId, fence.userId, (lock) =>
        this.publishLocked(lock, fence, (row) => content(row.content), loginSessionHash),
      );
    return this.lockedLean(fence.interviewId, fence.userId, (lock) =>
      this.publishLocked(lock, fence, () => content, loginSessionHash),
    );
  }

  private async publishLocked<S extends LiveSession>(
    lock: Locked<S>,
    fence: SessionTurnFence,
    content: (row: S) => InterviewSessionContent,
    loginSessionHash: string | undefined,
  ): Promise<SessionTurnFence> {
    const row = requireWriter(lock, fence);
    available(lock.policy, this.options.keyConfigured);
    if (
      lock.interview.status !== "active" ||
      row.replanState !== "ready" ||
      row.revision !== fence.revision ||
      row.activeTurnId !== fence.turnId
    )
      throw conflict("turn_changed");
    const [turn] = await lock.tx
      .select()
      .from(interviewTurns)
      .where(eq(interviewTurns.id, fence.turnId));
    if (
      turn?.status !== "claimed" ||
      turn.generation !== fence.generation ||
      turn.revision !== fence.revision
    )
      throw conflict("turn_changed");
    await this.publicationBoundary(lock, fence.userId, fence, loginSessionHash);
    await lock.tx
      .update(interviewSessions)
      .set({ content: content(row), revision: row.revision + 1, confirmation: null })
      .where(eq(interviewSessions.interviewId, fence.interviewId));
    // Publishing does not release the turn: a multi-tool provider turn still owns the draft.
    await lock.tx
      .update(interviewTurns)
      .set({ revision: row.revision + 1 })
      .where(eq(interviewTurns.id, fence.turnId));
    return { ...fence, revision: row.revision + 1 };
  }

  /** Late cleanup never clears a newer turn or a taken-over writer. */
  finishTurn(
    fence: SessionTurnFence,
    status: "complete" | "aborted" | "failed",
    stopReason: SessionTurnStopReason | null = null,
  ) {
    return this.lockedLean(fence.interviewId, fence.userId, async (lock) => {
      const row = lock.session;
      if (
        !row ||
        row.generation !== fence.generation ||
        row.leaseHash !== hashToken(fence.token) ||
        row.activeTurnId !== fence.turnId ||
        row.revision !== fence.revision
      )
        return false;
      await lock.tx
        .update(interviewTurns)
        .set({ status, stopReason: status === "failed" ? stopReason : null, finishedAt: lock.now })
        .where(and(eq(interviewTurns.id, fence.turnId), eq(interviewTurns.status, "claimed")));
      await lock.tx
        .update(interviewSessions)
        .set({ activeTurnId: null })
        .where(eq(interviewSessions.interviewId, fence.interviewId));
      return true;
    });
  }

  /** The release at the end of a turn's owner (the agent's and the correction's `finally`):
   * {@link finishTurn}, tried again at once when the storage failed, {@link TURN_RELEASE_ATTEMPTS}
   * times in all and without a timer, so nothing of it outlives the request. A `false` (the turn
   * is no longer this fence's) and every other refusal are final. A release that fails every time
   * throws the last error: the turn then stays claimed until a takeover, a pause or the next
   * start. */
  async releaseTurn(
    fence: SessionTurnFence,
    status: "complete" | "aborted" | "failed",
    stopReason: SessionTurnStopReason | null = null,
  ): Promise<boolean> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.finishTurn(fence, status, stopReason);
      } catch (error) {
        const final = error instanceof ApiProblem && error.code !== "service_unavailable";
        if (final || attempt >= TURN_RELEASE_ATTEMPTS) throw error;
      }
    }
  }

  /** Startup only, before the server listens: a turn still `claimed` and a replan still
   * `replanning` then belong to a process that is gone (one process per install), and nothing
   * else would release them while the participant's tab keeps its lease alive. Like the AI-off
   * fence it aborts the turns and clears `activeTurnId` (session, then turn); like a takeover it
   * sets a claimed replan back to `replan_required` without its claim id, so a late
   * `finishReplan` of that claim refuses. It keeps the accepted draft, transcript, status, writer
   * lease, retention and budget rows; a submission is neither and stays with its recovery.
   * Returns the numbers released. */
  releaseOrphanedClaims(): Promise<{ readonly turns: number; readonly replans: number }> {
    return this.options.db.transaction(async (tx) => {
      await tx
        .update(interviewSessions)
        .set({ activeTurnId: null })
        .where(isNotNull(interviewSessions.activeTurnId));
      // An ended session has no claim id (the expiry fence cleared it) and stays as it is.
      const replans = await tx
        .update(interviewSessions)
        .set({ replanState: "replan_required", replanClaimId: null })
        .where(
          and(
            eq(interviewSessions.replanState, "replanning"),
            isNotNull(interviewSessions.replanClaimId),
          ),
        )
        .returning({ id: interviewSessions.interviewId });
      const turns = await tx
        .update(interviewTurns)
        .set({ status: "aborted", finishedAt: this.options.now?.() ?? new Date() })
        .where(eq(interviewTurns.status, "claimed"))
        .returning({ id: interviewTurns.id });
      return { turns: turns.length, replans: replans.length };
    });
  }
}
