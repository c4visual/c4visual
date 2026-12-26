import { type DocumentList, documentFolder } from "../../document-files";
import { type CompanyModel, elementsOfKind } from "../../model";
import { caseFoldedPath } from "../../paths";
import type { ModelDocument } from "../../types/document";

/** The workspace's Markdown files as the document rules look them up. */
export interface TextFiles {
  readonly has: (path: string) => boolean;
  /** The file that differs from the missing `path` in letter case (or Unicode form) only. */
  readonly suggestion: (path: string) => string | undefined;
}

export function textFiles(documents: DocumentList): TextFiles {
  const paths = new Set(documents.map(({ path }) => path));
  const folded = new Map([...paths].map((path) => [caseFoldedPath(path), path] as const));
  return {
    has: (path) => paths.has(path),
    suggestion: (path) => (paths.has(path) ? undefined : folded.get(caseFoldedPath(path))),
  };
}

/** Whether the document stands in a file of its own area; elsewhere is C4V-FILE-001 or C4V-FILE-002. */
export function isInOwnArea(document: ModelDocument): boolean {
  return document.provenance.file.startsWith(documentFolder(document));
}

/** The texts the documents of the model mean: each `file`, a misspelled one as it is suggested. */
export function namedTexts(model: CompanyModel, files: TextFiles): ReadonlySet<string> {
  return new Set(
    elementsOfKind(model, "document").flatMap(({ file }) =>
      file === undefined ? [] : [files.suggestion(file) ?? file],
    ),
  );
}
