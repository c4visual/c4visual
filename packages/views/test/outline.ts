import type {
  ViewEdge,
  ViewGraph,
  ViewGroup,
  ViewHeatmap,
  ViewJourney,
  ViewLabel,
  ViewMatrix,
  ViewNode,
} from "@c4visual/views";

/**
 * A readable text outline of a graph's structure (no positions), for snapshots: groups and nodes
 * as a tree, then edges, badges and the legend, then the view-specific data (journey steps and
 * handovers, matrix rows, heatmap buckets) when present.
 */
export function outline(graph: ViewGraph): string {
  const lines: string[] = [];
  const children = new Map<string | undefined, (ViewNode | ViewGroup)[]>();
  for (const item of [...graph.groups, ...graph.nodes]) {
    const parent = "parent" in item ? item.parent : undefined;
    children.set(parent, [...(children.get(parent) ?? []), item]);
  }
  const visit = (item: ViewNode | ViewGroup, depth: number) => {
    lines.push(`${"  ".repeat(depth)}${itemLine(item)}`);
    for (const child of sorted(children.get(item.id) ?? [])) visit(child, depth + 1);
  };
  for (const root of sorted(children.get(undefined) ?? [])) visit(root, 0);
  lines.push("--- edges");
  for (const edge of graph.edges) lines.push(edgeLine(edge));
  lines.push("--- badges");
  for (const badge of graph.badges) {
    const what =
      badge.kind === "finding"
        ? `${badge.code} ${badge.severity}`
        : badge.kind === "findings"
          ? `${badge.codes.join(",")} ${badge.severity}`
          : badge.kind === "collapsed"
            ? badge.elementKind
            : "";
    lines.push(`${badge.target}: ${badge.kind} ${what} x${badge.count}`.replace("  ", " "));
  }
  lines.push("--- legend");
  const facets = new Map<string, string[]>();
  for (const entry of graph.legend) {
    facets.set(entry.facet, [...(facets.get(entry.facet) ?? []), entry.value]);
  }
  for (const [facet, values] of facets) lines.push(`${facet}: ${values.join(", ")}`);
  if (graph.journey !== undefined) lines.push(...journeyLines(graph.journey));
  if (graph.matrix !== undefined) lines.push(...matrixLines(graph.matrix));
  if (graph.heatmap !== undefined) lines.push(...heatmapLines(graph.heatmap));
  return lines.join("\n");
}

function itemLine(item: ViewNode | ViewGroup): string {
  const details = "details" in item ? item.details : {};
  const tags = [
    item.kind,
    item.category,
    ...("status" in item ? item.status : []),
    item.emphasis,
    item.severity === undefined ? undefined : `severity=${item.severity}`,
    details.steps === undefined ? undefined : `steps=${details.steps.join(",")}`,
    details.coverage === undefined ? undefined : `coverage=${details.coverage}`,
    "collapsed" in item && item.collapsed !== undefined
      ? `collapsed=${item.collapsed.counts.map((part) => `${part.count} ${part.kind}`).join("+")}`
      : undefined,
  ].filter((tag) => tag !== undefined);
  const summary = "summary" in item ? item.summary : undefined;
  const text =
    summary !== undefined
      ? label(summary.label)
      : typeof item.label === "string"
        ? JSON.stringify(item.label)
        : label(item.label);
  const lists = [
    summary === undefined ? "" : ` folds=${summary.elements.join(",")}`,
    details.supportedBy === undefined ? "" : ` supportedBy=${details.supportedBy.join(",")}`,
    details.processes === undefined ? "" : ` processes=${details.processes.join(",")}`,
  ].join("");
  return `${item.id} [${tags.join(" ")}] ${text}${lists}`;
}

function edgeLine(edge: ViewEdge): string {
  const tags = [
    edge.kind,
    edge.bidirectional ? "both ways" : undefined,
    ...edge.status,
    edge.severity === undefined ? undefined : `severity=${edge.severity}`,
    edge.details.steps === undefined ? undefined : `steps=${edge.details.steps.join(",")}`,
    edge.bundle === undefined ? undefined : `bundle=${edge.bundle.count}`,
  ].filter((tag) => tag !== undefined);
  const text = edge.label === undefined ? "" : ` ${label(edge.label)}`;
  return `${edge.source} -> ${edge.target} [${tags.join(" ")}]${text} {${edge.elements.join(", ")}}`;
}

function journeyLines(journey: ViewJourney): string[] {
  const lines = [
    `--- journey ${journey.process}${journey.bpmnFile ? ` (${journey.bpmnFile})` : ""}`,
  ];
  for (const step of journey.steps) {
    const facts = [
      step.element === undefined ? "no system" : `on ${step.element}`,
      step.node === undefined ? undefined : `node ${step.node}`,
      step.performer === undefined ? undefined : `by ${step.performer}`,
      step.manual ? "manual" : undefined,
      step.reads.length === 0 ? undefined : `reads ${step.reads.join(",")}`,
      step.writes.length === 0 ? undefined : `writes ${step.writes.join(",")}`,
      step.via.length === 0 ? undefined : `via ${step.via.join(",")}`,
      step.calls === undefined ? undefined : `calls ${step.calls}`,
      step.severity === undefined ? undefined : `${step.severity} ${step.codes?.join(",")}`,
    ].filter((fact) => fact !== undefined);
    const name = step.name === undefined ? "" : ` ${JSON.stringify(step.name)}`;
    lines.push(`${step.number}. ${step.id}${name}: ${facts.join("; ")}`);
  }
  for (const handover of journey.handovers) {
    const how = handover.medienbruch ? "MEDIENBRUCH" : `via ${handover.interfaces.join(",")}`;
    lines.push(
      `handover ${handover.data} ${handover.from}->${handover.to} ` +
        `${handover.fromSystem}->${handover.toSystem} ${how} [${handover.edges.join(", ")}]`,
    );
  }
  if (journey.unplacedSteps.length > 0) lines.push(`unplaced: ${journey.unplacedSteps.join(", ")}`);
  for (const called of journey.called ?? []) {
    lines.push(
      `called ${called.process} of ${called.department}` +
        ` (${called.archived ? "archived, " : ""}${called.reviewStatus ?? "no status"}):` +
        ` on ${called.systems.join(",") || "-"}; reads ${called.reads.join(",") || "-"};` +
        ` writes ${called.writes.join(",") || "-"}`,
    );
  }
  lines.push(`refs: ${Object.keys(journey.refs).join(", ")}`);
  return lines;
}

function matrixLines(matrix: ViewMatrix): string[] {
  const lines = ["--- matrix", `systems: ${matrix.systems.join(", ")}`];
  const symbol = { leading: "L", consumer: "C", consumerManual: "C~", consumerMissing: "C!" };
  for (const row of matrix.rows) {
    const cells = row.cells.map((cell) => `${cell.system}=${symbol[cell.kind]}`).join(" ");
    const findings = row.severity === undefined ? "" : ` (${row.severity} ${row.codes?.join(",")})`;
    lines.push(
      `${row.level === "group" ? "  " : ""}${row.data} M=${row.maintainedBy.join(",") || "-"}` +
        ` ${cells}${findings}`,
    );
  }
  lines.push(`refs: ${Object.keys(matrix.refs).length}`);
  return lines;
}

function heatmapLines(heatmap: ViewHeatmap): string[] {
  const property = heatmap.property === undefined ? "" : ` ${heatmap.property}`;
  const lines = [`--- heatmap by ${heatmap.colorBy}${property}`];
  for (const bucket of heatmap.buckets) {
    lines.push(
      `${bucket.value ?? (bucket.mixed ? "(mixed)" : "(not set)")} ${label(bucket.label)}: ${bucket.capabilities.join(", ")}`,
    );
  }
  lines.push(`refs: ${Object.keys(heatmap.refs).join(", ")}`);
  return lines;
}

function label(value: ViewLabel): string {
  if ("text" in value) return JSON.stringify(value.text);
  const params = value.params === undefined ? "" : ` ${JSON.stringify(value.params)}`;
  return `<${value.key}${params}>`;
}

function sorted<T extends { readonly id: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
