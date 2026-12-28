import {
  and,
  eq,
  exists,
  inArray,
  isNotNull,
  lt,
  ne,
  not,
  notExists,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import type { Database } from "../db/client.ts";
import {
  KNOWLEDGE_OPEN_STATUSES,
  knowledgePages,
  knowledgeSources,
  knowledgeStatePages,
  knowledgeStatePictures,
  knowledgeStates,
  knowledgeStateTables,
  knowledgeTables,
  knowledgeTotals,
  pictures,
} from "../db/schema.ts";
import type { PictureService, PictureUses } from "../pictures/service.ts";
import { dropTerms } from "./dictionary.ts";
import { dropPages } from "./rows.ts";

// What is left of knowledge sources that nobody reads any more (ADR-0053 §8). A state is `gone` in the step that replaces, refuses or deletes it;
// its rows go here, in small transactions. The work is found by status, so a restart goes on where it stopped.

const HOUR_MS = 60 * 60_000;

/** How often it looks for work. */
export const KNOWLEDGE_TIDY_INTERVAL_MS = 60_000;

const UPLOADED_MS = 24 * HOUR_MS;
const ORPHANED_MS = 10 * 60_000;
const UNDECIDED_MS = 30 * 24 * HOUR_MS;

/** Rows of one transaction. */
const BATCH = 1000;

export interface KnowledgeTidyDeps {
  readonly db: Database;
  readonly pictures: Pick<PictureService, "drop">;
  /** States a waiting or running job still fills: never too old. */
  readonly held?: () => Promise<ReadonlySet<string>>;
  /** Between two batches, so that people's requests get their turn. */
  readonly rest?: () => Promise<void>;
  readonly now?: () => Date;
}

/** The pictures of every state that is not on its way out, as a {@link PictureUses}. */
export const knowledgePictureUses: PictureUses = async (db, hashes) => {
  const uses = new Map<string, string[]>();
  for (let at = 0; at < hashes.length; at += BATCH) {
    const rows = await db
      .selectDistinct({ hash: knowledgeStatePictures.hash, source: knowledgeSources.name })
      .from(knowledgeStatePictures)
      .innerJoin(knowledgeStates, eq(knowledgeStates.id, knowledgeStatePictures.state))
      .innerJoin(knowledgeSources, eq(knowledgeSources.id, knowledgeStates.source))
      .where(
        and(
          inArray(knowledgeStatePictures.hash, hashes.slice(at, at + BATCH)),
          ne(knowledgeStates.status, "gone"),
        ),
      );
    for (const { hash, source } of rows) uses.set(hash, [...(uses.get(hash) ?? []), source].sort());
  }
  return uses;
};

export class KnowledgeTidy {
  private readonly deps: KnowledgeTidyDeps;
  private readonly db: Database;
  private stopped = false;
  /** When it last looked for pictures no state names. */
  private straysAt = 0;

  constructor(deps: KnowledgeTidyDeps) {
    this.deps = deps;
    this.db = deps.db;
  }

  /** Ends with the batch under way; the next start goes on. */
  stop(): void {
    this.stopped = true;
  }

  /** Lets go of what nobody decided on in time, and deletes what is gone until nothing is left. Answers the deleted states. */
  async run(): Promise<number> {
    await this.expire();
    let deleted = 0;
    for (;;) {
      const [state] = await this.db
        .select({ id: knowledgeStates.id })
        .from(knowledgeStates)
        .where(eq(knowledgeStates.status, "gone"))
        .orderBy(knowledgeStates.id)
        .limit(1);
      if (state === undefined || this.stopped) break;
      if (await this.empty(state.id)) deleted++;
    }
    // Of an attempt that failed only what it says about itself stays, until the next one: nobody may read the rest.
    for (;;) {
      const [state] = await this.db
        .select({ id: knowledgeStates.id })
        .from(knowledgeStates)
        .where(and(eq(knowledgeStates.status, "failed"), or(...this.holds())))
        .limit(1);
      if (state === undefined || this.stopped) break;
      await this.letGo(state.id);
    }
    if (!this.stopped) await this.sources();
    if (!this.stopped) await this.strayPictures();
    return deleted;
  }

  /** Adds the texts up anew: the running total is right after it, whatever happened to it. */
  async recountTexts(): Promise<void> {
    await this.db.transaction(async (tx) => {
      // The row first: whoever is adding pages right now puts theirs on top afterwards.
      const [known] = await tx.select().from(knowledgeTotals).for("update");
      const [found] = await tx
        .select({ bytes: sql<number>`coalesce(sum(${knowledgePages.bytes}), 0)`.mapWith(Number) })
        .from(knowledgePages);
      const textBytes = found?.bytes ?? 0;
      // An install without a source keeps an empty table.
      if (known === undefined && textBytes === 0) return;
      await tx
        .insert(knowledgeTotals)
        .values({ textBytes })
        .onConflictDoUpdate({ target: knowledgeTotals.id, set: { textBytes } });
    });
  }

  private async expire(): Promise<void> {
    const now = (this.deps.now?.() ?? new Date()).getTime();
    const held = [...((await this.deps.held?.()) ?? [])];
    const isHeld =
      held.length === 0 ? undefined : sql`${knowledgeStates.id} = any(${sql.param(held)}::uuid[])`;
    // A list whose job never came to be, because the server stopped in between: it must not bar the next one for a day. Only of a
    // dictionary, which has exactly one job: files come in one after the other, and between them a person works on the state.
    await this.db
      .update(knowledgeStates)
      .set({ status: "failed", reason: "reader", endedAt: new Date(now) })
      .where(
        and(
          eq(knowledgeStates.status, "filling"),
          isNotNull(knowledgeStates.dictionary),
          lt(knowledgeStates.changedAt, new Date(now - ORPHANED_MS)),
          isHeld && not(isHeld),
        ),
      );
    await this.db.transaction(async (tx) => {
      const old = await tx
        .select({ id: knowledgeStates.id })
        .from(knowledgeStates)
        .where(
          and(
            or(
              and(
                inArray(knowledgeStates.status, [...KNOWLEDGE_OPEN_STATUSES]),
                eq(knowledgeStates.uploaded, true),
                lt(knowledgeStates.changedAt, new Date(now - UPLOADED_MS)),
              ),
              and(
                inArray(knowledgeStates.status, ["complete", "stopped", "failed"]),
                lt(knowledgeStates.endedAt, new Date(now - UNDECIDED_MS)),
              ),
            ),
            isHeld && not(isHeld),
          ),
        )
        // By their id, as everybody who locks more than one.
        .orderBy(knowledgeStates.id)
        .for("update");
      if (old.length === 0) return;
      await tx
        .update(knowledgeStates)
        .set({ status: "gone" })
        .where(
          inArray(
            knowledgeStates.id,
            old.map(({ id }) => id),
          ),
        );
    });
  }

  /** Whether a state has a page, a table or a picture. */
  private holds(): SQL[] {
    return [knowledgeStatePages, knowledgeStateTables, knowledgeStatePictures].map((rows) =>
      exists(this.db.select({ one: sql`1` }).from(rows).where(eq(rows.state, knowledgeStates.id))),
    );
  }

  /** Deletes a state with its rows; `false` when it was stopped before the end. */
  private async empty(state: string): Promise<boolean> {
    if (!(await this.letGo(state))) return false;
    await this.db.delete(knowledgeStates).where(eq(knowledgeStates.id, state));
    return true;
  }

  /** Deletes the rows of a state; `false` when it was stopped before the end. */
  private async letGo(state: string): Promise<boolean> {
    let hadTables = false;
    for (;;) {
      if (this.stopped) return false;
      const rows = await this.db.transaction(async (tx) => {
        const gone = await tx
          .delete(knowledgeStatePages)
          .where(
            and(
              eq(knowledgeStatePages.state, state),
              // Worked out once, as an array: as a subquery it is read again for each row while the statistics take the state for one.
              sql`${knowledgeStatePages.key} = any(array(${tx
                .select({ key: knowledgeStatePages.key })
                .from(knowledgeStatePages)
                .where(eq(knowledgeStatePages.state, state))
                .limit(BATCH)}))`,
            ),
          )
          .returning({ page: knowledgeStatePages.page });
        if (gone.length === 0) return 0;
        await dropPages(
          tx,
          gone.map(({ page }) => page),
        );
        return gone.length;
      });
      if (rows === 0) break;
      await this.deps.rest?.();
    }
    for (;;) {
      if (this.stopped) return false;
      const rows = await this.db.transaction(async (tx) => {
        const gone = await tx
          .delete(knowledgeStateTables)
          .where(
            and(
              eq(knowledgeStateTables.state, state),
              sql`${knowledgeStateTables.key} = any(array(${tx
                .select({ key: knowledgeStateTables.key })
                .from(knowledgeStateTables)
                .where(eq(knowledgeStateTables.state, state))
                .limit(BATCH)}))`,
            ),
          )
          .returning({ table: knowledgeStateTables.table });
        if (gone.length > 0)
          await tx.delete(knowledgeTables).where(
            and(
              inArray(
                knowledgeTables.id,
                gone.map(({ table }) => table),
              ),
              notExists(
                tx
                  .select({ one: sql`1` })
                  .from(knowledgeStateTables)
                  .where(eq(knowledgeStateTables.table, knowledgeTables.id)),
              ),
            ),
          );
        return gone.length;
      });
      if (rows === 0) break;
      hadTables = true;
      await this.deps.rest?.();
    }
    if (hadTables) {
      const [of] = await this.db
        .select({ source: knowledgeStates.source })
        .from(knowledgeStates)
        .where(eq(knowledgeStates.id, state));
      if (of !== undefined) await dropTerms(this.db, of.source);
    }
    for (;;) {
      if (this.stopped) return false;
      const rows = await this.db
        .select({ hash: knowledgeStatePictures.hash })
        .from(knowledgeStatePictures)
        .where(eq(knowledgeStatePictures.state, state))
        .limit(BATCH);
      if (rows.length === 0) break;
      const hashes = rows.map(({ hash }) => hash);
      // First the pictures, then what names them: after a stop in between they are found once more.
      await this.deps.pictures.drop(hashes, "knowledge");
      await this.db
        .delete(knowledgeStatePictures)
        .where(
          and(
            eq(knowledgeStatePictures.state, state),
            inArray(knowledgeStatePictures.hash, hashes),
          ),
        );
      await this.deps.rest?.();
    }
    return true;
  }

  /** Pictures no state names: a stop came between a page that was taken out and them. */
  private async strayPictures(): Promise<void> {
    const now = (this.deps.now?.() ?? new Date()).getTime();
    if (now - this.straysAt < HOUR_MS) return;
    this.straysAt = now;
    const rows = await this.db
      .select({ hash: pictures.hash })
      .from(pictures)
      .where(
        and(
          eq(pictures.purpose, "knowledge"),
          eq(pictures.refused, false),
          notExists(
            this.db
              .select({ one: sql`1` })
              .from(knowledgeStatePictures)
              .where(eq(knowledgeStatePictures.hash, pictures.hash)),
          ),
        ),
      )
      .limit(BATCH);
    await this.deps.pictures.drop(
      rows.map(({ hash }) => hash),
      "knowledge",
    );
  }

  private async sources(): Promise<void> {
    await this.db
      .delete(knowledgeSources)
      .where(
        and(
          isNotNull(knowledgeSources.deletedAt),
          notExists(
            this.db
              .select({ one: sql`1` })
              .from(knowledgeStates)
              .where(eq(knowledgeStates.source, knowledgeSources.id)),
          ),
        ),
      );
  }
}
