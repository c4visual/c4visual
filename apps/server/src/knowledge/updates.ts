import { type KnowledgeUpdateReason, outdatedFrom } from "@c4visual/api-contract";
import { compareStrings, type ElementKey } from "@c4visual/model";
import { and, desc, eq, inArray, isNull, or } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { knowledgeSources, knowledgeStates } from "../db/schema.ts";

/** A source an Expert has to look after (#663), with why, and since when it is so. */
export interface SourceToUpdate {
  readonly id: string;
  readonly name: string;
  readonly element: ElementKey;
  readonly why: KnowledgeUpdateReason;
  readonly since: Date;
}

/**
 * The sources whose update failed, whose new state waits for a decision, or whose last update is longer ago than they allow; each once, with what matters
 * most. What a person uploaded is left out: only that person can look into it, and it goes after a day. The time counts from the last update and not from the
 * edition, or an old manual that is still the newest would wait for ever; and a source whose original is no more is not updated any more.
 */
export async function sourcesToUpdate(db: Database, now: Date): Promise<readonly SourceToUpdate[]> {
  const rows = await db
    .select({
      id: knowledgeSources.id,
      name: knowledgeSources.name,
      element: knowledgeSources.element,
      ended: knowledgeSources.ended,
      months: knowledgeSources.outdatedMonths,
      status: knowledgeStates.status,
      changedAt: knowledgeStates.changedAt,
      endedAt: knowledgeStates.endedAt,
      usedAt: knowledgeStates.usedAt,
    })
    .from(knowledgeSources)
    .innerJoin(knowledgeStates, eq(knowledgeStates.source, knowledgeSources.id))
    .where(
      and(
        isNull(knowledgeSources.deletedAt),
        or(
          eq(knowledgeStates.id, knowledgeSources.liveState),
          and(
            inArray(knowledgeStates.status, ["failed", "complete", "stopped"]),
            eq(knowledgeStates.uploaded, false),
          ),
        ),
      ),
    )
    .orderBy(desc(knowledgeStates.changedAt), knowledgeStates.id);
  const found = new Map<string, SourceToUpdate>();
  for (const row of rows) {
    const { id, name, months, status } = row;
    const about = { id, name, element: row.element as ElementKey };
    const end = row.endedAt ?? row.changedAt;
    if (status === "failed") {
      if (!row.ended) found.set(id, { ...about, why: "failed", since: end });
    } else if (status !== "live") {
      if (found.get(id)?.why !== "failed") found.set(id, { ...about, why: "decide", since: end });
    } else {
      const since = row.usedAt ?? row.changedAt;
      if (!found.has(id) && !row.ended && now >= outdatedFrom(since, months))
        found.set(id, { ...about, why: "outdated", since });
    }
  }
  return [...found.values()].sort(
    (a, b) => compareStrings(a.name, b.name) || compareStrings(a.id, b.id),
  );
}
