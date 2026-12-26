import { createHash } from "node:crypto";
import type { WordLostKind } from "@c4visual/api-contract";
import { readWordFile, type WordReadLimits, type WordText } from "@c4visual/import";
import { cleanPicture, InvalidPicture, type InvalidPictureReason } from "../pictures/clean.ts";
import type { CleanWordPicture } from "./import-reader.ts";

const LOST: Readonly<Record<InvalidPictureReason, WordLostKind>> = {
  type: "picture_type",
  animated: "picture_type",
  broken: "picture_broken",
  dimensions: "picture_too_large",
};

/**
 * Reads a Word file with its pictures as the picture store keeps them: without place, device and other
 * details, named by the hash of what is left. The worker's part; the server calls `ImportReader.readWord`.
 */
export function readWordWithCleanPictures(
  data: Uint8Array,
  limits: WordReadLimits,
): WordText<CleanWordPicture> {
  return readWordFile(data, limits, (picture): CleanWordPicture | WordLostKind => {
    try {
      const { type, width, height, bytes } = cleanPicture(picture);
      const hash = createHash("sha256").update(bytes).digest("hex");
      // A copy of its own: a view into a shared buffer would take all of that along to the other thread.
      return {
        address: `picture:${hash}`,
        hash,
        type,
        width,
        height,
        content: new Uint8Array(bytes),
      };
    } catch (error) {
      if (error instanceof InvalidPicture) return LOST[error.reason];
      throw error;
    }
  });
}
