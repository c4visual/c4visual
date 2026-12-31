import {
  type ChangeKnowledgeFileRequest,
  type DocumentBatch,
  type DocumentPageInput,
  KNOWLEDGE_REPORT_EXAMPLES,
  type KnowledgeBatchRefusal,
  type KnowledgeFile,
  type KnowledgeFileReason,
  type KnowledgeFilesAnswers,
  type KnowledgeFilesResponse,
  type KnowledgeOriginal,
  type KnowledgePageInput,
  type KnowledgeReport,
  type OpenKnowledgeFilesRequest,
  type PlaceKnowledgeFileRequest,
} from "@c4visual/api-contract";
import { picturesOf, withoutPictures } from "@c4visual/markdown";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Principal, Transport } from "../auth/permissions.ts";
import type { Database } from "../db/client.ts";
import {
  type BeforeFile,
  knowledgeConfirmations,
  knowledgePages,
  knowledgeSources,
  knowledgeStateFiles,
  knowledgeStatePages,
  knowledgeStates,
  pictures,
} from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import type { PictureService } from "../pictures/service.ts";
import type { RecordAudit } from "../write/audit.ts";
import { valuesToStore } from "../write/seen.ts";
import { compareEdition } from "./addresses.ts";
import { bringBack, deletePlaces, notAside, setAside } from "./aside.ts";
import {
  EMPTY_REPORT,
  fingerprintOf,
  holdingAnswers,
  type KnowledgeEntrance,
  pageKey,
  seesState,
  type Within,
} from "./entrance.ts";
import {
  addToTexts,
  dropPages,
  dropUnshown,
  lockSource,
  lockState,
  lockStates,
  openState,
  type SourceRow,
  type StateRow,
} from "./rows.ts";
import { settle } from "./tree.ts";

// The files of one upload (#661): a prepared state with a row for each. A file is read whole or leaves no trace, so another one that fails costs nothing,
// and the person can correct, leave out and send again until the state is used (`KnowledgeEntrance.use`).

export type FileRow = typeof knowledgeStateFiles.$inferSelect;

const notFound = () => new ApiProblem("not_found", "No such knowledge source or file");
const leftOutSince = () => new ApiProblem("conflict", "The file has been left out");

export interface KnowledgeFilesDeps {
  readonly db: Database;
  readonly entrance: KnowledgeEntrance;
  readonly pictures: Pick<PictureService, "drop">;
  readonly recordAudit: RecordAudit;
  readonly limits: {
    readonly files: number;
    readonly fileBytes: number;
    /** Of the texts of all sources. */
    readonly textBytes: number;
    /** Of the pictures of one state. */
    readonly pictureBytes: number;
  };
  /** The states a job is filling now, looked up within a transaction when there is one. */
  readonly held: (tx?: Database) => Promise<ReadonlySet<string>>;
  /** The state a file is on its way to, from its first byte on: its job is made only after its row says so. */
  readonly onItsWay?: () => string | undefined;
  readonly log?: { error(object: object, message: string): void };
  readonly now?: () => Date;
}

export class KnowledgeFiles {
  private readonly deps: KnowledgeFilesDeps;
  private readonly db: Database;
  private readonly now: () => Date;
  /** States that are filled right here, without a job. */
  private readonly filledHere = new Set<string>();

  constructor(deps: KnowledgeFilesDeps) {
    this.deps = deps;
    this.db = deps.db;
    this.now = deps.now ?? (() => new Date());
  }

  // ------------------------------------------------------------------------------------------------------- the person

  /** @throws ApiProblem `not_found` */
  async list(
    principal: Pick<Principal, "userId">,
    source: string,
  ): Promise<KnowledgeFilesResponse> {
    const row = await this.source(source);
    const live = row.liveState;
    let found = await openState(this.db, source);
    // Of another person's upload nobody learns more than that there is one.
    const isTheirs =
      found?.answers != null &&
      "rightsHolder" in found.answers &&
      found.uploaded &&
      seesState(found, principal);
    if (isTheirs && found !== undefined && (await this.tidied(found.id)))
      found = await openState(this.db, source);
    const [confirmed] = await this.db
      .select()
      .from(knowledgeConfirmations)
      .where(eq(knowledgeConfirmations.source, source))
      .orderBy(desc(knowledgeConfirmations.id))
      .limit(1);
    return {
      open: isTheirs && found !== undefined ? await this.opened(found, row) : null,
      inUse: live === null ? [] : (await filesInUse(this.db, live)).map(({ row }) => row),
      confirmed:
        confirmed === undefined
          ? null
          : {
              by: confirmed.byName,
              at: confirmed.at.toISOString(),
              answers: confirmed.answers,
              files: confirmed.files,
            },
      limits: { files: this.deps.limits.files, bytes: this.deps.limits.fileBytes },
    };
  }

  private async opened(
    state: StateRow,
    source: SourceRow,
  ): Promise<KnowledgeFilesResponse["open"]> {
    const rows = await this.db
      .select()
      .from(knowledgeStateFiles)
      .where(eq(knowledgeStateFiles.state, state.id))
      .orderBy(asc(knowledgeStateFiles.position));
    const pages = await this.db
      .select({ key: knowledgeStatePages.key, address: knowledgeStatePages.address })
      .from(knowledgeStatePages)
      .where(
        and(
          eq(knowledgeStatePages.state, state.id),
          inArray(
            knowledgeStatePages.key,
            rows.map(({ name }) => pageKey(name)),
          ),
        ),
      );
    const addresses = new Map(pages.map(({ key, address }) => [key, address]));
    return {
      state: state.id,
      changedAt: state.changedAt.toISOString(),
      live: state.base,
      answers: holdingAnswers(state, source) as KnowledgeFilesAnswers,
      files: rows.map((row) => fileOf(row, addresses.get(pageKey(row.name)) ?? null)),
      fallingAway: await this.fallingAway(state, rows),
      counts: rows.some(({ status }) => status === "reading") ? null : await this.counts(state),
    };
  }

  /** By name, because a person who replaces one of forty manuals may have forgotten to choose the others. */
  private async fallingAway({ base }: StateRow, rows: readonly FileRow[]): Promise<string[]> {
    if (base === null) return [];
    const stay = new Set(rows.flatMap(({ name, status }) => (status === "read" ? [name] : [])));
    const file = sql<string>`${knowledgePages.original} ->> 'file'`;
    const inUse = await this.db
      .selectDistinct({ file })
      .from(knowledgeStatePages)
      .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
      .where(eq(knowledgeStatePages.state, base));
    return inUse
      .map((one) => one.file)
      .filter((name) => !stay.has(name))
      .sort();
  }

  private async counts({ id, base, pages }: StateRow) {
    if (base === null) return { added: pages, changed: 0, same: 0, gone: 0 };
    return (await compareEdition(this.db, { id, base })).counts;
  }

  /** @throws ApiProblem `not_found`; `conflict` for a source of another kind; `knowledge_state_open`; `payload_too_large` */
  async open(
    principal: Principal,
    source: string,
    { files, stay, seen, ...answers }: OpenKnowledgeFilesRequest,
    /** Saved together with the state, or not at all. */
    also?: (tx: Database) => Promise<void>,
  ): Promise<void> {
    const { kind } = await this.source(source);
    if (kind !== "files") throw new ApiProblem("conflict", "The source is none of files");
    const { files: maxFiles, fileBytes: maxBytes } = this.deps.limits;
    if (files.length + stay.length > maxFiles)
      throw new ApiProblem("payload_too_large", `More than ${maxFiles} files`, {
        ...{ limit: "maxFiles", maxFiles, maxBytes },
      });
    await this.deps.entrance.open(
      source,
      { kind: "person", userId: principal.userId },
      { uploaded: true, answers, seen },
      async (tx, state) => {
        const { base } = await stateOf(tx, state);
        const inUse = base === null ? [] : await filesInUse(tx, base);
        const places = new Map(inUse.map(({ row }) => [row.name, row.position]));
        // A new edition stands where the old one did, and what is new behind all of them.
        let last = Math.max(-1, ...places.values());
        if (files.length > 0)
          await tx.insert(knowledgeStateFiles).values(
            files.map((file) => ({
              ...file,
              state,
              position: places.get(file.name) ?? ++last,
              status: "waiting" as const,
            })),
          );
        for (const name of stay) {
          const file = inUse.find(({ row }) => row.name === name);
          if (file === undefined) throw new ApiProblem("conflict", "The file is not in use");
          await this.keep(tx, state, file);
        }
        await also?.(tx);
      },
    );
  }

  /** Takes a file over as it is in use. */
  private async keep(
    tx: Database,
    state: string,
    { row: { id: _, ...row }, state: from }: FileInUse,
  ): Promise<void> {
    const pages = await tx
      .select({ reference: knowledgePages.reference })
      .from(knowledgeStatePages)
      .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
      .where(
        and(
          eq(knowledgeStatePages.state, from),
          sql`${knowledgePages.original} ->> 'file' = ${row.name}`,
        ),
      )
      .orderBy(asc(knowledgeStatePages.key));
    const before = await stateOf(tx, state);
    await this.deps.entrance.carry(
      tx,
      state,
      pages.map(({ reference }) => reference),
    );
    const { report } = await stateOf(tx, state);
    await tx.insert(knowledgeStateFiles).values({
      ...{ ...row, state, status: "read", reason: null, before: null },
      // No reader counted them now: that tells a file that stays from one that was read.
      total: null,
      report: minus(report, before.report, row.name),
    });
  }

  /**
   * The file as somebody may send it now, for `requirePlace`: `begin` is run when it begins to come, and refuses one that was left out since. Whoever asks for a
   * file that is left out wants it after all, unless the page says that it showed another thing.
   *
   * @throws ApiProblem `not_found`; `conflict` for a file that was left out without the page knowing it
   */
  async sending(
    principal: Pick<Principal, "userId">,
    source: string,
    file: string,
    request: PlaceKnowledgeFileRequest,
  ): Promise<{
    readonly name: string;
    readonly state: string;
    readonly begin: () => Promise<string>;
  }> {
    const { state, name, status } = await this.own(this.db, principal, source, file);
    const isWanted = status === "left-out";
    if (isWanted && request.leftOut === false) throw leftOutSince();
    return {
      ...{ name, state: state.id },
      begin: () => this.begin(state.id, file, request, isWanted),
    };
  }

  /** It is being read, and what was read of it before is set aside until then. Answers the state its job fills. */
  private async begin(
    stateId: string,
    file: string,
    { bytes, pictures, copyConfirmed }: PlaceKnowledgeFileRequest,
    /** It was left out when the place was asked for, so somebody wants it after all. */
    isWanted: boolean,
  ): Promise<string> {
    await this.change(stateId, async (tx, state) => {
      // Not `isBeingFilled`: what is on its way is this very file.
      if ((await this.deps.held(tx)).has(stateId))
        throw new ApiProblem("conflict", "A file of this state is being read");
      await this.tidyLeftBehind(tx, state);
      const row = (await filesOf(tx, stateId)).find(({ id }) => id === file);
      if (row === undefined) throw notFound();
      if (row.status === "left-out" && !isWanted) throw leftOutSince();
      const { lastBatch, slowPages, report } = await stateOf(tx, stateId);
      const old = row.status === "read" ? await this.setAside(tx, stateId, row) : undefined;
      await tx
        .update(knowledgeStateFiles)
        .set({
          ...{ ...NOTHING, bytes, pictures, copyConfirmed, status: "reading", reason: null },
          // Nobody confirms that before a reader has said that the PDF forbids it.
          restricted: copyConfirmed,
          before: { lastBatch, slowPages, report, ...(old === undefined ? {} : { old }) },
        })
        .where(eq(knowledgeStateFiles.id, file));
    });
    return stateId;
  }

  /** @throws ApiProblem `not_found`; `conflict` while a file is being read, or as {@link correctInUse} */
  async correct(
    principal: Pick<Principal, "userId" | "tokenId">,
    transport: Transport,
    source: string,
    file: string,
    request: ChangeKnowledgeFileRequest,
  ): Promise<void> {
    if (await this.correctInUse(principal, transport, source, file, request)) return;
    const { was, leftOut } = request;
    const { state } = await this.own(this.db, principal, source, file);
    await this.change(state.id, async (tx, locked) => {
      if (await this.isBeingFilled(state.id, tx))
        throw new ApiProblem("conflict", "A file of this state is being read");
      await this.tidyLeftBehind(tx, locked);
      const row = (await filesOf(tx, state.id)).find(({ id }) => id === file);
      if (row === undefined) throw notFound();
      // Another window of the same person, or a correction of the file in use that came along (#1047).
      const { title, version, edition } = valuesToStore(wordsOf(row), was, wordsOf(request));
      await tx
        .update(knowledgeStateFiles)
        .set({ title, version, edition })
        .where(eq(knowledgeStateFiles.id, file));
      if (leftOut) {
        await this.takeAway(tx, state.id, row);
        await tx
          .update(knowledgeStateFiles)
          .set({ ...NOTHING, status: "left-out", reason: null })
          .where(eq(knowledgeStateFiles.id, file));
      } else if (
        row.status === "read" &&
        (row.title !== title || row.version !== version || row.edition !== edition)
      )
        await this.rename(tx, state.id, { ...row, title, version, edition });
    });
  }

  /**
   * Corrects a file of the state in use, at once and for everybody. `false`: it is none of those. A file that stays in a prepared state brings its words along, so
   * they are corrected there, too, or the old ones would come back with that state; what somebody has changed there already stays as it is.
   *
   * @throws ApiProblem `not_found`; `conflict` when somebody else has changed it meanwhile, or it should be left out
   */
  private async correctInUse(
    principal: Pick<Principal, "userId" | "tokenId">,
    transport: Transport,
    sourceId: string,
    file: string,
    { title, version, edition, leftOut, was }: ChangeKnowledgeFileRequest,
  ): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const source = await lockSource(tx, sourceId);
      if (source === undefined) throw notFound();
      await lockStates(tx, { source: sourceId });
      const { liveState } = source;
      const row = (liveState === null ? [] : await filesOf(tx, liveState)).find(
        ({ id, status }) => id === file && status === "read",
      );
      if (liveState === null || row === undefined) return false;
      if (leftOut) throw new ApiProblem("conflict", "A file in use cannot be left out");
      const words = { title, version, edition };
      // First of all: whose answer was lost and who tries again is not told that it was somebody else.
      if (isSameWords(row, words)) return true;
      if (was === undefined || !isSameWords(row, was))
        throw new ApiProblem("conflict", "Somebody else has changed these details meanwhile");
      const open = await openState(tx, sourceId);
      const theirFile =
        open === undefined
          ? undefined
          : (await filesOf(tx, open.id)).find(({ name }) => name === row.name);
      const { before } = theirFile ?? {};
      const kept = theirFile !== undefined && isKept(theirFile) ? theirFile : undefined;
      // Another edition of it has words of its own, though a page that is the same in both is one row.
      const apart = kept === undefined ? open?.id : undefined;
      await lockPagesOf(tx, open === undefined ? [liveState] : [liveState, open.id], row.name);
      await this.write(tx, liveState, row, words, apart);
      const follow = <T>(now: T, was: T, next: T) => (now === was ? next : now);
      const followed = (one: FileWords): FileWords => ({
        title: follow(one.title, row.title, title),
        version: follow(one.version, row.version, version),
        edition: follow(one.edition, row.edition, edition),
      });
      if (open !== undefined && kept !== undefined) {
        const theirs = followed(kept);
        if (!isSameWords(kept, theirs)) {
          await this.write(tx, open.id, kept, theirs);
          // Whoever has looked at that state looks once more before using it.
          await tx
            .update(knowledgeStates)
            .set({ changedAt: this.now() })
            .where(eq(knowledgeStates.id, open.id));
        }
      } else if (theirFile !== undefined && before?.old?.total === null)
        // Another one is being read in its place. Should that fail, it is there again, with these words on its pages.
        await tx
          .update(knowledgeStateFiles)
          .set({ before: { ...before, old: { ...before.old, ...followed(before.old) } } })
          .where(eq(knowledgeStateFiles.id, theirFile.id));
      const actor = { userId: principal.userId, tokenId: principal.tokenId, transport };
      const { id, element, name } = source;
      await this.deps.recordAudit(
        { type: "knowledge-source", actor, action: "correct-file", source: id, element, name },
        tx,
      );
      return true;
    });
  }

  /**
   * The words of a file of the state in use, or of one that keeps it, on its row and its pages. `apart`: a state whose pages stay as they are.
   *
   * @throws ApiProblem `knowledge_texts_full`
   */
  private async write(
    tx: Database,
    state: string,
    row: FileRow,
    words: FileWords,
    apart?: string,
  ): Promise<void> {
    await tx.update(knowledgeStateFiles).set(words).where(eq(knowledgeStateFiles.id, row.id));
    await this.rename(tx, state, { ...row, ...words }, { apart });
  }

  /**
   * Corrects a file on its pages. Those the state in use has as well are written once more for this one, so the texts may grow; what does not fit takes the whole
   * change back. One that adds nothing goes through, also after a limit was lowered.
   *
   * @throws ApiProblem `knowledge_texts_full`
   */
  private async rename(
    tx: Database,
    state: string,
    file: Parameters<typeof renamePages>[2],
    inPlace?: Parameters<typeof renamePages>[3],
  ) {
    const { added, total } = await renamePages(tx, state, file, inPlace);
    if (added > 0 && total > this.deps.limits.textBytes)
      throw new ApiProblem(
        "knowledge_texts_full",
        "With this change the texts of all knowledge sources would be over the limit",
      );
  }

  // ------------------------------------------------------------------------------------------------------ the container

  /** The file a job of this state reads: there is one at a time. */
  private async reading(state: string): Promise<FileRow | undefined> {
    const [row] = await this.db
      .select()
      .from(knowledgeStateFiles)
      .where(and(eq(knowledgeStateFiles.state, state), eq(knowledgeStateFiles.status, "reading")));
    return row;
  }

  addPicture(state: string, bytes: Uint8Array) {
    return this.deps.entrance.addPicture(state, bytes, "stays-open");
  }

  /** Writes why the file is given up; its job ends then, and with it goes what was read ({@link end}). */
  async giveUp(state: string, reason: KnowledgeFileReason, tx: Database = this.db): Promise<void> {
    await tx
      .update(knowledgeStateFiles)
      .set({ reason, ...(reason === "restricted" ? { restricted: true } : {}) })
      .where(and(eq(knowledgeStateFiles.state, state), eq(knowledgeStateFiles.status, "reading")));
  }

  /** Batch `number` of the job that reads a file. */
  async addPages(
    state: string,
    number: number,
    batch: DocumentBatch,
    counted: Within,
  ): Promise<"stored" | "refused" | "ended"> {
    const row = await this.reading(state);
    if (row?.before == null) return "ended";
    // It says how many pages the file has once all of them are here, or why there are none, and nothing after that.
    if (row.total !== null || row.reason !== null) return "refused";
    if ("problem" in batch) {
      // The container did its work: what is wrong is the file.
      await this.db.transaction(async (tx) => {
        await lockState(tx, state);
        await this.giveUp(state, batch.problem, tx);
        await counted(tx);
      });
      return "stored";
    }
    if ("total" in batch) {
      if (batch.total !== row.pages) return "refused";
      await this.db.transaction(async (tx) => {
        await lockState(tx, state);
        await tx
          .update(knowledgeStateFiles)
          .set({ total: batch.total })
          .where(eq(knowledgeStateFiles.id, row.id));
        await counted(tx);
      });
      return "stored";
    }
    const { pages, lost = [] } = batch;
    // One after the other, or two would claim the same place.
    if (pages.some((page, at) => page.number !== row.pages + at + 1)) return "refused";
    if (lost.length > 0 && row.pages > 0) return "refused";
    const input = pagesOf(row, pages, await this.chapterNames(state, row, pages));
    if (row.pages === 0) input.unshift({ ...filePage(row), lost });
    const answer = await this.deps.entrance.addBatch(
      state,
      row.before.lastBatch + number,
      { pages: input, stays: [], unread: [] },
      async (tx) => {
        const shown = new Set(pages.flatMap(({ text }) => picturesOf(text)));
        await tx
          .update(knowledgeStateFiles)
          .set({
            pages: row.pages + pages.length,
            textless: row.textless + pages.filter(isTextless).length,
            tables: row.tables + pages.reduce((sum, { tables }) => sum + tables, 0),
            pictureCount: row.pictureCount + shown.size,
          })
          .where(eq(knowledgeStateFiles.id, row.id));
        await counted(tx);
      },
      "stays-open",
    );
    if ("stored" in answer) return "stored";
    const reason = LIMITS[answer.refused.code];
    if (reason === undefined) return "refused";
    await this.giveUp(state, reason);
    return "ended";
  }

  /** What a page without a title is called: after its chapter, else after the file, with its number. */
  private async chapterNames(
    state: string,
    { name }: FileRow,
    pages: readonly DocumentPageInput[],
  ): Promise<(chapter: number | null) => string> {
    const titles = titlesOf(pages);
    const missing = new Set(
      pages.flatMap((page) => {
        const chapter = chapterOf(page);
        return page.title !== null || chapter === null || titles.has(chapter) ? [] : [chapter];
      }),
    );
    if (missing.size > 0) {
      const keys = new Map([...missing].map((chapter) => [pageKey(`${name}#${chapter}`), chapter]));
      const rows = await this.db
        .select({ key: knowledgeStatePages.key, title: knowledgePages.title })
        .from(knowledgeStatePages)
        .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
        .where(
          and(
            eq(knowledgeStatePages.state, state),
            inArray(knowledgeStatePages.key, [...keys.keys()]),
          ),
        );
      for (const { key, title } of rows) titles.set(keys.get(key) as number, title);
    }
    return namesOf(name, titles);
  }

  /** Ends the reading of the file: it is there as a whole, or nothing of it. `false`: it is not complete. */
  async end(
    state: string,
    how: "complete" | "failed",
    reason: KnowledgeFileReason,
    settled: Within,
  ): Promise<boolean> {
    const asked = await this.reading(state);
    const isWhole = asked === undefined || asked.total !== null || asked.reason !== null;
    if (how === "complete" && !isWhole) return false;
    await this.change(
      state,
      async (tx, before) => {
        // Read again under the lock: somebody may have corrected the file in use, or taken a page out, which its `before` has to know.
        const row = (await filesOf(tx, state)).find(({ status }) => status === "reading");
        // Refused or deleted meanwhile, or ended before: the job's own row all the same.
        if (row === undefined || before.status !== "filling") return;
        if (how === "failed" || row.reason !== null)
          await this.failed(tx, before, row, row.reason ?? reason);
        else if (row.before?.old !== undefined && (await this.isOverPictures(tx, state)))
          await this.failed(tx, before, row, "limit-pictures");
        else {
          const old = row.before?.old?.report ?? null;
          await this.letGoOfOld(tx, state, row);
          await settle(tx, state);
          const others = row.before?.report ?? EMPTY_REPORT;
          await tx
            .update(knowledgeStateFiles)
            .set({
              status: "read",
              reason: null,
              before: null,
              report: minus(before.report, old === null ? others : minus(others, old), row.name),
            })
            .where(eq(knowledgeStateFiles.id, row.id));
        }
      },
      settled,
    );
    return true;
  }

  // -------------------------------------------------------------------------------------------------------- the rows

  /** Whether somebody is filling the state. In this order: a file on its way has its job before it has arrived. */
  private async isBeingFilled(state: string, tx?: Database): Promise<boolean> {
    return (
      this.filledHere.has(state) ||
      this.deps.onItsWay?.() === state ||
      (await this.deps.held(tx)).has(state)
    );
  }

  /** Runs `work`, which fills the state without a job, as the demo does. */
  async fillHere<Result>(state: string, work: () => Promise<Result>): Promise<Result> {
    this.filledHere.add(state);
    try {
      return await work();
    } finally {
      this.filledHere.delete(state);
    }
  }

  /**
   * Ends what a stop of the server left behind, so that everybody sees what is there: the file as it was before, or none. `false`: there was nothing to do. Asked again under the
   * lock of the state: another one may have done it, or sent the next file.
   */
  private async tidied(id: string): Promise<boolean> {
    if ((await this.reading(id)) === undefined || (await this.isBeingFilled(id))) return false;
    try {
      await this.change(id, async (tx, state) => {
        if (!(await this.isBeingFilled(id, tx))) await this.tidyLeftBehind(tx, state);
      });
    } catch (error) {
      // Used, refused or deleted meanwhile.
      if (!(error instanceof ApiProblem && error.code === "not_found")) throw error;
    }
    return true;
  }

  /** The server was stopped between the row and its job, or while the file was read: nobody reads it any more. */
  private async tidyLeftBehind(tx: Database, state: StateRow): Promise<void> {
    for (const row of await filesOf(tx, state.id))
      if (row.status === "reading") await this.failed(tx, state, row, "needed-again");
  }

  /** Of a file that was not read to its end nothing stays, and the one that was read before is there again. The row says why the other one was not taken. */
  private async failed(
    tx: Database,
    state: StateRow,
    row: FileRow,
    reason: KnowledgeFileReason,
  ): Promise<void> {
    await this.takeAway(tx, state.id, row);
    if (row.before?.old === undefined) {
      await tx
        .update(knowledgeStateFiles)
        .set({ status: "failed", reason })
        .where(eq(knowledgeStateFiles.id, row.id));
      return;
    }
    const { textBytes: _, pictureBytes, ...old } = row.before.old;
    await bringBack(tx, state.id);
    await this.count(tx, state.id, pictureBytes);
    await tx
      .update(knowledgeStateFiles)
      .set({ ...old, status: "read", reason })
      .where(eq(knowledgeStateFiles.id, row.id));
    // The file in use was corrected meanwhile, and this is the same one.
    if (!isSameWords(old, row)) await renamePages(tx, state.id, { ...row, ...old });
  }

  /** What was read of the file stays, but nobody sees it and nothing counts it until the next one is read or fails. Answers what its row said. */
  private async setAside(
    tx: Database,
    state: string,
    row: FileRow,
  ): Promise<NonNullable<BeforeFile["old"]>> {
    const freed = await setAside(tx, state, row.name);
    await this.count(tx, state, -freed.pictureBytes);
    const { report: all } = await stateOf(tx, state);
    await tx
      .update(knowledgeStates)
      .set({ report: withoutFile(all, row) })
      .where(eq(knowledgeStates.id, state));
    const { bytes, title, version, edition, pictures, restricted, copyConfirmed } = row;
    const { pages, total, textless, tables, pictureCount, report } = row;
    return {
      ...{ bytes, title, version, edition, pictures, restricted, copyConfirmed },
      ...{ pages, total, textless, tables, pictureCount, report },
      ...freed,
    };
  }

  /**
   * Whether the pictures that would stay are too many for one state. One that both files show cost the new one nothing when it came, since it was there; those that go did not
   * count at all.
   */
  private async isOverPictures(tx: Database, state: string): Promise<boolean> {
    const [shown] = await tx
      .select({ bytes: sql<number>`coalesce(sum(${pictures.bytes}), 0)`.mapWith(Number) })
      .from(pictures)
      .where(
        and(
          sql`${pictures.removedAt} is null`,
          sql`${pictures.hash} = any(array(
            select distinct unnest(${knowledgePages.pictures}) from ${knowledgeStatePages}
            join ${knowledgePages} on ${knowledgePages.id} = ${knowledgeStatePages.page}
            where ${knowledgeStatePages.state} = ${state} and ${notAside}))`,
        ),
      );
    return (shown?.bytes ?? 0) > this.deps.limits.pictureBytes;
  }

  /** The next one is read to its end: now the one before goes. */
  private async letGoOfOld(tx: Database, state: string, { name, before }: FileRow): Promise<void> {
    if (before?.old === undefined) return;
    await dropPages(tx, await deletePlaces(tx, state, name, "aside"));
    await this.count(tx, state, before.old.pictureBytes);
  }

  /** Counts the pages of a state anew, and `pictureBytes` more. */
  private async count(tx: Database, state: string, pictureBytes = 0): Promise<void> {
    const [there] = await tx
      .select({
        pages: sql<number>`count(*)`.mapWith(Number),
        bytes: sql<number>`coalesce(sum(${knowledgePages.bytes}), 0)`.mapWith(Number),
      })
      .from(knowledgeStatePages)
      .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
      .where(and(eq(knowledgeStatePages.state, state), notAside));
    await tx
      .update(knowledgeStates)
      .set({
        ...(there ?? { pages: 0, bytes: 0 }),
        pictureBytes: sql`${knowledgeStates.pictureBytes} + ${pictureBytes}`,
      })
      .where(eq(knowledgeStates.id, state));
  }

  /** Takes the pages of a file out of the state, and what they brought out of its report. What is set aside stays. */
  private async takeAway(tx: Database, state: string, row: FileRow): Promise<void> {
    const gone = await deletePlaces(tx, state, row.name, "others");
    if (gone.length > 0) await settle(tx, state);
    await this.count(tx, state);
    const current = await stateOf(tx, state);
    await tx
      .update(knowledgeStates)
      .set({
        slowPages: row.before?.slowPages ?? current.slowPages,
        report: row.before?.report ?? withoutFile(current.report, row),
      })
      .where(eq(knowledgeStates.id, state));
    await dropPages(tx, gone);
    await tx.update(knowledgeStateFiles).set(NOTHING).where(eq(knowledgeStateFiles.id, row.id));
  }

  /** Changes a state under its lock, marks it as changed, and lets go of the pictures nobody shows any more. */
  private async change(
    id: string,
    what: (tx: Database, state: StateRow) => Promise<void>,
    settled?: Within,
  ): Promise<void> {
    const shownNoMore = await this.db.transaction(async (tx) => {
      const state = await lockState(tx, id);
      if (state === undefined && settled !== undefined) {
        // Tidied up meanwhile: the job ends all the same.
        await settled(tx);
        return [];
      }
      if (state === undefined || (state.status !== "filling" && settled === undefined))
        throw notFound();
      await what(tx, state);
      const { hashes, bytes } = await dropUnshown(tx, id);
      await tx
        .update(knowledgeStates)
        .set({
          pictureBytes: sql`${knowledgeStates.pictureBytes} - ${bytes}`,
          changedAt: this.now(),
        })
        .where(eq(knowledgeStates.id, id));
      await settled?.(tx);
      return hashes;
    });
    try {
      for (let at = 0; at < shownNoMore.length; at += 1000)
        await this.deps.pictures.drop(shownNoMore.slice(at, at + 1000), "knowledge");
    } catch (error) {
      this.deps.log?.error({ err: error }, "knowledge: pictures nobody shows not deleted yet");
    }
  }

  private async source(id: string) {
    const [source] = await this.db
      .select()
      .from(knowledgeSources)
      .where(and(eq(knowledgeSources.id, id), sql`${knowledgeSources.deletedAt} is null`));
    if (source === undefined) throw notFound();
    return source;
  }

  /** The open state of a source with this file, when this person filled it. */
  private async own(
    db: Database,
    principal: Pick<Principal, "userId">,
    source: string,
    file: string,
  ): Promise<{
    readonly state: StateRow;
    readonly name: string;
    readonly status: FileRow["status"];
  }> {
    await this.source(source);
    const state = await openState(db, source);
    if (state === undefined || state.status !== "filling" || !seesState(state, principal))
      throw notFound();
    const rows = await filesOf(db, state.id);
    const row = rows.find(({ id }) => id === file);
    if (row === undefined) throw notFound();
    return { state, name: row.name, status: row.status };
  }
}

/** A file of which nothing is there. */
const NOTHING = {
  ...{ pages: 0, total: null, textless: 0, tables: 0, pictureCount: 0 },
  ...{ before: null, report: null },
};

/** Only a picture, or nothing at all. A slide or chapter may be no more than its title, and an entry of a zip a folder. */
const isTextless = ({ kind, title, text, lost }: DocumentPageInput) =>
  withoutPictures(text).trim() === "" &&
  (kind === "page" || title === null || lost.some(({ code }) => code === "scanned"));

/** The page of the chapter a page stands in. */
const chapterOf = (page: DocumentPageInput): number | null =>
  page.kind === "entry" || page.below === page.number ? null : page.below;

export const titlesOf = (pages: readonly DocumentPageInput[]) =>
  new Map(pages.map(({ number, title }) => [number, title]));

/** After its chapter, else after the file, with room for the number behind it. */
export const namesOf = (file: string, titles: ReadonlyMap<number, string | null>) => {
  const whole = file.replace(/\.[a-z0-9]{1,5}$/i, "") || file;
  return (chapter: number | null) =>
    ((chapter === null ? null : titles.get(chapter)) ?? whole).slice(0, 280);
};

/** What names a page in its source, the page it stands below, and the way to the original. */
function placeOf(
  file: string,
  page: DocumentPageInput,
): Pick<KnowledgePageInput, "reference" | "parent" | "original"> {
  if (page.kind === "entry")
    return {
      reference: `${file}/${page.path}`,
      parent: page.above === null ? file : `${file}/${page.above}`,
      original: { kind: "file", file, path: page.path },
    };
  const chapter = chapterOf(page);
  return {
    reference: `${file}#${page.number}`,
    parent: chapter === null ? file : `${file}#${chapter}`,
    original: {
      ...{ kind: "file", file },
      ...(page.kind === "page" ? { page: page.number } : {}),
      ...(page.kind === "slide" ? { slide: page.number } : {}),
    },
  };
}

/** The pages of a file as they are stored. */
export const pagesOf = (
  file: Pick<FileRow, "name" | "version" | "edition">,
  pages: readonly DocumentPageInput[],
  names: (chapter: number | null) => string,
): KnowledgePageInput[] =>
  pages.map((page) => ({
    ...placeOf(file.name, page),
    position: page.number,
    title: page.title ?? `${names(chapterOf(page))}, ${page.number}`,
    text: page.text,
    ...namedBy(file),
    lost: page.lost,
  }));

/** What ends the reading of one file and not the state. */
const LIMITS: Partial<Record<KnowledgeBatchRefusal["code"], KnowledgeFileReason>> = {
  "limit-pages": "limit-pages",
  "limit-text": "limit-text",
  "limit-pictures": "limit-pictures",
  "slow-pages": "slow-pages",
};

const filesOf = (tx: Database, state: string): Promise<FileRow[]> =>
  tx.select().from(knowledgeStateFiles).where(eq(knowledgeStateFiles.state, state));

interface FileInUse {
  readonly state: string;
  readonly row: FileRow;
}

/** The files a state holds, in their order. */
async function filesInUse(tx: Database, state: string): Promise<FileInUse[]> {
  const rows = await tx
    .select()
    .from(knowledgeStateFiles)
    .where(and(eq(knowledgeStateFiles.state, state), eq(knowledgeStateFiles.status, "read")))
    .orderBy(asc(knowledgeStateFiles.position), asc(knowledgeStateFiles.name));
  return rows.map((row) => ({ state, row }));
}

async function stateOf(tx: Database, id: string): Promise<StateRow> {
  const [state] = await tx.select().from(knowledgeStates).where(eq(knowledgeStates.id, id));
  return state as StateRow;
}

/** The places of a file's pages. */
const ofFile = (tx: Database, state: string, name: string) =>
  tx
    .select({ key: knowledgeStatePages.key })
    .from(knowledgeStatePages)
    .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
    .where(
      and(
        eq(knowledgeStatePages.state, state),
        sql`${knowledgePages.original} ->> 'file' = ${name}`,
      ),
    );

type FileWords = Pick<FileRow, "title" | "version" | "edition">;

const wordsOf = ({ title, version, edition }: FileWords): FileWords => ({
  ...{ title, version, edition },
});

const isSameWords = (one: FileWords, other: FileWords) =>
  one.title === other.title && one.version === other.version && one.edition === other.edition;

/** A file of a prepared state that stays as it was in use: no reader counted its pages. */
const isKept = ({ status, total }: Pick<FileRow, "status" | "total">) =>
  status === "read" && total === null;

/** Locks the pages of a file in these states by their id, as everybody does who lets go of pages, before the first of them is written. */
async function lockPagesOf(tx: Database, states: readonly string[], file: string): Promise<void> {
  await tx
    .select({ id: knowledgePages.id })
    .from(knowledgePages)
    .where(
      and(
        inArray(
          knowledgePages.id,
          tx
            .select({ page: knowledgeStatePages.page })
            .from(knowledgeStatePages)
            .where(inArray(knowledgeStatePages.state, [...states])),
        ),
        sql`${knowledgePages.original} ->> 'file' = ${file}`,
      ),
    )
    .orderBy(asc(knowledgePages.id))
    .for("no key update");
}

/** What a person said about the file, on each of its pages. */
const namedBy = ({ version, edition }: Pick<FileRow, "version" | "edition">) => ({
  ...(version === null ? {} : { version }),
  ...(edition === null ? {} : { date: edition }),
});

/** The page that stands for the file, above its own ones. */
export const filePage = ({
  position,
  ...row
}: Pick<FileRow, "name" | "position" | "title" | "version" | "edition">): KnowledgePageInput => ({
  ...{ reference: row.name, parent: null, position, title: row.title, text: "" },
  original: { kind: "file", file: row.name },
  ...namedBy(row),
  lost: [],
});

/**
 * Writes the title of a file, its version and the day of its edition on its pages. A page the state in use shares gets a row of its own: what is in use stays as it is.
 * Answers how many bytes the texts have grown by that, and all of them now.
 *
 * `inPlace`: the state in use itself is corrected, so its rows are, too. The search keeps what it made of them, since it knows nothing of version and day. A row
 * with another title is a new one all the same: that is how the search learns of it. What the state `apart` shares with it stays there as it is, as a copy.
 */
async function renamePages(
  tx: Database,
  state: string,
  { name, title, version, edition }: Pick<FileRow, "name" | "title" | "version" | "edition">,
  inPlace?: { readonly apart: string | undefined },
): Promise<{ readonly added: number; readonly total: number }> {
  let [added, total] = [0, 0];
  const keys = (await ofFile(tx, state, name)).map(({ key }) => key).sort();
  for (let at = 0; at < keys.length; at += 100) {
    const rows = await tx
      .select({ key: knowledgeStatePages.key, page: knowledgePages })
      .from(knowledgeStatePages)
      .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
      .where(
        and(
          eq(knowledgeStatePages.state, state),
          inArray(knowledgeStatePages.key, keys.slice(at, at + 100)),
        ),
      );
    const shared = new Set(
      inPlace?.apart === undefined
        ? []
        : (
            await tx
              .select({ page: knowledgeStatePages.page })
              .from(knowledgeStatePages)
              .where(
                and(
                  eq(knowledgeStatePages.state, inPlace.apart),
                  inArray(
                    knowledgeStatePages.page,
                    rows.map(({ page }) => page.id),
                  ),
                ),
              )
          ).map(({ page }) => page),
    );
    const corrected: { readonly id: number; readonly fingerprint: string }[] = [];
    const copied: {
      readonly id: number;
      readonly row: Omit<(typeof rows)[number]["page"], "id">;
    }[] = [];
    const changed = rows.flatMap(({ key, page: { id, ...page } }) => {
      // The database keeps the parts of `original` in an order of its own, and the fingerprint is made of them as they were sent.
      const own = page.original as Extract<KnowledgeOriginal, { kind: "file" }>;
      const original = {
        ...{ kind: "file" as const, file: own.file },
        ...(own.page === undefined ? {} : { page: own.page }),
        ...(own.slide === undefined ? {} : { slide: own.slide }),
        ...(own.path === undefined ? {} : { path: own.path }),
      };
      const next = {
        ...page,
        original,
        ...{ version, date: edition },
        title: key === pageKey(name) ? title : page.title,
      };
      const fingerprint = fingerprintOf(next);
      if (fingerprint === page.fingerprint) return [];
      if (inPlace !== undefined && next.title === page.title) {
        corrected.push({ id, fingerprint });
        if (shared.has(id)) copied.push({ id, row: page });
        return [];
      }
      return [{ key, id, row: { ...next, fingerprint } }];
    });
    if (copied.length > 0 && inPlace?.apart !== undefined) {
      const copies = await tx
        .insert(knowledgePages)
        .values(copied.map(({ row }) => row))
        .returning({ id: knowledgePages.id, reference: knowledgePages.reference });
      const byReference = new Map(copies.map(({ id, reference }) => [reference, id]));
      for (const { id, row } of copied)
        await tx
          .update(knowledgeStatePages)
          .set({ page: byReference.get(row.reference) as number })
          .where(
            and(eq(knowledgeStatePages.state, inPlace.apart), eq(knowledgeStatePages.page, id)),
          );
      const bytes = copied.reduce((sum, { row }) => sum + row.bytes, 0);
      total = await addToTexts(tx, bytes);
      added += bytes;
    }
    if (corrected.length > 0)
      await tx.execute(sql`
        update ${knowledgePages} set version = ${version}, date = ${edition}::date, fingerprint = c.fingerprint
        from unnest(
          ${sql.param(corrected.map(({ id }) => id))}::bigint[],
          ${sql.param(corrected.map(({ fingerprint }) => fingerprint))}::text[]
        ) as c (id, fingerprint)
        where ${knowledgePages.id} = c.id`);
    if (changed.length === 0) continue;
    const made = await tx
      .insert(knowledgePages)
      .values(changed.map(({ row }) => row))
      .returning({ id: knowledgePages.id, reference: knowledgePages.reference });
    const ids = new Map(made.map(({ id, reference }) => [pageKey(reference), id]));
    for (const { key } of changed)
      await tx
        .update(knowledgeStatePages)
        .set({ page: ids.get(key) as number })
        .where(and(eq(knowledgeStatePages.state, state), eq(knowledgeStatePages.key, key)));
    const bytes = changed.reduce((sum, { row }) => sum + row.bytes, 0);
    const grown = await addToTexts(tx, bytes);
    const dropped = await dropPages(
      tx,
      changed.map(({ id }) => id),
    );
    added += bytes - dropped;
    total = grown - dropped;
  }
  return { added, total };
}

type Counts = Partial<Record<string, number>>;

const lessCounts = <T extends Counts>(all: T, part: Counts): T =>
  Object.fromEntries(
    Object.entries(all).flatMap(([code, count]) => {
      const left = (count ?? 0) - (part[code] ?? 0);
      return left > 0 ? [[code, left]] : [];
    }),
  ) as T;

/** What a report says without a file: also without the places in it where a page was taken out since it was read (`namePlaces`). */
function withoutFile(all: KnowledgeReport, { name, report }: Pick<FileRow, "name" | "report">) {
  const left = report === null ? all : minus(all, report);
  const samePlaces = (left.samePlaces ?? []).filter(
    ({ original }) => original.kind !== "file" || original.file !== name,
  );
  const gone = (left.samePlaces ?? []).length - samePlaces.length;
  return { ...left, samePlaces, samePlace: Math.max(0, (left.samePlace ?? 0) - gone) };
}

/** A report without what `part` counts. `file`: only the examples of this one stay, else all but those of `part`. */
function minus(all: KnowledgeReport, part: KnowledgeReport, file?: string): KnowledgeReport {
  const has = new Set(part.unreadExamples.map(({ reference }) => reference));
  const places = new Set((part.samePlaces ?? []).map(({ key }) => key));
  const unreadExamples = all.unreadExamples.filter(
    ({ reference }) =>
      !has.has(reference) &&
      (file === undefined ||
        reference === file ||
        reference.startsWith(`${file}#`) ||
        reference.startsWith(`${file}/`)),
  );
  const less = (key: "added" | "changed" | "same" | "gone" | "removed" | "samePlace") =>
    Math.max(0, (all[key] ?? 0) - (part[key] ?? 0));
  return {
    ...{ added: less("added"), changed: less("changed"), same: less("same"), gone: less("gone") },
    ...{ removed: less("removed"), samePlace: less("samePlace") },
    lost: lessCounts(all.lost, part.lost),
    unread: lessCounts(all.unread, part.unread),
    unreadExamples: unreadExamples.slice(0, KNOWLEDGE_REPORT_EXAMPLES),
    samePlaces: (all.samePlaces ?? []).filter(({ key }) => !places.has(key)),
    // Only an update of a wiki has these.
    ...{ picturesGone: 0, picturesGoneFrom: [] },
  };
}

function fileOf(row: FileRow, page: string | null): KnowledgeFile {
  const { id, name, bytes, title, version, edition, pictures, restricted, copyConfirmed } = row;
  const { pages, textless, tables, pictureCount, report, reason } = row;
  return {
    ...{ id, name, bytes, title, version, edition, pictures, restricted, copyConfirmed },
    ...{ pages, textless, tables, pictureCount, page },
    status: isKept(row)
      ? "kept"
      : row.status === "read" && textless === pages
        ? "no-text"
        : row.status,
    // Of one that is read: why another one of its name was not taken.
    reason,
    lost: Object.entries(report?.lost ?? {}).map(([code, count]) => ({
      code: code as keyof KnowledgeReport["lost"],
      count: count as number,
    })),
  };
}
