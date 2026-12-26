import { documentFileOf, documentList, isDocumentPath, storedText } from "@c4visual/model";
import { type FileSet, toFileSet } from "@c4visual/workspace";
import type { WorkspaceContent } from "./workspace";

/**
 * `base` with `overlay` laid over it and the `deleted` paths removed, for the `compileOverlay` of both
 * MCP hosts: an overlay file replaces the file of the same path, a new path is added. The text of a
 * document enters the compile as on the server: by the content id of the text as it would be stored.
 * Both parts are sorted by path again, like every `FileSet` and `DocumentList`.
 */
export function withOverlay(
  base: WorkspaceContent,
  overlay: FileSet,
  deleted: readonly string[] = [],
): WorkspaceContent {
  const files = new Map(base.files);
  const documents = new Map(base.documents.map((file) => [file.path, file]));
  for (const [path, content] of overlay) {
    if (isDocumentPath(path)) documents.set(path, documentFileOf(path, storedText(content)));
    else files.set(path, content);
  }
  for (const path of deleted) {
    files.delete(path);
    documents.delete(path);
  }
  return { files: toFileSet(files), documents: documentList(documents.values()) };
}
