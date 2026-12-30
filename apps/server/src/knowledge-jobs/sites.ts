import {
  isPageOfReading,
  KNOWLEDGE_BATCH_LIMITS,
  KNOWLEDGE_FAILED_THIS_TIME,
  KNOWLEDGE_REPORT_EXAMPLES,
  type KnowledgeHost,
  type KnowledgeReport,
  type KnowledgeSiteLook,
  KnowledgeSiteLooked,
  KnowledgeSiteParameters,
  type KnowledgeSiteProgress,
  type KnowledgeSiteResponse,
  knowledgeHostOf,
  type LookAtKnowledgeSiteRequest,
  type MediaWikiChoice,
  type MediaWikiLooked,
  type MediaWikiRun,
  SITE_BATCH_LIMITS,
  SiteBatch,
  SiteJobParameters,
  type SiteLicence,
  SiteLookBatch,
  SiteNext,
  type StartKnowledgeSiteRequest,
} from "@c4visual/api-contract";
import { creditsOf, withoutPicturesOf } from "@c4visual/markdown";
import { and, asc, count, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { Principal, Transport } from "../auth/permissions.ts";
import type { Database } from "../db/client.ts";
import { findErrorCode } from "../db/errors.ts";
import {
  knowledgeJobs,
  knowledgePages,
  knowledgeSitePages,
  knowledgeSites,
  knowledgeSources,
  knowledgeStatePages,
  knowledgeStates,
} from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import {
  type Ending,
  type KnowledgeEntrance,
  type OldTexts,
  openRevision,
  type PictureAnswer,
  type Preparer,
  pageKey,
  type Within,
} from "../knowledge/entrance.ts";
import { lockState, openState, type StateRow } from "../knowledge/rows.ts";
import { parentsByAddress } from "../knowledge/tree.ts";
import type { RecordAudit } from "../write/audit.ts";
import type { KnowledgeJobHandler, KnowledgeJobRow, TakenPicture } from "./kinds.ts";
import type { KnowledgeJobs } from "./service.ts";

// Reading a site on the internet into a prepared state (#662). The container asks the site; the server holds the list of pages, says what is read next, and
// checks that what comes back belongs to it. A run is a job; the reading is what stays when a job has ended: it can go on with another one.

const UNIQUE_VIOLATION: ReadonlySet<string> = new Set(["23505"]);
/** A look says how things are now, not tomorrow. */
const LOOK_LIVES_MS = 60 * 60_000;
/** Addresses of one site that are remembered; far more than may be read. */
const MOST_LISTED = 200_000;

// ------------------------------------------------------------------------------------------------ the two kinds of job

/** What a look found waits in the job's own row. */
export const siteLookJob = (db: Database): KnowledgeJobHandler => ({
  lane: "other",
  passesInput: false,
  maxWaitMs: 2 * 60_000,
  limits: () => ({ batches: 1, pictures: 0 }),
  offer: (job) => ({ kind: "site-look", parameters: lookParameters(job) }),
  addPicture: async () => ({ answer: { lost: "type" } }),
  async addBatch(job, _number, body, counted) {
    const parsed = SiteLookBatch.safeParse(body);
    if (!parsed.success || !isOnHost(lookParameters(job).start, parsed.data)) return "refused";
    await db.transaction(async (tx) => {
      await tx.update(knowledgeJobs).set({ kept: parsed.data }).where(eq(knowledgeJobs.id, job.id));
      await counted(tx);
    });
    return "stored";
  },
  async end(job, how, settled) {
    if (how === "complete" && job.lastBatch !== 1) return false;
    await db.transaction(settled);
    return true;
  },
});

/** Whether all that the look says of a wiki lies on the host the person has named: it decides where articles may come from. */
function isOnHost(start: string, looked: SiteLookBatch): boolean {
  if (!("mediaWiki" in looked) || looked.mediaWiki === null) return true;
  const { mediaWiki } = looked;
  const { origin } = new URL(start);
  return [
    mediaWiki.articles?.replace("$1", "x"),
    mediaWiki.home,
    mediaWiki.way === "interface" ? mediaWiki.interface : null,
  ].every((address) => address == null || new URL(address).origin === origin);
}

/** Without what the server only notes for itself. */
const lookParameters = ({ parameters }: KnowledgeJobRow) => {
  const { start, pictures } = parameters as KnowledgeSiteParameters;
  return KnowledgeSiteParameters.parse({ start, pictures });
};

export type SiteEntrance = Pick<KnowledgeEntrance, "addBatch" | "addPicture" | "end">;

/**
 * How a reading has come to rest: read to its end, given up, closed by the site, or stopped by a person. One that a limit has ended counts as given up as well: its state says
 * which.
 */
export type SiteRest = "complete" | "failed" | "closed" | "stopped";

/** Hears of every rest once it is stored. What it throws is its own matter and changes nothing here. */
export type OnSiteRest = (state: string, how: SiteRest) => Promise<void>;

export const siteJob = (
  db: Database,
  entrance: SiteEntrance,
  onRest: OnSiteRest = async () => {},
): KnowledgeJobHandler => ({
  lane: "wiki",
  passesInput: false,
  // The limits of the source end it first.
  limits: () => ({ batches: 10_000_000, pictures: 10_000_000 }),
  offer: (job) => ({ kind: "site", parameters: SiteJobParameters.parse(job.parameters) }),

  async next(job) {
    const rows = await db
      .select({ address: knowledgeSitePages.address, pageId: knowledgeSitePages.pageId })
      .from(knowledgeSitePages)
      .where(waiting(stateOf(job)))
      .orderBy(asc(knowledgeSitePages.place))
      .limit(SITE_BATCH_LIMITS.next);
    const addresses = rows.map(({ address }) => address);
    const kept = withCredits(await keptAt(db, stateOf(job), addresses));
    const { mediaWiki } = SiteJobParameters.parse(job.parameters);
    const others = addresses.filter((one) => !kept.some(({ address }) => address === one));
    return SiteNext.parse({
      ...{ addresses, pageIds: rows.flatMap(({ pageId }) => pageId ?? []), kept },
      before:
        mediaWiki?.way === "interface" ? withCredits(await inUseAt(db, stateOf(job), others)) : [],
    });
  },

  async addPicture(job, bytes) {
    let answer: PictureAnswer;
    const parameters = SiteJobParameters.parse(job.parameters);
    try {
      answer = await entrance.addPicture(stateOf(job), bytes, endingOf(stateOf(job), parameters));
    } catch (error) {
      // The state is refused or in use by now: nobody waits for the rest.
      if (error instanceof ApiProblem && error.code === "not_found") return "ended";
      throw error;
    }
    if ("limit" in answer) return "ended";
    return { answer: "hash" in answer ? answer : { lost: LOST[answer.lost] ?? "broken" } };
  },

  async addBatch(job, _number, body, counted) {
    const parsed = SiteBatch.safeParse(body);
    if (!parsed.success) return "refused";
    const id = stateOf(job);
    const [run] = await db
      .select({
        ...{ start: knowledgeSites.start, mediaWiki: knowledgeSites.mediaWiki },
        ...{ onlyChanged: knowledgeSites.onlyChanged, isListed: knowledgeSites.isListed },
        ...{ base: knowledgeStates.base, lastBatch: knowledgeStates.lastBatch },
      })
      .from(knowledgeSites)
      .innerJoin(knowledgeStates, eq(knowledgeStates.id, knowledgeSites.state))
      .where(eq(knowledgeSites.state, id));
    if (run === undefined) return "ended";
    const { batch, own, oldTexts } = await withTextInUse(db, id, run.base, parsed.data);
    const step = await stepOf(db, id, run, await leftOpen(db, run, batch), own);
    if (step === undefined) return "refused";
    const gone = await picturesGone(db, run.base, batch.pages);
    const readAgain = [
      ...(oldTexts?.size ? [] : batch.pages.map(({ listed }) => listed)),
      ...(batch.stays ?? []),
    ].map(pageKey);
    // Told again after a stop at the very end: the list that is whole stays the one that counts.
    const isNewList = parsed.data.beginsList === true && !run.isListed;
    let number = run.lastBatch + 1;
    if (parsed.data.isListed === true) {
      const next = await keepUnchanged(db, entrance, id, run, number);
      if (next === undefined) return "ended";
      number = next;
    }
    // The state counts on through all runs, each job from 1.
    const within = async (tx: Database) => {
      if (isNewList) await tx.delete(knowledgeSitePages).where(eq(knowledgeSitePages.state, id));
      await list(tx, id, [...step.found, ...step.articles]);
      // Before they are done: which article stands behind each address of the list, for links over a redirect (`redirectsTo`).
      for (const { key, pageId } of step.numbers)
        await tx
          .update(knowledgeSitePages)
          .set({ pageId })
          .where(and(eq(knowledgeSitePages.state, id), eq(knowledgeSitePages.key, key)));
      if (step.done.length > 0)
        await tx
          .update(knowledgeSitePages)
          .set({ isDone: true })
          .where(and(eq(knowledgeSitePages.state, id), inArray(knowledgeSitePages.key, step.done)));
      // Whatever comes after a "closed" says that the site is open again: a run may begin anew before it could end.
      await tx
        .update(knowledgeSites)
        .set({
          closed: parsed.data.closed ?? null,
          ...(parsed.data.isListed === true ? { isListed: true } : {}),
          ...(parsed.data.licence === undefined ? {} : { licence: parsed.data.licence }),
        })
        .where(eq(knowledgeSites.state, id));
      if (gone.count > 0) await addGone(tx, id, gone);
      if (run.base !== null && run.onlyChanged) await closeOpen(tx, id, run.base, readAgain);
      await counted(tx);
      // Should this run be given out again, it is one that goes on.
      const before = SiteJobParameters.parse(job.parameters);
      const parameters = {
        ...before,
        hasRead: before.hasRead || step.batch.pages.length > 0,
        hasList: before.hasList || parsed.data.isListed === true,
      };
      if (parameters.hasRead !== before.hasRead || parameters.hasList !== before.hasList)
        await tx.update(knowledgeJobs).set({ parameters }).where(eq(knowledgeJobs.id, job.id));
    };
    const answer = await entrance.addBatch(
      ...[id, number, step.batch, within, endingOf(id, run), oldTexts],
    );
    if ("stored" in answer) return answer.status === "filling" ? "stored" : "ended";
    const { code } = answer.refused;
    return code.startsWith("limit-") || code === "slow-pages" || code === "closed"
      ? "ended"
      : "refused";
  },

  async end(job, how, settled) {
    const id = stateOf(job);
    const [run] = await db.select().from(knowledgeSites).where(eq(knowledgeSites.state, id));
    // Failed, or closed by the site: what was read stays, and somebody may let it go on.
    if (how === "failed" || run === undefined || run.closed !== null) {
      await db.transaction(settled);
      await onRest(id, how === "failed" ? "failed" : "closed").catch(() => {});
      return true;
    }
    if (run.mediaWiki?.way === "interface" && !run.isListed) return false;
    if ((await db.$count(knowledgeSitePages, waiting(id))) > 0) return false;
    const read = await db.$count(knowledgeStatePages, eq(knowledgeStatePages.state, id));
    // Without a page there is nothing to use, and nobody shall replace what is there by it.
    const [status, reason] = read === 0 ? (["failed", "reader"] as const) : (["complete"] as const);
    await entrance.end(id, status, reason, endingOf(id, run, settled));
    await onRest(id, status).catch(() => {});
    return true;
  },
});

/** At the end, also at one that a limit makes, the tree is known and the list has done its work. */
const endingOf = (
  state: string,
  { start, mediaWiki }: Pick<Run, "start" | "mediaWiki">,
  settled?: Within,
): Ending => ({
  arrange: (pages) => parentsByAddress(mediaWiki?.home ?? start, pages),
  async within(tx) {
    // But for the redirects of a wiki, which go with the state: links in its texts name them.
    const redirects = mediaWiki?.way === "pages" ? isNull(knowledgeSitePages.pageId) : undefined;
    await tx.delete(knowledgeSitePages).where(and(eq(knowledgeSitePages.state, state), redirects));
    await settled?.(tx);
  },
});

const stateOf = ({ subject }: KnowledgeJobRow) => subject as string;

const waiting = (state: string) =>
  and(eq(knowledgeSitePages.state, state), eq(knowledgeSitePages.isDone, false));

/** What the store of pictures says, in the words the container knows. */
const LOST: Readonly<
  Record<string, Extract<Exclude<TakenPicture, "ended">["answer"], { lost: string }>["lost"]>
> = {
  "picture-type": "type",
  "picture-animated": "animated",
  "picture-too-large": "dimensions",
  "picture-unreadable": "broken",
  "picture-refused": "refused",
};

/**
 * What the entrance gets of a step, and what changes on the list; `undefined` when the container says something about a page it was not asked for, or that does not
 * belong to the site.
 */
async function stepOf(
  db: Database,
  state: string,
  { start, mediaWiki, isListed, base }: Run,
  { pages, unread, found, articles = [], stays = [], skipped = [] }: SiteBatch,
  own?: string,
) {
  // A wiki read over its interface has a list of its own, and any other site has none.
  const byInterface = mediaWiki?.way === "interface" ? mediaWiki : undefined;
  if (byInterface === undefined ? articles.length > 0 : found.length > 0) return undefined;
  const belongs = (address: string) => isPageOfReading({ start, mediaWiki }, address);
  const listed = [...[...pages, ...unread].map((one) => one.listed), ...stays, ...skipped].map(
    pageKey,
  );
  if (new Set(listed).size < listed.length) return undefined;
  if (stays.length > 0 && !(await mayStay(db, state, base, stays))) return undefined;
  const rows = new Map(
    listed.length === 0
      ? []
      : (
          await db
            .select({
              key: knowledgeSitePages.key,
              place: knowledgeSitePages.place,
              isDone: knowledgeSitePages.isDone,
              pageId: knowledgeSitePages.pageId,
            })
            .from(knowledgeSitePages)
            .where(
              and(eq(knowledgeSitePages.state, state), inArray(knowledgeSitePages.key, listed)),
            )
        ).map((row) => [row.key, row] as const),
  );
  if (rows.size < listed.length) return undefined;
  for (const { listed: address, page } of pages) {
    const { reference, original, parent, pageId } = page;
    // The number of an article is that of the list, or somebody could name one that was taken out for good.
    if (
      byInterface !== undefined &&
      address !== own &&
      pageId !== rows.get(pageKey(address))?.pageId
    )
      return undefined;
    if (mediaWiki === null && pageId !== undefined) return undefined;
    if (original.kind !== "web" || original.url !== reference || parent !== null) return undefined;
    if (normalized(reference) !== reference || !belongs(reference)) return undefined;
  }
  // Two addresses of the list may lead to one page, and one that was read may be on the list under its own.
  const keys = [...pages.map(({ page }) => page.reference), ...unread.map((one) => one.listed)].map(
    pageKey,
  );
  /** What the state has at these addresses, with the number of the article. */
  const there = new Map<string, number | null>(
    keys.length === 0
      ? []
      : (
          await db
            .select({ key: knowledgeStatePages.key, pageId: knowledgePages.pageId })
            .from(knowledgeStatePages)
            .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
            .where(
              and(eq(knowledgeStatePages.state, state), inArray(knowledgeStatePages.key, keys)),
            )
        ).map(({ key, pageId }) => [key, pageId] as const),
  );
  const isNew = (reference: string, pageId: number | null = null) => {
    const key = pageKey(reference);
    if (there.has(key)) return false;
    there.set(key, pageId);
    return true;
  };
  const twice: { reference: string; code: "unreadable" }[] = [];
  const stored = pages.flatMap(({ listed: address, page }) => {
    const position = Math.min(10_000_000, rows.get(pageKey(address))?.place ?? 0);
    const { reference, pageId } = page;
    const first = there.get(pageKey(reference));
    if (isNew(reference, pageId)) return [{ ...page, position }];
    // The same article under another address, as a redirect gives it.
    if (pageId === undefined || first == null || first === pageId) return [];
    // Another article that calls itself the same: it keeps the address it was asked for under, or is counted. None may disappear without a word.
    if (isNew(address, pageId))
      return [
        { ...page, position, reference: address, original: { kind: "web" as const, url: address } },
      ];
    twice.push({ reference: `${address}?curid=${pageId}`, code: "unreadable" });
    return [];
  });
  return {
    batch: {
      pages: stored,
      stays: stays.map((reference) => ({ reference })),
      unread: [
        ...unread.flatMap(({ listed: address, code }) =>
          isNew(address) ? [{ reference: address, code }] : [],
        ),
        ...twice,
      ],
    },
    numbers:
      mediaWiki?.way === "pages"
        ? pages.flatMap(({ listed: address, page: { reference, pageId } }) =>
            pageId === undefined || address === reference
              ? []
              : [{ key: pageKey(address), pageId }],
          )
        : [],
    // An article may call itself what another one is: that one is read all the same.
    done: mediaWiki?.way === "pages" ? listed : [...new Set([...listed, ...keys])],
    found: found.flatMap((address) => {
      const one = normalized(address);
      return one !== undefined && belongs(one) ? [{ address: one }] : [];
    }),
    articles: isListed
      ? []
      : articles.filter(({ address }) => normalized(address) === address && belongs(address)),
  };
}

type Run = Pick<
  typeof knowledgeSites.$inferSelect,
  "start" | "mediaWiki" | "onlyChanged" | "isListed"
> & { readonly base: string | null };

/** {@link openRevision}: the page in use has the revision of the list, and lacks pictures that may come. */
const isOpenInUse = sql`${knowledgePages.revision} = ${knowledgeSitePages.revision} || '+'`;

/**
 * The articles with pictures that wait on the list in the very revision the state in use has, and their text there. Such an article is asked for nothing but the licences of its
 * pictures (#822). An open one is among them, and is read all the same (#924).
 */
const keptArticles = (db: Database, state: string) =>
  db
    .select({
      isOpen: sql<boolean>`${isOpenInUse}`.as("is_open"),
      ...{ key: knowledgeSitePages.key, address: knowledgeSitePages.address },
      ...{ place: knowledgeSitePages.place, text: knowledgePages.text },
    })
    .from(knowledgeSitePages)
    .innerJoin(knowledgeSites, eq(knowledgeSites.state, knowledgeSitePages.state))
    .innerJoin(knowledgeStates, eq(knowledgeStates.id, knowledgeSitePages.state))
    .innerJoin(
      knowledgeStatePages,
      and(
        eq(knowledgeStatePages.state, knowledgeStates.base),
        eq(knowledgeStatePages.key, knowledgeSitePages.key),
      ),
    )
    .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
    .where(
      and(
        ...[
          waiting(state),
          eq(knowledgeSites.onlyChanged, true),
          eq(knowledgeSites.isListed, true),
        ],
        or(eq(knowledgePages.revision, knowledgeSitePages.revision), isOpenInUse),
        sql`cardinality(${knowledgePages.pictures}) > 0`,
      ),
    )
    .as("kept");

async function keptAt(db: Database, state: string, addresses: readonly string[]) {
  if (addresses.length === 0) return [];
  const kept = keptArticles(db, state);
  return db
    .select({ address: kept.address, text: kept.text, isOpen: kept.isOpen })
    .from(kept)
    .where(inArray(kept.key, addresses.map(pageKey)))
    .orderBy(asc(kept.place));
}

/** The articles at `addresses` that the state in use has with pictures, whatever their revision, and their text there. */
async function inUseAt(db: Database, state: string, addresses: readonly string[]) {
  if (addresses.length === 0) return [];
  return db
    .select({ address: knowledgePages.reference, text: knowledgePages.text })
    .from(knowledgeStates)
    .innerJoin(knowledgeStatePages, eq(knowledgeStatePages.state, knowledgeStates.base))
    .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
    .where(
      and(
        ...[eq(knowledgeStates.id, state), sql`cardinality(${knowledgePages.pictures}) > 0`],
        inArray(knowledgeStatePages.key, addresses.map(pageKey)),
      ),
    )
    .orderBy(asc(knowledgeStatePages.key));
}

/** Without the licences of all its pictures nobody can tell whether they are the same: then an article is left out here. */
const withCredits = (
  articles: readonly {
    readonly address: string;
    readonly text: string;
    readonly isOpen?: boolean;
  }[],
) =>
  articles.flatMap(({ address, text, isOpen = false }) => {
    const credits = creditsOf(text) ?? [];
    return credits.length === 0
      ? []
      : [{ address, credits, ...(isOpen ? { isOpen: true as const } : {}) }];
  });

/** Only what was given out as such may stay. One that an Expert has taken out for good since is left to the entrance, which counts it. */
async function mayStay(
  db: Database,
  state: string,
  base: string | null,
  stays: readonly string[],
): Promise<boolean> {
  const kept = new Set((await keptAt(db, state, stays)).map(({ address }) => address));
  const others = stays.filter((address) => !kept.has(address)).map(pageKey);
  if (others.length === 0) return true;
  if (base === null) return false;
  const there = and(eq(knowledgeStatePages.state, base), inArray(knowledgeStatePages.key, others));
  return (await db.$count(knowledgeStatePages, there)) === 0;
}

/**
 * An article that lacks pictures which may come another day goes in as open: the next update reads it again. Only once in a row: when that was so in this very revision already, it rests
 * now, or a wiki that never answers would have the same articles read for ever (#924). Who wants everything read again gets that chance anew.
 */
async function leftOpen(
  db: Database,
  { base, onlyChanged }: Pick<Run, "base" | "onlyChanged">,
  batch: SiteBatch,
): Promise<SiteBatch> {
  const keys = batch.pages.flatMap(({ isOpen, page }) => (isOpen ? [pageKey(page.reference)] : []));
  if (keys.length === 0) return batch;
  const inUse = new Map(
    base === null || !onlyChanged
      ? []
      : (
          await db
            .select({ key: knowledgeStatePages.key, revision: knowledgePages.revision })
            .from(knowledgeStatePages)
            .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
            .where(and(eq(knowledgeStatePages.state, base), inArray(knowledgeStatePages.key, keys)))
        ).map(({ key, revision }) => [key, revision] as const),
  );
  return {
    ...batch,
    pages: batch.pages.map((one) => {
      const { reference, revision } = one.page;
      if (!one.isOpen || revision === undefined) return one;
      const open = openRevision(revision);
      if (inUse.get(pageKey(reference)) === open) return one;
      return { ...one, page: { ...one.page, revision: open } };
    }),
  };
}

/** The articles at `keys` were read once more: whatever came of it, the pages in use are open no longer. In their own row, since nothing else of them has changed. */
async function closeOpen(tx: Database, state: string, base: string, keys: readonly string[]) {
  if (keys.length === 0) return;
  const open = tx
    .select({ id: knowledgePages.id })
    .from(knowledgePages)
    .innerJoin(knowledgeStatePages, eq(knowledgeStatePages.page, knowledgePages.id))
    .innerJoin(knowledgeSitePages, eq(knowledgeSitePages.key, knowledgeStatePages.key))
    .where(
      and(
        ...[eq(knowledgeStatePages.state, base), eq(knowledgeSitePages.state, state)],
        ...[inArray(knowledgeStatePages.key, keys), isOpenInUse],
      ),
    );
  await tx
    .update(knowledgePages)
    .set({ revision: sql`rtrim(revision, '+')` })
    .where(inArray(knowledgePages.id, open));
}

/**
 * What a batch says `without` pictures, as the page it means: the text in use as its reader would write it without them. With nothing to take out it is one that stays, or one that was
 * not read. Whether an article was given out as unchanged is asked where every other one that stays is ({@link mayStay}). `own`: the page is the server's, and not what the container says.
 */
async function withTextInUse(
  db: Database,
  state: string,
  base: string | null,
  { without, ...batch }: SiteBatch,
): Promise<{ readonly batch: SiteBatch; readonly own?: string; readonly oldTexts?: OldTexts }> {
  if (without === undefined) return { batch };
  const { listed, files, unread } = without;
  const asItIs = {
    batch:
      unread === undefined
        ? { ...batch, stays: [...(batch.stays ?? []), listed] }
        : { ...batch, unread: [...batch.unread, { listed, code: unread }] },
  };
  // One that the wiki does not have any more, or does not allow, does not stay at all.
  if (base === null || (unread !== undefined && !KNOWLEDGE_FAILED_THIS_TIME.has(unread)))
    return asItIs;
  if (unread === undefined && (await keptAt(db, state, [listed])).length === 0) return asItIs;
  const [old] = await db
    .select()
    .from(knowledgePages)
    .innerJoin(knowledgeStatePages, eq(knowledgeStatePages.page, knowledgePages.id))
    .where(and(eq(knowledgeStatePages.state, base), eq(knowledgeStatePages.key, pageKey(listed))));
  if (old === undefined) return asItIs;
  const { reference, pageId, title, original, version, date, revision, lost } = old.knowledge_pages;
  const barred = files.map(({ address }) => address);
  const text = withoutPicturesOf(old.knowledge_pages.text, new Set(barred));
  if (text === old.knowledge_pages.text) return asItIs;
  const counts = new Map(lost.map(({ code, count }) => [code, count]));
  for (const { code } of files) counts.set(code, (counts.get(code) ?? 0) + 1);
  const page = {
    ...{ reference, parent: null, position: 0, title, text, original },
    ...(pageId === null ? {} : { pageId }),
    ...(version === null ? {} : { version }),
    ...(date === null ? {} : { date }),
    // Read once more it is open no longer; one that was not read is what it was.
    ...(revision === null
      ? {}
      : { revision: unread === undefined ? revision.replace(/\+$/, "") : revision }),
    lost: [...counts].map(([code, count]) => ({ code, count })),
  };
  return {
    batch: { ...batch, pages: [...batch.pages, { listed, page, barred }] },
    own: listed,
    oldTexts: new Map([[reference, unread ?? null]]),
  };
}

/** An address in one form: the text in use has brackets as `%28`, and the wiki may name them as they are. */
const plainAddress = (address: string) => {
  try {
    return decodeURIComponent(address);
  } catch {
    return address;
  }
};

/** The pages that lost a picture the state in use shows, because the container has left it out for its licence. */
async function picturesGone(
  db: Database,
  base: string | null,
  pages: SiteBatch["pages"],
): Promise<Gone> {
  const none: Gone = { count: 0, pages: [] };
  const left = pages.filter(({ barred = [] }) => barred.length > 0);
  if (base === null || left.length === 0) return none;
  const keys = left.map(({ page }) => pageKey(page.reference));
  const before = await db
    .select({ key: knowledgeStatePages.key, text: knowledgePages.text })
    .from(knowledgeStatePages)
    .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
    .where(and(eq(knowledgeStatePages.state, base), inArray(knowledgeStatePages.key, keys)));
  return left.reduce((all, { page: { reference, original }, barred = [] }) => {
    const key = pageKey(reference);
    const credits = creditsOf(before.find((one) => one.key === key)?.text ?? "") ?? [];
    const shown = new Set(credits.map(({ address }) => plainAddress(address)));
    if (!barred.some((file) => shown.has(plainAddress(file)))) return all;
    return { count: all.count + 1, pages: [...all.pages, { key, original }] };
  }, none);
}

interface Gone {
  readonly count: number;
  readonly pages: KnowledgeReport["picturesGoneFrom"];
}

async function addGone(tx: Database, state: string, gone: Gone): Promise<void> {
  const [row] = await tx
    .select({ report: knowledgeStates.report })
    .from(knowledgeStates)
    .where(eq(knowledgeStates.id, state));
  if (row === undefined) return;
  const { picturesGone: count = 0, picturesGoneFrom: from = [] } = row.report;
  const report = {
    ...row.report,
    picturesGone: count + gone.count,
    picturesGoneFrom: [...from, ...gone.pages].slice(0, KNOWLEDGE_REPORT_EXAMPLES),
  };
  await tx.update(knowledgeStates).set({ report }).where(eq(knowledgeStates.id, state));
}

/**
 * Hands the articles that the state in use has in the very revision of the list to the entrance as such that stay, once the list is whole: an earlier part of it may be out of
 * date by then. One with pictures waits until their licences have been asked for ({@link keptArticles}). A stop in between is no harm: those that are left come next time, or are read. Answers the number of the next batch, `undefined` when the state has ended.
 */
async function keepUnchanged(
  db: Database,
  entrance: SiteEntrance,
  state: string,
  run: Run,
  first: number,
): Promise<number | undefined> {
  if (!run.isListed)
    await db.update(knowledgeSites).set({ isListed: true }).where(eq(knowledgeSites.state, state));
  if (!run.onlyChanged || run.base === null) return first;
  for (let number = first; ; number++) {
    const rows = await db
      .select({ key: knowledgeSitePages.key, reference: knowledgeSitePages.address })
      .from(knowledgeSitePages)
      .innerJoin(
        knowledgeStatePages,
        and(
          eq(knowledgeStatePages.state, run.base),
          eq(knowledgeStatePages.key, knowledgeSitePages.key),
        ),
      )
      .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
      .where(
        and(
          waiting(state),
          eq(knowledgePages.revision, knowledgeSitePages.revision),
          eq(sql`cardinality(${knowledgePages.pictures})`, 0),
        ),
      )
      .limit(KNOWLEDGE_BATCH_LIMITS.references);
    if (rows.length === 0) return number;
    const keys = rows.map(({ key }) => key);
    const answer = await entrance.addBatch(
      state,
      number,
      { pages: [], stays: rows.map(({ reference }) => ({ reference })), unread: [] },
      async (tx) => {
        await tx
          .update(knowledgeSitePages)
          .set({ isDone: true })
          .where(and(eq(knowledgeSitePages.state, state), inArray(knowledgeSitePages.key, keys)));
      },
      endingOf(state, run),
    );
    if (!("stored" in answer) || answer.status !== "filling") return undefined;
  }
}

/** An address as `URL` writes it, without the place on its page. */
function normalized(address: string): string | undefined {
  if (!URL.canParse(address)) return undefined;
  const url = new URL(address);
  url.hash = "";
  return url.href;
}

interface Listed {
  readonly address: string;
  readonly pageId?: number;
  readonly revision?: string;
}

async function list(tx: Database, state: string, found: readonly Listed[]): Promise<void> {
  const all = [...new Map(found.map((one) => [one.address, one])).values()];
  if (all.length === 0) return;
  if ((await tx.$count(knowledgeSitePages, eq(knowledgeSitePages.state, state))) >= MOST_LISTED)
    return;
  for (let at = 0; at < all.length; at += 1000)
    await tx
      .insert(knowledgeSitePages)
      .values(all.slice(at, at + 1000).map((one) => ({ state, key: pageKey(one.address), ...one })))
      .onConflictDoNothing();
}

// ------------------------------------------------------------------------------------------------- what a person does

export interface KnowledgeSitesDeps {
  readonly db: Database;
  readonly entrance: Pick<KnowledgeEntrance, "open">;
  readonly jobs: Pick<KnowledgeJobs, "add" | "stop">;
  readonly hosts: readonly KnowledgeHost[];
  readonly mostPages: number;
  readonly onRest?: OnSiteRest;
  readonly isConnected: () => Promise<boolean>;
  readonly recordAudit: RecordAudit;
  readonly now?: () => Date;
}

const notFound = () => new ApiProblem("not_found", "No such knowledge source, look or reading");

/** What a reading needs to begin. */
export type SiteReading = Pick<
  typeof knowledgeSites.$inferSelect,
  "start" | "pictures" | "pause" | "mediaWiki" | "licence" | "onlyChanged"
>;

export class KnowledgeSites {
  private readonly deps: KnowledgeSitesDeps;
  private readonly db: Database;
  private readonly now: () => Date;

  constructor(deps: KnowledgeSitesDeps) {
    this.deps = deps;
    this.db = deps.db;
    this.now = deps.now ?? (() => new Date());
  }

  /** @throws ApiProblem `not_found`, also for a source of files */
  async of(source: string): Promise<KnowledgeSiteResponse> {
    await this.requireWiki(source);
    const state = await openState(this.db, source);
    return {
      hosts: [...this.deps.hosts],
      container: await this.deps.isConnected(),
      mostPages: this.deps.mostPages,
      progress: state === undefined ? null : await this.progress(state),
    };
  }

  /** @throws ApiProblem `not_found`; `knowledge_no_container`; `knowledge_host_not_allowed` */
  async look(
    { userId }: Principal,
    source: string,
    { start, pictures }: LookAtKnowledgeSiteRequest,
  ): Promise<KnowledgeSiteLook> {
    await this.requireWiki(source);
    const address = await this.requireReadable(start);
    const parameters = { start: address, pictures, source };
    const id = await this.deps.jobs.add({ kind: "site-look", parameters, createdBy: userId });
    return { id, start: address, pictures, status: "waiting", looked: null, closed: null };
  }

  /** @throws ApiProblem `not_found` */
  async lookOf(source: string, look: string): Promise<KnowledgeSiteLook> {
    return lookFrom(await this.lookRow(source, look));
  }

  /**
   * Opens a new state and lets the container fill it.
   *
   * @throws ApiProblem `not_found`; `conflict` for a look that is too old or was no yes; `knowledge_answers_missing`; `knowledge_state_open`;
   *   `knowledge_site_busy`; and as {@link look}
   */
  async start(
    principal: Principal,
    transport: Transport,
    source: string,
    { look, mediaWiki }: StartKnowledgeSiteRequest,
  ): Promise<KnowledgeSiteResponse> {
    const row = await this.lookRow(source, look);
    const { looked, start, pictures } = lookFrom(row);
    const age = this.now().getTime() - (row.endedAt?.getTime() ?? 0);
    if (looked === null || looked.onlyQueries || age > LOOK_LIVES_MS)
      throw new ApiProblem("conflict", "This look does not allow a start");
    const run = runOf(looked.mediaWiki, mediaWiki);
    const reading = {
      ...{ start, pictures, pause: Math.ceil(looked.pause), mediaWiki: run },
      ...{ licence: licenceOf(looked), onlyChanged: false },
    };
    const by = { kind: "person", userId: principal.userId } as const;
    await this.begin(source, by, reading, (tx) => this.audit(tx, principal, transport, source));
    return this.of(source);
  }

  /**
   * Opens a new state and lets the container fill it, for a person who has looked or for a schedule that has nobody to look. The hosts that are allowed now count, and the container
   * asks the site itself afresh what it forbids. `within`: in the same transaction, as an entry of the audit log. Answers the state.
   *
   * @throws ApiProblem `not_found`; `knowledge_answers_missing`; `knowledge_state_open`; `knowledge_site_busy`; and as {@link look}
   */
  async begin(
    source: string,
    by: Preparer,
    reading: SiteReading,
    within?: (tx: Database, state: string) => Promise<void>,
  ): Promise<string> {
    await this.requireWiki(source);
    await this.requireReadable(reading.start);
    const { start, pictures, mediaWiki } = reading;
    return this.busy(() =>
      this.deps.entrance.open(source, by, { uploaded: false }, async (tx, state) => {
        await tx.insert(knowledgeSites).values({ state, startedAt: this.now(), ...reading });
        // The list of a wiki comes from its interface.
        if (mediaWiki?.way !== "interface") await list(tx, state, [{ address: start }]);
        await within?.(tx, state);
        await this.deps.jobs.add({
          ...{ kind: "site", subject: state, tx },
          createdBy: by.kind === "person" ? by.userId : null,
          parameters: { start, pictures, hasRead: false, mediaWiki },
        });
      }),
    );
  }

  /** How the state in use was read, for the next reading to begin in the same way; `null` when it came in differently. */
  async lastReading(source: string): Promise<SiteReading | null> {
    const [row] = await this.db
      .select()
      .from(knowledgeSites)
      .innerJoin(knowledgeSources, eq(knowledgeSources.liveState, knowledgeSites.state))
      .where(and(eq(knowledgeSources.id, source), isNull(knowledgeSources.deletedAt)));
    if (row === undefined) return null;
    const { start, pictures, pause, mediaWiki, licence, onlyChanged } = row.knowledge_sites;
    return { start, pictures, pause, mediaWiki, licence, onlyChanged };
  }

  /** @throws ApiProblem `not_found` when nothing is being read */
  async pause(source: string): Promise<KnowledgeSiteResponse> {
    const state = await this.requireReading(source);
    await this.db
      .update(knowledgeSites)
      .set({ byPerson: true })
      .where(eq(knowledgeSites.state, state.id));
    await this.deps.jobs.stop(state.id);
    await this.deps.onRest?.(state.id, "stopped").catch(() => {});
    return this.of(source);
  }

  /** @throws ApiProblem `not_found`; `knowledge_site_busy`; and as {@link look} */
  async goOn(
    principal: Principal,
    transport: Transport,
    source: string,
  ): Promise<KnowledgeSiteResponse> {
    const state = await this.requireReading(source);
    const progress = await this.progress(state);
    if (progress === null) throw notFound();
    if (progress.status === "reading") return this.of(source);
    await this.requireReadable(progress.start);
    const { start, pictures } = progress;
    const [run] = await this.db
      .select({ mediaWiki: knowledgeSites.mediaWiki, isListed: knowledgeSites.isListed })
      .from(knowledgeSites)
      .where(eq(knowledgeSites.state, state.id));
    await this.busy(() =>
      this.db.transaction(async (tx) => {
        // Somebody acts: „Zu erledigen“ need not tell any more that updates come to nothing. Locked, or the schedule could throw this very reading away meanwhile.
        await tx
          .update(knowledgeSources)
          .set({ updateHaltedAt: null })
          .where(eq(knowledgeSources.id, source));
        if ((await lockState(tx, state.id))?.status !== "filling") throw notFound();
        await tx
          .update(knowledgeSites)
          .set({ byPerson: false, closed: null })
          .where(eq(knowledgeSites.state, state.id));
        await this.audit(tx, principal, transport, source);
        await this.deps.jobs.add({
          ...{ kind: "site", subject: state.id, createdBy: principal.userId, tx },
          parameters: {
            ...{ start, pictures, hasRead: state.pages > 0 },
            ...{ mediaWiki: run?.mediaWiki ?? null, hasList: run?.isListed ?? false },
          },
        });
      }),
    );
    return this.of(source);
  }

  // ----------------------------------------------------------------------------------------------------------------

  private async progress({ id, status }: StateRow): Promise<KnowledgeSiteProgress | null> {
    const [site] = await this.db.select().from(knowledgeSites).where(eq(knowledgeSites.state, id));
    if (site === undefined || status !== "filling") return null;
    const isReading =
      (await this.db.$count(
        knowledgeJobs,
        and(eq(knowledgeJobs.subject, id), inArray(knowledgeJobs.status, ["waiting", "running"])),
      )) > 0;
    return {
      start: site.start,
      pictures: site.pictures,
      status: isReading ? "reading" : "paused",
      byPerson: site.byPerson,
      closed: isReading ? null : site.closed,
      ...(await this.left(id)),
      pause: site.pause,
      startedAt: site.startedAt.toISOString(),
    };
  }

  private async left(state: string): Promise<Pick<KnowledgeSiteProgress, "left" | "questions">> {
    const left = await this.db.$count(knowledgeSitePages, waiting(state));
    const kept = keptArticles(this.db, state);
    const [row] = await this.db
      .select({ pages: count() })
      .from(kept)
      .where(sql`not ${kept.isOpen}`);
    const asked = row?.pages ?? 0;
    return { left, questions: left - asked + Math.ceil(asked / SITE_BATCH_LIMITS.next) };
  }

  private async requireWiki(id: string): Promise<void> {
    const [found] = await this.db
      .select({ one: count() })
      .from(knowledgeSources)
      .where(
        and(
          eq(knowledgeSources.id, id),
          eq(knowledgeSources.kind, "wiki"),
          isNull(knowledgeSources.deletedAt),
        ),
      );
    if (found?.one !== 1) throw notFound();
  }

  /** The open state of a source, when it is the reading of a site that fills it. */
  private async requireReading(source: string): Promise<StateRow> {
    await this.requireWiki(source);
    const state = await openState(this.db, source);
    if (state?.status !== "filling" || (await this.progress(state)) === null) throw notFound();
    return state;
  }

  /** The address as it is asked for. The container checks its own list again. */
  private async requireReadable(start: string): Promise<string> {
    const address = normalized(start);
    const url = address === undefined ? undefined : new URL(address);
    const host = url === undefined ? undefined : knowledgeHostOf(url);
    if (
      address === undefined ||
      host === undefined ||
      !this.deps.hosts.includes(host) ||
      address.includes("?") ||
      `${url?.username}${url?.password}` !== "" ||
      // Letters of other alphabets are longer once they are written as an address.
      address.length > KNOWLEDGE_BATCH_LIMITS.reference
    )
      throw new ApiProblem(
        "knowledge_host_not_allowed",
        "The install may not read from this address",
      );
    if (!(await this.deps.isConnected()))
      throw new ApiProblem("knowledge_no_container", "The knowledge container is not connected");
    return address;
  }

  private async lookRow(source: string, look: string): Promise<KnowledgeJobRow> {
    const [row] = await this.db
      .select()
      .from(knowledgeJobs)
      .where(
        and(
          eq(knowledgeJobs.id, look),
          eq(knowledgeJobs.kind, "site-look"),
          sql`${knowledgeJobs.parameters}->>'source' = ${source}`,
        ),
      );
    if (row === undefined) throw notFound();
    return row;
  }

  /** One site at a time in the whole install: the database says so, whoever is faster. */
  private async busy<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (findErrorCode(error, UNIQUE_VIOLATION) === undefined) throw error;
      throw new ApiProblem("knowledge_site_busy", "Another site is being read");
    }
  }

  private async audit(
    tx: Database,
    principal: Principal,
    transport: Transport,
    id: string,
  ): Promise<void> {
    const [source] = await tx
      .select({ element: knowledgeSources.element, name: knowledgeSources.name })
      .from(knowledgeSources)
      .where(eq(knowledgeSources.id, id));
    if (source === undefined) throw notFound();
    const actor = { userId: principal.userId, tokenId: principal.tokenId, transport };
    await this.deps.recordAudit(
      { type: "knowledge-source", actor, action: "read-site", source: id, ...source },
      tx,
    );
  }
}

/** How the reading goes: the choice of a person, as far as the look found it. */
function runOf(
  looked: MediaWikiLooked | null,
  choice: MediaWikiChoice | undefined,
): MediaWikiRun | null {
  if (looked?.way !== "interface") {
    if (choice === undefined) return looked;
  } else if (
    choice?.nameSpaces.every((id) => looked.nameSpaces.some((space) => space.id === id)) &&
    choice.languages.every((code) =>
      looked.nameSpaces.some((space) => space.languages.some((one) => one.code === code)),
    ) &&
    // Without a licence of the wiki there is nothing that could cover them.
    (!choice.coversPictures || looked.licence !== null)
  ) {
    const { way, articles, language, home, interface: address } = looked;
    const { coversPictures, ...rest } = choice;
    const coveredBy = coversPictures ? looked.licence : null;
    return { ...rest, coveredBy, way, articles, language, home, interface: address };
  }
  throw new ApiProblem("conflict", "The choice does not fit what the look found");
}

/** What the site said about its rights: a wiki over its interface, any other site on its first page. */
function licenceOf({ mediaWiki, licences: [address] }: KnowledgeSiteLooked): SiteLicence | null {
  if (mediaWiki?.way === "interface") return mediaWiki.licence;
  return address === undefined ? null : { name: null, address };
}

function lookFrom(row: KnowledgeJobRow): KnowledgeSiteLook {
  const { start, pictures } = lookParameters(row);
  const about = { id: row.id, start, pictures, looked: null, closed: null };
  if (row.status === "waiting" || row.status === "running") return { ...about, status: "waiting" };
  const found = row.status === "done" ? SiteLookBatch.safeParse(row.kept) : undefined;
  if (found?.success !== true) return { ...about, status: "failed" };
  if ("closed" in found.data) return { ...about, status: "closed", closed: found.data };
  return { ...about, status: "looked", looked: KnowledgeSiteLooked.parse(found.data) };
}
