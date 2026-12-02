import {
  type CompanyModel,
  compareElementKeys,
  type DiagnosticCode,
  type ElementKey,
  isElementKey,
  SEVERITIES,
  type Severity,
} from "@c4visual/model";
import { AUDIENCE_PRESETS } from "../audience";
import { compareStrings, inOrder, sortedUnique } from "../compare";
import { compact, legendOf, maxSeverity } from "../graph-builder";
import { interfaceStatus } from "../semantics";
import {
  COLLAPSE_AUTO_MAX_CARDS,
  GROUP_COUNT_KINDS,
  type GroupCountKind,
  type LandscapeRequest,
  VIEW_STATUSES,
  type ViewBadge,
  type ViewChange,
  type ViewEdge,
  type ViewFilters,
  type ViewGraph,
  type ViewGroup,
  type ViewGroupCount,
  type ViewNode,
  type ViewStatus,
} from "../types";

/**
 * Collapsible groups of a landscape: a large landscape
 * starts as an overview of collapsed groups, and each group opens on a click.
 *
 * Runs on the derived graph, after the change overlay. Every group that holds cards and neither
 * is nor holds the view's focus is `collapsible`. A group the request collapses
 * (`LandscapeRequest.collapsed`) becomes one summary card:
 *
 * - **The group** keeps its id, kind, label and change, loses its members and says what it held
 *   (`collapsed.counts`: its cards by kind, `GROUP_COUNT_KINDS`, and the assets of Management's
 *   collapsed zones, their `collapsed` badges' counts; parts drawn inside a card and ghosts of
 *   removed elements are not counted). Its `severity` is the highest inside.
 * - **Findings:** the finding badges of the group, of its members and of the edges that ran
 *   inside it become one `findings` badge on the group (`badge:<group>:findings`) with their
 *   counts added up and their codes. So the badge counts of a view add up to the expanded view's.
 * - **Changes:** with a comparison, the members it added, changed or removed and the edges with
 *   such a change that ran inside it (an interface between two of its systems is marked on its
 *   edge, not on its ends) are one `changes` badge (`badge:<group>:changes`), a neutral chip;
 *   changes are not findings.
 * - **Edges:** an edge whose two ends lie in the same collapsed group is not drawn. Every other
 *   edge with an end in a collapsed group is bundled: one edge per kind and pair of ends
 *   (`bundle`), whatever its direction, between the collapsed group and the other end (a card, a
 *   group, another collapsed group), built by `bundleOf`. Its `elements` are those of the bundled
 *   edges, its `count` the live interfaces of an `interface` bundle, else the bundled edges
 *   (`bundleCount`); its label is the count. It
 *   has a status only when every interface it stands for has it (drawn dashed only when all are
 *   manual), the highest severity and one `findings` badge of the bundled edges, and no details.
 *   It points from the end most bundled edges start at (the first by id on a tie); the canvas
 *   draws it without direction.
 *
 * Nothing is dropped silently: every node of the expanded view is drawn, counted or drawn inside
 * a counted card, and every edge is drawn, in exactly one bundle or inside one collapsed group.
 */
export function collapseGroups(
  graph: ViewGraph,
  model: CompanyModel,
  request: LandscapeRequest,
): ViewGraph {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const groupIds = new Set(graph.groups.map((group) => group.id));

  /** The group a node lies in, through its enclosing nodes. */
  const groupOf = (node: ViewNode): string | undefined => {
    const seen = new Set<string>();
    let current: ViewNode | undefined = node;
    while (current !== undefined && !seen.has(current.id)) {
      seen.add(current.id);
      const parent: string | undefined = current.parent;
      if (parent === undefined) return undefined;
      if (groupIds.has(parent)) return parent;
      current = nodes.get(parent);
    }
    return undefined;
  };

  const members = new Map<string, ViewNode[]>();
  const home = new Map<string, string>();
  for (const node of graph.nodes) {
    const group = groupOf(node);
    if (group === undefined) continue;
    home.set(node.id, group);
    members.set(group, [...(members.get(group) ?? []), node]);
  }
  const collapsible = new Set(
    graph.groups
      .filter((group) => {
        const held = members.get(group.id) ?? [];
        if (held.length === 0 || group.emphasis === "focus") return false;
        return !held.some((node) => node.emphasis === "focus");
      })
      .map((group) => group.id),
  );
  if (collapsible.size === 0) return graph;

  const chosen = chosenGroups(graph, request, collapsible);
  const withFlag = graph.groups.map(
    (group): ViewGroup => (collapsible.has(group.id) ? { ...group, collapsible: true } : group),
  );
  if (chosen.size === 0) return { ...graph, groups: withFlag };

  const hidden = (id: string) => {
    const group = home.get(id);
    return group !== undefined && chosen.has(group);
  };
  /** Where an edge's end is drawn: its collapsed group, else itself. */
  const drawnAt = (id: string) => (hidden(id) ? (home.get(id) as string) : id);

  const badgesOf = new Map<string, ViewBadge[]>();
  for (const badge of graph.badges) {
    badgesOf.set(badge.target, [...(badgesOf.get(badge.target) ?? []), badge]);
  }

  const kept: ViewEdge[] = [];
  /** Group id → the edges that ran inside it. */
  const inside = new Map<string, ViewEdge[]>();
  const bundles = new Map<string, { first: string; second: string; edges: ViewEdge[] }>();
  for (const edge of graph.edges) {
    const source = drawnAt(edge.source);
    const target = drawnAt(edge.target);
    if (!chosen.has(source) && !chosen.has(target)) {
      kept.push(edge);
    } else if (source === target) {
      inside.set(source, [...(inside.get(source) ?? []), edge]);
    } else {
      const [first, second] = [source, target].sort(compareStrings) as [string, string];
      const id = `edge:${edge.kind}:${first}|${second}`;
      const bundle = bundles.get(id) ?? { first, second, edges: [] };
      bundle.edges.push(edge);
      bundles.set(id, bundle);
    }
  }

  const badges: ViewBadge[] = [];
  const replaced = new Set<string>();
  const bundled: ViewEdge[] = [];
  for (const [id, { first, second, edges }] of bundles) {
    for (const edge of edges) replaced.add(edge.id);
    const { edge, findings } = bundleOf(model, id, [first, second], edges, {
      sourceOf: (edge) => drawnAt(edge.source),
      badgesOf,
      listEdges: false,
    });
    if (findings !== undefined) badges.push(findings);
    bundled.push(edge);
  }

  const groups = withFlag.map((group): ViewGroup => {
    if (!chosen.has(group.id)) return group;
    const held = members.get(group.id) ?? [];
    const edges = inside.get(group.id) ?? [];
    for (const edge of edges) replaced.add(edge.id);
    const own = [group.id, ...held.map((node) => node.id), ...edges.map((edge) => edge.id)];
    const findings = findingsBadge(
      group.id,
      own.flatMap((id) => badgesOf.get(id) ?? []),
    );
    if (findings !== undefined) badges.push(findings);
    // An edge inside the group is not drawn, so its change is counted here with the members'.
    const changes = [...held, ...edges].filter((item) => item.change !== undefined).length;
    if (changes > 0) {
      badges.push({
        id: `badge:${group.id}:changes`,
        kind: "changes",
        target: group.id,
        count: changes,
        label: { key: "views.badge.changes", params: { count: changes } },
      });
    }
    const severity = maxSeverity(
      defined([group.severity, ...[...held, ...edges].map((item) => item.severity)]),
    );
    // Management draws a zone's assets as its `collapsed` badge, not as cards: the group counts
    // them with its cards.
    const notDrawn = held
      .filter((node) => node.change !== "removed")
      .flatMap((node) => badgesOf.get(node.id) ?? [])
      .filter((badge) => badge.kind === "collapsed");
    return compact({ ...group, severity, collapsed: { counts: countsOf(held, notDrawn) } });
  });

  const shown = graph.nodes.filter((node) => !hidden(node.id));
  const gone = new Set([...replaced, ...chosen, ...graph.nodes.map((n) => n.id).filter(hidden)]);
  for (const badge of graph.badges) if (!gone.has(badge.target)) badges.push(badge);
  const edges = [...kept, ...bundled].sort(byId);
  return {
    ...graph,
    nodes: shown,
    edges,
    groups,
    badges: badges.sort(byId),
    legend: legendOf(shown, edges, groups),
  };
}

/**
 * A group that holds no card is one compact card, never an empty frame (readable at company size,
 * 2026-11-17): a department that uses the system in a context whose audience hides roles
 * (Management), or a department that uses it itself, is drawn as the collapsed group's card with
 * the roles behind its lines counted ("2 Rollen"; no count line when the department itself is
 * the user). It is not `collapsible` (there is nothing to open), its edges and badges stay as
 * they are, and a group that holds cards (open or collapsed) is unchanged.
 */
export function cardEmptyGroups(graph: ViewGraph): ViewGraph {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  const held = new Set<string>();
  for (const node of graph.nodes) {
    const seen = new Set<string>();
    let current: ViewNode | undefined = node;
    while (current?.parent !== undefined && !seen.has(current.id)) {
      seen.add(current.id);
      held.add(current.parent);
      current = nodes.get(current.parent);
    }
  }
  const empty = graph.groups.filter(
    (group) => group.collapsed === undefined && !held.has(group.id),
  );
  if (empty.length === 0) return graph;
  const ids = new Set(empty.map((group) => group.id));
  const groups = graph.groups.map((group): ViewGroup => {
    if (!ids.has(group.id)) return group;
    const roles = sortedUnique(
      graph.edges
        .filter((edge) => edge.source === group.id || edge.target === group.id)
        .flatMap((edge) => edge.elements)
        .filter((key) => isElementKey(key, "role")),
    ).length;
    const counts: ViewGroupCount[] =
      roles === 0
        ? []
        : [
            {
              kind: "role",
              count: roles,
              label: { key: "views.landscape.holds.role", params: { count: roles } },
            },
          ];
    return { ...group, collapsed: { counts } };
  });
  return { ...graph, groups, legend: legendOf(graph.nodes, graph.edges, groups) };
}

/** The groups the request collapses, of those that can collapse. */
function chosenGroups(
  graph: ViewGraph,
  request: LandscapeRequest,
  collapsible: ReadonlySet<string>,
): ReadonlySet<string> {
  const { collapsed } = request;
  if (collapsed === undefined) return new Set();
  if (collapsed === "all") return collapsible;
  if (collapsed === "auto") {
    const cards = graph.nodes.filter((node) => !isNested(graph, node)).length;
    // A context (L1–L3) keeps its groups open while it stays readable: its cards and the lanes
    // that would collapse, each about a card's room (a label row and padding), up to the same
    // limit; beyond it every group but the focus's collapses (readable at company size,
    // 2026-11-17: the ERP of a company of 40 systems has about 40 neighbours in 18 lanes).
    if (request.level !== "L0") {
      return cards + collapsible.size > COLLAPSE_AUTO_MAX_CARDS ? collapsible : new Set();
    }
    // A filter asks for its cards: Management's overview gives way to them, and only the
    // card limit collapses a filtered landscape.
    const overview =
      AUDIENCE_PRESETS[request.audience].collapsedOverview && !filtered(request.filters);
    return overview || cards > COLLAPSE_AUTO_MAX_CARDS ? collapsible : new Set();
  }
  return new Set(collapsed.filter((id) => collapsible.has(id)));
}

/** Whether any filter narrows the landscape. */
function filtered(filters: ViewFilters): boolean {
  return (
    filters.origin !== undefined ||
    [
      filters.sites,
      filters.departments,
      filters.systemCategories,
      filters.tags,
      filters.lifecycles,
      filters.criticalities,
    ].some((values) => values !== undefined && values.length > 0)
  );
}

/** Whether the node is drawn inside another node (a module in its system, an asset in its zone). */
function isNested(graph: ViewGraph, node: ViewNode): boolean {
  return node.parent !== undefined && graph.nodes.some((other) => other.id === node.parent);
}

/**
 * The cards among `nodes` by kind (`GROUP_COUNT_KINDS`), without ghosts of removed elements, plus
 * the children the `collapsed` badges of those cards stand for (a zone's assets for Management).
 */
function countsOf(
  nodes: readonly ViewNode[],
  collapsed: readonly ViewBadge[] = [],
): ViewGroupCount[] {
  const live = nodes.filter((node) => node.change !== "removed");
  return GROUP_COUNT_KINDS.flatMap((kind: GroupCountKind) => {
    const count =
      live.filter((node) => node.kind === kind).length +
      collapsed
        .filter((badge) => badge.kind === "collapsed" && badge.elementKind === kind)
        .reduce((sum, badge) => sum + badge.count, 0);
    if (count === 0) return [];
    return [{ kind, count, label: { key: `views.landscape.holds.${kind}`, params: { count } } }];
  });
}

/** One `findings` badge on `target` for the finding badges `badges`; none without findings. */
export function findingsBadge(target: string, badges: readonly ViewBadge[]): ViewBadge | undefined {
  let count = 0;
  const severities: Severity[] = [];
  const codes: DiagnosticCode[] = [];
  const diagnostics = badges.flatMap((badge) =>
    badge.kind === "finding" || badge.kind === "findings" ? (badge.diagnostics ?? []) : [],
  );
  for (const badge of badges) {
    if (badge.kind === "finding") codes.push(badge.code);
    else if (badge.kind === "findings") codes.push(...badge.codes);
    else continue;
    count += badge.count;
    severities.push(badge.severity);
  }
  if (count === 0) return undefined;
  return {
    id: `badge:${target}:findings`,
    kind: "findings",
    target,
    count,
    severity: SEVERITIES.find((severity) => severities.includes(severity)) ?? "info",
    codes: sortedUnique(codes),
    label: { key: "views.badge.findings", params: { count } },
    ...(diagnostics.length > 0 ? { diagnostics } : {}),
  };
}

/**
 * One line for the edges `edges` between the same two drawn ends `ends` (sorted), with the id
 * `id`; collapsed groups and `bundleEdges` both build their bundles here. It points from the end
 * most of its edges start at (`sourceOf`; the first end on a tie), is `bidirectional` when they
 * run both ways, takes its kind from the first edge, the union of their elements, its status
 * (`bundleStatus`), the highest severity, one `findings` badge of their badges (`badgesOf`, edge
 * id to badges), their common change (`bundleChange`) and no details. Its label is its
 * `bundle.count` (`bundleCount`); `listEdges` also names the bundled edges (`bundle.edges`).
 */
export function bundleOf(
  model: CompanyModel,
  id: string,
  ends: readonly [string, string],
  edges: readonly ViewEdge[],
  options: {
    readonly sourceOf: (edge: ViewEdge) => string;
    readonly badgesOf: ReadonlyMap<string, readonly ViewBadge[]>;
    readonly listEdges: boolean;
  },
): { readonly edge: ViewEdge; readonly findings: ViewBadge | undefined } {
  const [first, second] = ends;
  const forward = edges.filter((edge) => options.sourceOf(edge) === first).length;
  const [source, target] = forward * 2 >= edges.length ? [first, second] : [second, first];
  const elements = [...new Set(edges.flatMap((edge) => edge.elements))].sort(compareElementKeys);
  const kind = (edges[0] as ViewEdge).kind;
  const count = bundleCount(model, kind, edges);
  const findings = findingsBadge(
    id,
    edges.flatMap((edge) => options.badgesOf.get(edge.id) ?? []),
  );
  const edge = compact({
    id,
    kind,
    source,
    target,
    elements,
    label: { text: String(count) },
    bidirectional:
      edges.some((edge) => edge.bidirectional) || (forward > 0 && forward < edges.length),
    status: bundleStatus(model, kind, edges, elements),
    severity: maxSeverity(defined(edges.map((edge) => edge.severity))),
    change: bundleChange(edges),
    details: {},
    bundle: options.listEdges
      ? {
          count,
          edges: edges.flatMap((edge) => edge.bundle?.edges ?? [edge.id]).sort(compareStrings),
        }
      : { count },
  });
  return { edge, findings };
}

/**
 * What a bundle counts: an `interface` bundle the live interfaces it stands for (those of the
 * model; a ghost of a removed interface is not counted, as ghosts count neither in a collapsed
 * group nor in a bundle's status), else, and when all of them are ghosts, its edges, an edge that
 * is itself a bundle by its count.
 */
export function bundleCount(
  model: CompanyModel,
  kind: ViewEdge["kind"],
  edges: readonly ViewEdge[],
): number {
  const lines = edges.reduce((sum, edge) => sum + (edge.bundle?.count ?? 1), 0);
  if (kind !== "interface") return lines;
  const live = new Set(
    edges
      .filter((edge) => edge.change !== "removed")
      .flatMap((edge) => edge.elements)
      .filter((key) => model.elements[key]?.kind === "interface"),
  ).size;
  return live > 0 ? live : lines;
}

/**
 * A bundle's status: what every interface it stands for has (an `interface` bundle, from the
 * model: an aggregated edge's own status is a union), else what every bundled edge has. Ghosts of
 * removed edges and interfaces carry no status and do not count.
 */
export function bundleStatus(
  model: CompanyModel,
  kind: ViewEdge["kind"],
  edges: readonly ViewEdge[],
  elements: readonly ElementKey[],
): ViewStatus[] {
  const statuses: (readonly ViewStatus[])[] = [];
  if (kind === "interface") {
    for (const key of elements) {
      const element = model.elements[key];
      if (element?.kind === "interface") statuses.push(interfaceStatus(element));
    }
  } else {
    for (const edge of edges) if (edge.change !== "removed") statuses.push(edge.status);
  }
  if (statuses.length === 0) return [];
  const common = VIEW_STATUSES.filter((status) => statuses.every((list) => list.includes(status)));
  return inOrder(common, VIEW_STATUSES);
}

/** What a comparison did to a bundle: its edges' common change, `changed` when they differ. */
export function bundleChange(edges: readonly ViewEdge[]): ViewChange | undefined {
  const changes = new Set(edges.map((edge) => edge.change));
  if (changes.size === 1) return edges[0]?.change;
  return "changed";
}

function defined<T>(values: readonly (T | undefined)[]): T[] {
  return values.filter((value): value is T => value !== undefined);
}

function byId(a: { readonly id: string }, b: { readonly id: string }): number {
  return compareStrings(a.id, b.id);
}
