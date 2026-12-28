import { KNOWLEDGE_BATCH_LIMITS } from "@c4visual/api-contract";
import { cleanForeignText } from "@c4visual/markdown";
import { PdfRefused } from "../pdf/open";
import { readPdf } from "../pdf/read";
import { readSlides } from "../slides/read";
import { readChapters } from "../word/chapters";
import { wordPackage } from "../word/package";
import { openZip } from "../zip-pages/open";
import { readPages } from "../zip-pages/read";
import { openOffice, refuseCompound } from "./office";
import { count, type DocumentOptions, titleOf } from "./page";
import { DocumentRefused } from "./refused";

/** The parts of an Office file that are read as text. */
const XML_BYTES = 256 * 1024 * 1024;

const startsWith = (data: Uint8Array, signs: string) =>
  Buffer.from(data.buffer, data.byteOffset, Math.min(signs.length, data.byteLength)).equals(
    Buffer.from(signs, "latin1"),
  );

/**
 * Reads a PDF, Word or PowerPoint file or a zip of HTML and Markdown pages, told by its content and never by its name, hands out its pages one by one and
 * answers how many there are. Nothing in it is run, and no address in it is followed. The caller limits time and memory.
 *
 * @throws DocumentRefused
 */
export async function readDocument(data: Uint8Array, options: DocumentOptions): Promise<number> {
  refuseCompound(data);
  if (startsWith(data, "ITSF")) throw new DocumentRefused("old-help");
  if (!startsWith(data, "PK")) return pdf(data, options);
  const { files, unpackedBytes } = options.zip;
  const entries = openZip(data, files);
  const office = openOffice(data, { unpackedBytes, xmlBytes: XML_BYTES });
  if (office === undefined) return readPages(data, entries, options);
  if (office.kind === "word") return readChapters(wordPackage(office), options);
  if (office.kind === "slides") return readSlides(office, options);
  throw new DocumentRefused("type");
}

async function pdf(
  data: Uint8Array,
  { pages, copyAllowed, take, page }: DocumentOptions,
): Promise<number> {
  try {
    return await readPdf(data, {
      ...{ pages, copyAllowed, clean: cleanForeignText },
      ...(take === undefined ? {} : { take }),
      async page({ number, chapter, title, text, tables, lost }) {
        // No page of a book: a text like this is refused by the server, and with it the whole file.
        const isTooLong = Buffer.byteLength(text) > KNOWLEDGE_BATCH_LIMITS.text;
        const all = { ...lost };
        if (isTooLong) count(all, "unreadable-text");
        await page({
          ...{ number, kind: "page", below: chapter, tables, lost: all },
          title: titleOf(title, KNOWLEDGE_BATCH_LIMITS.title),
          text: isTooLong ? "" : text,
        });
      },
    });
  } catch (error) {
    if (!(error instanceof PdfRefused)) throw error;
    throw new DocumentRefused(error.reason, { cause: error });
  }
}
