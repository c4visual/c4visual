import {
  type CreateKnowledgeSourceRequest,
  type DictionaryDifferencesResponse,
  type DictionarySearchRequest,
  type DictionarySearchResponse,
  type DictionarySummary,
  type DictionaryTableResponse,
  type DocumentPicture,
  isPossiblyOutdated,
  KNOWLEDGE_LEVEL_SIZE,
  KNOWLEDGE_LOST_OF_FILES,
  KNOWLEDGE_SOURCES_MAX,
  type KnowledgeAction,
  type KnowledgeAiRequest,
  type KnowledgeChangesQuery,
  type KnowledgeChangesResponse,
  type KnowledgeFileAnswers,
  type KnowledgeMaintenance,
  type KnowledgePage,
  type KnowledgePageGoneDetails,
  type KnowledgePageInUse,
  type KnowledgeSeenAnswers,
  type KnowledgeSource,
  type KnowledgeSourcesQuery,
  type KnowledgeStateResponse,
  type KnowledgeTreeQuery,
  type KnowledgeTreeResponse,
  knowledgePictureUrl,
  type MoveKnowledgeSourceRequest,
  refKind,
  type SetKnowledgeBasisRequest,
  type UpdateKnowledgeSourceRequest,
} from "@c4visual/api-contract";
import {
  type CompanyModel,
  compareStrings,
  type ElementKey,
  type LandscapeKey,
  picturesOf,
} from "@c4visual/model";
import { and, asc, eq, inArray, isNotNull, isNull, ne, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Principal, Transport } from "../auth/permissions.ts";
import type { Database } from "../db/client.ts";
import {
  KNOWLEDGE_OPEN_STATUSES,
  knowledgeGonePages,
  knowledgePages,
  knowledgeSitePages,
  knowledgeSources,
  knowledgeStateFiles,
  knowledgeStatePages,
  knowledgeStatePictures,
  knowledgeStates,
  knowledgeStateTables,
  knowledgeTables,
} from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import type { PictureService, StoredPicture } from "../pictures/service.ts";
import type { RecordAudit } from "../write/audit.ts";
import {
  compareEdition,
  compareWiki,
  countInside,
  type Differences,
  type Inside,
} from "./addresses.ts";
import { notAside } from "./aside.ts";
import { differencesOf, matchState } from "./dictionary-match.ts";
import { findTables } from "./dictionary-search.ts";
import { holdingAnswers, openStateOf, seesState } from "./entrance.ts";
import { timeOfAnswer } from "./order.ts";
import { copyRemoved, removedFrom, takeOut } from "./removed.ts";
import {
  lockRoot,
  lockSource,
  lockStates,
  nameOf,
  openState,
  rootOf,
  type SourceRow,
  type StateRow,
} from "./rows.ts";
import { answersNow, factsToStore, requireSeen, type SaidAnswers } from "./seen.ts";

// Knowledge sources (ADR-0053): who may read what of them, and what a person says about them. Their content comes in through
// `entrance.ts` alone.

export interface KnowledgeSourceServiceDeps {
  readonly db: Database;
  /** The model of a version; `ref_not_found` when there is none. */
  readonly model: (ref: string) => Promise<CompanyModel>;
  readonly hasRef: (ref: string) => Promise<boolean>;
  readonly pictures: Pick<PictureService, "read" | "stateOf" | "drop" | "describe">;
  readonly recordAudit: RecordAudit;
  readonly now?: () => Date;
}

/** Whoever reads: `principal.tokenId` tells a token, and `ai` a login session that an AI client uses (`/mcp`). */
export interface KnowledgeReader {
  readonly principal: Pick<Principal, "userId" | "role" | "tokenId">;
  readonly ai?: boolean;
}

/** Comparisons that are kept: of the few states that are being looked at. */
const COMPARISONS = 4;
/** And so long: a correction in the state in use changes a comparison, and nothing about the prepared one tells it. */
const COMPARISON_MS = 60_000;

const notFound = () => new ApiProblem("not_found", "No such knowledge source or page");

/** The answer on AI holds for every token too: behind one stands an AI client as often as a script (ADR-0024). */
export const asksForAi = ({ principal, ai }: KnowledgeReader) =>
  ai === true || principal.tokenId !== null;

const maintains = (reader: KnowledgeReader) =>
  !asksForAi(reader) && (reader.principal.role === "expert" || reader.principal.role === "admin");

export class KnowledgeSourceService {
  private readonly deps: KnowledgeSourceServiceDeps;
  private readonly db: Database;
  private readonly now: () => Date;

  /** What was compared last, by the state as it was then. */
  private readonly comparisons = new Map<
    string,
    {
      readonly until: number;
      readonly answer: Promise<
        Differences & {
          readonly at: ReadonlyMap<string, "added" | "changed">;
          readonly inside: ReadonlyMap<string, Inside>;
          /** By its place, the address a page of files gets back once the state is used. */
          readonly addresses: ReadonlyMap<string, string>;
        }
      >;
    }
  >();

  constructor(deps: KnowledgeSourceServiceDeps) {
    this.deps = deps;
    this.db = deps.db;
    this.now = deps.now ?? (() => new Date());
  }

  // ---------------------------------------------------------------------------------------------- what a person says

  /**
   * @throws ApiProblem `ref_not_found`; `element_not_found` when `ref` has no such system or module;
   *   `knowledge_sources_full`
   */
  async create(
    principal: Principal,
    transport: Transport,
    { ref, element, ...facts }: CreateKnowledgeSourceRequest,
  ): Promise<KnowledgeSource> {
    await this.requireElement(ref, element, facts.kind);
    const row = await this.db.transaction(async (tx) => {
      await this.requireRoom(tx, element, facts.kind);
      const [created] = await tx
        .insert(knowledgeSources)
        .values({ ...facts, element, createdAt: this.now() })
        .returning();
      if (created === undefined) throw new Error("the source was not created");
      await this.record(tx, principal, transport, "create", created);
      return created;
    });
    return this.view(row, undefined, undefined, undefined, { principal });
  }

  update(
    principal: Principal,
    transport: Transport,
    id: string,
    { seen, ...said }: UpdateKnowledgeSourceRequest,
  ): Promise<KnowledgeSource> {
    return this.change(principal, transport, id, "change", async (tx) => {
      const source = await lockSource(tx, id);
      if (source === undefined) throw notFound();
      const facts = factsToStore(source, seen, said);
      // What comes into a dictionary is stored in another way, so neither ever becomes the other.
      if ((source.kind === "dictionary") !== (facts.kind === "dictionary"))
        throw new ApiProblem("conflict", "A dictionary stays one, and no other source becomes one");
      // How pages are named and compared hangs on the kind: with content of one kind it cannot become the other.
      if (source.kind !== facts.kind) {
        const states = and(
          eq(knowledgeStates.source, id),
          inArray(knowledgeStates.status, [...KNOWLEDGE_OPEN_STATUSES, "live"]),
        );
        if ((await tx.$count(knowledgeStates, states)) > 0)
          throw new ApiProblem("conflict", "A source with content keeps its kind");
      }
      const { rightsHolder } = facts;
      if (rightsHolder !== null && rightsHolder !== source.rightsHolder)
        await this.nameHolder(tx, id, rightsHolder);
      return facts;
    });
  }

  /**
   * The newer name of who holds the rights goes into the answers of files that wait: they have no time of their own for it, as the other two answers have, and would put the older
   * one back when they come into use.
   */
  private async nameHolder(tx: Database, id: string, rightsHolder: string): Promise<void> {
    await lockStates(tx, { source: id });
    const state = await openState(tx, id);
    if (state?.answers == null || !("rightsHolder" in state.answers)) return;
    await tx
      .update(knowledgeStates)
      .set({ answers: { ...state.answers, rightsHolder } })
      .where(eq(knowledgeStates.id, state.id));
  }

  setBasis(
    principal: Principal,
    transport: Transport,
    id: string,
    { basis, text, seen }: SetKnowledgeBasisRequest,
  ): Promise<KnowledgeSource> {
    return this.change(principal, transport, id, "basis", async (tx) => ({
      basisAt: await this.answeredAt(tx, id, { basis: seen }, { basis, text }),
      ...{ basis, basisText: text },
      basisBy: principal.userId,
      basisByName: await nameOf(tx, principal.userId),
    }));
  }

  /** A „Nein“ somebody has clicked is never refused. A „Ja“, and a „Nein“ that was only preselected, are held against what the window saw. */
  setAi(
    principal: Principal,
    transport: Transport,
    id: string,
    ai: boolean,
    { seen, preselected }: Omit<KnowledgeAiRequest, "ai"> = {},
  ): Promise<KnowledgeSource> {
    const against = ai || preselected === true ? { ai: seen } : {};
    return this.change(principal, transport, id, ai ? "ai-yes" : "ai-no", (tx) =>
      this.answerOnAi(tx, principal, id, ai, against),
    );
  }

  /**
   * What holds for a source once these answers are given for a list that is still to come. A „Nein“ among them holds at once: it does not wait for a file that may never come (#999).
   *
   * @throws ApiProblem `not_found`; `knowledge_answers_changed`, and then nothing is saved
   */
  heldFor(
    principal: Principal,
    transport: Transport,
    id: string,
    seen: KnowledgeSeenAnswers | undefined,
    said: KnowledgeFileAnswers,
  ): Promise<Required<KnowledgeSeenAnswers>> {
    return this.db.transaction(async (tx) => {
      const source = await lockSource(tx, id);
      if (source === undefined) throw notFound();
      const now = answersNow(source);
      requireSeen(now, seen, said);
      if (said.ai) return now;
      await this.sayNo(tx, principal, transport, id);
      return { ...now, ai: false };
    });
  }

  /**
   * „Nein“ on AI within the transaction that prepares something with this answer: both are saved, with the entry in the audit log, or neither is (#999). Where it holds already it is not
   * said again: the page has said it by itself just before (#1045), and what is prepared has it, too.
   */
  async sayNo(tx: Database, principal: Principal, transport: Transport, id: string): Promise<void> {
    const source = await lockSource(tx, id);
    if (source !== undefined && answersNow(source).ai === false) return;
    await this.write(tx, principal, transport, id, "ai-no", () =>
      this.answerOnAi(tx, principal, id, false),
    );
  }

  private async answerOnAi(
    tx: Database,
    principal: Principal,
    id: string,
    ai: boolean,
    against: Partial<KnowledgeSeenAnswers> = {},
  ) {
    return {
      aiAt: await this.answeredAt(tx, id, against, { ai }),
      ai,
      aiBy: principal.userId,
      aiByName: await nameOf(tx, principal.userId),
    };
  }

  /** Waits for whoever changes the source or opens a state for it, and only then looks at what holds and at the clock. */
  private async answeredAt(
    tx: Database,
    id: string,
    seen: Partial<KnowledgeSeenAnswers>,
    said: SaidAnswers,
  ): Promise<Date> {
    const source = await lockSource(tx, id);
    if (source === undefined) throw notFound();
    requireSeen(answersNow(source), seen, said);
    return timeOfAnswer(this.now(), await openState(tx, id));
  }

  /**
   * Whether a new list may be uploaded for this dictionary now.
   *
   * @throws ApiProblem `not_found`, also for a source of another kind; `knowledge_state_open` with who prepared the open one
   */
  async requireRoomForList(principal: Principal, id: string): Promise<void> {
    const [row] = await this.db.select().from(knowledgeSources).where(present(id));
    if (row?.kind !== "dictionary") throw notFound();
    const [open] = await this.db
      .select()
      .from(knowledgeStates)
      .where(
        and(
          eq(knowledgeStates.source, id),
          inArray(knowledgeStates.status, [...KNOWLEDGE_OPEN_STATUSES]),
        ),
      );
    if (open !== undefined)
      throw new ApiProblem(
        "knowledge_state_open",
        "The dictionary has a prepared list nobody has decided on",
        openStateOf(open, principal),
      );
  }

  /** From this moment nobody reads it; its rows and pictures go in batches (`tidy.ts`). */
  /** Answers its states: a job may still fill one of them. */
  async delete(principal: Principal, transport: Transport, id: string): Promise<string[]> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .update(knowledgeSources)
        .set({ deletedAt: this.now(), liveState: null })
        .where(present(id))
        .returning();
      if (row === undefined) throw notFound();
      await lockStates(tx, { source: id });
      const states = await tx
        .update(knowledgeStates)
        .set({ status: "gone" })
        .where(eq(knowledgeStates.source, id))
        .returning({ id: knowledgeStates.id });
      await this.record(tx, principal, transport, "delete", row);
      return states.map((state) => state.id);
    });
  }

  /**
   * Hangs a source on another system or module, for one whose own is gone. What was taken out for good below the old system is so below the new one as
   * well, and pages taken out there do not come along: nothing brings them in again.
   *
   * @throws ApiProblem `not_found`; `conflict` when it hangs elsewhere by now; and as {@link create}
   */
  async move(
    principal: Principal,
    transport: Transport,
    id: string,
    { ref, from, element }: MoveKnowledgeSourceRequest,
  ): Promise<KnowledgeSource> {
    const [row] = await this.db.select().from(knowledgeSources).where(present(id));
    if (row === undefined) throw notFound();
    // Never inside the transaction: the model has reads of its own. The kind of a source stays.
    await this.requireElement(ref, element, row.kind);
    const shownNoMore = await this.db.transaction(async (tx) => {
      const source = await lockSource(tx, id);
      if (source === undefined) throw notFound();
      if (source.element !== from)
        throw new ApiProblem("conflict", "The source belongs to another system by now");
      await this.requireRoom(tx, element, source.kind);
      const roots = [rootOf(from), rootOf(element)] as const;
      for (const root of [...new Set(roots)].sort()) await lockRoot(tx, root, "exclusive");
      await copyRemoved(tx, ...roots);
      const pictures = await takeOut(tx, {
        states: await lockStates(tx, { source: id }),
        removed: await removedFrom(tx, roots[1]),
        now: this.now(),
      });
      await tx.update(knowledgeSources).set({ element }).where(eq(knowledgeSources.id, id));
      await this.record(tx, principal, transport, "move", { ...source, element });
      return pictures;
    });
    // A stop before this loses nothing: the tidying up finds them.
    for (let at = 0; at < shownNoMore.length; at += 1000)
      await this.deps.pictures.drop(shownNoMore.slice(at, at + 1000), "knowledge");
    return this.one({ principal }, id);
  }

  private async requireElement(
    ref: string,
    element: ElementKey,
    kind: SourceRow["kind"],
  ): Promise<void> {
    const model = await this.deps.model(ref);
    const found = Object.hasOwn(model.elements, element) ? model.elements[element] : undefined;
    // The database belongs to the system; its modules and containers are in the same list.
    if (found?.kind !== "system" && (found?.kind !== "module" || kind === "dictionary"))
      throw new ApiProblem("element_not_found", `No system or module ${element} at ${ref}`);
  }

  /** One dictionary, and beside it `KNOWLEDGE_SOURCES_MAX` of the others. */
  private async requireRoom(tx: Database, element: string, kind: SourceRow["kind"]): Promise<void> {
    // Two at once must not pass the limit together.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`c4v:knowledge ${element}`}, 0))`,
    );
    const there = await tx.$count(
      knowledgeSources,
      and(
        eq(knowledgeSources.element, element),
        isNull(knowledgeSources.deletedAt),
        (kind === "dictionary" ? eq : ne)(knowledgeSources.kind, "dictionary"),
      ),
    );
    if (there >= (kind === "dictionary" ? 1 : KNOWLEDGE_SOURCES_MAX))
      throw new ApiProblem(
        "knowledge_sources_full",
        "The system has as many sources as it may have",
      );
  }

  private async change(
    principal: Principal,
    transport: Transport,
    id: string,
    action: KnowledgeAction,
    values: (tx: Database) => Promise<Partial<typeof knowledgeSources.$inferInsert>>,
  ): Promise<KnowledgeSource> {
    await this.db.transaction((tx) => this.write(tx, principal, transport, id, action, values));
    return this.one({ principal }, id);
  }

  private async write(
    tx: Database,
    principal: Principal,
    transport: Transport,
    id: string,
    action: KnowledgeAction,
    values: (tx: Database) => Promise<Partial<typeof knowledgeSources.$inferInsert>>,
  ): Promise<void> {
    const [row] = await tx
      .update(knowledgeSources)
      .set(await values(tx))
      .where(present(id))
      .returning();
    if (row === undefined) throw notFound();
    await this.record(tx, principal, transport, action, row);
  }

  private record(
    tx: Database,
    principal: Principal,
    transport: Transport,
    action: KnowledgeAction,
    { id, element, name }: SourceRow,
  ): Promise<void> {
    const actor = { userId: principal.userId, tokenId: principal.tokenId, transport };
    return this.deps.recordAudit(
      { type: "knowledge-source", actor, action, source: id, element, name },
      tx,
    );
  }

  // --------------------------------------------------------------------------------------------------------- reading

  /**
   * The sources of a system with those of its modules, or of a module with those of its system, by name: neither is understood without the other. The demo
   * company shows none of the install's own.
   *
   * @throws ApiProblem `ref_not_found`
   */
  async list(
    reader: KnowledgeReader,
    { ref, element }: KnowledgeSourcesQuery,
  ): Promise<KnowledgeSource[]> {
    if (!(await this.deps.hasRef(ref))) throw new ApiProblem("ref_not_found", `No ref ${ref}`);
    if (refKind(ref) === "demo") return [];
    const root = rootOf(element);
    return this.views(
      reader,
      element === root
        ? sql`split_part(${knowledgeSources.element}, '.', 1) = ${root}`
        : inArray(knowledgeSources.element, [element, root]),
    );
  }

  /** Those of several systems and modules, by name. */
  async about(
    reader: KnowledgeReader,
    ref: string,
    elements: readonly ElementKey[],
  ): Promise<KnowledgeSource[]> {
    if (refKind(ref) === "demo" || elements.length === 0) return [];
    return this.views(reader, inArray(knowledgeSources.element, [...elements]));
  }

  async one(reader: KnowledgeReader, id: string): Promise<KnowledgeSource> {
    const [source] = await this.views(reader, eq(knowledgeSources.id, id));
    if (source === undefined) throw notFound();
    return source;
  }

  private async views(reader: KnowledgeReader, where: SQL): Promise<KnowledgeSource[]> {
    const rows = await this.db
      .select()
      .from(knowledgeSources)
      .where(and(where, isNull(knowledgeSources.deletedAt)));
    if (rows.length === 0) return [];
    const states = await this.db
      .select()
      .from(knowledgeStates)
      .where(
        and(
          inArray(
            knowledgeStates.source,
            rows.map(({ id }) => id),
          ),
          inArray(knowledgeStates.status, [...KNOWLEDGE_OPEN_STATUSES, "failed", "live"]),
        ),
      );
    return rows
      .map((row) => {
        const live = states.find(({ id }) => id === row.liveState);
        const own = states.filter(({ source, status }) => source === row.id && status !== "live");
        const open = own.find(({ status }) => status !== "failed");
        const failed = own.find(({ status }) => status === "failed");
        return this.view(row, live, open, failed, reader);
      })
      .sort((a, b) => compareStrings(a.name, b.name) || compareStrings(a.id, b.id));
  }

  private view(
    row: SourceRow,
    live: StateRow | undefined,
    open: StateRow | undefined,
    failed: StateRow | undefined,
    reader: KnowledgeReader,
  ): KnowledgeSource {
    const { id, name, ai } = row;
    const element = row.element as ElementKey;
    if (!ai && asksForAi(reader)) return { id, element, name, ai, details: null };
    return {
      id,
      element,
      name,
      ai,
      details: {
        kind: row.kind,
        publisher: row.publisher,
        version: row.version,
        language: row.language,
        licence: row.licence,
        rightsHolder: row.rightsHolder,
        responsible: row.responsible as ElementKey | null,
        ended: row.ended,
        outdatedMonths: row.outdatedMonths,
        live:
          live === undefined
            ? null
            : {
                state: live.id,
                pages: live.pages,
                since: (live.usedAt ?? live.changedAt).toISOString(),
                incomplete: live.reason !== null,
                dictionary: summaryOf(live),
              },
        maintenance: maintains(reader) ? maintenanceOf(row, open, failed, reader) : null,
      },
    };
  }

  /** The open state with its report, for whom it is visible. */
  async openState(reader: KnowledgeReader, id: string): Promise<KnowledgeStateResponse> {
    const { source, state } = await this.readable(reader, id, true);
    // The very lists somebody opens from these numbers: a state that 0.6.4 prepared may have others written down (#909).
    const lists = source.kind === "wiki" ? await this.compared(source, state) : undefined;
    return {
      ...openStateOf(state, reader.principal),
      pages: state.pages,
      report: {
        ...(await this.addressed(state)),
        ...(lists === undefined
          ? {}
          : {
              added: lists.added.length,
              changed: lists.changed.length,
              gone: lists.gone.length,
            }),
      },
      dictionary: state.dictionary,
      live: source.liveState,
      answers: holdingAnswers(state, source),
    };
  }

  /**
   * Which pages the prepared state changes. `undefined` when there is nothing to compare with, and while pages come in: until a file or a wiki is read to its
   * end, what is not there yet looks as if it fell away.
   */
  private async compared(source: SourceRow, state: StateRow) {
    const { id, base } = state;
    if (base === null || state.dictionary !== null) return undefined;
    if (state.status === "filling") {
      const files = await this.db
        .select({ status: knowledgeStateFiles.status })
        .from(knowledgeStateFiles)
        .where(eq(knowledgeStateFiles.state, id));
      if (files.length === 0) return undefined;
      if (files.some(({ status }) => status === "reading")) return undefined;
    }
    const name = `${id} ${base} ${state.changedAt.toISOString()} ${JSON.stringify(state.report)}`;
    const known = this.comparisons.get(name);
    const now = this.now().getTime();
    if (known !== undefined && now < known.until) return known.answer;
    const found =
      source.kind === "wiki"
        ? compareWiki(this.db, { id, base }).then((one) => ({ ...one, addresses: new Map() }))
        : compareEdition(this.db, { id, base });
    const answer = found.then(({ differences: of, below, addresses }) => {
      const at = new Map([
        ...of.added.map((key) => [key, "added"] as const),
        ...of.changed.map((key) => [key, "changed"] as const),
      ]);
      return { ...of, at, addresses, inside: countInside(below, at) };
    });
    // Who looks at a state opens one level after the other. One that failed is asked again.
    this.comparisons.delete(name);
    this.comparisons.set(name, { until: now + COMPARISON_MS, answer });
    answer.catch(() => this.comparisons.delete(name));
    for (const old of this.comparisons.keys())
      if (this.comparisons.size > COMPARISONS) this.comparisons.delete(old);
    return answer;
  }

  /** The pages behind one number of the report, `KNOWLEDGE_LEVEL_SIZE` at a time. */
  async changes(
    reader: KnowledgeReader,
    id: string,
    { what, after }: KnowledgeChangesQuery,
  ): Promise<KnowledgeChangesResponse> {
    const { source, state } = await this.readable(reader, id, true);
    const all = (await this.compared(source, state))?.[what] ?? [];
    const from = Number(after ?? 0);
    const keys = all.slice(from, from + KNOWLEDGE_LEVEL_SIZE);
    const of = what === "gone" ? state.base : state.id;
    if (keys.length === 0 || of === null) return { pages: [], next: null };
    const [above, aboveText] = [
      alias(knowledgeStatePages, "above"),
      alias(knowledgePages, "above_text"),
    ];
    const rows = await this.db
      .select({
        place: knowledgeStatePages.key,
        key: knowledgeStatePages.address,
        title: knowledgePages.title,
        above: aboveText.title,
      })
      .from(knowledgeStatePages)
      .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
      .leftJoin(
        above,
        and(eq(above.state, knowledgeStatePages.state), eq(above.key, knowledgeStatePages.below)),
      )
      .leftJoin(aboveText, eq(aboveText.id, above.page))
      .where(and(eq(knowledgeStatePages.state, of), inArray(knowledgeStatePages.key, keys)));
    const at = new Map(rows.map(({ place, ...page }) => [place, page]));
    const next = from + keys.length;
    return {
      pages: keys.flatMap((key) => at.get(key) ?? []),
      next: next < all.length ? `${next}` : null,
    };
  }

  /** One level of the tree, `KNOWLEDGE_LEVEL_SIZE` at a time: a wiki may have all its pages on one. */
  async tree(
    reader: KnowledgeReader,
    id: string,
    { parent, after, prepared }: KnowledgeTreeQuery,
  ): Promise<KnowledgeTreeResponse> {
    const { source, state } = await this.readable(reader, id, prepared !== undefined);
    const compared = prepared === undefined ? undefined : await this.compared(source, state);
    const last = after === undefined ? undefined : cursorOf(after);
    const rows = await this.db
      .select({
        key: knowledgeStatePages.key,
        address: knowledgeStatePages.address,
        position: knowledgeStatePages.position,
        children: knowledgeStatePages.children,
        title: knowledgePages.title,
      })
      .from(knowledgeStatePages)
      .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
      .where(
        and(
          eq(knowledgeStatePages.state, state.id),
          notAside,
          parent === undefined
            ? isNull(knowledgeStatePages.below)
            : eq(knowledgeStatePages.below, this.placeAt(state.id, parent)),
          last &&
            sql`(${knowledgeStatePages.position}, ${knowledgeStatePages.key}) > (${last.position}, ${last.key})`,
        ),
      )
      .orderBy(asc(knowledgeStatePages.position), asc(knowledgeStatePages.key))
      .limit(KNOWLEDGE_LEVEL_SIZE + 1);
    const pages = rows.slice(0, KNOWLEDGE_LEVEL_SIZE);
    const end = pages.at(-1);
    return {
      pages: pages.map(({ key, address, title, children }) => ({
        ...{ key: address, title, children, change: compared?.at.get(key) },
        inside: compared?.inside.get(key),
      })),
      next: rows.length > pages.length && end !== undefined ? `${end.position}-${end.key}` : null,
    };
  }

  /**
   * Which page in use the changed page `key` of the prepared state is compared with (#936).
   *
   * @throws ApiProblem `not_found`, also for a state this person may not look into
   */
  async pageInUse(reader: KnowledgeReader, id: string, key: string): Promise<KnowledgePageInUse> {
    const { source, state } = await this.readable(reader, id, true);
    const [page] = await this.db
      .select({ place: knowledgeStatePages.key, text: knowledgePages.text })
      .from(knowledgeStatePages)
      .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
      .where(and(eq(knowledgeStatePages.state, state.id), eq(knowledgeStatePages.address, key)));
    if (page === undefined) throw notFound();
    const compared = await this.compared(source, state);
    if (compared?.at.get(page.place) !== "changed") return { before: null, links: [] };
    const addressOf = (place: string, now: string) => compared.addresses.get(place) ?? now;
    const links = await this.linked(state.id, page.text);
    return {
      before: addressOf(page.place, key),
      links: links.map((link) => ({ page: link.page, key: addressOf(link.page, link.key) })),
    };
  }

  async page(
    reader: KnowledgeReader,
    id: string,
    key: string,
    options: { readonly prepared: boolean },
  ): Promise<KnowledgePage> {
    const { source, state } = await this.readable(reader, id, options.prepared);
    const [row] = await this.db
      .select()
      .from(knowledgeStatePages)
      .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
      .where(and(eq(knowledgeStatePages.state, state.id), eq(knowledgeStatePages.address, key)));
    if (row === undefined) throw options.prepared ? notFound() : await this.goneOr404(id, key);
    const { knowledge_pages: page, knowledge_state_pages: place } = row;
    const dated = { date: page.date, readAt: place.readAt.toISOString() };
    return {
      key,
      title: page.title,
      text: page.text,
      unread: page.unread,
      above: await this.above(state.id, place.below),
      children: place.children,
      original: page.original,
      version: page.version,
      ...dated,
      outdated: isPossiblyOutdated(source.kind, dated, this.now(), source.outdatedMonths),
      // The list of files says the rest, where somebody decides on them.
      lost: page.lost.filter(({ code }) => !KNOWLEDGE_LOST_OF_FILES.includes(code)),
      links: await this.linked(state.id, page.text),
      pictures: await this.shown(id, page.text, options.prepared),
    };
  }

  /** Whether an address without a page had one, and until when. */
  private async goneOr404(source: string, address: string): Promise<ApiProblem> {
    const [gone] = await this.db
      .select({ since: knowledgeGonePages.goneAt })
      .from(knowledgeGonePages)
      .where(and(eq(knowledgeGonePages.source, source), eq(knowledgeGonePages.address, address)));
    if (gone === undefined) return notFound();
    const details: KnowledgePageGoneDetails = { since: gone.since.toISOString() };
    return new ApiProblem("knowledge_page_gone", "The source has this page no more", details);
  }

  /** Tables of a dictionary by name, the best hits first, or the first ones of the list. */
  async tables(
    reader: KnowledgeReader,
    id: string,
    { text, prepared }: DictionarySearchRequest,
  ): Promise<DictionarySearchResponse> {
    const { state } = await this.readable(reader, id, prepared !== undefined);
    return {
      ...(await findTables(this.db, state.id, text)),
      uploadedAt: state.createdAt.toISOString(),
    };
  }

  async table(
    reader: KnowledgeReader,
    id: string,
    key: string,
    options: { readonly prepared: boolean; readonly ref?: string | undefined },
  ): Promise<DictionaryTableResponse> {
    const { source, state } = await this.readable(reader, id, options.prepared);
    const [row] = await this.db
      .select({ table: knowledgeTables })
      .from(knowledgeStateTables)
      .innerJoin(knowledgeTables, eq(knowledgeTables.id, knowledgeStateTables.table))
      .where(and(eq(knowledgeStateTables.state, state.id), eq(knowledgeStateTables.key, key)));
    if (row === undefined) throw notFound();
    const { database, schema, name, columns } = row.table;
    const uploadedAt = state.createdAt.toISOString();
    const answer = { key, database, schema, name, columns: [...columns], uploadedAt };
    if (options.ref === undefined) return answer;
    const described = await this.matches(source, state, options.ref, { key, name });
    return { ...answer, described };
  }

  /** @throws ApiProblem `not_found`, also for a source that is no dictionary; `ref_not_found` */
  async differences(
    reader: KnowledgeReader,
    id: string,
    { ref, prepared }: { readonly ref: string; readonly prepared: boolean },
  ): Promise<DictionaryDifferencesResponse> {
    const { source, state } = await this.readable(reader, id, prepared);
    if (source.kind !== "dictionary") throw notFound();
    const matches = await this.matches(source, state, ref);
    return {
      described: matches.length,
      tables: differencesOf(matches),
      uploadedAt: state.createdAt.toISOString(),
    };
  }

  /** The demo company is another one: its systems have no sources here, as in `list`. */
  private async matches(
    source: SourceRow,
    state: StateRow,
    ref: string,
    only?: { key: string; name: string },
  ) {
    const model = await this.deps.model(ref);
    if (refKind(ref) === "demo") return [];
    const system = source.element as LandscapeKey;
    return matchState(this.db, state.id, {
      model,
      system,
      ...(only === undefined ? {} : { only }),
    });
  }

  /** The pictures of a text as a document has them, so that a page says of one an admin removed that it was. */
  private async shown(id: string, text: string, prepared: boolean): Promise<DocumentPicture[]> {
    const hashes = picturesOf(text);
    const known = await this.deps.pictures.describe(hashes, "any");
    return hashes.map((hash) => {
      const picture = known.get(hash);
      if (picture === undefined) return { hash, state: "missing" };
      if (picture.removed) return { hash, state: "removed" };
      const { type, width, height } = picture;
      const url = knowledgePictureUrl(id, hash, prepared);
      return { hash, state: "stored", url, type, width, height };
    });
  }

  /** A picture that a page of the source shows. The answer on AI holds for it as for the page. */
  async picture(
    reader: KnowledgeReader,
    id: string,
    hash: string,
    options: { readonly prepared: boolean; readonly content: boolean },
  ): Promise<StoredPicture | { readonly state: StoredPicture["state"] }> {
    const { state } = await this.readable(reader, id, options.prepared);
    const [shown] = await this.db
      .select({ hash: knowledgeStatePictures.hash })
      .from(knowledgeStatePictures)
      .where(
        and(eq(knowledgeStatePictures.state, state.id), eq(knowledgeStatePictures.hash, hash)),
      );
    if (shown === undefined) return { state: "unknown" };
    return options.content
      ? this.deps.pictures.read(hash, "any")
      : { state: await this.deps.pictures.stateOf(hash, "any") };
  }

  /**
   * The one gate before any content: the source, its answer on AI, and the state in use or the open one.
   *
   * @throws ApiProblem `not_found`, also for an open state this person may not look into; `knowledge_not_for_ai`
   */
  private async readable(
    reader: KnowledgeReader,
    id: string,
    prepared: boolean,
  ): Promise<{ readonly source: SourceRow; readonly state: StateRow }> {
    const [found] = await this.db
      .select()
      .from(knowledgeSources)
      .innerJoin(
        knowledgeStates,
        prepared
          ? and(
              eq(knowledgeStates.source, knowledgeSources.id),
              inArray(knowledgeStates.status, [...KNOWLEDGE_OPEN_STATUSES]),
            )
          : eq(knowledgeStates.id, knowledgeSources.liveState),
      )
      .where(present(id));
    if (found === undefined) throw notFound();
    const { knowledge_sources: source, knowledge_states: state } = found;
    if (prepared && !(maintains(reader) && seesState(state, reader.principal))) throw notFound();
    if (!source.ai && asksForAi(reader))
      throw new ApiProblem(
        "knowledge_not_for_ai",
        "This source is not open to AI clients and tokens",
      );
    return { source, state };
  }

  /** The place of the page with this address; a query, so that it is asked with the level below it. */
  private placeAt(state: string, address: string) {
    return this.db
      .select({ key: knowledgeStatePages.key })
      .from(knowledgeStatePages)
      .where(and(eq(knowledgeStatePages.state, state), eq(knowledgeStatePages.address, address)));
  }

  /** The addresses of the pages at these places, as far as the state has them. */
  private async addressesOf(state: string, keys: readonly string[]): Promise<Map<string, string>> {
    if (keys.length === 0) return new Map();
    const rows = await this.db
      .select({ key: knowledgeStatePages.key, address: knowledgeStatePages.address })
      .from(knowledgeStatePages)
      .where(and(eq(knowledgeStatePages.state, state), inArray(knowledgeStatePages.key, keys)))
      .orderBy(asc(knowledgeStatePages.key));
    return new Map(rows.map(({ key, address }) => [key, address]));
  }

  /** Where the links of a text lead in this state. The text stays as it was sent: it is compared with that of the next one. */
  private async linked(state: string, text: string): Promise<KnowledgePage["links"]> {
    const places = new Set(
      [...text.matchAll(/page:([0-9a-f]{32})/g)].map(([, key]) => key as string),
    );
    const found = await this.addressesOf(state, [...places]);
    const open = [...places].filter((key) => !found.has(key));
    if (open.length > 0) {
      // Of a wiki read page by page: what its reading found behind an address that has no page of its own (`numbers` in `knowledge-jobs/sites.ts`).
      const leads = await this.db
        .select({ key: knowledgeSitePages.key, address: knowledgeStatePages.address })
        .from(knowledgeSitePages)
        .innerJoin(knowledgeStatePages, eq(knowledgeStatePages.state, knowledgeSitePages.state))
        .innerJoin(
          knowledgePages,
          and(
            eq(knowledgePages.id, knowledgeStatePages.page),
            eq(knowledgePages.pageId, knowledgeSitePages.pageId),
          ),
        )
        .where(and(eq(knowledgeSitePages.state, state), inArray(knowledgeSitePages.key, open)))
        .orderBy(asc(knowledgeSitePages.key), asc(knowledgeStatePages.key));
      for (const { key, address } of leads) found.set(key, address);
    }
    // An article that has moved away has the address of its old place, and a text that has not changed names that one still.
    const left = open.filter((key) => !found.has(key));
    if (left.length > 0) {
      const moved = await this.db
        .select({ address: knowledgeStatePages.address })
        .from(knowledgeStatePages)
        .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
        .where(
          and(
            eq(knowledgeStatePages.state, state),
            inArray(knowledgeStatePages.address, left),
            isNotNull(knowledgePages.pageId),
          ),
        )
        .orderBy(asc(knowledgeStatePages.address));
      for (const { address } of moved) found.set(address, address);
    }
    return [...found].map(([page, key]) => ({ page, key }));
  }

  /** The report with the addresses of the pages it names, for a person to open them. */
  private async addressed({ id, report }: StateRow): Promise<StateRow["report"]> {
    const { samePlaces = [], picturesGoneFrom = [] } = report;
    const keys = [...samePlaces, ...picturesGoneFrom].map(({ key }) => key);
    const rows =
      keys.length === 0
        ? []
        : await this.db
            .select({
              ...{ key: knowledgeStatePages.key, address: knowledgeStatePages.address },
              title: knowledgePages.title,
            })
            .from(knowledgeStatePages)
            .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
            .where(and(eq(knowledgeStatePages.state, id), inArray(knowledgeStatePages.key, keys)));
    const pages = new Map(rows.map((row) => [row.key, row]));
    return {
      ...report,
      // Without the title: another page was taken out there once, perhaps for its own.
      samePlaces: samePlaces.map((place) => ({
        ...place,
        key: pages.get(place.key)?.address ?? place.key,
      })),
      picturesGoneFrom: picturesGoneFrom.flatMap(({ key, original }) => {
        const page = pages.get(key);
        return page === undefined ? [] : [{ key: page.address, original, title: page.title }];
      }),
    };
  }

  private async above(state: string, below: string | null): Promise<KnowledgePage["above"]> {
    if (below === null) return [];
    const { rows } = (await this.db.execute(sql`
      with recursive up as (
        select key, address, below, page, 1 as depth from knowledge_state_pages where state = ${state} and key = ${below}
        union all
        select p.key, p.address, p.below, p.page, up.depth + 1
        from knowledge_state_pages p join up on p.key = up.below
        where p.state = ${state} and up.depth < 50
      )
      select up.address as key, k.title from up join knowledge_pages k on k.id = up.page order by up.depth desc`)) as unknown as {
      rows: { key: string; title: string }[];
    };
    return rows.map(({ key, title }) => ({ key, title }));
  }
}

/** Both answers with who gave them, and a prepared state or the update that failed: for whoever maintains sources, nobody else. */
const maintenanceOf = (
  row: SourceRow,
  open: StateRow | undefined,
  failed: StateRow | undefined,
  { principal }: KnowledgeReader,
): KnowledgeMaintenance => ({
  basis:
    row.basis === null || row.basisText === null || row.basisAt === null
      ? null
      : {
          basis: row.basis,
          text: row.basisText,
          by: row.basisByName,
          at: row.basisAt.toISOString(),
        },
  aiAnswer: row.aiAt === null ? null : { by: row.aiByName, at: row.aiAt.toISOString() },
  open: open === undefined ? null : openStateOf(open, principal),
  failed:
    failed === undefined
      ? null
      : {
          id: failed.id,
          reason: failed.reason,
          at: (failed.endedAt ?? failed.changedAt).toISOString(),
        },
});

const summaryOf = ({ dictionary, columns, createdAt }: StateRow): DictionarySummary | null =>
  dictionary === null
    ? null
    : {
        columns,
        places: [...dictionary.places],
        placeCount: dictionary.placeCount,
        uploadedAt: createdAt.toISOString(),
      };

const present = (id: string) =>
  and(eq(knowledgeSources.id, id), isNull(knowledgeSources.deletedAt));

function cursorOf(text: string): { position: number; key: string } {
  const match = /^(\d{1,8})-([0-9a-f]{32})$/.exec(text);
  if (match === null) throw new ApiProblem("bad_request", "Not a place in the tree");
  return { position: Number(match[1]), key: match[2] as string };
}
