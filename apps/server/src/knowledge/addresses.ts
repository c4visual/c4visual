import { createHash } from "node:crypto";
import type { KnowledgeChange } from "@c4visual/api-contract";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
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
): string =>
  isWiki || state.base === null
    ? key
    : createHash("sha256").update(`${state.id} ${key}`).digest("hex").slice(0, 32);

export interface EditionComparison {
  /** By the place of a page: the address it had, for each that was there before and does not have it yet. */
  readonly addresses: ReadonlyMap<string, string>;
  readonly counts: Record<"added" | "changed" | "same" | "gone", number>;
  readonly differences: Differences;
}

/** Which pages a state changes, by their places in the order of the source; those that are gone by their place in the state in use. */
export type Differences = Readonly<Record<KnowledgeChange, readonly string[]>>;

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

/** Where the links of these pages lead, by the places their texts name. In their order, so that two equal texts can be compared link by link. */
async function linksOf(
  tx: Database,
  state: string,
  keys: readonly string[],
): Promise<Map<string, readonly string[]>> {
  const { rows } = (await tx.execute(sql`
    select p.key, array(select m[1] from regexp_matches(k.text, '\\]\\(page:([0-9a-f]{32})', 'g') m) as links
    from knowledge_state_pages p join knowledge_pages k on k.id = p.page
    where p.state = ${state} and p.key = any(${sql.param(keys)}::text[]) and strpos(k.text, '](page:') > 0`)) as unknown as {
    rows: { key: string; links: string[] }[];
  };
  return new Map(rows.map(({ key, links }) => [key, links]));
}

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

/** Whether a page has the name of its file for a title, as the reader of a zip gives it to one without a title of its own. */
function isCalledAfterFile({ original, reference, title }: Row): boolean {
  const path = (original.kind === "file" ? original.path : undefined) ?? reference;
  const name = path.replace(/\/$/, "").split("/").at(-1) ?? "";
  const plain = (text: string) => text.normalize("NFC").trim().replace(/\s+/g, " ");
  return [name, name.replace(/\.[a-z]+$/i, "")].some((one) => plain(one) === plain(title));
}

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
      isCalledAfterFile: isCalledAfterFile(row),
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
  const added: string[] = [];
  const changed = new Set<string>();
  const gone: string[] = [];
  /** File by file, since the positions of pages begin anew in each. */
  const inOrder: string[] = [];
  const same: { readonly key: string; readonly partner: string }[] = [];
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
    const edition = editionOf(pages);
    inOrder.push(...edition.map(({ key }) => key));
    const match = matchEdition(editionOf(rows), edition, known);
    const addressAt = new Map(rows.map(({ key, address }) => [key, address]));
    for (const [key, partner] of match.partners)
      if (!known.has(key)) addresses.set(key, addressAt.get(partner) as string);
    // The report counts these on their own.
    const unread = new Set(pages.flatMap(({ key, unread }) => (unread === null ? [] : [key])));
    const read = (keys: readonly string[]) => keys.filter((key) => !unread.has(key));
    added.push(...read(match.added));
    for (const key of read(match.changed)) changed.add(key);
    for (const key of read(match.same))
      same.push({ key, partner: match.partners.get(key) as string });
    gone.push(...match.gone);
  }
  // Only now every page has its address, and the same words may lead to another page (#830).
  const addressBefore = new Map(old.map(({ key, address }) => [key, address]));
  const addressNow = new Map(fresh.map(({ key, address }) => [key, addresses.get(key) ?? address]));
  // In parts: a page may have hundreds of links, and a file tens of thousands of pages.
  for (let at = 0; at < same.length; at += 1000) {
    const part = same.slice(at, at + 1000);
    const leadsTo = await linksOf(
      tx,
      id,
      part.map(({ key }) => key),
    );
    const linked = part.filter(({ key }) => leadsTo.has(key));
    const ledTo =
      linked.length === 0
        ? new Map<string, readonly string[]>()
        : await linksOf(
            tx,
            base,
            linked.map(({ partner }) => partner),
          );
    for (const { key, partner } of linked) {
      const before = ledTo.get(partner) ?? [];
      const places = leadsTo.get(key) ?? [];
      if (places.some((to, link) => addressNow.get(to) !== addressBefore.get(before[link] ?? "")))
        changed.add(key);
    }
  }
  const isSame = same.filter(({ key }) => !changed.has(key)).length;
  return {
    addresses,
    counts: { added: added.length, changed: changed.size, same: isSame, gone: gone.length },
    // Those whose links lead elsewhere stand among the others, not behind them.
    differences: { added, changed: inOrder.filter((key) => changed.has(key)), gone },
  };
}

/** Gives the pages at these places their address. */
async function writeAddresses(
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

type Counts = Partial<EditionComparison["counts"]>;

/** The numbers of a state of files when it ends or loses a page afterwards. Its pages get back the address they had with it: that needs every page of a file. */
export async function countFiles(
  tx: Database,
  { id, base }: Pick<StateRow, "id" | "base">,
): Promise<Counts> {
  if (base === null) return { added: await readIn(tx, id), changed: 0, same: 0, gone: 0 };
  const { addresses, counts } = await compareEdition(tx, { id, base });
  await writeAddresses(tx, id, addresses);
  return counts;
}

/**
 * The numbers of a prepared state of a wiki from its pages, as `store` counts them while they come in: for one that lost pages. A page that could not be read
 * stands there as it was, with its day, and is none of them.
 */
export async function countWiki(
  tx: Database,
  { id, base, status }: Pick<StateRow, "id" | "base" | "status">,
): Promise<Counts> {
  // When it has ended its pages have their addresses, and by them a page is told, wherever it stands. Until then places are all there is.
  const one = sql.raw(status === "filling" ? "key" : "address");
  const { rows } = (await tx.execute(sql`
    select count(*) filter (where b.key is null)::int as added,
      count(*) filter (where b.page <> p.page)::int as changed,
      count(*) filter (where b.page = p.page and b.read_at <> p.read_at)::int as same
    from knowledge_state_pages p
    left join knowledge_state_pages b on b.state = ${base}::uuid and b.${one} = p.${one}
    where p.state = ${id}`)) as unknown as { rows: Counts[] };
  // What is gone is known when it has ended.
  if (status === "filling" || base === null) return { ...rows[0] };
  return { ...rows[0], gone: (await wikiDifferences(tx, { id, base })).gone.length };
}

/** Which pages a state of a wiki that has ended changes: by their addresses, which such a page keeps. */
export async function wikiDifferences(
  db: Database,
  { id, base }: { readonly id: string; readonly base: string },
): Promise<Differences> {
  const [old, fresh] = [await placesOf(db, base), await placesOf(db, id)];
  const before = new Map(old.map(({ address, page }) => [address, page]));
  const now = new Set(fresh.map(({ address }) => address));
  const keys = (rows: typeof fresh) => rows.map(({ key }) => key);
  const isChanged = ({ address, page }: (typeof fresh)[number]) =>
    before.has(address) && before.get(address) !== page;
  return {
    added: keys(fresh.filter(({ address }) => !before.has(address))),
    changed: keys(fresh.filter(isChanged)),
    gone: keys(old.filter(({ address }) => !now.has(address))),
  };
}

const placesOf = (db: Database, state: string) =>
  db
    .select({
      key: knowledgeStatePages.key,
      address: knowledgeStatePages.address,
      page: knowledgeStatePages.page,
    })
    .from(knowledgeStatePages)
    .where(eq(knowledgeStatePages.state, state))
    .orderBy(asc(knowledgeStatePages.position), asc(knowledgeStatePages.key));

/** How many pages of the state were read. */
async function readIn(tx: Database, state: string): Promise<number> {
  const [row] = await tx
    .select({ count: sql<number>`count(*)`.mapWith(Number) })
    .from(knowledgeStatePages)
    .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
    .where(and(eq(knowledgeStatePages.state, state), isNull(knowledgePages.unread)));
  return row?.count ?? 0;
}

/** How many pages of `base` the state does not have. */
export async function goneOf(tx: Database, base: string | null, state: string): Promise<number> {
  if (base === null) return 0;
  const [row] = await tx
    .select({ count: sql<number>`count(*)`.mapWith(Number) })
    .from(knowledgeStatePages)
    .where(
      and(
        eq(knowledgeStatePages.state, base),
        sql`not exists (select 1 from knowledge_state_pages n where n.state = ${state} and n.key = ${knowledgeStatePages.key})`,
      ),
    );
  return row?.count ?? 0;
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
