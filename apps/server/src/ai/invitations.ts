import {
  AiSettings,
  INTERVIEW_FOCUS_AREAS,
  type InterviewDocuments,
  type InterviewFocus,
  type InterviewInvitation,
  type InterviewListQuery,
  InterviewProcess,
  OPEN_INTERVIEW_STATUSES,
} from "@c4visual/api-contract";
import { and, asc, count, eq, gt, inArray, isNotNull, ne, or } from "drizzle-orm";
import type { GrantSource } from "../auth/access.ts";
import type { Database } from "../db/client.ts";
import { aiSettings, interviewSessions, interviews, users } from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import { documentsOf } from "./interview-documents.ts";
import { effectiveStartedDeadline } from "./session-deadlines.ts";
import { materializeInterviewExpiry } from "./session-fence.ts";

const DAY = 86_400_000;
/** The inviter's focus of an interview row (ADR-0017, 2026-11-17); `null`: the general one. */
export function focusOf(row: {
  readonly focusAreas: readonly string[];
  readonly focusNote: string | null;
}): InterviewFocus | null {
  const areas = INTERVIEW_FOCUS_AREAS.filter((area) => row.focusAreas.includes(area));
  const note = row.focusNote?.trim() ?? "";
  return areas.length || note ? { areas, note } : null;
}
/**
 * The process of a process interview row (ADR-0017, 2026-12-12); `null`: the department
 * interview. A stored value the contract no longer reads is `null`, never a guess.
 */
export function processOf(row: { readonly process: string | null }): InterviewProcess | null {
  const parsed = InterviewProcess.safeParse(row.process);
  return parsed.success ? parsed.data : null;
}
/** A row's documents as responses carry them, with their names where the caller knows them; nothing without any. */
export function documentsOut(
  row: { readonly documents: readonly string[] },
  nameOf?: (document: string) => string | null,
): Pick<InterviewInvitation, "documents"> {
  const documents = documentsOf(row);
  return documents.length === 0
    ? {}
    : {
        documents: documents.map((document) => ({
          document,
          ...(nameOf === undefined ? {} : { name: nameOf(document) }),
        })),
      };
}
/** The contract's fields only, named one by one: a column added to `interviews` (such as the
 * participant's own mail consent) never reaches an invitation response by itself. */
export function invitationOut(row: typeof interviews.$inferSelect): InterviewInvitation {
  return {
    id: row.id,
    userId: row.userId,
    status: row.status,
    invitedBy: row.invitedBy,
    focus: focusOf(row),
    process: processOf(row),
    ...documentsOut(row),
    department: `org:${row.department}`,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
  };
}
/** Same current-policy lifetime as grants, without locking another person's rows after policy. */
const live = (now: Date, policy: AiSettings) =>
  and(
    inArray(interviews.status, OPEN_INTERVIEW_STATUSES),
    gt(interviews.expiresAt, now),
    or(
      eq(interviews.status, "invited"),
      and(
        eq(interviews.status, "paused"),
        gt(
          interviewSessions.lastParticipantActivityAt,
          new Date(now.getTime() - policy.retention.pausedInactivityDays * DAY),
        ),
        gt(
          interviewSessions.firstStartedAt,
          new Date(now.getTime() - policy.retention.pausedAbsoluteExpiryDays * DAY),
        ),
      ),
      and(
        inArray(interviews.status, ["active", "confirmed", "submitting"]),
        gt(
          interviewSessions.lastParticipantActivityAt,
          new Date(now.getTime() - policy.retention.activeInactivityDays * DAY),
        ),
        gt(
          interviewSessions.firstStartedAt,
          new Date(now.getTime() - policy.retention.activeAbsoluteExpiryDays * DAY),
        ),
      ),
    ),
  );
function cancelExpired(ids: readonly string[], cancelLocal?: (id: string) => void) {
  for (const id of ids) {
    try {
      cancelLocal?.(id);
    } catch {
      /* SQL generation fence is authoritative; cancellation is best-effort. */
    }
  }
}
/** Production source: only live invitation grants, bound to interview and the exact originating identity. */
export function invitationGrantSource(
  db: Database,
  now: () => Date = () => new Date(),
): GrantSource {
  return async (userId) => {
    // One statement with the policy joined in: a live interview principal reads its
    // grants on every observed event of a turn.
    const rows = await db
      .select({
        id: interviews.id,
        department: interviews.department,
        status: interviews.status,
        expiresAt: interviews.expiresAt,
        firstStartedAt: interviewSessions.firstStartedAt,
        lastParticipantActivityAt: interviewSessions.lastParticipantActivityAt,
        deadlineKind: interviewSessions.deadlineKind,
        settings: aiSettings.settings,
      })
      .from(interviews)
      .leftJoin(interviewSessions, eq(interviewSessions.interviewId, interviews.id))
      .leftJoin(aiSettings, eq(aiSettings.id, 1))
      .where(
        and(eq(interviews.userId, userId), inArray(interviews.status, OPEN_INTERVIEW_STATUSES)),
      );
    const settings = rows.find((row) => row.status !== "invited")?.settings;
    const policy =
      settings === undefined || settings === null ? undefined : AiSettings.parse(settings);
    const at = now();
    return rows
      .filter((row) =>
        row.status === "invited"
          ? row.expiresAt > at
          : policy !== undefined &&
            row.deadlineKind !== null &&
            effectiveStartedDeadline({ ...row, deadlineKind: row.deadlineKind }, policy.retention)
              .expiresAt > at,
      )
      .map((row) => ({
        transport: "interview",
        department: row.department,
        originRef: row.id,
        actions: ["read", "propose"],
      }));
  };
}
export async function createInvitation(
  db: Database,
  input: {
    readonly userId: string;
    readonly department: string;
    /** `null`: the inviter of a pending invitation (ADR-0017, 2026-12-10) no longer exists. */
    readonly invitedBy: string | null;
    /** The inviter's focus; `null` for the general interview and for a KeyUser's own one. */
    readonly focus?: InterviewFocus | null;
    /**
     * The process of a process interview (ADR-0017, 2026-12-12), checked by the caller on `main`;
     * `null` for a department interview and a KeyUser's own one. An open interview kept keeps its own.
     */
    readonly process?: InterviewProcess | null;
    /**
     * The documents to draft a process from (ADR-0017, 2026-12-28), checked by the caller on `main`. An
     * open interview is kept only when it reads the same ones.
     */
    readonly documents?: InterviewDocuments | null;
    readonly keyConfigured: boolean;
    readonly now: () => Date;
    readonly resumeExisting: boolean;
    readonly cancelLocal?: (id: string) => void;
  },
) {
  const { userId, department, invitedBy, keyConfigured, now: clock, resumeExisting } = input;
  // The user-row lock serializes admission across processes; the partial unique index is the
  // independent final guard. Read policy AFTER waiting for that lock, and hold it through commit.
  const invalidated: string[] = [];
  const result = await db.transaction(async (tx) => {
    const [known] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, userId), isNotNull(users.lastLoginAt)))
      .for("update");
    if (!known) throw new ApiProblem("not_found", "No known signed-in account");
    // All existing identity locks precede policy, matching session access (no policy->identity cycle).
    const open = await tx
      .select()
      .from(interviews)
      .where(
        and(eq(interviews.userId, userId), inArray(interviews.status, OPEN_INTERVIEW_STATUSES)),
      )
      .orderBy(asc(interviews.id))
      .for("update");
    const [policy] = await tx.select().from(aiSettings).where(eq(aiSettings.id, 1)).for("share");
    const settings = policy === undefined ? undefined : AiSettings.parse(policy.settings);
    if (!settings?.enabled || !keyConfigured)
      throw new ApiProblem("service_unavailable", "Interview AI is unavailable", {
        reason: settings?.enabled ? "missing_key" : "disabled",
      });
    const documents = input.documents ?? [];
    if (documents.length > 0 && !settings.processFromDocumentsEnabled)
      throw new ApiProblem("service_unavailable", "Interviews about documents are unavailable", {
        reason: "documents_disabled",
      });
    const current = [];
    for (const identity of open) {
      const expired = await materializeInterviewExpiry(tx, identity, settings, clock, false);
      current.push(expired.interview);
      if (expired.invalidated) invalidated.push(identity.id);
    }
    const now = clock();
    const existing = current.find(
      (identity) =>
        identity.department === department &&
        OPEN_INTERVIEW_STATUSES.some((status) => status === identity.status),
    );
    let row = existing;
    if (row) {
      if (!resumeExisting || row.expiresAt <= now)
        throw new ApiProblem("conflict", "An open interview already exists", {
          interviewId: row.id,
        });
      // The person asked for these documents: an open interview that reads others is named, never
      // opened in their place. One asked for without documents is opened as it is, as before.
      if (
        documents.length > 0 &&
        JSON.stringify(documentsOf(row)) !== JSON.stringify([...documents])
      )
        throw new ApiProblem("conflict", "An open interview already exists", {
          reason: "open_interview",
          interviewId: row.id,
        });
    } else {
      [row] = await tx
        .insert(interviews)
        .values({
          userId,
          department,
          invitedBy,
          focusAreas: [...(input.focus?.areas ?? [])],
          focusNote: input.focus?.note ? input.focus.note : null,
          process: input.process ?? null,
          documents: [...documents],
          createdAt: now,
          updatedAt: now,
          expiresAt: new Date(now.getTime() + settings.retention.invitationExpiryDays * DAY),
        })
        .returning();
    }
    if (!row) throw new Error("Invitation insert returned no row");
    // A failed notice query must roll back the grant too, rather than fail after commit and
    // skip the caller's audit while leaving a durable invitation behind.
    const [others] = await tx
      .select({ count: count() })
      .from(interviews)
      .leftJoin(interviewSessions, eq(interviewSessions.interviewId, interviews.id))
      .where(
        and(
          eq(interviews.department, department),
          ne(interviews.userId, userId),
          live(now, settings),
        ),
      );
    return { row, created: existing === undefined, otherOpenInterviews: others?.count ?? 0 };
  });
  cancelExpired(invalidated, input.cancelLocal);
  return result;
}
/** Shared owner/id/cursor predicate for bounded metadata preflight and canonical listing. */
export function interviewListCondition(
  query: InterviewListQuery,
  userId?: string,
  interviewId?: string,
) {
  return and(
    userId === undefined ? undefined : eq(interviews.userId, userId),
    interviewId === undefined ? undefined : eq(interviews.id, interviewId),
    query.cursor === undefined ? undefined : gt(interviews.id, query.cursor),
  );
}
export async function listInvitations(
  db: Database,
  query: InterviewListQuery,
  clock: () => Date,
  userId?: string,
  cancelLocal?: (id: string) => void,
  interviewId?: string,
) {
  const invalidated: string[] = [];
  const result = await db.transaction(async (tx) => {
    const limit = query.limit ?? 50;
    // A page is locked in identity order BEFORE policy, never a global policy->identity update.
    const rows = await tx
      .select()
      .from(interviews)
      .where(interviewListCondition(query, userId, interviewId))
      .orderBy(asc(interviews.id))
      .limit(limit + 1)
      .for("update");
    const [storedPolicy] = await tx
      .select()
      .from(aiSettings)
      .where(eq(aiSettings.id, 1))
      .for("share");
    const policy = storedPolicy === undefined ? undefined : AiSettings.parse(storedPolicy.settings);
    const current = [];
    for (const row of rows) {
      if (policy === undefined) {
        // No started invitation exists through supported creation without persisted settings.
        current.push(row);
      } else {
        const expired = await materializeInterviewExpiry(tx, row, policy, clock, false);
        current.push(expired.interview);
        if (expired.invalidated) invalidated.push(row.id);
      }
    }
    return {
      items: current.slice(0, limit).map(invitationOut),
      nextCursor: current.length > limit ? (current[limit - 1]?.id ?? null) : null,
    };
  });
  cancelExpired(invalidated, cancelLocal);
  return result;
}
