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
): string => (isWiki || state.base === null ? key : freshAddress(state, key));

/** An address nobody ever had. */
export const freshAddress = ({ id }: Pick<StateRow, "id">, key: string): string =>
  createHash("sha256").update(`${id} ${key}`).digest("hex").slice(0, 32);

export interface EditionComparison {
  /** By the place of a page: the address it had, for each that was there before and does not have it yet. */
  readonly addresses: ReadonlyMap<string, string>;
  readonly counts: Record<"added" | "changed" | "same" | "gone", number>;
  readonly differences: Differences;
  /** What each page of the state stands below, by their places. */
  readonly below: ReadonlyMap<string, string | null>;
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
    below: new Map(fresh.map(({ key, below }) => [key, below])),
  };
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

export type Counts = Partial<EditionComparison["counts"]>;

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
 * A state of a wiki against the one in use: the numbers of its report and the pages behind them, so that they cannot differ. `by`: once it has ended its pages have
 * their addresses, and by them a page is told wherever it stands; while it is filled, places are all there is. A page that could not be read stands there as it was,
 * with its day, and is neither changed nor the same, unless a picture had to go from it (#911). One that is only open for another reading (`openRevision`) has a row of its own and is the same.
 */
export async function compareWiki(
  db: Database,
  { id, base }: Pick<StateRow, "id" | "base">,
  by: "address" | "key" = "address",
): Promise<Pick<EditionComparison, "counts" | "differences" | "below">> {
  const [old, fresh] = [base === null ? [] : await placesOf(db, base), await placesOf(db, id)];
  const before = new Map(old.map((one) => [one[by], one]));
  const now = new Set(fresh.map((one) => one[by]));
  const added: string[] = [];
  const changed: string[] = [];
  let same = 0;
  for (const one of fresh) {
    const earlier = before.get(one[by]);
    if (earlier === undefined) added.push(one.key);
    else if (earlier.fingerprint !== one.fingerprint) changed.push(one.key);
    else if (earlier.readAt.getTime() !== one.readAt.getTime()) same++;
  }
  const gone = old.filter((one) => !now.has(one[by])).map(({ key }) => key);
  return {
    counts: { added: added.length, changed: changed.length, same, gone: gone.length },
    differences: { added, changed, gone },
    below: new Map(fresh.map(({ key, below }) => [key, below])),
  };
}

export type Inside = Record<"added" | "changed", number>;

/**
 * How many new and changed pages stand below each page, at any depth, for those that have some. From the leaves up, each page once, whatever the depth; pages that stand below each
 * other in a ring get none.
 */
export function countInside(
  below: EditionComparison["below"],
  at: ReadonlyMap<string, keyof Inside>,
): Map<string, Inside> {
  const waits = new Map<string, number>();
  for (const above of below.values())
    if (above !== null) waits.set(above, (waits.get(above) ?? 0) + 1);
  const inside = new Map<string, Inside>();
  const ready = [...below.keys()].filter((key) => !waits.has(key));
  for (let key = ready.pop(); key !== undefined; key = ready.pop()) {
    const above = below.get(key) ?? null;
    if (above === null) continue;
    const own = inside.get(key) ?? { added: 0, changed: 0 };
    const change = at.get(key);
    const sum = inside.get(above) ?? { added: 0, changed: 0 };
    sum.added += own.added + (change === "added" ? 1 : 0);
    sum.changed += own.changed + (change === "changed" ? 1 : 0);
    if (sum.added + sum.changed > 0) inside.set(above, sum);
    const left = (waits.get(above) ?? 1) - 1;
    waits.set(above, left);
    if (left === 0) ready.push(above);
  }
  return inside;
}

const placesOf = (db: Database, state: string) =>
  db
    .select({
      key: knowledgeStatePages.key,
      address: knowledgeStatePages.address,
      below: knowledgeStatePages.below,
      fingerprint: knowledgePages.fingerprint,
      readAt: knowledgeStatePages.readAt,
    })
    .from(knowledgeStatePages)
    .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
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
