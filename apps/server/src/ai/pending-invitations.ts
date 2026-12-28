import {
  AiSettings,
  type InterviewDocuments,
  type InterviewFocus,
  type InterviewListQuery,
  type InterviewProcess,
  type PendingInterviewInvitation,
  type PendingInvitationConflict,
} from "@c4visual/api-contract";
import { and, asc, eq, gt, isNotNull, lte, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { aiSettings, interviewPendingInvitations, type interviews, users } from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import { documentsOf } from "./interview-documents.ts";
import { createInvitation, documentsOut, focusOf, processOf } from "./invitations.ts";

/**
 * Invitations that wait for a person's first sign-in (ADR-0017, update 2026-12-10). An Expert
 * invites an address; the person's first single sign-on whose `email` claim equals it turns each
 * live one into an ordinary invitation (`createInvitation`) and deletes it. The address is never
 * an identity key beyond that one match, and never leaves the table for the audit log.
 */

const DAY = 86_400_000;
type PendingRow = typeof interviewPendingInvitations.$inferSelect;

/** How an address is stored and compared: trimmed and lower case, as the contract parses it. */
export function normalizeInviteEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** The contract's fields only, named one by one. */
export function pendingOut(
  row: PendingRow,
  departmentName?: string | null,
  processName?: string | null,
  documentName?: (document: string) => string | null,
): PendingInterviewInvitation {
  const process = processOf(row);
  return {
    id: row.id,
    email: row.email,
    department: `org:${row.department}`,
    invitedBy: row.invitedBy,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    focus: focusOf(row),
    process,
    ...(departmentName === undefined ? {} : { departmentName }),
    ...(process === null || processName === undefined ? {} : { processName }),
    ...documentsOut(row, documentName),
  };
}

function conflict(reason: PendingInvitationConflict, message: string, extra = {}) {
  return new ApiProblem("conflict", message, { reason, ...extra });
}

/**
 * Stores a pending invitation, unless the address already belongs to an account that has signed
 * in (`known_account`: invite that account) or one already waits for this address and department
 * (`pending_exists`). An expired one for the same pair is replaced. The interview assistant must
 * be on with a key, as for every new invitation.
 */
export async function createPendingInvitation(
  db: Database,
  input: {
    readonly email: string;
    readonly department: string;
    readonly invitedBy: string;
    readonly focus: InterviewFocus | null;
    /** The process of a process interview, checked by the caller on `main` (2026-12-12). */
    readonly process: InterviewProcess | null;
    /** The documents it starts from, checked by the caller on `main` (2026-12-28). */
    readonly documents?: InterviewDocuments | null;
    readonly keyConfigured: boolean;
    readonly now: () => Date;
  },
): Promise<PendingRow> {
  const email = normalizeInviteEmail(input.email);
  return db.transaction(async (tx) => {
    const [known] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(sql`lower(btrim(${users.email}))`, email), isNotNull(users.lastLoginAt)))
      .orderBy(asc(users.id))
      .limit(1);
    if (known)
      throw conflict("known_account", "The address belongs to a known account", {
        userId: known.id,
      });
    const [policy] = await tx.select().from(aiSettings).where(eq(aiSettings.id, 1)).for("share");
    const settings = policy === undefined ? undefined : AiSettings.parse(policy.settings);
    if (!settings?.enabled || !input.keyConfigured)
      throw new ApiProblem("service_unavailable", "Interview AI is unavailable", {
        reason: settings?.enabled ? "missing_key" : "disabled",
      });
    const documents = input.documents ?? [];
    if (documents.length > 0 && !settings.processFromDocumentsEnabled)
      throw new ApiProblem("service_unavailable", "Interviews about documents are unavailable", {
        reason: "documents_disabled",
      });
    const now = input.now();
    await tx
      .delete(interviewPendingInvitations)
      .where(
        and(
          eq(interviewPendingInvitations.email, email),
          eq(interviewPendingInvitations.department, input.department),
          lte(interviewPendingInvitations.expiresAt, now),
        ),
      );
    const [row] = await tx
      .insert(interviewPendingInvitations)
      .values({
        email,
        department: input.department,
        invitedBy: input.invitedBy,
        focusAreas: [...(input.focus?.areas ?? [])],
        focusNote: input.focus?.note ? input.focus.note : null,
        process: input.process,
        documents: [...documents],
        createdAt: now,
        expiresAt: new Date(now.getTime() + settings.retention.invitationExpiryDays * DAY),
      })
      .onConflictDoNothing({
        target: [interviewPendingInvitations.email, interviewPendingInvitations.department],
      })
      .returning();
    if (!row) throw conflict("pending_exists", "An invitation already waits for this address");
    return row;
  });
}

/** The live pending invitations, oldest id first, paged like the other invitation lists. */
export async function listPendingInvitations(
  db: Database,
  query: InterviewListQuery,
  now: Date,
): Promise<{ readonly rows: readonly PendingRow[]; readonly nextCursor: string | null }> {
  const limit = query.limit ?? 50;
  const rows = await db
    .select()
    .from(interviewPendingInvitations)
    .where(
      and(
        gt(interviewPendingInvitations.expiresAt, now),
        query.cursor === undefined ? undefined : gt(interviewPendingInvitations.id, query.cursor),
      ),
    )
    .orderBy(asc(interviewPendingInvitations.id))
    .limit(limit + 1);
  return {
    rows: rows.slice(0, limit),
    nextCursor: rows.length > limit ? (rows[limit - 1]?.id ?? null) : null,
  };
}

/** Deletes one pending invitation, expired or not; `not_found` when there is none. */
export async function revokePendingInvitation(db: Database, id: string): Promise<PendingRow> {
  const [row] = await db
    .delete(interviewPendingInvitations)
    .where(eq(interviewPendingInvitations.id, id))
    .returning();
  if (!row) throw new ApiProblem("not_found", "No such pending invitation");
  return row;
}

/** Deletes every expired pending invitation, and with it its address. Returns how many. */
export async function deleteExpiredPendingInvitations(db: Database, now: Date): Promise<number> {
  const deleted = await db
    .delete(interviewPendingInvitations)
    .where(lte(interviewPendingInvitations.expiresAt, now))
    .returning({ id: interviewPendingInvitations.id });
  return deleted.length;
}

/** One pending invitation a sign-in bound, and the interview it became. */
export interface BoundInvitation {
  readonly pending: PendingRow;
  readonly interview: typeof interviews.$inferSelect;
}

/**
 * At a single sign-on: turns every live pending invitation whose address equals the sign-in's
 * `email` claim into an ordinary invitation for `userId`, and deletes it. A claim sent with
 * an `email_verified` other than true never binds. A pending invitation for a department in
 * which the person already has an open interview is dropped (they have one); while the assistant
 * is off it waits for a later sign-in. Each is bound on its own, so one failure keeps the others.
 */
export async function bindPendingInvitations(
  db: Database,
  input: {
    readonly userId: string;
    readonly email: string | null;
    readonly emailVerified: boolean | null;
    readonly keyConfigured: boolean;
    readonly now: () => Date;
    readonly cancelLocal?: (id: string) => void;
  },
): Promise<readonly BoundInvitation[]> {
  if (input.email === null || input.emailVerified === false) return [];
  const email = normalizeInviteEmail(input.email);
  if (email === "") return [];
  const waiting = await db
    .select()
    .from(interviewPendingInvitations)
    .where(
      and(
        eq(interviewPendingInvitations.email, email),
        gt(interviewPendingInvitations.expiresAt, input.now()),
      ),
    )
    .orderBy(asc(interviewPendingInvitations.id));
  const bound: BoundInvitation[] = [];
  for (const pending of waiting) {
    try {
      const result = await createInvitation(db, {
        userId: input.userId,
        department: pending.department,
        invitedBy: pending.invitedBy,
        focus: focusOf(pending),
        process: processOf(pending),
        documents: documentsOf(pending),
        keyConfigured: input.keyConfigured,
        now: input.now,
        resumeExisting: false,
        ...(input.cancelLocal ? { cancelLocal: input.cancelLocal } : {}),
      });
      await db
        .delete(interviewPendingInvitations)
        .where(eq(interviewPendingInvitations.id, pending.id));
      bound.push({ pending, interview: result.row });
    } catch (error) {
      if (!(error instanceof ApiProblem)) throw error;
      if (error.code === "conflict")
        await db
          .delete(interviewPendingInvitations)
          .where(eq(interviewPendingInvitations.id, pending.id));
      // `service_unavailable`: the assistant is off; the invitation waits for a later sign-in.
    }
  }
  return bound;
}
