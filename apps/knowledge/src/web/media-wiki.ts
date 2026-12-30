import { cleanForeignText } from "@c4visual/markdown";
import { z } from "zod";
import type { SitePage } from "../reading/html-page";
import { MAX_ADDRESS } from "./client";
import type { LeftOut, Site } from "./site";

// The interface of a MediaWiki (`api.php`, #662): what the wiki is, its list of articles with their revisions, and one finished article after the other. Every
// question goes through `Site.ask`, so all rules of a site hold for it. What comes back is as foreign as a page: strict shapes, limits, and addresses only of this site.

/** So many entries come at once at most; the interface may give fewer. */
const AT_ONCE = 500;
const LIST_BYTES = 4 * 1024 * 1024;
const ARTICLE_BYTES = 10 * 1024 * 1024;
/** It makes no more small pictures at once. */
const FILES_AT_ONCE = 50;
/** Pictures of one article that are asked for. */
const MOST_FILES = 500;
/** A screenshot can be read at this width; one that is smaller comes as it is, and a drawing (SVG) as a picture. */
const PICTURE_WIDTH = 1280;
/** Questions for one list. A list that never ends is none. */
const MOST_STEPS = 2000;
/** Stands for the title while an address is put together. */
const PLACE = "c4visual-title";
/** Seconds the database of the wiki may be behind; when it is more, it has other work than us. */
const MAX_LAG = 5;
const REST_MS = 5000;

const text = z.string().max(4000);
/** What need not be there, and is looked at only where it is a text. */
const said = text.optional().catch(undefined);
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
    repos: z
      .array(z.object({ url: said, thumbUrl: said }))
      .optional()
      .catch(undefined),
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
const FilesAnswer = z.object({
  continue: More,
  query: z
    .object({
      pages: z
        .array(
          z.object({
            title: text,
            imageinfo: z
              .array(
                z.object({
                  ...{ url: said, thumburl: said, descriptionurl: said },
                  extmetadata: z.unknown().optional(),
                }),
              )
              .optional(),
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
  /** Where its pictures lie, which may be a store on another host. */
  readonly stores: readonly string[];
}

/** What the wiki says about the rights to a file. */
export interface Rights {
  /** `null`: it names none. */
  readonly licence: string | null;
  readonly isFree: boolean;
}

/** A picture of an article and what the wiki says about its rights. */
export interface WikiFile extends Rights {
  /** Where it lies, large enough to be read. */
  readonly address: string;
  /** Where the file itself lies. */
  readonly original: string | null;
  /** Its page in the wiki, with the licence and who made it. */
  readonly filePage: string;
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
      ...{
        action: "query",
        meta: "siteinfo|filerepoinfo",
        siprop: "general|namespaces|rightsinfo",
        friprop: "url|thumbUrl",
      },
    });
    if ("leftOut" in found) return undefined;
    const { general, namespaces, rightsinfo, repos = [] } = found.answer.query;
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
      name: plain(rightsinfo?.text, 300),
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
      stores: repos
        .flatMap(({ url, thumbUrl }) => [url, thumbUrl])
        .flatMap((store) => https(store, site.origin) ?? []),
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

  /**
   * The pictures of an article by the names of their files, {@link fileNameIn}. `isWhole`: otherwise there are more, of which nothing is known.
   *
   * @throws SiteClosed
   */
  async files(
    pageId: number,
    article: string,
    /** Said before each question: with long pauses they take minutes. */
    tell: () => Promise<void> = async () => {},
  ): Promise<{ readonly files: ReadonlyMap<string, WikiFile>; readonly isWhole: boolean }> {
    const files = new Map<string, WikiFile>();
    const list = this.#list(
      FilesAnswer,
      {
        ...{ pageids: String(pageId), generator: "images", gimlimit: String(FILES_AT_ONCE) },
        ...{ prop: "imageinfo", iiprop: "url|extmetadata", iiurlwidth: String(PICTURE_WIDTH) },
        iiextmetadatafilter: RIGHTS,
      },
      article,
    );
    let parts = 0;
    await tell();
    for await (const part of list) {
      if ("leftOut" in part) return { files, isWhole: false };
      for (const { title, imageinfo } of part.answer.query?.pages ?? []) {
        const [about] = imageinfo ?? [];
        const address = https(about?.thumburl ?? about?.url, this.#site.origin);
        if (about === undefined || address === null) continue;
        const { url, descriptionurl, extmetadata } = about;
        files.set(nameOfFile(title), {
          address,
          original: https(url, this.#site.origin),
          filePage: https(descriptionurl, this.#site.origin) ?? this.addressOf(title),
          ...rightsOf(extmetadata),
        });
      }
      if (++parts >= MOST_FILES / FILES_AT_ONCE) return { files, isWhole: false };
      await tell();
    }
    return { files, isWhole: true };
  }

  /**
   * The rights to files by their names, many with one question: for pictures that are there already, whose licence may be another one by now (#822). `undefined` for a file that the
   * wiki does not have any more; one it did not come to is missing in the answer.
   *
   * @throws SiteClosed
   */
  async rights(
    names: readonly string[],
    tell: () => Promise<void> = async () => {},
  ): Promise<ReadonlyMap<string, Rights | undefined>> {
    const found = new Map<string, Rights | undefined>();
    const room = MAX_ADDRESS - this.#interface.length - REST_OF_QUESTION;
    for (const some of inQuestions(names, room)) {
      await tell();
      const there = new Map<string, Rights>();
      let isWhole = true;
      const list = this.#list(FilesAnswer, {
        // `File` is the name every wiki knows for them, whatever its language.
        ...{ titles: some.map((name) => `File:${name}`).join("|"), prop: "imageinfo" },
        ...{ iiprop: "extmetadata", iiextmetadatafilter: RIGHTS },
      });
      for await (const part of list) {
        if ("leftOut" in part) isWhole = false;
        else
          for (const { title, imageinfo: [about] = [] } of part.answer.query?.pages ?? [])
            if (about !== undefined) there.set(nameOfFile(title), rightsOf(about.extmetadata));
        await tell();
      }
      for (const name of some) if (isWhole || there.has(name)) found.set(name, there.get(name));
      // It is the interface, and each more costs a pause.
      if (!isWhole) break;
    }
    return found;
  }

  addressOf(title: string): string {
    return articleAddress(this.facts.articles, title);
  }

  async *#list<Shape extends z.ZodType<{ continue?: Record<string, string | number> | undefined }>>(
    shape: Shape,
    asked: Readonly<Record<string, string>>,
    article?: string,
  ): AsyncGenerator<{ readonly answer: z.infer<Shape> } | NoAnswer> {
    let more: Record<string, string> = {};
    const seen = new Set<string>();
    for (let step = 0; step < MOST_STEPS; step++) {
      const all = { action: "query", ...asked, ...more };
      const found = await question(this.#site, this.#interface, shape, all, { article });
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

const RIGHTS = "LicenseShortName|UsageTerms|License|LicenseUrl|NonFree";
/** Letters of a question about files beside their titles, more than there are. */
const REST_OF_QUESTION = 400;

/** Names in parts, whose titles have at most `room` letters as they are written in an address. */
function* inQuestions(names: readonly string[], room: number): Generator<string[]> {
  let part: string[] = [];
  let length = 0;
  for (const name of names) {
    // As `URL` writes it, which is longer than `encodeURIComponent` has it; and the mark between two of them.
    const own = new URLSearchParams([["", `File:${name}|`]]).toString().length;
    if (part.length === FILES_AT_ONCE || (part.length > 0 && length + own > room)) {
      yield part;
      part = [];
      length = 0;
    }
    part.push(name);
    length += own;
  }
  if (part.length > 0) yield part;
}

/** The name of the file whose page stands at `address`, `…/wiki/Datei:Maske_1.png` or `…?title=Datei:Maske_1.png`, as in {@link fileNameIn}. */
export function nameOfFilePage(address: string): string | undefined {
  if (!URL.canParse(address)) return undefined;
  const { pathname, searchParams } = new URL(address);
  try {
    const title =
      searchParams.get("title") ??
      decodeURIComponent(pathname.slice(pathname.lastIndexOf("/") + 1));
    const name = title.includes(":") ? nameOfFile(title) : "";
    // Such a sign is in no name, and here it would begin another one.
    return name === "" || name.includes("|") ? undefined : name;
  } catch {
    return undefined;
  }
}

/** `Datei:Maske 1.png` as it stands in addresses, `Maske_1.png`. */
const nameOfFile = (title: string) =>
  title
    .slice(title.indexOf(":") + 1)
    .trim()
    .replaceAll(" ", "_");

/**
 * The name of the file a picture in an article shows, told by its address: `…/a/ab/Maske.png`, `…/thumb/a/ab/Maske.png/300px-Maske.png` or `thumb.php?f=Maske.png`. The address
 * itself is never asked for: what is fetched is the file whose licence is known.
 */
export function fileNameIn(address: string): string | undefined {
  const { pathname, searchParams } = new URL(address);
  const parts = pathname.split("/");
  const isProgram = parts.some((part) => /^thumb\.php$/i.test(part));
  const written = parts.includes("thumb") ? parts.at(-2) : parts.at(-1);
  try {
    const name = isProgram ? searchParams.get("f") : decodeURIComponent(written ?? "");
    return name?.replaceAll(" ", "_") || undefined;
  } catch {
    return undefined;
  }
}

/** Whether a picture shows only a part of its file: another page of a PDF, a language of a drawing, a moment of a film. The interface was asked for the first one. */
export function isPartOfFile(address: string): boolean {
  const { pathname, searchParams } = new URL(address);
  const [, before = ""] = /\/([^/]*?)\d+px-[^/]*$/.exec(pathname) ?? [];
  const page = searchParams.get("page") ?? "1";
  return (
    /(?:^|-)(?:page(?!1-)\d+-|lang|seek)/.test(before) || page !== "1" || searchParams.has("lang")
  );
}

/** Shown smaller than this it is a sign in a text, and stays one. */
const SIGN_WIDTH = 100;

/**
 * The address in the article, when it shows the file as a small sign: at its full width it would be as wide as the page. Only when it lies in the folder the wiki keeps for this very
 * file, `…/thumb/a/ab/Haken.svg/20px-Haken.svg.png` for `…/a/ab/Haken.svg`; an article can name any address.
 */
export function signOf(
  address: string,
  { original }: Pick<WikiFile, "original">,
): string | undefined {
  if (original === null) return undefined;
  const { origin, pathname, search } = new URL(address);
  const parts = pathname.split("/");
  const width = Number(/^(\d+)px-/.exec(parts.pop() ?? "")?.[1] ?? SIGN_WIDTH);
  const at = parts.lastIndexOf("thumb");
  if (search !== "" || at < 0 || width >= SIGN_WIDTH) return undefined;
  parts.splice(at, 1);
  const file = new URL(original);
  return file.origin === origin && file.pathname === parts.join("/") ? address : undefined;
}

/** Words of a licence that is none for us, should the wiki not have marked the picture. */
const NOT_FREE =
  /\b(?:fair[ -]?use|non[ -]?free|not[ -]free|all rights reserved|alle rechte vorbehalten|nicht[ -]?frei|unfrei|zitatrecht)\b/i;

/** A foreign text as one line that can be seen, without marks of HTML; `null` when nothing is left. It is cut first: its length is the wiki's choice. */
function plain(value: unknown, most: number): string | null {
  if (typeof value !== "string") return null;
  const text = cleanForeignText(value.slice(0, 1000).toWellFormed()).replace(/<[^<>]*>/g, " ");
  return text.replace(/\s+/g, " ").trim().slice(0, most).trim() || null;
}

/**
 * What the wiki says about the rights to a picture; who made it is not asked for (ADR-0053). Where that cannot be understood the picture counts as not free: a mark must not get lost
 * because something beside it is broken.
 */
function rightsOf(about: unknown): Rights {
  // An empty one comes as a list.
  if (about == null || (Array.isArray(about) && about.length === 0))
    return { licence: null, isFree: true };
  if (typeof about !== "object" || Array.isArray(about)) return { licence: null, isFree: false };
  const entries = new Map(Object.entries(about));
  const saidOf = (name: string): unknown => {
    const entry: unknown = entries.get(name);
    return typeof entry === "object" && entry !== null && "value" in entry ? entry.value : entry;
  };
  const all = ["LicenseShortName", "UsageTerms", "License", "LicenseUrl"].flatMap(
    (name) => plain(saidOf(name), 1000) ?? [],
  );
  const mark = saidOf("NonFree");
  const isUnmarked =
    mark == null ||
    (typeof mark !== "object" && /^(?:|0|false|no)$/i.test(String(mark).slice(0, 10)));
  return {
    licence: all[0]?.slice(0, 100).trim() ?? null,
    isFree: isUnmarked && !all.some((one) => NOT_FREE.test(one)),
  };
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
  {
    bytes = LIST_BYTES,
    article,
  }: { readonly bytes?: number; readonly article?: string | undefined } = {},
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
  url.username = "";
  url.password = "";
  const isWeb = url.protocol === "https:" || url.protocol === "http:";
  return isWeb && url.href.length <= 2000 ? url.href : null;
}
