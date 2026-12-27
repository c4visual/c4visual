/**
 * Reads the chosen Word files into an import (#564), one after the other, because the server reads one at a time. The
 * import is opened with the first file, never earlier: a person's fourth one discards their oldest.
 */
import { ROUTES, WORD_IMPORT_LIMITS, type WordImportFileText } from "@c4visual/api-contract";
import { callApi } from "../../lib/api";
import { toBase64 } from "../upload/files";
import {
  isImportGone,
  isSessionEnded,
  readProblem,
  saveProblem,
  tooLarge,
  type WordImportProblem,
} from "./errors";
import { BUSY_RETRIES, discardImport, hasCode, type Wait } from "./requests";

export interface OpenImport {
  readonly id: string;
  /** The largest file the server takes, when it says so. */
  readonly maxFileBytes: number | undefined;
}

/** What is read, and what the table hears of it. Rows are named by their keys. */
export interface Reading {
  /** The rows still to be read, the next one first. */
  readonly queue: { current: string[] };
  /** The chosen files; one whose row was taken out of the table is not here. */
  readonly files: ReadonlyMap<string, File>;
  readonly open: { current: OpenImport | undefined };
  readonly signal: AbortSignal;
  readonly wait: Wait;
  readonly onOpened: (id: string) => void;
  readonly onReading: (row: string) => void;
  readonly onRead: (row: string, file: WordImportFileText) => void;
  readonly onFailed: (row: string, problem: WordImportProblem) => void;
  /** The import is gone: every file of it has to be read again, this one as well. */
  readonly onGone: (row: string) => void;
  /** It was stopped, or the session ended (`problem`): the row waits again until somebody goes on. */
  readonly onStopped: (row: string, problem?: WordImportProblem) => void;
}

/** Reads until nothing is left in the queue, the session ends or `signal` stops it; the rest stays in the queue. */
export async function readFiles(reading: Reading): Promise<void> {
  const { queue, files, open, signal } = reading;
  let startedOver = false;
  while (!signal.aborted) {
    const row = queue.current.shift();
    if (row === undefined) return;
    const file = files.get(row);
    if (file === undefined) continue;
    if (file.size === 0) {
      reading.onFailed(row, { key: "wordImport.errors.damaged" });
      continue;
    }
    reading.onReading(row);
    const wasOpen = open.current !== undefined;
    try {
      const { id, maxFileBytes } = await requireOpen(reading);
      // Before the browser loads all of it.
      if (maxFileBytes !== undefined && file.size > maxFileBytes) {
        reading.onFailed(row, tooLarge(maxFileBytes));
        continue;
      }
      const read = await readFile(id, file, reading);
      // Taken out of the table while it was read.
      if (!files.has(row)) {
        void callApi(ROUTES.removeWordImportFile, { params: { id, file: read.id } }).catch(
          () => {},
        );
      }
      reading.onRead(row, read);
    } catch (error) {
      if (signal.aborted || isSessionEnded(error)) {
        queue.current.unshift(row);
        reading.onStopped(row, signal.aborted ? undefined : saveProblem(error));
        return;
      }
      // Its time was over, or three newer ones took its place.
      if (isImportGone(error) && wasOpen && !startedOver) {
        startedOver = true;
        reading.onGone(row);
        continue;
      }
      reading.onFailed(row, readProblem(error));
    }
  }
}

async function requireOpen({ open, signal, wait, onOpened }: Reading): Promise<OpenImport> {
  if (open.current !== undefined) return open.current;
  // Not aborted with the page: the server would keep an import that nobody knows.
  const { id, maxFileBytes } = await callApi(ROUTES.createWordImport);
  if (signal.aborted) {
    void discardImport(id, wait);
    throw signal.reason;
  }
  open.current = { id, maxFileBytes };
  onOpened(id);
  return open.current;
}

async function readFile(
  id: string,
  file: File,
  { signal, wait }: Pick<Reading, "signal" | "wait">,
): Promise<WordImportFileText> {
  const data = toBase64(new Uint8Array(await file.arrayBuffer()));
  const name = file.name.replaceAll(/\p{Cc}/gu, " ").slice(-WORD_IMPORT_LIMITS.fileName);
  for (let attempt = 0; ; attempt++) {
    try {
      return await callApi(ROUTES.addWordImportFile, {
        params: { id },
        body: { name, data },
        signal,
      });
    } catch (error) {
      // Someone else's file is being read.
      if (!hasCode(error, "service_unavailable") || attempt >= BUSY_RETRIES) throw error;
      await wait(signal);
    }
  }
}
