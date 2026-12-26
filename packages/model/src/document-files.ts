import { contentIdOf, textBytes } from "./content-id";
import { compareStrings } from "./keys";
import { caseFoldedPath, isPortableWorkspacePath, isSafeWorkspacePath } from "./paths";

// The Markdown files of a workspace (spec §3, ADR-0049): the texts of documents. A compile gets
// their names and content ids as a list of its own, never their texts.

/**
 * Why a document's text cannot be read: it is not UTF-8 (`encoding`), it is larger than
 * {@link MAX_DOCUMENT_BYTES} (`size`), or its path is one the server refuses to write (`name`:
 * unsafe, impossible to check out on Windows, or a case twin of another document).
 */
export type DocumentProblem = "encoding" | "size" | "name";

/** One Markdown file of a workspace, as the compile gets it. */
export interface DocumentFile {
  /** POSIX path relative to the workspace root. */
  readonly path: string;
  /** The content id ({@link contentIdOf}); `null` for a text that is not UTF-8 or too large. */
  readonly id: string | null;
  /** Set when the text cannot be read; the model and all other files are read as usual. */
  readonly unreadable?: DocumentProblem;
}

/** The Markdown files of a workspace, sorted by path, each once ({@link documentList}). */
export type DocumentList = readonly DocumentFile[];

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
 * The list of the Markdown files a compile takes: sorted by path, each path once (the first entry
 * counts), and the files with a refused name marked. The names are judged anew on every call, so a
 * twin is no longer marked once the other file is gone. Of two paths that differ only in letter
 * case, in the file name or in a folder, the later one is marked. A path with U+FFFD stands for a
 * file name that is not UTF-8.
 */
export function documentList(files: Iterable<DocumentFile>): DocumentList {
  const byPath = new Map<string, DocumentFile>();
  for (const file of files) if (!byPath.has(file.path)) byPath.set(file.path, file);
  const spellings = new Map<string, string>();
  return [...byPath.values()]
    .sort((a, b) => compareStrings(a.path, b.path))
    .map(({ path, id, unreadable }): DocumentFile => {
      const twin = hasTwin(path, spellings);
      if (unreadable === "encoding" || unreadable === "size") return { path, id, unreadable };
      const refused =
        path.includes("\ufffd") || !isSafeWorkspacePath(path) || !isPortableWorkspacePath(path);
      return refused || twin ? { path, id, unreadable: "name" } : { path, id };
    });
}

/** Whether a folder of `path`, or the path itself, was seen in another spelling before. */
function hasTwin(path: string, spellings: Map<string, string>): boolean {
  const segments = path.split("/");
  let twin = false;
  for (let length = 1; length <= segments.length; length++) {
    const prefix = segments.slice(0, length).join("/");
    const folded = caseFoldedPath(prefix);
    const known = spellings.get(folded);
    if (known === undefined) spellings.set(folded, prefix);
    else if (known !== prefix) twin = true;
  }
  return twin;
}
