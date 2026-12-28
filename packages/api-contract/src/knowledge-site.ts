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
} as const;

/** A step of the reading. `listed` is the address as the server gave it out; the page may have another one by a redirect. */
export const SiteBatch = z.strictObject({
  pages: z
    .array(z.strictObject({ listed: address, page: KnowledgePageInput }))
    .max(SITE_BATCH_LIMITS.pages),
  unread: z
    .array(z.strictObject({ listed: address, code: KnowledgeUnread.shape.code }))
    .max(KNOWLEDGE_BATCH_LIMITS.references),
  found: z.array(z.string().max(4000)).max(SITE_BATCH_LIMITS.found),
  /** The site has closed: this is the last batch of the run. */
  closed: z.strictObject(closed).optional(),
});

export type SiteBatch = z.infer<typeof SiteBatch>;

/** The addresses to read next, in their order; none: there is nothing left. */
export const SiteNext = z.object({ addresses: z.array(address).max(SITE_BATCH_LIMITS.next) });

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
export const StartKnowledgeSiteRequest = z.strictObject({ look: z.uuid() });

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
  /** Seconds between two requests, as the look found it: what is left takes at least so long. */
  pause: z.number().min(1).max(3600),
  startedAt: IsoDateTime,
});

export type KnowledgeSiteProgress = z.infer<typeof KnowledgeSiteProgress>;

/** What the page of a source needs to offer reading a site. */
export const KnowledgeSiteResponse = z.object({
  /** The hosts the install may read from, as `wiki.example.com:443`; none: reading from the internet is off. */
  hosts: z.array(z.string()),
  container: z.boolean(),
  /** The reading that fills the prepared state of this source; `null`: none does. */
  progress: KnowledgeSiteProgress.nullable(),
});

export type KnowledgeSiteResponse = z.infer<typeof KnowledgeSiteResponse>;
