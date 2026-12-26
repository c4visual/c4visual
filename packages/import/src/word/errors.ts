import type { InvalidWordFileReason } from "@c4visual/api-contract";

/** Why a Word file is refused: `too_large` for a file over the size limit, else what is wrong with it. */
export type WordFileProblem = InvalidWordFileReason | "too_large";

/** A refused Word file. `message` is English developer text. */
export class WordFileError extends Error {
  readonly reason: WordFileProblem;

  constructor(reason: WordFileProblem, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "WordFileError";
    this.reason = reason;
  }
}

export function damagedWord(message: string): WordFileError {
  return new WordFileError("damaged", message);
}
