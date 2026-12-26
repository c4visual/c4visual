import { posix } from "node:path";
import { getResources, type Locale } from "@c4visual/i18n";
import { picturesOf, replacePictures } from "@c4visual/model";
import { ApiProblem } from "../errors.ts";
import type { ModelService } from "../model/model-service.ts";
import type { PictureService } from "./service.ts";
import { ZIP_MAX_BYTES, type ZipFile, zip } from "./zip.ts";

// The documents of a version as one zip (ADR-0049 §6, #557): the texts are in git and the pictures
// are not, so this is how a company takes both out together.

/** The folder of the pictures, at the top of the archive: beside `catalog/` and `departments/`. */
const PICTURES = "pictures";
/** Names what the archive leaves out; only there when something is. */
const LEFT_OUT = "left-out.txt";

const EXTENSIONS = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as const;

export interface DocumentArchive {
  readonly fileName: string;
  readonly chunks: AsyncGenerator<Buffer, void>;
}

/**
 * The archive of the documents at `ref` (any ref or commit). Everything that can fail with an answer is
 * done before the first byte. The pictures come first and the texts after them, so a text never
 * links to a picture that was removed in between.
 *
 * @throws ApiProblem `ref_not_found`; `payload_too_large` over the 4 GB of a zip file
 */
export async function documentArchive(
  deps: {
    readonly models: Pick<
      ModelService,
      "resolve" | "readDocuments" | "documentTexts" | "committedAt"
    >;
    readonly pictures: Pick<PictureService, "describe" | "read">;
  },
  ref: string,
  locale: Locale,
): Promise<DocumentArchive> {
  const { models, pictures } = deps;
  const commit = await models.resolve(ref);
  if (commit === null) throw new ApiProblem("ref_not_found", `No ref or commit ${ref}`);
  // Names a push brought that no system can unpack safely, and of two that differ in letter case only the
  // second: Windows and macOS would keep one of them.
  const refused = new Set(
    (await models.readDocuments(commit))
      .filter(({ unreadable }) => unreadable === "name")
      .map(({ path }) => path),
  );
  const hashes = new Set<string>();
  let bytes = 0;
  for await (const { path, text } of models.documentTexts(commit)) {
    if (text === null || refused.has(path)) continue;
    bytes += Buffer.byteLength(text);
    for (const hash of picturesOf(text)) hashes.add(hash);
  }
  const known = await pictures.describe([...hashes]);
  for (const picture of known.values()) if (!picture.removed) bytes += picture.bytes;
  if (bytes > ZIP_MAX_BYTES * 0.95)
    throw new ApiProblem("payload_too_large", "The documents do not fit into one zip file");

  const files = async function* (): AsyncGenerator<ZipFile> {
    /** Where each picture of the archive lies; one that is not in it has no entry. */
    const places = new Map<string, string>();
    const removed = new Set<string>();
    for (const hash of [...hashes].sort()) {
      const picture = await pictures.read(hash);
      if (picture.state === "stored") {
        const path = `${PICTURES}/${hash}.${EXTENSIONS[picture.type]}`;
        places.set(hash, path);
        yield { path, content: picture.content, compress: false };
      } else if (picture.state === "removed") removed.add(hash);
    }
    const texts = getResources(locale, "ui").documentArchive;
    const leftOut: string[] = [];
    for await (const { path, text } of models.documentTexts(commit)) {
      if (text === null || refused.has(path)) {
        leftOut.push(path);
        continue;
      }
      const written = replacePictures(text, ({ hash, alt, title }) => {
        const place = places.get(hash);
        if (place !== undefined)
          return `![${alt}](${posix.relative(posix.dirname(path), place)}${title})`;
        const what = removed.has(hash) ? texts.pictureRemoved : texts.pictureMissing;
        return alt.trim() === "" ? `*[${what}]*` : `*[${what}: ${alt}]*`;
      });
      yield { path, content: Buffer.from(written, "utf8"), compress: true };
    }
    if (leftOut.length > 0) {
      const content = [texts.leftOut, "", ...leftOut, ""].join("\n");
      yield { path: LEFT_OUT, content: Buffer.from(content, "utf8"), compress: true };
    }
  };
  const name = ref.replaceAll(/[^A-Za-z0-9._-]+/g, "-");
  return {
    fileName: `c4visual-documents-${name}.zip`,
    chunks: zip(files(), await models.committedAt(commit)),
  };
}
