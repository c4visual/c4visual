import { and, asc, eq, inArray, isNotNull } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import {
  knowledgePages,
  knowledgeSitePages,
  knowledgeSites,
  knowledgeStatePages,
} from "../db/schema.ts";
import { type EditionComparison, freshAddress } from "./addresses.ts";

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

export interface MovedArticles extends Pick<EditionComparison, "addresses"> {
  /** What the report says of the state, by articles instead of places. `changed`: what the number counted by places has to change by. */
  readonly counts: Record<"added" | "changed" | "gone", number>;
}

/**
 * The addresses of a state of a wiki that come from its articles being the same as in the one in use, by their numbers. `undefined` when these say nothing: then an address belongs
 * to its title.
 */
export async function movedArticles(
  tx: Database,
  { id, base }: { readonly id: string; readonly base: string },
): Promise<MovedArticles | undefined> {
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
  /** Articles of the state in use that are there still, at whatever place. */
  const stayed = new Set([...was.values()].map(({ key }) => key));
  let [added, changed] = [0, 0];
  for (const one of now) {
    const earlier = was.get(one.key);
    // The address of an article that is somewhere else by now never leads to the one that took its title.
    const address =
      earlier?.address ?? (taken.has(one.address) ? freshAddress({ id }, one.key) : one.address);
    if (address !== one.address) addresses.set(one.key, address);
    if (earlier !== undefined) {
      if (!before.has(one.key)) changed++;
      continue;
    }
    const there = before.get(one.key);
    if (there !== undefined && !stayed.has(there.key)) stayed.add(there.key);
    else {
      added++;
      // Something stood at this place, and it has moved away.
      if (there !== undefined) changed--;
    }
  }
  return { addresses, counts: { added, changed, gone: old.length - stayed.size } };
}
