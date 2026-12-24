// Reads one imported spreadsheet in a worker thread for `ImportReader` and ends. Bundled as
// `dist/import-worker.mjs` (vite.config.ts, mode `import-worker`); from the sources it starts
// through import-worker-source.ts.

import { parentPort, workerData } from "node:worker_threads";
import { ImportError, readImportFile } from "@c4visual/import";
import type { ImportWorkerData, ImportWorkerReply } from "./import-reader.ts";

function replyTo({ file, limits }: ImportWorkerData): ImportWorkerReply {
  try {
    return { workbook: readImportFile(file, limits) };
  } catch (error) {
    if (!(error instanceof ImportError)) throw error;
    const { code, message, details } = error;
    return { refused: { code, message, details } };
  }
}

parentPort?.postMessage(replyTo(workerData as ImportWorkerData));
