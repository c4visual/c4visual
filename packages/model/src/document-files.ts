import { contentIdOf, textBytes } from "./content-id";
import { compareStrings } from "./keys";
import type { CompanyModel, ElementIndex, ModelElement } from "./model";
import { caseSpellings, isPortableWorkspacePath, isSafeWorkspacePath } from "./paths";
import type { ModelDocument } from "./types/document";

// The Markdown files of a workspace (spec §3, ADR-0049): the texts of documents. A compile gets
// their names and content ids as a list of its own, never their texts.

/**
 * What is wrong with a document's text file: it is not UTF-8 (`encoding`) or larger than
 * {@link MAX_DOCUMENT_BYTES} (`size`), so its text cannot be read; or its path is one the server refuses to
 * write (`name`: unsafe, impossible to check out on Windows, or a case twin of another document), and the text
 * is read all the same.
 */
export const DOCUMENT_PROBLEMS = ["encoding", "size", "name"] as const;

export type DocumentProblem = (typeof DOCUMENT_PROBLEMS)[number];

/** One Markdown file of a workspace, as the compile gets it. */
export interface DocumentFile {
  /** POSIX path relative to the workspace root. */
  readonly path: string;
  /** The content id ({@link contentIdOf}); `null` for a text that is not UTF-8 or too large. */
  readonly id: string | null;
  /**
   * What is wrong with the file; the model and all other files are read as usual. Whether the text can be read is
   * told by `id`: with `name` alone it can.
   */
  readonly unreadable?: DocumentProblem;
}

/** The Markdown files of a workspace, sorted by path, each once ({@link documentList}). */
export type DocumentList = readonly DocumentFile[];

/** Whether two lists name the same files with the same texts and the same problems, so that a compile sees no difference. */
export function sameDocumentList(a: DocumentList, b: DocumentList): boolean {
  if (a === b) return true;
  return (
    a.length === b.length &&
    a.every(({ path, id, unreadable }, index) => {
      const other = b[index];
      return path === other?.path && id === other.id && unreadable === other.unreadable;
    })
  );
}

/** The largest text of a document, in UTF-8 bytes as it is stored: 1 MiB (spec §3). */
export const MAX_DOCUMENT_BYTES = 1024 * 1024;

const DOCUMENT_PATH = /^(?:catalog|departments\/[A-Za-z_][A-Za-z0-9_]*)\/(?:[^/]+\/)*[^/]+\.md$/;

/**
 * True for the path of a document's text (spec §3): a `.md` file, written in lower case, anywhere
 * below `catalog/` or `departments/<id>/`, where `<id>` is an identifier. Every other `.md` file (a
 * README in the root) is no workspace file. Judges the place only, not whether the path is safe.
 */
export function isDocumentPath(path: string): boolean {
  return DOCUMENT_PATH.test(path);
}

/** The document file of a text in hand, stored text as {@link contentIdOf} takes it. */
export function documentFileOf(path: string, text: string): DocumentFile {
  return textBytes(text) > MAX_DOCUMENT_BYTES
    ? { path, id: null, unreadable: "size" }
    : { path, id: contentIdOf(text) };
}

/**
 * Whether the server refuses to write a document at `path`, whatever else the workspace holds: the
 * path is unsafe, or Windows cannot create it. U+FFFD stands for a name that is not UTF-8.
 */
function isRefusedName(path: string): boolean {
  return path.includes("\ufffd") || !isSafeWorkspacePath(path) || !isPortableWorkspacePath(path);
}

/**
 * The folder a document's text lies below (spec §13): `departments/<id>/` of its department, for a
 * document of the catalog `catalog/`.
 */
export function documentFolder(document: Pick<ModelDocument, "department">): string {
  return document.department === undefined
    ? "catalog/"
    : `departments/${document.department.slice("org:".length)}/`;
}

/**
 * The model with the content id of each document's text (`ModelDocument.content`), looked up in the
 * Markdown files of the workspace: only a file below the document's own folder counts, and one whose text
 * cannot be read has none (one with a refused name alone has its own). The same model when no document has one.
 */
export function withDocumentContents(model: CompanyModel, files: DocumentList): CompanyModel {
  let ids: Map<string, string | null> | undefined;
  let elements: Record<string, ModelElement> | undefined;
  for (const [key, element] of Object.entries(model.elements) as [string, ModelElement][]) {
    if (element.kind !== "document" || element.file === undefined) continue;
    if (!element.file.startsWith(documentFolder(element))) continue;
    ids ??= new Map(files.map(({ path, id }) => [path, id]));
    const content = ids.get(element.file);
    if (content === undefined || content === null) continue;
    elements ??= { ...model.elements } as Record<string, ModelElement>;
    elements[key] = { ...element, content };
  }
  return elements === undefined ? model : { ...model, elements: elements as ElementIndex };
}

/**
 * The list of the Markdown files a compile takes: sorted by path, each path once (the first entry
 * counts), and the files with a refused name marked. The names are judged anew on every call, so a
 * twin is no longer marked once the other file is gone. Of two paths that differ only in letter
 * case, in the file name or in a folder, the later one is marked.
 */
export function documentList(files: Iterable<DocumentFile>): DocumentList {
  const byPath = new Map<string, DocumentFile>();
  for (const file of files) if (!byPath.has(file.path)) byPath.set(file.path, file);
  const spellings = caseSpellings();
  return [...byPath.values()]
    .sort((a, b) => compareStrings(a.path, b.path))
    .map(({ path, id, unreadable }): DocumentFile => {
      const twin = spellings.hasTwin(path);
      spellings.add(path);
      if (unreadable === "encoding" || unreadable === "size") return { path, id, unreadable };
      return isRefusedName(path) || twin ? { path, id, unreadable: "name" } : { path, id };
    });
}
