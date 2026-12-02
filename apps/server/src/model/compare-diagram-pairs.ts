import type { CompareDiagramChange } from "@c4visual/api-contract";
import {
  type BpmnDiff,
  type BpmnDocument,
  type BpmnParseResult,
  diffBpmn,
  parseBpmn,
} from "@c4visual/bpmn";
import { compareElementKeys, isSafeRelativePath } from "@c4visual/model";
import type { CompareDiagramPair } from "./compare-diagrams.ts";

const EMPTY: BpmnDocument = {
  processes: [],
  participants: [],
  lanes: [],
  flowNodes: [],
  sequenceFlows: [],
  messageFlows: [],
};
function structural(change: BpmnDiff): boolean {
  return Object.values(change).some((group) =>
    Object.values(group).some((entries) => Array.isArray(entries) && entries.length > 0),
  );
}
/** Parsed BPMN collections are sets here; DI bounds and incidental XML/property order do not count. */
function canonicalNonDi(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalNonDi).sort().join(",")}]`;
  if (value !== null && typeof value === "object") {
    const fields = Object.entries(value).filter(
      ([key, item]) => key !== "bounds" && item !== undefined,
    );
    fields.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${fields.map(([key, item]) => `${JSON.stringify(key)}:${canonicalNonDi(item)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}
/** Worker-only: one bounded task parses only the selected immutable XML pairs, without compiling. */
export async function compareDiagramPairs(
  pairs: readonly CompareDiagramPair[],
): Promise<CompareDiagramChange[]> {
  const parsed = new Map<string, Promise<BpmnParseResult>>();
  const parse = (xml: string) => {
    let result = parsed.get(xml);
    if (result === undefined) {
      result = parseBpmn(xml);
      parsed.set(xml, result);
    }
    return result;
  };
  const result: CompareDiagramChange[] = [];
  const canonical = new WeakMap<BpmnDocument, string>();
  const shape = (document: BpmnDocument) => {
    let value = canonical.get(document);
    if (value === undefined) {
      value = canonicalNonDi(document);
      canonical.set(document, value);
    }
    return value;
  };
  for (const pair of pairs) {
    const { process, beforePath, bpmnFile, before: from, after: to } = pair;
    const [old, next] = await Promise.all([
      from === undefined ? undefined : parse(from),
      to === undefined ? undefined : parse(to),
    ]);
    const safeBefore = from !== undefined && isSafeRelativePath(beforePath);
    const common = {
      process,
      ...(safeBefore && beforePath !== bpmnFile ? { beforeBpmnFile: beforePath } : {}),
    };
    if (
      !isSafeRelativePath(bpmnFile) ||
      (from !== undefined && !safeBefore) ||
      next?.ok !== true ||
      (from !== undefined && old?.ok !== true)
    ) {
      result.push({
        ...common,
        ...(isSafeRelativePath(bpmnFile) ? { bpmnFile: bpmnFile } : {}),
        file: to === undefined ? "deleted" : from === undefined ? "added" : "modified",
        comparison: "unavailable",
      });
      continue;
    }
    const beforeDocument = old?.ok ? old.document : EMPTY;
    if (!structural(diffBpmn(beforeDocument, next.document))) {
      if (shape(beforeDocument) !== shape(next.document)) {
        // The existing diff cannot describe this parsed non-DI change. No fabricated marks/zero.
        result.push({
          ...common,
          bpmnFile: bpmnFile,
          file: from === undefined ? "added" : "modified",
          comparison: "unavailable",
        });
      }
      continue;
    }
    result.push({
      ...common,
      bpmnFile: bpmnFile,
      file: from === undefined ? "added" : "modified",
      comparison: "available",
    });
  }
  return result.sort((a, b) =>
    (a.bpmnFile ?? "") < (b.bpmnFile ?? "")
      ? -1
      : (a.bpmnFile ?? "") > (b.bpmnFile ?? "")
        ? 1
        : compareElementKeys(a.process, b.process),
  );
}
