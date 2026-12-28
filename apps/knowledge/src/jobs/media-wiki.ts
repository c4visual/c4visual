import {
  KNOWLEDGE_BATCH_LIMITS,
  type MediaWikiLooked,
  type MediaWikiRun,
  type SiteJobParameters,
} from "@c4visual/api-contract";
import type { SitePage } from "../reading/html-page";
import { articleAddress, isLanguage, MediaWiki } from "../web/media-wiki";
import { PageUnread, SiteClosed } from "../web/site";
import type { JobContext } from "./job";
import type { SiteTools } from "./site";
import { readList, type Step, toInput, withoutPlace } from "./step";

// A MediaWiki over its interface (#662): its list says which articles there are and in which revision, and each comes finished with one question.

type AskedSite = Parameters<typeof MediaWiki.open>[0];
type ByInterface = Extract<MediaWikiRun, { way: "interface" }>;

/** Entries of all lists together that are kept in memory; the server keeps no more either. */
const MOST = 200_000;

/** What there is to choose from. `null` when the interface is closed to us; the wiki is read page by page then. `goesOn`: whether there is time for another question. */
export async function lookAtMediaWiki(
  site: AskedSite,
  head: SitePage["head"]["mediaWiki"],
  goesOn: () => boolean,
): Promise<Extract<MediaWikiLooked, { way: "interface" }> | null> {
  if (head?.interface === undefined) return null;
  const wiki = await MediaWiki.open(site, head.interface);
  if (wiki === undefined) return null;
  const { articles, nameSpaces, licence, language } = wiki.facts;
  const counts = new Map(
    nameSpaces.map(({ id }) => [id, { own: 0, languages: new Map<string, number>() }]),
  );
  let isWhole = true;
  // The main ones first: should the time not be enough, these are known.
  for (const { id } of [...nameSpaces].sort((a, b) => Number(b.isContent) - Number(a.isContent))) {
    // Asked before each question: with long pauses one of them takes minutes.
    if (!goesOn()) isWhole = false;
    if (!isWhole) break;
    const count = counts.get(id);
    for await (const part of wiki.articles(id)) {
      if ("leftOut" in part || count === undefined) {
        isWhole = false;
        break;
      }
      for (const { language: own } of part.articles)
        if (isOriginal(own, language)) count.own++;
        else if (own !== null) count.languages.set(own, (count.languages.get(own) ?? 0) + 1);
      if (!goesOn()) {
        isWhole = false;
        break;
      }
    }
  }
  return {
    ...{ way: "interface", interface: head.interface, articles, language, licence, isWhole },
    home: head.pageName === undefined ? null : articleAddress(articles, head.pageName),
    nameSpaces: nameSpaces
      .map((one) => {
        const { own = 0, languages = new Map<string, number>() } = counts.get(one.id) ?? {};
        return {
          ...{ ...one, name: one.name.slice(0, 200), count: own },
          languages: [...languages]
            .map(([code, count]) => ({ code, count }))
            .sort((a, b) => b.count - a.count || (a.code < b.code ? -1 : 1))
            .slice(0, 500),
        };
      })
      .filter(({ count, languages }) => count > 0 || languages.length > 0 || !isWhole)
      .slice(0, 200),
  };
}

/** Whether an article is written in the language of the wiki, or in none that has a name. */
const isOriginal = (own: string | null, language: string | null) =>
  own === null || own === language || !isLanguage(own);

export async function readMediaWiki(
  run: ByInterface,
  { start, hasList }: Pick<SiteJobParameters, "start" | "hasList">,
  {
    context,
    tools,
    site,
    step,
  }: {
    readonly context: JobContext;
    readonly tools: SiteTools;
    readonly site: AskedSite & { mayAsk(address: string): boolean };
    readonly step: Step;
  },
): Promise<void> {
  const wiki = await MediaWiki.open(site, run.interface);
  // It has closed its interface since the look, or its articles have moved.
  if (wiki === undefined || wiki.facts.articles !== run.articles)
    throw new SiteClosed(site.mayAsk(run.interface) ? "unreachable" : "robots");

  if (!hasList) await step.beginsList();
  // Asked for in each run, and kept only here: which articles this reading has, and which names lead to them.
  const wanted = new Set<string>();
  const redirects = new Map<string, string>();
  for (const nameSpace of run.nameSpaces)
    for await (const part of wiki.articles(nameSpace)) {
      // A list that breaks off is no list: everything behind it would count as gone.
      if ("leftOut" in part) throw new SiteClosed("unreachable");
      const mine = part.articles.filter(
        ({ address, language }) =>
          address.length <= KNOWLEDGE_BATCH_LIMITS.reference &&
          (isOriginal(language, run.language) ||
            (language !== null && run.languages.includes(language))),
      );
      for (const { address } of mine) if (wanted.size < MOST) wanted.add(address);
      for (const [from, to] of part.redirects) if (redirects.size < MOST) redirects.set(from, to);
      if (!hasList)
        await step.list(
          mine.map(({ address, pageId, revision }) => ({ address, pageId, revision })),
        );
      await step.tell();
    }
  if (!hasList) {
    await step.licence(wiki.facts.licence);
    await step.isListed();
  }

  await readList(context, step, async (listed, pageId) => {
    if (pageId === undefined) return { leftOut: "unreadable" };
    const article = await wiki.article(pageId, listed);
    if ("leftOut" in article) return article;
    const { title, revision, html } = article;
    // Its title as the page of the article has it, so that the reader finds it in the same way.
    const page = Buffer.from(`<h1 id="firstHeading">${escaped(title)}</h1>${html}`);
    const links = linksIn(html, listed, (address) => {
      const to = redirects.get(address) ?? address;
      return wanted.has(to) ? to : undefined;
    });
    try {
      const about = {
        address: listed,
        charset: "utf-8",
        start,
        mediaWiki: run,
        links,
        pictures: {},
      };
      const read = await tools.read(page, about, context.signal);
      return toInput(listed, read, [], { pageId, ...(revision === null ? {} : { revision }) });
    } catch (error) {
      if (!(error instanceof PageUnread)) throw error;
      return { leftOut: error.leftOut };
    }
  });
}

const escaped = (text: string) => text.replace(/[&<>]/g, (sign) => `&#${sign.charCodeAt(0)};`);

/**
 * The links of an article that lead to another one of this reading, over a redirect as well, each with the address of that article. Every other link stays what it is. Only a
 * search in the text: the reader itself decides in its own process what is a link.
 */
export function linksIn(
  html: string,
  address: string,
  articleAt: (address: string) => string | undefined,
): Record<string, string> {
  const links: Record<string, string> = {};
  for (const [, href = ""] of html.matchAll(/\shref="([^"]{1,4000})"/g)) {
    const text = href.replaceAll("&amp;", "&");
    if (!URL.canParse(text, address)) continue;
    const to = withoutPlace(new URL(text, address).href);
    const article = articleAt(to);
    if (article !== undefined) links[to] = article;
  }
  return links;
}
