// The knowledge container (ADR-0053 §3): asks the server for jobs, works on one of each lane at a time and hands back
// what it read. It opens no port and holds nothing but the credential for these requests.
import { KNOWLEDGE_LANES } from "@c4visual/api-contract";
import { ConfigError, loadConfig } from "./config";
import { HEARTBEAT_MS, Pulse, writeHeartbeat } from "./heartbeat";
import type { SiteTools } from "./jobs/site";
import { PAUSES, runLane } from "./lane";
import { createLog } from "./log";
import { hasMemory, Room, runTexts } from "./meaning/loop";
import { Model } from "./meaning/model";
import { readHtmlPage } from "./reading/html-page";
import { ServerClient } from "./server-client";
import { webAccess } from "./web/access";
import type { Connect } from "./web/connection";

function readConfig() {
  try {
    return loadConfig(process.env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    process.stderr.write(`${error.message}\nGuide: docs/operate/knowledge-container.md\n`);
    return process.exit(1);
  }
}

/**
 * Runs until a signal stops it. `wiki` is for the start file of the end-to-end test alone (`test/e2e/start.ts`), which stands in for a site on the
 * internet: it is handed over in code, and no variable, setting or argument of the program leads to it.
 */
export async function runContainer(wiki?: {
  readonly connect: Connect;
  readonly pauseMs: number;
}): Promise<never> {
  // A process that reads a file could open the debugger of this one with a signal and ask it for the credential.
  if (!process.execArgv.includes("--disable-sigusr1")) {
    process.stderr.write("Start this program with: node --disable-sigusr1 knowledge.mjs\n");
    process.exit(1);
  }

  const config = readConfig();
  const log = createLog((line) => process.stdout.write(line));
  const stop = new AbortController();
  const pulse = new Pulse();

  log.info({ version: config.version, server: config.serverUrl }, "knowledge container started");
  if (config.token === null) {
    // It goes on and asks without one, so that the server can tell the admin about it, too.
    log.error({}, "C4V_KNOWLEDGE_TOKEN is missing: set the same value here and on the server");
  }

  const beat = () =>
    writeHeartbeat({
      at: Date.now(),
      problem: config.token === null ? "C4V_KNOWLEDGE_TOKEN is missing" : pulse.problem(),
    });
  beat();
  setInterval(beat, HEARTBEAT_MS).unref();

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      log.info({ signal }, "shutting down");
      stop.abort();
    });
  }

  const client = new ServerClient(config);
  const site = {
    web: webAccess(config, wiki?.connect, wiki?.pauseMs),
    read: (html, about, signal) => readHtmlPage(html, about, signal),
  } satisfies SiteTools;
  const model = new Model();
  const room = new Room(model);
  const isEnough = hasMemory();
  if (!isEnough)
    log.info(
      {},
      "too little memory for the search model (1.5 GB at least): the search goes by words",
    );
  await Promise.all([
    runTexts({
      client,
      model,
      room,
      hasMemory: isEnough,
      log,
      signal: stop.signal,
      alive: (ms) => pulse.alive("texts", ms),
      pauses: PAUSES,
    }),
    ...KNOWLEDGE_LANES.map((lane) =>
      runLane({
        lane,
        client,
        log,
        site,
        alone: room.alone,
        signal: stop.signal,
        alive: (ms) => pulse.alive(lane, ms),
      }),
    ),
  ]);
  await model.end();
  // Everything is sent or given up; an idle connection must not hold the process.
  process.exit(0);
}
