import type { AiSettings } from "@c4visual/api-contract";
import { and, eq, getTableColumns } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { interviewSessions, interviews, interviewTurns } from "../db/schema.ts";

import { effectiveStartedDeadline } from "./session-deadlines.ts";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Session = typeof interviewSessions.$inferSelect;
/** A session row without its content (providerHistory, draft and preview: tens of kilobytes). */
export type LeanSession = Omit<Session, "content">;
const { content: _content, ...leanColumns } = getTableColumns(interviewSessions);
/** The session columns without `content`, for reads whose caller never uses it. */
export const leanSessionColumns = leanColumns;

/** Caller holds the interview identity FOR UPDATE and commits its terminal status in this same transaction.
 * `content: false` returns the fenced row without its content. */
export async function fenceInterviewSession(
  tx: Transaction,
  id: string,
  now: Date,
  terminalAt: Date,
): Promise<Session | null>;
export async function fenceInterviewSession(
  tx: Transaction,
  id: string,
  now: Date,
  terminalAt: Date,
  content: false,
): Promise<LeanSession | null>;
export async function fenceInterviewSession(
  tx: Transaction,
  id: string,
  now: Date,
  terminalAt: Date,
  content = true,
): Promise<LeanSession | null> {
  const [session] = await tx
    .select({ generation: interviewSessions.generation })
    .from(interviewSessions)
    .where(eq(interviewSessions.interviewId, id))
    .for("update");
  if (!session) return null;
  const update = tx
    .update(interviewSessions)
    .set({
      generation: session.generation + 1,
      leaseHash: null,
      leaseExpiresAt: null,
      activeTurnId: null,
      replanClaimId: null,
      terminalAt,
    })
    .where(eq(interviewSessions.interviewId, id));
  const [fenced] = content ? await update.returning() : await update.returning(leanColumns);
  await tx
    .update(interviewTurns)
    .set({ status: "aborted", finishedAt: now })
    .where(and(eq(interviewTurns.interviewId, id), eq(interviewTurns.status, "claimed")));
  if (!fenced) throw new Error("Session fence returned no row");
  return fenced;
}

interface Materialized<S> {
  readonly interview: typeof interviews.$inferSelect;
  readonly session: S | null;
  readonly now: Date;
  readonly invalidated: boolean;
}
/** Caller holds identity FOR UPDATE, then current policy FOR SHARE. No policy lock is acquired
 * here: every caller uses that order, including admission under its additional user lock.
 * The clock is captured only after the session lock too. Content is retained for cleanup.
 * Submitting belongs to durable recovery, never blind expiry/cancellation here.
 * `content: false` locks the same row but selects it without its content: a caller
 * that never reads the content does not load it. */
export async function materializeInterviewExpiry(
  tx: Transaction,
  identity: typeof interviews.$inferSelect,
  policy: AiSettings,
  clock: () => Date,
): Promise<Materialized<Session>>;
export async function materializeInterviewExpiry(
  tx: Transaction,
  identity: typeof interviews.$inferSelect,
  policy: AiSettings,
  clock: () => Date,
  content: false,
): Promise<Materialized<LeanSession>>;
export async function materializeInterviewExpiry(
  tx: Transaction,
  identity: typeof interviews.$inferSelect,
  policy: AiSettings,
  clock: () => Date,
  content = true,
): Promise<Materialized<LeanSession>> {
  const read = content
    ? tx.select().from(interviewSessions)
    : tx.select(leanColumns).from(interviewSessions);
  const [storedSession] = await read
    .where(eq(interviewSessions.interviewId, identity.id))
    .for("update");
  const now = clock();
  if (!Number.isFinite(now.getTime())) throw new RangeError("Invalid session clock");
  let interview = identity;
  let session: LeanSession | null = storedSession ?? null;
  let invalidated = false;
  const started = ["active", "paused", "confirmed"].includes(identity.status);
  const deadline =
    started && session
      ? effectiveStartedDeadline({ ...identity, ...session }, policy.retention)
      : identity.status === "invited"
        ? { expiresAt: identity.expiresAt, deadlineKind: "absolute" as const }
        : null;
  if (deadline !== null && deadline.expiresAt <= now) {
    const status = deadline.deadlineKind === "idle" ? ("abandoned" as const) : ("expired" as const);
    const [ended] = await tx
      .update(interviews)
      .set({ status, updatedAt: deadline.expiresAt, expiresAt: deadline.expiresAt })
      .where(eq(interviews.id, identity.id))
      .returning();
    if (!ended) throw new Error("Session expiry returned no identity");
    interview = ended;
    if (session) {
      session = content
        ? await fenceInterviewSession(tx, identity.id, now, deadline.expiresAt)
        : await fenceInterviewSession(tx, identity.id, now, deadline.expiresAt, false);
      invalidated = true;
    }
  }
  return { interview, session, now, invalidated };
}
