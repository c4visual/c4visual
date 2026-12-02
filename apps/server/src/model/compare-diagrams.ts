import type { CompareDiagramChange } from "@c4visual/api-contract";
import { elementsOfKind, type Process, type ProcessKey, type RenamedKeys } from "@c4visual/model";
import type { CompiledFiles } from "./model-service.ts";

/** Only selected changed diagram bytes and their immutable process/path metadata cross the worker boundary. */
export interface CompareDiagramPair {
  readonly process: ProcessKey;
  readonly beforePath: string;
  readonly bpmnFile: string;
  readonly before: string | undefined;
  readonly after: string | undefined;
}
export type CompareDiagramsFunction = (
  pairs: readonly CompareDiagramPair[],
) => Promise<CompareDiagramChange[]>;

/** Request-thread lookup only: no parser, full workspace clone, extra Git read or compile. */
export function collectDiagramPairs(
  before: CompiledFiles,
  after: CompiledFiles,
  renamedKeys: RenamedKeys,
): CompareDiagramPair[] {
  const oldKeys = new Map(Object.entries(renamedKeys).map(([old, next]) => [next, old]));
  const previousProcesses = new Map<string, Process>(
    elementsOfKind(before.result.model, "process").map((process) => [process.key, process]),
  );
  const pairs: CompareDiagramPair[] = [];
  for (const process of Object.values(after.result.model.elements)) {
    if (process?.kind !== "process" || process.bpmnFile === undefined) continue;
    const previous = previousProcesses.get(oldKeys.get(process.key) ?? process.key);
    const beforePath = previous?.bpmnFile ?? process.bpmnFile;
    const from = before.files.get(beforePath);
    const to = after.files.get(process.bpmnFile);
    if (from === to) continue;
    pairs.push({
      process: process.key,
      beforePath,
      bpmnFile: process.bpmnFile,
      before: from,
      after: to,
    });
  }
  return pairs;
}
