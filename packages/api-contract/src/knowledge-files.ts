import { z } from "zod";
import {
  KNOWLEDGE_BATCH_LIMITS,
  KnowledgeFileAnswers,
  KnowledgeLost,
  KnowledgePageInput,
  KnowledgePageKey,
  KnowledgeSeenAnswers,
  line,
} from "./knowledge";
import { KNOWLEDGE_FILE_PROBLEMS } from "./knowledge-jobs";
import { IsoDateTime } from "./primitives";

// The files of one upload into a source (#661): a prepared state with a row for each. Every file is sent on its own and read whole or not at all.

/** The most files of one upload; the setting of the install may be lower. */
export const KNOWLEDGE_FILES_MAX = 1000;

/** Its name is part of the reference of each of its pages. `#12` at the end would be the place of a page, and what follows a slash a page of a zip. */
const fileName = line(KNOWLEDGE_BATCH_LIMITS.label).refine(
  (name) => !/\/|#\d+$/.test(name),
  "Expected the name of a file that does not end like the number of a page",
);
const title = line(KNOWLEDGE_BATCH_LIMITS.title);
const version = line(KNOWLEDGE_BATCH_LIMITS.label);
/** The day the file names for itself; „möglicherweise veraltet“ counts from it. */
const edition = KnowledgePageInput.shape.date.unwrap();

/** What the person confirms for exactly these files (ADR-0053 §6): who holds the rights, on what basis the copy is kept, and whether excerpts may go to an AI. */
export const KnowledgeFilesAnswers = KnowledgeFileAnswers.extend({
  rightsHolder: line(KNOWLEDGE_BATCH_LIMITS.label),
});

export type KnowledgeFilesAnswers = z.infer<typeof KnowledgeFilesAnswers>;

export const KNOWLEDGE_FILE_STATUSES = [
  "waiting",
  "reading",
  "read",
  /** Taken over from the state in use as it is there. */
  "kept",
  /** Read to its end, and not one page has a text: a scan. Never shown as read. */
  "no-text",
  "failed",
  "left-out",
] as const;

/**
 * Why nothing of a file is there: what the reader found (`KNOWLEDGE_FILE_PROBLEMS`), or what happened on the way. `needed-again`: it did not arrive whole, or the server or the container was stopped. `limit-*`: as of a state.
 */
export const KNOWLEDGE_FILE_REASONS = [
  ...KNOWLEDGE_FILE_PROBLEMS,
  "too-large",
  "too-slow",
  "needed-again",
  "limit-pages",
  "limit-text",
  "limit-pictures",
  "limit-all-pictures",
  "slow-pages",
  "error",
] as const;

export const KnowledgeFileReason = z.enum(KNOWLEDGE_FILE_REASONS);

export type KnowledgeFileReason = z.infer<typeof KnowledgeFileReason>;

const count = z.int().min(0);

export const KnowledgeFile = z.object({
  id: z.uuid(),
  name: z.string(),
  bytes: count,
  title: z.string(),
  /** The version of the product it describes, and the day of its edition; `null` when nobody said. */
  version: z.string().nullable(),
  edition: z.string().nullable(),
  status: z.enum(KNOWLEDGE_FILE_STATUSES),
  reason: KnowledgeFileReason.nullable(),
  /** Whether its pictures come along. */
  pictures: z.boolean(),
  /** The PDF says that its text must not be copied, and whether the person has confirmed the right to do so. */
  restricted: z.boolean(),
  copyConfirmed: z.boolean(),
  pages: count,
  /** Pages that are only a picture. */
  textless: count,
  tables: count,
  pictureCount: count,
  lost: z.array(KnowledgeLost),
  /** The address of the page that stands for the file, above its own ones. */
  page: KnowledgePageKey.nullable(),
});

export type KnowledgeFile = z.infer<typeof KnowledgeFile>;

/** Who used which files on what answers. It stays with the source, also when another state is in use. */
export const KnowledgeConfirmation = z.object({
  by: z.string().nullable(),
  at: IsoDateTime,
  answers: KnowledgeFilesAnswers,
  files: z.array(
    z.object({
      name: z.string(),
      version: z.string().nullable(),
      edition: z.string().nullable(),
      /** The PDF forbade the copy, and this person confirmed the right to it. */
      copyConfirmed: z.boolean(),
    }),
  ),
});

export type KnowledgeConfirmation = z.infer<typeof KnowledgeConfirmation>;

export const KnowledgeFilesResponse = z.object({
  /** The prepared state, when this person may look into it. */
  open: z
    .object({
      state: z.uuid(),
      changedAt: IsoDateTime,
      /** The state in use it is compared with. */
      live: z.uuid().nullable(),
      answers: KnowledgeFilesAnswers,
      files: z.array(KnowledgeFile),
      /** Files in use that are not among those read here: they fall away once this state is used. */
      fallingAway: z.array(z.string()),
      /** What would change against the state in use; `null` while a file is being read. */
      counts: z.object({ added: count, changed: count, same: count, gone: count }).nullable(),
    })
    .nullable(),
  /** The files of the state in use, which may stay without being sent again; `id` names one that is corrected. */
  inUse: z.array(
    KnowledgeFile.pick({
      ...{ name: true, title: true, version: true, edition: true, restricted: true },
    }).extend({ id: z.uuid().optional() }),
  ),
  /** The last confirmation. */
  confirmed: KnowledgeConfirmation.nullable(),
  limits: z.object({ files: count, bytes: count }),
});

export type KnowledgeFilesResponse = z.infer<typeof KnowledgeFilesResponse>;

/** Body of `openKnowledgeFiles`: what the person chose, before a byte is sent, with the answers for these very files and those that stay. */
export const OpenKnowledgeFilesRequest = KnowledgeFilesAnswers.extend({
  seen: KnowledgeSeenAnswers.optional(),
  /** Names of files in use that stay as they are. */
  stay: z.array(fileName).max(KNOWLEDGE_FILES_MAX).default([]),
  files: z
    .array(
      z.strictObject({
        name: fileName,
        bytes: z.int().positive(),
        title,
        version: version.nullable(),
        edition: edition.nullable(),
        pictures: z.boolean(),
      }),
    )
    .max(KNOWLEDGE_FILES_MAX),
}).refine(({ files, stay }) => {
  const names = [...stay, ...files.map(({ name }) => name)];
  return names.length > 0 && new Set(names).size === names.length;
}, "Expected at least one file, and each name once");

export type OpenKnowledgeFilesRequest = z.infer<typeof OpenKnowledgeFilesRequest>;

export const KnowledgeFileParams = z.strictObject({ id: z.uuid(), file: z.uuid() });

/** Body of `placeKnowledgeFile`: the file as the page has it now. */
export const PlaceKnowledgeFileRequest = z.strictObject({
  bytes: z.int().positive(),
  pictures: z.boolean(),
  /** For this file only: the licence or a contract allows a copy of its text although the PDF says otherwise. */
  copyConfirmed: z.boolean(),
  /** Whether the page showed the file as left out. `false` is refused for one that is: it was left out since, and nobody wants it after all. */
  leftOut: z.boolean().optional(),
});

export type PlaceKnowledgeFileRequest = z.infer<typeof PlaceKnowledgeFileRequest>;

const FileWords = z.strictObject({
  title,
  version: version.nullable(),
  edition: edition.nullable(),
});

/** Body of `changeKnowledgeFile`. A file that was left out comes back only by being sent again; one in use cannot be left out. */
export const ChangeKnowledgeFileRequest = FileWords.extend({
  leftOut: z.boolean(),
  /**
   * What the person saw before the change. Required for a file in use, which several people may correct: nobody writes over the words of another unseen. A prepared one without it (a page
   * of an earlier version) takes all three.
   */
  was: FileWords.optional(),
});

export type ChangeKnowledgeFileRequest = z.infer<typeof ChangeKnowledgeFileRequest>;
