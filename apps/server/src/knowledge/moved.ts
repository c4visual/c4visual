import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import {
  knowledgePages,
  knowledgeSitePages,
  knowledgeSites,
  knowledgeStatePages,
} from "../db/schema.ts";
import {
  type Counts,
  type EditionComparison,
  freshAddress,
  goneOf,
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

/** At the end of a state of a wiki: gives its pages their addresses, and answers what its report has to say then. */
export async function settleWiki(
  tx: Database,
  { id, base, report }: Pick<StateRow, "id" | "base" | "report">,
): Promise<Partial<Counts>> {
  const moved = base === null ? undefined : await movedArticles(tx, { id, base });
  if (moved === undefined) return { gone: await goneOf(tx, base, id) };
  const { addresses, counts } = moved;
  // First out of the way: two articles may have changed places, and no address may be there twice.
  await writeAddresses(tx, id, new Map([...addresses.keys()].map((key) => [key, `- ${key}`])));
  await writeAddresses(tx, id, addresses);
  return { ...counts, changed: Math.max(0, report.changed + counts.changed) };
}

/**
 * The numbers of a prepared state of a wiki from its pages, as `store` counts them while they come in: for one that lost pages. A page that could not be read
 * stands there as it was, with its day, and is none of them; without a picture that had to go it counts as changed.
 */
export async function countWiki(
  tx: Database,
  { id, base, status }: Pick<StateRow, "id" | "base" | "status">,
): Promise<Counts> {
  const { rows } = (await tx.execute(sql`
    select count(*) filter (where b.key is null)::int as added,
      count(*) filter (where b.page <> p.page)::int as changed,
      count(*) filter (where b.page = p.page and b.read_at <> p.read_at)::int as same
    from knowledge_state_pages p
    left join knowledge_state_pages b on b.state = ${base}::uuid and b.key = p.key
    where p.state = ${id}`)) as unknown as { rows: Counts[] };
  const byPlace = rows[0] ?? {};
  // What is gone, and what was moved, is known when it has ended.
  if (status === "filling" || base === null) return byPlace;
  const moved = await movedArticles(tx, { id, base });
  if (moved === undefined) return { ...byPlace, gone: await goneOf(tx, base, id) };
  const { added, changed, gone } = moved.counts;
  return { ...byPlace, added, changed: Math.max(0, (byPlace.changed ?? 0) + changed), gone };
}
