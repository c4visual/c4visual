// Reads one imported spreadsheet or Word file in a worker thread for `ImportReader` and ends. Bundled
// as `dist/import-worker.mjs` (vite.config.ts, mode `import-worker`); from the sources it starts
// through import-worker-source.ts.

import { parentPort, workerData } from "node:worker_threads";
import { ImportError, readImportFile, WordFileError } from "@c4visual/import";
import type { ImportWorkerData, ImportWorkerReply } from "./import-reader.ts";
import { readWordWithCleanPictures } from "./word-reader.ts";

function replyTo(task: ImportWorkerData): ImportWorkerReply {
  try {
    return task.kind === "word"
      ? { word: readWordWithCleanPictures(task.data, task.limits) }
      : { workbook: readImportFile(task.file, task.limits) };
  } catch (error) {
    if (error instanceof ImportError) {
      const { code, message, details } = error;
      return { refused: { code, message, details } };
    }
    if (error instanceof WordFileError)
      return { refusedWord: { reason: error.reason, message: error.message } };
    throw error;
  }
}

const reply = replyTo(workerData as ImportWorkerData);
// The pictures move to the server's thread instead of being there twice.
const moved =
  "word" in reply ? reply.word.pictures.map(({ content }) => content.buffer as ArrayBuffer) : [];
parentPort?.postMessage(reply, moved);
