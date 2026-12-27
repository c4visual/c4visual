import { documentFolder } from "./document-files";
import type { DocumentKey, OrgKey } from "./keys";
import { type CompanyModel, elementsOfKind } from "./model";
import { isPortablePathSegment } from "./paths";
import { suggestId } from "./suggest-id";
import type { DocumentKind } from "./types/values";

// Where a new document goes (spec §13, ADR-0049). The writing page and the Word import both ask here, so that a
// company's documents of one kind lie in one folder. It never says where a document that is there belongs.

/** The language of a workspace, `defaultLocale` in its `c4visual.json`. */
type WorkspaceLocale = "de" | "en";

/** The folder of a kind of document in its department's folder or `catalog/`, as the example workspace has it. */
const FOLDERS: Readonly<Record<WorkspaceLocale, Readonly<Record<DocumentKind, string>>>> = {
  de: { work_instruction: "anleitungen", test_case: "testfaelle", system_guide: "anleitungen" },
  en: { work_instruction: "instructions", test_case: "test-cases", system_guide: "guides" },
};

/** The key of a document of a department (`org:<id>`), without one of the catalog. */
export function documentKey(department: string | undefined, id: string): DocumentKey {
  return department === undefined
    ? `document:${id}`
    : `document:${department.slice("org:".length)}.${id}`;
}

export interface NewDocument {
  readonly name: string;
  /** Left out for one of the catalog. */
  readonly department?: OrgKey | undefined;
  readonly kind: DocumentKind;
  /** Of a document that is there already and gets its first file: its own key is not in the way. */
  readonly key?: DocumentKey | undefined;
}

/** What a new document must not take. Whoever chooses for several adds each to it. */
export interface TakenByDocuments {
  readonly keys: Set<DocumentKey>;
  /** In lower case. */
  readonly files: Set<string>;
  /** The files of the workspace as they are written: they say how a folder is spelled. */
  readonly paths: readonly string[];
}

/** `paths`: every file, also a text that no document names. `proposed`: the documents of open proposals. */
export function takenByDocuments(
  models: readonly CompanyModel[],
  paths: readonly string[],
  proposed: readonly { readonly document: DocumentKey; readonly file?: string | undefined }[],
): TakenByDocuments {
  const documents = models.flatMap((model) => elementsOfKind(model, "document"));
  return {
    keys: new Set([
      ...documents.map(({ key }) => key),
      ...proposed.map(({ document }) => document),
    ]),
    files: new Set(
      [
        ...paths,
        // Also a text that a document names and the workspace lacks: it would become the text of both.
        ...documents.flatMap(({ file }) => file ?? []),
        ...proposed.flatMap(({ file }) => file ?? []),
      ].map((path) => path.toLowerCase()),
    ),
    paths,
  };
}

export interface NewDocumentPlace {
  readonly id: string;
  readonly key: DocumentKey;
  readonly file: string;
}

/**
 * An id and a file that nothing has yet, both with the same number, so that one is found by the other. The folder
 * follows the language of the workspace, never that of the person; a workspace that names none is German (ADR-0011).
 */
export function newDocumentPlace(
  { name, department, kind, key: own }: NewDocument,
  { keys, files, paths }: Readonly<TakenByDocuments>,
  locale: WorkspaceLocale | undefined,
): NewDocumentPlace {
  const folder = spelled(
    `${documentFolder({ department })}${FOLDERS[locale ?? "de"][kind]}/`,
    paths,
  );
  const fileOf = (id: string) => `${id.toLowerCase().replaceAll("_", "-")}.md`;
  const isTaken = (key: DocumentKey) => key !== own && keys.has(key);
  const id = suggestId(
    name,
    (candidate) =>
      isTaken(documentKey(department, candidate)) ||
      files.has(`${folder}${fileOf(candidate)}`.toLowerCase()) ||
      // Only the file's name: a folder that Windows refuses would refuse every one, and this would never end.
      !isPortablePathSegment(fileOf(candidate)),
    "document",
  );
  return { id, key: documentKey(department, id), file: `${folder}${fileOf(id)}` };
}

/** The folder as the workspace writes it already: Windows has no second one in other letter case. */
function spelled(folder: string, paths: readonly string[]): string {
  const lower = folder.toLowerCase();
  const known = paths.find((path) => path.toLowerCase().startsWith(lower));
  return known === undefined ? folder : known.slice(0, folder.length);
}
