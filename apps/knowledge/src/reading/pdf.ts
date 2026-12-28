import {
  type FileJobParameters,
  KNOWLEDGE_BATCH_LIMITS,
  KNOWLEDGE_FILE_PAGES,
} from "@c4visual/api-contract";
import { PdfRefused, pictureName, readPdf } from "@c4visual/import/pdf";
import { cleanForeignText } from "@c4visual/markdown";
import type { PdfPart } from "../jobs/pdf";
import type { FileInput } from "./readers";

/** Hands out the pages of a PDF file one by one, each picture before the first page that shows it. */
export async function readPdfFile(
  file: FileInput,
  out: (part: PdfPart) => Promise<void>,
  { copyAllowed, pictures }: Extract<FileJobParameters, { readonly reader: "pdf" }>,
): Promise<void> {
  const sent = new Set<string>();
  const take = async (png: Uint8Array): Promise<string> => {
    const name = pictureName(png);
    if (!sent.has(name)) await out({ picture: name, png: Buffer.from(png).toString("base64") });
    sent.add(name);
    return name;
  };
  try {
    const total = await readPdf(await file.whole(), {
      ...{ pages: KNOWLEDGE_FILE_PAGES, copyAllowed, clean: cleanForeignText },
      ...(pictures ? { take } : {}),
      async page({ number, chapter, title, text, tables, lost }) {
        // No page of a book: a text like this is refused by the server, and with it the whole file.
        const isTooLong = Buffer.byteLength(text) > KNOWLEDGE_BATCH_LIMITS.text;
        const all = { ...lost, ...(isTooLong ? { "unreadable-text": 1 } : {}) };
        const codes = Object.entries(all) as [keyof typeof lost, number][];
        await out({
          page: {
            ...{ number, chapter, tables },
            title: titleOf(title),
            text: isTooLong ? "" : text,
            lost: codes.map(([code, count]) => ({ code, count })),
          },
        });
      },
    });
    await out({ total });
  } catch (error) {
    if (!(error instanceof PdfRefused)) throw error;
    await out({ problem: error.reason });
  }
}

/** A cut may leave half of a sign, so what remains is cleaned again. */
const titleOf = (title: string | null): string | null =>
  cleanForeignText((title ?? "").slice(0, KNOWLEDGE_BATCH_LIMITS.title).toWellFormed()).trim() ||
  null;
