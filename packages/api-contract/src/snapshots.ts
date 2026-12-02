import { z } from "zod";
import { RefName, RefSlug, refKind } from "./primitives";

// Snapshots (ADR-0004): an Expert or admin freezes `main` or a scenario as the
// annotated tag `snapshot/<slug>`. Permanent and read-only: no route moves or deletes one, and git
// pushes of tags stay refused (ADR-0024).

/** At most this many characters of a snapshot's note. */
export const SNAPSHOT_NOTE_MAX = 2000;

/**
 * A snapshot's note, the tag message's body: plain text, never rendered as HTML, trimmed; empty
 * means none. No NUL (git refuses it in a message).
 */
export const SnapshotNote = z
  .string()
  .trim()
  .max(SNAPSHOT_NOTE_MAX)
  .regex(/^[^\0]*$/, "A note contains no NUL character");

/**
 * What a snapshot is taken of: `main` or `scenario/<slug>`. A proposal, another snapshot or a
 * commit id is refused (`bad_request`) before anything reads the repository.
 */
export const SnapshotSource = RefName.refine((value) => {
  const kind = refKind(value);
  return kind === "main" || kind === "scenario";
}, "A snapshot is taken of main or a scenario");

export type SnapshotSource = z.infer<typeof SnapshotSource>;

/**
 * Body of `POST /api/v1/snapshots`: tags the head of `ref` as `snapshot/<name>`, with the caller
 * as tagger and the note in the tag message. `name` is the slug alone (`ist-2026-q4`); the
 * client shows the final name `snapshot/<name>` before it sends.
 */
export const CreateSnapshotRequest = z.strictObject({
  name: RefSlug,
  ref: SnapshotSource,
  note: SnapshotNote.optional(),
});

export type CreateSnapshotRequest = z.infer<typeof CreateSnapshotRequest>;

/** The tag name of a snapshot slug: `ist-2026-q4` → `snapshot/ist-2026-q4`. */
export function snapshotRef(name: RefSlug): string {
  return `snapshot/${name}`;
}

// The tag message of a snapshot (ADR-0004): git keeps the note, so every ref list reads it
// back from the tag object (the server's `GET /api/v1/refs` and MCP `list_refs`, and the CLI's
// `c4visual mcp --ref`); nothing about a snapshot is stored in PostgreSQL (invariant 1).

/** The first line of a snapshot's tag message: `Snapshot snapshot/ist-2026-q4`. */
function snapshotSubject(name: string): string {
  return `Snapshot ${name}`;
}

/**
 * The tag message the app writes for the snapshot `name` (`snapshot/<slug>`):
 * {@link snapshotSubject}, then the note (trimmed) as the body after a blank line, if there is
 * one. Git needs a message that is not empty, so the subject is always there;
 * `git show snapshot/<slug>` shows both.
 */
export function snapshotTagMessage(name: string, note: string | undefined): string {
  const body = note?.trim() ?? "";
  return body === "" ? `${snapshotSubject(name)}\n` : `${snapshotSubject(name)}\n\n${body}\n`;
}

/** Where a signed tag's signature starts (`git tag -s`: PGP, SSH or X.509). */
const SIGNATURE = /^-----BEGIN (?:PGP|SSH) SIGNATURE-----$|^-----BEGIN SIGNED MESSAGE-----$/m;

/**
 * The note of the snapshot `name` from its tag message: the body after the app's subject
 * ({@link snapshotTagMessage}), or, for a tag the app did not write, the whole message; a
 * signature block is left out. `null` when nothing is left.
 */
export function snapshotNoteOf(name: string, message: string): string | null {
  const signature = SIGNATURE.exec(message);
  let text = (signature === null ? message : message.slice(0, signature.index)).replaceAll(
    "\r\n",
    "\n",
  );
  const subject = snapshotSubject(name);
  if (text === subject || text.startsWith(`${subject}\n`)) text = text.slice(subject.length);
  const note = text.trim();
  return note === "" ? null : note;
}
