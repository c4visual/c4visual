import { isPuzzle, refusesReaders, waitingTime } from "./bot-checks";
import type { WebAnswer, WebClient } from "./client";
import { NotFetched } from "./not-fetched";
import type { Pace } from "./pace";
import { isReservedByFile, isReservedByHeaders, isReservedByMeta } from "./reservations";
import { NO_ROBOTS, type Robots, readRobots } from "./robots";

// One site as a reader may see it (#662): what it forbids is asked first, and every page passes the same rules. What ends a run has a fixed code, for a message
// that names the zip as the other way; there is no override.

/**
 * Why nothing (more) is read from the site: `robots` forbids the start page, `robots-unreachable`: an error kept us from reading the rules; `reserved`: its
 * rights are reserved; `bot-check`; `too-slow`: it asks for longer pauses than a run can make; `unreachable`: errors in a row.
 */
export type SiteEnd =
  "robots" | "robots-unreachable" | "reserved" | "bot-check" | "too-slow" | "unreachable";

export class SiteClosed extends Error {
  readonly reason: SiteEnd;
  /** What the connection said, when that was the cause. */
  readonly failure: NotFetched["reason"] | undefined;
  constructor(reason: SiteEnd, failure?: NotFetched["reason"]) {
    super(reason);
    this.name = "SiteClosed";
    this.reason = reason;
    this.failure = failure;
  }
}

/** Why one page is left out, as the entrance of #660 names it. */
export type LeftOut = "forbidden" | "not-found" | "too-large" | "too-slow" | "type" | "unreadable";

export interface ReadPage {
  readonly text: string;
  readonly head: { readonly meta: Readonly<Record<string, readonly string[]>> };
}

export type PageAnswer<Page> =
  | { readonly page: Page; readonly address: string; readonly headers: ReadonlyMap<string, string> }
  | { readonly leftOut: LeftOut };

export interface SiteOptions<Page extends ReadPage> {
  readonly client: Pick<WebClient, "get">;
  readonly pace: Pace;
  /** Reads the HTML of a page in the process that is closed off; throws {@link PageUnread} when it cannot. */
  readonly read: (
    html: Buffer,
    about: { address: string; charset: string | undefined },
  ) => Promise<Page>;
  readonly signal: AbortSignal;
  /** The run goes on and has read pages before: the next one speaks for itself, not for the site. */
  readonly hasRead?: boolean;
}

export class PageUnread extends Error {
  readonly leftOut: LeftOut;
  constructor(leftOut: LeftOut) {
    super(leftOut);
    this.name = "PageUnread";
    this.leftOut = leftOut;
  }
}

/** A run has to hand something in every 5 minutes, so it cannot wait longer than this between two pages. */
export const LONGEST_PAUSE_MS = 4 * 60_000;
/** So many pages in a row that say no, or do not answer, and the run ends. */
const IN_A_ROW = 3;
const REST_AFTER_ERROR_MS = 10_000;
const PAGE_BYTES = 10 * 1024 * 1024;
const HTML = ["text/html", "application/xhtml+xml"];

export class Site<Page extends ReadPage> {
  readonly #options: SiteOptions<Page>;
  readonly #tdm: string | undefined;
  readonly robots: Robots;
  readonly origin: string;
  #refused = 0;
  #failed = 0;
  /** Whether the site has answered as sites do: a "no" before that is one to all. */
  #hasRead: boolean;

  private constructor(
    options: SiteOptions<Page>,
    origin: string,
    robots: Robots,
    tdm: string | undefined,
  ) {
    this.#options = options;
    this.origin = origin;
    this.robots = robots;
    this.#tdm = tdm;
    this.#hasRead = options.hasRead ?? false;
  }

  /**
   * Asks the site what it forbids, at each start of a run and whenever one goes on.
   *
   * @throws SiteClosed; with the failure `host` when the start is on none of the allowed hosts
   */
  static async open<Page extends ReadPage>(
    start: string,
    options: SiteOptions<Page>,
  ): Promise<Site<Page>> {
    const { origin, pathname, search } = new URL(start);
    const robots = await robotsOf(origin, options);
    if (robots.isReserved) throw new SiteClosed("reserved");
    if (!robots.allows(pathname + search)) throw new SiteClosed("robots");
    const pause = (robots.pauseSeconds ?? 0) * 1000;
    if (pause > LONGEST_PAUSE_MS) throw new SiteClosed("too-slow");
    options.pace.atLeast(pause);
    const tdm = await smallFile(`${origin}/.well-known/tdmrep.json`, options);
    if (tdm !== undefined && isReservedByFile(tdm, pathname + search))
      throw new SiteClosed("reserved");
    return new Site(options, origin, robots, tdm);
  }

  /**
   * Reads one page. `mayBe` says where a redirect may lead.
   *
   * @throws SiteClosed
   */
  async page(
    address: string,
    mayBe: (address: string) => boolean = () => true,
  ): Promise<PageAnswer<Page>> {
    const { client, signal, read } = this.#options;
    // Another host has rules of its own.
    if (new URL(address).origin !== this.origin || this.#isForbidden(address))
      return { leftOut: "forbidden" };
    let isBanned = false;
    const ask = () =>
      client.get(address, {
        bytes: PAGE_BYTES,
        types: HTML,
        signal,
        mayFollow: (to) => {
          if (new URL(to).origin !== this.origin) return false;
          isBanned = this.#isForbidden(to);
          return !isBanned && mayBe(to);
        },
      });
    let answer: WebAnswer;
    try {
      answer = await ask();
      // It only asks us to wait: that is done once, and then the page is asked for again.
      if (this.#isToWait(answer)) answer = await ask();
    } catch (error) {
      if (!(error instanceof NotFetched)) throw error;
      if (!isBanned) return this.#notFetched(error);
      if (!this.#hasRead) throw new SiteClosed("robots");
      return this.#answered({ leftOut: "forbidden" });
    }
    const said = this.#bySomebodysWill(answer);
    if (said !== undefined) return said;
    const { status, headers, body, charset } = answer;
    if (status === 404 || status === 410) return this.#answered({ leftOut: "not-found" });
    // Anything else that is no page: a mistake of the site today.
    if (status < 200 || status >= 300) return this.#failedOnce("unreadable");
    let page: Page;
    try {
      page = await read(body, { address: answer.address, charset });
    } catch (error) {
      if (!(error instanceof PageUnread)) throw error;
      return this.#answered({ leftOut: error.leftOut });
    }
    if (isPuzzle(body.toString("latin1"), page.text)) return this.#refusedOnce();
    if (isReservedByMeta(page.head.meta)) return this.#reserved();
    return this.#answered({ page, address: answer.address, headers });
  }

  #isForbidden(address: string): boolean {
    const { pathname, search } = new URL(address);
    const path = pathname + search;
    return (
      !this.robots.allows(path) || (this.#tdm !== undefined && isReservedByFile(this.#tdm, path))
    );
  }

  /** Whether the site is busy and names a time; the next request then waits so long. */
  #isToWait({ status, headers }: WebAnswer): boolean {
    const wait = status === 429 || status === 503 ? waitingTime(headers) : undefined;
    if (wait === undefined) return false;
    if (wait > LONGEST_PAUSE_MS) throw new SiteClosed("too-slow");
    this.#options.pace.rest(wait);
    return true;
  }

  /** What the site says to readers in the answer itself, beside its page. */
  #bySomebodysWill(answer: WebAnswer): PageAnswer<Page> | undefined {
    if (refusesReaders(answer)) return this.#refusedOnce();
    // A page that is not there is just that, whatever scripts the site puts into every page.
    const isMissing = answer.status === 404 || answer.status === 410;
    if (answer.status >= 400 && !isMissing && isPuzzle(answer.body.toString("latin1"), ""))
      return this.#refusedOnce();
    return isReservedByHeaders(answer.headers) ? this.#reserved() : undefined;
  }

  /** On the first page it speaks for the site, later for this page. */
  #reserved(): PageAnswer<Page> {
    if (!this.#hasRead) throw new SiteClosed("reserved");
    return this.#answered({ leftOut: "forbidden" });
  }

  #refusedOnce(): PageAnswer<Page> {
    this.#refused++;
    if (!this.#hasRead || this.#refused >= IN_A_ROW) throw new SiteClosed("bot-check");
    return { leftOut: "forbidden" };
  }

  #notFetched({ reason }: NotFetched): PageAnswer<Page> {
    if (reason === "type") return this.#answered({ leftOut: "type" });
    if (reason === "too-large") return this.#answered({ leftOut: "too-large" });
    // It leads to where this run does not go: the page is not here.
    if (["elsewhere", "host", "address", "redirects"].includes(reason))
      return this.#answered({ leftOut: "not-found" });
    return this.#failedOnce(reason === "too-slow" ? "too-slow" : "unreadable", reason);
  }

  #failedOnce(leftOut: LeftOut, failure?: NotFetched["reason"]): PageAnswer<Page> {
    this.#failed++;
    if (!this.#hasRead || this.#failed >= IN_A_ROW) throw new SiteClosed("unreachable", failure);
    this.#options.pace.rest(REST_AFTER_ERROR_MS * 2 ** (this.#failed - 1));
    return { leftOut };
  }

  #answered(answer: PageAnswer<Page>): PageAnswer<Page> {
    this.#hasRead = true;
    this.#refused = 0;
    this.#failed = 0;
    return answer;
  }
}

/** The rules of a site. No file is no rule; an error that keeps us from them means that nothing is read. */
async function robotsOf(
  origin: string,
  { client, signal }: Pick<SiteOptions<ReadPage>, "client" | "signal">,
): Promise<Robots> {
  let answer: WebAnswer;
  try {
    answer = await client.get(`${origin}/robots.txt`, { bytes: 1024 * 1024, signal });
  } catch (error) {
    if (!(error instanceof NotFetched)) throw error;
    throw new SiteClosed("robots-unreachable", error.reason);
  }
  const { status, body, type } = answer;
  if (refusesReaders(answer)) throw new SiteClosed("bot-check");
  if (status === 404 || status === 410) return NO_ROBOTS;
  if (type?.includes("html") && isPuzzle(body.toString("latin1"), ""))
    throw new SiteClosed("bot-check");
  if (status !== 200) throw new SiteClosed("robots-unreachable");
  return readRobots(body.toString("utf8"));
}

/** A file that need not be there. An error that keeps us from it counts as none: the page itself and `robots.txt` can say the same. */
async function smallFile(
  address: string,
  { client, signal }: Pick<SiteOptions<ReadPage>, "client" | "signal">,
): Promise<string | undefined> {
  try {
    const answer = await client.get(address, { bytes: 1024 * 1024, signal });
    return answer.status === 200 ? answer.body.toString("utf8") : undefined;
  } catch (error) {
    if (error instanceof NotFetched) return undefined;
    throw error;
  }
}
