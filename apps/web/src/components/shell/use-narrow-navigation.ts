import { useSyncExternalStore } from "react";

/** The wide sidebar and content wrap below 220 + 560px; use the approved sheet instead. */
export const NARROW_NAVIGATION_QUERY = "(max-width: 779px)";

function narrow(): boolean {
  return globalThis.matchMedia?.(NARROW_NAVIGATION_QUERY).matches ?? false;
}

function watch(listener: () => void): () => void {
  const query = globalThis.matchMedia?.(NARROW_NAVIGATION_QUERY);
  if (query === undefined) return () => {};
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}

/** A live breakpoint, with the existing desktop layout on the server or without matchMedia. */
export function useNarrowNavigation(): boolean {
  return useSyncExternalStore(watch, narrow, () => false);
}
