/**
 * The process map's selection (ADR-0043 §9, the approved design „Prozesslandkarte –
 * Feinschliff“): what a selected process marks. Its predecessors (a white card with a dark
 * border and „← Vorgänger“), its follow-ups (the accent tint with „Nachfolger →“) and the
 * processes a derived hint names (the info card with „Hinweis“); every other card fades. Lines
 * show for the selection only, a hint's while its card is pointed at. Pure: graph and selection
 * in, roles out.
 */
import type { ViewGraph } from "@c4visual/views";

/** What a card is to the selected process. */
export type ProcessRole = "selected" | "predecessor" | "followUp" | "hint" | "faded";

/** The role of every card while a process is selected; empty without one. */
export function processMapRoles(
  graph: ViewGraph,
  selection: string | null,
): ReadonlyMap<string, ProcessRole> {
  const roles = new Map<string, ProcessRole>();
  if (graph.processMap === undefined || selection === null) return roles;
  if (!graph.nodes.some((node) => node.id === selection)) return roles;
  roles.set(selection, "selected");
  for (const edge of graph.edges) {
    if (edge.kind === "followUp") {
      if (edge.target === selection && !roles.has(edge.source))
        roles.set(edge.source, "predecessor");
      if (edge.source === selection && !roles.has(edge.target)) roles.set(edge.target, "followUp");
    }
  }
  for (const edge of graph.edges) {
    if (edge.kind !== "handOffHint") continue;
    const other =
      edge.source === selection ? edge.target : edge.target === selection ? edge.source : undefined;
    if (other !== undefined && !roles.has(other)) roles.set(other, "hint");
  }
  for (const node of graph.nodes) if (!roles.has(node.id)) roles.set(node.id, "faded");
  return roles;
}

/**
 * The lines drawn (#267): those of the selected process to its declared predecessors and
 * follow-ups, and a hint's line only while its card is `pointed` at (the card under the pointer,
 * the card with the keyboard focus); none without a selection. A hint's card keeps its tag either way.
 */
export function processMapEdges(
  graph: ViewGraph,
  selection: string | null,
  pointed: readonly (string | null)[] = [],
): ReadonlySet<string> {
  if (selection === null) return new Set();
  return new Set(
    graph.edges
      .filter((edge) => {
        const other =
          edge.source === selection
            ? edge.target
            : edge.target === selection
              ? edge.source
              : undefined;
        if (other === undefined) return false;
        return edge.kind !== "handOffHint" || pointed.includes(other);
      })
      .map((edge) => edge.id),
  );
}

/** How many hand-off hints start at each card (its „1 Hinweis“ tag). */
export function processHintCounts(graph: ViewGraph): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const edge of graph.edges)
    if (edge.kind === "handOffHint") counts.set(edge.source, (counts.get(edge.source) ?? 0) + 1);
  return counts;
}
