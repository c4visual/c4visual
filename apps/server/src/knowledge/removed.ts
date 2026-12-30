import { createHash } from "node:crypto";
import { KNOWLEDGE_REPORT_EXAMPLES, type KnowledgeOriginal } from "@c4visual/api-contract";
import { and, eq, isNotNull, or, sql } from "drizzle-orm";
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
import { isSetAside, withoutMark } from "./aside.ts";
import { countWiki } from "./moved.ts";
import { dropPages, dropUnshown, type LockedState, lockState, type StateRow } from "./rows.ts";
import { settle } from "./tree.ts";
import { articlesOf, hostOf, isSameWiki, mayBeSamePage, wikiOf } from "./wikis.ts";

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
  /** Whether the page is one of them. One of a wiki by its address, its text, or its number in the same wiki, one of a file by its text only. `wiki`: `wikiOf`; `null` for files. */
  has(page: Page, wiki: string | null): boolean;
  /**
   * Whether it may be one of them and nobody can tell (`mayBeSamePage`), or the source was read from `former` before, where the page was: the wiki has moved. Such a page comes in, and
   * a person looks at it.
   */
  mayHave(page: Page, wiki: string | null, former: string | null): boolean;
  /** Whether a page of this name was taken out: enough for a reader who says that it stays. */
  names(reference: string): boolean;
  /** Whether one was taken out at this place without barring it: whatever else stands there now, a person has to look at it. */
  hadAt(reference: string): boolean;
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
  const ofWikis = rows.flatMap((row) => (row.wiki === null ? [] : [{ ...row, wiki: row.wiki }]));
  const addresses = new Set(ofWikis.map(({ wiki, reference }) => `${hostOf(wiki)} ${reference}`));
  const numbers = Map.groupBy(
    ofWikis.filter(({ pageId }) => pageId !== null),
    ({ pageId }) => pageId as number,
  );
  const sameNumber = ({ pageId }: Page) => (pageId == null ? [] : (numbers.get(pageId) ?? []));
  const has = (page: Page, wiki: string | null) => {
    if (rows.length === 0) return false;
    if (wiki !== null) {
      const { reference } = page;
      if (addresses.has(`${hostOf(wiki)} ${reference}`)) return true;
      if (sameNumber(page).some((row) => isSameWiki(row, { wiki, reference }))) return true;
    }
    const hash = page.textHash ?? (page.text === undefined ? null : textHashOf(page.text));
    return hash !== null && texts.has(hash);
  };
  return {
    rows,
    names: (reference) => named.has(reference),
    hadAt: (reference) => places.has(reference),
    has,
    mayHave: (page, wiki, former) => {
      if (wiki === null) return false;
      const { reference } = page;
      const isDoubtful = sameNumber(page).some(
        (row) =>
          mayBeSamePage(row, { wiki, reference }) ||
          (former !== null &&
            former !== wiki &&
            isSameWiki(row, { wiki: former, reference: row.reference })),
      );
      return isDoubtful && !has(page, wiki);
    },
  };
}

/**
 * What is written down of a page that is taken out for good. One of a wiki with a number takes two rows, for the way back to 0.6.5, which knows the host only: by the first it keeps
 * the page out at its address and with its text, and the number, which it would look for in every wiki of the host, stands in the second, where it finds nothing.
 */
export function rowsOf(
  page: Pick<RemovedRow, "reference" | "pageId" | "textHash">,
  wiki: string | null,
): RemovedRow[] {
  if (wiki === null) return [{ ...page, wiki }];
  const { reference, pageId } = page;
  return [
    { ...page, wiki: hostOf(wiki), pageId: null },
    ...(pageId === null ? [] : [{ reference, wiki, pageId, textHash: null }]),
  ];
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
  /** Pages of a prepared state that may be one that is taken out, for a person to look at. */
  const doubtful = new Map<string, Report["samePlaces"]>();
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
    const articles = await articlesOf(tx, [id, ...(state.base === null ? [] : [state.base])]);
    const wiki = ({ original }: Page) => (isWiki ? wikiOf(original, articles(id)) : null);
    const former = state.base === null ? null : articles(state.base);
    const out = maybe.filter(
      (page) => (also?.state === id && page.key === also.key) || removed.has(page, wiki(page)),
    );
    if (state.status !== "live")
      doubtful.set(
        id,
        maybe.flatMap((page) =>
          !out.includes(page) && removed.mayHave(page, wiki(page), former)
            ? [{ key: page.key, original: page.original }]
            : [],
        ),
      );
    if (out.length === 0) continue;
    lost.set(id, new Set(out.map(({ reference }) => reference)));
    const unread =
      state.status === "live"
        ? []
        : await (isWiki ? unreadOfWiki(tx, state, out) : unreadOfFiles(tx, state, out));
    const keys = out.map(({ key }) => key);
    // Of a file that another one may replace: neither the state nor its report counts them.
    const counted = out.filter(({ key }) => !isSetAside(key));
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
        pages: state.pages - counted.length,
        bytes: state.bytes - counted.reduce((sum, page) => sum + page.bytes, 0),
        pictureBytes: state.pictureBytes - bytes,
        report: reportWithout(
          state,
          counted.map(({ key }) => key),
          unread,
        ),
        // Whoever looks at a prepared state has to look again; one in use keeps its day.
        ...(state.status === "live" ? {} : { changedAt: input.now }),
      })
      .where(eq(knowledgeStates.id, id));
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
    if (status !== "live")
      await namePlaces(tx, id, { references: places, pages: doubtful.get(id) ?? [] }, input.now);
  // Last, as everybody: the pages, then the total.
  await dropPages(tx, [...pages]);
  return [...unshown];
}

/** A page a report counts as not read; `code`: why, as far as anybody knows. */
interface UnreadPage {
  readonly reference: string;
  readonly code?: keyof Report["unread"] | undefined;
}

/** A page that leaves a state. */
interface Leaving extends Pick<Page, "original" | "reference"> {
  readonly key: string;
  readonly id: number;
  readonly unread: keyof Report["unread"] | null;
  readonly readAt: Date;
}

/** Those of `pages`, which leave a prepared state of a wiki, that its report counts as not read: such a page stands there with the day it has in use, also when a picture had to go from it. */
async function unreadOfWiki(
  tx: Database,
  { base, report }: StateRow,
  pages: readonly Leaving[],
): Promise<UnreadPage[]> {
  if (base === null || Object.keys(report.unread).length === 0) return [];
  const inUse = await tx
    .select({
      key: knowledgeStatePages.key,
      readAt: knowledgeStatePages.readAt,
    })
    .from(knowledgeStatePages)
    .where(
      and(
        eq(knowledgeStatePages.state, base),
        sql`${knowledgeStatePages.key} = any(${sql.param(pages.map(({ key }) => key))}::text[])`,
      ),
    );
  const before = new Map(inUse.map(({ key, readAt }) => [key, readAt]));
  const codes = new Map(report.unreadExamples.map(({ reference, code }) => [reference, code]));
  return pages.flatMap(({ key, reference, readAt }) => {
    const isUnread = before.get(key)?.getTime() === readAt.getTime();
    return isUnread ? [{ reference, code: codes.get(reference) }] : [];
  });
}

/**
 * The same for a state of files. Each file has the part of the report that it brought, and only what stands there was counted: a file that stays as it is in use
 * brought nothing. The page goes from that part, too, which leaves with its file, and from what is written down for a file that is being read, to go back to
 * when that fails.
 */
async function unreadOfFiles(
  tx: Database,
  state: StateRow,
  pages: readonly Leaving[],
): Promise<UnreadPage[]> {
  const rows = await tx
    .select()
    .from(knowledgeStateFiles)
    .where(eq(knowledgeStateFiles.state, state.id));
  const found = pages.flatMap(({ reference, unread, original }) =>
    unread === null || original.kind !== "file" ? [] : [{ reference, code: unread, original }],
  );
  const counted = found.filter(({ code, original }) => {
    const row = rows.find(({ name }) => name === original.file);
    // Without a row of its own nobody uploaded it, and nothing stays by itself; one that is being read has its part only at the end.
    return row == null || row.report === null || (row.report.unread[code] ?? 0) > 0;
  });
  for (const { id, name, report, before } of rows) {
    const own = counted.filter(({ original }) => original.file === name);
    // What was there before the file was read has nothing of the file itself, but for the pages that were set aside for it.
    const others = pages.filter(
      ({ key, original }) => isSetAside(key) || original.kind !== "file" || original.file !== name,
    );
    if (own.length === 0 && (before === null || others.length === 0)) continue;
    await tx
      .update(knowledgeStateFiles)
      .set({
        report: report && { ...report, ...withoutUnread(report, own) },
        before: before && {
          ...before,
          report: reportWithout(
            { ...state, report: before.report },
            others.map(({ key }) => withoutMark(key)),
            counted.filter(({ original }) => original.file !== name),
          ),
        },
      })
      .where(eq(knowledgeStateFiles.id, id));
  }
  return counted;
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
  const unnamed = new Map(counts);
  for (const { code } of unreadExamples) unnamed.set(code, (unnamed.get(code) ?? 0) - 1);
  const take = (from: typeof counts, code: keyof Report["unread"]) =>
    from.set(code, (from.get(code) ?? 0) - 1);
  for (const page of pages) {
    const [most] = [...unnamed].sort(([, a], [, b]) => b - a);
    const code = page.code ?? (most !== undefined && most[1] > 0 ? most[0] : undefined);
    if (code === undefined) continue;
    take(counts, code);
    if (page.code === undefined) take(unnamed, code);
  }
  return {
    unread: Object.fromEntries([...counts].filter(([, count]) => count > 0)),
    unreadExamples: unreadExamples.filter(({ reference }) => !left.has(reference)),
  };
}

/** The report of a state that `keys` have left: a prepared one counts them, and none names their place any more. */
function reportWithout(
  { report, status }: Pick<StateRow, "report" | "status">,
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
  of: { readonly references: readonly string[]; readonly pages: Report["samePlaces"] },
  now: Date,
): Promise<void> {
  const there = await tx
    .select({ key: knowledgeStatePages.key, original: knowledgePages.original })
    .from(knowledgeStatePages)
    .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
    .where(
      and(
        eq(knowledgeStatePages.state, state),
        sql`${knowledgePages.reference} = any(${sql.param(of.references)}::text[])`,
      ),
    )
    .orderBy(knowledgeStatePages.key);
  const known = new Set(there.map(({ key }) => key));
  const found = [...there, ...of.pages.filter(({ key }) => !known.has(key))];
  const row = found.length === 0 ? undefined : await lockState(tx, state);
  if (row === undefined) return;
  const shown = found.filter(({ key }) => !isSetAside(key));
  await tx
    .update(knowledgeStates)
    .set({ report: { ...row.report, ...withPlaces(row.report, shown) }, changedAt: now })
    .where(eq(knowledgeStates.id, state));
  // While a file is read, what the state goes back to when that fails has the pages of the others, and those that were set aside for it.
  const files = await tx
    .select()
    .from(knowledgeStateFiles)
    .where(and(eq(knowledgeStateFiles.state, state), isNotNull(knowledgeStateFiles.before)));
  for (const { id, name, before } of files) {
    if (before === null) continue;
    const places = found
      .filter(
        ({ key, original }) =>
          isSetAside(key) || original.kind !== "file" || original.file !== name,
      )
      .map(({ key, original }) => ({ key: withoutMark(key), original }));
    const report = { ...before.report, ...withPlaces(before.report, places) };
    await tx
      .update(knowledgeStateFiles)
      .set({ before: { ...before, report } })
      .where(eq(knowledgeStateFiles.id, id));
  }
}
