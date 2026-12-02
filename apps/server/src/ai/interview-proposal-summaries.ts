/** Display hints for proposal rows, derived only from verified retained architecture evidence. */
import type { OperationSummary, ProcessDraftSummary } from "@c4visual/model";

/**
 * Keep semantic keys and the confirmed intent intact. The list response summaries may add bounded
 * display-only params for a new process/lane/performer absent from the list page's main model.
 * These are the retained initial proposal names, not a later refresh of files or session content.
 */
export function interviewProposalSummaries(
  summaries: readonly OperationSummary[],
  names: Readonly<Record<string, string>>,
  processes: readonly ProcessDraftSummary[],
): readonly OperationSummary[] {
  // Older carriers predate findings.names. A generated process's explicit addProcess id/name
  // is still hash-bound architecture evidence; match its exact retained process key.
  const processNames = new Map<string, string>();
  for (const summary of summaries) {
    const { id, name } = summary.params;
    if (summary.op !== "addProcess" || typeof id !== "string" || typeof name !== "string") continue;
    const key = `process:${id}`;
    if (processes.some((process) => process.process === key))
      processNames.set(key, name.slice(0, 200));
  }
  const nameOf = (key: unknown) =>
    typeof key !== "string"
      ? undefined
      : Object.hasOwn(names, key)
        ? names[key]?.slice(0, 200)
        : processNames.get(key);
  return summaries.map((summary) => {
    const { process, lane, performer } = summary.params;
    const processName = nameOf(process);
    const performerName = nameOf(performer);
    const laneName = processes
      .find((entry) => entry.process === process)
      ?.laneNames?.find((entry) => entry.id === lane)
      ?.name.slice(0, 200);
    return {
      ...summary,
      params: {
        ...summary.params,
        ...(processName ? { processName } : {}),
        ...(performerName ? { performerName } : {}),
        ...(laneName ? { laneName } : {}),
      },
    };
  });
}
