import {
  type CompanyModel,
  compareDiagnostics,
  compareElementKeys,
  type DataKey,
  type Diagnostic,
  type DiagnosticCode,
  type ElementKey,
  type ElementKind,
  KIND_NAMESPACE,
  type ModelElement,
  SEVERITIES,
  type Severity,
} from "@c4visual/model";
import { compareStrings, inOrder, sortedUnique } from "./compare";
import { containerOf, representativeOf } from "./elements";
import {
  EDGE_KINDS,
  type EdgeKind,
  EMPHASES,
  type Emphasis,
  type LegendEntry,
  type LegendFacet,
  NODE_CATEGORIES,
  type NodeCategory,
  VIEW_CHANGES,
  VIEW_STATUSES,
  type ViewBadge,
  type ViewEdge,
  type ViewEdgeDetails,
  type ViewGraph,
  type ViewGroup,
  type ViewLabel,
  type ViewNode,
  type ViewNodeDetails,
  type ViewNodeSummary,
  type ViewStatus,
  type ViewType,
} from "./types";

/** Element kinds in declaration order (spec §4): the legend order of the `kind` facet. */
export const ELEMENT_KINDS = Object.keys(KIND_NAMESPACE) as ElementKind[];

export interface NodeDraft {
  readonly id: string;
  readonly element: ElementKey;
  readonly kind: ElementKind;
  readonly label: string;
  readonly parent?: string;
  readonly category?: NodeCategory;
  readonly status: readonly ViewStatus[];
  emphasis?: Emphasis;
  readonly details: ViewNodeDetails;
  readonly summary?: ViewNodeSummary;
  readonly title?: ViewLabel;
}

export interface GroupDraft {
  readonly id: string;
  readonly kind: ViewGroup["kind"];
  readonly element?: ElementKey;
  readonly label: ViewLabel;
  readonly category?: NodeCategory;
  emphasis?: Emphasis;
}

/** One fact to add to an edge; facts with the same edge id are merged into one edge. */
export interface EdgeFact {
  readonly id: string;
  readonly kind: EdgeKind;
  readonly source: string;
  readonly target: string;
  readonly elements: readonly ElementKey[];
  readonly bidirectional?: boolean;
  readonly status?: readonly ViewStatus[];
  /** Label of this fact. Merged edges keep it only while all facts agree. */
  readonly label?: ViewLabel;
  /** Label once the edge stands for several interfaces (`count` is set as a param). */
  readonly aggregateLabelKey?: string;
  readonly details?: ViewEdgeDetails;
}

interface EdgeDraft {
  readonly id: string;
  readonly kind: EdgeKind;
  readonly source: string;
  readonly target: string;
  readonly elements: Set<ElementKey>;
  bidirectional: boolean;
  readonly status: Set<ViewStatus>;
  labels: ViewLabel[];
  aggregateLabelKey?: string;
  facts: number;
  readonly carries: Set<DataKey>;
  readonly purposes: Set<string>;
  readonly steps: Set<number>;
  details: ViewEdgeDetails;
}

/** focus > content (no emphasis) > context. */
const EMPHASIS_RANK = { focus: 2, content: 1, context: 0 } as const;

function rank(emphasis: Emphasis | undefined): number {
  return EMPHASIS_RANK[emphasis ?? "content"];
}

/** Collects nodes, groups and edges, then turns them into a sorted, deterministic `ViewGraph`. */
export class GraphBuilder {
  private readonly nodes = new Map<string, NodeDraft>();
  private readonly groups = new Map<string, GroupDraft>();
  private readonly edges = new Map<string, EdgeDraft>();
  private readonly extraBadges: ViewBadge[] = [];

  constructor(private readonly type: ViewType) {}

  hasNode(id: string): boolean {
    return this.nodes.has(id);
  }

  hasGroup(id: string): boolean {
    return this.groups.has(id);
  }

  /** Ids of the nodes added so far. */
  nodeIds(): string[] {
    return [...this.nodes.keys()];
  }

  hasEdge(id: string): boolean {
    return this.edges.has(id);
  }

  /**
   * The node or group that represents `key`: its own node, else the nearest drawn container
   * (system of a module, zone of an asset, master-data object of a folded group) or the group of
   * a role's or process's department (`group:<key>`), unless `departments` is false (views in
   * which a department only stands for itself). Undefined if none is drawn.
   */
  resolve(model: CompanyModel, key: ElementKey, departments = true): string | undefined {
    const seen = new Set<ElementKey>();
    let current: ElementKey | undefined = key;
    while (current !== undefined && !seen.has(current)) {
      seen.add(current);
      if (this.nodes.has(current)) return current;
      const group = `group:${current}`;
      if (this.groups.has(group)) return group;
      const element: ModelElement | undefined = model.elements[current];
      current =
        element === undefined
          ? undefined
          : departments
            ? representativeOf(element)
            : containerOf(element);
    }
    return undefined;
  }

  addNode(draft: NodeDraft): void {
    if (this.nodes.has(draft.id)) throw new Error(`Duplicate view node ${draft.id}`);
    this.nodes.set(draft.id, draft);
  }

  /** Adds the group unless it exists; returns its id. */
  ensureGroup(draft: GroupDraft): string {
    const existing = this.groups.get(draft.id);
    if (existing === undefined) this.groups.set(draft.id, draft);
    else this.emphasize(draft.id, draft.emphasis);
    return draft.id;
  }

  /** Raises the emphasis of a node or group (focus > content > context), never lowers it. */
  emphasize(id: string, emphasis: Emphasis | undefined): void {
    const item = this.nodes.get(id) ?? this.groups.get(id);
    if (item !== undefined && rank(emphasis) > rank(item.emphasis)) {
      item.emphasis = emphasis;
    }
  }

  /** Adds a fact to the edge `fact.id`, creating it on first use. */
  addEdge(fact: EdgeFact): void {
    let draft = this.edges.get(fact.id);
    if (draft === undefined) {
      draft = {
        id: fact.id,
        kind: fact.kind,
        source: fact.source,
        target: fact.target,
        elements: new Set(),
        bidirectional: false,
        status: new Set(),
        labels: [],
        facts: 0,
        carries: new Set(),
        purposes: new Set(),
        steps: new Set(),
        details: {},
      };
      this.edges.set(fact.id, draft);
    } else if (draft.source !== fact.source) {
      // Aggregated facts in the other direction: data flows both ways.
      draft.bidirectional = true;
    }
    draft.facts++;
    if (fact.bidirectional) draft.bidirectional = true;
    for (const element of fact.elements) draft.elements.add(element);
    for (const status of fact.status ?? []) draft.status.add(status);
    if (fact.label !== undefined) draft.labels.push(fact.label);
    if (fact.aggregateLabelKey !== undefined) draft.aggregateLabelKey = fact.aggregateLabelKey;
    const { carries, purposes, steps, ...rest } = fact.details ?? {};
    for (const key of carries ?? []) draft.carries.add(key);
    for (const purpose of purposes ?? []) draft.purposes.add(purpose);
    for (const step of steps ?? []) draft.steps.add(step);
    // Technical details describe one interface; an aggregated edge has none.
    draft.details = draft.facts === 1 ? rest : {};
  }

  /** Adds a badge that is not a finding (e.g. collapsed children). */
  addBadge(badge: ViewBadge): void {
    this.extraBadges.push(badge);
  }

  /** Edges between an item and a group or card that holds it (`nestedEnds`). */
  private containedEdges(): Set<string> {
    const nested = nestedEnds(this.nodes.values());
    return new Set([...this.edges.values()].filter(nested).map((edge) => edge.id));
  }

  /**
   * Attaches the findings (`target` resolved to a node, edge or group id by `resolve`, which also
   * sees the whole diagnostic for findings about a part of the target; findings that resolve to
   * nothing are not shown), then sorts everything by id and builds the legend. Edges between an
   * item and a group or card that holds it are not drawn (`nestedEnds`).
   */
  build(options: {
    readonly diagnostics: readonly Diagnostic[];
    readonly resolve: (target: ElementKey, diagnostic: Diagnostic) => string | undefined;
    readonly summarizeFindings: boolean;
    /** Exact diagnostics for a host-rendered Key-User tooltip; never affects layout. */
    readonly findingDetails?: boolean;
  }): ViewGraph {
    const contained = this.containedEdges();
    const findings = new Map<string, Diagnostic[]>();
    for (const diagnostic of options.diagnostics) {
      if (diagnostic.target === undefined) continue;
      const id = options.resolve(diagnostic.target, diagnostic);
      if (id === undefined || contained.has(id)) continue;
      const list = findings.get(id) ?? [];
      list.push(diagnostic);
      findings.set(id, list);
    }
    const severityOf = (id: string) => maxSeverity(findings.get(id)?.map((d) => d.severity) ?? []);

    const nodes = [...this.nodes.values()]
      .map((draft): ViewNode => compact({ ...draft, severity: severityOf(draft.id) }))
      .sort(byId);
    const groups = [...this.groups.values()]
      .map((draft): ViewGroup => compact({ ...draft, severity: severityOf(draft.id) }))
      .sort(byId);
    const edges = [...this.edges.values()]
      .filter((draft) => !contained.has(draft.id))
      .map((draft) => finishEdge(draft, severityOf))
      .sort(byId);

    const badges = [
      ...this.extraBadges,
      ...[...findings].flatMap(([target, list]) =>
        findingBadges(target, list, options.summarizeFindings, options.findingDetails ?? false),
      ),
    ].sort(byId);

    return {
      type: this.type,
      nodes,
      edges,
      groups,
      badges,
      legend: legendOf(nodes, edges, groups),
    };
  }
}

/**
 * Whether an edge joins an item and a group or card that holds it, directly or further out (a
 * department group's `uses` edge to its own member, where Management draws the department for
 * its role): such a line would leave the box and end on the border around it, and the containment
 * already shows the relation, so no view draws it (2026-11-16). Edges to anything outside stay.
 * `nodes` are the view's nodes with their `parent` (groups have none).
 */
export function nestedEnds(
  nodes: Iterable<{ readonly id: string; readonly parent?: string }>,
): (edge: { readonly source: string; readonly target: string }) => boolean {
  const parents = new Map<string, string>();
  for (const node of nodes) if (node.parent !== undefined) parents.set(node.id, node.parent);
  const holds = (outer: string, inner: string): boolean => {
    const seen = new Set<string>();
    for (let id = parents.get(inner); id !== undefined && !seen.has(id); id = parents.get(id)) {
      if (id === outer) return true;
      seen.add(id);
    }
    return false;
  };
  return (edge) => holds(edge.source, edge.target) || holds(edge.target, edge.source);
}

function finishEdge(draft: EdgeDraft, severityOf: (id: string) => Severity | undefined): ViewEdge {
  const details: ViewEdgeDetails = compact({
    ...draft.details,
    carries: draft.carries.size > 0 ? sortedUnique(draft.carries) : undefined,
    purposes: draft.purposes.size > 0 ? sortedUnique(draft.purposes) : undefined,
    steps: draft.steps.size > 0 ? [...draft.steps].sort((a, b) => a - b) : undefined,
  });
  return compact({
    id: draft.id,
    kind: draft.kind,
    source: draft.source,
    target: draft.target,
    elements: [...draft.elements].sort(compareElementKeys),
    label: edgeLabel(draft),
    bidirectional: draft.bidirectional,
    status: inOrder(draft.status, VIEW_STATUSES),
    severity: severityOf(draft.id),
    details,
  });
}

function edgeLabel(draft: EdgeDraft): ViewLabel | undefined {
  if (draft.facts > 1 && draft.aggregateLabelKey !== undefined) {
    return { key: draft.aggregateLabelKey, params: { count: draft.facts } };
  }
  const [first, ...rest] = draft.labels;
  if (first === undefined) return undefined;
  // Several facts keep a label only if they all say the same.
  const same = rest.every((label) => JSON.stringify(label) === JSON.stringify(first));
  return same && draft.labels.length === draft.facts ? first : undefined;
}

function findingBadges(
  target: string,
  diagnostics: readonly Diagnostic[],
  summarize: boolean,
  includeDetails: boolean,
): ViewBadge[] {
  if (summarize) {
    return [
      {
        id: `badge:${target}:findings`,
        kind: "findings",
        target,
        count: diagnostics.length,
        severity: maxSeverity(diagnostics.map((d) => d.severity)) ?? "info",
        codes: sortedUnique(diagnostics.map((d) => d.code)),
        label: { key: "views.badge.findings", params: { count: diagnostics.length } },
      },
    ];
  }
  const byCode = new Map<DiagnosticCode, Diagnostic[]>();
  for (const diagnostic of diagnostics) {
    byCode.set(diagnostic.code, [...(byCode.get(diagnostic.code) ?? []), diagnostic]);
  }
  return [...byCode].map(([code, list]) => ({
    id: `badge:${target}:${code}`,
    kind: "finding",
    target,
    code,
    count: list.length,
    severity: maxSeverity(list.map((d) => d.severity)) ?? "info",
    label: { key: "views.badge.finding", params: { code, count: list.length } },
    ...(includeDetails ? { diagnostics: [...list].sort(compareDiagnostics) } : {}),
  }));
}

/** `error` > `warning` > `info`; undefined for no findings. */
export function maxSeverity(severities: readonly Severity[]): Severity | undefined {
  return SEVERITIES.find((severity) => severities.includes(severity));
}

/**
 * The legend: the values that occur, by facet in `LEGEND_FACETS` order. Ghosts of removed elements
 * (`change: "removed"`) are drawn without their former look, so only their `change` counts.
 */
export function legendOf(
  nodes: readonly ViewNode[],
  edges: readonly ViewEdge[],
  groups: readonly ViewGroup[],
): LegendEntry[] {
  const entries = (facet: LegendFacet, values: readonly string[]): LegendEntry[] =>
    values.map((value) => ({ facet, value, label: { key: `views.legend.${facet}.${value}` } }));
  const live = <T extends { readonly change?: string }>(items: readonly T[]) =>
    items.filter((item) => item.change !== "removed");
  const liveNodes = live(nodes);
  const liveEdges = live(edges);
  const items = [...liveNodes, ...live(groups)];
  return [
    ...entries(
      "kind",
      inOrder(
        liveNodes.map((n) => n.kind),
        ELEMENT_KINDS,
      ),
    ),
    ...entries("category", inOrder(defined(items.map((i) => i.category)), NODE_CATEGORIES)),
    ...entries(
      "status",
      inOrder(
        [...liveNodes, ...liveEdges].flatMap((i) => i.status),
        VIEW_STATUSES,
      ),
    ),
    ...entries("emphasis", inOrder(defined(items.map((i) => i.emphasis)), EMPHASES)),
    ...entries(
      "edge",
      inOrder(
        liveEdges.map((e) => e.kind),
        EDGE_KINDS,
      ),
    ),
    ...entries(
      "step",
      liveEdges.some((edge) => (edge.details.steps?.length ?? 0) > 0) ? ["number"] : [],
    ),
    ...entries(
      "severity",
      inOrder(defined([...items, ...liveEdges].map((i) => i.severity)), SEVERITIES),
    ),
    ...entries(
      "change",
      inOrder(defined([...nodes, ...edges, ...groups].map((i) => i.change)), VIEW_CHANGES),
    ),
  ];
}

function defined<T>(values: readonly (T | undefined)[]): T[] {
  return values.filter((value): value is T => value !== undefined);
}

function byId(a: { readonly id: string }, b: { readonly id: string }): number {
  return compareStrings(a.id, b.id);
}

/** Drops `undefined` properties, so graphs equal their JSON round trip. */
export function compact<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}
