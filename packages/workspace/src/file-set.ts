import { WorkspaceError } from "./errors";

/**
 * Workspace files: POSIX path relative to the workspace root → UTF-8 content with LF line endings.
 * Entries are ordered by path. Same shape as `FileSet` in `@c4visual/model` (declared here so this
 * package does not depend on model).
 */
export type FileSet = ReadonlyMap<string, string>;

/** Workspace settings file at the root (language specification §3). */
export const WORKSPACE_CONFIG_FILE = "c4visual.json";

/**
 * True for the files that make up a workspace: `c4visual.json` at the root, `*.c4v` and `*.bpmn`
 * anywhere. The texts of documents are apart ({@link isDocumentFile}), other files (README, images)
 * are ignored. Extensions are case-sensitive.
 */
export function isWorkspaceFile(path: string): boolean {
  return path === WORKSPACE_CONFIG_FILE || path.endsWith(".c4v") || path.endsWith(".bpmn");
}

const DOCUMENT_FILE = /^(?:catalog|departments\/[A-Za-z_][A-Za-z0-9_]*)\/(?:[^/]+\/)*[^/]+\.md$/;

/**
 * True for the text of a document (spec §3, ADR-0049): a `.md` file below `catalog/` or
 * `departments/<id>/`. It is a workspace file, but never part of a `FileSet`: `readDocuments` lists
 * it with its content id. A deliberate copy of model's `isDocumentPath`, kept in step by
 * `apps/server/test/documents.test.ts`.
 */
export function isDocumentFile(path: string): boolean {
  return DOCUMENT_FILE.test(path);
}

/** The largest text of a document in UTF-8 bytes, as model's `MAX_DOCUMENT_BYTES`. */
const MAX_DOCUMENT_BYTES = 1024 * 1024;

/**
 * The most bytes a file can have whose stored text fits: a CRLF becomes one byte, and a BOM goes. A
 * larger file is not read at all.
 */
export const MAX_DOCUMENT_FILE_BYTES = 2 * MAX_DOCUMENT_BYTES + 3;

/** What {@link describeDocument} says of a file's bytes. */
export interface DocumentDescription {
  /** The content id of the stored text, `null` for one that cannot be read. */
  readonly id: string | null;
  /** Not UTF-8 (`encoding`), or a stored text above the limit (`size`). */
  readonly unreadable?: "encoding" | "size";
}

/** One document's text file, as `readDocuments` lists it: the shape of model's `DocumentFile`. */
export interface WorkspaceDocument extends DocumentDescription {
  readonly path: string;
}

/** Computes the content id of a stored text: `contentIdOf` of `@c4visual/model`. */
export type ContentId = (text: string) => string;

/** A file too large to be read as a document. */
export const LARGE_DOCUMENT: DocumentDescription = { id: null, unreadable: "size" };

/** Whether the stored text of a document is larger than it may be, so that every read calls it unreadable. */
export function isLargeDocument(text: string): boolean {
  return Buffer.byteLength(text, "utf8") > MAX_DOCUMENT_BYTES;
}

/** A text nobody can read as UTF-8: its bytes are no UTF-8, or the file cannot be opened. */
export const UNDECODABLE_DOCUMENT: DocumentDescription = { id: null, unreadable: "encoding" };

/**
 * The content id of the text in `bytes`, or why it cannot be read; never throws. `blobId` is git's
 * id of the same bytes: it is the content id already when the bytes are the stored text (no BOM, no
 * CRLF), so nothing is hashed.
 */
export function describeDocument(
  bytes: Uint8Array,
  contentId: ContentId,
  blobId?: string,
): DocumentDescription {
  let text: string;
  try {
    text = toLf(utf8.decode(bytes));
  } catch {
    return UNDECODABLE_DOCUMENT;
  }
  if (isLargeDocument(text)) return LARGE_DOCUMENT;
  // A SHA-256 repository names its blobs by another hash.
  if (blobId?.length === 40 && Buffer.byteLength(text, "utf8") === bytes.length)
    return { id: blobId };
  return { id: contentId(text) };
}

/** Orders paths by UTF-16 code units: stable across platforms and locales (no `localeCompare`). */
export function comparePaths(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** Builds a `FileSet` with entries sorted by path. */
export function toFileSet(entries: Iterable<readonly [string, string]>): FileSet {
  const sorted = [...entries].sort(([a], [b]) => comparePaths(a, b));
  return new Map(sorted);
}

/** Converts CRLF to LF. Workspace text is stored and returned with LF line endings. */
export function toLf(text: string): string {
  return text.replaceAll("\r\n", "\n");
}

/**
 * Workspace text as reads return it ({@link decodeText}): without a leading BOM and with LF line
 * endings. What the app writes, so that a commit's blob, its reads and its compile agree.
 */
export function toStoredText(text: string): string {
  return toLf(text.startsWith("﻿") ? text.slice(1) : text);
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

/** Decodes UTF-8 (dropping a BOM) and normalizes line endings; invalid UTF-8 is an error. */
export function decodeText(bytes: Uint8Array, path: string): string {
  try {
    return toLf(utf8.decode(bytes));
  } catch (cause) {
    throw new WorkspaceError("invalid-encoding", `${path} is not valid UTF-8`, { path }, { cause });
  }
}
