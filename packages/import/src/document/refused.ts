import type { KnowledgeFileProblem } from "@c4visual/api-contract";

/** Why nothing of a file is read. */
export type DocumentProblem = KnowledgeFileProblem;

export class DocumentRefused extends Error {
  override readonly name = "DocumentRefused";
  readonly reason: DocumentProblem;

  constructor(reason: DocumentProblem, options?: ErrorOptions) {
    super(`The file is not read: ${reason}`, options);
    this.reason = reason;
  }
}
