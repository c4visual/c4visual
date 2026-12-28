import {
  KNOWLEDGE_UPDATE_REASONS,
  type KnowledgeUpdateReason,
  outdatedFrom,
} from "@c4visual/api-contract";
import { compareStrings, type ElementKey } from "@c4visual/model";
import { and, desc, eq, inArray, isNotNull, isNull, notExists, or, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { knowledgeJobs, knowledgeSites, knowledgeSources, knowledgeStates } from "../db/schema.ts";

/** A source an Expert has to look after (#663), with why, and since when it is so. */
export interface SourceToUpdate {
  readonly id: string;
  readonly name: string;
  readonly element: ElementKey;
  readonly why: KnowledgeUpdateReason;
  readonly since: Date;
}

const DAY_MS = 24 * 60 * 60_000;
/** A finished update goes live by itself within a minute, or is held. Until then nobody has to decide anything. */
const SETTLES_MS = 10 * 60_000;

/**
 * The sources whose update failed or came to a stop, whose new state waits for a decision, whose due update cannot begin for a day, or whose last update is
 * longer ago than they allow; each once, with what matters most. What a person uploaded is left out: only that person can look into it, and it goes after a day. The
 * time counts from the last update and not from the edition, or an old manual that is still the newest would wait for ever; and a source whose original is no more is
 * not updated any more.
 */
export async function sourcesToUpdate(db: Database, now: Date): Promise<readonly SourceToUpdate[]> {
  const isRead = db
    .select({ one: sql`1` })
    .from(knowledgeJobs)
    .where(
      and(
        eq(knowledgeJobs.subject, knowledgeStates.id),
        inArray(knowledgeJobs.status, ["waiting", "running"]),
      ),
    );
  const rows = await db
    .select({
      id: knowledgeSources.id,
      name: knowledgeSources.name,
      element: knowledgeSources.element,
      ended: knowledgeSources.ended,
      months: knowledgeSources.outdatedMonths,
      dueAt: knowledgeSources.updateDueAt,
      haltedAt: knowledgeSources.updateHaltedAt,
      status: knowledgeStates.status,
      changedAt: knowledgeStates.changedAt,
      endedAt: knowledgeStates.endedAt,
      usedAt: knowledgeStates.usedAt,
      settles: sql<boolean>`${knowledgeSites.isUpdate} and ${knowledgeSites.heldFor} is null`,
    })
    .from(knowledgeSources)
    .innerJoin(knowledgeStates, eq(knowledgeStates.source, knowledgeSources.id))
    .leftJoin(knowledgeSites, eq(knowledgeSites.state, knowledgeStates.id))
    .where(
      and(
        isNull(knowledgeSources.deletedAt),
        or(
          eq(knowledgeStates.id, knowledgeSources.liveState),
          and(
            inArray(knowledgeStates.status, ["failed", "complete", "stopped"]),
            eq(knowledgeStates.uploaded, false),
          ),
          // The reading of a site that nobody goes on with.
          and(
            eq(knowledgeStates.status, "filling"),
            isNotNull(knowledgeSites.state),
            notExists(isRead),
          ),
        ),
      ),
    )
    .orderBy(desc(knowledgeStates.changedAt), knowledgeStates.id);
  const found = new Map<string, SourceToUpdate>();
  for (const row of rows) {
    const { id, name } = row;
    const reason = reasonOf(row, now);
    const known = found.get(id);
    if (reason === undefined || (known !== undefined && rank(known.why) <= rank(reason.why)))
      continue;
    found.set(id, { id, name, element: row.element as ElementKey, ...reason });
  }
  return [...found.values()].sort(
    (a, b) => compareStrings(a.name, b.name) || compareStrings(a.id, b.id),
  );
}

const rank = (why: KnowledgeUpdateReason) => KNOWLEDGE_UPDATE_REASONS.indexOf(why);

function reasonOf(
  row: {
    readonly status: (typeof knowledgeStates.$inferSelect)["status"];
    readonly ended: boolean;
    readonly months: number;
    readonly settles: boolean | null;
    readonly changedAt: Date;
    readonly dueAt: Date | null;
    readonly haltedAt: Date | null;
    readonly endedAt: Date | null;
    readonly usedAt: Date | null;
  },
  now: Date,
): Pick<SourceToUpdate, "why" | "since"> | undefined {
  const { status, ended, dueAt, changedAt } = row;
  const end = row.endedAt ?? changedAt;
  if (status === "failed") return ended ? undefined : { why: "failed", since: end };
  if (status === "filling") return { why: "halted", since: row.haltedAt ?? changedAt };
  if (status !== "live") {
    const isSettled = row.settles !== true || now.getTime() - end.getTime() > SETTLES_MS;
    return status === "stopped" || isSettled ? { why: "decide", since: end } : undefined;
  }
  if (ended) return undefined;
  if (row.haltedAt !== null) return { why: "halted", since: row.haltedAt };
  if (dueAt !== null && now.getTime() - dueAt.getTime() > DAY_MS)
    return { why: "due", since: dueAt };
  const since = row.usedAt ?? changedAt;
  return now >= outdatedFrom(since, row.months) ? { why: "outdated", since } : undefined;
}
