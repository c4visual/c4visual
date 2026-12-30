import { asc, eq } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { knowledgePages, knowledgeStatePages } from "../db/schema.ts";
import { type EditionComparison, freshAddress } from "./addresses.ts";
import { wikiOf } from "./removed.ts";

// Articles of a MediaWiki that were moved (#836). An article keeps its number for good, whatever its title and so its web address become: by it a moved one is told from one that is
// gone and another that is new, and keeps the address people have linked to.

const articlesOf = (tx: Database, state: string) =>
  tx
    .select({
      ...{ key: knowledgeStatePages.key, address: knowledgeStatePages.address },
      ...{ pageId: knowledgePages.pageId, original: knowledgePages.original },
    })
    .from(knowledgeStatePages)
    .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
    .where(eq(knowledgeStatePages.state, state))
    .orderBy(asc(knowledgeStatePages.key));

type Article = Awaited<ReturnType<typeof articlesOf>>[number];

/** Numbers mean something only within one wiki. */
const nameOf = ({ pageId, original }: Article) =>
  pageId === null ? undefined : `${wikiOf(original)} ${pageId}`;

export interface MovedArticles extends Pick<EditionComparison, "addresses"> {
  /** What the numbers of a report, counted by places alone, have to change by. */
  readonly counts: Record<"added" | "changed" | "gone", number>;
}

/** The addresses of a state of a wiki that come from its articles being the same as in the one in use, by their numbers. */
export async function movedArticles(
  tx: Database,
  { id, base }: { readonly id: string; readonly base: string },
): Promise<MovedArticles> {
  const [old, now] = [await articlesOf(tx, base), await articlesOf(tx, id)];
  const before = new Map(old.map((one) => [one.key, one]));
  const places = new Set(now.map(({ key }) => key));
  const byName = new Map(old.flatMap((one) => [[nameOf(one), one] as const]));
  byName.delete(undefined);
  // An article that is there twice has its address where it stood before.
  const inPlace = new Set(
    now.flatMap((one) => {
      const name = nameOf(one);
      return name !== undefined && byName.get(name)?.key === one.key ? [name] : [];
    }),
  );
  /** By the place of an article: the one it was. */
  const was = new Map<string, Article>();
  const taken = new Set<string>();
  for (const one of now) {
    const name = nameOf(one);
    const earlier = name === undefined ? undefined : byName.get(name);
    if (name === undefined || earlier === undefined || taken.has(earlier.address)) continue;
    if (inPlace.has(name) && earlier.key !== one.key) continue;
    was.set(one.key, earlier);
    taken.add(earlier.address);
  }
  const addresses = new Map<string, string>();
  const counts = { added: 0, changed: 0, gone: 0 };
  /** Articles whose place another one has now. */
  const left = new Set<string>();
  for (const one of now) {
    const earlier = was.get(one.key);
    // The address of an article that is somewhere else by now never leads to the one that took its title.
    const address =
      earlier?.address ?? (taken.has(one.address) ? freshAddress({ id }, one.key) : one.address);
    if (address !== one.address) addresses.set(one.key, address);
    if (earlier === undefined || earlier.key === one.key) continue;
    left.add(earlier.key);
    if (!before.has(one.key)) {
      counts.added--;
      counts.changed++;
    }
    if (!places.has(earlier.key)) counts.gone--;
  }
  // At a place that an article has left another one is new, though something stood there before.
  for (const { key } of now)
    if (left.has(key) && !was.has(key)) {
      counts.changed--;
      counts.added++;
    }
  return { addresses, counts };
}
