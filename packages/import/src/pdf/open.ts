import { getDocumentProxy, getResolvedPDFJS } from "unpdf";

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

type PdfDocument = Awaited<ReturnType<typeof getDocumentProxy>>;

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
