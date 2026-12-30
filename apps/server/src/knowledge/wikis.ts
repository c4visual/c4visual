import type { KnowledgeOriginal } from "@c4visual/api-contract";
import { inArray } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { knowledgeSites } from "../db/schema.ts";

// Which wiki a page belongs to (#942). A host may have several, one for each language or version, and all of them have a page 42 and a „Hauptseite“. So a wiki is where its articles
// stand: `https://wiki.example.com/de/$1`, with `$1` in the place of the title. Two sources of the same wiki have the same, whichever way they are read.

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

/** The wiki of a page. When its reading could not tell where the articles stand, it is where this one stands. `null`: no page of a wiki. */
export function wikiOf(original: KnowledgeOriginal, articles: string | null): string | null {
  if (original.kind !== "web" || !URL.canParse(original.url)) return null;
  if (articles !== null) return articles;
  const { origin, pathname } = new URL(original.url);
  return `${origin}${pathname.slice(0, pathname.lastIndexOf("/") + 1)}$1`;
}

/** Whether it says where the articles stand; before 0.6.6 only the host was written down. */
export const isPath = (wiki: string) => wiki.includes("$1");

export const hostOf = (wiki: string) =>
  URL.canParse(wiki.replace("$1", "x")) ? new URL(wiki.replace("$1", "x")).host : wiki;

/** The title in an address, as it is written there; `undefined` when no article of this wiki can stand there. */
export function titleIn(wiki: string, address: string): string | undefined {
  const [before = "", after = ""] = wiki.split("$1");
  const isThere =
    address.length > before.length + after.length &&
    address.startsWith(before) &&
    address.endsWith(after);
  return isThere ? address.slice(before.length, address.length - after.length) : undefined;
}
