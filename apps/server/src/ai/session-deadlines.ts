import type { InterviewRetention, InterviewStatus } from "@c4visual/api-contract";

const DAY = 86_400_000;
export interface SessionDeadlineInput {
  readonly status: InterviewStatus;
  readonly firstStartedAt: Date | null;
  readonly lastParticipantActivityAt: Date | null;
  readonly expiresAt: Date;
}
function finite(date: Date): number {
  const value = date.getTime();
  if (!Number.isFinite(value)) throw new RangeError("Invalid session timestamp");
  return value;
}
export interface SessionCleanupInput {
  readonly status: InterviewStatus;
  /** Actual cancellation time or logical expiry/abandonment deadline, never delayed sweep time. */
  readonly terminalAt: Date | null;
  /** Actual durable proposal closure; submission and a missing branch are not closure. */
  readonly proposalClosedAt: Date | null;
}
/** Sensitive contents only. Identity, audit associations and charged accounting are retained. */
export function sessionCleanupDeadline(
  row: SessionCleanupInput,
  retention: InterviewRetention,
): Date | null {
  if (row.status === "submitted")
    return row.proposalClosedAt === null
      ? null
      : new Date(finite(row.proposalClosedAt) + retention.closedProposalTranscriptDays * DAY);
  if (row.status !== "cancelled" && row.status !== "expired" && row.status !== "abandoned")
    return null;
  if (row.terminalAt === null)
    throw new RangeError("Terminal session has no logical end timestamp");
  const days =
    row.status === "cancelled"
      ? retention.cancelledCleanupDays
      : row.status === "expired"
        ? retention.expiredCleanupDays
        : retention.abandonedCleanupDays;
  return new Date(finite(row.terminalAt) + days * DAY);
}

export interface StartedDeadline {
  readonly expiresAt: Date;
  readonly deadlineKind: "idle" | "absolute";
}
/** A real participant action establishes the idle deadline; first start is immutable. */
export function startedSessionDeadline(
  firstStartedAt: Date,
  activityAt: Date,
  paused: boolean,
  retention: InterviewRetention,
): StartedDeadline {
  const idle =
    finite(activityAt) +
    (paused ? retention.pausedInactivityDays : retention.activeInactivityDays) * DAY;
  const absolute =
    finite(firstStartedAt) +
    (paused ? retention.pausedAbsoluteExpiryDays : retention.activeAbsoluteExpiryDays) * DAY;
  return {
    expiresAt: new Date(Math.min(idle, absolute)),
    deadlineKind: absolute <= idle ? "absolute" : "idle",
  };
}
/** Preserve why an earlier stored deadline ended the session, even if policy became looser. */
export function effectiveStartedDeadline(
  row: SessionDeadlineInput & { readonly deadlineKind: "idle" | "absolute" },
  retention: InterviewRetention,
): StartedDeadline {
  if (row.firstStartedAt === null || row.lastParticipantActivityAt === null)
    return { expiresAt: new Date(0), deadlineKind: "absolute" };
  const calculated = startedSessionDeadline(
    row.firstStartedAt,
    row.lastParticipantActivityAt,
    row.status === "paused",
    retention,
  );
  return row.expiresAt <= calculated.expiresAt
    ? { expiresAt: row.expiresAt, deadlineKind: row.deadlineKind }
    : calculated;
}
