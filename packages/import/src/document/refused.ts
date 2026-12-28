/**
 * Why a file is not read at all. `restricted`: a PDF that says its text must not be copied, until a person has confirmed the right to it. `old-*`: a format
 * of an older program, which has to save it anew. `too-many-files`, `unpacked-too-large`: a zip with more in it than allowed, and what takes more room. `unsafe-zip`: a way out of its folder, a
 * link, or a zip in the zip. `zip-without-pages`: no HTML or Markdown in it. `empty`: nothing in it can be read.
 */
export type DocumentProblem =
  | "type"
  | "damaged"
  | "encrypted"
  | "restricted"
  | "too-many-pages"
  | "too-many-files"
  | "macros"
  | "old-word"
  | "old-slides"
  | "old-help"
  | "unpacked-too-large"
  | "unsafe-zip"
  | "zip-without-pages"
  | "empty";

export class DocumentRefused extends Error {
  override readonly name = "DocumentRefused";
  readonly reason: DocumentProblem;

  constructor(reason: DocumentProblem, options?: ErrorOptions) {
    super(`The file is not read: ${reason}`, options);
    this.reason = reason;
  }
}
