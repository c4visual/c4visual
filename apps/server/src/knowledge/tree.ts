import { and, eq, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { knowledgeStatePages } from "../db/schema.ts";

// The tree of a state (ADR-0053 §2): what the sender says, as far as it is possible.

/** A page of a tree as it was sent, and as it stands. */
interface Placed {
  readonly key: string;
  readonly parent: string | null;
  readonly below: string | null;
  readonly children: number;
}

/**
 * The pages of a tree whose place or number of pages below is another one than written: each stands below the page it names, or at the top when
 * that one is missing or stands below it itself. Foreign input can say anything, and a page nobody can reach would be lost without a word.
 */
export function misplaced(pages: readonly Placed[]): Omit<Placed, "parent">[] {
  const parents = new Map(pages.map(({ key, parent }) => [key, parent]));
  const below = new Map<string, string | null>();
  for (const { key } of pages) {
    // Up to a page whose place is known, the top, or one of this way again: then the last step closes a ring and is left out.
    const way = new Set<string>();
    for (let at: string | null = key; at !== null && !below.has(at); ) {
      way.add(at);
      const up: string | null = parents.get(at) ?? null;
      const isPossible: boolean = up !== null && parents.has(up) && !way.has(up);
      if (!isPossible) below.set(at, null);
      at = isPossible ? up : null;
    }
    for (const step of way) if (!below.has(step)) below.set(step, parents.get(step) ?? null);
  }
  const children = new Map<string, number>();
  for (const up of below.values()) if (up !== null) children.set(up, (children.get(up) ?? 0) + 1);
  return pages.flatMap((page) => {
    const place = { below: below.get(page.key) ?? null, children: children.get(page.key) ?? 0 };
    return place.below === page.below && place.children === page.children
      ? []
      : [{ key: page.key, ...place }];
  });
}

/**
 * Puts the tree of a state right ({@link misplaced}). Worked out here and not in SQL: the database has no statistics of a new state, takes it for
 * one row, and a join of its pages with each other then lasts minutes.
 */
export async function settle(tx: Database, state: string): Promise<void> {
  const pages = await tx
    .select({
      key: knowledgeStatePages.key,
      parent: knowledgeStatePages.parent,
      below: knowledgeStatePages.below,
      children: knowledgeStatePages.children,
    })
    .from(knowledgeStatePages)
    .where(eq(knowledgeStatePages.state, state))
    .orderBy(knowledgeStatePages.key);
  const wrong = misplaced(pages);
  for (let at = 0; at < wrong.length; at += 1000) {
    const part = wrong.slice(at, at + 1000);
    const keys = sql.param(part.map(({ key }) => key));
    const places = sql.param(part.map(({ below }) => below));
    const counts = sql.param(part.map(({ children }) => children));
    const index = sql`array_position(${keys}::text[], ${knowledgeStatePages.key})`;
    await tx
      .update(knowledgeStatePages)
      .set({
        below: sql`(${places}::text[])[${index}]`,
        children: sql`(${counts}::int[])[${index}]`,
      })
      .where(
        and(
          eq(knowledgeStatePages.state, state),
          sql`${knowledgeStatePages.key} = any(${keys}::text[])`,
        ),
      );
  }
}

/** Another parent for some pages, as {@link settle} takes it from there. */
export async function reparent(
  tx: Database,
  state: string,
  parents: ReadonlyMap<string, string | null>,
): Promise<void> {
  const all = [...parents];
  for (let at = 0; at < all.length; at += 1000) {
    const part = all.slice(at, at + 1000);
    const keys = sql.param(part.map(([key]) => key));
    const ups = sql.param(part.map(([, up]) => up));
    await tx
      .update(knowledgeStatePages)
      .set({
        parent: sql`(${ups}::text[])[array_position(${keys}::text[], ${knowledgeStatePages.key})]`,
      })
      .where(
        and(
          eq(knowledgeStatePages.state, state),
          sql`${knowledgeStatePages.key} = any(${keys}::text[])`,
        ),
      );
  }
}

const MOST_FOLDERS = 50;

/**
 * The tree of a site by the folders of its addresses: a page stands below the nearest folder that is a page itself, and otherwise below the page the reading
 * started at. Known only at the end, because the page of a folder may be read last.
 */
export function parentsByAddress(
  start: string,
  pages: readonly { readonly key: string; readonly reference: string }[],
): Map<string, string | null> {
  const keys = new Map(pages.map(({ key, reference }) => [reference, key]));
  const root = keys.get(start) ?? null;
  return new Map(
    pages.map(({ key, reference }) => {
      if (reference === start) return [key, null];
      const folder = /\/index\.[a-z]+$/i.test(reference)
        ? reference.slice(0, reference.lastIndexOf("/"))
        : reference.replace(/\/$/, "");
      // Up to the host, whose two slashes stand first. An address may have hundreds of folders, and each costs time.
      let cut = folder.lastIndexOf("/");
      for (
        let up = 0;
        up < MOST_FOLDERS && cut > "https://".length;
        up++, cut = folder.lastIndexOf("/", cut - 1)
      ) {
        const above = folder.slice(0, cut);
        const found = ["", "/", ".html", ".htm", "/index.html", "/index.htm"]
          .map((end) => keys.get(above + end))
          .find((one) => one !== undefined && one !== key);
        if (found !== undefined) return [key, found];
      }
      return [key, root];
    }),
  );
}
