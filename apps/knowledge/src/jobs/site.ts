import {
  isPageOfReading,
  KNOWLEDGE_BATCH_LIMITS,
  type KnowledgeSiteLooked,
  type KnowledgeSiteParameters,
  type MediaWikiLooked,
  PictureHost,
  type SiteBatch,
  type SiteJobParameters,
} from "@c4visual/api-contract";
import type { HtmlAbout, SitePage } from "../reading/html-page";
import type { WebAccess } from "../web/access";
import {
  articleAddress,
  articlesOf,
  isArticlePage,
  isLanguage,
  maybeArticles,
} from "../web/media-wiki";
import { NotFetched } from "../web/not-fetched";
import { type PageAnswer, PageUnread, Site, SiteClosed } from "../web/site";
import { addressesOnMaps } from "../web/site-map";
import type { JobContext } from "./job";
import { lookAtMediaWiki, readMediaWiki } from "./media-wiki";
import { Pictures } from "./pictures";
import { readList, Step, toInput, withoutPlace } from "./step";

// A site on the internet (#662): a look before the start, and the reading page by page. The server holds the list and says what is next; what a site forbids says
// `Site`. Nothing is kept here that a restart would miss. A MediaWiki whose interface may be asked is read in `media-wiki.ts`.

export interface SiteTools {
  /** The way to the site that `start` belongs to. */
  readonly web: (start: string) => WebAccess;
  /** Reads a page in the process that is closed off. */
  readonly read: (html: Buffer, about: HtmlAbout, signal: AbortSignal) => Promise<SitePage>;
  readonly now?: () => number;
}

/** A person waits for the look, and the server does not wait longer than 10 minutes: nothing more is asked for after this. */
const LOOK_MS = 3 * 60_000;

/** Asks one page and what the site says about reading it. */
export async function siteLook(
  { start }: KnowledgeSiteParameters,
  context: JobContext,
  tools: SiteTools,
): Promise<void> {
  const now = tools.now ?? (() => performance.now());
  const until = now() + LOOK_MS;
  try {
    const reading = { start, mediaWiki: null };
    const site = await openSite({ ...reading, hasRead: false }, context, tools);
    const answer = await site.page(start);
    if ("leftOut" in answer) return await context.batch({ closed: "no-page" });
    const { page } = answer;
    // As the reading will follow it: another folder would bring nothing. A MediaWiki is read as a whole, and leads from one spelling of a title to the right one.
    if (page.head.mediaWiki === undefined && !isOf(reading)(answer.address))
      return await context.batch({ closed: "no-page" });
    const wiki = await lookAtMediaWiki(site, page.head.mediaWiki, () => now() < until);
    const mediaWiki = wiki?.mediaWiki ?? pagesOfWiki(answer.address, page);
    const about = {
      title: page.title,
      licences: page.head.licences.filter(
        (address) => address.length <= KNOWLEDGE_BATCH_LIMITS.reference,
      ),
      pause: Math.min(3600, Math.max(1, site.robots.pauseSeconds ?? 1)),
      reservations: site.hasAskedReservations,
      pictureHosts: site
        .notAllowed([...page.pictures, ...(wiki?.stores ?? [])])
        .filter((host) => PictureHost.safeParse(host).success)
        .slice(0, 10),
      mediaWiki,
    };
    if (mediaWiki?.way === "interface") {
      const { isWhole, nameSpaces } = mediaWiki;
      if (nameSpaces.length === 0) return await context.batch({ closed: "no-page" });
      const pages = nameSpaces.reduce((sum, one) => sum + (one.isContent ? one.count : 0), 0);
      const looked = { ...about, pages: isWhole ? pages : null, onlyQueries: false };
      return await context.batch(looked satisfies KnowledgeSiteLooked);
    }
    const belongs = isOf({ start, mediaWiki });
    const mapped = new Set<string>();
    // Nothing is said of a map that was not read to its end.
    let isWhole = true;
    const maps = now() < until ? addressesOnMaps(site, belongs) : [[]];
    for await (const addresses of maps) {
      for (const address of addresses) mapped.add(withoutPlace(address));
      isWhole = now() < until;
      if (!isWhole) break;
    }
    const own = page.leadsTo.filter((address) => address.startsWith(`${site.origin}/`));
    const plain = own.filter((address) => address !== answer.address && belongs(address));
    const isMapped = mapped.size > 1;
    await context.batch({
      ...about,
      pages: isMapped && isWhole ? mapped.size : null,
      onlyQueries:
        !isMapped &&
        plain.length <= 1 &&
        own.filter((address) => address.includes("?")).length >= 3,
    } satisfies KnowledgeSiteLooked);
  } catch (error) {
    await context.batch(closedBy(error));
  }
}

/** What a page of a MediaWiki says of the wiki, when its interface is closed to us; `null`: it is no such page. */
function pagesOfWiki(address: string, { head, leadsTo }: SitePage): MediaWikiLooked | null {
  const { mediaWiki } = head;
  if (mediaWiki === undefined) return null;
  const { pageName, language } = mediaWiki;
  const articles = pageName === undefined ? null : articlesOf([address, ...leadsTo], pageName);
  const home =
    articles === null || pageName === undefined ? null : articleAddress(articles, pageName);
  const own = language !== undefined && isLanguage(language) ? language : null;
  return { way: "pages", articles, language: own, home };
}

/** Reads what the server lists until nothing is left, or the site closes. */
export async function readSite(
  parameters: SiteJobParameters,
  context: JobContext,
  tools: SiteTools,
): Promise<void> {
  const { pictures, hasRead, mediaWiki } = parameters;
  const now = tools.now ?? (() => performance.now());
  const belongs = isOf(parameters);
  const step = new Step(context, belongs, now);
  try {
    const isByInterface = mediaWiki?.way === "interface";
    // Over the interface nothing of a page is seen that says whether it may be read. So the one the person named is asked in each run and speaks for all, also when it goes on.
    const site = await openSite(
      { ...parameters, hasRead: hasRead && !isByInterface },
      context,
      tools,
    );
    const shown = pictures ? new Pictures(site, context, step, now) : undefined;
    if (isByInterface) {
      const first = await site.page(parameters.start);
      if ("leftOut" in first)
        throw new SiteClosed(first.leftOut === "forbidden" ? "robots" : "unreachable");
      // Before the first article there are five questions, and with long pauses these take ten minutes.
      await step.tell();
      return await readMediaWiki(mediaWiki, parameters, { context, tools, site, step, shown });
    }
    /** Of a MediaWiki, what the name already says: no talk page is fetched to learn that it is one. */
    const wantedOf = (addresses: readonly string[]) =>
      mediaWiki === null || mediaWiki.articles === null
        ? addresses
        : maybeArticles(mediaWiki.articles, addresses, mediaWiki.language);
    let isFirst = !hasRead;
    await readList(context, step, async (listed) => {
      const answer = await site.page(listed, belongs);
      if ("leftOut" in answer && answer.again) return answer;
      // Before the first page is stored: with it the server knows that the map is on the list, and nobody asks for it again.
      if (isFirst) {
        if ("page" in answer) {
          const [address] = answer.page.head.licences.filter((one) => one.length <= 2000);
          await step.licence(address === undefined ? null : { name: null, address });
          step.find(wantedOf(answer.page.leadsTo));
        }
        for await (const found of addressesOnMaps(site, belongs)) {
          step.find(wantedOf(found));
          await step.send();
          await step.tell();
        }
        isFirst = false;
      }
      if ("leftOut" in answer) return answer;
      const { page } = answer;
      if (mediaWiki !== null && !isArticlePage(page.head.mediaWiki, mediaWiki.language)) {
        // Where it leads is no matter: a talk page leads to users and other talk.
        return "no-article";
      }
      step.find(wantedOf(page.leadsTo));
      return complete(answer);
    });

    async function complete(answer: Extract<PageAnswer<KeptPage>, { page: unknown }>) {
      const { page, html, charset } = answer.page;
      const { address, article } = ownAddress(answer.address, page);
      // The wiki shows the target of a redirect at the address of the redirect: the rules for the target count, too.
      if (address !== answer.address && !site.mayAsk(address))
        return { leftOut: "forbidden" as const };
      if (shown === undefined || page.pictures.length === 0)
        return toInput(address, page, [], article);
      const there = await shown.bring(page.pictures);
      if (Object.keys(there.hashes).length === 0)
        return toInput(address, page, there.lost, article);
      // Read once more, now that it is known which pictures there are.
      const about = { ...aboutOf(parameters, answer.address, charset), pictures: there.hashes };
      try {
        const again = await tools.read(html, about, context.signal);
        return toInput(address, again, there.lost, article);
      } catch (error) {
        if (!(error instanceof PageUnread)) throw error;
        return { leftOut: error.leftOut };
      }
    }

    /** An article of a MediaWiki has the address of its title, whatever link led there; so it is the same over the interface. */
    function ownAddress(asked: string, { head }: SitePage) {
      const { pageName, pageId, revision } = head.mediaWiki ?? {};
      if (mediaWiki === null || pageId === undefined) return { address: asked, article: {} };
      const own =
        mediaWiki.articles === null || pageName === undefined
          ? asked
          : articleAddress(mediaWiki.articles, pageName);
      return {
        address: belongs(own) ? own : asked,
        article: { pageId, ...(revision === undefined ? {} : { revision: String(revision) }) },
      };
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

type Reading = Pick<SiteJobParameters, "start" | "mediaWiki">;

/** What the reader has to know about a page. */
const aboutOf = (
  { start, mediaWiki }: Reading,
  address: string,
  charset: string | null,
): HtmlAbout => ({ ...{ address, charset, start, mediaWiki }, pictures: {} });

/** The site for a run; for the look its first page stands for the whole of it. */
async function openSite(
  { hasRead, ...reading }: Reading & { readonly hasRead: boolean },
  { signal }: JobContext,
  { web, read }: SiteTools,
) {
  const { client, pace } = web(reading.start);
  return Site.open<KeptPage & SitePage>(reading.start, {
    ...{ client, pace, signal, hasRead },
    async read(html, { address, charset = null }) {
      const page = await read(html, aboutOf(reading, address, charset), signal);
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

const isOf = (reading: Reading) => (address: string) =>
  isPageOfReading(reading, withoutPlace(address));
