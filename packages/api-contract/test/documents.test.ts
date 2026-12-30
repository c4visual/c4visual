import {
  type AffectedDocumentReasonSchema,
  type AffectedDocumentSchema,
  type DocumentFactChangeSchema,
  type DocumentFactPartSchema,
  type DocumentFactSchema,
  type DocumentTargetChangeSchema,
  ROUTES,
  type WorkspaceDocument,
} from "@c4visual/api-contract";
import type {
  AffectedDocument,
  AffectedDocumentReason,
  DocumentFact,
  DocumentFactChange,
  DocumentFactPart,
  DocumentFile,
  DocumentTargetChange,
} from "@c4visual/model";
import { expect, expectTypeOf, test } from "vitest";
import type { z } from "zod";

// The answers about documents repeat types of the model as schemas. A field that is new on one side only would be
// dropped on its way without a word.

/** `T` without what the two sides write in different ways: read-only lists, and `undefined` of an optional field. */
type Plain<T> = T extends readonly (infer Item)[]
  ? Plain<Item>[]
  : T extends object
    ? { -readonly [Key in keyof T]: Plain<Exclude<T[Key], undefined>> }
    : T;

test("the schemas have the fields of the model's types", () => {
  expectTypeOf<Plain<z.infer<typeof DocumentFactSchema>>>().toEqualTypeOf<Plain<DocumentFact>>();
  expectTypeOf<Plain<Omit<z.infer<typeof DocumentFactPartSchema>, "changed">>>().toEqualTypeOf<
    Plain<DocumentFactPart>
  >();
  expectTypeOf<Plain<z.infer<typeof DocumentFactChangeSchema>>>().toEqualTypeOf<
    Plain<DocumentFactChange>
  >();
  expectTypeOf<Plain<z.infer<typeof DocumentTargetChangeSchema>>>().toEqualTypeOf<
    Plain<DocumentTargetChange>
  >();
  expectTypeOf<Plain<z.infer<typeof AffectedDocumentReasonSchema>>>().toEqualTypeOf<
    Plain<AffectedDocumentReason>
  >();
  // The server adds how far a document is, whether it only guesses that and whether the approval is an example, and tells a removed one by the state.
  expectTypeOf<
    Plain<Omit<z.infer<typeof AffectedDocumentSchema>, "state" | "unsure" | "demo" | "proposal">>
  >().toEqualTypeOf<Plain<Omit<AffectedDocument, "removed" | "sameText">>>();
  expectTypeOf<Plain<WorkspaceDocument>>().toEqualTypeOf<Plain<DocumentFile>>();
});

test.each([
  [
    "viewer",
    [
      "affectedDocuments",
      "picture",
      "documentText",
      "documentVersions",
      "documentStates",
      "documentChangeOrigins",
      "documentLink",
      "searchDocuments",
      "openReaderReports",
      "createReaderReport",
    ],
  ],
  [
    "keyuser",
    [
      "uploadPicture",
      "confirmDocument",
      "createWordImport",
      "wordImport",
      "addWordImportFile",
      "wordImportFile",
      "wordImportOriginal",
      "wordImportPicture",
      "removeWordImportFile",
      "wordImportProposals",
      "saveWordImport",
      "proposedDocuments",
      "discardWordImport",
      "listReaderReports",
      "setReaderReportState",
      "passReaderReport",
      "answerReaderReport",
      "deleteReaderReport",
    ],
  ],
  ["expert", ["documentArchive"]],
  [
    "admin",
    [
      "setInstructionWarnings",
      "listPictures",
      "adminPicture",
      "removePictures",
      "allowPicture",
      "setReaderReportHelp",
      "readerReportHelp",
    ],
  ],
] as const)("from the role %s on: documents, pictures, Word files and reports", (role, names) => {
  for (const name of names) expect(ROUTES[name].role, name).toBe(role);
});
