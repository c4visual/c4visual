import { getDocumentProxy, getResolvedPDFJS } from "unpdf";
import type { Annotation } from "./drawing";
import { withMissingPages } from "./repair";

/**
 * Why a PDF file is not read at all. `restricted`: it opens without a password and says that its text must not be copied; whoever has the right to do
 * it all the same can say so.
 */
export type PdfProblem = "type" | "damaged" | "encrypted" | "restricted" | "too-many-pages";

/** A refused PDF file. `message` is English developer text and never quotes the file. */
export class PdfRefused extends Error {
  readonly reason: PdfProblem;

  constructor(reason: PdfProblem, options?: ErrorOptions) {
    super(`the PDF file is refused: ${reason}`, options);
    this.name = "PdfRefused";
    this.reason = reason;
  }
}

/** Pictures with more pixels are left out before anything is unpacked. */
export const PDF_PICTURE_MAX_PIXELS = 50_000_000;

export type PdfDocument = Awaited<ReturnType<typeof getDocumentProxy>>;

/** An opened file with the numbers of the pages that it names and that are not in it. */
export interface OpenedPdf {
  readonly pdf: PdfDocument;
  readonly missing: ReadonlySet<number>;
}

/** The mark stands within the first bytes: some programs write a line of their own before it. */
function isPdf(file: Uint8Array): boolean {
  return Buffer.from(file.buffer, file.byteOffset, Math.min(file.length, 1024)).includes("%PDF-");
}

/**
 * Opens a PDF file from outside. The content decides what it is, not its name. **It is hostile: call this only in a process that can be
 * ended.** `file` belongs to the reader afterwards.
 *
 * @throws PdfRefused
 */
export async function openPdf(
  file: Uint8Array,
  options: {
    readonly pages: number;
    /** A person has confirmed for this file that its licence or a contract allows a copy of its text. */
    readonly copyAllowed: boolean;
  },
): Promise<PdfDocument> {
  if (!isPdf(file)) throw new PdfRefused("type");
  let pdf: PdfDocument;
  try {
    pdf = await getDocumentProxy(file, {
      maxImageSize: PDF_PICTURE_MAX_PIXELS,
      // Nothing is drawn here, so no font of the machine is needed, and nothing is ever fetched.
      ...{ useSystemFonts: false, disableFontFace: true, enableXfa: false },
      ...{ disableAutoFetch: true, disableStream: true, disableRange: true },
      // With it comes the name of a font: only that says whether an embedded one is bold.
      fontExtraProperties: true,
      // Pixels as they are, for pictures that go on as PNG.
      ...{ isOffscreenCanvasSupported: false, isImageDecoderSupported: false },
      // It names a picture it leaves out for its size in a warning only. `readPdf` counts these; none reaches the console.
      verbosity: 1,
    });
  } catch (error) {
    const isLocked = error instanceof Error && error.name === "PasswordException";
    throw new PdfRefused(isLocked ? "encrypted" : "damaged", { cause: error });
  }
  try {
    const { PermissionFlag } = await getResolvedPDFJS();
    const allowed = await pdf.getPermissions();
    // `null`: the file says nothing about it.
    if (!options.copyAllowed && allowed !== null && !allowed.has(PermissionFlag.COPY))
      throw new PdfRefused("restricted");
    if (pdf.numPages > options.pages) throw new PdfRefused("too-many-pages");
    if (pdf.numPages < 1) throw new PdfRefused("damaged");
    return pdf;
  } catch (error) {
    await pdf.loadingTask.destroy();
    throw error;
  }
}

/** Which object each page is; `null`: pdf.js names none, because it stands in the list of pages itself or was made up; `undefined`: it cannot be opened. */
async function objectsOf(pdf: PdfDocument): Promise<(number | null | undefined)[]> {
  const objects: (number | null | undefined)[] = [];
  for (let number = 1; number <= pdf.numPages; number++)
    objects.push(
      await pdf.getPage(number).then(
        ({ ref }) => ref?.num ?? null,
        () => undefined,
      ),
    );
  return objects;
}

/**
 * Opens a PDF file with all of its pages: one that is missing costs itself and not the others. pdf.js says nothing about the pages behind the first missing one, so
 * a file in which the missing ones cannot be told is refused.
 *
 * @throws PdfRefused
 */
export async function openWhole(
  file: Uint8Array,
  options: Parameters<typeof openPdf>[1],
): Promise<OpenedPdf> {
  let pdf = await openPdf(file, options);
  try {
    const first = await objectsOf(pdf);
    // An empty page is made up where none of them is there.
    const isMadeUp = first.length === 1 && first[0] === null;
    if (!first.includes(undefined) && !isMadeUp) return { pdf, missing: new Set() };
    const opened = new Set(first.filter((object) => typeof object === "number"));
    const repaired = withMissingPages(await pdf.getData(), opened);
    if (repaired === undefined) {
      if (!isMadeUp) throw new PdfRefused("damaged");
      return { pdf, missing: new Set() };
    }
    await pdf.loadingTask.destroy();
    pdf = await openPdf(repaired.file, options);
    const objects = await objectsOf(pdf);
    const missing = objects.flatMap((object, index) =>
      typeof object === "number" && repaired.missing.has(object) ? [index + 1] : [],
    );
    if (objects.includes(undefined) || missing.length === pdf.numPages)
      throw new PdfRefused("damaged");
    return { pdf, missing: new Set(missing) };
  } catch (error) {
    await pdf.loadingTask.destroy();
    throw error;
  }
}

/**
 * Gets the annotations of one page after the other. `page.getAnnotations()` collects the text below each link, highlight and underline as well: thousands of
 * links over a full page took more than 2 GB (#817). Asked by their kind, they come without it.
 */
export function annotationsOf(pdf: PdfDocument): (page: number) => Promise<readonly Annotation[]> {
  const others = new Set(Array.from({ length: pdf.numPages }, (_, index) => index));
  return async (page) => {
    others.delete(page - 1);
    try {
      // Of every kind, also of one that pdf.js has no number for. It answers `null` where the file has no usable catalog.
      const kinds = undefined as unknown as Set<number>;
      return ((await pdf.getAnnotationsByType(kinds, others)) ?? []) as readonly Annotation[];
    } finally {
      others.add(page - 1);
    }
  };
}
