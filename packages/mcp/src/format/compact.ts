import { isProvenance } from "@c4visual/model";

/**
 * A JSON copy of model data without what costs tokens but says nothing: `provenance` (tools
 * report the declaration once, as `source`; a property named so is data and stays, #441), empty
 * lists, empty objects and `false` flags. The server instructions tell clients that absent lists
 * are empty and absent flags are false.
 */
export function compact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(compact);
  if (typeof value !== "object" || value === null) return value;
  const result: Record<string, unknown> = {};
  for (const [name, item] of Object.entries(value)) {
    if (isProvenance(name, item) || item === undefined || item === false) continue;
    const compacted = compact(item);
    if (Array.isArray(compacted) && compacted.length === 0) continue;
    if (isEmptyObject(compacted)) continue;
    result[name] = compacted;
  }
  return result;
}

function isEmptyObject(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.keys(value).length === 0
  );
}
