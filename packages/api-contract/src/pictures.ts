import { z } from "zod";
import { IsoDateTime } from "./primitives";

// The pictures of texts (ADR-0049 §6): stored in PostgreSQL once per content, never in git, and
// named in a text by the SHA-256 of the stored content.

/** The picture types the store takes, told by a file's content, never by its name. No SVG. */
export const PICTURE_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

export const PictureType = z.enum(PICTURE_TYPES);

export type PictureType = z.infer<typeof PictureType>;

/** A picture's address: the SHA-256 of its stored content, as 64 lower-case hexadecimal digits. */
export const PictureHash = z.string().regex(/^[0-9a-f]{64}$/, "Expected a picture's hash");

export type PictureHash = z.infer<typeof PictureHash>;

export const PictureParams = z.strictObject({ hash: PictureHash });

/** Where a picture is served, on the app's own origin: the `src` of an `<img>`. */
export function pictureUrl(hash: string): string {
  return `/api/v1/pictures/${hash}`;
}

/** A picture a text names: where it is served, or why it cannot be shown. */
export const DocumentPicture = z.object({
  hash: PictureHash,
  state: z.enum(["stored", "removed", "missing"]),
  /** The rest is there for a stored one only. */
  url: z.string().optional(),
  type: PictureType.optional(),
  width: z.int().positive().optional(),
  height: z.int().positive().optional(),
});

export type DocumentPicture = z.infer<typeof DocumentPicture>;

/** The longest side and the most pixels of a picture: what a browser can still draw. */
export const PICTURE_MAX_SIDE = 16_384;
export const PICTURE_MAX_PIXELS = 100_000_000;

/** Days since its last upload before a picture no text names counts as unused. */
export const UNUSED_PICTURE_DAYS = 30;

/** Body of `uploadPicture`: the file's bytes. Its name is not sent, since it is not kept. */
export const PictureUpload = z.strictObject({ data: z.base64().min(1) });

export type PictureUpload = z.infer<typeof PictureUpload>;

/**
 * Answer of `uploadPicture`: the picture as it is stored, without the details that were removed.
 * `width` and `height` are those it is shown with, so after a photo's rotation.
 */
export const UploadedPicture = z.object({
  hash: PictureHash,
  type: PictureType,
  width: z.int().positive(),
  height: z.int().positive(),
  bytes: z.int().positive(),
});

export type UploadedPicture = z.infer<typeof UploadedPicture>;

/**
 * Why a file is refused: `type` (no PNG, JPEG or WebP by its content), `broken` (it cannot be
 * read to its end), `animated` (an animated WebP), `dimensions` (over `PICTURE_MAX_SIDE` or
 * `PICTURE_MAX_PIXELS`).
 */
export const INVALID_PICTURE_REASONS = ["type", "broken", "animated", "dimensions"] as const;

export const InvalidPictureDetails = z.object({ reason: z.enum(INVALID_PICTURE_REASONS) });

export type InvalidPictureDetails = z.infer<typeof InvalidPictureDetails>;

/** `details` of `payload_too_large` for a picture: the limit of one picture. */
export const PictureTooLargeDetails = z.object({ maxBytes: z.int().positive() });

export type PictureTooLargeDetails = z.infer<typeof PictureTooLargeDetails>;

/** `details` of `picture_store_full`: what the pictures of documents may take together. */
export const PictureStoreFullDetails = z.object({ maxTotalBytes: z.int().positive() });

export type PictureStoreFullDetails = z.infer<typeof PictureStoreFullDetails>;

/** The answer of `picture`: the picture's bytes, not JSON; `Content-Type` is its `PictureType`. */
export const PictureFile = z.custom<Uint8Array>(
  (value) => value instanceof Uint8Array,
  "Expected the picture's bytes",
);

export type PictureFile = z.infer<typeof PictureFile>;

/**
 * What `listPictures` lists: `unused` (no text names it in any current version and its last
 * upload is at least `UNUSED_PICTURE_DAYS` old), `all` stored ones, or `removed`.
 */
export const PICTURE_LISTS = ["unused", "all", "removed"] as const;

export const PictureListKind = z.enum(PICTURE_LISTS);

export type PictureListKind = z.infer<typeof PictureListKind>;

/**
 * What a picture was stored for: a document of the company, or a page of a knowledge source (ADR-0053). Each has a list, a total and a
 * removal of its own; without a word it is the documents'.
 */
export const PICTURE_PURPOSES = ["document", "knowledge"] as const;

export const PicturePurpose = z.enum(PICTURE_PURPOSES);

export type PicturePurpose = z.infer<typeof PicturePurpose>;

export const PicturePurposeQuery = z.strictObject({ purpose: PicturePurpose.optional() });

export type PicturePurposeQuery = z.infer<typeof PicturePurposeQuery>;

/** Where an admin looks at a picture of a list, whatever it was stored for. */
export function adminPictureUrl(hash: string): string {
  return `/api/v1/admin/pictures/${hash}`;
}

/** Pictures on one page of `listPictures`. */
export const PICTURE_PAGE_SIZE = 50;

/** Texts named per picture at most; `useCount` has the full number. */
export const PICTURE_USES_SHOWN = 5;

export const PicturesQuery = z.strictObject({
  list: PictureListKind,
  purpose: PicturePurpose.optional(),
  /** Counted from 1. */
  page: z
    .string()
    .regex(/^[1-9][0-9]{0,5}$/, "Expected a page number")
    .transform(Number)
    .or(z.int().min(1).max(999_999))
    .optional(),
});

export type PicturesQuery = z.infer<typeof PicturesQuery>;

/** One picture for an admin. */
export const AdminPicture = z.object({
  hash: PictureHash,
  type: PictureType,
  width: z.int().positive(),
  height: z.int().positive(),
  bytes: z.int().positive(),
  /** When it was last uploaded: the same content again counts as an upload. */
  uploadedAt: IsoDateTime,
  /** Display name of who uploaded it first; `null` when unknown or gone. */
  uploadedBy: z.string().nullable(),
  /**
   * The files that name it in a current version (`main`, a scenario, an open proposal, a snapshot,
   * the demo company), or the names of the knowledge sources that show it, sorted, at most `PICTURE_USES_SHOWN`; `useCount` counts all of them.
   */
  uses: z.array(z.string()).max(PICTURE_USES_SHOWN),
  useCount: z.int().min(0),
  /**
   * Set once the content was removed. `refused`: removed for good, so the same content is refused until
   * an admin allows it again.
   */
  removed: z.object({ at: IsoDateTime, refused: z.boolean() }).nullable(),
});

export type AdminPicture = z.infer<typeof AdminPicture>;

/** Answer of `listPictures`: one page of a list, newest first, and how full the store is. */
export const PicturesResponse = z.object({
  pictures: z.array(AdminPicture).max(PICTURE_PAGE_SIZE),
  /** Pictures in the whole list. */
  total: z.int().min(0),
  page: z.int().min(1),
  store: z.object({
    count: z.int().min(0),
    /** What the pictures of documents take together, and may take. */
    bytes: z.int().min(0),
    maxTotalBytes: z.int().positive(),
    maxPictureBytes: z.int().positive(),
    unused: z.object({ count: z.int().min(0), bytes: z.int().min(0) }),
  }),
});

export type PicturesResponse = z.infer<typeof PicturesResponse>;

/** Pictures one `removePictures` takes at most. */
export const REMOVE_PICTURES_MAX = PICTURE_PAGE_SIZE;

/**
 * Body of `removePictures`. `for-good` removes the content and refuses it from then on, whether
 * a text names it or not. `unused` tidies up: it removes only those that are still unused, and the
 * same content may be uploaded again.
 */
export const RemovePicturesRequest = z.strictObject({
  hashes: z.array(PictureHash).min(1).max(REMOVE_PICTURES_MAX),
  mode: z.enum(["for-good", "unused"]),
  purpose: PicturePurpose.optional(),
});

export type RemovePicturesRequest = z.infer<typeof RemovePicturesRequest>;

/** Answer of `removePictures`: what is gone, and what was left (used again, or not there). */
export const RemovePicturesResponse = z.object({
  removed: z.array(PictureHash),
  kept: z.array(PictureHash),
});

export type RemovePicturesResponse = z.infer<typeof RemovePicturesResponse>;

/** What a `picture` audit event did: removed for good, tidied up, or allowed again. */
export const PICTURE_ACTIONS = ["remove", "remove-unused", "allow"] as const;

export const PictureAction = z.enum(PICTURE_ACTIONS);

export type PictureAction = z.infer<typeof PictureAction>;

/** Query of `documentArchive`: the language of what the archive says about a missing picture. */
export const DocumentArchiveQuery = z.strictObject({ locale: z.enum(["de", "en"]).optional() });

export type DocumentArchiveQuery = z.infer<typeof DocumentArchiveQuery>;

/** The answer of `documentArchive`: a zip file, not JSON, sent as it is read. */
export const DocumentArchiveFile = z.custom<Uint8Array>(
  (value) => value instanceof Uint8Array,
  "Expected the archive's bytes",
);

export type DocumentArchiveFile = z.infer<typeof DocumentArchiveFile>;
