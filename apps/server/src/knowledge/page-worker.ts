// Checks pages from outside in a worker thread for `PageChecker`, one after the other. Bundled as
// `dist/page-worker.mjs` (vite.config.ts, mode `page-worker`); from the sources it starts through page-worker-source.ts.

import { parentPort } from "node:worker_threads";
import { checkPage, type PageTexts } from "./check-page.ts";

parentPort?.on("message", (page: PageTexts) => parentPort?.postMessage(checkPage(page)));
// Loaded: from now on a page's time counts.
parentPort?.postMessage("ready");
