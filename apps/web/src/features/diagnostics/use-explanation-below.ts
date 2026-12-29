import { useSyncExternalStore } from "react";

/** Below this width the list of findings has no room beside an explanation of 372px. */
const EXPLANATION_BELOW_QUERY = "(max-width: 1179px)";

const query = () => globalThis.matchMedia?.(EXPLANATION_BELOW_QUERY);

function watch(listener: () => void): () => void {
  const list = query();
  list?.addEventListener("change", listener);
  return () => list?.removeEventListener("change", listener);
}

/** Whether an explanation stands below its row (a phone, a narrow window) and not beside the list. */
export function useExplanationBelow(): boolean {
  return useSyncExternalStore(
    watch,
    () => query()?.matches ?? false,
    () => false,
  );
}
