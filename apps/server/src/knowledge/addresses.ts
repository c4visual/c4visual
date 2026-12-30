import { createHash } from "node:crypto";
import { and, asc, eq, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { knowledgePages, knowledgeStatePages } from "../db/schema.ts";
import { type EditionPage, matchEdition } from "./editions.ts";
import type { StateRow } from "./rows.ts";

// The address of a page (#663): given once, and kept over every state of its source, so that a link to it stays right. Its place (`key`, made of its
// reference) is another thing: in a manual with one page put in at the front, every page stands somewhere else.

/**
 * The address of a page that is new in a state. In a wiki, and in the first state of a source, it is the place: a web address names a page, and nobody had an
 * address before. In every later state of files it is one that nobody ever had, not even a page that is gone for years.
 */
export const newAddress = (
  state: Pick<StateRow, "id" | "base">,
  isWiki: boolean,
  key: string,
): string => (isWiki || state.base === null ? key : freshAddress(state, key));

/** An address nobody ever had. */
export const freshAddress = ({ id }: Pick<StateRow, "id">, key: string): string =>
  createHash("sha256").update(`${id} ${key}`).digest("hex").slice(0, 32);

export interface EditionComparison {
  /** By the place of a page: the address it had, for each that was there before and does not have it yet. */
  readonly addresses: ReadonlyMap<string, string>;
  readonly counts: Record<"added" | "changed" | "same" | "gone", number>;
}

const pagesOf = (tx: Database, state: string) =>
  tx
    .select({
      key: knowledgeStatePages.key,
      address: knowledgeStatePages.address,
      below: knowledgeStatePages.below,
      title: knowledgePages.title,
      reference: knowledgePages.reference,
      textHash: knowledgePages.textHash,
      contentHash: knowledgePages.contentHash,
      unread: knowledgePages.unread,
      original: knowledgePages.original,
    })
    .from(knowledgeStatePages)
    .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
    .where(eq(knowledgeStatePages.state, state))
    .orderBy(asc(knowledgeStatePages.position), asc(knowledgeStatePages.key));

type Row = Awaited<ReturnType<typeof pagesOf>>[number];

const fileOf = ({ original }: Row) => (original.kind === "file" ? original.file : "");
const numberOf = ({ original }: Row) =>
  original.kind === "file" ? (original.page ?? original.slide) : undefined;

/**
 * A reference that ends with a number, as `handbuch.docx#3`, says where a page stands, and a page with a number stands where the number says. A page of a zip
 * is named by its path, whatever that ends with.
 */
const isNamed = (row: Row) =>
  numberOf(row) === undefined &&
  ((row.original.kind === "file" && row.original.path !== undefined) ||
    !/#\d+$/.test(row.reference));

/** The pages of one file in its order: first what has no page of its own, such as the page that stands for the file. */
function editionOf(rows: readonly Row[]): EditionPage[] {
  const keys = new Set(rows.map(({ key }) => key));
  return rows
    .map((row) => ({
      key: row.key,
      parent: row.below !== null && keys.has(row.below) ? row.below : null,
      title: row.title,
      number: numberOf(row),
      textHash: row.textHash,
      contentHash: row.contentHash,
      isNamed: isNamed(row),
    }))
    .sort((a, b) => (a.number ?? 0) - (b.number ?? 0));
}

/**
 * A state of a source of files against the one in use: file by file, by its name. It only reads, so the numbers can be shown before a state has ended.
 * What the state says of its pages has to be settled (`settle`).
 */
export async function compareEdition(
  tx: Database,
  { id, base }: { readonly id: string; readonly base: string },
): Promise<EditionComparison> {
  const [old, fresh] = [await pagesOf(tx, base), await pagesOf(tx, id)];
  const before = Map.groupBy(old, fileOf);
  const now = Map.groupBy(fresh, fileOf);
  const addresses = new Map<string, string>();
  const counts = { added: 0, changed: 0, same: 0, gone: 0 };
  for (const file of new Set([...before.keys(), ...now.keys()])) {
    const rows = before.get(file) ?? [];
    const pages = now.get(file) ?? [];
    const had = new Map(rows.map((row) => [row.address, row.key]));
    // A page that stays has its address from the start. The others may stand between two of those.
    const known = new Map(
      pages.flatMap(({ key, address }) => {
        const old = had.get(address);
        return old === undefined ? [] : [[key, old]];
      }),
    );
    const match = matchEdition(editionOf(rows), editionOf(pages), known);
    const addressAt = new Map(rows.map(({ key, address }) => [key, address]));
    for (const [key, partner] of match.partners)
      if (!known.has(key)) addresses.set(key, addressAt.get(partner) as string);
    // The report counts these on their own.
    const unread = new Set(pages.flatMap(({ key, unread }) => (unread === null ? [] : [key])));
    const read = (keys: readonly string[]) => keys.filter((key) => !unread.has(key)).length;
    counts.added += read(match.added);
    counts.changed += read(match.changed);
    counts.same += read(match.same);
    counts.gone += match.gone.length;
  }
  return { addresses, counts };
}

/** Gives the pages at these places their address. */
export async function writeAddresses(
  tx: Database,
  state: string,
  addresses: EditionComparison["addresses"],
): Promise<void> {
  const all = [...addresses];
  for (let at = 0; at < all.length; at += 1000) {
    const part = all.slice(at, at + 1000);
    const keys = sql.param(part.map(([key]) => key));
    const values = sql.param(part.map(([, address]) => address));
    await tx
      .update(knowledgeStatePages)
      .set({
        address: sql`(${values}::text[])[array_position(${keys}::text[], ${knowledgeStatePages.key})]`,
      })
      .where(
        and(
          eq(knowledgeStatePages.state, state),
          sql`${knowledgeStatePages.key} = any(${keys}::text[])`,
        ),
      );
  }
}

/** Since when an address leads nowhere: those of the state in use that `next`, which replaces it, does not have. One that is there again is forgotten. */
export async function rememberGone(
  tx: Database,
  live: string,
  next: string,
  now: Date,
): Promise<void> {
  await tx.execute(sql`
    insert into knowledge_gone_pages (source, address, gone_at)
    select s.source, p.address, ${now.toISOString()}::timestamptz
    from knowledge_state_pages p join knowledge_states s on s.id = p.state
    where p.state = ${live} and not exists (
      select 1 from knowledge_state_pages n where n.state = ${next} and n.address = p.address)
    on conflict (source, address) do update set gone_at = excluded.gone_at`);
  await tx.execute(sql`
    delete from knowledge_gone_pages g using knowledge_states s
    where s.id = ${next} and g.source = s.source and exists (
      select 1 from knowledge_state_pages n where n.state = ${next} and n.address = g.address)`);
}
