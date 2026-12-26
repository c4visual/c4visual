// A stand-in for src/write/import-worker.ts in test/import-reader.test.ts. The file's name says what
// it does:
//   echo      answers an empty CSV workbook
//   busy      computes for 300 ms, then answers
//   endless   never ends
//   allocate  keeps allocating until the worker's heap limit ends it
//   throw     throws an error that is no refusal
//   exit      ends the worker with exit code 3
// Imports only types and Node built-ins, so it runs without the resolve hooks.

import { parentPort, workerData } from "node:worker_threads";
import type { ImportWorkerData, ImportWorkerReply } from "../../src/write/import-reader.ts";

const task = workerData as ImportWorkerData;
// A Word file carries no name into the worker: its bytes say what to do.
const name = task.kind === "word" ? new TextDecoder().decode(task.data) : task.file.name;

function computeFor(milliseconds: number): void {
  const until = performance.now() + milliseconds;
  while (performance.now() < until);
}

switch (name) {
  case "busy":
    computeFor(300);
    break;
  case "endless":
    computeFor(Number.POSITIVE_INFINITY);
    break;
  case "allocate": {
    // About 8 MB per array, every one kept.
    const kept: number[][] = [];
    for (;;) kept.push(new Array<number>(1 << 20).fill(kept.length));
  }
  case "throw":
    throw new Error("the reader failed");
  case "exit":
    process.exit(3);
}

if (task.kind === "word") {
  parentPort?.postMessage({
    word: { markdown: `${name}\n`, pictures: [], lost: [] },
  } satisfies ImportWorkerReply);
} else {
  parentPort?.postMessage({
    workbook: {
      format: "csv",
      delimiter: ";",
      encoding: "utf-8",
      sheets: [{ name, rows: [], overLimit: false }],
    },
  } satisfies ImportWorkerReply);
}
