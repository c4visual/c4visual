import { createHash } from "node:crypto";
import { KNOWLEDGE_REPORT_EXAMPLES, type KnowledgeOriginal } from "@c4visual/api-contract";
import { and, eq, or, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import {
  knowledgeGonePages,
  knowledgePages,
  knowledgeRemovedPages,
  knowledgeStatePages,
  knowledgeStates,
} from "../db/schema.ts";
import { countAgain } from "./addresses.ts";
import { dropPages, dropUnshown, type LockedState, lockState, type StateRow } from "./rows.ts";
import { settle } from "./tree.ts";

// Pages an Expert took out for good below a system (ADR-0053 §7): how one is told again, and how such pages leave the states that have them.

type RemovedRow = Pick<
  typeof knowledgeRemovedPages.$inferSelect,
  "reference" | "wiki" | "pageId" | "textHash"
>;

/** A page as a batch brings it, or as it is stored. */
interface Page {
  readonly reference: string;
  readonly pageId?: number | null | undefined;
  readonly original: KnowledgeOriginal;
  readonly text?: string;
  readonly textHash?: string | null;
}

export interface RemovedPages {
  readonly rows: readonly RemovedRow[];
  /** Whether the page is one of them. One of a wiki by its address, its number or its text, one of a file by its text only. */
  has(page: Page, isWiki: boolean): boolean;
  /** Whether a page of this name was taken out: enough for a reader who says that it stays. */
  names(reference: string): boolean;
  /** Whether one was taken out at this place without barring it: whatever else stands there now, a person has to look at it. */
  hadAt(reference: string): boolean;
}

/** The wiki a page comes from: numbers and names of pages mean something only there. */
export function wikiOf(original: KnowledgeOriginal): string | null {
  if (original.kind !== "web" || !URL.canParse(original.url)) return null;
  return new URL(original.url).host;
}

/** The targets of links between pages carry the name of the file or the page's place in it. */
const withoutTargets = (text: string) => text.replace(/\]\(page:[^)\s]*/g, "](page:");

/** Tells whether a page says the same as before, to the letter: `textHashOf` finds it, and „5 mW“ is „5 MW“ to that one. */
export const contentHashOf = (text: string) =>
  createHash("sha256").update(withoutTargets(text)).digest("hex");

/**
 * What tells a text again under another name and from another reader: without spaces, line ends and case, and without the targets of links between
 * pages, which carry the file's name. The names of pictures are in it, so a page that is only a picture is told by that. `null`: nothing to tell it by.
 */
export function textHashOf(text: string): string | null {
  const bare = withoutTargets(text).normalize("NFC").toLowerCase().replace(/\s+/g, "");
  return bare === "" ? null : createHash("sha256").update(bare).digest("hex");
}

export function removedPages(rows: readonly RemovedRow[]): RemovedPages {
  const named = new Set(rows.map(({ reference }) => reference));
  const places = new Set(rows.flatMap((row) => (row.wiki === null ? [row.reference] : [])));
  const texts = new Set(rows.flatMap(({ textHash }) => (textHash === null ? [] : [textHash])));
  const ofWikis = rows.filter(({ wiki }) => wiki !== null);
  const addresses = new Set(ofWikis.map(({ wiki, reference }) => `${wiki} ${reference}`));
  const numbers = new Set(
    ofWikis.flatMap(({ wiki, pageId }) => (pageId === null ? [] : [`${wiki} ${pageId}`])),
  );
  return {
    rows,
    names: (reference) => named.has(reference),
    hadAt: (reference) => places.has(reference),
    has: (page, isWiki) => {
      if (rows.length === 0) return false;
      if (isWiki) {
        const wiki = wikiOf(page.original);
        if (addresses.has(`${wiki} ${page.reference}`)) return true;
        if (page.pageId != null && numbers.has(`${wiki} ${page.pageId}`)) return true;
      }
      const hash = page.textHash ?? (page.text === undefined ? null : textHashOf(page.text));
      return hash !== null && texts.has(hash);
    },
  };
}

type Report = StateRow["report"];

/** Adds places to a report where a page was once taken out and another one stands now; one that is named already counts once. */
export function withPlaces(
  report: Report,
  places: Report["samePlaces"],
): Pick<Report, "samePlace" | "samePlaces"> {
  // A report from before has neither.
  const named = report.samePlaces ?? [];
  const fresh = places.filter(({ key }) => !named.some((place) => place.key === key));
  return {
    samePlace: (report.samePlace ?? 0) + fresh.length,
    samePlaces: [...named, ...fresh].slice(0, KNOWLEDGE_REPORT_EXAMPLES),
  };
}

export const removedFrom = async (tx: Database, root: string): Promise<RemovedPages> =>
  removedPages(
    await tx.select().from(knowledgeRemovedPages).where(eq(knowledgeRemovedPages.root, root)),
  );

/** Pages that went along with another one: by their name nothing is barred, a reader only hears that they stay no more. */
export async function nameRemoved(
  tx: Database,
  root: string,
  references: readonly string[],
  removedAt: Date,
): Promise<void> {
  const { names } = await removedFrom(tx, root);
  const missing = references.filter((reference) => !names(reference));
  for (let at = 0; at < missing.length; at += 1000)
    await tx.insert(knowledgeRemovedPages).values(
      missing.slice(at, at + 1000).map((reference) => ({
        ...{ root, reference, wiki: null, pageId: null, textHash: null, removedAt },
      })),
    );
}

/** What was taken out below `from` is so below `to` as well, for a source that goes there. */
export async function copyRemoved(tx: Database, from: string, to: string): Promise<void> {
  if (from === to) return;
  await tx.execute(sql`
    insert into knowledge_removed_pages (root, reference, wiki, page_id, text_hash, removed_at)
    select ${to}, reference, wiki, page_id, text_hash, removed_at from knowledge_removed_pages old
    where old.root = ${from} and not exists (
      select 1 from knowledge_removed_pages known where known.root = ${to}
        and (known.reference, known.wiki, known.page_id, known.text_hash)
          is not distinct from (old.reference, old.wiki, old.page_id, old.text_hash))`);
}

/**
 * Takes the pages that `removed` tells out of `states`, which are locked by now, and answers the pictures one of them shows no more. `also`: the page somebody
 * pointed at, whatever tells it.
 */
export async function takeOut(
  tx: Database,
  input: {
    readonly states: readonly LockedState[];
    readonly removed: RemovedPages;
    readonly also?: { readonly state: string; readonly key: string };
    readonly now: Date;
    readonly onReferences?: (references: readonly string[]) => Promise<void>;
  },
): Promise<string[]> {
  const { states, removed, also } = input;
  const { rows } = removed;
  if (rows.length === 0) return [];
  const array = (values: readonly (string | number)[], type: string) =>
    sql`any(${sql.param(values)}::${sql.raw(type)}[])`;
  const texts = array(
    rows.flatMap(({ textHash }) => textHash ?? []),
    "text",
  );
  const names = array(
    rows.map(({ reference }) => reference),
    "text",
  );
  const numbers = array(
    rows.flatMap(({ pageId }) => pageId ?? []),
    "bigint",
  );
  const unshown = new Set<string>();
  const pages = new Set<number>();
  const references = new Set<string>();
  const left = new Set<string>();
  // The one in use last: what a page of a prepared one is against it is asked before it loses that page itself.
  for (const { id, isWiki } of states.toSorted(
    (a, b) => Number(a.status === "live") - Number(b.status === "live"),
  )) {
    const state = await lockState(tx, id);
    if (state === undefined) continue;
    const maybe = await tx
      .select({
        key: knowledgeStatePages.key,
        address: knowledgeStatePages.address,
        id: knowledgePages.id,
        reference: knowledgePages.reference,
        pageId: knowledgePages.pageId,
        original: knowledgePages.original,
        textHash: knowledgePages.textHash,
        bytes: knowledgePages.bytes,
      })
      .from(knowledgeStatePages)
      .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
      .where(
        and(
          eq(knowledgeStatePages.state, id),
          or(
            sql`${knowledgePages.textHash} = ${texts}`,
            also?.state === id ? eq(knowledgeStatePages.key, also.key) : undefined,
            isWiki ? sql`${knowledgePages.reference} = ${names}` : undefined,
            isWiki ? sql`${knowledgePages.pageId} = ${numbers}` : undefined,
          ),
        ),
      );
    const out = maybe.filter(
      (page) => (also?.state === id && page.key === also.key) || removed.has(page, isWiki),
    );
    if (out.length === 0) continue;
    left.add(id);
    const keys = out.map(({ key }) => key);
    // Of files everything is counted again below.
    const uncounted = isWiki && state.status !== "live" ? await countsOf(tx, state, out) : {};
    await tx
      .delete(knowledgeStatePages)
      .where(
        and(
          eq(knowledgeStatePages.state, id),
          sql`${knowledgeStatePages.key} = ${array(keys, "text")}`,
        ),
      );
    // Whoever follows an old link learns that much, and not why.
    if (state.status === "live")
      for (let at = 0; at < out.length; at += 1000)
        await tx
          .insert(knowledgeGonePages)
          .values(
            out.slice(at, at + 1000).map(({ address }) => ({
              ...{ source: state.source, address, goneAt: input.now },
            })),
          )
          .onConflictDoNothing();
    await settle(tx, id);
    const { hashes, bytes } = await dropUnshown(tx, id);
    for (const hash of hashes) unshown.add(hash);
    for (const page of out) {
      pages.add(page.id);
      references.add(page.reference);
    }
    await tx
      .update(knowledgeStates)
      .set({
        pages: state.pages - out.length,
        bytes: state.bytes - out.reduce((sum, page) => sum + page.bytes, 0),
        pictureBytes: state.pictureBytes - bytes,
        report: reportWithout(state, keys, uncounted),
        // Whoever looks at a prepared state has to look again; one in use keeps its day.
        ...(state.status === "live" ? {} : { changedAt: input.now }),
      })
      .where(eq(knowledgeStates.id, id));
  }
  // A state that is being filled counts when it ends.
  for (const { id, status, isWiki } of states) {
    if (status !== "complete" && status !== "stopped") continue;
    const state = await lockState(tx, id);
    if (state === undefined || !(left.has(id) || left.has(state.base ?? ""))) continue;
    await tx
      .update(knowledgeStates)
      .set({ report: { ...state.report, ...(await countAgain(tx, state, isWiki)) } })
      .where(eq(knowledgeStates.id, id));
  }
  await input.onReferences?.([...references]);
  // Where one of them stood, a prepared state may have another text: that is named, not taken.
  const places = [
    ...references,
    ...rows.flatMap(({ wiki, reference }) => (wiki === null ? [reference] : [])),
  ].filter((name) => !rows.some(({ wiki, reference }) => wiki !== null && reference === name));
  for (const { id, status } of states)
    if (status !== "live") await namePlaces(tx, id, places, input.now);
  // Last, as everybody: the pages, then the total.
  await dropPages(tx, [...pages]);
  return [...unshown];
}

type Counted = Partial<Record<"added" | "changed" | "same", number>>;

/** As what these pages of a prepared state of a wiki were counted, which has them still. */
async function countsOf(
  tx: Database,
  { base, report }: StateRow,
  pages: readonly { readonly key: string; readonly id: number; readonly reference: string }[],
): Promise<Counted> {
  const inUse =
    base === null
      ? []
      : await tx
          .select({ key: knowledgeStatePages.key, page: knowledgeStatePages.page })
          .from(knowledgeStatePages)
          .where(
            and(
              eq(knowledgeStatePages.state, base),
              sql`${knowledgeStatePages.key} = any(${sql.param(pages.map(({ key }) => key))}::text[])`,
            ),
          );
  const before = new Map(inUse.map(({ key, page }) => [key, page]));
  // One that could not be read stands there as it was, and is counted as that only.
  const unread = new Set(report.unreadExamples.map(({ reference }) => reference));
  const counts = { added: 0, changed: 0, same: 0 };
  for (const { key, id, reference } of pages) {
    const old = before.get(key);
    if (old === undefined) counts.added++;
    else if (old !== id) counts.changed++;
    else if (!unread.has(reference)) counts.same++;
  }
  return counts;
}

/** The report of a state that `keys` have left: a prepared one counts them, and none names their place any more. */
function reportWithout(
  { report, status }: StateRow,
  keys: readonly string[],
  uncounted: Counted,
): Report {
  const left = new Set(keys);
  const samePlaces = (report.samePlaces ?? []).filter(({ key }) => !left.has(key));
  return {
    ...report,
    added: Math.max(0, report.added - (uncounted.added ?? 0)),
    changed: Math.max(0, report.changed - (uncounted.changed ?? 0)),
    same: Math.max(0, report.same - (uncounted.same ?? 0)),
    removed: (report.removed ?? 0) + (status === "live" ? 0 : keys.length),
    samePlace: (report.samePlace ?? 0) - ((report.samePlaces ?? []).length - samePlaces.length),
    samePlaces,
  };
}

async function namePlaces(
  tx: Database,
  state: string,
  references: readonly string[],
  now: Date,
): Promise<void> {
  const found = await tx
    .select({ key: knowledgeStatePages.key, original: knowledgePages.original })
    .from(knowledgeStatePages)
    .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
    .where(
      and(
        eq(knowledgeStatePages.state, state),
        sql`${knowledgePages.reference} = any(${sql.param(references)}::text[])`,
      ),
    )
    .orderBy(knowledgeStatePages.key);
  const row = found.length === 0 ? undefined : await lockState(tx, state);
  if (row === undefined) return;
  await tx
    .update(knowledgeStates)
    .set({ report: { ...row.report, ...withPlaces(row.report, found) }, changedAt: now })
    .where(eq(knowledgeStates.id, state));
}
