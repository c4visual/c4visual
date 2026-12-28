import { createHash } from "node:crypto";
import {
  isPageOfSite,
  KNOWLEDGE_BATCH_LIMITS,
  KnowledgePageInput,
  type KnowledgeSiteLooked,
  type KnowledgeSiteParameters,
  type KnowledgeUnread,
  SITE_BATCH_LIMITS,
  type SiteBatch,
  type SiteJobParameters,
  SiteNext,
} from "@c4visual/api-contract";
import type { HtmlAbout, SitePage } from "../reading/html-page";
import { Refused } from "../server-client";
import type { WebAccess } from "../web/access";
import { NotFetched } from "../web/not-fetched";
import { type PageAnswer, PageUnread, Site, SiteClosed } from "../web/site";
import { addressesOnMaps } from "../web/site-map";
import type { JobContext } from "./job";

// A site on the internet (#662): a look before the start, and the reading page by page. The server holds the list and says what is next; what a site forbids says
// `Site`. Nothing is kept here that a restart would miss.

export interface SiteTools {
  /** The way to the site that `start` belongs to. */
  readonly web: (start: string) => WebAccess;
  /** Reads a page in the process that is closed off. */
  readonly read: (html: Buffer, about: HtmlAbout, signal: AbortSignal) => Promise<SitePage>;
  readonly now?: () => number;
}

/** What has been read goes to the server this often at the latest; it takes a job back that hands nothing in. */
const LONGEST_MS = 60_000;
/** Bytes of a batch as JSON, below what the server takes. */
const BATCH_BYTES = 3 * 1024 * 1024;
/** A person waits for the look, and the server does not wait longer than 10 minutes: no map is asked for after this. */
const LOOK_MS = 3 * 60_000;
/** The same for the pictures of one page. */
const PICTURES_MS = 5 * 60_000;

type Unread = KnowledgeUnread["code"];
type Found = SiteBatch["pages"][number];

/** Asks one page and what the site says about reading it. */
export async function siteLook(
  { start }: KnowledgeSiteParameters,
  context: JobContext,
  tools: SiteTools,
): Promise<void> {
  const now = tools.now ?? (() => performance.now());
  const until = now() + LOOK_MS;
  try {
    const site = await openSite({ start, hasRead: false }, context, tools);
    // As the reading will follow it: another folder would bring nothing.
    const answer = await site.page(start, (to) => isPageOfSite(start, to));
    if ("leftOut" in answer) return await context.batch({ closed: "no-page" });
    const { page } = answer;
    const mapped = new Set<string>();
    // Nothing is said of a map that was not read to its end.
    let isWhole = true;
    const maps = now() < until ? addressesOnMaps(site, isOf(start)) : [[]];
    for await (const addresses of maps) {
      for (const address of addresses) mapped.add(withoutPlace(address));
      isWhole = now() < until;
      if (!isWhole) break;
    }
    const own = page.leadsTo.filter((address) => address.startsWith(`${site.origin}/`));
    const plain = own.filter(
      (address) => address !== answer.address && isPageOfSite(start, address),
    );
    const isMapped = mapped.size > 1;
    await context.batch({
      title: page.title,
      pages: isMapped && isWhole ? mapped.size : null,
      onlyQueries:
        !isMapped &&
        plain.length <= 1 &&
        own.filter((address) => address.includes("?")).length >= 3,
      licences: page.head.licences.filter(
        (address) => address.length <= KNOWLEDGE_BATCH_LIMITS.reference,
      ),
      pause: Math.min(3600, Math.max(1, site.robots.pauseSeconds ?? 1)),
      reservations: site.hasAskedReservations,
    } satisfies KnowledgeSiteLooked);
  } catch (error) {
    await context.batch(closedBy(error));
  }
}

/** Reads what the server lists until nothing is left, or the site closes. */
export async function readSite(
  parameters: SiteJobParameters,
  context: JobContext,
  tools: SiteTools,
): Promise<void> {
  const { start, pictures, hasRead } = parameters;
  const now = tools.now ?? (() => performance.now());
  const step = new Step(context, start, now);
  /** Pages that did not work this time. Should the site close, they stay on the list for the next run. */
  const again = new Map<string, Unread>();
  /** The site has answered since: it is these pages, not the site. */
  const giveUp = async () => {
    for (const [listed, code] of again) await step.leaveOut(listed, code);
    again.clear();
  };
  try {
    const site = await openSite({ start, hasRead }, context, tools);
    const shown = pictures ? new Pictures(site, context, step, now) : undefined;
    let isFirst = !hasRead;
    for (;;) {
      const { addresses } = SiteNext.parse(await context.nextStep());
      if (addresses.length === 0) return;
      const fresh = addresses.filter((address) => !again.has(address));
      // Only they are left, and they are not asked for a third time.
      if (fresh.length === 0) await giveUp();
      for (const listed of fresh) {
        const answer = await site.page(listed, isOf(start));
        if ("leftOut" in answer && answer.again) {
          again.set(listed, answer.leftOut);
          continue;
        }
        await giveUp();
        // Before the first page is stored: with it the server knows that the map is on the list, and nobody asks for it again.
        if (isFirst) {
          if ("page" in answer) step.find(answer.page.leadsTo);
          for await (const found of addressesOnMaps(site, isOf(start))) {
            step.find(found);
            await step.send();
            await step.tell();
          }
          isFirst = false;
        }
        if ("leftOut" in answer) {
          await step.leaveOut(listed, answer.leftOut);
          continue;
        }
        await step.add(listed, await complete(answer, listed));
      }
      await step.send();
    }

    async function complete(
      answer: Extract<PageAnswer<KeptPage>, { page: unknown }>,
      listed: string,
    ) {
      const { page, html, charset } = answer.page;
      step.find(page.leadsTo);
      if (shown === undefined || page.pictures.length === 0)
        return toInput(answer.address, page, []);
      const there = await shown.bring(page.pictures);
      if (Object.keys(there.hashes).length === 0) return toInput(answer.address, page, there.lost);
      // Read once more, now that it is known which pictures there are.
      const about = { address: answer.address, charset, start, pictures: there.hashes };
      try {
        return toInput(answer.address, await tools.read(html, about, context.signal), there.lost);
      } catch (error) {
        if (!(error instanceof PageUnread)) throw error;
        return { leftOut: error.leftOut, listed };
      }
    }
  } catch (error) {
    if (!(error instanceof SiteClosed)) throw error;
    await step.close(closedBy(error));
  }
}

/** A page with the bytes it came in, for a second reading with its pictures. */
interface KeptPage {
  readonly text: string;
  readonly head: SitePage["head"];
  readonly page: SitePage;
  readonly html: Buffer;
  readonly charset: string | null;
}

/** The site for a run; for the look its first page stands for the whole of it. */
async function openSite(
  { start, hasRead }: { readonly start: string; readonly hasRead: boolean },
  { signal }: JobContext,
  { web, read }: SiteTools,
) {
  const { client, pace } = web(start);
  return Site.open<KeptPage & SitePage>(start, {
    ...{ client, pace, signal, hasRead },
    async read(html, about) {
      const charset = about.charset ?? null;
      const page = await read(
        html,
        { address: about.address, charset, start, pictures: {} },
        signal,
      );
      return { ...page, page, html, charset };
    },
  });
}

function closedBy(error: unknown): NonNullable<SiteBatch["closed"]> {
  if (error instanceof SiteClosed)
    return {
      closed: error.reason,
      ...(error.failure === undefined ? {} : { failure: error.failure }),
    };
  if (error instanceof NotFetched) return { closed: "unreachable", failure: error.reason };
  throw error;
}

type Outcome = KnowledgePageInput | { readonly leftOut: Unread };

/** A page as the server takes it, or why it does not. */
function toInput(address: string, page: SitePage, lost: readonly LostPicture[]): Outcome {
  const counts = new Map(page.lost.map(({ code, count }) => [code, count]));
  for (const code of lost) counts.set(code, (counts.get(code) ?? 0) + 1);
  const input = KnowledgePageInput.safeParse({
    reference: address,
    parent: null,
    position: 0,
    title: page.title,
    text: page.text,
    original: { kind: "web", url: address },
    lost: [...counts].map(([code, count]) => ({ code, count })),
  });
  if (!input.success || size(input.data) > BATCH_BYTES) return { leftOut: "too-large" };
  return input.data;
}

const size = (value: object) => Buffer.byteLength(JSON.stringify(value));
const isOf = (start: string) => (address: string) => isPageOfSite(start, withoutPlace(address));
const withoutPlace = (address: string) => address.split("#", 1)[0] as string;

/** Collects what has been read, and hands it in before it is too much or too late. */
class Step {
  readonly #context: JobContext;
  readonly #start: string;
  readonly #now: () => number;
  /** Told to the server already; it forgets nothing, so this only saves work. */
  readonly #known = new Set<string>();
  #pages: Found[] = [];
  #unread: SiteBatch["unread"] = [];
  #found: string[] = [];
  #bytes = 0;
  #sentAt: number;

  constructor(context: JobContext, start: string, now: () => number) {
    this.#context = context;
    this.#start = start;
    this.#now = now;
    this.#sentAt = now();
  }

  find(addresses: readonly string[]): void {
    for (const one of addresses) {
      const address = withoutPlace(one);
      if (this.#known.has(address) || !isPageOfSite(this.#start, address)) continue;
      if (this.#known.size < 200_000) this.#known.add(address);
      this.#found.push(address);
    }
  }

  async add(listed: string, page: Outcome): Promise<void> {
    if ("leftOut" in page) return this.leaveOut(listed, page.leftOut);
    const bytes = size(page);
    if (this.#bytes + bytes > BATCH_BYTES) await this.send();
    this.#pages.push({ listed, page });
    this.#bytes += bytes;
    await this.#sendWhenDue();
  }

  async leaveOut(listed: string, code: Unread): Promise<void> {
    this.#unread.push({ listed, code });
    await this.#sendWhenDue();
  }

  get #isDue(): boolean {
    return this.#now() - this.#sentAt >= LONGEST_MS;
  }

  /** Something was done that brings nothing by itself. The server hears of it, or it would think that the run stands still. */
  async tell(): Promise<void> {
    if (!this.#isDue) return;
    if (this.#pages.length + this.#unread.length + this.#found.length > 0) return this.send();
    this.#sentAt = this.#now();
    await this.#context.batch({ pages: [], unread: [], found: [] });
  }

  async #sendWhenDue(): Promise<void> {
    const isDue = this.#isDue;
    if (isDue || this.#pages.length >= SITE_BATCH_LIMITS.pages || this.#unread.length >= 500)
      await this.send();
  }

  async send(): Promise<void> {
    const pages = this.#pages;
    const unread = this.#unread;
    const found = this.#found;
    this.#pages = [];
    this.#unread = [];
    this.#found = [];
    this.#bytes = 0;
    if (pages.length + unread.length + found.length === 0) return;
    this.#sentAt = this.#now();
    // The addresses first: a page is done with the batch that brings it, and then its links must be on the list.
    for (const part of inParts(found))
      await this.#context.batch({ pages: [], unread: [], found: part });
    if (pages.length + unread.length === 0) return;
    try {
      await this.#context.batch({ pages, unread, found: [] });
    } catch (error) {
      if (!(error instanceof Refused) || error.refusal !== "batch" || pages.length === 0)
        throw error;
      // One page the server does not take must not cost the others.
      for (const page of pages) {
        try {
          await this.#context.batch({ pages: [page], unread: [], found: [] });
        } catch (one) {
          if (!(one instanceof Refused) || one.refusal !== "batch") throw one;
          await this.#context.batch({
            pages: [],
            unread: [{ listed: page.listed, code: "unreadable" }],
            found: [],
          });
        }
      }
      if (unread.length > 0) await this.#context.batch({ pages: [], unread, found: [] });
    }
  }

  async close(closed: NonNullable<SiteBatch["closed"]>): Promise<void> {
    await this.send();
    await this.#context.batch({ pages: [], unread: [], found: [], closed });
  }
}

/** By their number and by their letters, which are one byte each in an address. */
function* inParts(addresses: readonly string[]): Generator<string[]> {
  let part: string[] = [];
  let bytes = 0;
  for (const address of addresses) {
    if (part.length === SITE_BATCH_LIMITS.found || bytes + address.length > BATCH_BYTES) {
      yield part;
      part = [];
      bytes = 0;
    }
    part.push(address);
    bytes += address.length + 3;
  }
  if (part.length > 0) yield part;
}

type LostPicture =
  | "picture-missing"
  | "picture-too-large"
  | "picture-type"
  | "picture-animated"
  | "picture-unreadable"
  | "picture-refused";

/** The pictures of the pages: each address is asked for once in a run. */
class Pictures {
  readonly #site: Pick<Site<ReadPageLike>, "picture">;
  readonly #context: JobContext;
  readonly #known = new Map<string, string | { readonly lost: LostPicture }>();

  readonly #step: Step;
  readonly #now: () => number;

  constructor(
    site: Pick<Site<ReadPageLike>, "picture">,
    context: JobContext,
    step: Step,
    now: () => number,
  ) {
    this.#site = site;
    this.#context = context;
    this.#step = step;
    this.#now = now;
  }

  async bring(
    addresses: readonly string[],
  ): Promise<{ hashes: Record<string, string>; lost: LostPicture[] }> {
    const hashes: Record<string, string> = {};
    const lost: LostPicture[] = [];
    const until = this.#now() + PICTURES_MS;
    for (const address of addresses) {
      await this.#step.tell();
      // By a short name: a run may see a hundred thousand of them.
      const key = createHash("sha256").update(address).digest("base64url");
      const known = this.#known.get(key);
      if (known === undefined && this.#now() >= until) {
        lost.push("picture-missing");
        continue;
      }
      const one = known ?? (await this.#ask(address));
      this.#known.set(key, one);
      if (typeof one === "string") hashes[address] = one;
      else lost.push(one.lost);
    }
    return { hashes, lost };
  }

  async #ask(address: string): Promise<string | { readonly lost: LostPicture }> {
    const bytes = await this.#site.picture(address);
    if (typeof bytes === "string") return { lost: `picture-${bytes}` };
    try {
      const answer = await this.#context.picture(bytes);
      return "hash" in answer ? answer.hash : { lost: LOST[answer.lost] };
    } catch (error) {
      // Larger than this install takes.
      if (error instanceof Refused && error.refusal === "batch")
        return { lost: "picture-too-large" };
      throw error;
    }
  }
}

type ReadPageLike = { readonly text: string; readonly head: SitePage["head"] };

const LOST = {
  type: "picture-type",
  broken: "picture-unreadable",
  animated: "picture-animated",
  dimensions: "picture-too-large",
  refused: "picture-refused",
} as const;
