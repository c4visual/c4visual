import { and, eq, inArray, isNull, ne, notExists, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import {
  KNOWLEDGE_OPEN_STATUSES,
  knowledgePages,
  knowledgeSources,
  knowledgeStatePages,
  knowledgeStatePictures,
  knowledgeStates,
  knowledgeTotals,
  pictures,
  users,
} from "../db/schema.ts";

// Rows of knowledge sources that several of this folder read, lock and let go of.

export type SourceRow = typeof knowledgeSources.$inferSelect;
export type StateRow = typeof knowledgeStates.$inferSelect;

export interface LockedState {
  readonly id: string;
  readonly status: StateRow["status"];
  readonly isWiki: boolean;
}

/** The system a key belongs to: `element:erp.pps` → `element:erp`. */
export const rootOf = (element: string) => element.split(".")[0] as string;

/**
 * Whoever decides something about a source goes one after the other. Everybody locks in this order: the source, its system (`lockRoot`), its states by their
 * id, pages by theirs, the running totals. Not `for update`: each new page looks at the source's row for its foreign key and would wait for this,
 * while the decision waits for the state the batch holds.
 */
export async function lockSource(tx: Database, id: string): Promise<SourceRow | undefined> {
  const [source] = await tx
    .select()
    .from(knowledgeSources)
    .where(and(eq(knowledgeSources.id, id), isNull(knowledgeSources.deletedAt)))
    .for("no key update");
  return source;
}

/** Held to the end of the transaction: batches below one system beside each other, a page that is taken out for good alone. */
export async function lockRoot(
  tx: Database,
  root: string,
  how: "shared" | "exclusive",
): Promise<void> {
  const key = sql`hashtextextended(${`c4v:knowledge-removed ${root}`}, 0)`;
  await tx.execute(
    how === "shared"
      ? sql`select pg_advisory_xact_lock_shared(${key})`
      : sql`select pg_advisory_xact_lock(${key})`,
  );
}

export async function lockState(tx: Database, id: string): Promise<StateRow | undefined> {
  const [state] = await tx
    .select()
    .from(knowledgeStates)
    .where(eq(knowledgeStates.id, id))
    .for("update");
  return state;
}

/** Locks the states of one source, or of all below a system, that somebody may read or decide on, by their id. */
export async function lockStates(
  tx: Database,
  of: { readonly source: string } | { readonly root: string },
): Promise<LockedState[]> {
  return tx
    .select({
      id: knowledgeStates.id,
      status: knowledgeStates.status,
      isWiki: sql<boolean>`${knowledgeSources.kind} = 'wiki'`,
    })
    .from(knowledgeStates)
    .innerJoin(knowledgeSources, eq(knowledgeSources.id, knowledgeStates.source))
    .where(
      and(
        "source" in of
          ? eq(knowledgeSources.id, of.source)
          : and(
              isNull(knowledgeSources.deletedAt),
              sql`split_part(${knowledgeSources.element}, '.', 1) = ${of.root}`,
            ),
        ne(knowledgeStates.status, "gone"),
      ),
    )
    .orderBy(knowledgeStates.id)
    .for("update", { of: knowledgeStates });
}

export async function openState(
  db: Database,
  source: string,
  options: { readonly lock?: boolean } = {},
): Promise<StateRow | undefined> {
  const query = db
    .select()
    .from(knowledgeStates)
    .where(
      and(
        eq(knowledgeStates.source, source),
        inArray(knowledgeStates.status, [...KNOWLEDGE_OPEN_STATUSES]),
      ),
    );
  const [state] = await (options.lock ? query.for("update") : query);
  return state;
}

export async function nameOf(db: Database, userId: string): Promise<string | null> {
  const [user] = await db
    .select({ name: users.displayName })
    .from(users)
    .where(eq(users.id, userId));
  return user?.name ?? null;
}

/** Adds to the bytes of the texts of all sources and answers them. */
export async function addToTexts(tx: Database, bytes: number): Promise<number> {
  const [total] = await tx
    .insert(knowledgeTotals)
    .values({ textBytes: bytes })
    .onConflictDoUpdate({
      target: knowledgeTotals.id,
      set: { textBytes: sql`${knowledgeTotals.textBytes} + ${bytes}` },
    })
    .returning({ textBytes: knowledgeTotals.textBytes });
  return total?.textBytes ?? 0;
}

/**
 * Deletes those of `ids` that no state has any more, and their bytes from the total. The pages are locked first and looked at afterwards: of two who let go of
 * the same page at once, the second sees that nobody has it. Answers those bytes.
 */
export async function dropPages(tx: Database, ids: readonly number[]): Promise<number> {
  if (ids.length === 0) return 0;
  const mine = sql`${knowledgePages.id} = any(${sql.param([...ids])}::bigint[])`;
  // Not `for update`: a batch may just be bringing such a page along.
  await tx
    .select({ id: knowledgePages.id })
    .from(knowledgePages)
    .where(mine)
    .orderBy(knowledgePages.id)
    .for("no key update");
  const deleted = await tx
    .delete(knowledgePages)
    .where(
      and(
        mine,
        notExists(
          tx
            .select({ one: sql`1` })
            .from(knowledgeStatePages)
            .where(eq(knowledgeStatePages.page, knowledgePages.id)),
        ),
      ),
    )
    .returning({ bytes: knowledgePages.bytes });
  const bytes = deleted.reduce((sum, page) => sum + page.bytes, 0);
  if (bytes > 0) await addToTexts(tx, -bytes);
  return bytes;
}

/**
 * Lets a state forget the pictures none of its pages shows, and answers them with their bytes. In one pass over its pages, because a page may show
 * thousands of pictures and a source have hundreds of thousands of pages.
 */
export async function dropUnshown(
  tx: Database,
  state: string,
): Promise<{ readonly hashes: string[]; readonly bytes: number }> {
  const gone = await tx
    .delete(knowledgeStatePictures)
    .where(
      and(
        eq(knowledgeStatePictures.state, state),
        sql`${knowledgeStatePictures.hash} = any(array(
          select hash from knowledge_state_pictures where state = ${state}
          except
          select unnest(k.pictures) from knowledge_state_pages p
          join knowledge_pages k on k.id = p.page where p.state = ${state}))`,
      ),
    )
    .returning({ hash: knowledgeStatePictures.hash });
  const hashes = gone.map(({ hash }) => hash);
  if (hashes.length === 0) return { hashes, bytes: 0 };
  const [sum] = await tx
    .select({ bytes: sql<number>`coalesce(sum(${pictures.bytes}), 0)`.mapWith(Number) })
    .from(pictures)
    .where(
      and(sql`${pictures.hash} = any(${sql.param(hashes)}::text[])`, isNull(pictures.removedAt)),
    );
  return { hashes, bytes: sum?.bytes ?? 0 };
}
