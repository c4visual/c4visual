import { type BpmnParseResult, flowGraph } from "@c4visual/bpmn";
import type { Process } from "@c4visual/model";
import { normalizedName, type ScoreFact, stableOrder } from "./score-matching.ts";
/** Only actual canonical parsed BPMN supplies gateway kinds and authored branch labels. */
export function bpmnFacts(
  process: Process,
  parsed: BpmnParseResult | undefined,
  ref: (key: string) => string,
) {
  const gatewayTypes: ScoreFact[] = [],
    branchLabels: ScoreFact[] = [];
  if (!parsed?.ok)
    return {
      gatewayTypes,
      branchLabels,
      state: { status: "not_run" as const, reason: parsed ? "parse_failed" : "not_supplied" },
    };
  const document = parsed.document;
  // The canonical analysis graph deliberately drops self-edges (ADR-0030). Inspect the actual
  // parsed flows before using it; absence of a graph edge cannot establish loop-free semantics.
  const rawSuccessors = new Map<string, string[]>();
  for (const edge of document.sequenceFlows) {
    const targets = rawSuccessors.get(edge.source) ?? [];
    targets.push(edge.target);
    rawSuccessors.set(edge.source, targets);
  }
  const rawReaches = (from: string, to: string) => {
    const queue = [from],
      seen = new Set<string>();
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      if (seen.has(id)) continue;
      seen.add(id);
      for (const next of rawSuccessors.get(id) ?? []) {
        if (next === to) return true;
        queue.push(next);
      }
    }
    return false;
  };
  const cycleEdges = document.sequenceFlows
    .filter((e) => e.source === e.target || rawReaches(e.target, e.source))
    .map(({ id, source, target }) => ({ id, source, target }))
    .sort((a, b) => stableOrder(a.id, b.id));
  if (cycleEdges.length)
    return {
      gatewayTypes,
      branchLabels,
      state: { status: "not_run" as const, reason: "unsupported_cycle", cycleEdges },
    };
  const flow = flowGraph(document);
  const reaches = (from: string, to: string) => {
    const queue = [from],
      seen = new Set<string>();
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      if (seen.has(id)) continue;
      seen.add(id);
      for (const next of flow.successors[id] ?? []) {
        if (next === to) return true;
        queue.push(next);
      }
    }
    return false;
  };
  const tasks = document.flowNodes.filter((n) => n.task);
  const taskIdentity = (id: string) => ref(`${process.key}/${id}`);
  const anchor = (id: string) => {
    const node = document.flowNodes.find((n) => n.id === id);
    if (!node) return ["missing_node"];
    if (node.task) return ["task", taskIdentity(id)];
    return [
      node.category,
      tasks
        .filter((t) => reaches(t.id, id))
        .map((t) => taskIdentity(t.id))
        .sort(stableOrder),
      tasks
        .filter((t) => reaches(id, t.id))
        .map((t) => taskIdentity(t.id))
        .sort(stableOrder),
    ];
  };
  for (const node of [...document.flowNodes].sort((a, b) => stableOrder(a.id, b.id))) {
    if (node.category !== "gateway") continue;
    gatewayTypes.push({
      id: `${process.key}/${node.id}`,
      signature: JSON.stringify([ref(process.key), anchor(node.id), node.type]),
    });
    const outgoing = document.sequenceFlows.filter((f) => f.source === node.id);
    if (outgoing.length < 2) continue;
    for (const f of outgoing)
      branchLabels.push({
        id: `${process.key}/${f.id}`,
        signature: JSON.stringify([
          ref(process.key),
          anchor(node.id),
          anchor(f.target),
          f.name === undefined ? null : normalizedName(f.name),
        ]),
      });
  }
  return { gatewayTypes, branchLabels, state: { status: "measured" as const } };
}
