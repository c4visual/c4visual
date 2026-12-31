import {
  INTERVIEW_BRIEFING_MAX_BYTES,
  INTERVIEW_DEPARTMENT_NOTE_MAX_BYTES,
  INTERVIEW_DEPARTMENT_NOTES_MAX,
  type InterviewBriefingVersion,
  type UpdateInterviewBriefingRequest,
  utf8Bytes,
} from "@c4visual/api-contract";

// The project briefing's form (ADR-0017, 2026-11-16): the briefing and a note per org element
// (update 2026-12-12), checked as the contract checks them, so that a refused draft sends nothing.

/**
 * The form's state: the briefing and the notes by org key (`org:einkauf`, `org:werk_a`). A key
 * present is an open note (also while still empty); a removed note has no key.
 */
export interface BriefingDraft {
  readonly briefing: string;
  readonly notes: Readonly<Record<string, string>>;
}

export type BriefingFieldError = "tooLong" | "nul";

export interface BriefingErrors {
  readonly briefing?: BriefingFieldError;
  /** By org key. */
  readonly notes: Readonly<Record<string, BriefingFieldError>>;
  /** More than `INTERVIEW_DEPARTMENT_NOTES_MAX` non-blank notes. */
  readonly tooMany?: true | undefined;
}

export function briefingDraft(current: InterviewBriefingVersion | null): BriefingDraft {
  return {
    briefing: current?.briefing ?? "",
    notes: Object.fromEntries(
      (current?.departmentNotes ?? []).map((note) => [note.department, note.note]),
    ),
  };
}

/** A note as it is saved: a blank one is none. */
const noteText = ({ notes }: BriefingDraft, department: string): string => {
  const note = notes[department] ?? "";
  return note.trim() === "" ? "" : note;
};

/**
 * The draft once the saved briefing changed from `before` to `after` (a reload, another admin's
 * save): the briefing and each note the admin left as loaded take the new text, an edited one
 * stays, and a note the admin removed stays removed. A blank note is none, as for the save.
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
    const was = noteText(old, department);
    // A note the saved version dropped leaves the form unless the admin edited it; one the admin
    // removed stays removed, and one they have only opened stays open.
    if (noteText(draft, department) !== was) {
      if (department in draft.notes) notes[department] = mine;
    } else if (noteText(next, department) !== "") notes[department] = next.notes[department] ?? "";
    else if (was === "" && department in draft.notes) notes[department] = mine;
  }
  return {
    briefing: draft.briefing === old.briefing ? next.briefing : draft.briefing,
    notes,
  };
}

/**
 * What the form holds, and the rules by which it moves (#428, #1041). **`loaded` is the version the draft was made of, and a save names it:** the server refuses
 * the save when there is a newer one. So `loaded` never moves where the save after it would replace what another admin wrote and the page has neither shown nor
 * told it.
 */
export interface BriefingForm {
  readonly draft: BriefingDraft;
  readonly loaded: InterviewBriefingVersion | null;
  /** The version that was looked at last: each once, when it comes, so that no text changes while somebody types. */
  readonly seen: InterviewBriefingVersion | null;
  /** Nobody knows whether a write of one's own came in. */
  readonly isLost: boolean;
  /** It did: the version that was loaded since is the draft. */
  readonly cameIn: boolean;
}

/** At the opening, and after a write that was answered. */
export const briefingForm = (current: InterviewBriefingVersion | null): BriefingForm => ({
  ...{ draft: briefingDraft(current), loaded: current, seen: current },
  ...{ isLost: false, cameIn: false },
});

/** The draft starts from `next`: untouched texts are the newer ones, edited ones stay. */
const startFrom = (form: BriefingForm, next: InterviewBriefingVersion | null): BriefingForm => ({
  draft: rebaseBriefingDraft(form.draft, form.loaded, next),
  ...{ loaded: next, seen: next, isLost: false, cameIn: false },
});

const versionOf = (one: InterviewBriefingVersion | null) => one?.version ?? 0;

/** A version was loaded without anybody asking for it: a reload, the network that comes back. */
export function briefingArrived(
  form: BriefingForm,
  next: InterviewBriefingVersion | null,
): BriefingForm {
  if (next === form.seen) return form;
  const { draft, loaded, isLost } = form;
  const kept = { ...form, seen: next };
  // An answer that was on its way when a newer version was saved.
  if (versionOf(next) < versionOf(loaded)) return kept;
  if (briefingUnchanged(draft, next)) return { ...startFrom(form, next), cameIn: isLost };
  if (briefingUnchanged(draft, loaded)) return startFrom(form, next);
  // One's own write may be behind it, and a version that looks like the old one somebody who has taken it back.
  if (isLost) return kept;
  const [old, now] = [briefingDraft(loaded), briefingDraft(next)];
  const isReplaced = (text: (of: BriefingDraft) => string) =>
    text(draft) !== text(old) && text(now) !== text(old) && text(draft) !== text(now);
  const departments = new Set([draft, old, now].flatMap(({ notes }) => Object.keys(notes)));
  return isReplaced(({ briefing }) => briefing) ||
    [...departments].some((department) => isReplaced((of) => noteText(of, department)))
    ? kept
    : startFrom(form, next);
}

/** The server refused the save, which the page tells, and this is the version it has. */
export const briefingRefused = startFrom;

export const briefingLost = (form: BriefingForm): BriefingForm => ({
  ...form,
  ...{ isLost: true, cameIn: false },
});

export const briefingEdited = (
  form: BriefingForm,
  change: (draft: BriefingDraft) => BriefingDraft,
): BriefingForm => ({ ...form, draft: change(form.draft), cameIn: false });

function fieldError(text: string, max: number): BriefingFieldError | undefined {
  if (text.includes("\u0000")) return "nul";
  return utf8Bytes(text) > max ? "tooLong" : undefined;
}

/**
 * The PUT body of a draft, or its errors. Blank notes are left out (an element without a note);
 * the notes go sorted by org key, as the server keeps them.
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
  const departmentNotes = Object.entries(draft.notes)
    .filter(([, note]) => note.trim().length > 0)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([department, note]) => ({ department, note }));
  const tooMany = departmentNotes.length > INTERVIEW_DEPARTMENT_NOTES_MAX;
  if (briefing !== undefined || Object.keys(notes).length > 0 || tooMany)
    return {
      errors: {
        ...(briefing === undefined ? {} : { briefing }),
        notes,
        ...(tooMany ? { tooMany: true as const } : {}),
      },
    };
  return { body: { briefing: draft.briefing, departmentNotes } };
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
