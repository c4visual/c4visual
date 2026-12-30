import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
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
import type { StateRow } from "./rows.ts";

// Articles of a MediaWiki that were moved (#836). An article keeps its number for good, whatever its title and so its web address become: by it a moved one is told from one that is
// gone and another that is new, and keeps the address people have linked to.

const articlesOf = (tx: Database, state: string) =>
  tx
    .select({
      ...{ key: knowledgeStatePages.key, address: knowledgeStatePages.address },
      pageId: knowledgePages.pageId,
    })
    .from(knowledgeStatePages)
    .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
    .where(eq(knowledgeStatePages.state, state))
    .orderBy(asc(knowledgeStatePages.key));

type Article = Awaited<ReturnType<typeof articlesOf>>[number];

/** Whether both states were read from the same wiki: numbers mean nothing in another one, and one host may have several. */
async function isSameWiki(tx: Database, a: string, b: string): Promise<boolean> {
  const rows = await tx
    .select({ mediaWiki: knowledgeSites.mediaWiki })
    .from(knowledgeSites)
    .where(inArray(knowledgeSites.state, [a, b]));
  const [one, other] = rows.map(({ mediaWiki }) => mediaWiki?.articles ?? null);
  return one != null && one === other;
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

/**
 * The addresses of a state of a wiki that come from its articles being the same as in the one in use, by their numbers. `undefined` when these say nothing: then an address belongs
 * to its title.
 */
export async function movedArticles(
  tx: Database,
  { id, base }: { readonly id: string; readonly base: string },
): Promise<EditionComparison["addresses"] | undefined> {
  if (!(await isSameWiki(tx, id, base))) return undefined;
  const [old, now] = [await articlesOf(tx, base), await articlesOf(tx, id)];
  const before = new Map(old.map((one) => [one.key, one]));
  if (!hasSameNumbers(now, before)) return undefined;
  const numbered = Map.groupBy(
    old.filter(({ pageId }) => pageId !== null),
    ({ pageId }) => pageId as number,
  );
  /** By the place of an article: the one it was. First those that stand where they stood; an article may be there twice. */
  const was = new Map<string, Article>();
  const taken = new Set<string>();
  const settled = new Set<number>();
  const settle = (one: Article, earlier: Article) => {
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
    const earlier = numbered.get(one.pageId)?.[0];
    if (earlier !== undefined) settle(one, earlier);
  }
  // An article that is on the list and could not be read: its address waits for nobody else, or it would lead to another article for good.
  const listed = await tx
    .select({ pageId: knowledgeSitePages.pageId })
    .from(knowledgeSitePages)
    .where(and(eq(knowledgeSitePages.state, id), isNotNull(knowledgeSitePages.pageId)));
  for (const { pageId } of listed)
    if (pageId !== null && !settled.has(pageId))
      for (const { address } of numbered.get(pageId) ?? []) taken.add(address);

  const addresses = new Map<string, string>();
  for (const one of now) {
    // The address of an article that is somewhere else by now never leads to the one that took its title.
    const address =
      was.get(one.key)?.address ??
      (taken.has(one.address) ? freshAddress({ id }, one.key) : one.address);
    if (address !== one.address) addresses.set(one.key, address);
  }
  return addresses;
}

/** At the end of a state of a wiki: gives its pages their addresses, and answers what its report has to say then. What is the same was counted when it came. */
export async function settleWiki(
  tx: Database,
  { id, base }: Pick<StateRow, "id" | "base">,
): Promise<Partial<Counts>> {
  if (base === null) return { gone: 0 };
  const addresses = await movedArticles(tx, { id, base });
  if (addresses !== undefined) {
    // First out of the way: two articles may have changed places, and no address may be there twice.
    await writeAddresses(tx, id, new Map([...addresses.keys()].map((key) => [key, `- ${key}`])));
    await writeAddresses(tx, id, addresses);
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
