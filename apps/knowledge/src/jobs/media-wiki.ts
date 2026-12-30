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
    told.set(listed, { isWhole: false, barred: new Map(), missing: new Set() });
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
    const names = new Map(addresses.map((address) => [address, fileNameIn(address) ?? address]));
    const isOut = (name: string) => barred.includes(answer.files.get(name)?.filePage ?? "");
    told.set(listed, {
      isWhole: answer.isWhole,
      barred: new Map(
        [...names.values()].flatMap((name) =>
          isOut(name) ? [[name, answer.files.get(name)?.isFree ? NO_LICENCE : NOT_FREE]] : [],
        ),
      ),
      missing: new Set(
        [...files.keys()].flatMap((one) => (one in hashes ? [] : (names.get(one) ?? []))),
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
  /** The articles that are read again only because of a licence, with the files they show in the state in use: those that may stay, those that may not, and those the wiki has deleted. */
  const relicensed = new Map<string, Shown>();

  /** Asks for the licences of the pictures these articles show in the state in use, all with one question, and says what follows for each: whether its text may stay as it is, and which of its pictures may, may not, or are gone. */
  const lookUp = async (articles: Kept) => {
    const all = articles.map(({ address, credits, isOpen = false }) => ({
      ...{ address, isOpen },
      credits: credits.map((credit) => ({
        ...{ ...credit, name: nameOfFilePage(credit.address) },
        isElsewhere: new URL(credit.address).host !== new URL(start).host,
      })),
    }));
    const credits = all.flatMap((one) => one.credits);
    const open = [...new Set(credits.flatMap(({ name }) => name ?? []))].filter(
      (name) => !rights.has(name),
    );
    // One the interface did not come to stays as it is, and the next update asks again.
    if (open.length > 0 && unsaid < 2 && rights.size < MOST) {
      const said = await wiki.rights(open, () => step.tell());
      unsaid = said.size === open.length ? 0 : unsaid + 1;
      for (const [name, one] of said) rights.set(name, one);
    }
    hasStore ||= credits.some(
      ({ name, isElsewhere }) =>
        isElsewhere && name !== undefined && rights.get(name) !== undefined,
    );
    return all.map(({ address, credits, isOpen }) => {
      const files = new Map<string, string>();
      const gone = new Map<string, string>();
      const out: Without[number][] = [];
      let isSame = true;
      for (const { name, text, address: file, isElsewhere } of credits) {
        if (name === undefined) isSame = false;
        else files.set(name, file);
        if (name === undefined || !rights.has(name)) continue;
        const now = rights.get(name);
        if (now === undefined && isElsewhere && !hasStore) continue;
        const licence = now?.licence ?? licenceOfWiki(covering);
        const isOut = now?.isFree !== true || licence === null;
        if (isOut) files.delete(name);
        // One that is gone may have another name by now: only the article says so.
        if (now === undefined) gone.set(name, file);
        else if (isOut) out.push({ address: file, code: now.isFree ? NO_LICENCE : NOT_FREE });
        if (isOut || licence !== text) isSame = false;
      }
      return { address, isSame, isOpen, files, gone, out };
    });
  };

  const staysOf = async (kept: Kept) => {
    const stays = new Set<string>();
    // One that lacks other pictures is read all the same.
    for (const { address, isSame, ...shown } of await lookUp(kept))
      if (isSame && !shown.isOpen) stays.add(address);
      else relicensed.set(address, shown);
    return stays;
  };

  /** Of articles that have changed and could not be read: their old text stays, but not with a picture the wiki does not allow any more (#911). */
  const outOf = async (unread: Kept) => {
    try {
      const all = await lookUp(unread);
      return new Map(all.flatMap(({ address, out }) => (out.length === 0 ? [] : [[address, out]])));
    } catch (error) {
      // Behind articles that did not come this question may be the one too many. No answer is no reason to end an update that has come this far; if the site is closed, the next page says so.
      if (!(error instanceof SiteClosed)) throw error;
      return new Map<string, Without>();
    }
  };

  /**
   * An article that is read again only because of a licence, or because it lacks other pictures, must not lose anything else: it has not changed, so nobody would read it again. When a picture that may stay did not come
   * this time, or the article itself, the text in use stays, but without those the wiki does not allow any more (#902). It keeps the number of its revision, so the next update asks for the
   * licences of the others again.
   */
  const checked = (listed: string, answer: Answered): Answered => {
    const known = relicensed.get(listed);
    if (known === undefined || typeof answer === "string") return answer;
    const { files, gone } = known;
    const out = [...known.out];
    // Then it lacks what it lacked before, and the next update tries again.
    if ("leftOut" in answer && known.isOpen)
      return out.length === 0 ? answer : { without: out, unread: answer.leftOut };
    const { isWhole, barred, missing } = told.get(listed) ?? NOTHING_TOLD;
    // Otherwise nobody knows why a picture is not there, and it would go without a word.
    if ("text" in answer && isWhole) {
      const credits = creditsOf(answer.text) ?? [];
      const shown = new Set(credits.map(({ address }) => nameOfFilePage(address)));
      // It may be one of those that are gone, under its new name.
      const isRenamed =
        gone.size > 0 && [...missing].some((name) => !files.has(name) && !gone.has(name));
      if (!isRenamed && [...files.keys()].every((name) => shown.has(name) || barred.has(name)))
        return answer;
      for (const [name, address] of files) {
        const code = barred.get(name);
        if (code !== undefined) out.push({ address, code });
      }
      if (!isRenamed) for (const address of gone.values()) out.push({ address, code: NO_LICENCE });
    }
    return out.length === 0 ? "stays" : { without: out };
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
    async (listed, pageId) => checked(listed, await readArticle(listed, pageId)),
    staysOf,
    outOf,
  );
}

const licenceOfWiki = (covering: SiteLicence | null) => covering?.name ?? covering?.address ?? null;

const MISSING = "picture-missing" as const;
const NOT_FREE = "picture-not-free" as const;
const NO_LICENCE = "picture-no-licence" as const;

/** The files an article shows in the state in use, by their names, with the address of their credit. */
interface Shown {
  /** It lacks others that may come now: it is read again for these, and not for a licence. */
  readonly isOpen: boolean;
  readonly files: ReadonlyMap<string, string>;
  readonly gone: ReadonlyMap<string, string>;
  readonly out: Without;
}

interface ToldOfPictures {
  /** Whether the wiki has answered for all of them. */
  readonly isWhole: boolean;
  /** Those that may not be shown, and why. */
  readonly barred: ReadonlyMap<string, Without[number]["code"]>;
  /** Those that may, but did not come. */
  readonly missing: ReadonlySet<string>;
}

/** An article without a picture. */
const NOTHING_TOLD: ToldOfPictures = { isWhole: true, barred: new Map(), missing: new Set() };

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
