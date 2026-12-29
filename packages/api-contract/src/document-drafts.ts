import { DOCUMENT_KINDS } from "@c4visual/model";
import { z } from "zod";
import { DocumentKeySchema } from "./documents";
import { DocumentTargetKeySchema, StepId } from "./edits";
import { PictureHash, UploadedPicture } from "./pictures";
import { UiLocale } from "./preferences";
import { CommitId, IsoDateTime, WritableRef } from "./primitives";
import { DocumentDraftBlock } from "./value-stream-reports";
import { InvalidWordFileReason, WordLost } from "./word-files";

// Drafts of documents made by the AI from uploaded files (#577): working data of one person, in PostgreSQL until the
// text is saved, the draft is discarded or its time is over. The AI saves nothing: the text opens in the editor.

export const DOCUMENT_DRAFT_LIMITS = {
  /** Files of one draft. */
  files: 5,
  /** PDF and picture files of one draft together: as base64 still a request every platform of the provider takes. */
  sentBytes: 20 * 1024 * 1024,
  /** Pictures sent, of Word files and picture files together, in their order. */
  pictures: 50,
  /** Bytes of one picture that is sent: the provider takes 10 MB as base64. */
  pictureBytes: 7 * 1024 * 1024,
  /** The longest side of a picture that is sent; with more than `manyPictures` files and pictures, `manySide`. */
  pictureSide: 8000,
  manyPictures: 20,
  manySide: 3000,
  /** Characters of the person's note. */
  note: 2000,
  /** Drafts one person has at a time. */
  open: 5,
  /** Of these, drafts that are being made; and those of all people, so that interviews are not held up. */
  running: 1,
  runningInAll: 3,
  /** Bytes of all drafts of an install. */
  totalBytes: 200 * 1024 * 1024,
  /** After this many hours at the latest everything of a draft is deleted. */
  hours: 24,
  /** Characters of a file's name. */
  fileName: 255,
} as const;

const DocumentDraftId = z.uuid();

export const DocumentDraftParams = z.strictObject({ id: DocumentDraftId });
export const DocumentDraftFileParams = z.strictObject({ id: DocumentDraftId, file: z.uuid() });
export const DocumentDraftPictureParams = z.strictObject({
  id: DocumentDraftId,
  hash: PictureHash,
});

/** What a draft is about: a document that is there and is revised, or the place a new one is written for. */
export const DocumentDraftSubject = z.union([
  z.strictObject({ document: DocumentKeySchema }),
  z
    .strictObject({
      kind: z.enum(DOCUMENT_KINDS),
      /** A process of a department, or a system, a module or an interface of the catalog. */
      target: DocumentTargetKeySchema,
      step: StepId.optional(),
    })
    .refine(
      (subject) => (subject.kind === "system_guide") !== subject.target.startsWith("process:"),
      {
        message: "A guide is about a system, every other kind about a process",
        path: ["kind"],
      },
    )
    .refine((subject) => subject.step === undefined || subject.target.startsWith("process:"), {
      message: "Only a process has steps",
      path: ["step"],
    }),
]);
export type DocumentDraftSubject = z.infer<typeof DocumentDraftSubject>;

/** Body of `createDocumentDraft`. Nothing is sent to the provider yet. */
export const CreateDocumentDraftRequest = z.strictObject({
  ref: WritableRef,
  subject: DocumentDraftSubject,
});
export type CreateDocumentDraftRequest = z.infer<typeof CreateDocumentDraftRequest>;

/** Body of `addDocumentDraftFile`. The name is shown and sent; what the file is, its content says. */
export const AddDocumentDraftFileRequest = z.strictObject({
  name: z
    .string()
    .min(1)
    .max(DOCUMENT_DRAFT_LIMITS.fileName)
    .regex(/^\P{Cc}+$/u, "Expected a file name"),
  data: z.base64().min(1),
});
export type AddDocumentDraftFileRequest = z.infer<typeof AddDocumentDraftFileRequest>;

/**
 * Why a file is not taken: `details.reason` of `invalid_draft_file`. Stable codes. Append only. `type`: neither Word,
 * PDF, PNG, JPEG nor WebP by its content; `pdf_encrypted`: protected, also one that only forbids printing;
 * `pdf_damaged`: cut off; `picture_*` as `INVALID_PICTURE_REASONS`. A Word file has its own reasons (`word`).
 */
export const INVALID_DRAFT_FILE_REASONS = [
  "type",
  "pdf_encrypted",
  "pdf_damaged",
  "picture_broken",
  "picture_animated",
  "picture_dimensions",
] as const;
export const InvalidDraftFileReason = z.enum(INVALID_DRAFT_FILE_REASONS);
export type InvalidDraftFileReason = z.infer<typeof InvalidDraftFileReason>;
export const InvalidDraftFileDetails = z.union([
  z.object({ reason: InvalidDraftFileReason }),
  z.object({ word: InvalidWordFileReason }),
]);
export type InvalidDraftFileDetails = z.infer<typeof InvalidDraftFileDetails>;

/**
 * `details` of `document_draft_full`: `files`, `sent_bytes` or `open` when this draft or this person has as much as one
 * may, `running` while another draft of this person is being made; `total` and `busy` when the drafts of the install do,
 * which passes by itself.
 */
export const DocumentDraftFullDetails = z.object({
  limit: z.enum(["files", "sent_bytes", "open", "total", "running", "busy"]),
  max: z.int().positive(),
});
export type DocumentDraftFullDetails = z.infer<typeof DocumentDraftFullDetails>;

/** A picture of an uploaded file that may go into the text. */
export const DocumentDraftPicture = UploadedPicture.extend({
  /** The person's choice of the last start; `true` before the first one. One that is not chosen is never sent. */
  chosen: z.boolean(),
});
export type DocumentDraftPicture = z.infer<typeof DocumentDraftPicture>;

/**
 * The pictures of a draft that the provider gets: of those that are `chosen`, in their order, as many as its limits and
 * those of one request take. The server sends by it and the page says by it which ones the AI does not see.
 */
export function draftPicturesSent(
  files: readonly {
    readonly type: (typeof DOCUMENT_DRAFT_FILE_TYPES)[number];
    readonly bytes: number;
    readonly pictures: readonly Pick<UploadedPicture, "hash" | "width" | "height" | "bytes">[];
  }[],
  chosen: (hash: string) => boolean,
  limits: Readonly<Record<"pictures" | "sentBytes", number>> = DOCUMENT_DRAFT_LIMITS,
): Set<string> {
  const pdfs = files.filter(({ type }) => type === "pdf");
  const { pictureBytes, pictureSide, manyPictures, manySide } = DOCUMENT_DRAFT_LIMITS;
  const pick = (side: number) => {
    let bytes = pdfs.reduce((sum, file) => sum + file.bytes, 0);
    const sent = new Set<string>();
    for (const picture of files.flatMap(({ pictures }) => pictures)) {
      const { hash } = picture;
      if (!chosen(hash) || sent.has(hash) || sent.size === limits.pictures) continue;
      if (picture.bytes > pictureBytes || Math.max(picture.width, picture.height) > side) continue;
      if (bytes + picture.bytes > limits.sentBytes) continue;
      bytes += picture.bytes;
      sent.add(hash);
    }
    return sent;
  };
  const sent = pick(pictureSide);
  // With many blocks in one request the provider takes smaller pictures only.
  return sent.size + pdfs.length > manyPictures ? pick(manySide) : sent;
}

export const DOCUMENT_DRAFT_FILE_TYPES = ["word", "pdf", "picture"] as const;

export const DocumentDraftFile = z.object({
  id: z.uuid(),
  name: z.string(),
  type: z.enum(DOCUMENT_DRAFT_FILE_TYPES),
  bytes: z.int().positive(),
  /** Of a Word file each once, of a picture file itself; none of a PDF, whose pictures cannot be taken out. */
  pictures: z.array(DocumentDraftPicture),
  /** What the Word file holds and the text that is sent does not. */
  lost: z.array(WordLost),
});
export type DocumentDraftFile = z.infer<typeof DocumentDraftFile>;

/**
 * Body of `startDocumentDraft`: from here on the files, the note, the document's text and the facts of the model go to
 * the provider. `confirmed`: the person has read what is sent and that nothing in it may not be shared. `files` and
 * `pictures` say what they read about, and `commit` in which version: when the draft holds other files by now, or no such
 * picture, or the ref has moved, so that another text or process would go out, the answer is `conflict` and nothing is
 * sent.
 */
export const StartDocumentDraftRequest = z.strictObject({
  commit: CommitId,
  /** All files of the draft, by their ids. */
  files: z.array(z.uuid()).max(DOCUMENT_DRAFT_LIMITS.files),
  note: z.string().max(DOCUMENT_DRAFT_LIMITS.note),
  /** The pictures that are sent and that the text may show. The others stay here. */
  pictures: z.array(PictureHash).max(2000),
  /** The language of a new text; a revision keeps the one it is written in. */
  locale: UiLocale,
  confirmed: z.literal(true),
});
export type StartDocumentDraftRequest = z.infer<typeof StartDocumentDraftRequest>;

/**
 * Why no draft came: `files_refused` (the provider could not read a file: protected, damaged or too long), `budget` (a
 * token limit, after the token count), `refusal`, `max_tokens` (the text would be too long), `invalid_response`,
 * `provider`, `disabled` (switched off meanwhile), `interrupted` (the server stopped meanwhile).
 */
export const DOCUMENT_DRAFT_FAILURES = [
  "files_refused",
  "budget",
  "refusal",
  "max_tokens",
  "invalid_response",
  "provider",
  "disabled",
  "interrupted",
] as const;
export const DocumentDraftFailure = z.object({
  reason: z.enum(DOCUMENT_DRAFT_FAILURES),
  /** With `budget`. */
  scope: DocumentDraftBlock.optional(),
});
export type DocumentDraftFailure = z.infer<typeof DocumentDraftFailure>;

/** A passage of a file or of the text that says something else than the model. */
export const DocumentDraftContradiction = z.object({
  /** Where it stands: a file's name, or empty for the text that is revised. */
  source: z.string(),
  says: z.string(),
  model: z.string(),
});
export type DocumentDraftContradiction = z.infer<typeof DocumentDraftContradiction>;

/** A passage that speaks to an AI instead of the people who do the work. A quotation of an untrusted file: text only. */
export const DocumentDraftPassage = z.object({
  /** Where it stands: a file's name, or empty for the text that is revised. */
  source: z.string(),
  says: z.string(),
});
export type DocumentDraftPassage = z.infer<typeof DocumentDraftPassage>;

export const DocumentDraftResult = z.object({
  /** A name for a new document; empty for a revision. */
  name: z.string(),
  /** Names its pictures as a document does, `picture:<hash>`; those of the files are here until the text is saved. */
  markdown: z.string(),
  contradictions: z.array(DocumentDraftContradiction),
  /** Those the AI found; left out when it named none, which does not say that there is none. */
  addressedToAi: z.array(DocumentDraftPassage).optional(),
  /** Chosen pictures the text does not show. */
  unplaced: z.array(PictureHash),
});
export type DocumentDraftResult = z.infer<typeof DocumentDraftResult>;

/** What a draft is of: one text (#577), or test cases of a process (#578). */
export const DOCUMENT_DRAFT_USES = ["document", "test_cases"] as const;

export const DOCUMENT_DRAFT_STATES = ["open", "running", "ready", "failed"] as const;

/** A draft as its list shows it. */
export const DocumentDraftSummary = z.object({
  id: DocumentDraftId,
  ref: WritableRef,
  subject: DocumentDraftSubject,
  state: z.enum(DOCUMENT_DRAFT_STATES),
  createdAt: IsoDateTime,
  /** From then on it is gone. */
  expiresAt: IsoDateTime,
});
export type DocumentDraftSummary = z.infer<typeof DocumentDraftSummary>;

export const DocumentDraft = DocumentDraftSummary.extend({
  /** The text the draft revises, as it was when it was made; `null` for a new document. */
  base: z.string().nullable(),
  files: z.array(DocumentDraftFile),
  note: z.string(),
  /** With `failed`: it can be started again. */
  failure: DocumentDraftFailure.nullable(),
  /** With `ready`. */
  result: DocumentDraftResult.nullable(),
});
export type DocumentDraft = z.infer<typeof DocumentDraft>;

/** Answer of `documentDrafts`: the caller's own, newest first, and whether a new one could start now. */
export const DocumentDraftsResponse = z.object({
  drafts: z.array(DocumentDraftSummary),
  /** The limit that refuses even the smallest draft; told without a request to the provider. */
  blocked: DocumentDraftBlock.nullable(),
  /** The largest Word file a draft takes. */
  maxWordBytes: z.int().positive(),
});
export type DocumentDraftsResponse = z.infer<typeof DocumentDraftsResponse>;

/** Body of `keepDraftPictures`: the pictures of the draft that the text to be saved names. */
export const KeepDraftPicturesRequest = z.strictObject({
  pictures: z.array(PictureHash).min(1).max(2000),
});
export type KeepDraftPicturesRequest = z.infer<typeof KeepDraftPicturesRequest>;

/**
 * Body of `markAiTexts` (#577, #578), sent before the texts are saved: these texts came from an AI draft. A text that is
 * never saved is marked for nothing.
 */
export const MarkAiTextsRequest = z.strictObject({
  texts: z
    .array(z.strictObject({ document: DocumentKeySchema, text: z.string().min(1) }))
    .min(1)
    .max(50),
});
export type MarkAiTextsRequest = z.infer<typeof MarkAiTextsRequest>;

/** `ai_budget_exhausted`'s details when a draft is started: the limit that refuses it. Nothing was sent. */
export const DocumentDraftBudgetDetails = z.object({ scope: DocumentDraftBlock });
export type DocumentDraftBudgetDetails = z.infer<typeof DocumentDraftBudgetDetails>;
