import type { BpmnFlowNode } from "./types";

interface LinkGroup {
  readonly throw: BpmnFlowNode[];
  readonly catch: BpmnFlowNode[];
}

/** Groups off-page links by name within a process level, so a link never crosses a pool or sub-process. */
export function linkGroups(nodes: readonly BpmnFlowNode[]): LinkGroup[] {
  const groups = new Map<string, LinkGroup>();
  for (const node of nodes) {
    if (node.link === undefined) continue;
    const key = [node.process, node.subProcess ?? "", node.link.name].join("\u0000");
    const group = groups.get(key) ?? { throw: [], catch: [] };
    group[node.link.end].push(node);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** A prefix that is distinct from every flow node ID, including IDs in imported diagrams. */
export function connectorPrefix(nodes: readonly BpmnFlowNode[]): string {
  let longest = 0;
  for (const { id } of nodes) {
    let count = 0;
    while (id[count] === "#") count++;
    longest = Math.max(longest, count);
  }
  return "#".repeat(longest + 1);
}

/**
 * Connects each throw to every corresponding catch. A group with multiple ends on both sides
 * uses one graph-only node to represent that relation, so its edge count grows with the sum.
 */
export function connectLinks(
  nodes: readonly BpmnFlowNode[],
  link: (source: string, target: string) => void,
  connector: (node: BpmnFlowNode) => string,
): void {
  for (const { throw: throws, catch: catches } of linkGroups(nodes)) {
    const first = throws[0];
    if (first === undefined || catches.length === 0) continue;
    if (throws.length === 1 || catches.length === 1) {
      for (const source of throws) {
        for (const target of catches) link(source.id, target.id);
      }
    } else {
      const relay = connector(first);
      for (const source of throws) link(source.id, relay);
      for (const target of catches) link(relay, target.id);
    }
  }
}
