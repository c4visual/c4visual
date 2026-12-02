import {
  INTERVIEW_BRIEFING_MAX_BYTES,
  INTERVIEW_DEPARTMENT_NOTE_MAX_BYTES,
  type InterviewBriefingVersion,
  type UpdateInterviewBriefingRequest,
  utf8Bytes,
} from "@c4visual/api-contract";

// The project briefing's form (ADR-0017, 2026-11-16): the briefing and a note per department,
// checked as the contract checks them, so that a refused draft sends nothing.

/** The form's state: the briefing and the notes by department key (`org:einkauf`). */
export interface BriefingDraft {
  readonly briefing: string;
  readonly notes: Readonly<Record<string, string>>;
}

export type BriefingFieldError = "tooLong" | "nul";

export interface BriefingErrors {
  readonly briefing?: BriefingFieldError;
  /** By department key. */
  readonly notes: Readonly<Record<string, BriefingFieldError>>;
}

export function briefingDraft(current: InterviewBriefingVersion | null): BriefingDraft {
  return {
    briefing: current?.briefing ?? "",
    notes: Object.fromEntries(
      (current?.departmentNotes ?? []).map((note) => [note.department, note.note]),
    ),
  };
}

/**
 * The draft once the saved briefing changed from `before` to `after` (a reload, another admin's
 * save): the briefing and each department's note the admin left as loaded take the new text, an
 * edited one stays.
 */
export function rebaseBriefingDraft(
  draft: BriefingDraft,
  before: InterviewBriefingVersion | null,
  after: InterviewBriefingVersion | null,
): BriefingDraft {
  const old = briefingDraft(before);
  const next = briefingDraft(after);
  const notes: Record<string, string> = {};
  const departments = new Set([...Object.keys(draft.notes), ...Object.keys(next.notes)]);
  for (const department of [...departments].sort()) {
    const mine = draft.notes[department] ?? "";
    const edited = mine !== (old.notes[department] ?? "");
    // A note the saved version dropped leaves the form unless the admin edited it.
    if (edited) notes[department] = mine;
    else if (department in next.notes) notes[department] = next.notes[department] ?? "";
  }
  return {
    briefing: draft.briefing === old.briefing ? next.briefing : draft.briefing,
    notes,
  };
}

function fieldError(text: string, max: number): BriefingFieldError | undefined {
  if (text.includes("\u0000")) return "nul";
  return utf8Bytes(text) > max ? "tooLong" : undefined;
}

/**
 * The PUT body of a draft, or its errors. Blank notes are left out (a department without a note);
 * the notes go sorted by department key, as the server keeps them.
 */
export function briefingRequest(
  draft: BriefingDraft,
):
  | { readonly body: UpdateInterviewBriefingRequest; readonly errors?: never }
  | { readonly errors: BriefingErrors; readonly body?: never } {
  const briefing = fieldError(draft.briefing, INTERVIEW_BRIEFING_MAX_BYTES);
  const notes: Record<string, BriefingFieldError> = {};
  for (const [department, note] of Object.entries(draft.notes)) {
    const error = fieldError(note, INTERVIEW_DEPARTMENT_NOTE_MAX_BYTES);
    if (error !== undefined) notes[department] = error;
  }
  if (briefing !== undefined || Object.keys(notes).length > 0)
    return { errors: { ...(briefing === undefined ? {} : { briefing }), notes } };
  return {
    body: {
      briefing: draft.briefing,
      departmentNotes: Object.entries(draft.notes)
        .filter(([, note]) => note.trim().length > 0)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([department, note]) => ({ department, note })),
    },
  };
}

/** Whether the draft says the same as the saved version (blank notes count as none). */
export function briefingUnchanged(
  draft: BriefingDraft,
  current: InterviewBriefingVersion | null,
): boolean {
  const saved = briefingDraft(current);
  const filled = (notes: Readonly<Record<string, string>>) =>
    JSON.stringify(
      Object.entries(notes)
        .filter(([, note]) => note.trim().length > 0)
        .sort(([a], [b]) => (a < b ? -1 : 1)),
    );
  return draft.briefing === saved.briefing && filled(draft.notes) === filled(saved.notes);
}

export type BriefingFileError = "type" | "size" | "encoding" | "read";

/**
 * Reads one `.md` or `.txt` file as the briefing's text: UTF-8 only (a byte order mark is
 * dropped), at most `INTERVIEW_BRIEFING_MAX_BYTES`, line ends as LF. Nothing is saved.
 */
export async function readBriefingFile(
  file: File,
): Promise<{ readonly text: string } | { readonly error: BriefingFileError }> {
  if (!/\.(md|txt)$/i.test(file.name)) return { error: "type" };
  // Only a cap on what is read: CRLF line ends and a byte order mark count here but not in the
  // stored text, which is checked once normalised below.
  if (file.size > 2 * INTERVIEW_BRIEFING_MAX_BYTES + 3) return { error: "size" };
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    return { error: "read" };
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { error: "encoding" };
  }
  text = text.replace(/\r\n?/g, "\n");
  if (text.includes("\u0000")) return { error: "encoding" };
  if (utf8Bytes(text) > INTERVIEW_BRIEFING_MAX_BYTES) return { error: "size" };
  return { text };
}
