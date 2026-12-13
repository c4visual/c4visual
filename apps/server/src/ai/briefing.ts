import {
  INTERVIEW_BRIEFING_VERSIONS_KEPT,
  INTERVIEW_ORG_NOTES_MAX_BYTES,
  type InterviewBriefingAction,
  type InterviewBriefingResponse,
  type InterviewBriefingVersion,
  type InterviewBriefingVersionSummary,
  type InterviewDepartmentNote,
  type UpdateInterviewBriefingRequest,
  utf8Bytes,
} from "@c4visual/api-contract";
import {
  type CompanyModel,
  type Department,
  elementsOfKind,
  type LegalEntity,
  type OrgElement,
  type OrgKey,
  type Site,
} from "@c4visual/model";
import { and, desc, eq, lt, notInArray, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { interviewBriefingVersions, users } from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import type { AuditActor, RecordAudit } from "../write/audit.ts";

// The interview's project briefing (ADR-0017, updates 2026-11-16 and 2026-12-12): app data in
// PostgreSQL, one row per saved version, the newest is current. Notes are stored by org id (the
// column keeps its name `department_notes`): a department, site, legal entity or the company. Only admins read or write it over REST; an interview
// reads the current one on the server when it starts its first answer (`readBriefingForInterview`).

type Row = typeof interviewBriefingVersions.$inferSelect;
type Joined = { readonly row: Row; readonly displayName: string | null; readonly known: boolean };

/** Notes as stored (org id → text), sorted by id, as the wire's org keys. */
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
    // Edited from an older version: another admin saved meanwhile (#428).
    if (
      input.content.baseVersion !== undefined &&
      input.content.baseVersion !== (current?.version ?? null)
    )
      throw new ApiProblem("conflict", "The briefing changed meanwhile", {
        reason: "briefing_changed",
      });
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

/** Where an org note an interview receives comes from, seen from the interviewed department. */
export type InterviewOrgNoteOrigin =
  | "parentDepartment"
  | "site"
  | "legalEntity"
  | "company"
  | "thisDepartment";

/** One org note as the interview context carries it: its origin, the element's name, the text. */
export interface InterviewOrgNote {
  readonly origin: InterviewOrgNoteOrigin;
  readonly name: string;
  readonly note: string;
}

/**
 * What an interview's first answer carries (ADR-0017, updates 2026-11-16 and 2026-12-12): the
 * current briefing and the org notes along the department's org structure on `main`, `null` when
 * all are empty. Server side only.
 */
export interface InterviewBriefingContext {
  readonly briefing: string;
  readonly orgNotes: readonly InterviewOrgNote[];
}

const isDepartment = (element: OrgElement | undefined): element is Department =>
  element?.kind === "department";

/**
 * The org notes an interview of `department` (a plain id) receives, in this order: the notes of
 * its `partOf` ancestors from the top down, of the sites it names (`sites`) and their legal
 * entities, of the company, then its own (ADR-0017, update 2026-12-12). Together at most
 * `INTERVIEW_ORG_NOTES_MAX_BYTES`: over it the farthest ancestors go first, then the company, the
 * legal entities (the last first) and the sites (the last first); the department's own note
 * (at most `INTERVIEW_DEPARTMENT_NOTE_MAX_BYTES`) always stays. Without a model (or when it does
 * not declare the department) only the own note, named by its id. Pure and deterministic.
 */
export function inheritedOrgNotes(
  model: CompanyModel | null,
  department: string,
  notes: Readonly<Record<string, string>>,
): InterviewOrgNote[] {
  const noteOf = (key: OrgKey) => {
    const text = Object.hasOwn(notes, key.slice("org:".length))
      ? notes[key.slice("org:".length)]
      : undefined;
    return typeof text === "string" ? text.trim() : "";
  };
  const own = `org:${department}` as OrgKey;
  const self = model?.elements[own];
  const ownNote = noteOf(own);
  if (!isDepartment(self)) {
    return ownNote ? [{ origin: "thisDepartment", name: department, note: ownNote }] : [];
  }
  const at = (key: OrgKey | undefined): OrgElement | undefined =>
    key === undefined ? undefined : model?.elements[key];
  // Nearest first; a cycle (C4V-ORG-001) ends the walk where it repeats.
  const ancestors: Department[] = [];
  const seen = new Set<string>([own]);
  for (let parent = at(self.partOf); isDepartment(parent) && !seen.has(parent.key); ) {
    seen.add(parent.key);
    ancestors.push(parent);
    parent = at(parent.partOf);
  }
  // Each site once: a department may name one twice (#428), its note goes out and counts once.
  const sites = [...new Set(self.sites)]
    .map(at)
    .filter((site): site is Site => site?.kind === "site");
  const entities: LegalEntity[] = [];
  for (const site of sites) {
    const entity = at(site.legalEntity);
    if (entity?.kind === "legalEntity" && !entities.includes(entity)) entities.push(entity);
  }
  const [company] = model ? elementsOfKind(model, "company") : [];
  type Entry = InterviewOrgNote & { readonly drop: number };
  const entry = (element: OrgElement, origin: InterviewOrgNoteOrigin, drop: number): Entry[] => {
    const note = noteOf(element.key as OrgKey);
    return note ? [{ origin, name: element.name, note, drop }] : [];
  };
  // `drop`: the order in which notes leave over the cap, lowest first (the own note never).
  const far = ancestors.length;
  const entries: Entry[] = [
    ...[...ancestors].reverse().flatMap((item, index) => entry(item, "parentDepartment", index)),
    ...sites.flatMap((item, index) =>
      entry(item, "site", far + 1 + entities.length + (sites.length - 1 - index)),
    ),
    ...entities.flatMap((item, index) =>
      entry(item, "legalEntity", far + 1 + (entities.length - 1 - index)),
    ),
    ...(company ? entry(company, "company", far) : []),
    ...entry(self, "thisDepartment", Number.POSITIVE_INFINITY),
  ];
  let total = entries.reduce((sum, item) => sum + utf8Bytes(item.note), 0);
  const dropped = new Set<Entry>();
  for (const item of [...entries].sort((a, b) => a.drop - b.drop)) {
    if (total <= INTERVIEW_ORG_NOTES_MAX_BYTES || item.drop === Number.POSITIVE_INFINITY) break;
    dropped.add(item);
    total -= utf8Bytes(item.note);
  }
  return entries
    .filter((item) => !dropped.has(item))
    .map(({ origin, name, note }) => ({ origin, name, note }));
}

/**
 * The current briefing and the org notes of an interview of `department` (a plain id) along the
 * org structure of `model`, the compile of `main` when the interview began.
 */
export async function readBriefingForInterview(
  db: Database,
  department: string,
  model: CompanyModel | null = null,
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
  const orgNotes = inheritedOrgNotes(model, department, current.departmentNotes);
  const briefing = current.briefing.trim();
  return briefing || orgNotes.length ? { briefing, orgNotes } : null;
}
