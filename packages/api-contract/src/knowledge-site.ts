import { z } from "zod";
import { KNOWLEDGE_BATCH_LIMITS, KnowledgePageInput, KnowledgeUnread } from "./knowledge";
import { IsoDateTime } from "./primitives";

// Reading a site on the internet (#662): what a person says and hears before the start, and what the knowledge container sends about it. The container's part is
// foreign input: strict shapes, fixed codes, and addresses the server checks again.

/** Why nothing (more) is read from a site; nobody can override it. `no-page`: at the start there is nothing that can be read. */
export const KNOWLEDGE_SITE_ENDS = [
  "robots",
  "robots-unreachable",
  "reserved",
  "bot-check",
  "too-slow",
  "unreachable",
  "no-page",
] as const;

/** What kept the container from an answer (`NotFetched` in apps/knowledge). */
export const KNOWLEDGE_FETCH_FAILURES = [
  "address",
  "host",
  "name",
  "not-public",
  "proxy",
  "connection",
  "certificate",
  "redirects",
  "elsewhere",
  "too-slow",
  "too-large",
  "type",
  "encoding",
] as const;

const closed = {
  closed: z.enum(KNOWLEDGE_SITE_ENDS),
  failure: z.enum(KNOWLEDGE_FETCH_FAILURES).optional(),
};

export const KnowledgeSiteClosed = z.object(closed);

export type KnowledgeSiteClosed = z.infer<typeof KnowledgeSiteClosed>;

/** An address as `URL` writes it, on one line; whether it belongs to the site is asked of {@link isPageOfSite}. */
const address = z
  .string()
  .max(KNOWLEDGE_BATCH_LIMITS.reference)
  .regex(/^https:\/\/[^\s/?#]+\/[^\s#]*$/, "Expected an https address");

/** What is read: every page below the address, with or without its pictures. */
export const KnowledgeSiteParameters = z.strictObject({ start: address, pictures: z.boolean() });

export type KnowledgeSiteParameters = z.infer<typeof KnowledgeSiteParameters>;

const interfaceAddress = address.regex(/^[^?#]+$/, "Expected an address without a question");
/** Where the articles of a wiki are, with `$1` in the place of the title. */
const articlePath = z
  .string()
  .max(500)
  .regex(/^https:\/\/[^\s/?#]+\/[^\s#$]*\$1[^\s#$]*$/, "Expected an address with $1");
const nameSpace = z.int().min(0).max(100_000);
/** As translated articles have it behind the last slash: `de`, `pt-br`, `zh-hans`. */
const languageCode = z.string().regex(/^[a-z]{2,3}(?:-[a-z0-9]{2,8}){0,2}$/, "Expected a language");

/** What a site says about the rights to its texts: a name, an address, or both. */
export const SiteLicence = z.strictObject({
  ...{ name: z.string().max(300).nullable(), address: z.string().max(2000).nullable() },
});

export type SiteLicence = z.infer<typeof SiteLicence>;

/** What an article itself names as its language, `pt-br`. */
const language = languageCode.nullable();
/** The article the look began at, by its own address: in the tree everything else stands below it. */
const home = address.nullable();

/**
 * A MediaWiki that is read page by page, because its interface is closed to us. Its articles are told by what their pages say: the address by their title, so that they keep it
 * whichever way they are read; `null` when that could not be told. Only those in its own language are read.
 */
const MediaWikiPages = z.strictObject({
  ...{ way: z.literal("pages"), articles: articlePath.nullable(), language, home },
});

/** What the look found when the site is a MediaWiki. */
export const MediaWikiLooked = z.discriminatedUnion("way", [
  z.strictObject({
    ...{
      way: z.literal("interface"),
      interface: interfaceAddress,
      articles: articlePath,
      language,
      home,
    },
    /** Those that hold articles. The name of the main one is empty. */
    nameSpaces: z
      .array(
        z.strictObject({
          ...{ id: nameSpace, name: z.string().max(200), isContent: z.boolean() },
          /** In the wiki's own language. */
          count: z.int().min(0),
          /** In others, with how many of each. */
          languages: z
            .array(z.strictObject({ code: languageCode, count: z.int().positive() }))
            .max(500),
        }),
      )
      .max(200),
    /** Otherwise the list was longer than the look, and all numbers are the least. */
    isWhole: z.boolean(),
    /** What the wiki says about the rights to its texts. */
    licence: SiteLicence.nullable(),
  }),
  MediaWikiPages,
]);

export type MediaWikiLooked = z.infer<typeof MediaWikiLooked>;

/** What a person chooses of a wiki that is read over its interface. `languages`: beside its own. */
export const MediaWikiChoice = z.strictObject({
  nameSpaces: z.array(nameSpace).min(1).max(200),
  languages: z.array(languageCode).max(500),
  /** Somebody has said that the licence of the wiki covers its pictures as well. Otherwise one that names no licence of its own is left out. */
  coversPictures: z.boolean().default(false),
});

export type MediaWikiChoice = z.infer<typeof MediaWikiChoice>;

/** How a MediaWiki is read. */
export const MediaWikiRun = z.discriminatedUnion("way", [
  MediaWikiChoice.omit({ coversPictures: true }).extend({
    /** The licence of the wiki as the person saw it who said that it covers the pictures, too. Should the wiki name another one, nobody has said that of it. */
    coveredBy: SiteLicence.nullable().default(null),
    ...{
      way: z.literal("interface"),
      interface: interfaceAddress,
      articles: articlePath,
      language,
      home,
    },
  }),
  MediaWikiPages,
]);

export type MediaWikiRun = z.infer<typeof MediaWikiRun>;

/** A host as `URL` writes it, with its port; only to be named to a person. */
export const PictureHost = z.string().regex(/^[a-z0-9._:[\]-]{1,260}$/, "Expected a host");

/** What the look before the start found. */
export const KnowledgeSiteLooked = z.strictObject({
  title: z.string().min(1).max(KNOWLEDGE_BATCH_LIMITS.title),
  /** Pages its map names below the address; `null`: it has none that says so. */
  pages: z.int().min(0).nullable(),
  /** Its articles have only addresses with a question mark, which are not read. */
  onlyQueries: z.boolean(),
  /** Addresses of the licences the page names. */
  licences: z.array(z.string().max(KNOWLEDGE_BATCH_LIMITS.reference)).max(10),
  /** Seconds between two requests. */
  pause: z.number().min(1).max(3600),
  /** Whether the file with reservations of rights could be asked for; `false`: an error kept us from it. */
  reservations: z.boolean(),
  /** Hosts where its pictures lie and which this install may not read from: these pictures will be missing. */
  pictureHosts: z.array(PictureHost).max(10).default([]),
  /** Missing in a look of the version before. */
  mediaWiki: MediaWikiLooked.nullable().default(null),
});

export type KnowledgeSiteLooked = z.infer<typeof KnowledgeSiteLooked>;

/** The one batch of a look. */
export const SiteLookBatch = z.union([KnowledgeSiteLooked, z.strictObject(closed)]);

export type SiteLookBatch = z.infer<typeof SiteLookBatch>;

export const SITE_BATCH_LIMITS = {
  /** Pages of one batch, so that one the server does not take costs little. */
  pages: 20,
  /** Addresses of one batch that lead on. */
  found: 5000,
  /** Addresses the container gets at once. */
  next: 50,
  /** Articles of the list of a MediaWiki in one batch. */
  articles: 500,
  /** Pictures that one article loses at once. */
  without: 2000,
} as const;

/** A step of the reading. `listed` is the address as the server gave it out; the page may have another one by a redirect. */
export const SiteBatch = z.strictObject({
  pages: z
    .array(
      z.strictObject({
        ...{ listed: address, page: KnowledgePageInput },
        /** Of a MediaWiki: the pages of the files that were left out because of their licence, so that the server knows which of them it had. */
        barred: z.array(z.string().max(4000)).max(500).optional(),
        /** Of a MediaWiki: pictures are missing that may come another day, so the next update reads the article once more, and only that one (#924). */
        isOpen: z.literal(true).optional(),
      }),
    )
    .max(SITE_BATCH_LIMITS.pages),
  unread: z
    .array(z.strictObject({ listed: address, code: KnowledgeUnread.shape.code }))
    .max(KNOWLEDGE_BATCH_LIMITS.references),
  /** Of a MediaWiki: articles of {@link SiteNext} `kept` that stay as they are, because the licences of their pictures are the same. */
  stays: z.array(address).max(KNOWLEDGE_BATCH_LIMITS.references).optional(),
  /**
   * Of a MediaWiki, an article of {@link SiteNext} `kept` that could not be read, or not with all that may stay: its text stays as it is, but for these pictures, by the addresses of their credits.
   * The wiki has just said that they are not free any more, or names no licence for them (#902). With `unread` it is one of `before`, which was not read and counts as such (#911).
   */
  without: z
    .strictObject({
      listed: address,
      unread: KnowledgeUnread.shape.code.optional(),
      files: z
        .array(
          z.strictObject({
            address: z.string().max(4000),
            code: z.enum(["picture-not-free", "picture-no-licence"]),
          }),
        )
        .min(1)
        .max(SITE_BATCH_LIMITS.without),
    })
    .optional(),
  /** What is no article for this reading, as a talk page or one in another language: done, and nobody misses it. */
  skipped: z.array(address).max(KNOWLEDGE_BATCH_LIMITS.references).optional(),
  found: z.array(z.string().max(4000)).max(SITE_BATCH_LIMITS.found),
  /** Of a MediaWiki: its list says which articles there are and in which revision, and no link adds one. */
  articles: z
    .array(
      z.strictObject({
        address,
        pageId: z.int().positive(),
        revision: z.string().regex(/^\d{1,20}$/, "Expected a number"),
      }),
    )
    .max(SITE_BATCH_LIMITS.articles)
    .optional(),
  /** Of a MediaWiki: its list is told from the beginning, and what was told before counts no more. */
  beginsList: z.literal(true).optional(),
  /** Of a MediaWiki: with this batch the list is whole. Until then nothing may be taken for gone. */
  isListed: z.literal(true).optional(),
  /** What the site says about its rights in this very run; `null`: nothing. */
  licence: SiteLicence.nullable().optional(),
  /** The site has closed: this is the last batch of the run. */
  closed: z.strictObject(closed).optional(),
});

export type SiteBatch = z.infer<typeof SiteBatch>;

/** The licence below a picture, and the page of its file. */
const KeptCredit = z.object({ text: z.string(), address: z.string() });

const KeptArticle = z.object({
  ...{ address, credits: z.array(KeptCredit).min(1) },
  /** Of one in `kept`: other pictures did not come last time (`isOpen` of a page), so it is read once more, and must not lose those it has. */
  isOpen: z.literal(true).optional(),
});

/** The addresses to read next, in their order; none: there is nothing left. */
export const SiteNext = z.object({
  addresses: z.array(address).max(SITE_BATCH_LIMITS.next),
  /** Of a MediaWiki, the number of each article, in the same order; empty for any other site. */
  pageIds: z.array(z.int().positive()).max(SITE_BATCH_LIMITS.next).default([]),
  /**
   * Those of them that have not changed since the state in use, with the licences their pictures stand under there: a licence can change without the article. Only when
   * one has, the article is read again.
   */
  kept: z.array(KeptArticle).max(SITE_BATCH_LIMITS.next).default([]),
  /** The others that the state in use has with pictures. Should such an article not be read, its old text stays, and only then the licences of its pictures are asked for (#911). */
  before: z.array(KeptArticle).max(SITE_BATCH_LIMITS.next).default([]),
});

export type SiteNext = z.infer<typeof SiteNext>;

/** Parts of an address that lead to signing in, editing and searching. */
const NO_PAGES =
  /^(?:log-?(?:in|out|on)|sign-?(?:in|up|out)|register|account|edit|search|suche|admin|wp-admin|wp-login\.php|cgi-bin|cdn-cgi|feed|rss)$/i;
const NO_HTML =
  /\.(?:pdf|zip|gz|tar|7z|exe|msi|dmg|png|jpe?g|gif|webp|svg|ico|css|js|mjs|json|xml|rss|txt|csv|docx?|xlsx?|pptx?|mp[34]|avi|mov|webm|woff2?|ttf)$/i;

/** `12.0` is a version and a folder, `index.html` a page in one. */
const FILE_OF_PAGE = /\.(?:[xs]?html?|php\d?|aspx?|jspx?|jsf|do|cgi|pl|cfm|md)$/i;

/** The folder of a site that is read: the one `start` stands in, or itself when it is one. */
function folderOf(start: string): string {
  const last = start.slice(start.lastIndexOf("/") + 1);
  return last === "" || FILE_OF_PAGE.test(last)
    ? start.slice(0, start.lastIndexOf("/") + 1)
    : `${start}/`;
}

/** Whether the page at `address` belongs to a reading of `start`: on the same host, below the same folder, and an address of an article. */
export function isPageOfSite(start: string, address: string): boolean {
  if (address === start) return true;
  if (/[?#\\]/.test(address) || address.length > KNOWLEDGE_BATCH_LIMITS.reference) return false;
  const folder = folderOf(start);
  if (!address.startsWith(folder)) return false;
  const parts = address.slice(folder.length).split("/");
  return !NO_HTML.test(address) && !parts.some((part) => NO_PAGES.test(part));
}

/** Whether `address` can be one of the articles of a wiki whose articles stand at `articles`. */
function isArticleOf(articles: string, address: string): boolean {
  const [before = "", after = ""] = articles.split("$1");
  return (
    address.length > before.length + after.length &&
    address.length <= KNOWLEDGE_BATCH_LIMITS.reference &&
    address.startsWith(before) &&
    address.endsWith(after) &&
    !address.includes("#")
  );
}

/**
 * Whether the page at `address` belongs to a reading. The start of a MediaWiki is one article among the others, so its folder says nothing: there the path of all articles
 * counts. Addresses with a question mark only when its interface gave them.
 */
export function isPageOfReading(
  { start, mediaWiki }: { readonly start: string; readonly mediaWiki: MediaWikiRun | null },
  address: string,
): boolean {
  if (mediaWiki === null || mediaWiki.articles === null) return isPageOfSite(start, address);
  if (!isArticleOf(mediaWiki.articles, address)) return false;
  if (mediaWiki.way === "interface") return true;
  // Where the articles stand at the root of the host, its programs stand beside them.
  const [before = ""] = mediaWiki.articles.split("$1");
  const isAtRoot = /^https:\/\/[^/]+\/$/.test(before);
  const name = address.slice(before.length);
  return !name.includes("?") && !(isAtRoot && /^[^/]*\.php(?:\/|$)/.test(name));
}

// ------------------------------------------------------------------------------------------------- for the form

/** Body of `lookAtKnowledgeSite`: the address as somebody copies it, also with the place on its page. */
export const LookAtKnowledgeSiteRequest = z.strictObject({
  start: z
    .string()
    .trim()
    .max(KNOWLEDGE_BATCH_LIMITS.reference)
    .regex(/^https:\/\/[^\s/]/i, "Expected an https address"),
  pictures: z.boolean(),
});

export type LookAtKnowledgeSiteRequest = z.infer<typeof LookAtKnowledgeSiteRequest>;

export const KnowledgeSiteLookParams = z.strictObject({ id: z.uuid(), look: z.uuid() });

/** `waiting`: the container has not answered yet. `failed`: it did not come to an answer, or nobody looks after it any more. */
export const KnowledgeSiteLook = z.object({
  id: z.uuid(),
  start: z.string(),
  pictures: z.boolean(),
  status: z.enum(["waiting", "looked", "closed", "failed"]),
  looked: z.object(KnowledgeSiteLooked.shape).nullable(),
  closed: KnowledgeSiteClosed.nullable(),
});

export type KnowledgeSiteLook = z.infer<typeof KnowledgeSiteLook>;

/** Starts what was looked at: nobody starts an address without having seen what the site says. */
export const StartKnowledgeSiteRequest = z.strictObject({
  look: z.uuid(),
  /** Needed when the look found a MediaWiki that is read over its interface, and only then. */
  mediaWiki: MediaWikiChoice.optional(),
});

export type StartKnowledgeSiteRequest = z.infer<typeof StartKnowledgeSiteRequest>;

/** How far the reading of a site is. */
export const KnowledgeSiteProgress = z.object({
  start: z.string(),
  pictures: z.boolean(),
  /** `reading`: a job waits or runs. `paused`: by a person, or because of `closed` or an error. */
  status: z.enum(["reading", "paused"]),
  /** Whether somebody has stopped it; otherwise it came to a stop by itself. */
  byPerson: z.boolean(),
  closed: KnowledgeSiteClosed.nullable(),
  /** Pages on the list that are still to be read. */
  left: z.int().min(0),
  /** Questions to the site this takes at least: one for each page, but for fifty of a MediaWiki of which only the licences of their pictures are asked. */
  questions: z.int().min(0),
  /** Seconds between two requests, as the look found it: what is left takes at least so long for each of them. */
  pause: z.number().min(1).max(3600),
  startedAt: IsoDateTime,
});

export type KnowledgeSiteProgress = z.infer<typeof KnowledgeSiteProgress>;

/** What the page of a source needs to offer reading a site. */
export const KnowledgeSiteResponse = z.object({
  /** The hosts the install may read from, as `wiki.example.com:443`; none: reading from the internet is off. */
  hosts: z.array(z.string()),
  container: z.boolean(),
  /** So many pages a source can hold (`C4V_KNOWLEDGE_MAX_PAGES`). */
  mostPages: z.int().positive(),
  /** The reading that fills the prepared state of this source; `null`: none does. */
  progress: KnowledgeSiteProgress.nullable(),
});

export type KnowledgeSiteResponse = z.infer<typeof KnowledgeSiteResponse>;
