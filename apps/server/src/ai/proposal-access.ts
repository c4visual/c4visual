import { and, eq, gt, inArray, type SQL, sql } from "drizzle-orm";
import { loadAuthContext } from "../auth/grants.ts";
import { hasRole } from "../auth/roles.ts";
import type { Database } from "../db/client.ts";
import {
  interviewSessions,
  interviews,
  proposalEvents,
  proposals,
  sessions,
} from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";

/** Proposal-only capability context, constructed by session-only routes; never a workspace Grant. */
export interface InterviewProposalAccess {
  readonly kind: "interview-proposal";
  /** Omitted only for the bounded own-proposal list. */
  readonly interviewId?: string;
  readonly loginSessionHash: string;
}
const unavailable = () => new ApiProblem("forbidden", "Interview proposal access is unavailable");
const noCloseIntent = () =>
  sql`not exists (select 1 from ${proposalEvents} where ${proposalEvents.number} = ${proposals.number} and ${proposalEvents.type} = 'close_intent')`;

/** Correlated canonical SQL filter, applied before paging/counting, not originRef-only authority. */
export function interviewProposalCondition(
  userId: string,
  access: InterviewProposalAccess,
  now: Date,
): SQL {
  return sql`exists (select 1 from ${interviews}
    inner join ${interviewSessions} on ${interviewSessions.interviewId} = ${interviews.id}
    inner join ${sessions} on ${sessions.userId} = ${interviews.userId}
    where ${interviews.userId} = ${userId}
    and ${interviews.status} = 'submitted'
    and ${interviewSessions.proposalNumber} = ${proposals.number}
    and ${interviewSessions.proposalAccessRevokedAt} is null
    and ${proposals.origin} = 'interview' and ${proposals.originRef} = ${interviews.id}::text
    and ${proposals.createdBy} = ${userId} and ${proposals.targetRef} = 'main'
    and ${proposals.status} = 'open'
    and ${sessions.tokenHash} = ${access.loginSessionHash} and ${sessions.expiresAt} > ${now}
    ${access.interviewId === undefined ? sql`` : sql`and ${interviews.id} = ${access.interviewId}`}
  ) and ${noCloseIntent()}`;
}
export async function requireLiveProposalLogin(
  db: Database,
  userId: string,
  access: InterviewProposalAccess,
  clock: () => Date,
): Promise<void> {
  const [login] = await db
    .select({ hash: sessions.tokenHash, expiresAt: sessions.expiresAt })
    .from(sessions)
    .where(
      and(
        eq(sessions.tokenHash, access.loginSessionHash),
        eq(sessions.userId, userId),
        gt(sessions.expiresAt, clock()),
      ),
    );
  if (!login || login.expiresAt <= clock()) throw unavailable();
}
export async function requireInterviewProposal(
  db: Database,
  userId: string,
  access: InterviewProposalAccess,
  clock: () => Date,
  number?: number,
): Promise<number> {
  const [row] = await db
    .select({ number: proposals.number, loginExpiresAt: sessions.expiresAt })
    .from(proposals)
    .innerJoin(
      sessions,
      and(eq(sessions.tokenHash, access.loginSessionHash), eq(sessions.userId, userId)),
    )
    .where(
      and(
        interviewProposalCondition(userId, access, clock()),
        number === undefined ? undefined : eq(proposals.number, number),
      ),
    )
    .limit(1);
  if (!row || row.loginExpiresAt <= clock()) throw unavailable();
  return row.number;
}

/**
 * At the comment write boundary, lock identity -> interview session -> exact login -> proposal.
 * All locks are held only for SQL, never compiler/Git work. Revocation uses the same prefix;
 * close-intent insertion serializes on the proposal row. Recheck the clock after all waits.
 */
export async function lockInterviewProposal(
  db: Database,
  userId: string,
  access: InterviewProposalAccess,
  number: number,
  clock: () => Date,
) {
  if (access.interviewId === undefined) throw unavailable();
  const [identity] = await db
    .select()
    .from(interviews)
    .where(and(eq(interviews.id, access.interviewId), eq(interviews.userId, userId)))
    .for("update");
  if (identity?.status !== "submitted") throw unavailable();
  const [session] = await db
    .select({
      proposalNumber: interviewSessions.proposalNumber,
      proposalAccessRevokedAt: interviewSessions.proposalAccessRevokedAt,
    })
    .from(interviewSessions)
    .where(eq(interviewSessions.interviewId, identity.id))
    .for("update");
  if (!session || session.proposalNumber !== number || session.proposalAccessRevokedAt !== null)
    throw unavailable();
  const [login] = await db
    .select({ expiresAt: sessions.expiresAt })
    .from(sessions)
    .where(and(eq(sessions.tokenHash, access.loginSessionHash), eq(sessions.userId, userId)))
    .for("share");
  if (!login) throw unavailable();
  const [proposal] = await db
    .select({
      status: proposals.status,
      origin: proposals.origin,
      originRef: proposals.originRef,
      createdBy: proposals.createdBy,
      targetRef: proposals.targetRef,
    })
    .from(proposals)
    .where(eq(proposals.number, number))
    .for("update");
  if (
    proposal?.status !== "open" ||
    proposal.origin !== "interview" ||
    proposal.originRef !== identity.id ||
    proposal.createdBy !== userId ||
    proposal.targetRef !== "main" ||
    login.expiresAt <= clock()
  )
    throw unavailable();
  const [intent] = await db
    .select({ id: proposalEvents.id })
    .from(proposalEvents)
    .where(and(eq(proposalEvents.number, number), eq(proposalEvents.type, "close_intent")))
    .limit(1);
  if (intent || login.expiresAt <= clock()) throw unavailable();
  return proposal;
}

/** Separate access revocation preserves submitted status, proposal receipt and retained content. */
export async function revokeInterviewProposalAccess(
  db: Database,
  id: string,
  actorId: string,
  loginSessionHash: string,
  clock: () => Date,
) {
  return db.transaction(async (tx) => {
    const [identity] = await tx
      .select()
      .from(interviews)
      .where(eq(interviews.id, id))
      .for("update");
    if (!identity) throw new ApiProblem("not_found", "No such interview");
    const actor = await loadAuthContext(tx, actorId, "session");
    if (identity.userId !== actorId && (actor.role === null || !hasRole(actor.role, "expert")))
      throw new ApiProblem("not_found", "No such interview");
    const [session] = await tx
      .select({
        proposalNumber: interviewSessions.proposalNumber,
        proposalAccessRevokedAt: interviewSessions.proposalAccessRevokedAt,
      })
      .from(interviewSessions)
      .where(eq(interviewSessions.interviewId, id))
      .for("update");
    if (identity.status !== "submitted" || !session || session.proposalNumber === null)
      throw new ApiProblem("conflict", "Interview has no completed proposal association");
    const [login] = await tx
      .select({ expiresAt: sessions.expiresAt })
      .from(sessions)
      .where(and(eq(sessions.tokenHash, loginSessionHash), eq(sessions.userId, actorId)))
      .for("share");
    const [proposal] = await tx
      .select({
        origin: proposals.origin,
        originRef: proposals.originRef,
        createdBy: proposals.createdBy,
        targetRef: proposals.targetRef,
      })
      .from(proposals)
      .where(eq(proposals.number, session.proposalNumber))
      .for("update");
    if (identity.userId !== actorId) {
      const currentActor = await loadAuthContext(tx, actorId, "session");
      if (currentActor.role === null || !hasRole(currentActor.role, "expert"))
        throw new ApiProblem("not_found", "No such interview");
    }
    const now = clock();
    if (!login || login.expiresAt <= now) throw unavailable();
    if (
      proposal?.origin !== "interview" ||
      proposal.originRef !== identity.id ||
      proposal.createdBy !== identity.userId ||
      proposal.targetRef !== "main"
    )
      throw new ApiProblem("conflict", "Interview proposal association is unavailable");
    const changed = session.proposalAccessRevokedAt === null;
    const revokedAt = session.proposalAccessRevokedAt ?? now;
    if (changed)
      await tx
        .update(interviewSessions)
        .set({ proposalAccessRevokedAt: revokedAt })
        .where(eq(interviewSessions.interviewId, id));
    return {
      identity,
      changed,
      response: { id, proposalNumber: session.proposalNumber, revokedAt: revokedAt.toISOString() },
    };
  });
}

/** Final page disclosure check after Git/formatting awaits; no unfiltered or truncated authority list. */
export async function assertInterviewProposalNumbers(
  db: Database,
  userId: string,
  access: InterviewProposalAccess,
  clock: () => Date,
  numbers: readonly number[],
): Promise<void> {
  await requireLiveProposalLogin(db, userId, access, clock);
  if (numbers.length === 0) return;
  const current = await db
    .select({ number: proposals.number, loginExpiresAt: sessions.expiresAt })
    .from(proposals)
    .innerJoin(
      sessions,
      and(eq(sessions.tokenHash, access.loginSessionHash), eq(sessions.userId, userId)),
    )
    .where(
      and(
        inArray(proposals.number, [...numbers]),
        interviewProposalCondition(userId, access, clock()),
      ),
    );
  const now = clock();
  if (current.length !== new Set(numbers).size || current.some((row) => row.loginExpiresAt <= now))
    throw unavailable();
}
