import {
  INTERVIEW_BRIEFING_VERSIONS_KEPT,
  type InterviewBriefingAction,
  type InterviewBriefingResponse,
  type InterviewBriefingVersion,
  type InterviewBriefingVersionSummary,
  type InterviewDepartmentNote,
  type UpdateInterviewBriefingRequest,
  utf8Bytes,
} from "@c4visual/api-contract";
import { and, desc, eq, lt, notInArray, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { interviewBriefingVersions, users } from "../db/schema.ts";
import type { AuditActor, RecordAudit } from "../write/audit.ts";

// The interview's project briefing (ADR-0017, update 2026-11-16): app data in PostgreSQL, one row
// per saved version, the newest is current. Only admins read or write it over REST; an interview
// reads the current one on the server when it starts its first answer (`readBriefingForInterview`).

type Row = typeof interviewBriefingVersions.$inferSelect;
type Joined = { readonly row: Row; readonly displayName: string | null; readonly known: boolean };

/** Notes as stored (department id → text), sorted by department, as the wire's org keys. */
function notesOut(notes: Record<string, string>): InterviewDepartmentNote[] {
  return Object.keys(notes)
    .sort()
    .flatMap((id) => {
      const note = notes[id];
      return typeof note === "string" && note.trim() ? [{ department: `org:${id}`, note }] : [];
    });
}

function summaryOf({ row, displayName, known }: Joined): InterviewBriefingVersionSummary {
  return {
    version: row.version,
    at: row.at.toISOString(),
    author: { id: row.actorId, displayName, deleted: row.actorId !== null && !known },
    action: row.action,
    restoredFrom: row.restoredFrom,
    briefingBytes: utf8Bytes(row.briefing),
    noteCount: notesOut(row.departmentNotes).length,
  };
}

function versionOf(joined: Joined): InterviewBriefingVersion {
  return {
    ...summaryOf(joined),
    briefing: joined.row.briefing,
    departmentNotes: notesOut(joined.row.departmentNotes),
  };
}

function select(db: Database) {
  return db
    .select({
      row: interviewBriefingVersions,
      displayName: users.displayName,
      known: sql<boolean>`${users.id} is not null`,
    })
    .from(interviewBriefingVersions)
    .leftJoin(users, eq(users.id, interviewBriefingVersions.actorId));
}

/** The current version (`null`: none saved) and the kept history, newest first. */
export async function readInterviewBriefing(db: Database): Promise<InterviewBriefingResponse> {
  const rows = await select(db)
    .orderBy(desc(interviewBriefingVersions.version))
    .limit(INTERVIEW_BRIEFING_VERSIONS_KEPT);
  const [newest] = rows;
  return { current: newest ? versionOf(newest) : null, versions: rows.map(summaryOf) };
}

/** One kept version with its texts; `null` when it was never saved or is no longer kept. */
export async function readInterviewBriefingVersion(
  db: Database,
  version: number,
): Promise<InterviewBriefingVersion | null> {
  const [found] = await select(db).where(eq(interviewBriefingVersions.version, version));
  return found ? versionOf(found) : null;
}

const sameNotes = (a: Record<string, string>, b: Record<string, string>) =>
  JSON.stringify(notesOut(a)) === JSON.stringify(notesOut(b));

/**
 * Saves a new version unless its texts equal the current one's (then nothing is recorded), keeps
 * the newest `INTERVIEW_BRIEFING_VERSIONS_KEPT` and records one audit event in the same
 * transaction. The texts are stored as given; the notes by department id.
 */
export async function writeInterviewBriefing(
  db: Database,
  recordAudit: RecordAudit,
  actor: AuditActor,
  input: {
    readonly action: InterviewBriefingAction;
    readonly content: UpdateInterviewBriefingRequest;
    readonly restoredFrom?: number;
  },
): Promise<void> {
  const notes: Record<string, string> = {};
  for (const { department, note } of input.content.departmentNotes)
    notes[department.slice("org:".length)] = note;
  await db.transaction(async (tx) => {
    // One writer at a time, so two saves never both compare against the same current version.
    await tx.execute(sql`lock table ${interviewBriefingVersions} in share row exclusive mode`);
    const [current] = await tx
      .select()
      .from(interviewBriefingVersions)
      .orderBy(desc(interviewBriefingVersions.version))
      .limit(1);
    const unchanged = current
      ? current.briefing === input.content.briefing && sameNotes(current.departmentNotes, notes)
      : input.content.briefing === "" && Object.keys(notes).length === 0;
    if (unchanged) return;
    const [saved] = await tx
      .insert(interviewBriefingVersions)
      .values({
        actorId: actor.userId,
        action: input.action,
        restoredFrom: input.restoredFrom ?? null,
        briefing: input.content.briefing,
        departmentNotes: notes,
      })
      .returning({ version: interviewBriefingVersions.version });
    if (!saved) throw new Error("Briefing version not saved");
    const kept = tx
      .select({ version: interviewBriefingVersions.version })
      .from(interviewBriefingVersions)
      .orderBy(desc(interviewBriefingVersions.version))
      .limit(INTERVIEW_BRIEFING_VERSIONS_KEPT);
    await tx
      .delete(interviewBriefingVersions)
      .where(
        and(
          lt(interviewBriefingVersions.version, saved.version),
          notInArray(interviewBriefingVersions.version, kept),
        ),
      );
    await recordAudit(
      {
        type: "interview-briefing-change",
        actor,
        action: input.action,
        version: saved.version,
        restoredFrom: input.restoredFrom ?? null,
      },
      tx,
    );
  });
}

/**
 * What an interview's first answer carries (ADR-0017, update 2026-11-16): the current briefing
 * and the interview department's note, `null` when both are empty. Server side only.
 */
export interface InterviewBriefingContext {
  readonly briefing: string;
  readonly departmentNote: string;
}

export async function readBriefingForInterview(
  db: Database,
  department: string,
): Promise<InterviewBriefingContext | null> {
  const [current] = await db
    .select({
      briefing: interviewBriefingVersions.briefing,
      departmentNotes: interviewBriefingVersions.departmentNotes,
    })
    .from(interviewBriefingVersions)
    .orderBy(desc(interviewBriefingVersions.version))
    .limit(1);
  if (!current) return null;
  const note = current.departmentNotes[department];
  const departmentNote = typeof note === "string" ? note.trim() : "";
  const briefing = current.briefing.trim();
  return briefing || departmentNote ? { briefing, departmentNote } : null;
}
