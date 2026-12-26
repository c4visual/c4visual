import {
  type DocumentFile,
  type DocumentList,
  documentFileOf,
  documentList,
  type FileSet,
  storedText,
} from "@c4visual/model";

/**
 * The documents of the editor's working copy (pure; ADR-0049): the `.md` files below `catalog/` and
 * `departments/<id>/`. The server lists them with their content ids; a text is loaded when somebody
 * opens the file or moves it. So a document without a text here is one nobody touched, never an
 * empty one, and "changed" is decided by the content id, never by a text being there.
 */

/** A document with its current text once that is loaded or typed. */
export interface WorkingDocument extends DocumentFile {
  readonly text?: string;
}

export type WorkingDocuments = ReadonlyMap<string, WorkingDocument>;

/** The listed documents by path; `undefined` for an answer without a list (an older server). */
export function workingDocuments(
  listed: readonly DocumentFile[] | undefined,
): WorkingDocuments | undefined {
  return listed === undefined ? undefined : new Map(listed.map((file) => [file.path, file]));
}

/** The document at `path` with `text` as somebody wrote it; its id is that of the text as stored. */
export function writtenDocument(path: string, text: string): WorkingDocument {
  return { ...documentFileOf(path, storedText(text)), text };
}

/** True while the text can be loaded and is not yet: before it shows or moves. */
export function needsText(document: WorkingDocument | undefined): boolean {
  return document !== undefined && document.text === undefined && document.id !== null;
}

/** True for a text nobody can read here (not UTF-8, too large): deleted or replaced, never moved. */
export function isUnreadable(document: WorkingDocument | undefined): boolean {
  return document !== undefined && document.text === undefined && document.id === null;
}

const lists = new WeakMap<WorkingDocuments, DocumentList>();

/** The list a compile takes, names judged anew (`documentList`); the same one for the same map. */
export function documentListOf(documents: WorkingDocuments | undefined): DocumentList | undefined {
  if (documents === undefined) return undefined;
  let list = lists.get(documents);
  if (list === undefined) {
    list = documentList(documents.values());
    lists.set(documents, list);
  }
  return list;
}

/**
 * A document's stand-in for its text where only "the same or not" counts, as the server compares them
 * (`documentMark` of `apps/server`). An unreadable text equals the one at the same path only; a typed
 * one that is too large to have an id equals nothing the commit has.
 */
function documentMark({ path, id, text }: WorkingDocument): string {
  if (id !== null) return `document ${id}`;
  return `${text === undefined ? "unreadable" : "oversized"} document ${path}`;
}

/** The files with each document's mark in place of its text: what differs, and what moved. */
export function comparable(files: FileSet, documents: WorkingDocuments | undefined): FileSet {
  if (documents === undefined || documents.size === 0) return files;
  const all = new Map(files);
  for (const document of documents.values()) all.set(document.path, documentMark(document));
  return all;
}

/** `documents` with the texts `known` has loaded for the same content at the same path. */
export function withKnownTexts(
  documents: WorkingDocuments | undefined,
  known: WorkingDocuments | undefined,
): WorkingDocuments | undefined {
  if (documents === undefined || known === undefined) return documents;
  const next = new Map(documents);
  for (const { path, id, text } of known.values()) {
    const document = next.get(path);
    if (text === undefined || document === undefined || id === null) continue;
    if (document.id === id && document.text === undefined) next.set(path, { ...document, text });
  }
  return next;
}

/** `documents` as a commit has them: without the loaded texts. */
export function committedDocuments(
  documents: WorkingDocuments | undefined,
): WorkingDocuments | undefined {
  return workingDocuments(documentListOf(documents));
}

/** True when two lists name the same files with the same content ids and problems. */
export function sameDocuments(
  a: DocumentList | undefined = [],
  b: DocumentList | undefined = [],
): boolean {
  return (
    a === b ||
    (a.length === b.length &&
      a.every((file, index) => {
        const other = b[index];
        return (
          file.path === other?.path && file.id === other.id && file.unreadable === other.unreadable
        );
      }))
  );
}
