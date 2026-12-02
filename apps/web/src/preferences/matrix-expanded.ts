import type { DataKey } from "@c4visual/model";
import { readPreference, writePreference } from "./storage";

/**
 * The objects a user expanded in the Datenhoheitsmatrix: a presentation preference
 * per user, never part of the address, as the matrices' rows (`matrix-rows.ts`): this browser's
 * `localStorage` keyed by user id (`c4v.matrixExpanded.dataOwnership.<user>`, a JSON list of data
 * keys); every access is guarded (`storage.ts`), so a failed or malformed read is "none expanded".
 */
function storageKey(userId: string): string {
  return `matrixExpanded.dataOwnership.${userId}`;
}

export function loadExpandedObjects(userId: string): readonly DataKey[] {
  const stored = readPreference(storageKey(userId));
  if (stored === null) return [];
  try {
    const parsed: unknown = JSON.parse(stored);
    return Array.isArray(parsed)
      ? parsed.filter((key): key is DataKey => typeof key === "string" && key.startsWith("data:"))
      : [];
  } catch {
    return [];
  }
}

export function saveExpandedObjects(userId: string, objects: readonly DataKey[]): void {
  writePreference(storageKey(userId), JSON.stringify([...objects].sort()));
}
