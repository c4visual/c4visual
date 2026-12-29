import {
  KNOWLEDGE_FILE_PAGES,
  KNOWLEDGE_FILE_PROBLEMS,
  type KnowledgeLost,
  type KnowledgePictureAnswer,
  type PdfBatch,
  PdfPage,
  PictureHash,
} from "@c4visual/api-contract";
import { z } from "zod";
import { NotRead } from "../reading/read-file";
import type { JobContext } from "./job";

/** What the process that reads a PDF file hands out, one after the other: foreign input, as the file is. */
const PdfPart = z.union([
  z.strictObject({ page: PdfPage }),
  /** A picture by a name of its own, which the text of the pages behind it uses. */
  z.strictObject({ picture: PictureHash, png: z.base64() }),
  z.strictObject({ total: z.int().min(1).max(KNOWLEDGE_FILE_PAGES) }),
  z.strictObject({ problem: z.enum(KNOWLEDGE_FILE_PROBLEMS) }),
]);
export type PdfPart = z.infer<typeof PdfPart>;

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
 * Takes the parts of one PDF file, sends its pictures, puts the addresses the server gave them into the pages and sends these in batches. `part` gets
 * each part in its order.
 */
export function pdfParts(context: JobContext): (value: unknown) => Promise<void> {
  const pictures = new Map<string, KnowledgePictureAnswer>();
  let pages: PdfPage[] = [];
  let bytes = 0;
  const flush = async () => {
    if (pages.length > 0) await context.batch({ pages } satisfies PdfBatch);
    pages = [];
    bytes = 0;
  };
  return async (value) => {
    const parsed = PdfPart.safeParse(value);
    if (!parsed.success) throw new NotRead("error");
    const part = parsed.data;
    if ("picture" in part) {
      pictures.set(part.picture, await context.picture(Buffer.from(part.png, "base64")));
    } else if ("page" in part) {
      const page = withAddresses(part.page, pictures);
      const size = Buffer.byteLength(page.text);
      if (pages.length === BATCH_PAGES || bytes + size > BATCH_BYTES) await flush();
      pages.push(page);
      bytes += size;
    } else {
      await flush();
      await context.batch(part satisfies PdfBatch);
    }
  };
}

/** A picture stands in a paragraph of its own. */
const PICTURE = /!\[\]\(picture:([0-9a-f]{64})\)/g;

function withAddresses(
  page: PdfPage,
  pictures: ReadonlyMap<string, KnowledgePictureAnswer>,
): PdfPage {
  const counts = new Map(page.lost.map(({ code, count }) => [code, count]));
  const text = page.text
    .replace(PICTURE, (_, name: string) => {
      const answer = pictures.get(name);
      if (answer !== undefined && "hash" in answer) return `![](picture:${answer.hash})`;
      const code = answer === undefined ? "picture-missing" : LOST[answer.lost];
      counts.set(code, (counts.get(code) ?? 0) + 1);
      return "";
    })
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return {
    ...page,
    text,
    lost: [...counts].map(([code, count]) => ({ code, count })),
  };
}
