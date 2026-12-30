import type { MediaWikiRun } from "@c4visual/api-contract";
import { and, asc, eq, isNotNull, isNull, like, not, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import {
  knowledgePages,
  knowledgeSitePages,
  knowledgeSites,
  knowledgeStatePages,
} from "../db/schema.ts";
import {
  type Counts,
  compareWiki,
  type EditionComparison,
  freshAddress,
  writeAddresses,
} from "./addresses.ts";
import { dropPages, type StateRow } from "./rows.ts";
import { articlesOf } from "./wikis.ts";

// Articles of a MediaWiki that were moved (#836). An article keeps its number for good, whatever its title and so its web address become: by it a moved one is told from one that is
// gone and another that is new, and keeps the address people have linked to.

const pagesOf = (tx: Database, state: string) =>
  tx
    .select({
      ...{ key: knowledgeStatePages.key, address: knowledgeStatePages.address },
      ...{ page: knowledgeStatePages.page, readAt: knowledgeStatePages.readAt },
      ...{ pageId: knowledgePages.pageId, bytes: knowledgePages.bytes },
    })
    .from(knowledgeStatePages)
    .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
    .where(eq(knowledgeStatePages.state, state))
    .orderBy(asc(knowledgeStatePages.key));

type Article = Awaited<ReturnType<typeof pagesOf>>[number];

/** Whether both states were read from the same wiki: numbers mean nothing in another one, and one host may have several. */
async function isSameWiki(tx: Database, a: string, b: string): Promise<boolean> {
  const articles = await articlesOf(tx, [a, b]);
  return articles(a) !== null && articles(a) === articles(b);
}

/** Whether the numbers are still those of before: a wiki that was built anew has the same titles and gives each of them another number. */
function hasSameNumbers(now: readonly Article[], before: ReadonlyMap<string, Article>): boolean {
  let [same, other] = [0, 0];
  for (const { key, pageId } of now) {
    const earlier = before.get(key)?.pageId ?? null;
    if (earlier === null || pageId === null) continue;
    if (earlier === pageId) same++;
    else other++;
  }
  return same >= other;
}

/** The key of a row of `knowledge_site_pages` that is no page of the list, but an article that waits for its address: `waiting <address>`, with its number. */
const WAITING = "waiting ";
const isWaiting = like(knowledgeSitePages.key, `${WAITING}%`);

/** What is left of the list of a reading that has ended: the articles that wait, and page by page the redirects of a wiki, which links in its texts name (`linked`). */
export async function forgetList(
  tx: Database,
  state: string,
  mediaWiki: Pick<MediaWikiRun, "way"> | null,
): Promise<void> {
  const redirects = mediaWiki?.way === "pages" ? isNull(knowledgeSitePages.pageId) : undefined;
  await tx
    .delete(knowledgeSitePages)
    .where(and(eq(knowledgeSitePages.state, state), not(isWaiting), redirects));
}

/**
 * Leaves out of a state that is about to end the old copies of articles that were read at another title: such a copy stands at the title of somebody else by now, whom nobody could read,
 * and would show one article under the name of another, with an address of its own. Answers what the state has less.
 */
export async function leaveOutCopies(
  tx: Database,
  { id, base }: Pick<StateRow, "id" | "base">,
): Promise<{ readonly pages: number; readonly bytes: number }> {
  const none = { pages: 0, bytes: 0 };
  if (base === null || !(await isSameWiki(tx, id, base))) return none;
  const [old, now] = [await pagesOf(tx, base), await pagesOf(tx, id)];
  const before = new Map(old.map((one) => [one.key, one]));
  if (!hasSameNumbers(now, before)) return none;
  // What could not be read stands where it stood, with its day.
  const wasRead = ({ key, readAt }: Article) =>
    before.get(key)?.readAt.getTime() !== readAt.getTime();
  const readNow = new Set(now.filter(wasRead).map(({ pageId }) => pageId));
  const copies = now.filter(
    (one) => one.pageId !== null && !wasRead(one) && readNow.has(one.pageId),
  );
  if (copies.length === 0) return none;
  const keys = copies.map(({ key }) => key);
  await tx
    .delete(knowledgeStatePages)
    .where(
      and(
        eq(knowledgeStatePages.state, id),
        sql`${knowledgeStatePages.key} = any(${sql.param(keys)}::text[])`,
      ),
    );
  await dropPages(
    tx,
    copies.map(({ page }) => page),
  );
  return { pages: copies.length, bytes: copies.reduce((sum, { bytes }) => sum + bytes, 0) };
}

interface Moved {
  /** By the place of an article: its address, for each that does not have it yet. */
  readonly addresses: EditionComparison["addresses"];
  /** By the number of an article that the wiki has and this state does not: the address people have linked to. */
  readonly waiting: ReadonlyMap<number, string>;
}

/**
 * The addresses of a state of a wiki that come from its articles being the same as in the one in use, by their numbers. `undefined` when these say nothing: then an address belongs
 * to its title.
 */
export async function movedArticles(
  tx: Database,
  { id, base }: { readonly id: string; readonly base: string },
): Promise<Moved | undefined> {
  if (!(await isSameWiki(tx, id, base))) return undefined;
  const [old, now] = [await pagesOf(tx, base), await pagesOf(tx, id)];
  const before = new Map(old.map((one) => [one.key, one]));
  if (!hasSameNumbers(now, before)) return undefined;
  const numbered = Map.groupBy(
    old.filter(({ pageId }) => pageId !== null),
    ({ pageId }) => pageId as number,
  );
  const waitedFor = new Map(
    (
      await tx
        .select({ key: knowledgeSitePages.key, pageId: knowledgeSitePages.pageId })
        .from(knowledgeSitePages)
        .where(and(eq(knowledgeSitePages.state, base), isWaiting))
        .orderBy(asc(knowledgeSitePages.key))
    ).map(({ key, pageId }) => [pageId as number, key.slice(WAITING.length)]),
  );
  /** By the place of an article: the one it was. First those that stand where they stood; an article may be there twice. */
  const was = new Map<string, Pick<Article, "address">>();
  const taken = new Set<string>();
  const settled = new Set<number>();
  const settle = (one: Article, earlier: Pick<Article, "address">) => {
    was.set(one.key, earlier);
    taken.add(earlier.address);
    settled.add(one.pageId as number);
  };
  for (const one of now) {
    const earlier = before.get(one.key);
    if (one.pageId !== null && earlier?.pageId === one.pageId) settle(one, earlier);
  }
  for (const one of now) {
    if (one.pageId === null || settled.has(one.pageId)) continue;
    // One that is not in use, since an update could not read it, has waited for this (#935).
    const waited = waitedFor.get(one.pageId);
    const earlier =
      numbered.get(one.pageId)?.[0] ?? (waited === undefined ? undefined : { address: waited });
    if (earlier !== undefined) settle(one, earlier);
  }
  // An article that is on the list and could not be read: its address waits for nobody else, or it would lead to another article for good.
  const listed = await tx
    .select({ pageId: knowledgeSitePages.pageId })
    .from(knowledgeSitePages)
    .where(and(eq(knowledgeSitePages.state, id), isNotNull(knowledgeSitePages.pageId)));
  const named = new Set(listed.map(({ pageId }) => pageId as number));
  const waiting = new Map<number, string>();
  for (const pageId of named) {
    if (settled.has(pageId)) continue;
    const earlier = numbered.get(pageId) ?? [];
    for (const { address } of earlier) taken.add(address);
    const address = earlier[0]?.address ?? waitedFor.get(pageId);
    if (address !== undefined) waiting.set(pageId, address);
  }
  // One that a list does not name the wiki has deleted, unless that list never came to its end.
  if (!(await isListWhole(tx, id)))
    for (const [pageId, address] of waitedFor)
      if (!settled.has(pageId) && !numbered.has(pageId)) waiting.set(pageId, address);
  for (const address of waiting.values()) taken.add(address);

  const addresses = new Map<string, string>();
  for (const one of now) {
    // The address of an article that is somewhere else by now never leads to the one that took its title.
    const address =
      was.get(one.key)?.address ??
      (taken.has(one.address) ? freshAddress({ id }, one.key) : one.address);
    if (address !== one.address) addresses.set(one.key, address);
  }
  return { addresses, waiting };
}

async function isListWhole(tx: Database, state: string): Promise<boolean> {
  const [site] = await tx
    .select({ isListed: knowledgeSites.isListed })
    .from(knowledgeSites)
    .where(eq(knowledgeSites.state, state));
  return site?.isListed === true;
}

/** At the end of a state of a wiki: gives its pages their addresses, and answers what its report has to say then. What is the same was counted when it came. */
export async function settleWiki(
  tx: Database,
  { id, base }: Pick<StateRow, "id" | "base">,
): Promise<Partial<Counts>> {
  if (base === null) return { gone: 0 };
  const moved = await movedArticles(tx, { id, base });
  if (moved !== undefined) {
    const { addresses, waiting } = moved;
    // First out of the way: two articles may have changed places, and no address may be there twice.
    await writeAddresses(tx, id, new Map([...addresses.keys()].map((key) => [key, `- ${key}`])));
    await writeAddresses(tx, id, addresses);
    const rows = [...waiting].map(([pageId, address]) => ({
      ...{ state: id, key: `${WAITING}${address}`, address, pageId, isDone: true },
    }));
    for (let at = 0; at < rows.length; at += 1000)
      await tx
        .insert(knowledgeSitePages)
        .values(rows.slice(at, at + 1000))
        .onConflictDoNothing();
  }
  const { added, changed, gone } = (await compareWiki(tx, { id, base })).counts;
  return { added, changed, gone };
}

/** The numbers of a prepared state of a wiki that lost pages, or whose state in use did. */
export async function countWiki(
  tx: Database,
  { id, base, status }: Pick<StateRow, "id" | "base" | "status">,
): Promise<Partial<Counts>> {
  if (status !== "filling") return (await compareWiki(tx, { id, base })).counts;
  // What is gone is known when it has ended.
  const { gone: _, ...counts } = (await compareWiki(tx, { id, base }, "key")).counts;
  return counts;
}
