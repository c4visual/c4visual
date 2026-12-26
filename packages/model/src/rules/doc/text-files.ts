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

/** `catalog/` or `departments/<folder>/` of a file, whatever block it holds. */
const AREA = /^(?:catalog|departments\/[^/]+)\//;

/**
 * Whether `file` lies where the document may have its text: below its own folder. A document in the wrong
 * place (C4V-FILE-001, C4V-FILE-002) may also have it in the area it stands in, since the text moves with it.
 */
export function isInFolder(file: string, document: ModelDocument): boolean {
  const area = AREA.exec(document.provenance.file)?.[0];
  return file.startsWith(documentFolder(document)) || (area !== undefined && file.startsWith(area));
}

/** The texts the documents of the model mean: each `file`, a misspelled one as it is suggested. */
export function namedTexts(model: CompanyModel, files: TextFiles): ReadonlySet<string> {
  return new Set(
    elementsOfKind(model, "document").flatMap(({ file }) =>
      file === undefined ? [] : [files.suggestion(file) ?? file],
    ),
  );
}
