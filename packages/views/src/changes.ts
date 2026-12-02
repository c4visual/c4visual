import {
  type CompanyModel,
  compareElementKeys,
  type ElementKey,
  type ModelDiff,
  parseElementKey,
} from "@c4visual/model";
import { compareStrings } from "./compare";
import { containerOf } from "./elements";
import { compact, legendOf, nestedEnds } from "./graph-builder";
import type {
  ViewChange,
  ViewChanges,
  ViewEdge,
  ViewGraph,
  ViewGroup,
  ViewNode,
  ViewRequest,
} from "./types";

/**
 * The change overlay (the landscape, the process journey and the Stammdaten map): the view of the
 * compared model (`head`) with every node, edge and group the
 * comparison touched marked (`change`), and the removed ones as ghosts where the base's view of
 * the same request drew them.
 *
 * - `base` is the base model's view of the same request (the focus and the filters' org units
 *   mapped back through the renames), derived without findings; `undefined` when the base has no
 *   such view (a focus the comparison added).
 * - **Nodes:** `added` or `changed` by their element's diff entry; `changed` too when an element
 *   they stand for without a node of its own (a module at L0, an attribute group folded for
 *   Management, an asset of a collapsed zone) was added, changed or removed. A summary node
 *   only by the elements it folds (`summary.elements` and their objects; the base's for removed
 *   ones), never by its `element`; the base is derived folding exactly when the head does
 *   (`compareLandscape`), so crossing the threshold pairs nodes and edges. A rename is one changed
 *   element: the base's node under the old key is the head's node under the new one.
 * - **Ghosts:** the base's nodes of removed elements, under their base parent (a head node or
 *   group, another ghost, or the base's group, added for them), without status, emphasis,
 *   findings or journey step numbers (those of the base's journey, which the page does not list);
 *   `details.declaredIn` names the department whose folder declared the element.
 * - **Edges:** `added` when the base has no edge with the id, `changed` when one of its interfaces
 *   (a summary's `consumes` edge: one of its groups) changed or it stands for other
 *   elements, label, direction or status than on the base; the base's other edges between drawn
 *   items are `removed` ghosts (without status, findings or step numbers). Without a base view,
 *   an edge is `added` when it touches an added element and `changed` when one of its interfaces
 *   changed.
 * - **Groups:** department and site groups by their element's diff entry; a group only the base
 *   has, added for its ghosts, is `removed` if its org unit was.
 *
 * Pure: everything is sorted by id again, so the same model, base and diff give a deep-equal graph
 * and, through `layoutView`, the same layout (invariant 2); ghosts enter the layout by key.
 */
export function overlayChanges(
  head: ViewGraph,
  base: ViewGraph | undefined,
  model: CompanyModel,
  changes: ViewChanges,
): ViewGraph {
  return new Overlay(head, model, changes).build(base);
}

/** The request of the base's view: the focus and the filters' org units under their old keys. */
export function baseRequest<R extends ViewRequest>(request: R, diff: ModelDiff): R {
  const previous = new Map([...renamesOf(diff)].map(([from, to]) => [to, from] as const));
  const back = <K extends ElementKey>(key: K): K => (previous.get(key) as K | undefined) ?? key;
  const { departments, sites } = request.filters;
  return compact({
    ...request,
    focus: request.focus === undefined ? undefined : back(request.focus),
    ...(request.type === "landscape" && request.around !== undefined
      ? { around: back(request.around) }
      : {}),
    filters: compact({
      ...request.filters,
      departments: departments?.map(back),
      sites: sites?.map(back),
    }),
  });
}

/** Old key → new key of the diff's renamed elements (the changed elements with a `key` change). */
export function renamesOf(diff: ModelDiff): Map<ElementKey, ElementKey> {
  const renames = new Map<ElementKey, ElementKey>();
  for (const element of diff.changed) {
    for (const field of element.fields) {
      if (
        field.type === "value" &&
        field.path.length === 1 &&
        field.path[0] === "key" &&
        typeof field.before === "string"
      ) {
        renames.set(field.before as ElementKey, element.key);
      }
    }
  }
  return renames;
}

class Overlay {
  private readonly head: ViewGraph;
  private readonly model: CompanyModel;
  private readonly changes: ViewChanges;
  private readonly renames: ReadonlyMap<ElementKey, ElementKey>;
  private readonly added: ReadonlySet<ElementKey>;
  private readonly changed: ReadonlySet<ElementKey>;
  private readonly removed: ReadonlySet<ElementKey>;
  /** The ids of the head's summary nodes. */
  private readonly summaries: ReadonlySet<string>;

  constructor(head: ViewGraph, model: CompanyModel, changes: ViewChanges) {
    this.head = head;
    this.model = model;
    this.changes = changes;
    this.renames = renamesOf(changes.diff);
    this.added = new Set(changes.diff.added.map((entry) => entry.key));
    this.changed = new Set(changes.diff.changed.map((entry) => entry.key));
    this.removed = new Set(changes.diff.removed.map((entry) => entry.key));
    this.summaries = new Set(
      head.nodes.filter((node) => node.summary !== undefined).map((node) => node.id),
    );
  }

  build(baseGraph: ViewGraph | undefined): ViewGraph {
    const base = baseGraph === undefined ? undefined : this.mapped(baseGraph);
    const headNodes = new Set(this.head.nodes.map((node) => node.id));
    const headGroups = new Set(this.head.groups.map((group) => group.id));

    // Ghost nodes: the base's nodes of removed elements, and the base groups they need.
    const baseNodes = new Map(base?.nodes.map((node) => [node.id, node]));
    const baseGroups = new Map(base?.groups.map((group) => [group.id, group]));
    const ghostIds = new Set(
      (base?.nodes ?? [])
        .filter((node) => !headNodes.has(node.id) && this.removed.has(node.element))
        .map((node) => node.id),
    );
    const extraGroups = new Map<string, ViewGroup>();
    /** The drawn item a ghost goes into: up the base's parents to a head item or a ghost. */
    const placeIn = (parent: string | undefined): string | undefined => {
      const seen = new Set<string>();
      let current = parent;
      while (current !== undefined && !seen.has(current)) {
        seen.add(current);
        if (headNodes.has(current) || headGroups.has(current) || ghostIds.has(current)) {
          return current;
        }
        const group = baseGroups.get(current);
        if (group !== undefined) {
          extraGroups.set(group.id, this.ghostGroup(group));
          return current;
        }
        current = baseNodes.get(current)?.parent;
      }
      return undefined;
    };
    const ghosts = [...ghostIds].map((id) => {
      const node = baseNodes.get(id) as ViewNode;
      return this.ghostNode(node, placeIn(node.parent));
    });

    const drawn = new Set([...headNodes, ...headGroups, ...ghostIds, ...extraGroups.keys()]);
    const represented = this.represented(
      drawn,
      foldedIn(this.head, this.model),
      foldedIn(baseGraph, this.changes.base),
    );
    const nodes = [...this.head.nodes.map((node) => this.markNode(node, represented)), ...ghosts];
    const groups = [
      ...this.head.groups.map((group) => this.markGroup(group)),
      ...extraGroups.values(),
    ];

    const headEdges = new Set(this.head.edges.map((edge) => edge.id));
    const baseEdges = new Map(base?.edges.map((edge) => [edge.id, edge]));
    // A removed relation between an item and a group or card that now holds it is not drawn
    // either (`nestedEnds`): the line would end on the border around its end.
    const nested = nestedEnds(nodes);
    const ghostEdges = (base?.edges ?? [])
      .filter(
        (edge) =>
          !headEdges.has(edge.id) &&
          drawn.has(edge.source) &&
          drawn.has(edge.target) &&
          !nested(edge),
      )
      .map(
        (edge): ViewEdge =>
          compact({
            ...edge,
            status: [],
            severity: undefined,
            layout: undefined,
            change: "removed",
            details: withoutSteps(edge.details),
          }),
      );
    const edges = [
      ...this.head.edges.map((edge) =>
        this.markEdge(edge, base === undefined ? undefined : (baseEdges.get(edge.id) ?? null)),
      ),
      ...ghostEdges,
    ];

    const sortedNodes = nodes.sort(byId);
    const sortedEdges = edges.sort(byId);
    const sortedGroups = groups.sort(byId);
    return compact({
      ...this.head,
      nodes: sortedNodes,
      edges: sortedEdges,
      groups: sortedGroups,
      legend: legendOf(sortedNodes, sortedEdges, sortedGroups),
    });
  }

  // -------------------------------------------------------------------------------------------
  // Marks

  private markNode(node: ViewNode, represented: ReadonlySet<string>): ViewNode {
    const own = node.summary === undefined ? this.changeOf(node.element) : undefined;
    if (own !== undefined) return { ...node, change: own };
    return represented.has(node.id) ? { ...node, change: "changed" } : node;
  }

  /**
   * The drawn items that stand for an added, changed or removed element without a node of its
   * own: the summary node that folds it (`headFolded`; for a removed element `baseFolded`, when
   * the head draws that summary too), else its nearest drawn container (in the head model; for a
   * removed element in the base's).
   */
  private represented(
    drawn: ReadonlySet<string>,
    headFolded: ReadonlyMap<ElementKey, string>,
    baseFolded: ReadonlyMap<ElementKey, string>,
  ): Set<string> {
    const result = new Set<string>();
    const add = (
      model: CompanyModel,
      folded: ReadonlyMap<ElementKey, string>,
      keys: Iterable<ElementKey>,
    ) => {
      for (const key of keys) {
        if (drawn.has(key)) continue;
        const summary = folded.get(key);
        const id =
          summary !== undefined && drawn.has(summary)
            ? summary
            : this.drawnContainer(model, key, drawn);
        if (id !== undefined) result.add(id);
      }
    };
    add(this.model, headFolded, [...this.added, ...this.changed]);
    add(this.changes.base, baseFolded, this.removed);
    return result;
  }

  /** The id of the nearest drawn container of `key` in `model` (keys mapped through renames). */
  private drawnContainer(
    model: CompanyModel,
    key: ElementKey,
    drawn: ReadonlySet<string>,
  ): string | undefined {
    const seen = new Set<ElementKey>([key]);
    let current = model.elements[key];
    while (current !== undefined) {
      const container = containerOf(current);
      if (container === undefined || seen.has(container)) return undefined;
      seen.add(container);
      const id = this.renames.get(container) ?? container;
      if (drawn.has(id)) return id;
      current = model.elements[container];
    }
    return undefined;
  }

  private markGroup(group: ViewGroup): ViewGroup {
    const change = group.element === undefined ? undefined : this.changeOf(group.element);
    return change === undefined ? group : { ...group, change };
  }

  /**
   * `baseEdge`: the base's edge with the same id, `null` when the base has none, `undefined`
   * without a base view.
   */
  private markEdge(edge: ViewEdge, baseEdge: ViewEdge | null | undefined): ViewEdge {
    // An interface edge is changed with its interfaces; a summary's `consumes` edge with the
    // groups it stands for, which have no node of their own, not with its leading system
    // or module.
    const interfaceChanged =
      edge.kind === "interface"
        ? edge.elements.some((key) => this.changed.has(key))
        : edge.kind === "consumes" &&
          this.summaries.has(edge.target) &&
          edge.elements.some(
            (key) => this.model.elements[key]?.kind === "attributeGroup" && this.changed.has(key),
          );
    let change: ViewChange | undefined;
    if (baseEdge === undefined) {
      const touchesAdded =
        edge.elements.some((key) => this.added.has(key)) ||
        [edge.source, edge.target].some((id) => this.added.has(id as ElementKey));
      change = touchesAdded ? "added" : interfaceChanged ? "changed" : undefined;
    } else if (baseEdge === null) {
      change = "added";
    } else if (interfaceChanged || !sameFacts(edge, baseEdge)) {
      change = "changed";
    }
    return change === undefined ? edge : { ...edge, change };
  }

  private changeOf(key: ElementKey): ViewChange | undefined {
    if (this.added.has(key)) return "added";
    if (this.changed.has(key)) return "changed";
    return undefined;
  }

  // -------------------------------------------------------------------------------------------
  // Ghosts

  private ghostNode(node: ViewNode, parent: string | undefined): ViewNode {
    const declaredIn = this.declaredIn(node.element);
    return compact({
      ...node,
      parent,
      status: [],
      emphasis: undefined,
      severity: undefined,
      change: "removed",
      details: compact({ ...withoutSteps(node.details), declaredIn }),
      layout: undefined,
    });
  }

  private ghostGroup(group: ViewGroup): ViewGroup {
    const removed = group.element !== undefined && this.removed.has(group.element);
    return compact({
      ...group,
      emphasis: undefined,
      severity: undefined,
      change: removed ? "removed" : undefined,
      layout: undefined,
    });
  }

  /** The name of the department whose folder declared a removed element (base model). */
  private declaredIn(key: ElementKey): string | undefined {
    const department = this.changes.diff.removed.find((entry) => entry.key === key)?.department;
    if (department === undefined) return undefined;
    return (
      this.changes.base.elements[department]?.name ??
      parseElementKey(department)?.path ??
      department
    );
  }

  // -------------------------------------------------------------------------------------------
  // The base under the head's keys

  /** The base graph with renamed elements under their new keys (ids, parents, endpoints). */
  private mapped(graph: ViewGraph): ViewGraph {
    return {
      ...graph,
      nodes: graph.nodes.map((node) =>
        compact({
          ...node,
          id: this.mapId(node.id),
          element: this.mapKey(node.element),
          parent: node.parent === undefined ? undefined : this.mapId(node.parent),
        }),
      ),
      groups: graph.groups.map((group) =>
        compact({
          ...group,
          id: this.mapId(group.id),
          element: group.element === undefined ? undefined : this.mapKey(group.element),
        }),
      ),
      edges: graph.edges.map((edge) => this.mapEdge(edge)),
    };
  }

  private mapKey<K extends ElementKey>(key: K): K {
    return (this.renames.get(key) as K | undefined) ?? key;
  }

  /** A node id (an element key) or a group id (`group:<key>`, synthetic ones unchanged). */
  private mapId(id: string): string {
    const renamed = this.renames.get(id as ElementKey);
    if (renamed !== undefined) return renamed;
    if (id.startsWith(GROUP_PREFIX)) {
      const group = this.renames.get(id.slice(GROUP_PREFIX.length) as ElementKey);
      if (group !== undefined) return `${GROUP_PREFIX}${group}`;
    }
    return id;
  }

  /**
   * The edge under the new keys, with the id the landscape gives it there: `edge:<interface>`,
   * `edge:interface:<a>|<b>` (aggregated, endpoints sorted) or `edge:<kind>:<source>|<target>`.
   */
  private mapEdge(edge: ViewEdge): ViewEdge {
    const source = this.mapId(edge.source);
    const target = this.mapId(edge.target);
    const [first, second] = [edge.source, edge.target].sort(compareStrings);
    const [newFirst, newSecond] = [source, target].sort(compareStrings);
    const [only] = edge.elements;
    let id = edge.id;
    if (edge.kind === "interface" && only !== undefined && edge.id === `edge:${only}`) {
      id = `edge:${this.mapKey(only)}`;
    } else if (edge.id === `edge:interface:${first}|${second}`) {
      id = `edge:interface:${newFirst}|${newSecond}`;
    } else if (edge.id === `edge:${edge.kind}:${edge.source}|${edge.target}`) {
      id = `edge:${edge.kind}:${source}|${target}`;
    }
    return {
      ...edge,
      id,
      source,
      target,
      elements: edge.elements.map((key) => this.mapKey(key)).sort(compareElementKeys),
    };
  }
}

const GROUP_PREFIX = "group:";

/**
 * Element key → the summary node of `graph` that folds it: its `summary.elements` and
 * their master-data objects (the `parent` of an attribute group in `model`).
 */
function foldedIn(graph: ViewGraph | undefined, model: CompanyModel): Map<ElementKey, string> {
  const folded = new Map<ElementKey, string>();
  for (const node of graph?.nodes ?? []) {
    for (const key of node.summary?.elements ?? []) {
      folded.set(key, node.id);
      const element = model.elements[key];
      if (element?.kind === "attributeGroup") folded.set(element.parent, node.id);
    }
  }
  return folded;
}

/** Details without journey step numbers: a ghost's would be those of the base's journey. */
function withoutSteps<T extends { readonly steps?: readonly number[] }>(details: T): T {
  if (details.steps === undefined) return details;
  const { steps: _steps, ...rest } = details;
  return rest as T;
}

/** The same elements, label, direction and status (an edge's facts besides its route). */
function sameFacts(edge: ViewEdge, base: ViewEdge): boolean {
  return (
    edge.source === base.source &&
    edge.target === base.target &&
    edge.bidirectional === base.bidirectional &&
    JSON.stringify(edge.elements) === JSON.stringify(base.elements) &&
    JSON.stringify(edge.label) === JSON.stringify(base.label) &&
    JSON.stringify(edge.status) === JSON.stringify(base.status)
  );
}

function byId(a: { readonly id: string }, b: { readonly id: string }): number {
  return compareStrings(a.id, b.id);
}
