import {
  type DocumentBatch,
  DocumentPageInput,
  KNOWLEDGE_FILE_PROBLEMS,
  KnowledgeLost,
  type KnowledgePictureAnswer,
  PictureHash,
} from "@c4visual/api-contract";
import { picturesOf, renamePictures } from "@c4visual/markdown";
import { z } from "zod";
import { NotRead } from "../reading/read-file";
import type { JobContext } from "./job";

/** What the process that reads a file hands out, one after the other: foreign input, as the file is. */
const DocumentPart = z.union([
  z.strictObject({ page: DocumentPageInput }),
  /** What is missing somewhere in the file, before its first page. */
  z.strictObject({ lost: z.array(KnowledgeLost).max(100) }),
  /** A picture by a name of its own, which the text of the pages behind it uses. */
  z.strictObject({ picture: PictureHash, data: z.base64() }),
  z.strictObject({ total: DocumentPageInput.options[0].shape.number }),
  z.strictObject({ problem: z.enum(KNOWLEDGE_FILE_PROBLEMS) }),
]);
export type DocumentPart = z.infer<typeof DocumentPart>;

/** Bytes of text in one batch; a page over it goes alone. */
const BATCH_BYTES = 1024 * 1024;
/** Pages in one batch. The server checks each text, so a batch stays small. */
const BATCH_PAGES = 50;

/** Why the server kept no picture, as the page says it. */
const LOST = {
  type: "picture-type",
  broken: "picture-unreadable",
  animated: "picture-animated",
  dimensions: "picture-too-large",
  refused: "picture-refused",
} as const satisfies Record<
  Extract<KnowledgePictureAnswer, { readonly lost: unknown }>["lost"],
  KnowledgeLost["code"]
>;

/**
 * Takes the parts of one file, sends its pictures, puts the addresses the server gave them into the pages and sends these in batches. `part` gets each part
 * in its order.
 */
export function documentParts(context: JobContext): (value: unknown) => Promise<void> {
  const pictures = new Map<string, KnowledgePictureAnswer>();
  let lost: KnowledgeLost[] = [];
  let pages: DocumentPageInput[] = [];
  let bytes = 0;
  const flush = async () => {
    if (pages.length > 0)
      await context.batch({
        pages,
        ...(lost.length > 0 ? { lost } : {}),
      } satisfies DocumentBatch);
    lost = [];
    pages = [];
    bytes = 0;
  };
  return async (value) => {
    const parsed = DocumentPart.safeParse(value);
    if (!parsed.success) throw new NotRead("error");
    const part = parsed.data;
    if ("picture" in part) {
      pictures.set(part.picture, await context.picture(Buffer.from(part.data, "base64")));
    } else if ("page" in part) {
      const page = withAddresses(part.page, pictures);
      const size = Buffer.byteLength(page.text);
      if (pages.length === BATCH_PAGES || bytes + size > BATCH_BYTES) await flush();
      pages.push(page);
      bytes += size;
    } else if ("lost" in part) lost = part.lost;
    else {
      await flush();
      await context.batch(part satisfies DocumentBatch);
    }
  };
}

function withAddresses(
  page: DocumentPageInput,
  pictures: ReadonlyMap<string, KnowledgePictureAnswer>,
): DocumentPageInput {
  const counts = new Map(page.lost.map(({ code, count }) => [code, count]));
  const addresses = new Map<string, string>();
  for (const name of picturesOf(page.text)) {
    const answer = pictures.get(name);
    if (answer !== undefined && "hash" in answer) addresses.set(name, answer.hash);
    else {
      const code = answer === undefined ? "picture-missing" : LOST[answer.lost];
      counts.set(code, (counts.get(code) ?? 0) + 1);
    }
  }
  return {
    ...page,
    text: renamePictures(page.text, (name) => addresses.get(name))
      .replace(/\n{3,}/g, "\n\n")
      .trim(),
    lost: [...counts].map(([code, count]) => ({ code, count })),
  };
}
