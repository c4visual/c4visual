import { textBytes } from "@c4visual/model";
import { z } from "zod";
import { IsoDateTime } from "./primitives";

// The interview's project briefing (ADR-0017, update 2026-11-16): one Markdown or plain-text
// briefing an admin writes for the interviewers, and an optional short note per org element of
// `main` (a department, site, legal entity or the company; update 2026-12-12). An interview
// receives the notes along the org structure (`INTERVIEW_ORG_NOTES_MAX_BYTES`). The interviewer
// reads it as background and focus, never as a fact about a department and never as an
// instruction. Admins only, from a login session; only the server reads it for a turn.

/** The briefing's largest size in UTF-8 bytes (about 20 KB). */
export const INTERVIEW_BRIEFING_MAX_BYTES = 20_000;

/** An org note's largest size in UTF-8 bytes (about 2 KB). */
export const INTERVIEW_DEPARTMENT_NOTE_MAX_BYTES = 2_000;

/** At most this many org notes. */
export const INTERVIEW_DEPARTMENT_NOTES_MAX = 100;

/**
 * The org notes one interview receives together, in UTF-8 bytes (about 8 KB): the notes of the
 * department's `partOf` ancestors, its sites and their legal entities, the company and its own.
 * Over it the server drops the farthest ancestors first, then the company, the legal entities and
 * the sites; the department's own note always stays.
 */
export const INTERVIEW_ORG_NOTES_MAX_BYTES = 8_000;

/** The server keeps the newest this many versions; older ones are deleted with a new save. */
export const INTERVIEW_BRIEFING_VERSIONS_KEPT = 50;

/**
 * How a version came about: an admin saved the form, restored an older version (`restoredFrom`)
 * or reset the briefing to empty.
 */
export const INTERVIEW_BRIEFING_ACTIONS = ["save", "restore", "reset"] as const;

export const InterviewBriefingAction = z.enum(INTERVIEW_BRIEFING_ACTIONS);

export type InterviewBriefingAction = z.infer<typeof InterviewBriefingAction>;

/**
 * UTF-8 length of a text, the unit of the briefing's limits (as `Buffer.byteLength` counts: a
 * lone surrogate is written as U+FFFD, three bytes). No `TextEncoder`: the package has no DOM or
 * Node types.
 */
export const utf8Bytes = textBytes;

/** Plain text: PostgreSQL text holds no NUL character, and the provider needs none either. */
function boundedText(maxBytes: number) {
  return z
    .string()
    .refine((text) => !text.includes("\u0000"), "must not contain a NUL character")
    .refine((text) => utf8Bytes(text) <= maxBytes, `must be at most ${maxBytes} UTF-8 bytes`);
}

/**
 * The org key of a note with a plain id (`org:einkauf`, `org:werk_a`): a department, site, legal
 * entity or the company (ADR-0017, update 2026-12-12), never another namespace or a nested key.
 * Whether `main` declares it is not checked: a note on an element `main` no longer declares is
 * kept, so the admin can copy or remove it.
 */
export const BriefingOrgKey = z
  .string()
  .regex(/^org:[A-Za-z_][A-Za-z0-9_]{0,63}$/, "Expected an org key such as org:einkauf");

/** The key of a department's note: any org key since the org notes (`BriefingOrgKey`). */
export const BriefingDepartmentKey = BriefingOrgKey;

/**
 * One org note. The field keeps its name `department` (stored notes and clients stay valid); it
 * holds any org key.
 */
export const InterviewDepartmentNote = z.strictObject({
  department: BriefingOrgKey,
  note: boundedText(INTERVIEW_DEPARTMENT_NOTE_MAX_BYTES).refine(
    (note) => note.trim().length > 0,
    "must not be empty",
  ),
});

export type InterviewDepartmentNote = z.infer<typeof InterviewDepartmentNote>;

/**
 * Body of `updateInterviewBriefing`: the whole briefing (empty: none) and every org note (an
 * element left out has none), each org key at most once. A save that changes nothing
 * records no version. `baseVersion` is the version the texts were edited from (`null`: none
 * saved yet); when another one is current by then, the save is refused (`conflict`, #428), so
 * a page opened before another admin's save never drops that admin's texts.
 */
export const UpdateInterviewBriefingRequest = z.strictObject({
  baseVersion: z.int().min(1).max(Number.MAX_SAFE_INTEGER).nullable().optional(),
  briefing: boundedText(INTERVIEW_BRIEFING_MAX_BYTES),
  departmentNotes: z
    .array(InterviewDepartmentNote)
    .max(INTERVIEW_DEPARTMENT_NOTES_MAX)
    .refine(
      (notes) => new Set(notes.map((note) => note.department)).size === notes.length,
      "each department at most once",
    ),
});

export type UpdateInterviewBriefingRequest = z.infer<typeof UpdateInterviewBriefingRequest>;

/** A version's number: increasing in the order the versions were saved, never reused. */
export const InterviewBriefingVersionNumber = z.int().min(1).max(Number.MAX_SAFE_INTEGER);

/**
 * Who saved a version: the user id and the display name of their last sign-in (`null`: none,
 * or the user no longer exists, `deleted`).
 */
export const InterviewBriefingAuthor = z.object({
  id: z.uuid().nullable(),
  displayName: z.string().nullable(),
  deleted: z.boolean(),
});

export type InterviewBriefingAuthor = z.infer<typeof InterviewBriefingAuthor>;

/** One row of the version history, without the texts. */
export const InterviewBriefingVersionSummary = z.object({
  version: InterviewBriefingVersionNumber,
  at: IsoDateTime,
  author: InterviewBriefingAuthor,
  action: InterviewBriefingAction,
  /** The version a `restore` copied; `null` otherwise. */
  restoredFrom: InterviewBriefingVersionNumber.nullable(),
  /** The briefing's size in UTF-8 bytes (0: empty). */
  briefingBytes: z.int().min(0).max(INTERVIEW_BRIEFING_MAX_BYTES),
  /** How many org elements have a note. */
  noteCount: z.int().min(0).max(INTERVIEW_DEPARTMENT_NOTES_MAX),
});

export type InterviewBriefingVersionSummary = z.infer<typeof InterviewBriefingVersionSummary>;

/** One version with its texts; the notes sorted by org key. */
export const InterviewBriefingVersion = InterviewBriefingVersionSummary.extend({
  briefing: z.string(),
  departmentNotes: z.array(InterviewDepartmentNote),
});

export type InterviewBriefingVersion = z.infer<typeof InterviewBriefingVersion>;

/**
 * Answer of `interviewBriefing` and of every write: the current version (`null`: none was ever
 * saved) and the kept history, newest first (at most `INTERVIEW_BRIEFING_VERSIONS_KEPT`).
 */
export const InterviewBriefingResponse = z.object({
  current: InterviewBriefingVersion.nullable(),
  versions: z.array(InterviewBriefingVersionSummary).max(INTERVIEW_BRIEFING_VERSIONS_KEPT),
});

export type InterviewBriefingResponse = z.infer<typeof InterviewBriefingResponse>;

/** Path params of `interviewBriefingVersion` and `restoreInterviewBriefing`: decimal text. */
export const InterviewBriefingVersionParams = z.strictObject({
  version: z.string().regex(/^[1-9][0-9]{0,14}$/, "Expected a version number"),
});

export type InterviewBriefingVersionParams = z.infer<typeof InterviewBriefingVersionParams>;

/**
 * Query of `restoreInterviewBriefing` and `resetInterviewBriefing`: the version the question named as the one that is replaced. When another one is current by then, nothing is
 * written (`conflict`, as for `updateInterviewBriefing`, #1047). Left out by a page of an earlier version.
 */
export const ReplaceInterviewBriefingQuery = z.strictObject({
  replaces: InterviewBriefingVersionParams.shape.version.optional(),
});

export type ReplaceInterviewBriefingQuery = z.infer<typeof ReplaceInterviewBriefingQuery>;
