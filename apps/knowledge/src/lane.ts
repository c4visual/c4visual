import { createHash } from "node:crypto";
import {
  KNOWLEDGE_TIMES,
  type KnowledgeJobOffer,
  type KnowledgeLane,
  type KnowledgePictureAnswer,
} from "@c4visual/api-contract";
import { fileJob } from "./jobs/file";
import type { JobContext } from "./jobs/job";
import { selfTest } from "./jobs/self-test";
import { readSite, type SiteTools, siteLook } from "./jobs/site";
import { errorName, type Log } from "./log";
import { NotRead } from "./reading/read-file";
import { type Held, Refused, type ServerClient, Unavailable } from "./server-client";

/** Pauses in milliseconds. */
export interface Pauses {
  /**
   * After the server refused the credential or the version: short enough that whoever has just set the one or updated the other sees it work.
   */
  readonly refused: number;
  /** After the first failure to reach the server; it doubles up to `longest`. */
  readonly first: number;
  readonly longest: number;
}

export const PAUSES: Pauses = { refused: 20_000, first: 1_000, longest: 15_000 };

export interface LaneOptions {
  readonly lane: KnowledgeLane;
  readonly client: Pick<
    ServerClient,
    "wait" | "renew" | "next" | "input" | "picture" | "batch" | "end"
  >;
  readonly log: Log;
  /** Ends the loop. */
  readonly signal: AbortSignal;
  /** What a job needs to read a site on the internet. */
  readonly site: SiteTools;
  /** Says within how many milliseconds the next sign of life comes (`health.ts`). */
  readonly alive: (withinMs: number) => void;
  readonly pauses?: Pauses;
  readonly renewMs?: number;
}

/** Room for a slow answer before a loop counts as standing still. */
const SLACK_MS = 90_000;

/** Asks for the jobs of one lane, one after another, until `signal`. Keeps nothing between two jobs. */
export async function runLane(options: LaneOptions): Promise<void> {
  const { lane, client, log, signal, alive } = options;
  const pauses = options.pauses ?? PAUSES;
  let pause = pauses.first;
  /** What was wrong last: the log says it once, not each time. */
  let trouble: string | null = null;

  const say = (what: string | null, write?: () => void) => {
    if (trouble !== what) write?.();
    if (what === null && trouble !== null) log.info({ lane }, "the server answers");
    trouble = what;
  };
  const rest = async (ms: number) => {
    alive(ms + SLACK_MS);
    await sleep(ms, signal);
  };

  while (!signal.aborted) {
    try {
      alive(KNOWLEDGE_TIMES.wait + SLACK_MS);
      const offer = await client.wait(lane, signal);
      say(null);
      pause = pauses.first;
      if (offer !== null) await runJob(offer, options);
    } catch (error) {
      if (signal.aborted) break;
      if (error instanceof Refused && error.refusal !== "closing" && error.refusal !== "busy") {
        // Different versions are normal while one of the two is updated after the other.
        const write = error.refusal === "version" ? log.warn : log.error;
        say(error.refusal, () => write({ lane, ...refusalDetails(error) }, adviceFor(error)));
        await rest(pauses.refused);
        continue;
      }
      say("unavailable", () =>
        log.warn({ lane, ...errorName(error) }, "the server is not available, trying again"),
      );
      await rest(pause);
      pause = Math.min(pause * 2, pauses.longest);
    }
  }
}

const refusalDetails = (error: Refused) => ({
  refused: error.refusal,
  ...(error.server === undefined ? {} : { serverVersion: error.server }),
});

/** What a person has to do about a refusal. */
function adviceFor(error: Refused): string {
  switch (error.refusal) {
    case "credential":
      return "the server refuses the credential: C4V_KNOWLEDGE_TOKEN must be set, and the same on both sides";
    case "not-set-up":
      return "the server has no credential: set C4V_KNOWLEDGE_TOKEN there, too";
    case "version":
      return "the server is of another version and gives no job until both are updated";
    default:
      return "the server refuses the request";
  }
}

/** Works on one job. Whatever goes wrong, the next one starts from nothing. */
async function runJob(offer: KnowledgeJobOffer, options: LaneOptions): Promise<void> {
  const { client, log, lane, alive } = options;
  const pauses = options.pauses ?? PAUSES;
  const held: Held = { id: offer.id, lease: offer.lease };
  const about = { lane, job: offer.id, kind: offer.job.kind };
  const lost = new AbortController();
  const signal = AbortSignal.any([options.signal, lost.signal]);

  /** Sends something until the server has taken or refused it: a server that is away for a while is no failure. */
  const send = async <T>(request: () => Promise<T>): Promise<T> => {
    for (let pause = pauses.first; ; pause = Math.min(pause * 2, pauses.longest)) {
      signal.throwIfAborted();
      try {
        const answer = await request();
        alive(KNOWLEDGE_TIMES.stall + SLACK_MS);
        return answer;
      } catch (error) {
        const again =
          error instanceof Unavailable ||
          (error instanceof Refused && ["closing", "busy", "version"].includes(error.refusal));
        if (!again) throw error;
        alive(pause + KNOWLEDGE_TIMES.stall);
        await sleep(pause, signal);
      }
    }
  };

  const renewing = (async () => {
    while (!signal.aborted) {
      await sleep(options.renewMs ?? KNOWLEDGE_TIMES.renew, signal);
      try {
        await client.renew(held, signal);
        // The server looks after the progress of the job; a file on a slow line may take longer than one step here.
        alive(KNOWLEDGE_TIMES.stall + SLACK_MS);
      } catch (error) {
        // Anything but this may pass; until then the job goes on.
        if (error instanceof Refused && error.refusal === "lease-lost") lost.abort();
      }
    }
  })().catch(() => {});

  log.info({ ...about, next: offer.next }, "job started");
  alive(KNOWLEDGE_TIMES.stall + SLACK_MS);
  try {
    const sent = new Map<string, KnowledgePictureAnswer>();
    let number = offer.next;
    const context: JobContext = {
      next: offer.next,
      signal,
      // Once: a file that broke off is not there a second time.
      input: () => client.input(held, signal),
      async picture(bytes) {
        const content = createHash("sha256").update(bytes).digest("hex");
        const known = sent.get(content);
        if (known !== undefined) return known;
        const answer = await send(() => client.picture(held, bytes, signal));
        sent.set(content, answer);
        return answer;
      },
      nextStep: () => send(() => client.next(held, signal)),
      async batch(batch) {
        await send(() => client.batch(held, number, batch, signal));
        number += 1;
      },
    };
    await work(offer, context, options.site);
    await send(() => client.end(held, { outcome: "done" }, signal));
    log.info(about, "job done");
  } catch (error) {
    if (options.signal.aborted) return;
    if (lost.signal.aborted || (error instanceof Refused && error.refusal === "lease-lost")) {
      log.warn(about, "the job is not ours any more, dropped");
      return;
    }
    const refused = error instanceof Refused;
    log.error(
      {
        ...about,
        ...(refused ? refusalDetails(error) : errorName(error)),
        ...(error instanceof NotRead ? { reason: error.reason } : {}),
      },
      error instanceof NotRead
        ? "the file was not read"
        : refused
          ? "the server did not take what the job sent"
          : "job failed",
    );
    const isInputGone = refused && error.refusal === "no-input";
    const reason =
      error instanceof NotRead
        ? error.reason
        : isInputGone || error instanceof Unavailable
          ? "file-needed-again"
          : refused
            ? "refused"
            : "error";
    // Without an answer the lease runs out, which says the same.
    await client.end(held, { outcome: "failed", reason }, signal).catch(() => {});
  } finally {
    lost.abort();
    await renewing;
  }
}

function work(offer: KnowledgeJobOffer, context: JobContext, site: SiteTools): Promise<void> {
  switch (offer.job.kind) {
    case "self-test":
      return selfTest(offer.job.parameters, context);
    case "file":
      return fileJob(offer.job.parameters, context);
    case "site-look":
      return siteLook(offer.job.parameters, context, site);
    case "site":
      return readSite(offer.job.parameters, context, site);
  }
}

/** Waits, or ends at once with `signal` (without an error: the caller looks at the signal). */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done);
  });
}
