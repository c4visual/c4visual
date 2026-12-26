import { type DocumentFile, type DocumentList, isDocumentPath } from "@c4visual/model";
import type { FileSet } from "@c4visual/workspace";
import type { CompiledFiles } from "./model-service.ts";

// The texts of documents (`.md`, ADR-0049) beside the `FileSet` a model is compiled from: they are
// workspace files, but only their paths and content ids travel through the server.

/** Every path of a workspace: its files and the texts of its documents. */
export function workspacePaths(
  workspace: Pick<CompiledFiles, "documents"> & { readonly files: Pick<FileSet, "keys"> },
): string[] {
  return [...workspace.files.keys(), ...workspace.documents.map(({ path }) => path)];
}

/**
 * A document's stand-in for its text where only "the same or not" counts. A text that cannot be read
 * has no content id: it equals the one at the same path only.
 */
export function documentMark({ path, id }: Pick<DocumentFile, "path" | "id">): string {
  return id === null ? `unreadable document ${path}` : `document ${id}`;
}

/**
 * The files of a workspace with each document's {@link documentMark} in place of its text, for a
 * comparison of two workspaces: which files changed, and which one is the other moved.
 */
export function comparableFiles(workspace: {
  readonly files: FileSet;
  readonly documents: DocumentList;
}): FileSet {
  if (workspace.documents.length === 0) return workspace.files;
  const files = new Map(workspace.files);
  for (const document of workspace.documents) files.set(document.path, documentMark(document));
  return files;
}

/** `paths` without the texts of documents. */
export function withoutDocuments(paths: Iterable<string>): string[] {
  return [...paths].filter((path) => !isDocumentPath(path));
}
