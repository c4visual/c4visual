import { compareIds } from "./compare";
import type { BpmnFlowNode } from "./types";

/**
 * The edges of the link events (off-page connectors, spec §13 Reachability): from every
 * throwing link event to every catching link event of the same link name in the same process or
 * sub-process, as `[throw id, catch id]` pairs sorted by throw id, then catch id. BPMN pairs
 * link events by name inside one process level, so links never cross a pool or a sub-process
 * border. Several throwing events may share one catching event; a name with several catching
 * events (not valid BPMN) leads to each of them.
 */
export function linkEdges(nodes: readonly BpmnFlowNode[]): readonly (readonly [string, string])[] {
  const catching = new Map<string, string[]>();
  for (const node of nodes) {
    if (node.link?.end !== "catch") continue;
    const key = linkKey(node);
    const list = catching.get(key);
    if (list === undefined) catching.set(key, [node.id]);
    else list.push(node.id);
  }
  const edges: (readonly [string, string])[] = [];
  for (const node of nodes) {
    if (node.link?.end !== "throw") continue;
    for (const target of catching.get(linkKey(node)) ?? []) edges.push([node.id, target]);
  }
  return edges.sort((a, b) => compareIds(a[0], b[0]) || compareIds(a[1], b[1]));
}

/** The process level (process, innermost sub-process) and link name of a link event. */
function linkKey(node: BpmnFlowNode): string {
  return [node.process, node.subProcess ?? "", node.link?.name ?? ""].join("\u0000");
}
