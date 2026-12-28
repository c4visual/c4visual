import { createHash } from "node:crypto";
import { type FileJobParameters, KNOWLEDGE_FILE_PAGES } from "@c4visual/api-contract";
import { DocumentRefused, type LostCounts, readDocument } from "@c4visual/import/document";
import type { DocumentPart } from "../jobs/document";
import type { FileInput } from "./readers";

/** Hands out the pages of a file one by one, each picture before the first page that shows it. */
export async function readDocumentFile(
  file: FileInput,
  out: (part: DocumentPart) => Promise<void>,
  parameters: Extract<FileJobParameters, { readonly reader: "document" }>,
): Promise<void> {
  const { name, copyAllowed, pictures, pictureBytes, zip } = parameters;
  const sent = new Set<string>();
  const take = async (data: Uint8Array): Promise<string> => {
    const picture = createHash("sha256").update(data).digest("hex");
    if (!sent.has(picture)) await out({ picture, data: Buffer.from(data).toString("base64") });
    sent.add(picture);
    return picture;
  };
  try {
    const total = await readDocument(await file.whole(), {
      ...{ name, copyAllowed, pictureBytes, zip, pages: KNOWLEDGE_FILE_PAGES },
      ...(pictures ? { take } : {}),
      about: (lost) => out({ lost: listed(lost) }),
      page: ({ lost, ...page }) => out({ page: { ...page, lost: listed(lost) } }),
    });
    await out({ total });
  } catch (error) {
    if (!(error instanceof DocumentRefused)) throw error;
    await out({ problem: error.reason });
  }
}

const listed = (lost: LostCounts) =>
  (Object.entries(lost) as [keyof LostCounts, number][]).map(([code, count]) => ({ code, count }));
