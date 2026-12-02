/**
 * Per-browser preferences in `localStorage`. Access can throw (privacy modes, disabled storage),
 * so every call is guarded: a failed read is "not set", a failed write is ignored.
 */

/** Prefix of every key this app writes. */
export const STORAGE_PREFIX = "c4v.";

export function readPreference(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(STORAGE_PREFIX + key) ?? null;
  } catch {
    return null;
  }
}

export function writePreference(key: string, value: string): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_PREFIX + key, value);
  } catch {
    // Storage unavailable: the preference lasts for this page only.
  }
}

export function removePreference(key: string): void {
  try {
    globalThis.localStorage?.removeItem(STORAGE_PREFIX + key);
  } catch {
    // Storage unavailable: nothing was kept.
  }
}
