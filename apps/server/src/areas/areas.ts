import {
  AREAS,
  type Area,
  type AreaState,
  type AreasResponse,
  SWITCHABLE_AREAS,
} from "@c4visual/api-contract";
import { type ElementKind, elementsOfKind, instructionWarningsOf } from "@c4visual/model";
import { count, eq, isNull, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { areasOff, elementComments, knowledgeSources, knowledgeStates } from "../db/schema.ts";
import type { CompiledRef } from "../model/model-service.ts";

// The areas a company does not use (ADR-0055). Whoever asks here hides something from people; nothing is ever refused, deleted or left out of an answer
// of the API, git or MCP because of it.

/** What is switched off, in the order of `AREAS`; a name of a newer version has no effect. */
export async function readAreasOff(db: Pick<Database, "select">): Promise<Area[]> {
  const rows = await db.select({ area: areasOff.area }).from(areasOff);
  const off = new Set(rows.map(({ area }) => area));
  return AREAS.filter((area) => off.has(area));
}

/** Answers whether it was a change: the same click of two admins is one. */
export async function switchArea(db: Database, area: Area, on: boolean): Promise<boolean> {
  const changed = on
    ? await db.delete(areasOff).where(eq(areasOff.area, area)).returning()
    : await db.insert(areasOff).values({ area }).onConflictDoNothing().returning();
  return changed.length > 0;
}

/** The areas with a switch, each with what there is of it. `main`: `null` where there is none; its numbers are unknown when it cannot be read. */
export async function areaStates(
  db: Database,
  compiledMain: () => Promise<CompiledRef | null>,
  areas: readonly Area[] = SWITCHABLE_AREAS,
): Promise<AreasResponse> {
  const rows = await db.select().from(areasOff);
  const since = new Map(rows.map(({ area, since }) => [area, since.toISOString()]));
  let main: CompiledRef | null = null;
  let isReadable = true;
  try {
    main = await compiledMain();
  } catch {
    isReadable = false;
  }
  const ofKinds = (kinds: Readonly<Partial<Record<string, ElementKind>>>) =>
    main === null
      ? null
      : Object.fromEntries(
          Object.entries(kinds).map(([name, kind]) => [
            name,
            elementsOfKind(main.result.model, kind as ElementKind).length,
          ]),
        );
  const counts: Record<Area, () => Promise<AreaState["counts"]> | AreaState["counts"]> = {
    valueStreams: () => ofKinds({ valueStreams: "valueStream", stages: "stage" }),
    kpis: () => ofKinds({ measures: "measure", reports: "report" }),
    capabilities: () => ofKinds({ capabilities: "capability" }),
    processComments: async () => {
      const [found] = await db
        .select({
          comments: count(),
          openComments: count(sql`case when ${elementComments.state} = 'open' then 1 end`),
        })
        .from(elementComments)
        .where(isNull(elementComments.deletedAt));
      return found ?? null;
    },
    knowledge: async () => {
      const [found] = await db
        .select({
          sources: count(),
          pages: sql<string>`coalesce(sum(${knowledgeStates.pages}) filter (where ${knowledgeSources.kind} <> 'dictionary'), 0)`,
        })
        .from(knowledgeSources)
        .leftJoin(knowledgeStates, eq(knowledgeStates.id, knowledgeSources.liveState))
        .where(isNull(knowledgeSources.deletedAt));
      return found === undefined ? null : { sources: found.sources, pages: Number(found.pages) };
    },
  };
  const states: AreaState[] = [];
  for (const area of areas) {
    const offSince = since.get(area) ?? null;
    states.push({ area, on: offSince === null, offSince, counts: await counts[area]() });
  }
  return {
    areas: states,
    instructionWarnings: isReadable ? instructionWarningsOf(main?.result.model ?? {}) : null,
  };
}
