import { DOCUMENT_KINDS } from "@c4visual/model";
import { z } from "zod";
import { DocumentKeySchema } from "./documents";
import { DepartmentKey, LandscapeKeySchema, Name, ProcessKeySchema, StepId } from "./edits";
import { ApiError } from "./errors";
import { PictureHash, UploadedPicture } from "./pictures";
import { UiLocale } from "./preferences";
import { CommitId, IsoDateTime, WritableRef } from "./primitives";
import { ProposalNumber } from "./proposals";
import { InvalidWordFileReason, WordLost } from "./word-files";

// Word files on their way to becoming documents (ADR-0049): the server reads each into Markdown and
// pictures and keeps both, with the file, for the person who brought them in, until they save or discard
// the import or its time is over. Nothing of it is a document yet, and no one else sees it.

export const WORD_IMPORT_LIMITS = {
  /** Files of one import. */
  files: 50,
  /** What the files of one import, their texts and pictures may take together. */
  bytes: 500 * 1024 * 1024,
  /** The same for all imports of an install. */
  totalBytes: 2000 * 1024 * 1024,
  /** The same for all imports of one person: one alone must not keep the others out for a day. */
  personBytes: 1000 * 1024 * 1024,
  /** Imports one person has open. One more discards their own oldest. */
  open: 3,
  /** After this many hours at the latest everything of an import is deleted. */
  hours: 24,
  /** Characters of a file's name. */
  fileName: 255,
} as const;

const WordImportId = z.uuid();

export const WordImportParams = z.strictObject({ id: WordImportId });

export const WordImportFileParams = z.strictObject({ id: WordImportId, file: z.uuid() });

export const WordImportPictureParams = z.strictObject({ id: WordImportId, hash: PictureHash });

/** Body of `addWordImportFile`. The name is only shown; what the file is, its content says. */
export const AddWordImportFileRequest = z.strictObject({
  name: z
    .string()
    .min(1)
    .max(WORD_IMPORT_LIMITS.fileName)
    .regex(/^\P{Cc}+$/u, "Expected a file name"),
  data: z.base64().min(1),
});

export type AddWordImportFileRequest = z.infer<typeof AddWordImportFileRequest>;

/** A Word file of an import that was read. */
export const WordImportFile = z.object({
  id: z.uuid(),
  name: z.string(),
  /** The size of the Word file. */
  bytes: z.int().positive(),
  /** The pictures its text shows, each once, as they will be stored. */
  pictures: z.array(UploadedPicture),
  /** What the Word file holds and the text does not. */
  lost: z.array(WordLost),
});

export type WordImportFile = z.infer<typeof WordImportFile>;

/** Answer of `wordImportFile` and `addWordImportFile`: the file with its text. */
export const WordImportFileText = WordImportFile.extend({
  /** Names its pictures as a document does, `picture:<hash>`; until the import is saved, they are here. */
  markdown: z.string(),
});

export type WordImportFileText = z.infer<typeof WordImportFileText>;

/** An import of one person. */
export const WordImport = z.object({
  id: WordImportId,
  createdAt: IsoDateTime,
  /** From then on it is gone. */
  expiresAt: IsoDateTime,
  /** The largest Word file it takes, in the answer that opens it: a page need not read a larger one. */
  maxFileBytes: z.int().positive().optional(),
  /** In the order they were added. */
  files: z.array(WordImportFile),
});

export type WordImport = z.infer<typeof WordImport>;

const NewDocumentRow = z
  .strictObject({
    file: z.uuid(),
    name: Name,
    kind: z.enum(DOCUMENT_KINDS),
    /** The department it belongs to; left out for a guide of the catalog. */
    department: DepartmentKey.optional(),
    /** A process of that department; left out: the document belongs to the department as a whole. */
    process: ProcessKeySchema.optional(),
    step: StepId.optional(),
    /** A catalog guide's system or module; left out: it belongs to the systems as a whole. */
    system: LandscapeKeySchema.optional(),
  })
  .refine((row) => row.process === undefined || row.department !== undefined, {
    message: "A process needs its department",
    path: ["process"],
  })
  .refine((row) => row.step === undefined || row.process !== undefined, {
    message: "A step needs its process",
    path: ["step"],
  })
  .refine((row) => row.system === undefined || row.department === undefined, {
    message: "A department's document describes no system",
    path: ["system"],
  });

/** The file becomes the text of a document that is already there; what the document says of itself stays. */
const ReplacedDocumentRow = z.strictObject({ file: z.uuid(), replace: DocumentKeySchema });

/** What one file of an import becomes. */
export const WordImportRow = z.union([ReplacedDocumentRow, NewDocumentRow]);

export type WordImportRow = z.infer<typeof WordImportRow>;

const each = <T>(rows: readonly T[], of: (row: T) => string | undefined): boolean => {
  const values = rows.map(of).filter((value) => value !== undefined);
  return new Set(values).size === values.length;
};

/**
 * Body of `saveWordImport`: the files that become documents, and what each becomes. Files that are left out stay in
 * the import. `base` is the commit the page showed; the proposals are planned on the target's head.
 */
export const SaveWordImportRequest = z.strictObject({
  target: WritableRef,
  base: CommitId,
  /** The language of the proposals' titles. */
  locale: UiLocale,
  files: z
    .array(WordImportRow)
    .min(1)
    .max(WORD_IMPORT_LIMITS.files)
    .refine((rows) => each(rows, ({ file }) => file), "Each file once")
    .refine(
      (rows) => each(rows, (row) => ("replace" in row ? row.replace : undefined)),
      "Each document is replaced once",
    ),
});

export type SaveWordImportRequest = z.infer<typeof SaveWordImportRequest>;

/** A proposal and the files of the import that it holds. */
const ProposalOfFiles = z.object({
  number: ProposalNumber,
  title: z.string(),
  files: z.array(z.uuid()).min(1),
});

/**
 * Answer of `wordImportProposals`: which files of the import the caller's proposals hold, open or merged. Only this
 * says that a file was proposed: an import also goes when its time is over or a newer one takes its place.
 */
export const WordImportProposalsResponse = z.object({ proposals: z.array(ProposalOfFiles) });

export type WordImportProposalsResponse = z.infer<typeof WordImportProposalsResponse>;

/**
 * Answer of `saveWordImport`. Every file of the request is in exactly one of the lists. The server works for a
 * limited time and answers what it got done: a client sends the `waiting` files again until none is left. Files
 * that became proposals or were unchanged are gone from the import; the others stay in it.
 */
export const SaveWordImportResponse = z.object({
  proposals: z.array(ProposalOfFiles),
  /** Replaced documents that already have exactly this text: nothing to propose. */
  unchanged: z.array(z.uuid()),
  /** What was refused, one entry per proposal that was not made. The others are not affected. */
  refused: z.array(z.object({ files: z.array(z.uuid()).min(1), error: ApiError })),
  waiting: z.array(z.uuid()),
});

export type SaveWordImportResponse = z.infer<typeof SaveWordImportResponse>;

/**
 * `details` of a refused `merge_conflict` or `compile_errors` in `SaveWordImportResponse`: the files belong into this open
 * proposal, which lacks something newer that they name, and only a person can bring it up to date.
 */
export const ProposalBehindDetails = z.object({ proposal: ProposalNumber });

export type ProposalBehindDetails = z.infer<typeof ProposalBehindDetails>;

export const ProposedDocumentsQuery = z.strictObject({ target: WritableRef });

/** A document that an open proposal adds or changes. */
export const ProposedDocument = z.object({
  proposal: ProposalNumber,
  document: DocumentKeySchema,
  /** The name it gets; left out for a document that is already there. */
  name: z.string().optional(),
  /** The file its text gets there: no other new document may take it. Left out when it gets none. */
  file: z.string().optional(),
});

export type ProposedDocument = z.infer<typeof ProposedDocument>;

/**
 * Answer of `proposedDocuments`, by proposal, from what is stored: the operations, and for a proposal made of files the summary
 * of its change. That one names no file, and of a change about more than documents only what its first lines hold.
 */
export const ProposedDocumentsResponse = z.object({ documents: z.array(ProposedDocument) });

export type ProposedDocumentsResponse = z.infer<typeof ProposedDocumentsResponse>;

/** The answer of `wordImportPicture`: the picture's bytes, as `picture` sends them. */
export const WordImportPictureFile = z.custom<Uint8Array>(
  (value) => value instanceof Uint8Array,
  "Expected the picture's bytes",
);

export type WordImportPictureFile = z.infer<typeof WordImportPictureFile>;

/** The answer of `wordImportOriginal`: the Word file as it was brought in. */
export const WordImportOriginalFile = z.custom<Uint8Array>(
  (value) => value instanceof Uint8Array,
  "Expected the file's bytes",
);

export type WordImportOriginalFile = z.infer<typeof WordImportOriginalFile>;

/** `details` of `invalid_word_file`. */
export const InvalidWordFileDetails = z.object({ reason: InvalidWordFileReason });

export type InvalidWordFileDetails = z.infer<typeof InvalidWordFileDetails>;

/**
 * `details` of `word_import_full`: `files` or `bytes` when this import holds as much as one may,
 * `total` when all open imports of the install do; that one passes by itself.
 */
export const WordImportFullDetails = z.object({
  limit: z.enum(["files", "bytes", "person", "total"]),
  max: z.int().positive(),
});

export type WordImportFullDetails = z.infer<typeof WordImportFullDetails>;
