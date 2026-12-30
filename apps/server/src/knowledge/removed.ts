import { createHash } from "node:crypto";
import { KNOWLEDGE_REPORT_EXAMPLES, type KnowledgeOriginal } from "@c4visual/api-contract";
import { and, eq, or, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import {
  knowledgeGonePages,
  knowledgePages,
  knowledgeRemovedPages,
  knowledgeStateFiles,
  knowledgeStatePages,
  knowledgeStates,
} from "../db/schema.ts";
import { countFiles } from "./addresses.ts";
import { countWiki } from "./moved.ts";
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
  /** What each state lost, by reference. */
  const lost = new Map<string, ReadonlySet<string>>();
  // The one in use last: what could not be read of a prepared one is told by the page that still stands there.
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
        unread: knowledgePages.unread,
        readAt: knowledgeStatePages.readAt,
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
    lost.set(id, new Set(out.map(({ reference }) => reference)));
    const unread = state.status === "live" ? [] : await unreadOf(tx, state, isWiki, out);
    const keys = out.map(({ key }) => key);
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
        report: reportWithout(state, keys, unread),
        // Whoever looks at a prepared state has to look again; one in use keeps its day.
        ...(state.status === "live" ? {} : { changedAt: input.now }),
      })
      .where(eq(knowledgeStates.id, id));
    if (!isWiki) await uncountInFiles(tx, id, unread);
  }
  // Not before all of them have lost their pages: a prepared one is counted against the one in use. One of files that is being filled is counted when it ends.
  for (const { id, status, isWiki } of states) {
    if (status === "live" || status === "failed" || (status === "filling" && !isWiki)) continue;
    const state = await lockState(tx, id);
    if (state === undefined || !(lost.has(id) || lost.has(state.base ?? ""))) continue;
    const counts = await (isWiki ? countWiki(tx, state) : countFiles(tx, state));
    await tx
      .update(knowledgeStates)
      .set({
        report: {
          ...state.report,
          ...counts,
          // One that the state does not have, since it could not be read: it is missing from nothing any more.
          ...withoutUnread(state.report, namedIn(state.report, lost.get(state.base ?? ""))),
        },
      })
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

/** A page a report counts as not read; `code`: why, as far as anybody knows. */
interface UnreadPage {
  readonly reference: string;
  readonly code?: keyof Report["unread"] | undefined;
  /** The file it belongs to. */
  readonly file?: string | undefined;
}

/** Those of `pages`, which leave a prepared state, that its report counts as not read. */
async function unreadOf(
  tx: Database,
  { base, report }: StateRow,
  isWiki: boolean,
  pages: readonly (Pick<Page, "original" | "reference"> & {
    readonly key: string;
    readonly id: number;
    readonly unread: UnreadPage["code"] | null;
    readonly readAt: Date;
  })[],
): Promise<UnreadPage[]> {
  if (Object.keys(report.unread).length === 0) return [];
  const inUse =
    base === null
      ? []
      : await tx
          .select({
            key: knowledgeStatePages.key,
            page: knowledgeStatePages.page,
            readAt: knowledgeStatePages.readAt,
          })
          .from(knowledgeStatePages)
          .where(
            and(
              eq(knowledgeStatePages.state, base),
              sql`${knowledgeStatePages.page} = any(${sql.param(pages.map(({ id }) => id))}::bigint[])`,
            ),
          );
  return pages.flatMap(({ key, id, reference, original, unread, readAt }) => {
    const same = inUse.filter(({ page }) => page === id);
    // In a wiki it stands there as it was, with its day. Of a file it has no text, unless it was taken over with the file: then nobody tried to read it now.
    const isUnread = isWiki
      ? same.some((one) => one.key === key && one.readAt.getTime() === readAt.getTime())
      : unread !== null && same.length === 0;
    if (!isUnread) return [];
    const code = unread ?? namedIn(report, new Set([reference]))[0]?.code;
    return [{ reference, code, file: original.kind === "file" ? original.file : undefined }];
  });
}

const namedIn = ({ unreadExamples }: Report, references: ReadonlySet<string> = new Set()) =>
  unreadExamples.filter(({ reference }) => references.has(reference));

/**
 * The part of a report that counts what was not read, without these pages. It names the first of them only: of another one nobody knows the reason, so it goes
 * from the reason with the most that are not named. Whoever looks at a state sees the sum.
 */
function withoutUnread(
  { unread, unreadExamples }: Report,
  pages: readonly UnreadPage[],
): Pick<Report, "unread" | "unreadExamples"> {
  const left = new Set(pages.map(({ reference }) => reference));
  const counts = new Map(Object.entries(unread) as [keyof Report["unread"], number][]);
  const unnamed = (code: keyof Report["unread"]) =>
    (counts.get(code) ?? 0) - unreadExamples.filter((one) => one.code === code).length;
  for (const page of pages) {
    const [most] = [...counts.keys()].sort((a, b) => unnamed(b) - unnamed(a));
    const code = page.code ?? (most !== undefined && unnamed(most) > 0 ? most : undefined);
    if (code !== undefined) counts.set(code, (counts.get(code) ?? 0) - 1);
  }
  return {
    unread: Object.fromEntries([...counts].filter(([, count]) => count > 0)),
    unreadExamples: unreadExamples.filter(({ reference }) => !left.has(reference)),
  };
}

/** Each file has its own part of the report, which goes with it when it is left out: a page that is gone must not go a second time. */
async function uncountInFiles(
  tx: Database,
  state: string,
  pages: readonly UnreadPage[],
): Promise<void> {
  for (const [name, own] of Map.groupBy(pages, ({ file }) => file)) {
    if (name === undefined) continue;
    const ofFile = and(eq(knowledgeStateFiles.state, state), eq(knowledgeStateFiles.name, name));
    const [row] = await tx.select().from(knowledgeStateFiles).where(ofFile);
    if (row?.report == null) continue;
    await tx
      .update(knowledgeStateFiles)
      .set({ report: { ...row.report, ...withoutUnread(row.report, own) } })
      .where(ofFile);
  }
}

/** The report of a state that `keys` have left: a prepared one counts them, and none names their place any more. */
function reportWithout(
  { report, status }: StateRow,
  keys: readonly string[],
  unread: readonly UnreadPage[],
): Report {
  const left = new Set(keys);
  const samePlaces = (report.samePlaces ?? []).filter(({ key }) => !left.has(key));
  return {
    ...report,
    ...withoutUnread(report, unread),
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
