import { and, eq, inArray, isNull, type SQL, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { Database } from "../db/client.ts";
import {
  knowledgePages,
  knowledgeStatePages,
  knowledgeStatePictures,
  pictures,
} from "../db/schema.ts";

// The pages of a file that was read stay until its successor is read to its end (#934). A name stands only once in a state, so the old pages are set aside
// meanwhile: with a mark before their key, their address and what they stand below. They stay rows of the state, so that everything that lets go of pages finds
// them: taking one out for good, a source that is deleted, the tidying. Nobody sees or counts them, and a state comes into use only while none is there.

/** No key and no address has a space. */
const MARK = "aside ";
const { key, address, parent, below } = knowledgeStatePages;

export const isSetAside = (name: string): boolean => name.startsWith(MARK);

/** The name a page has in its state once it is no longer set aside. */
export const withoutMark = (name: string): string =>
  isSetAside(name) ? name.slice(MARK.length) : name;

const aside = sql`starts_with(${key}, ${MARK})`;

/** Of a query on the pages of a state: those that count. */
export const notAside: SQL = sql`not ${aside}`;

const ofState = (state: string, file: string, also: SQL) =>
  and(
    eq(knowledgeStatePages.state, state),
    also,
    // As an array, worked out once: the statistics take a new state for one row.
    sql`${key} = any(array(
      select p.key from ${knowledgeStatePages} p join ${knowledgePages} k on k.id = p.page
      where p.state = ${state} and k.original ->> 'file' = ${file}))`,
  );

/** Sets the pages of a file aside, and answers the bytes of the pictures that only they show. */
export async function setAside(
  tx: Database,
  state: string,
  file: string,
): Promise<{ readonly pictureBytes: number }> {
  const marked = (column: AnyPgColumn) => sql`${MARK} || ${column}`;
  await tx
    .update(knowledgeStatePages)
    .set({
      ...{ key: marked(key), address: marked(address) },
      ...{ parent: marked(parent), below: marked(below) },
    })
    .where(ofState(state, file, notAside));
  const [shown] = await tx
    .select({ bytes: sql<number>`coalesce(sum(${pictures.bytes}), 0)`.mapWith(Number) })
    .from(pictures)
    .where(
      and(
        isNull(pictures.removedAt),
        inArray(
          pictures.hash,
          tx
            .select({ hash: knowledgeStatePictures.hash })
            .from(knowledgeStatePictures)
            .where(eq(knowledgeStatePictures.state, state)),
        ),
        sql`${pictures.hash} = any(array(
          select unnest(k.pictures) from ${knowledgeStatePages} p join ${knowledgePages} k on k.id = p.page
            where p.state = ${state} and starts_with(p.key, ${MARK})
          except select unnest(k.pictures) from ${knowledgeStatePages} p join ${knowledgePages} k on k.id = p.page
            where p.state = ${state} and not starts_with(p.key, ${MARK})))`,
      ),
    );
  return { pictureBytes: shown?.bytes ?? 0 };
}

/** The bytes of the texts that go with the pages that are set aside now: those that stand nowhere else, neither in another state nor in this one. Asked for each time, since a page may be taken out for good meanwhile (#1001). */
export async function textsSetAside(tx: Database, state: string): Promise<number> {
  const [texts] = await tx
    .select({ bytes: sql<number>`coalesce(sum(${knowledgePages.bytes}), 0)`.mapWith(Number) })
    .from(knowledgePages)
    .where(
      sql`${knowledgePages.id} = any(array(
        select p.page from ${knowledgeStatePages} p where p.state = ${state} and starts_with(p.key, ${MARK})
          and not exists (select 1 from ${knowledgeStatePages} o
            where o.page = p.page and (o.state <> ${state} or not starts_with(o.key, ${MARK})))))`,
    );
  return texts?.bytes ?? 0;
}

/** The pages that were set aside stand where they stood. Nothing else of their file may be there. */
export async function bringBack(tx: Database, state: string): Promise<void> {
  const bare = (column: AnyPgColumn) => sql`substr(${column}, ${sql.raw(String(MARK.length + 1))})`;
  await tx
    .update(knowledgeStatePages)
    .set({
      ...{ key: bare(key), address: bare(address) },
      ...{ parent: bare(parent), below: bare(below) },
    })
    .where(and(eq(knowledgeStatePages.state, state), aside));
}

/** Takes pages of a file out of a state and answers them: those that were set aside, or the others. */
export async function deletePlaces(
  tx: Database,
  state: string,
  file: string,
  which: "aside" | "others",
): Promise<number[]> {
  const gone = await tx
    .delete(knowledgeStatePages)
    .where(ofState(state, file, which === "aside" ? aside : notAside))
    .returning({ page: knowledgeStatePages.page });
  return gone.map(({ page }) => page);
}
