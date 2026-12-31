import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { DemoLanguage } from "@c4visual/api-contract";
import type { Principal } from "../auth/permissions.ts";
import { cleanPicture } from "../pictures/clean.ts";
import type { CleanedPicture, PictureService } from "../pictures/service.ts";
import { translationsIn } from "./demo-texts.ts";
import type { DemoLog } from "./load-demo.ts";

// The pictures of the demo company's documents (ADR-0049 §6): files beside the demo layer, since git
// holds no pictures. A load brings them into the picture store.

/**
 * The pictures in `<dir>/pictures/*.png`, sorted by file name, as the store keeps them: cleaned like
 * an upload, by the hash of the cleaned content. A layer without that folder has none. Another `language` has its own, below its translations.
 *
 * @throws InvalidPicture for a file that is no picture (a broken install)
 */
export async function readDemoPictures(
  dir: string,
  language: DemoLanguage = "de",
): Promise<readonly CleanedPicture[]> {
  const folder = join(language === "de" ? resolve(dir) : translationsIn(dir, language), "pictures");
  const names = await readdir(folder).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const pictures: CleanedPicture[] = [];
  for (const name of names.filter((file) => file.endsWith(".png")).sort()) {
    const { type, width, height, bytes } = cleanPicture(await readFile(join(folder, name)));
    const hash = createHash("sha256").update(bytes).digest("hex");
    pictures.push({ hash, type, width, height, content: bytes });
  }
  return pictures;
}

/**
 * Stores the demo's pictures as the caller's uploads, all or none, before the load writes its first
 * commit: a full store refuses the load while nothing is written, and no text names a picture that is
 * not there. One an admin removed for good stays removed.
 *
 * @throws ApiProblem `picture_store_full`
 */
export async function storeDemoPictures(
  pictures: Pick<PictureService, "addCleaned">,
  principal: Pick<Principal, "userId">,
  demoPictures: readonly CleanedPicture[],
  log: DemoLog,
): Promise<void> {
  const byHash = new Map(demoPictures.map((picture) => [picture.hash, picture]));
  const refused = await pictures.addCleaned(principal, [...byHash.keys()], async (_tx, hash) =>
    byHash.get(hash),
  );
  log.info({ pictures: byHash.size, refused: refused.size }, "demo pictures");
}
