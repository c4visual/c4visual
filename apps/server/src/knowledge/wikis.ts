import type { KnowledgeOriginal } from "@c4visual/api-contract";
import { inArray } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { knowledgeSites } from "../db/schema.ts";

// Which wiki a page belongs to (#942). A host may have several, one for each language or version, and all of them have a page 42 and a „Hauptseite“. So a wiki is where its articles
// stand: `https://wiki.example.com/de/$1`, with `$1` in the place of the title. A reading page by page may not know that: then all there is of the wiki is the folder in which one of
// its pages stands, `https://wiki.example.com/de/`, which is that of a subpage as well.

/** Where the articles of the wiki stand that each of these states was read from; `null` when the reading could not tell, or was none of a wiki. */
export async function articlesOf(
  tx: Database,
  states: readonly string[],
): Promise<(state: string) => string | null> {
  const rows = await tx
    .select({ state: knowledgeSites.state, mediaWiki: knowledgeSites.mediaWiki })
    .from(knowledgeSites)
    .where(inArray(knowledgeSites.state, [...states]));
  const found = new Map(rows.map(({ state, mediaWiki }) => [state, mediaWiki?.articles ?? null]));
  return (state) => found.get(state) ?? null;
}

/** The wiki of a page, or the folder of the page when its reading did not know where the articles stand. `null`: no page of a wiki. */
export function wikiOf(original: KnowledgeOriginal, articles: string | null): string | null {
  if (original.kind !== "web" || !URL.canParse(original.url)) return null;
  return articles ?? folderOf(original.url);
}

const folderOf = (address: string) => {
  const { origin, pathname } = new URL(address);
  return `${origin}${pathname.slice(0, pathname.lastIndexOf("/") + 1)}`;
};

const isPath = (wiki: string) => wiki.includes("$1");
/** Before 0.6.6 only the host was written down of a page that was taken out. */
const isHost = (wiki: string) => !wiki.includes("://");

export const hostOf = (wiki: string) => (isHost(wiki) ? wiki : new URL(wiki).host);

/** What tells the wiki of a page: `wikiOf`, or the host only, and the page's own address. */
export interface OfWiki {
  readonly wiki: string;
  readonly reference: string;
}

/** The path of the articles, as far as it is known: right in a folder a page stands for sure. */
const pathOf = ({ wiki, reference }: OfWiki) => {
  if (isPath(wiki)) return wiki;
  return `${isHost(wiki) && URL.canParse(reference) ? folderOf(reference) : wiki}$1`;
};

/** Whether two pages are of the same wiki, as far as that is certain. */
export function isSameWiki(removed: OfWiki, page: OfWiki): boolean {
  if (hostOf(removed.wiki) !== hostOf(page.wiki)) return false;
  // The address stands right where the articles do, whatever they are written like.
  if (isHost(removed.wiki) && isPath(page.wiki))
    return titleIn(page.wiki, removed.reference)?.includes("/") === false;
  return pathOf(removed) === pathOf(page);
}

/** Whether two pages with the same number may be the same one, of a wiki that has moved or in another version of it, or because one of the two does not say enough of its wiki. */
export function mayBeSamePage(removed: OfWiki, page: OfWiki): boolean {
  if (hostOf(removed.wiki) !== hostOf(page.wiki)) return false;
  // Nobody knows where the articles of one of them stand.
  const isVague = ({ wiki }: OfWiki) => !isPath(wiki) && !isHost(wiki);
  if (isVague(removed) || isVague(page)) return true;
  // A subpage of this wiki, or an article of another one whose path lies in it.
  if (isHost(removed.wiki) && titleIn(page.wiki, removed.reference) !== undefined) return true;
  const title = titleIn(page.wiki, page.reference);
  if (title === undefined) return false;
  return isPath(removed.wiki)
    ? titleIn(removed.wiki, removed.reference) === title
    : removed.reference.endsWith(title) && /[/=]$/.test(removed.reference.slice(0, -title.length));
}

/** The title in an address, as it is written there; `undefined` when no article of this wiki can stand there. */
function titleIn(wiki: string, address: string): string | undefined {
  const [before = "", after = ""] = wiki.split("$1");
  const isThere =
    address.length > before.length + after.length &&
    address.startsWith(before) &&
    address.endsWith(after);
  return isThere ? address.slice(before.length, address.length - after.length) : undefined;
}
