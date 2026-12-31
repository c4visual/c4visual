import {
  KNOWLEDGE_HOLDS,
  type KNOWLEDGE_RHYTHMS,
  type KnowledgeUpdates,
  type KnowledgeUpdateWait,
  knowledgeHostOf,
  outdatedFrom,
} from "@c4visual/api-contract";
import { and, asc, eq, inArray, isNotNull, isNull, lte, notExists, or } from "drizzle-orm";
import type { Principal, Transport } from "../auth/permissions.ts";
import type { Database } from "../db/client.ts";
import {
  knowledgeJobs,
  knowledgePages,
  knowledgeSites,
  knowledgeSources,
  knowledgeStatePages,
  knowledgeStates,
} from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import { type KnowledgeEntrance, licencesOf, type Preparer } from "../knowledge/entrance.ts";
import { lockSource, lockStates, openState, type SourceRow } from "../knowledge/rows.ts";
import type { RecordAudit } from "../write/audit.ts";
import type { KnowledgeSites, OnSiteRest, SiteReading } from "./sites.ts";

// Reading a site again (#663), by a click or by a schedule. What is due stays due until it has begun, so it runs once after whatever it waited for. A finished
// update goes live by itself or is held (`KnowledgeEntrance.settleUpdate`).

/** How often it looks for what is due, and for finished updates nobody has settled. */
export const KNOWLEDGE_UPDATES_INTERVAL_MS = 60_000;

/** For so long after its end an update may still be settled: `run` looks every minute. */
const SETTLING_MS = 5 * KNOWLEDGE_UPDATES_INTERVAL_MS;

const WEEK_MS = 7 * 24 * 60 * 60_000;

type Rhythm = (typeof KNOWLEDGE_RHYTHMS)[number];

const nextAfter = (now: Date, every: Rhythm) =>
  every === "weekly" ? new Date(now.getTime() + WEEK_MS) : outdatedFrom(now, 1);

export interface SiteUpdatesDeps {
  readonly db: Database;
  readonly sites: Pick<KnowledgeSites, "begin" | "lastReading">;
  readonly entrance: Pick<KnowledgeEntrance, "settleUpdate">;
  readonly hosts: readonly string[];
  readonly isConnected: () => Promise<boolean>;
  readonly recordAudit: RecordAudit;
  readonly log: { error(object: object, message: string): void };
  readonly now?: () => Date;
}

export class SiteUpdates {
  private readonly deps: SiteUpdatesDeps;
  private readonly db: Database;
  private readonly now: () => Date;

  constructor(deps: SiteUpdatesDeps) {
    this.deps = deps;
    this.db = deps.db;
    this.now = deps.now ?? (() => new Date());
  }

  /** @throws ApiProblem `not_found`, also for a source that is no wiki */
  async of(id: string): Promise<KnowledgeUpdates> {
    const source = await this.source(id);
    const last = await this.deps.sites.lastReading(id);
    const { updateEvery, updateDueAt } = source;
    const isDue = updateDueAt !== null && updateDueAt <= this.now();
    return {
      canUpdate: last !== null && !source.ended,
      byRevision: last?.mediaWiki?.way === "interface",
      every: updateEvery,
      dueAt: updateDueAt?.toISOString() ?? null,
      waitsFor: isDue && last !== null ? ((await this.waitsFor(id, last)) ?? "look") : null,
      haltedSince: source.updateHaltedAt?.toISOString() ?? null,
      ...(await this.heldOf(source)),
      picturesGone: await this.goneOf(source),
    };
  }

  /** What the update in use has left out, with the pages that are still there. */
  private async goneOf({ liveState }: SourceRow): Promise<KnowledgeUpdates["picturesGone"]> {
    if (liveState === null) return null;
    const [live] = await this.db
      .select({ report: knowledgeStates.report })
      .from(knowledgeStates)
      .where(eq(knowledgeStates.id, liveState));
    const { picturesGone = 0, picturesGoneFrom = [] } = live?.report ?? {};
    if (picturesGone === 0) return null;
    const rows = await this.db
      .select({
        ...{ key: knowledgeStatePages.key, address: knowledgeStatePages.address },
        title: knowledgePages.title,
      })
      .from(knowledgeStatePages)
      .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
      .where(
        and(
          eq(knowledgeStatePages.state, liveState),
          inArray(
            knowledgeStatePages.key,
            picturesGoneFrom.map(({ key }) => key),
          ),
        ),
      );
    const pages = new Map(rows.map((row) => [row.key, row]));
    const there = picturesGoneFrom.flatMap(({ key, original }) => {
      const page = pages.get(key);
      return page === undefined ? [] : [{ key: page.address, original, title: page.title }];
    });
    const left = picturesGone - (picturesGoneFrom.length - there.length);
    return left <= 0 ? null : { picturesGone: left, picturesGoneFrom: there };
  }

  /** @throws ApiProblem `not_found`; `conflict` when nothing was read from a site, or it is no more */
  async schedule(
    principal: Principal,
    transport: Transport,
    id: string,
    every: Rhythm | null,
  ): Promise<KnowledgeUpdates> {
    const source = await this.source(id);
    if (every !== null) await this.requireReading(source);
    if (source.updateEvery !== every)
      await this.db.transaction(async (tx) => {
        await tx
          .update(knowledgeSources)
          .set({
            updateEvery: every,
            updateDueAt: every === null ? null : nextAfter(this.now(), every),
            updateHaltedAt: null,
          })
          .where(eq(knowledgeSources.id, id));
        const actor = { userId: principal.userId, tokenId: principal.tokenId, transport };
        await this.audit(tx, source, "schedule", actor);
      });
    return this.of(id);
  }

  /** „Jetzt aktualisieren“. @throws ApiProblem as {@link schedule} and `KnowledgeSites.begin` */
  async start(
    principal: Principal,
    transport: Transport,
    id: string,
    all: boolean,
  ): Promise<KnowledgeUpdates> {
    const source = await this.source(id);
    const last = await this.requireReading(source);
    const actor = { userId: principal.userId, tokenId: principal.tokenId, transport };
    await this.begin(source, { kind: "person", userId: principal.userId }, last, all, actor);
    return this.of(id);
  }

  /** Hears that a reading has come to rest, also at a limit; `run` finds what this one misses. */
  readonly onRest: OnSiteRest = (state) => this.settle(state);

  /** Settles finished updates, then begins what is due, the longest due first. */
  async run(): Promise<void> {
    const finished = await this.db
      .select({ id: knowledgeStates.id })
      .from(knowledgeStates)
      .innerJoin(knowledgeSites, eq(knowledgeSites.state, knowledgeStates.id))
      .where(
        and(
          inArray(knowledgeStates.status, ["complete", "stopped"]),
          eq(knowledgeSites.isUpdate, true),
          isNull(knowledgeSites.heldFor),
        ),
      )
      .orderBy(knowledgeStates.id);
    for (const { id } of finished) await this.settle(id);
    const due = await this.db
      .select()
      .from(knowledgeSources)
      .where(
        and(
          isNull(knowledgeSources.deletedAt),
          eq(knowledgeSources.ended, false),
          isNotNull(knowledgeSources.updateEvery),
          lte(knowledgeSources.updateDueAt, this.now()),
        ),
      )
      .orderBy(asc(knowledgeSources.updateDueAt), asc(knowledgeSources.id));
    for (const source of due)
      try {
        await this.beginDue(source);
      } catch (error) {
        // One source must not hold up the others.
        this.deps.log.error({ err: error, source: source.id }, "knowledge: update not begun");
      }
  }

  // ----------------------------------------------------------------------------------------------------------------

  private async settle(state: string): Promise<void> {
    try {
      await this.deps.entrance.settleUpdate(state);
    } catch (error) {
      this.deps.log.error({ err: error, state }, "knowledge: finished update not settled");
    }
  }

  private async beginDue(source: SourceRow): Promise<void> {
    const last = await this.deps.sites.lastReading(source.id);
    // What is in use came in differently since: there is nothing to read again.
    if (last === null) return this.shift(this.db, source);
    if ((await this.waitsFor(source.id, last)) !== null) return;
    await this.leaveBehind(source.id);
    try {
      await this.begin(source, { kind: "schedule" }, last, false, null);
    } catch (error) {
      if (error instanceof NotDue) return;
      if (!(error instanceof ApiProblem)) throw error;
      // Somebody was faster since the look at what it waits for: next minute again. Anything else does not go away by asking every minute.
      if (WAITS_AGAIN.has(error.code)) return;
      await this.shift(this.db, source);
      throw error;
    }
  }

  private async begin(
    source: SourceRow,
    by: Preparer,
    last: SiteReading,
    all: boolean,
    actor: Parameters<RecordAudit>[0]["actor"],
  ): Promise<void> {
    const onlyChanged = !all && last.mediaWiki?.way === "interface";
    // Not known until this run has told it: the one of last time would look like an answer.
    const reading = { ...last, onlyChanged, licence: null };
    await this.deps.sites.begin(source.id, by, reading, async (tx, state) => {
      if (by.kind === "schedule") await this.requireDue(tx, source.id);
      else
        await tx
          .update(knowledgeSources)
          .set({ updateHaltedAt: null })
          .where(eq(knowledgeSources.id, source.id));
      await tx
        .update(knowledgeSites)
        .set({ isUpdate: true })
        .where(eq(knowledgeSites.state, state));
      await this.shift(tx, source);
      await this.audit(tx, source, "update-site", actor);
    });
  }

  /** The source is locked by now: somebody may have switched the schedule off since the look, or moved its day. */
  private async requireDue(tx: Database, id: string): Promise<void> {
    const [source] = await tx.select().from(knowledgeSources).where(eq(knowledgeSources.id, id));
    if (source?.updateDueAt == null || source.ended || source.updateDueAt > this.now())
      throw new NotDue();
  }

  /** The next day of the schedule counts from now, whoever began this one: missed ones are not made up for. */
  private async shift(tx: Database, { id, updateEvery }: SourceRow): Promise<void> {
    if (updateEvery === null) return;
    await tx
      .update(knowledgeSources)
      .set({ updateDueAt: nextAfter(this.now(), updateEvery) })
      .where(and(eq(knowledgeSources.id, id), eq(knowledgeSources.updateEvery, updateEvery)));
  }

  private async waitsFor(id: string, { start }: SiteReading): Promise<KnowledgeUpdateWait | null> {
    const host = URL.canParse(start) ? knowledgeHostOf(new URL(start)) : undefined;
    if (host === undefined || !this.deps.hosts.includes(host)) return "host";
    if (!(await this.deps.isConnected())) return "container";
    const open = await openState(this.db, id);
    if (open !== undefined && (await halted(this.db, id)) !== open.id) return "state";
    const reading = await this.db.$count(
      knowledgeJobs,
      and(eq(knowledgeJobs.kind, "site"), inArray(knowledgeJobs.status, ["waiting", "running"])),
    );
    return reading > 0 ? "busy" : null;
  }

  /**
   * One bad night must not end the schedule for ever: what the last run left goes, and all begins anew. That it came to nothing stays with the source, so
   * that „Zu erledigen“ tells it until somebody acts or an update succeeds.
   */
  private async leaveBehind(id: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const source = await lockSource(tx, id);
      if (source === undefined) return;
      const states = await lockStates(tx, { source: id });
      const left = await halted(tx, id);
      if (left !== undefined)
        await tx
          .update(knowledgeStates)
          .set({ status: "gone" })
          .where(eq(knowledgeStates.id, left));
      const at = [left, states.find(({ status }) => status === "failed")?.id].filter(
        (one) => one !== undefined,
      );
      if (at.length === 0 || source.updateHaltedAt !== null) return;
      const [state] = await tx
        .select({ at: knowledgeStates.changedAt })
        .from(knowledgeStates)
        .where(inArray(knowledgeStates.id, at));
      await tx
        .update(knowledgeSources)
        .set({ updateHaltedAt: state?.at ?? this.now() })
        .where(eq(knowledgeSources.id, id));
    });
  }

  /** The prepared state, and what a person has to know before it is used. */
  private async heldOf({
    id,
    liveState,
  }: SourceRow): Promise<Pick<KnowledgeUpdates, "open" | "settling" | "held">> {
    const open = await openState(this.db, id);
    if (open === undefined) return { open: null, held: null };
    const [site] = await this.db
      .select()
      .from(knowledgeSites)
      .where(eq(knowledgeSites.state, open.id));
    if (site === undefined) return { open: open.id, settling: false, held: null };
    // While it is read the site may still name its licence, whoever began it: an answer from then is never the last word.
    if (open.status === "filling") return { open: open.id, settling: true, held: null };
    // What cannot be settled for whatever reason does not bar a person for ever.
    const isRecent = (open.endedAt?.getTime() ?? Infinity) > this.now().getTime() - SETTLING_MS;
    // Until then not all reasons are known, so none is told.
    if (site.heldFor === null && site.isUpdate && liveState !== null && isRecent)
      return { open: open.id, settling: true, held: null };
    const licences = await licencesOf(this.db, open.id, liveState);
    const isOther = licences?.isOther === true;
    if (site.heldFor === null && !isOther) return { open: open.id, settling: false, held: null };
    return {
      open: open.id,
      settling: false,
      held: {
        isUpdate: site.isUpdate,
        // What was written down says why an update waits; whether the basis is asked for, the server decides anew when the state is used, and the page has to do the same.
        for: KNOWLEDGE_HOLDS.filter((why) =>
          why === "licence" ? isOther : site.heldFor?.includes(why),
        ),
        licenceBefore: licences?.before ?? null,
        licenceNow: site.licence,
      },
    };
  }

  private async requireReading(source: SourceRow): Promise<SiteReading> {
    const last = await this.deps.sites.lastReading(source.id);
    if (last === null || source.ended)
      throw new ApiProblem("conflict", "What is in use cannot be read again from its site");
    return last;
  }

  private async source(id: string): Promise<SourceRow> {
    const [source] = await this.db
      .select()
      .from(knowledgeSources)
      .where(
        and(
          ...[eq(knowledgeSources.id, id), eq(knowledgeSources.kind, "wiki")],
          isNull(knowledgeSources.deletedAt),
        ),
      );
    if (source === undefined) throw new ApiProblem("not_found", "No such wiki");
    return source;
  }

  private audit(
    tx: Database,
    { id, element, name }: SourceRow,
    action: "schedule" | "update-site",
    actor: Parameters<RecordAudit>[0]["actor"],
  ): Promise<void> {
    return this.deps.recordAudit(
      { type: "knowledge-source", actor, action, source: id, element, name },
      tx,
    );
  }
}

/** The open state of a source, when it is an update of the schedule that came to a stop and that no person has stopped or let go on. */
async function halted(db: Database, source: string): Promise<string | undefined> {
  const [row] = await db
    .select({ id: knowledgeStates.id })
    .from(knowledgeStates)
    .innerJoin(knowledgeSites, eq(knowledgeSites.state, knowledgeStates.id))
    .where(
      and(
        ...[eq(knowledgeStates.source, source), eq(knowledgeStates.status, "filling")],
        ...[eq(knowledgeStates.preparedKind, "schedule"), eq(knowledgeSites.isUpdate, true)],
        eq(knowledgeSites.byPerson, false),
        notExists(
          db
            .select({ one: knowledgeJobs.id })
            .from(knowledgeJobs)
            .where(
              and(
                eq(knowledgeJobs.subject, knowledgeStates.id),
                or(
                  inArray(knowledgeJobs.status, ["waiting", "running"]),
                  isNotNull(knowledgeJobs.createdBy),
                ),
              ),
            ),
        ),
      ),
    );
  return row?.id;
}

/** Undoes a start of the schedule that is not due any more. */
class NotDue extends Error {}

const WAITS_AGAIN: ReadonlySet<string> = new Set([
  "knowledge_state_open",
  "knowledge_no_container",
  "knowledge_host_not_allowed",
  "knowledge_site_busy",
]);
