/**
 * Sends the files of a Word import as proposals (#564), in as many requests as the server needs. After an answer that was
 * lost it asks what became of the files. It never concludes that from an import that is gone (#621).
 */
import {
  ROUTES,
  type SaveWordImportRequest,
  type SaveWordImportResponse,
} from "@c4visual/api-contract";
import { callApi } from "../../lib/api";
import { isAnswerLost, isImportGone } from "./errors";
import { BUSY_RETRIES, hasCode, type ImportState, importState, type Wait } from "./requests";

export interface Saving {
  readonly id: string;
  readonly request: SaveWordImportRequest;
  readonly signal: AbortSignal;
  readonly wait: Wait;
  /** One request was answered; `left`: the files that are still to be sent. */
  readonly onAnswer: (answer: SaveWordImportResponse, left: number) => void;
  /** The import, or a file of it, is not there any more: this is what the server knows. */
  readonly onCompared: (state: ImportState) => void;
}

/**
 * Sends until every file is answered, or is not in the import any more.
 *
 * @throws ApiRequestError what stops it; what was not answered is still to be sent
 */
export async function saveFiles({ id, request, signal, wait, ...on }: Saving): Promise<void> {
  let left = request.files;
  let held = 0;
  let wasLost = false;
  let compared = false;
  while (left.length > 0) {
    let answer: SaveWordImportResponse;
    try {
      answer = await callApi(ROUTES.saveWordImport, {
        params: { id },
        body: { ...request, files: left },
        signal,
      });
    } catch (error) {
      if (signal.aborted) throw error;
      // The server still works on a request whose answer was lost.
      if (hasCode(error, "conflict") && held < BUSY_RETRIES) {
        held += 1;
        await wait(signal);
        continue;
      }
      // Sent again, the server answers once it is done with the first one: what it proposed is not in the import then.
      if (isAnswerLost(error) && !wasLost) {
        wasLost = true;
        continue;
      }
      if (!isImportGone(error) || compared) throw error;
      compared = true;
      const state = await importState(id, signal);
      on.onCompared(state);
      left = left.filter(({ file }) => state.files.has(file));
      continue;
    }
    wasLost = false;
    held = 0;
    const waiting = new Set(answer.waiting);
    // Each request gets at least one step done; one that does not would never end.
    const isStuck = waiting.size >= left.length;
    left = left.filter(({ file }) => waiting.has(file));
    on.onAnswer(answer, left.length);
    if (isStuck) throw new Error("the import does not get on");
  }
}
