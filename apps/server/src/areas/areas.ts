import { AREAS, type Area } from "@c4visual/api-contract";
import type { Database } from "../db/client.ts";
import { areasOff } from "../db/schema.ts";

// The areas a company does not use (ADR-0055). Whoever asks here hides something from people; nothing is ever refused, deleted or left out of an answer
// of the API, git or MCP because of it.

/** What is switched off, in the order of `AREAS`; a name of a newer version has no effect. */
export async function readAreasOff(db: Pick<Database, "select">): Promise<Area[]> {
  const rows = await db.select({ area: areasOff.area }).from(areasOff);
  const off = new Set(rows.map(({ area }) => area));
  return AREAS.filter((area) => off.has(area));
}
