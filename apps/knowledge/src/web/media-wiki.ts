import { z } from "zod";
import type { SitePage } from "../reading/html-page";
import type { LeftOut, Site } from "./site";

// The interface of a MediaWiki (`api.php`, #662): what the wiki is, its list of articles with their revisions, and one finished article after the other. Every
// question goes through `Site.ask`, so all rules of a site hold for it. What comes back is as foreign as a page: strict shapes, limits, and addresses only of this site.

/** So many entries come at once at most; the interface may give fewer. */
const AT_ONCE = 500;
const LIST_BYTES = 4 * 1024 * 1024;
const ARTICLE_BYTES = 10 * 1024 * 1024;
/** Questions for one list. A list that never ends is none. */
const MOST_STEPS = 2000;
/** Stands for the title while an address is put together. */
const PLACE = "c4visual-title";
/** Seconds the database of the wiki may be behind; when it is more, it has other work than us. */
const MAX_LAG = 5;
const REST_MS = 5000;

const text = z.string().max(4000);
const Failure = z.object({ error: z.object({ code: z.string().max(200) }) });

const Facts = z.object({
  query: z.object({
    general: z.object({
      generator: text.optional(),
      server: text,
      articlepath: text,
      lang: text.optional(),
      case: text.optional(),
    }),
    namespaces: z.record(
      z.string(),
      z.object({ id: z.int(), name: text, content: z.boolean().optional() }),
    ),
    rightsinfo: z.object({ url: text.optional(), text: text.optional() }).optional(),
  }),
});

const More = z.record(z.string(), z.union([text, z.number()])).optional();
const ListAnswer = z.object({
  continue: More,
  query: z
    .object({
      pages: z
        .array(
          z.object({
            pageid: z.int().positive().optional(),
            title: text,
            lastrevid: z.int().positive().optional(),
            pagelanguage: text.optional(),
            redirects: z.array(z.object({ title: text })).optional(),
          }),
        )
        .max(AT_ONCE * 2),
    })
    .optional(),
});
const Article = z.object({
  parse: z.object({
    title: text,
    pageid: z.int().positive(),
    revid: z.int().positive().optional(),
    text: z.string(),
  }),
});

export interface NameSpace {
  readonly id: number;
  /** Empty for the main one. */
  readonly name: string;
  /** The wiki counts its pages as content. */
  readonly isContent: boolean;
}

export interface MediaWikiFacts {
  /** With `$1` in the place of the title, `https://wiki.example.com/wiki/$1`. */
  readonly articles: string;
  readonly language: string | null;
  readonly nameSpaces: readonly NameSpace[];
  /** What it says about the rights to its texts. */
  readonly licence: { readonly name: string | null; readonly address: string | null } | null;
}

export interface ListedArticle {
  readonly pageId: number;
  readonly title: string;
  readonly address: string;
  readonly revision: string;
  /** What the wiki says it is written in. */
  readonly language: string | null;
}

export interface ListPart {
  readonly articles: readonly ListedArticle[];
  /** From the address of a redirect to that of its article. */
  readonly redirects: readonly (readonly [string, string])[];
}

export interface ReadArticle {
  readonly pageId: number;
  readonly title: string;
  readonly revision: string | null;
  /** The finished article as HTML, as foreign as any page. */
  readonly html: string;
}

type Asker = Pick<
  Site<never>,
  "ask" | "origin" | "hasAnswered" | "failedOnce" | "refusedOnce" | "rest"
>;
type NoAnswer = { readonly leftOut: LeftOut; readonly again?: true };

export class MediaWiki {
  readonly #site: Asker;
  readonly #interface: string;
  readonly facts: MediaWikiFacts;

  private constructor(site: Asker, address: string, facts: MediaWikiFacts) {
    this.#site = site;
    this.#interface = address;
    this.facts = facts;
  }

  /**
   * Asks the interface at `address` what the wiki is. `undefined` when there is none for us: it lies on another host, `robots.txt` forbids it, or it does not answer
   * as one. The site is then read page by page.
   *
   * @throws SiteClosed
   */
  static async open(site: Asker, address: string): Promise<MediaWiki | undefined> {
    if (!URL.canParse(address) || new URL(address).origin !== site.origin) return undefined;
    const found = await question(site, address, Facts, {
      ...{ action: "query", meta: "siteinfo", siprop: "general|namespaces|rightsinfo" },
    });
    if ("leftOut" in found) return undefined;
    const { general, namespaces, rightsinfo } = found.answer.query;
    // `//wiki.example.com` in some wikis; an interface that names another host is not the one of this site.
    if (!URL.canParse(general.server, site.origin) || !general.articlepath.includes("$1"))
      return undefined;
    // As `URL` writes it: a path may have letters that stand in no address.
    const path = general.articlepath.replace("$1", () => PLACE);
    const { origin } = new URL(general.server, site.origin);
    if (origin !== site.origin || !path.startsWith("/") || !URL.canParse(origin + path))
      return undefined;
    const articles = new URL(origin + path).href.replace(PLACE, () => "$1");
    if (!articles.startsWith(`${origin}/`) || !articles.includes("$1")) return undefined;
    const licence = {
      name: rightsinfo?.text?.slice(0, 300) || null,
      address: https(rightsinfo?.url, site.origin),
    };
    return new MediaWiki(site, address, {
      articles,
      language: general.lang !== undefined && isLanguage(general.lang) ? general.lang : null,
      nameSpaces: Object.values(namespaces)
        .filter(({ id }) => isOfArticles(id))
        .map(({ id, name, content }) => ({ id, name, isContent: content === true || id === 0 }))
        .sort((a, b) => a.id - b.id),
      licence: licence.name === null && licence.address === null ? null : licence,
    });
  }

  /**
   * The articles of a name space in parts, and with them the redirects that lead to them. An interface that stops in the middle throws `SiteClosed` in the end or answers
   * `leftOut`: then the list is not whole, and nobody may take it for that.
   *
   * @throws SiteClosed
   */
  async *articles(nameSpace: number): AsyncGenerator<ListPart | NoAnswer> {
    const list = this.#list(ListAnswer, {
      ...{ generator: "allpages", gapnamespace: String(nameSpace), gapfilterredir: "nonredirects" },
      ...{ gaplimit: String(AT_ONCE), prop: "info|redirects", rdprop: "title", rdlimit: "max" },
    });
    for await (const part of list) {
      if ("leftOut" in part) return yield part;
      const pages = part.answer.query?.pages ?? [];
      yield {
        // One with many redirects comes several times, and only the first time with all that is said of it.
        articles: pages.flatMap(({ pageid, title, lastrevid, pagelanguage }) =>
          pageid === undefined || lastrevid === undefined
            ? []
            : [
                {
                  ...{ pageId: pageid, title, address: this.addressOf(title) },
                  ...{ revision: String(lastrevid), language: pagelanguage?.toLowerCase() ?? null },
                },
              ],
        ),
        redirects: pages.flatMap(({ title, redirects = [] }) =>
          redirects.map((from) => [this.addressOf(from.title), this.addressOf(title)] as const),
        ),
      };
    }
  }

  /** @throws SiteClosed */
  async article(pageId: number, address: string): Promise<ReadArticle | NoAnswer> {
    const found = await question(
      this.#site,
      this.#interface,
      Article,
      {
        ...{ action: "parse", pageid: String(pageId), prop: "text|revid" },
        ...{ disableeditsection: "1", disabletoc: "1", disablelimitreport: "1" },
      },
      { bytes: ARTICLE_BYTES, article: address },
    );
    if ("leftOut" in found) return found;
    const { title, pageid, revid, text: html } = found.answer.parse;
    // It has to be the one that was asked for.
    if (pageid !== pageId) return { leftOut: "unreadable" };
    return { pageId, title, revision: revid === undefined ? null : String(revid), html };
  }

  addressOf(title: string): string {
    return articleAddress(this.facts.articles, title);
  }

  async *#list<Shape extends z.ZodType<{ continue?: Record<string, string | number> | undefined }>>(
    shape: Shape,
    asked: Readonly<Record<string, string>>,
  ): AsyncGenerator<{ readonly answer: z.infer<Shape> } | NoAnswer> {
    let more: Record<string, string> = {};
    const seen = new Set<string>();
    for (let step = 0; step < MOST_STEPS; step++) {
      const found = await question(this.#site, this.#interface, shape, {
        ...{ action: "query", ...asked, ...more },
      });
      yield found;
      if ("leftOut" in found) return;
      const next = found.answer.continue;
      if (next === undefined) return;
      more = Object.fromEntries(Object.entries(next).map(([name, value]) => [name, String(value)]));
      const mark = JSON.stringify(more);
      // The same place again: it would go on for ever.
      if (seen.has(mark)) break;
      seen.add(mark);
    }
    yield { leftOut: "unreadable" };
  }
}

/** A code as the contract with the server has it, `de`, `pt-br`, `zh-hans`. */
export const isLanguage = (code: string) => /^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,2}$/.test(code);

// ---------------------------------------------------------------------------------------------------------- page by page

type Head = SitePage["head"]["mediaWiki"];

/** Whether the page with this head is an article in the language that is read. One that does not say is taken for one. */
export function isArticlePage(head: Head, language: string | null): boolean {
  if (head === undefined) return true;
  const { nameSpace = 0, language: own = language } = head;
  return isOfArticles(nameSpace) && (language === null || own === null || own === language);
}

/** The names of pages that are no articles, in English, which every wiki knows, and in German. A name that may as well be a title is not among them. */
const NO_ARTICLES =
  /^(?:special|spezial|media|talk|diskussion|user|benutzer|benutzerin|file|datei|mediawiki|template|vorlage|category|kategorie|(?:user|project|file|mediawiki|template|help|category|portal|benutzer|datei|vorlage|hilfe|kategorie)[ _](?:talk|diskussion)):/i;

/** So many languages below one title, and they are translations: `Input/id` alone is an article. */
const TRANSLATIONS = 3;

/**
 * Those that may be articles in the language that is read, before they are asked for: many wikis have a talk page and fifty translations beside each. What is left over is told by
 * the page itself.
 */
export function maybeArticles(
  articles: string,
  addresses: readonly string[],
  language: string | null,
): string[] {
  const named = addresses.map((address) => {
    const name = nameIn(articles, address.split("#", 1)[0] as string) ?? "";
    // `Page/de`, as the extension for translations names them.
    const [, base, code] = /^(.+)\/([a-z]{2,3}(?:-[a-z]{2,8})?)$/.exec(name) ?? [];
    return {
      address,
      name,
      base,
      code: code !== undefined && isLanguageName(code) ? code : undefined,
    };
  });
  const codes = new Map<string, Set<string>>();
  for (const { base, code } of named)
    if (base !== undefined && code !== undefined)
      codes.set(base, (codes.get(base) ?? new Set()).add(code));
  return named.flatMap(({ address, name, base = "", code }) => {
    const isTranslation =
      code !== undefined && code !== language && (codes.get(base)?.size ?? 0) >= TRANSLATIONS;
    return NO_ARTICLES.test(name) || isTranslation ? [] : [address];
  });
}

const names = new Intl.DisplayNames("en", { type: "language", fallback: "none" });

function isLanguageName(code: string): boolean {
  try {
    return names.of(code) !== undefined;
  } catch {
    return false;
  }
}

/** The title in an address, as it stands there. */
function nameIn(articles: string, address: string): string | undefined {
  const [before = "", after = ""] = articles.split("$1");
  if (!address.startsWith(before) || !address.endsWith(after)) return undefined;
  try {
    return decodeURIComponent(address.slice(before.length, address.length - after.length));
  } catch {
    return undefined;
  }
}

/**
 * Where the articles of a wiki stand, told by one of them: its own address, or a link to itself, as every page has one; the first may be that of a redirect. `null` when none of them
 * ends with its name.
 */
export function articlesOf(addresses: readonly string[], pageName: string): string | null {
  const written = articleAddress("https://x.example/$1", pageName).slice(
    "https://x.example/".length,
  );
  const found = addresses.flatMap((address) => {
    const [before = ""] = address.split("#", 1);
    return !before.includes("?") && before.endsWith(`/${written}`)
      ? [`${before.slice(0, before.length - written.length)}$1`]
      : [];
  });
  // A subpage may have the same name: the shortest path is that of all.
  return found.sort((a, b) => a.length - b.length)[0] ?? null;
}

/** Talk pages have odd numbers; special pages, users, files, templates, messages, help on the wiki itself and programs are no articles. */
function isOfArticles(id: number): boolean {
  return id >= 0 && id % 2 === 0 && ![2, 6, 8, 10, 14, 828].includes(id);
}

/**
 * The address of the article `title`, as the wiki writes it: page by page and over the interface an article has the same one. MediaWiki leaves some signs as they
 * are that `encodeURIComponent` does not.
 */
export function articleAddress(articles: string, title: string): string {
  // Half a sign, which no address takes, comes only from a broken answer.
  const name = title.toWellFormed().trim().replace(/[ _]+/g, "_");
  const written = encodeURIComponent(name)
    .replace(/%(?:3B|40|24|2C|2F|3A)/g, (sign) => decodeURIComponent(sign))
    .replaceAll("'", "%27");
  const address = articles.replace("$1", () => written);
  return new URL(address).href;
}

/** One question, asked once more when the interface only wants us to wait. */
async function question<Shape extends z.ZodType>(
  site: Asker,
  address: string,
  shape: Shape,
  asked: Readonly<Record<string, string>>,
  { bytes = LIST_BYTES, article }: { readonly bytes?: number; readonly article?: string } = {},
): Promise<{ readonly answer: z.infer<Shape> } | NoAnswer> {
  const url = new URL(address);
  const all = { ...asked, format: "json", formatversion: "2", maxlag: String(MAX_LAG) };
  for (const [name, value] of Object.entries(all)) url.searchParams.set(name, value);
  for (let round = 0; ; round++) {
    const found = await site.ask(url.href, bytes, article);
    if ("leftOut" in found) return found;
    const said = jsonOf(found.body);
    const failure = Failure.safeParse(said);
    if (failure.success) {
      const { code } = failure.data.error;
      if (/^(?:missingtitle|nosuchpageid|nosuchrevid|pagecannotexist)$/.test(code)) {
        site.hasAnswered();
        return { leftOut: "not-found" };
      }
      if (!/^(?:maxlag|ratelimited|readonly|internal_api_error)/.test(code))
        return site.refusedOnce();
      const wait = Number(found.headers.get("retry-after") ?? "");
      if (round > 0 || !site.rest(wait > 0 ? wait * 1000 : REST_MS)) return site.failedOnce();
      continue;
    }
    const answer = shape.safeParse(said);
    if (!answer.success) return site.failedOnce();
    site.hasAnswered();
    return { answer: answer.data };
  }
}

function jsonOf(body: Buffer): unknown {
  try {
    return JSON.parse(body.toString("utf8"));
  } catch {
    return undefined;
  }
}

function https(address: string | undefined, origin: string): string | null {
  if (address === undefined || address === "" || !URL.canParse(address, origin)) return null;
  const url = new URL(address, origin);
  const isWeb = url.protocol === "https:" || url.protocol === "http:";
  return isWeb && url.href.length <= 2000 ? url.href : null;
}
