import { z } from "zod";
import { IsoDateTime } from "./primitives";

// The interview's project briefing (ADR-0017, update 2026-11-16): one Markdown or plain-text
// briefing an admin writes for the interviewers, and an optional short note per department. The
// interviewer reads it as background and focus, never as a fact about a department and never as
// an instruction. Admins only, from a login session; only the server reads it for a turn.

/** The briefing's largest size in UTF-8 bytes (about 20 KB). */
export const INTERVIEW_BRIEFING_MAX_BYTES = 20_000;

/** A department note's largest size in UTF-8 bytes (about 2 KB). */
export const INTERVIEW_DEPARTMENT_NOTE_MAX_BYTES = 2_000;

/** At most this many department notes. */
export const INTERVIEW_DEPARTMENT_NOTES_MAX = 100;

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
export function utf8Bytes(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i++;
      } else bytes += 3;
    } else bytes += 3;
  }
  return bytes;
}

/** Plain text: PostgreSQL text holds no NUL character, and the provider needs none either. */
function boundedText(maxBytes: number) {
  return z
    .string()
    .refine((text) => !text.includes("\u0000"), "must not contain a NUL character")
    .refine((text) => utf8Bytes(text) <= maxBytes, `must be at most ${maxBytes} UTF-8 bytes`);
}

/** A department's org key with a plain department id (`org:einkauf`), never a nested unit. */
export const BriefingDepartmentKey = z
  .string()
  .regex(/^org:[A-Za-z_][A-Za-z0-9_]{0,63}$/, "Expected a department key such as org:einkauf");

export const InterviewDepartmentNote = z.strictObject({
  department: BriefingDepartmentKey,
  note: boundedText(INTERVIEW_DEPARTMENT_NOTE_MAX_BYTES).refine(
    (note) => note.trim().length > 0,
    "must not be empty",
  ),
});

export type InterviewDepartmentNote = z.infer<typeof InterviewDepartmentNote>;

/**
 * Body of `updateInterviewBriefing`: the whole briefing (empty: none) and every department note
 * (a department left out has none), each department at most once. A save that changes nothing
 * records no version.
 */
export const UpdateInterviewBriefingRequest = z.strictObject({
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
  /** How many departments have a note. */
  noteCount: z.int().min(0).max(INTERVIEW_DEPARTMENT_NOTES_MAX),
});

export type InterviewBriefingVersionSummary = z.infer<typeof InterviewBriefingVersionSummary>;

/** One version with its texts; the notes sorted by department key. */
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
