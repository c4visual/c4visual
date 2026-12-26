import { z } from "zod";
import { PictureHash, UploadedPicture } from "./pictures";
import { IsoDateTime } from "./primitives";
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
  /** In the order they were added. */
  files: z.array(WordImportFile),
});

export type WordImport = z.infer<typeof WordImport>;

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
  limit: z.enum(["files", "bytes", "total"]),
  max: z.int().positive(),
});

export type WordImportFullDetails = z.infer<typeof WordImportFullDetails>;
