import { createHash } from "node:crypto";
import {
  DictionaryBatch,
  KNOWLEDGE_BATCH_BYTES,
  KNOWLEDGE_BATCH_LIMITS,
  KNOWLEDGE_FAILED_THIS_TIME,
  KNOWLEDGE_REPORT_EXAMPLES,
  type KnowledgeAction,
  KnowledgeBatch,
  type KnowledgeBatchRefusal,
  type KnowledgeEndReason,
  type KnowledgeFileAnswers,
  type KnowledgeFilesAnswers,
  type KnowledgeHold,
  type KnowledgeHoldingAnswers,
  type KnowledgeLost,
  type KnowledgeOpenState,
  type KnowledgePageInput,
  type KnowledgeReport,
  type KnowledgeSeenAnswers,
  type KnowledgeStay,
  type KnowledgeUnread,
  type SiteLicence,
  type UseKnowledgeStateRequest,
} from "@c4visual/api-contract";
import { cleanForeignText } from "@c4visual/markdown";
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { Principal, Transport } from "../auth/permissions.ts";
import type { Database } from "../db/client.ts";
import {
  type ConfirmedFiles,
  KNOWLEDGE_OPEN_STATUSES,
  knowledgeConfirmations,
  knowledgePages,
  knowledgeRemovedPages,
  knowledgeSites,
  knowledgeSources,
  knowledgeStateFiles,
  knowledgeStatePages,
  knowledgeStatePictures,
  knowledgeStates,
  pictures,
} from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import type { PictureService } from "../pictures/service.ts";
import type { RecordAudit } from "../write/audit.ts";
import { countFiles, freshAddress, newAddress, rememberGone } from "./addresses.ts";
import { textsSetAside } from "./aside.ts";
import { closeReport, emptyDictionaryReport, isSeen, storeTables } from "./dictionary.ts";
import { leaveOutCopies, settleWiki } from "./moved.ts";
import { timeOfAnswer, timeOfOpening } from "./order.ts";
import type { PageChecker } from "./page-checker.ts";
import {
  contentHashOf,
  nameRemoved,
  removedFrom,
  removedPages,
  rowsOf,
  takeOut,
  textHashOf,
  withPlaces,
} from "./removed.ts";
import {
  addToTexts,
  dropUnshown,
  lockRoot,
  lockSource,
  lockState,
  lockStates,
  nameOf,
  openState,
  rootOf,
  type SourceRow,
  type StateRow,
} from "./rows.ts";
import { answersNow, requireSeen } from "./seen.ts";
import { reparent, settle } from "./tree.ts";
import { articlesOf, wikiOf } from "./wikis.ts";

// The one entrance for content from outside (ADR-0053 §2): a prepared new state of one source, filled in batches by a person's upload, a
// schedule or a later agent, and used as a whole or refused. The one writer of states, pages and `live_state`. Whatever comes in is foreign
// input, also what our own reader sends.

export interface KnowledgeLimits {
  /** Pages and bytes of pictures of one state. */
  readonly pages: number;
  readonly pictureBytes: number;
  /** Bytes of the texts of all sources together. */
  readonly textBytes: number;
  /** Columns of one dictionary. */
  readonly dictionaryColumns: number;
}

/** So many pages that take too long end a state: a hostile file must not hold the checker for hours. */
export const SLOW_PAGES_MAX = 20;

/** Who prepares: a person, or a schedule. */
export type Preparer =
  { readonly kind: "person"; readonly userId: string } | { readonly kind: "schedule" };

export type BatchAnswer =
  | { readonly stored: true; readonly status: StateRow["status"] }
  | { readonly refused: KnowledgeBatchRefusal };

/**
 * What a job writes about itself in the same transaction, so that both hold or neither. It runs last, with the rows of the source and the state locked:
 * whoever locks the row of a job must not ask for theirs after it.
 */
export type Within = (tx: Database) => Promise<void>;
/** What belongs to the end of a state, whoever ends it: a limit does it in the middle of a batch. */
export interface Ending {
  readonly within?: Within;
  /** Says where each page stands, for a reader that knows it only once all of them are there. */
  readonly arrange?: (
    pages: readonly { readonly key: string; readonly reference: string }[],
  ) => ReadonlyMap<string, string | null>;
}

/**
 * Pages of a batch whose text is the one in use, with less in it, by their reference. With a code it could not be read this time, and its day is that of before; `null`: it was found
 * unchanged.
 */
export type OldTexts = ReadonlyMap<string, KnowledgeUnread["code"] | null>;

type LostCode = KnowledgeLost["code"];
export type PictureAnswer =
  | { readonly hash: string }
  | { readonly lost: LostCode }
  | { readonly limit: "limit-all-pictures" | "limit-pictures" };

export interface KnowledgeEntranceDeps {
  readonly db: Database;
  readonly pictures: PictureService;
  readonly checker: Pick<PageChecker, "check">;
  readonly limits: KnowledgeLimits;
  readonly recordAudit: RecordAudit;
  readonly log?: { error(object: object, message: string): void };
  readonly now?: () => Date;
}

export const EMPTY_REPORT: KnowledgeReport = {
  added: 0,
  changed: 0,
  same: 0,
  gone: 0,
  removed: 0,
  lost: {},
  unread: {},
  unreadExamples: [],
  samePlace: 0,
  samePlaces: [],
  picturesGone: 0,
  picturesGoneFrom: [],
};

/** A page's place in one state, made of its reference. Its address, which people use, is another thing (`addresses.ts`). */
export const pageKey = (reference: string) =>
  createHash("sha256").update(reference).digest("hex").slice(0, 32);

type Told = Pick<typeof knowledgeSites.$inferSelect, "licence" | "mediaWiki">;

/**
 * One that was not told, and one that has neither name nor address, name nothing. **At the same address a missing name says nothing only for a reading that never tells one:** page by page a site
 * names just the address, a MediaWiki over its interface the name as well. When the interface names none any more, that is another licence: the container then leaves out the pictures it covered.
 */
function isSameLicence(a: Told, b: Told): boolean {
  const [name, other] = [a.licence?.name ?? null, b.licence?.name ?? null];
  const address = a.licence?.address ?? null;
  if (address !== (b.licence?.address ?? null)) return false;
  if (name === other) return true;
  const lacks = name === null ? a : other === null ? b : undefined;
  return address !== null && lacks !== undefined && lacks.mediaWiki?.way !== "interface";
}

export interface Licences {
  readonly before: SiteLicence | null;
  readonly now: SiteLicence | null;
  /** The site names another one than for the state in use, or none any more: then the company has to say again on what basis it keeps a copy, whoever began the reading (#1017). */
  readonly isOther: boolean;
}

/**
 * The licences a site named for a prepared state and for the one in use; `undefined` when one of the two was not read from a site. **The one rule for the question:** the server refuses by it
 * (`use`), an update waits by it (`holdsOf`), and the page asks by it (`held` of `knowledgeUpdates`).
 */
export async function licencesOf(
  db: Database,
  prepared: string,
  live: string | null,
): Promise<Licences | undefined> {
  if (live === null) return undefined;
  const rows = await db
    .select({
      state: knowledgeSites.state,
      licence: knowledgeSites.licence,
      mediaWiki: knowledgeSites.mediaWiki,
    })
    .from(knowledgeSites)
    .where(inArray(knowledgeSites.state, [prepared, live]));
  const [now, before] = [prepared, live].map((state) => rows.find((row) => row.state === state));
  if (now === undefined || before === undefined) return undefined;
  return {
    before: before.licence,
    now: now.licence,
    isOther: !isSameLicence(before, now),
  };
}

/** Both questions of ADR-0053 §6 before anything comes in, the one on AI too: its "no" is an answer, not a silence. */
function requireAnswers({ basis, aiAt }: Pick<SourceRow, "basis" | "aiAt">): void {
  if (basis === null || aiAt === null)
    throw new ApiProblem("knowledge_answers_missing", "One of the two questions is not answered");
}

/**
 * What a state that comes into use says about its source: the answers given for its files, with who gave them and when. One that somebody gave for the
 * source since then is newer and stays. The times say in which order that was (`order.ts`), not what the clock said.
 */
function answersOf(state: StateRow, source: SourceRow): Partial<SourceRow> {
  const { answers, preparedBy, preparedByName, createdAt } = state;
  if (answers === null) return {};
  const isNewer = (at: Date | null) => at !== null && at > createdAt;
  return {
    ...("rightsHolder" in answers ? { rightsHolder: answers.rightsHolder } : {}),
    ...(isNewer(source.basisAt)
      ? {}
      : {
          basis: answers.basis,
          basisText: answers.text,
          basisBy: preparedBy,
          basisByName: preparedByName,
          basisAt: createdAt,
        }),
    ...(isNewer(source.aiAt)
      ? {}
      : { ai: answers.ai, aiBy: preparedBy, aiByName: preparedByName, aiAt: createdAt }),
  };
}

/**
 * The answers that hold for the files of a state once it is in use: {@link answersOf} in the words of the question. The page shows them, `use` compares them with what the person
 * saw, and the confirmation says them, so that all three are one. `null` for a state that brings none.
 */
export function holdingAnswers(state: StateRow, source: SourceRow): KnowledgeHoldingAnswers | null {
  if (state.answers === null) return null;
  const { basis, basisText, ai } = { ...source, ...answersOf(state, source) };
  return {
    ...state.answers,
    ...(basis === null || basisText === null ? {} : { basis, text: basisText }),
    ai,
  };
}

/** Whether `seen` says what `holding` says. A page of 0.6.5 says nothing, and what it showed may be old: that is no yes. */
const sawThese = (
  seen: KnowledgeHoldingAnswers | undefined,
  { basis, text, ai, rightsHolder }: KnowledgeHoldingAnswers,
): boolean =>
  seen?.basis === basis &&
  seen.text === text &&
  seen.ai === ai &&
  seen.rightsHolder === rightsHolder;

const notFound = () => new ApiProblem("not_found", "No such knowledge source or state");
const changed = () =>
  new ApiProblem("knowledge_state_changed", "The prepared state is not the one that was looked at");

/** The pictures of one state take too much; that of all sources is the store's `picture_store_full`. */
class TooManyPictures extends Error {}

/** Undoes the transaction of a batch and carries why. */
class Refused extends Error {
  readonly refusal: KnowledgeBatchRefusal;
  constructor(refusal: KnowledgeBatchRefusal) {
    super(refusal.code);
    this.refusal = refusal;
  }
}

/** Whether `principal` may look into an open state: what somebody uploaded is theirs until it is in use. */
export const seesState = (state: StateRow, principal: Pick<Principal, "userId">) =>
  !state.uploaded || state.preparedBy === principal.userId;

export function openStateOf(
  state: StateRow,
  principal: Pick<Principal, "userId">,
): KnowledgeOpenState {
  return {
    id: state.id,
    status: state.status as KnowledgeOpenState["status"],
    reason: state.reason,
    preparedBy: state.preparedByName,
    preparedKind: state.preparedKind,
    since: state.createdAt.toISOString(),
    changedAt: state.changedAt.toISOString(),
    visible: seesState(state, principal),
  };
}

/** What speaks against using this update of a site by itself; `undefined` for a state that is none. */
async function holdsOf(
  tx: Database,
  source: SourceRow,
  state: StateRow,
): Promise<KnowledgeHold[] | undefined> {
  const [site] = await tx.select().from(knowledgeSites).where(eq(knowledgeSites.state, state.id));
  if (site?.isUpdate !== true || source.liveState === null) return undefined;
  const [live] = await tx
    .select({ pages: knowledgeStates.pages })
    .from(knowledgeStates)
    .where(eq(knowledgeStates.id, source.liveState));
  const licences = await licencesOf(tx, state.id, source.liveState);
  return [
    ...(state.pages * 2 < (live?.pages ?? 0) ? (["fewer-pages"] as const) : []),
    ...(licences?.isOther === true ? (["licence"] as const) : []),
    ...(state.report.samePlace > 0 ? (["same-place"] as const) : []),
    ...(source.ended ? (["ended"] as const) : []),
  ];
}

export class KnowledgeEntrance {
  private readonly deps: KnowledgeEntranceDeps;
  private readonly db: Database;
  private readonly now: () => Date;

  constructor(deps: KnowledgeEntranceDeps) {
    this.deps = deps;
    this.db = deps.db;
    this.now = deps.now ?? (() => new Date());
  }

  /**
   * Opens a new state of a source. `uploaded`: from files that person chose, so nobody else sees it and it lives a day.
   *
   * @throws ApiProblem `not_found`; `knowledge_answers_missing`; `knowledge_state_open` with who prepared the open one
   */
  async open(
    sourceId: string,
    by: Preparer,
    options: {
      readonly uploaded: boolean;
      /** Both questions of ADR-0053 §6, answered for these very files. Without them those of the source hold. */
      readonly answers?: KnowledgeFileAnswers | KnowledgeFilesAnswers;
      /** What held for the source when somebody gave these answers. */
      readonly seen?: KnowledgeSeenAnswers | undefined;
    },
    within?: (tx: Database, state: string) => Promise<void>,
  ): Promise<string> {
    return this.db.transaction(async (tx) => {
      const source = await lockSource(tx, sourceId);
      if (source === undefined) throw notFound();
      if (options.answers === undefined) requireAnswers(source);
      const open = await openState(tx, sourceId);
      if (open !== undefined)
        throw new ApiProblem(
          "knowledge_state_open",
          "The source has a prepared state nobody has decided on",
          openStateOf(open, { userId: by.kind === "person" ? by.userId : "" }),
        );
      if (options.answers !== undefined)
        requireSeen(answersNow(source), options.seen, options.answers);
      // A failed attempt is told about until the next one.
      await tx
        .update(knowledgeStates)
        .set({ status: "gone" })
        .where(and(eq(knowledgeStates.source, sourceId), eq(knowledgeStates.status, "failed")));
      const now = this.now();
      const [state] = await tx
        .insert(knowledgeStates)
        .values({
          source: sourceId,
          status: "filling",
          preparedKind: by.kind,
          preparedBy: by.kind === "person" ? by.userId : null,
          preparedByName: by.kind === "person" ? await nameOf(tx, by.userId) : null,
          uploaded: options.uploaded,
          base: source.liveState,
          report: EMPTY_REPORT,
          dictionary: source.kind === "dictionary" ? emptyDictionaryReport() : null,
          answers: options.answers ?? null,
          createdAt: timeOfOpening(now, source),
          changedAt: now,
        })
        .returning({ id: knowledgeStates.id });
      if (state === undefined) throw new Error("the state was not created");
      await within?.(tx, state.id);
      return state.id;
    });
  }

  /**
   * Stores a picture for pages of a later batch: cleaned by the store, which gives it its address. One the store does not take is
   * lost, and the page comes without it. `limit`: the state is full and has ended, unless it stays open for other files.
   */
  async addPicture(
    stateId: string,
    file: Uint8Array,
    ending?: Ending | "stays-open",
  ): Promise<PictureAnswer> {
    const state = await this.filling(stateId);
    if (state === undefined) throw notFound();
    const by = state.preparedBy === null ? null : { userId: state.preparedBy };
    try {
      const { hash } = await this.deps.pictures.add(by, file, "knowledge", async (tx, picture) => {
        const locked = await lockState(tx, stateId);
        if (locked?.status !== "filling") throw notFound();
        const added = await tx
          .insert(knowledgeStatePictures)
          .values({ state: stateId, hash: picture.hash })
          .onConflictDoNothing()
          .returning({ hash: knowledgeStatePictures.hash });
        if (added.length === 0) return;
        const pictureBytes = locked.pictureBytes + picture.bytes;
        if (pictureBytes > this.deps.limits.pictureBytes) throw new TooManyPictures();
        await tx
          .update(knowledgeStates)
          .set({ pictureBytes, changedAt: this.now() })
          .where(eq(knowledgeStates.id, stateId));
      });
      return { hash };
    } catch (error) {
      const isFull = error instanceof ApiProblem && error.code === "picture_store_full";
      if (isFull || error instanceof TooManyPictures) {
        const limit = isFull ? "limit-all-pictures" : "limit-pictures";
        if (ending !== "stays-open") await this.end(stateId, "stopped", limit, ending);
        return { limit };
      }
      if (!(error instanceof ApiProblem)) throw error;
      const lost = lostCodeOf(error);
      if (lost === undefined) throw error;
      return { lost };
    }
  }

  /**
   * Stores one batch as a whole or refuses it as a whole. The same number again answers as before and changes nothing, so a sender that
   * did not hear the answer may send it once more. `within` runs only when the batch is stored now. `stays-open`: a limit ends the file that is read and
   * not the state, which has others (`files.ts`).
   */
  async addBatch(
    stateId: string,
    number: number,
    input: unknown,
    within?: Within,
    ending?: Ending | "stays-open",
    oldTexts: OldTexts = new Map(),
  ): Promise<BatchAnswer> {
    const parsed = KnowledgeBatch.safeParse(input);
    if (!parsed.success) return { refused: { code: "schema" } };
    const batch = parsed.data;
    if (Buffer.byteLength(JSON.stringify(batch)) > KNOWLEDGE_BATCH_LIMITS.bytes)
      return { refused: { code: "batch-size" } };
    const before = await this.state(stateId);
    if (before === undefined) throw notFound();
    if (number <= before.lastBatch) return { stored: true, status: before.status };
    if (before.status !== "filling") return { refused: { code: "closed" } };
    if (number !== before.lastBatch + 1) return { refused: { code: "gap" } };
    const obvious = obviousProblem(batch);
    if (obvious !== undefined) return { refused: obvious };

    // Without a connection to the database: it may take a while, and others wait in the same line.
    const checked = await this.deps.checker.check(batch.pages, SLOW_PAGES_MAX - before.slowPages);
    const slow: KnowledgeUnread[] = [];
    const pages: { input: KnowledgePageInput; pictures: readonly string[]; index: number }[] = [];
    let problem: KnowledgeBatchRefusal | undefined;
    for (const [index, page] of checked.entries()) {
      const input = batch.pages[index] as KnowledgePageInput;
      if (page === null) {
        const { reference, parent, position, title, original } = input;
        slow.push({ reference, code: "too-slow", page: { parent, position, title, original } });
      } else if (page.problem !== undefined) problem = { ...page.problem, page: index };
      else pages.push({ input, pictures: page.pictures, index });
    }
    if (before.slowPages + slow.length >= SLOW_PAGES_MAX) {
      if (ending !== "stays-open") await this.end(stateId, "failed", "slow-pages", ending);
      return { refused: { code: "slow-pages" } };
    }
    if (problem !== undefined) {
      // They took their time all the same: sent again and again, such a batch must not hold the checker for hours.
      if (slow.length > 0) await this.countSlow(stateId, slow.length);
      return { refused: problem };
    }
    try {
      const status = await this.db.transaction(async (tx) => {
        const answer = await this.store(tx, stateId, number, batch, pages, slow, oldTexts);
        if (answer.isNew) await within?.(tx);
        return answer.status;
      });
      return { stored: true, status };
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      const { refusal } = error;
      const { code } = refusal;
      const isLimit = code === "limit-pages" || code === "limit-text" || code === "limit-pictures";
      if (isLimit && ending !== "stays-open") await this.end(stateId, "stopped", code, ending);
      return { refused: refusal };
    }
  }

  /**
   * {@link addBatch} for a dictionary: tables, or what the reader left out. A list that cannot be used, and one with more columns than this
   * install allows, ends the state as failed: half a list would look like a whole one. `ended`: that has happened.
   */
  async addTables(
    stateId: string,
    number: number,
    input: unknown,
    within?: Within,
  ): Promise<"stored" | "refused" | "ended"> {
    const parsed = DictionaryBatch.safeParse(input);
    if (!parsed.success) return "refused";
    const batch = parsed.data;
    if (Buffer.byteLength(JSON.stringify(batch)) > KNOWLEDGE_BATCH_BYTES || !isSeen(batch))
      return "refused";
    const answer = await this.db.transaction(async (tx) => {
      const state = await lockState(tx, stateId);
      if (state !== undefined && number <= state.lastBatch) return "stored";
      // Its source was deleted meanwhile, or somebody refused it.
      if (state?.status !== "filling") return "ended";
      if (number !== state.lastBatch + 1 || state.dictionary === null) return "refused";
      if ("problem" in batch) return `list-${batch.problem}` as const;
      let { pages, columns, dictionary } = state;
      if ("tables" in batch) {
        const coming = batch.tables.reduce((sum, table) => sum + table.columns.length, 0);
        if (columns + coming > this.deps.limits.dictionaryColumns) return "limit-columns";
        const stored = await storeTables(tx, state, batch.tables);
        if (stored === "duplicate") return "refused";
        pages += stored.tables;
        columns += stored.columns;
        dictionary = stored.report;
      } else dictionary = { ...dictionary, ...batch };
      await tx
        .update(knowledgeStates)
        .set({ pages, columns, dictionary, lastBatch: number, changedAt: this.now() })
        .where(eq(knowledgeStates.id, stateId));
      await within?.(tx);
      return "stored";
    });
    if (answer === "stored" || answer === "refused" || answer === "ended") return answer;
    await this.end(stateId, "failed", answer);
    return "ended";
  }

  /** Whether anything has come into the state of a dictionary: an empty list is none. */
  async holdsTables(stateId: string): Promise<boolean> {
    return ((await this.state(stateId))?.pages ?? 0) > 0;
  }

  private async countSlow(stateId: string, pages: number): Promise<void> {
    await this.db
      .update(knowledgeStates)
      .set({ slowPages: sql`${knowledgeStates.slowPages} + ${pages}` })
      .where(eq(knowledgeStates.id, stateId));
  }

  private async store(
    tx: Database,
    stateId: string,
    number: number,
    batch: KnowledgeBatch,
    pages: readonly { input: KnowledgePageInput; pictures: readonly string[]; index: number }[],
    slow: readonly KnowledgeUnread[],
    oldTexts: OldTexts = new Map(),
  ): Promise<{ readonly status: StateRow["status"]; readonly isNew: boolean }> {
    // The source, its system, the state: in this order, as everybody. The source keeps its element until the batch is stored.
    const [source] = await tx
      .select({ kind: knowledgeSources.kind, element: knowledgeSources.element })
      .from(knowledgeSources)
      .innerJoin(knowledgeStates, eq(knowledgeStates.source, knowledgeSources.id))
      .where(eq(knowledgeStates.id, stateId))
      .for("share", { of: knowledgeSources });
    const root = rootOf(source?.element ?? "");
    await lockRoot(tx, root, "shared");
    const state = await lockState(tx, stateId);
    // Sent once more while the first was still being checked, and that one is stored by now.
    if (state !== undefined && number <= state.lastBatch)
      return { status: state.status, isNew: false };
    if (state?.status !== "filling") throw new Refused({ code: "closed" });
    if (state.dictionary !== null) throw new Refused({ code: "schema" });
    if (state.lastBatch !== number - 1) throw new Refused({ code: "gap" });
    const now = this.now();
    const unread = [...batch.unread, ...slow];
    const isWiki = source?.kind === "wiki";
    const removed = await removedFrom(tx, root);
    const articles = await articlesOf(tx, [stateId, ...(state.base === null ? [] : [state.base])]);
    const former = state.base === null ? null : articles(state.base);
    for (const { input, index } of pages)
      if (isWiki && !isSafeAddress(input.original))
        throw new Refused({ code: "original", page: index });
    const references = [...pages.map(({ input }) => input), ...batch.stays, ...unread].map(
      ({ reference }) => pageKey(reference),
    );
    const known = await tx
      .select({ key: knowledgeStatePages.key })
      .from(knowledgeStatePages)
      .where(
        and(eq(knowledgeStatePages.state, stateId), inArray(knowledgeStatePages.key, references)),
      );
    if (known.length > 0) throw new Refused({ code: "duplicate" });

    // What the state in use has of all these pages.
    const inUse = new Map(
      state.base === null
        ? []
        : (
            await tx
              .select({
                key: knowledgeStatePages.key,
                address: knowledgeStatePages.address,
                page: knowledgeStatePages.page,
                parent: knowledgeStatePages.parent,
                position: knowledgeStatePages.position,
                readAt: knowledgeStatePages.readAt,
                fingerprint: knowledgePages.fingerprint,
                revision: knowledgePages.revision,
                bytes: knowledgePages.bytes,
                pictures: knowledgePages.pictures,
              })
              .from(knowledgeStatePages)
              .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
              .where(
                and(
                  eq(knowledgeStatePages.state, state.base),
                  inArray(knowledgeStatePages.key, references),
                ),
              )
          ).map((row) => [row.key, row] as const),
    );

    // Places that are the address of another article since it was moved: whoever stands there now needs one of its own.
    const foreign = new Set(
      !isWiki || state.base === null
        ? []
        : (
            await tx
              .select({ address: knowledgeStatePages.address })
              .from(knowledgeStatePages)
              .where(
                and(
                  eq(knowledgeStatePages.state, state.base),
                  inArray(knowledgeStatePages.address, references),
                  ne(knowledgeStatePages.address, knowledgeStatePages.key),
                ),
              )
          ).map(({ address }) => address),
    );

    const report = structuredClone(state.report) as {
      -readonly [Name in keyof KnowledgeReport]: KnowledgeReport[Name];
    };
    const places: (typeof knowledgeStatePages.$inferInsert)[] = [];
    let bytes = state.bytes;
    /** Pictures of pages that are there already: they come along without being sent. */
    const brought = new Set<string>();
    const put = (
      key: string,
      page: number,
      place: { readonly parent: string | null; readonly position: number },
      readAt: Date,
      // In a wiki the place names the page, unless the numbers of its articles say otherwise in the end (`movedArticles`).
      address = (isWiki ? inUse.get(key)?.address : undefined) ??
        (foreign.has(key) ? freshAddress(state, key) : newAddress(state, isWiki, key)),
    ) => {
      places.push({ state: stateId, key, address, page, ...place, below: place.parent, readAt });
    };

    const sent = [...new Set(pages.flatMap((page) => page.pictures))];
    const there = new Set(
      sent.length === 0
        ? []
        : (
            await tx
              .select({ hash: knowledgeStatePictures.hash })
              .from(knowledgeStatePictures)
              .where(
                and(
                  eq(knowledgeStatePictures.state, stateId),
                  inArray(knowledgeStatePictures.hash, sent),
                ),
              )
          ).map(({ hash }) => hash),
    );
    const fresh: {
      key: string;
      input: Pick<KnowledgePageInput, "reference" | "parent" | "position">;
      row: ReturnType<typeof pageRow>;
      readAt?: Date | undefined;
    }[] = [];
    const countUnread = (reference: string, code: KnowledgeUnread["code"]) => {
      report.unread = { ...report.unread, [code]: (report.unread[code] ?? 0) + 1 };
      if (report.unreadExamples.length < KNOWLEDGE_REPORT_EXAMPLES)
        report.unreadExamples = [...report.unreadExamples, { reference, code }];
    };
    for (const { input, pictures: shown, index } of pages) {
      const wiki = isWiki ? wikiOf(input.original, articles(stateId)) : null;
      if (removed.has(input, wiki)) {
        report.removed++;
        continue;
      }
      const key = pageKey(input.reference);
      const row = pageRow(state.source, input, shown);
      const old = inUse.get(key);
      bytes += row.bytes;
      for (const { code, count } of input.lost)
        report.lost = { ...report.lost, [code]: (report.lost[code] ?? 0) + count };
      const isSame = old?.fingerprint === row.fingerprint;
      // Everything was read again, and it lacks its pictures only for today: that has to be noted, and not in the page that is in use.
      const opens = isOpen(row.revision) && !isOpen(old?.revision ?? null);
      if (old !== undefined && isSame && !opens) {
        report.same++;
        for (const hash of shown) brought.add(hash);
        put(key, old.page, placeOf(input), now);
        continue;
      }
      for (const hash of shown) {
        if (there.has(hash)) continue;
        // One of this very page in the state in use comes along with its text.
        if (old?.pictures.includes(hash) !== true)
          throw new Refused({ code: "unknown-picture", page: index });
        brought.add(hash);
      }
      if (old === undefined) report.added++;
      else if (isSame) report.same++;
      else report.changed++;
      const failed = oldTexts.get(input.reference);
      // What somebody took out there was another text than the one in use.
      const isDoubtful = removed.hadAt(input.reference) || removed.mayHave(input, wiki, former);
      if (failed === undefined && isDoubtful)
        Object.assign(report, withPlaces(report, [{ key, original: input.original }]));
      if (failed) countUnread(input.reference, failed);
      fresh.push({ key, input, row, readAt: failed ? old?.readAt : undefined });
    }
    for (const { reference, place } of batch.stays) {
      const key = pageKey(reference);
      const old = inUse.get(key);
      if (old === undefined) {
        // Taken out since the reader looked at what is in use: only this page is left out.
        if (!removed.names(reference)) throw new Refused({ code: "unknown-reference" });
        report.removed++;
        continue;
      }
      report.same++;
      bytes += old.bytes;
      for (const hash of old.pictures) brought.add(hash);
      // Found unchanged in its wiki today; a file nobody brought in again stays as old as it is.
      put(
        key,
        old.page,
        place === undefined ? old : placeOf(place),
        isWiki ? now : old.readAt,
        old.address,
      );
    }
    for (const { reference, code, page: known } of unread) {
      const key = pageKey(reference);
      if (isWiki && !inUse.has(key) && removed.names(reference)) {
        report.removed++;
        continue;
      }
      countUnread(reference, code);
      if (!isWiki) {
        // Never the text of an older edition under the name of the new one.
        if (known === undefined) continue;
        const { title, original, ...at } = known;
        if (removed.hadAt(reference))
          Object.assign(report, withPlaces(report, [{ key, original }]));
        fresh.push({
          key,
          input: { reference, ...at },
          row: pageRow(state.source, { reference, title, original, text: "", lost: [] }, [], code),
        });
        continue;
      }
      const old = KNOWLEDGE_FAILED_THIS_TIME.has(code) ? inUse.get(key) : undefined;
      if (old === undefined) continue;
      // The day stays that of its text.
      bytes += old.bytes;
      for (const hash of old.pictures) brought.add(hash);
      put(old.key, old.page, old, old.readAt);
    }

    const count = state.pages + places.length + fresh.length;
    if (count > this.deps.limits.pages) throw new Refused({ code: "limit-pages" });
    if (fresh.length > 0) {
      const made = await tx
        .insert(knowledgePages)
        .values(fresh.map(({ row }) => row))
        .returning({ id: knowledgePages.id, reference: knowledgePages.reference });
      const ids = new Map(made.map(({ id, reference }) => [reference, id]));
      for (const { key, input, readAt = now } of fresh)
        put(key, ids.get(input.reference) as number, placeOf(input), readAt);
    }
    if (places.length > 0) await tx.insert(knowledgeStatePages).values(places);
    const pictureBytes = state.pictureBytes + (await bringPictures(tx, stateId, [...brought]));
    if (pictureBytes > this.deps.limits.pictureBytes) throw new Refused({ code: "limit-pictures" });
    await tx
      .update(knowledgeStates)
      .set({
        lastBatch: number,
        pages: count,
        bytes,
        pictureBytes,
        slowPages: state.slowPages + slow.length,
        report,
        changedAt: now,
      })
      .where(eq(knowledgeStates.id, stateId));
    // Last, because everybody who adds pages waits for this one row.
    const added = fresh.reduce((sum, { row }) => sum + row.bytes, 0);
    const texts = added > 0 ? await addToTexts(tx, added) : 0;
    // What a file replaces goes as soon as that one is read. Only looked up when it matters.
    const { textBytes } = this.deps.limits;
    if (texts > textBytes && texts - (await textsSetAside(tx, stateId)) > textBytes)
      throw new Refused({ code: "limit-text" });
    return { status: state.status, isNew: true };
  }

  /**
   * Takes pages of the state in use over into one that is being opened, with their address, their pictures and their day, in the transaction that opens it.
   *
   * @throws ApiProblem `conflict` when they do not fit in any more
   */
  async carry(tx: Database, stateId: string, references: readonly string[]): Promise<void> {
    for (let at = 0; at < references.length; at += KNOWLEDGE_BATCH_LIMITS.references) {
      const stays = references
        .slice(at, at + KNOWLEDGE_BATCH_LIMITS.references)
        .map((reference) => ({ reference }));
      const state = await lockState(tx, stateId);
      if (state === undefined) throw notFound();
      try {
        const batch = { pages: [], stays, unread: [] };
        await this.store(tx, stateId, state.lastBatch + 1, batch, [], []);
      } catch (error) {
        // A limit was lowered since they came in.
        if (error instanceof Refused)
          throw new ApiProblem("conflict", `The pages in use do not fit: ${error.message}`);
        throw error;
      }
    }
    await settle(tx, stateId);
  }

  /** Ends the filling of a state: read to its end, stopped, or failed. One that has ended stays as it is. */
  async end(
    stateId: string,
    status: "complete" | "stopped" | "failed",
    reason?: KnowledgeEndReason,
    { within, arrange }: Ending = {},
  ): Promise<void> {
    const shownNoMore = await this.db.transaction(async (tx) => {
      const state = await lockState(tx, stateId);
      if (state?.status !== "filling") {
        await within?.(tx);
        return [];
      }
      const now = this.now();
      const copies = status === "failed" ? { pages: 0, bytes: 0 } : await leaveOutCopies(tx, state);
      if (arrange !== undefined)
        await reparent(tx, stateId, arrange(await addressesOf(tx, stateId)));
      const isDictionary = state.dictionary !== null;
      const dictionary =
        isDictionary && status !== "failed" ? await closeReport(tx, state) : state.dictionary;
      if (status !== "failed" && !isDictionary) await settle(tx, stateId);
      // Pictures come before their page, and the page may have been left out.
      const { hashes, bytes } = await dropUnshown(tx, stateId);
      const counts = status === "failed" || isDictionary ? {} : await this.compare(tx, state);
      await tx
        .update(knowledgeStates)
        .set({
          status,
          reason: reason ?? null,
          report: { ...state.report, ...counts },
          dictionary,
          pages: state.pages - copies.pages,
          bytes: state.bytes - copies.bytes,
          pictureBytes: state.pictureBytes - bytes,
          changedAt: now,
          endedAt: now,
        })
        .where(eq(knowledgeStates.id, stateId));
      await within?.(tx);
      return hashes;
    });
    await this.dropPictures(shownNoMore);
  }

  /** What a state is against the one in use. Pages of files get back the address they had: that needs every page of a file. */
  private async compare(tx: Database, state: StateRow) {
    const [of] = await tx
      .select({ kind: knowledgeSources.kind })
      .from(knowledgeSources)
      .where(eq(knowledgeSources.id, state.source));
    return of?.kind === "wiki" ? settleWiki(tx, state) : countFiles(tx, state);
  }

  /**
   * „Neuen Stand verwenden“: from this moment the source shows this state and nothing of the one before. A stopped one may be used too, and
   * the source says then that it is incomplete.
   *
   * @throws ApiProblem `not_found`, also for a state this person may not look into; `knowledge_state_changed`; `knowledge_answers_changed` when other
   * answers would hold than the person saw (#943); `knowledge_answers_missing` when the site names another licence and `basis` does not answer it. Where
   * it names none, a `basis` is refused as `knowledge_state_changed`
   */
  async use(
    principal: Principal,
    transport: Transport,
    sourceId: string,
    seen: UseKnowledgeStateRequest,
    /** The file that has been given a place to come through and has not come yet. */
    expected: () => string | undefined = () => undefined,
  ): Promise<void> {
    const shownNoMore = await this.db.transaction(async (tx) => {
      const source = await lockSource(tx, sourceId);
      if (source === undefined) throw notFound();
      // The one in use as well, always in the same order.
      await lockStates(tx, { source: sourceId });
      const state = await openState(tx, sourceId);
      if (state === undefined || state.id !== seen.state) throw changed();
      if (!seesState(state, principal)) throw notFound();
      // Files are corrected and left out until this moment, so their state is completed now.
      const files =
        state.status === "filling" ? await readFiles(tx, state.id, expected()) : undefined;
      if (
        (state.status === "filling" && files === undefined) ||
        state.changedAt.toISOString() !== seen.changedAt ||
        source.liveState !== seen.live ||
        state.base !== source.liveState
      )
        throw changed();
      const holding = holdingAnswers(state, source);
      if (holding !== null && !sawThese(seen.answers, holding))
        throw new ApiProblem(
          "knowledge_answers_changed",
          "Other answers hold for these files than the ones that were looked at",
        );
      // The basis was named for the licence the site had then. Not `held_for`: that may not be written yet.
      const asksForBasis = (await licencesOf(tx, state.id, source.liveState))?.isOther === true;
      if (asksForBasis && seen.basis === undefined)
        throw new ApiProblem(
          "knowledge_answers_missing",
          "The site names another licence: say again on what basis the company keeps a copy",
        );
      // Nobody was asked, so the person looked at something else: of files the source would say this one, and the confirmation another (#1000).
      if (!asksForBasis && seen.basis !== undefined) throw changed();
      if (seen.basis !== undefined)
        requireSeen(answersNow(source), { basis: seen.seenBasis }, seen.basis);
      const answered = {
        ...answersOf(state, source),
        ...(seen.basis === undefined
          ? {}
          : {
              ...{ basis: seen.basis.basis, basisText: seen.basis.text },
              basisAt: timeOfAnswer(this.now(), state),
              basisBy: principal.userId,
              basisByName: await nameOf(tx, principal.userId),
            }),
      };
      requireAnswers({ ...source, ...answered });
      const shownNoMore = files === undefined ? [] : await this.complete(tx, state);
      if (files !== undefined && holding?.rightsHolder !== undefined)
        await tx.insert(knowledgeConfirmations).values({
          source: sourceId,
          by: principal.userId,
          byName: await nameOf(tx, principal.userId),
          at: this.now(),
          answers: { ...holding, rightsHolder: holding.rightsHolder },
          files,
        });
      await this.putInUse(tx, source, state.id, answered);
      await this.record(tx, principal, transport, "use", source);
      if (answered.basis !== undefined)
        await this.record(tx, principal, transport, "basis", source);
      if (answered.ai !== undefined)
        await this.record(tx, principal, transport, answered.ai ? "ai-yes" : "ai-no", source);
      return shownNoMore;
    });
    await this.dropPictures(shownNoMore);
  }

  /** Completes a state of files in the transaction that puts it into use. Answers the pictures nobody shows. */
  private async complete(tx: Database, state: StateRow): Promise<string[]> {
    await settle(tx, state.id);
    const { hashes, bytes } = await dropUnshown(tx, state.id);
    await tx
      .update(knowledgeStates)
      .set({
        report: { ...state.report, ...(await this.compare(tx, state)) },
        pictureBytes: state.pictureBytes - bytes,
        endedAt: this.now(),
      })
      .where(eq(knowledgeStates.id, state.id));
    return hashes;
  }

  /**
   * Puts a complete update of a site into use by itself, or writes down why an Expert has to decide (ADR-0053 §2, #663); of an incomplete one always the
   * latter. Nobody but `SiteUpdates` calls it, and it does nothing with any other state: an Expert has asked for this one, by a click or a schedule.
   */
  async settleUpdate(stateId: string): Promise<"used" | "held" | "none"> {
    const asked = await this.state(stateId);
    if (asked === undefined) return "none";
    return this.db.transaction(async (tx) => {
      const source = await lockSource(tx, asked.source);
      if (source === undefined || source.liveState === null) return "none";
      await lockStates(tx, { source: source.id });
      const state = await openState(tx, source.id);
      if (state?.id !== stateId || state.status === "filling") return "none";
      const heldFor = await holdsOf(tx, source, state);
      if (heldFor === undefined) return "none";
      if (heldFor.length > 0 || state.status !== "complete" || state.base !== source.liveState) {
        await tx.update(knowledgeSites).set({ heldFor }).where(eq(knowledgeSites.state, stateId));
        return "held";
      }
      await this.putInUse(tx, source, stateId, {});
      await this.record(tx, null, null, "use", source);
      return "used";
    });
  }

  /** From here on the source shows this state; what it had before goes. Whoever calls it holds the locks and has checked everything. */
  private async putInUse(
    tx: Database,
    source: SourceRow,
    state: string,
    answered: Partial<SourceRow>,
  ): Promise<void> {
    if (source.liveState !== null) {
      const licences = await licencesOf(tx, state, source.liveState);
      // The name told last stays, or another one that comes after a reading without a name would not be seen. This reading did not tell it: `mediaWiki` says that it never tells one.
      if (
        licences?.isOther === false &&
        licences.now?.name == null &&
        licences.before?.name != null
      )
        await tx
          .update(knowledgeSites)
          .set({ licence: licences.before })
          .where(eq(knowledgeSites.state, state));
      await tx
        .update(knowledgeStates)
        .set({ status: "gone" })
        .where(eq(knowledgeStates.id, source.liveState));
      await rememberGone(tx, source.liveState, state, this.now());
      await closeOpen(tx, source.liveState, state);
    }
    await tx
      .update(knowledgeStates)
      .set({ status: "live", usedAt: this.now() })
      .where(eq(knowledgeStates.id, state));
    await tx
      .update(knowledgeSources)
      .set({ ...answered, liveState: state, updateHaltedAt: null })
      .where(eq(knowledgeSources.id, source.id));
  }

  /**
   * Refuses the prepared state. Whoever maintains sources may, also without looking into it: it blocks new content. Of an update that failed it says that
   * somebody has seen it.
   */
  async refuse(
    principal: Principal,
    transport: Transport,
    sourceId: string,
    stateId: string,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      const source = await lockSource(tx, sourceId);
      if (source === undefined) throw notFound();
      const [state] = await tx
        .update(knowledgeStates)
        .set({ status: "gone" })
        .where(
          and(
            eq(knowledgeStates.id, stateId),
            eq(knowledgeStates.source, sourceId),
            inArray(knowledgeStates.status, [...KNOWLEDGE_OPEN_STATUSES, "failed"]),
          ),
        )
        .returning({ id: knowledgeStates.id });
      if (state === undefined) throw changed();
      await tx
        .update(knowledgeSources)
        .set({ updateHaltedAt: null })
        .where(eq(knowledgeSources.id, sourceId));
      await this.record(tx, principal, transport, "refuse", source);
    });
  }

  /**
   * Takes a page out for good, with everything like it in all sources of the system and its modules, also in a state that is prepared. What stays is
   * what tells it again. In one step for everybody who reads; its pictures go right after, unless another page or a document shows them.
   * `prepared`: a page of the open state, for whoever may look into it.
   *
   * @throws ApiProblem `not_found`
   */
  async removePage(
    principal: Principal,
    transport: Transport,
    sourceId: string,
    { address, prepared }: { readonly address: string; readonly prepared: boolean },
  ): Promise<void> {
    const shownNoMore = await this.db.transaction(async (tx) => {
      const source = await lockSource(tx, sourceId);
      if (source === undefined) throw notFound();
      const open = prepared ? await openState(tx, sourceId) : undefined;
      if (open !== undefined && !seesState(open, principal)) throw notFound();
      const state = prepared ? open?.id : source.liveState;
      if (state == null) throw notFound();
      const root = rootOf(source.element);
      // No batch below this system is stored meanwhile: it would not know of this page.
      await lockRoot(tx, root, "exclusive");
      const [page] = await tx
        .select({
          key: knowledgeStatePages.key,
          reference: knowledgePages.reference,
          pageId: knowledgePages.pageId,
          textHash: knowledgePages.textHash,
          original: knowledgePages.original,
        })
        .from(knowledgeStatePages)
        .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
        .where(and(eq(knowledgeStatePages.state, state), eq(knowledgeStatePages.address, address)));
      if (page === undefined) throw notFound();
      const { key, original, ...known } = page;
      const wiki =
        source.kind === "wiki" ? wikiOf(original, (await articlesOf(tx, [state]))(state)) : null;
      const rows = rowsOf(known, wiki);
      await tx
        .insert(knowledgeRemovedPages)
        .values(rows.map((row) => ({ ...row, root, removedAt: this.now() })));
      const shownNoMore = await takeOut(tx, {
        states: await lockStates(tx, { root }),
        removed: removedPages(rows),
        also: { state, key },
        now: this.now(),
        // What went along with it is named, too: a reader may still say that such a page stays.
        onReferences: (references) => nameRemoved(tx, root, references, this.now()),
      });
      await this.record(tx, principal, transport, "remove-page", source);
      return shownNoMore;
    });
    await this.dropPictures(shownNoMore);
  }

  /** What failed here the tidying up finds later: what the person asked for is done by now. */
  private async dropPictures(hashes: readonly string[]): Promise<void> {
    try {
      for (let at = 0; at < hashes.length; at += 1000)
        await this.deps.pictures.drop(hashes.slice(at, at + 1000), "knowledge");
    } catch (error) {
      this.deps.log?.error({ err: error }, "knowledge: pictures nobody shows not deleted yet");
    }
  }

  private record(
    tx: Database,
    principal: Principal | null,
    transport: Transport | null,
    action: KnowledgeAction,
    { id, element, name }: SourceRow,
  ): Promise<void> {
    const actor =
      principal === null || transport === null
        ? null
        : { userId: principal.userId, tokenId: principal.tokenId, transport };
    return this.deps.recordAudit(
      { type: "knowledge-source", actor, action, source: id, element, name },
      tx,
    );
  }

  private async state(id: string): Promise<StateRow | undefined> {
    const [state] = await this.db.select().from(knowledgeStates).where(eq(knowledgeStates.id, id));
    return state;
  }

  private async filling(id: string): Promise<StateRow | undefined> {
    const state = await this.state(id);
    return state?.status === "filling" ? state : undefined;
  }
}

// ------------------------------------------------------------------------------------------------------- a batch

/** The files of a state that may be used: one at least is there, none is being read, and none that is read waits for the one `expected` in its place. */
async function readFiles(
  tx: Database,
  state: string,
  expected: string | undefined,
): Promise<ConfirmedFiles | undefined> {
  const rows = await tx
    .select()
    .from(knowledgeStateFiles)
    .where(eq(knowledgeStateFiles.state, state))
    .orderBy(knowledgeStateFiles.position);
  const read = rows.filter(({ status }) => status === "read");
  if (rows.some(({ status }) => status === "reading") || read.some(({ id }) => id === expected))
    return undefined;
  if (read.length === 0) return undefined;
  return read.map(({ name, version, edition, restricted, copyConfirmed }) => ({
    ...{ name, version, edition },
    copyConfirmed: restricted && copyConfirmed,
  }));
}

/** Every short text of an entry: people read them, a token may, and each could hide something. */
function named(entry: KnowledgePageInput | KnowledgeStay | KnowledgeUnread): string[] {
  const page = "title" in entry ? entry : "page" in entry ? entry.page : undefined;
  const { original } = page ?? {};
  return [
    entry.reference,
    ...(page === undefined ? [] : [page.title, page.parent ?? ""]),
    ...(original === undefined
      ? []
      : original.kind === "web"
        ? [original.url]
        : [original.file, original.path ?? ""]),
    ...("version" in entry ? [entry.version ?? ""] : []),
    ...("revision" in entry ? [entry.revision ?? ""] : []),
  ];
}

const isClean = (...texts: readonly string[]) =>
  texts.every((text) => cleanForeignText(text) === text);

/** What a batch says wrong about itself, seen without a parser or the database. */
function obviousProblem(batch: KnowledgeBatch): KnowledgeBatchRefusal | undefined {
  const keys = new Set<string>();
  for (const { reference } of [...batch.pages, ...batch.stays, ...batch.unread]) {
    if (keys.has(reference)) return { code: "duplicate" };
    keys.add(reference);
  }
  if ([...batch.stays, ...batch.unread].some((entry) => !isClean(...named(entry))))
    return { code: "unseen" };
  for (const [page, input] of batch.pages.entries()) {
    const { text, lost } = input;
    if (!isClean(...named(input))) return { code: "unseen", page };
    if (Buffer.byteLength(text) > KNOWLEDGE_BATCH_LIMITS.text) return { code: "text-size", page };
    if (new Set(lost.map(({ code }) => code)).size < lost.length) return { code: "lost", page };
  }
  return undefined;
}

const placeOf = ({ parent, position }: { parent: string | null; position: number }) => ({
  parent: parent === null ? null : pageKey(parent),
  position,
});

const isSafeAddress = (original: KnowledgePageInput["original"]) =>
  original.kind === "web" && original.url.toLowerCase().startsWith("https:");

/** A page as it is stored; its fingerprint tells whether two are the same. */
export function pageRow(
  source: string,
  input: Omit<KnowledgePageInput, "parent" | "position">,
  shown: readonly string[],
  unread: KnowledgeUnread["code"] | null = null,
) {
  const { reference, pageId, title, text, original, version, date, revision } = input;
  const lost = [...input.lost].sort((a, b) => (a.code < b.code ? -1 : 1));
  const content = {
    ...{ title, text, original, lost, unread },
    ...{ version: version ?? null, date: date ?? null, revision: revision ?? null },
  };
  return {
    ...content,
    source,
    reference,
    pageId: pageId ?? null,
    textHash: textHashOf(text),
    contentHash: contentHashOf(text),
    bytes: Buffer.byteLength(text),
    pictures: [...shown],
    fingerprint: fingerprintOf(content),
  };
}

type PageContent = Pick<
  typeof knowledgePages.$inferSelect,
  "title" | "text" | "original" | "version" | "date" | "revision" | "lost" | "unread"
>;

/** The revision of an article of a wiki that lacks pictures which may come another day: none that its list ever names, so that the next update reads it again (#924). */
export const openRevision = (revision: string) => `${revision}+`;
const isOpen = (revision: string | null) => /^\d+\+$/.test(revision ?? "");

/**
 * The open articles that an update has read once more, and that are the same as before, are open no longer: not before it is in use, or one that comes to nothing would cost them their
 * chance. A page that was read has the day of that; one that could not be read keeps its own, and stays open. Who had everything read again wants the chance anew.
 */
async function closeOpen(tx: Database, before: string, now: string): Promise<void> {
  await tx.execute(sql`
    update knowledge_pages p set revision = rtrim(p.revision, '+')
    from knowledge_state_pages n
    join knowledge_state_pages b on b.state = ${before}::uuid and b.key = n.key and b.page = n.page and b.read_at <> n.read_at
    join knowledge_sites s on s.state = n.state and s.only_changed
    where n.state = ${now}::uuid and p.id = n.page and p.revision ~ '^[0-9]+[+]$'`);
}

/** What tells whether a page has changed in anything. That it is open is no change. */
export function fingerprintOf(page: PageContent): string {
  // In this order for good: it is compared with what is stored.
  const { title, text, original, version, date, lost, unread } = page;
  const revision = page.revision?.replace(/^(\d+)\+$/, "$1") ?? null;
  const content = { title, text, original, version, date, revision, lost, unread };
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}

/** Adds pictures of the state in use to the new one and answers the bytes they add. */
async function bringPictures(tx: Database, state: string, hashes: readonly string[]) {
  let bytes = 0;
  for (let at = 0; at < hashes.length; at += 1000) {
    const added = await tx
      .insert(knowledgeStatePictures)
      .values(hashes.slice(at, at + 1000).map((hash) => ({ state, hash })))
      .onConflictDoNothing()
      .returning({ hash: knowledgeStatePictures.hash });
    if (added.length === 0) continue;
    const names = added.map(({ hash }) => hash);
    const [sum] = await tx
      .select({ bytes: sql<number>`coalesce(sum(${pictures.bytes}), 0)`.mapWith(Number) })
      .from(pictures)
      .where(and(inArray(pictures.hash, names), isNull(pictures.removedAt)));
    bytes += sum?.bytes ?? 0;
  }
  return bytes;
}

function lostCodeOf(error: ApiProblem): LostCode | undefined {
  if (error.code === "payload_too_large") return "picture-too-large";
  if (error.code === "picture_refused") return "picture-refused";
  if (error.code !== "invalid_picture") return undefined;
  switch ((error.details as { reason?: unknown }).reason) {
    case "type":
      return "picture-type";
    case "animated":
      return "picture-animated";
    case "dimensions":
      return "picture-too-large";
    default:
      return "picture-unreadable";
  }
}

const addressesOf = (tx: Database, state: string) =>
  tx
    .select({ key: knowledgeStatePages.key, reference: knowledgePages.reference })
    .from(knowledgeStatePages)
    .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
    .where(eq(knowledgeStatePages.state, state));
