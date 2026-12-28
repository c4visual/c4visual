import { createHash } from "node:crypto";
import type { InvalidDraftFileReason, PictureType } from "@c4visual/api-contract";
import { cleanPicture, InvalidPicture } from "../pictures/clean.ts";

// The files a person uploads for a draft (#577), told apart by their content, never by their name. A PDF goes to
// the provider as it is and is not read here: only what makes it useless for sure is found before anything is sent.

/** Why a file is refused: `details.reason` of `invalid_draft_file`. */
export class InvalidDraftFile extends Error {
  readonly reason: InvalidDraftFileReason;
  constructor(reason: InvalidDraftFileReason, message: string) {
    super(message);
    this.name = "InvalidDraftFile";
    this.reason = reason;
  }
}

export type DraftFileContent =
  /** A ZIP or an old Office file: the Word reader decides, with its own reasons. */
  | { readonly kind: "word" }
  | { readonly kind: "pdf" }
  | {
      readonly kind: "picture";
      readonly hash: string;
      readonly type: PictureType;
      readonly width: number;
      readonly height: number;
      readonly content: Buffer;
    };

const ZIP = Buffer.from("PK\u0003\u0004", "latin1");
/** The compound file of Word 97 to 2003, and of every encrypted Office file. */
const COMPOUND = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
/** Readers accept a header after some bytes and an end before some: the bounds of the PDF specification's notes. */
const PDF_HEADER_WITHIN = 1024;
const PDF_END_WITHIN = 2048;

/**
 * What `data` is, by its content; a picture without place, device and other details, as the picture store keeps it.
 *
 * @throws InvalidDraftFile for anything that is none of the kinds, and for a PDF that is protected or cut off
 */
export function draftFileContent(data: Uint8Array): DraftFileContent {
  const file = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (file.subarray(0, ZIP.length).equals(ZIP)) return { kind: "word" };
  if (file.subarray(0, COMPOUND.length).equals(COMPOUND)) return { kind: "word" };
  if (file.subarray(0, PDF_HEADER_WITHIN).includes("%PDF-")) {
    requireReadablePdf(file);
    return { kind: "pdf" };
  }
  try {
    const { type, width, height, bytes } = cleanPicture(file);
    const hash = createHash("sha256").update(bytes).digest("hex");
    return { kind: "picture", hash, type, width, height, content: bytes };
  } catch (error) {
    if (!(error instanceof InvalidPicture)) throw error;
    throw error.reason === "type"
      ? new InvalidDraftFile("type", "Neither Word, PDF, PNG, JPEG nor WebP by its content")
      : new InvalidDraftFile(`picture_${error.reason}`, error.message);
  }
}

function requireReadablePdf(file: Buffer): void {
  const end = file.subarray(Math.max(0, file.byteLength - PDF_END_WITHIN));
  if (!end.includes("%%EOF") || !end.includes("startxref"))
    throw new InvalidDraftFile("pdf_damaged", "The PDF ends too early");
  // The entry of a trailer, which is never compressed: a reference to an object, or a dictionary.
  if (/\/Encrypt\s*(?:\d+\s+\d+\s+R|<<)/.test(file.toString("latin1")))
    throw new InvalidDraftFile("pdf_encrypted", "The PDF is protected");
}
