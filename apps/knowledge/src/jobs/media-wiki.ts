import {
  KNOWLEDGE_BATCH_LIMITS,
  type MediaWikiLooked,
  type MediaWikiRun,
  type SiteJobParameters,
  type SiteLicence,
} from "@c4visual/api-contract";
import { creditsOf } from "@c4visual/markdown";
import type { PictureCredit, SitePage } from "../reading/html-page";
import {
  articleAddress,
  fileNameIn,
  isLanguage,
  isPartOfFile,
  MediaWiki,
  nameOfFilePage,
  type Rights,
  signOf,
  type WikiFile,
} from "../web/media-wiki";
import { PageUnread, SiteClosed } from "../web/site";
import type { JobContext } from "./job";
import type { Pictures } from "./pictures";
import type { SiteTools } from "./site";
import {
  type Answered,
  type Kept,
  type LostPicture,
  readList,
  type Step,
  toInput,
  type Without,
  withoutPlace,
} from "./step";

// A MediaWiki over its interface (#662): its list says which articles there are and in which revision, and each comes finished with one question.

type AskedSite = Parameters<typeof MediaWiki.open>[0];
type ByInterface = Extract<MediaWikiRun, { way: "interface" }>;
type LookedAt = Extract<MediaWikiLooked, { way: "interface" }>;

/** Entries of all lists together that are kept in memory; the server keeps no more either. */
const MOST = 200_000;

/** What there is to choose from, and where the pictures lie. `null` when the interface is closed to us; the wiki is read page by page then. `goesOn`: whether there is time for another question. */
export async function lookAtMediaWiki(
  site: AskedSite,
  head: SitePage["head"]["mediaWiki"],
  goesOn: () => boolean,
): Promise<{ readonly mediaWiki: LookedAt; readonly stores: readonly string[] } | null> {
  if (head?.interface === undefined) return null;
  const wiki = await MediaWiki.open(site, head.interface);
  if (wiki === undefined) return null;
  const { articles, nameSpaces, licence, language, stores } = wiki.facts;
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
  const mediaWiki: LookedAt = {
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
  return { mediaWiki, stores };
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
    shown,
  }: {
    readonly context: JobContext;
    readonly tools: SiteTools;
    readonly site: AskedSite & { mayAsk(address: string): boolean };
    readonly step: Step;
    /** Missing when nobody wants the pictures. */
    readonly shown: Pictures | undefined;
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

  // Only the licence that somebody has seen and confirmed: the wiki may name another one by now.
  const { licence } = wiki.facts;
  const isSame =
    licence?.name === run.coveredBy?.name && licence?.address === run.coveredBy?.address;
  const covering = isSame ? run.coveredBy : null;

  /** Articles in a row whose pictures could not be asked for: then it is the interface, and each more costs a pause. */
  let silent = 0;
  /** By the listed address: what the wiki said of the pictures of an article that was read, by the names of their files. */
  const told = new Map<string, ToldOfPictures>();
  const picturesOf = async (addresses: readonly string[], pageId: number, listed: string) => {
    if (shown === undefined || addresses.length === 0) return undefined;
    told.set(listed, { isWhole: false, says: new Map(), missing: new Set() });
    if (silent >= 3) {
      step.leaveOpen(listed);
      return { hashes: {}, credits: {}, lost: addresses.map(() => MISSING) };
    }
    const answer = await wiki.files(pageId, listed, () => step.tell());
    silent = answer.isWhole || answer.files.size > 0 ? 0 : silent + 1;
    const { files, lost, barred } = allowed(addresses, answer, covering);
    step.bar(listed, barred);
    const there = await shown.bring([
      ...new Set([...files.values()].map(({ address }) => address)),
    ]);
    // Nobody would read the article again, since it does not change by that.
    if (!answer.isWhole || there.mayCome) step.leaveOpen(listed);
    const hashes: Record<string, string> = {};
    const credits: Record<string, PictureCredit> = {};
    for (const [address, file] of files) {
      const hash = there.hashes[file.address];
      if (hash === undefined) continue;
      hashes[address] = hash;
      credits[address] = { text: file.licence, address: file.filePage };
    }
    told.set(listed, {
      isWhole: answer.isWhole,
      // Also when it broke off: what has come was said.
      says: new Map([...answer.files].map(([name, one]) => [name, verdictOf(one, covering)])),
      missing: new Set(
        [...files.keys()].flatMap((one) => (one in hashes ? [] : (fileNameIn(one) ?? one))),
      ),
    });
    return { hashes, credits, lost: [...lost, ...there.lost] };
  };

  /** What the wiki says now about files of articles that have not changed; `undefined`: it does not have the file any more. Signs of a template stand on every page. */
  const rights = new Map<string, Rights | undefined>();
  /** How often in a row the interface did not say it. After the second time nobody asks any more in this run, or a wiki that never does would end each update. */
  let unsaid = 0;
  /** Whether a store on another host has answered for any file: when none is there, it is the store that is away and not the files. */
  let hasStore = false;
  /** The articles that are read again only because of a licence, or because they lack other pictures. */
  const again = new Map<string, Again>();

  /** Asks for the licences of the pictures these articles show in the state in use, all with one question. */
  const ask = async (articles: Kept) => {
    const names = articles.flatMap(({ credits }) =>
      credits.flatMap(({ address }) => nameOfFilePage(address) ?? []),
    );
    const open = [...new Set(names)].filter((name) => !rights.has(name));
    // One the interface did not come to stays as it is, and the next update asks again.
    if (open.length > 0 && unsaid < 2 && rights.size < MOST) {
      const said = await wiki.rights(open, () => step.tell());
      unsaid = said.size === open.length ? 0 : unsaid + 1;
      for (const [name, one] of said) rights.set(name, one);
    }
    hasStore ||= articles.some(({ credits }) =>
      credits.some(({ address }) => {
        const name = nameOfFilePage(address);
        return name !== undefined && isElsewhere(address) && rights.get(name) !== undefined;
      }),
    );
  };
  const isElsewhere = (address: string) => new URL(address).host !== new URL(start).host;

  /** What the wiki has said of a picture of the state in use when it was asked for all of them; `undefined`: nothing. */
  const saidOf = ({ address }: PictureCredit): Said | undefined => {
    const name = nameOfFilePage(address);
    if (name === undefined || !rights.has(name)) return undefined;
    const now = rights.get(name);
    // No file of the store is there: then it is the store that is away.
    if (now === undefined) return isElsewhere(address) && !hasStore ? undefined : "gone";
    return verdictOf(now, covering);
  };

  const staysOf = async (kept: Kept) => {
    await ask(kept);
    const stays = new Set<string>();
    for (const { address, credits, isOpen = false } of kept) {
      const isSame = credits.every((credit) => {
        const name = nameOfFilePage(credit.address);
        const said = saidOf(credit);
        if (name === undefined || said === undefined) return name !== undefined;
        const licence = rights.get(name)?.licence ?? licenceOfWiki(covering);
        return said === "free" && licence === credit.text;
      });
      // One that lacks other pictures is read all the same.
      if (isSame && !isOpen) stays.add(address);
      else again.set(address, { isOpen, credits });
    }
    return stays;
  };

  /** The pictures the wiki has denied, in whichever of its two answers: when it was asked for those of all articles, or for those of this one. */
  const deniedOf = (listed: string, credits: readonly PictureCredit[]): Without =>
    credits.flatMap((credit) => {
      const { address } = credit;
      const later = told.get(listed)?.says.get(nameOfFilePage(address) ?? "");
      const code = [later, saidOf(credit)].find((one) => one === NOT_FREE || one === NO_LICENCE);
      return code === NOT_FREE || code === NO_LICENCE ? [{ address, code }] : [];
    });

  /** Of articles that have changed and could not be read: their old text stays, but not with a picture the wiki does not allow any more (#911). */
  const outOf = async (unread: Kept) => {
    try {
      await ask(unread);
    } catch (error) {
      // Behind articles that did not come this question may be the one too many. No answer is no reason to end an update that has come this far; if the site is closed, the next page says so.
      if (!(error instanceof SiteClosed)) throw error;
    }
    const out = new Map<string, Without>();
    for (const { address, credits } of unread) {
      const denied = deniedOf(address, credits);
      if (denied.length > 0) out.set(address, denied);
    }
    return out;
  };

  /**
   * An article that is read again only because of a licence, or because it lacks other pictures, must not lose anything else: it has not changed, so nobody would read it again. When a picture
   * that may stay did not come this time, or the article itself, the text in use stays, but without those the wiki has denied (#902). It keeps the number of its revision, so the next update
   * asks for the licences of the others again. The table of all pairs stands in `notes/reading-a-site.md`.
   */
  const checked = (listed: string, answer: Answered): Answered => {
    const known = again.get(listed);
    if (known === undefined || typeof answer === "string") return answer;
    const { credits, isOpen } = known;
    const denied = deniedOf(listed, credits);
    const isDenied = new Set(denied.map(({ address }) => address));
    const stays = (out: Without): Answered => (out.length === 0 ? "stays" : { without: out });
    // Then it lacks what it lacked before, and the next update tries again.
    if ("leftOut" in answer && isOpen)
      return denied.length === 0 ? answer : { without: denied, unread: answer.leftOut };
    const { isWhole, says, missing } = told.get(listed) ?? NOTHING_TOLD;
    // Without the whole answer nobody knows why a picture is not there, and it would go without a word.
    if (!("text" in answer) || !isWhole) return stays(denied);
    // A credit that names no file says nothing about one.
    const others = credits.filter(
      ({ address }) => !isDenied.has(address) && nameOfFilePage(address) !== undefined,
    );
    // Deleted, or not there any more under this name, and no answer has it.
    const gone = others.filter((credit) => {
      const said = saidOf(credit);
      const isThere = says.has(nameOfFilePage(credit.address) ?? "");
      return !isThere && (said === "gone" || (said === undefined && !isElsewhere(credit.address)));
    });
    const names = new Set(credits.map(({ address }) => nameOfFilePage(address)));
    const shown = new Set(
      (creditsOf(answer.text) ?? []).map(({ address }) => nameOfFilePage(address)),
    );
    // One of those that are gone may be there under its new name, and that did not come.
    const isRenamed = gone.length > 0 && [...missing].some((name) => !names.has(name));
    const isThere = others.every(
      (credit) => gone.includes(credit) || shown.has(nameOfFilePage(credit.address)),
    );
    const isClean = denied.every(({ address }) => !shown.has(nameOfFilePage(address)));
    if (isThere && isClean && !isRenamed) {
      // Also one that only the first answer denied is named as gone.
      if (denied.length > 0) step.bar(listed, [...isDenied]);
      return answer;
    }
    const lost = isRenamed ? [] : gone.map(({ address }) => ({ address, code: NO_LICENCE }));
    return stays([...denied, ...lost]);
  };

  const readArticle = async (listed: string, pageId: number | undefined): Promise<Answered> => {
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
      const there = await picturesOf(read.pictures, pageId, listed);
      const { hashes: pictures = {}, credits = {}, lost = [] } = there ?? {};
      const number = { pageId, ...(revision === null ? {} : { revision }) };
      const names = Object.keys(pictures);
      if (names.length === 0) return toInput(listed, read, lost, number);
      // Read once more, now that it is known which pictures there are.
      const input = await tools
        .read(page, { ...about, pictures, credits }, context.signal)
        .then((last) => toInput(listed, last, lost, number))
        .catch((error: unknown) => {
          if (!(error instanceof PageUnread)) throw error;
          return { leftOut: error.leftOut };
        });
      // With what is said of its pictures it may be too much. The article is worth more than they are.
      if ("leftOut" in input && input.leftOut !== "too-large") step.leaveOpen(listed);
      return "leftOut" in input
        ? toInput(listed, read, [...lost, ...names.map(() => MISSING)], number)
        : input;
    } catch (error) {
      if (!(error instanceof PageUnread)) throw error;
      return { leftOut: error.leftOut };
    }
  };

  await readList(
    context,
    step,
    async (listed, pageId) => {
      const answer = checked(listed, await readArticle(listed, pageId));
      // One that was not read may still be asked about with its old text (`outOf`).
      if (typeof answer === "string" || !("leftOut" in answer)) told.delete(listed);
      return answer;
    },
    staysOf,
    outOf,
  );
}

const licenceOfWiki = (covering: SiteLicence | null) => covering?.name ?? covering?.address ?? null;

const MISSING = "picture-missing" as const;
const NOT_FREE = "picture-not-free" as const;
const NO_LICENCE = "picture-no-licence" as const;

/** What the wiki says of a file: it may be shown, or not, and why; or it has none of this name. */
type Said = "free" | "gone" | Without[number]["code"];

const verdictOf = ({ isFree, licence }: Rights, covering: SiteLicence | null) => {
  if (!isFree) return NOT_FREE;
  return (licence ?? licenceOfWiki(covering)) === null ? NO_LICENCE : "free";
};

/** An article that has not changed, with the pictures it shows in the state in use. */
interface Again {
  /** It lacks others that may come now: it is read again for these, and not for a licence. */
  readonly isOpen: boolean;
  readonly credits: readonly PictureCredit[];
}

interface ToldOfPictures {
  /** Whether the wiki has answered for all of them. */
  readonly isWhole: boolean;
  /** What it said, by the names of the files, also when there is more it did not say. */
  readonly says: ReadonlyMap<string, Said>;
  /** Those that may be shown, but did not come. */
  readonly missing: ReadonlySet<string>;
}

/** An article without a picture. */
const NOTHING_TOLD: ToldOfPictures = { isWhole: true, says: new Map(), missing: new Set() };

/**
 * Which pictures of an article may come along, each with the licence that is shown below it: its own, or that of the wiki when somebody has said that it covers them, too
 * (`covering`). What is marked as not free never does. A file that is left out counts once, however often it is shown.
 */
export function allowed(
  addresses: readonly string[],
  { files, isWhole }: Awaited<ReturnType<MediaWiki["files"]>>,
  covering: SiteLicence | null,
): {
  readonly files: ReadonlyMap<string, WikiFile & { readonly licence: string }>;
  readonly lost: LostPicture[];
  /** The pages of the files that their licence keeps out. */
  readonly barred: string[];
} {
  const ofWiki = licenceOfWiki(covering);
  const taken = new Map<string, WikiFile & { readonly licence: string }>();
  const lost = new Map<string, LostPicture>();
  const barred = new Set<string>();
  for (const address of addresses) {
    const name = fileNameIn(address) ?? address;
    const file = files.get(name);
    const licence = file?.licence ?? ofWiki;
    if (file !== undefined && (!file.isFree || licence === null)) barred.add(file.filePage);
    // One that is no file of the wiki has nothing that covers it.
    if (file === undefined) lost.set(name, isWhole ? "picture-no-licence" : MISSING);
    else if (!file.isFree) lost.set(name, "picture-not-free");
    else if (licence === null) lost.set(name, "picture-no-licence");
    // The first page of a manual in the place of the seventh would be worse than none.
    else if (isPartOfFile(address)) lost.set(address, MISSING);
    else taken.set(address, { ...file, licence, address: signOf(address, file) ?? file.address });
  }
  return { files: taken, lost: [...lost.values()], barred: [...barred] };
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
