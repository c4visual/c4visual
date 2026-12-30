import {
  KNOWLEDGE_FAILED_THIS_TIME,
  KnowledgePageInput,
  type KnowledgeUnread,
  SITE_BATCH_LIMITS,
  type SiteBatch,
  type SiteLicence,
  SiteNext,
} from "@c4visual/api-contract";
import type { SitePage } from "../reading/html-page";
import { Refused } from "../server-client";
import type { JobContext } from "./job";

// What a reading of a site hands in (#662): collected, cut into batches the server takes, and never so late that it takes the job back.

/** What has been read goes to the server this often at the latest; it takes a job back that hands nothing in. */
const LONGEST_MS = 60_000;
/** Bytes of a batch as JSON, below what the server takes. */
const BATCH_BYTES = 3 * 1024 * 1024;

export type Unread = KnowledgeUnread["code"];
type Found = SiteBatch["pages"][number];
/** Pictures that may not stay in the text in use, each with the reason. */
export type Without = NonNullable<SiteBatch["without"]>["files"];
export type ListedArticle = NonNullable<SiteBatch["articles"]>[number];

export type LostPicture =
  | "picture-missing"
  | "picture-too-large"
  | "picture-type"
  | "picture-animated"
  | "picture-unreadable"
  | "picture-refused"
  | "picture-no-licence"
  | "picture-not-free";

/** Articles of the state in use, with the licences their pictures stand under there. */
export type Kept = SiteNext["kept"];

export type Outcome = KnowledgePageInput | { readonly leftOut: Unread };

/** A page as the server takes it, or why it does not. */
export function toInput(
  address: string,
  page: SitePage,
  lost: readonly LostPicture[],
  /** Of an article of a MediaWiki. */
  article: { readonly pageId?: number; readonly revision?: string } = {},
): Outcome {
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
    ...article,
  });
  if (!input.success || size(input.data) > BATCH_BYTES) return { leftOut: "too-large" };
  return input.data;
}

const size = (value: object) => Buffer.byteLength(JSON.stringify(value));
export const withoutPlace = (address: string) => address.split("#", 1)[0] as string;

/** Collects what has been read, and hands it in before it is too much or too late. */
export class Step {
  readonly #context: JobContext;
  /** Whether an address belongs to this reading. */
  readonly #belongs: (address: string) => boolean;
  readonly #now: () => number;
  /** Told to the server already; it forgets nothing, so this only saves work. */
  readonly #known = new Set<string>();
  #pages: Found[] = [];
  #unread: SiteBatch["unread"] = [];
  #skipped: string[] = [];
  #stays: string[] = [];
  /** By the listed address: the pages of the files that were left out because of their licence. */
  readonly #barred = new Map<string, readonly string[]>();
  /** The listed addresses of articles that lack pictures which may come another day. */
  readonly #open = new Set<string>();
  #found: string[] = [];
  #bytes = 0;
  #sentAt: number;

  constructor(context: JobContext, belongs: (address: string) => boolean, now: () => number) {
    this.#context = context;
    this.#belongs = belongs;
    this.#now = now;
    this.#sentAt = now();
  }

  find(addresses: readonly string[]): void {
    for (const one of addresses) {
      const address = withoutPlace(one);
      if (this.#known.has(address) || !this.#belongs(address)) continue;
      if (this.#known.size < 200_000) this.#known.add(address);
      this.#found.push(address);
    }
  }

  async add(listed: string, page: Outcome): Promise<void> {
    if ("leftOut" in page) return this.leaveOut(listed, page.leftOut);
    const barred = this.#barred.get(listed);
    this.#barred.delete(listed);
    const isOpen = this.#open.delete(listed);
    const one = {
      ...{ listed, page },
      ...(barred === undefined ? {} : { barred: [...barred] }),
      ...(isOpen ? { isOpen: true as const } : {}),
    };
    const bytes = size(one);
    if (this.#bytes + bytes > BATCH_BYTES) await this.send();
    this.#pages.push(one);
    this.#bytes += bytes;
    await this.#sendWhenDue();
  }

  async leaveOut(listed: string, code: Unread): Promise<void> {
    this.#unread.push({ listed, code });
    await this.#sendWhenDue();
  }

  /** It is no page of this reading after all; nobody misses it. */
  async skip(listed: string): Promise<void> {
    this.#skipped.push(listed);
    await this.#sendWhenDue();
  }

  /** An article that has not changed, and neither have the licences of its pictures. */
  async stay(listed: string): Promise<void> {
    this.#stays.push(listed);
    await this.#sendWhenDue();
  }

  /** An article whose text stays as it is there, but for these pictures. `unread`: it has changed, and could not be read. */
  async stayWithout(listed: string, files: Without, unread?: Unread): Promise<void> {
    await this.send();
    this.#barred.delete(listed);
    this.#open.delete(listed);
    this.#sentAt = this.#now();
    const nothing = { pages: [], unread: [], found: [] };
    try {
      const some = files.slice(0, SITE_BATCH_LIMITS.without);
      const without = { listed, files: some, ...(unread === undefined ? {} : { unread }) };
      await this.#context.batch({ ...nothing, without });
    } catch (error) {
      if (!(error instanceof Refused) || error.refusal !== "batch") throw error;
      await this.#context.batch({ ...nothing, unread: [{ listed, code: unread ?? "unreadable" }] });
    }
  }

  /** Says with the page that comes for `listed` which files its licence keeps out. */
  bar(listed: string, files: readonly string[]): void {
    if (files.length > 0) this.#barred.set(listed, files.slice(0, 500));
  }

  /** Says with the page that comes for `listed` that it lacks pictures only because nobody could ask for them, or their host did not answer. */
  leaveOpen(listed: string): void {
    this.#open.add(listed);
  }

  /** The articles that the interface of a MediaWiki names, and at the end that these were all. */
  async list(articles: readonly ListedArticle[]): Promise<void> {
    for (let at = 0; at < articles.length; at += SITE_BATCH_LIMITS.articles) {
      this.#sentAt = this.#now();
      const part = articles.slice(at, at + SITE_BATCH_LIMITS.articles);
      await this.#context.batch({ pages: [], unread: [], found: [], articles: part });
    }
  }

  /** The list is told from the beginning: what an earlier run has told of it may be out of date. */
  async beginsList(): Promise<void> {
    this.#sentAt = this.#now();
    await this.#context.batch({ pages: [], unread: [], found: [], beginsList: true });
  }

  async isListed(): Promise<void> {
    this.#sentAt = this.#now();
    await this.#context.batch({ pages: [], unread: [], found: [], isListed: true });
  }

  /** What the site says about its rights now, which may be something else than last time. */
  async licence(licence: SiteLicence | null): Promise<void> {
    this.#sentAt = this.#now();
    await this.#context.batch({ pages: [], unread: [], found: [], licence });
  }

  get #isDue(): boolean {
    return this.#now() - this.#sentAt >= LONGEST_MS;
  }

  /** Something was done that brings nothing by itself. The server hears of it, or it would think that the run stands still. */
  async tell(): Promise<void> {
    if (!this.#isDue) return;
    if (this.#waiting > 0) return this.send();
    this.#sentAt = this.#now();
    await this.#context.batch({ pages: [], unread: [], found: [] });
  }

  get #waiting(): number {
    const small = this.#unread.length + this.#skipped.length + this.#stays.length;
    return this.#pages.length + small + this.#found.length;
  }

  async #sendWhenDue(): Promise<void> {
    const isMany = this.#unread.length + this.#skipped.length + this.#stays.length >= 500;
    if (this.#isDue || isMany || this.#pages.length >= SITE_BATCH_LIMITS.pages) await this.send();
  }

  async send(): Promise<void> {
    const pages = this.#pages;
    const unread = this.#unread;
    const skipped = this.#skipped;
    const stays = this.#stays;
    const found = this.#found;
    if (this.#waiting === 0) return;
    this.#pages = [];
    this.#unread = [];
    this.#skipped = [];
    this.#stays = [];
    this.#found = [];
    this.#bytes = 0;
    this.#sentAt = this.#now();
    // The addresses first: a page is done with the batch that brings it, and then its links must be on the list.
    for (const part of inParts(found))
      await this.#context.batch({ pages: [], unread: [], found: part });
    const others = unread.length + skipped.length + stays.length;
    if (pages.length + others === 0) return;
    const rest = {
      ...{ unread, found: [] },
      ...(skipped.length > 0 ? { skipped } : {}),
      ...(stays.length > 0 ? { stays } : {}),
    };
    try {
      await this.#context.batch({ pages, ...rest });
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
      if (others > 0) await this.#context.batch({ pages: [], ...rest });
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

/** What became of a page: read, left out, or no page of this reading. */
export type Answered =
  | Outcome
  | { readonly leftOut: Unread; readonly again?: true }
  | "no-article"
  /** The state in use has it, and it stays as it is there. */
  | "stays"
  /** The same, but for these pictures. */
  | { readonly without: Without; readonly unread?: Unread };

/** Goes through the list of the server to its end. A page that did not work today is held back until the site has answered again. */
export async function readList(
  context: JobContext,
  step: Step,
  read: (listed: string, pageId: number | undefined) => Promise<Answered>,
  /** Which of the articles that have not changed stay without being read. */
  staysOf: (kept: Kept) => Promise<ReadonlySet<string>> = async () => new Set(),
  /** Which pictures of the text in use of articles that could not be read may not stay with it. */
  outOf: (unread: Kept) => Promise<ReadonlyMap<string, Without>> = async () => new Map(),
): Promise<void> {
  /** Should the site close, they stay on the list for the next run. */
  const again = new Map<string, Unread>();
  /** Those of the articles that were not read whose old text stays with its pictures. They are asked about together. */
  let unread = new Map<string, Unread>();
  let before = new Map<string, Kept[number]>();
  const leaveOut = async (listed: string, code: Unread) => {
    if (!before.has(listed) || !KNOWLEDGE_FAILED_THIS_TIME.has(code))
      return step.leaveOut(listed, code);
    unread.set(listed, code);
    // Many of them in a row bring nothing, and the server would think that the run stands still.
    await step.tell();
  };
  const settle = async (isOpen: boolean) => {
    const all = unread;
    unread = new Map();
    let out: ReadonlyMap<string, Without> = new Map();
    try {
      if (isOpen && all.size > 0)
        out = await outOf([...all.keys()].flatMap((listed) => before.get(listed) ?? []));
    } finally {
      // Also when the site closes now: they have had their turn, and the next run goes on behind them.
      for (const [listed, code] of all) {
        const files = out.get(listed);
        if (files === undefined) await step.leaveOut(listed, code);
        else await step.stayWithout(listed, files, code);
      }
    }
  };
  /** The site has answered since: it is these pages, not the site. */
  const giveUp = async () => {
    for (const [listed, code] of again) await leaveOut(listed, code);
    again.clear();
  };
  const readAll = async (
    fresh: readonly (readonly [string, number | undefined])[],
    stays: ReadonlySet<string>,
  ) => {
    for (const [listed, pageId] of fresh) {
      if (stays.has(listed)) {
        await step.stay(listed);
        continue;
      }
      const answer = await read(listed, pageId);
      if (typeof answer !== "string" && "without" in answer) {
        await step.stayWithout(listed, answer.without, answer.unread);
        continue;
      }
      if (typeof answer !== "string" && "leftOut" in answer && "again" in answer) {
        again.set(listed, answer.leftOut);
        continue;
      }
      if (answer === "stays") {
        await step.stay(listed);
        continue;
      }
      await giveUp();
      if (answer === "no-article") await step.skip(listed);
      else if ("leftOut" in answer) await leaveOut(listed, answer.leftOut);
      else await step.add(listed, answer);
    }
  };
  for (;;) {
    const next = SiteNext.parse(await context.nextStep());
    const { addresses, pageIds, kept } = next;
    if (addresses.length === 0) return;
    before = new Map(next.before.map((one) => [one.address, one]));
    const fresh = addresses.flatMap((address, at) =>
      again.has(address) ? [] : [[address, pageIds[at]] as const],
    );
    // Only they are left, and they are not asked for a third time.
    if (fresh.length === 0) await giveUp();
    try {
      await readAll(fresh, await staysOf(kept.filter(({ address }) => !again.has(address))));
    } catch (error) {
      await settle(false);
      throw error;
    }
    await settle(true);
    await step.send();
  }
}
