import { compareStrings } from "../compare";

/**
 * The rows of the top-level items (groups, bands, nodes without a group) that `layoutView` hands
 * ELK as partitions.
 *
 * ELK's network-simplex layering puts a top-level item as close to its neighbours as an edge
 * allows: one layer for an edge without a label, two for an edge with a label (ELK puts the label
 * in a layer of its own). So which edges have labels decided how the drawing is layered, and a
 * small change to the labels (Management's text-only labels on demand; two-line labels) laid
 * out views a layer or two deeper: Kunde, Vertrieb and Konstruktion each on a layer of their own
 * above the ERP's department, the external group on its own top layer. ELK's partitions only order
 * the layers, they do not keep items of one partition on one layer.
 *
 * So the rows come from here, from the edges between top-level items alone:
 *
 * - **Bands:** an edge between two bands runs from the external group (band 0) and from org
 *   content (1) down to ISA-95 level 4 (2), 3 (3) and 2–0 (4). Every item of a band from 1 on
 *   lies below every item of a lower band from 1 on. The external group has no row of its own:
 *   it shares the top row with the items that only send, beside them, as the external column of
 *   the approved designs (docs/design/README.md).
 * - **Within a band**, the edges keep their direction; a cycle (a department that uses the ERP
 *   and gets an interface from it) is broken by ELK's own greedy heuristic (Eades et al.):
 *   sources first, sinks last, else the item with the most outgoing edges.
 * - **Rows:** every item lies one row below the lowest item it gets an edge from (longest path
 *   from the sources), and at least on its band's first row.
 * - **Label rows:** when an edge with a label runs from one row to the next, ELK puts the label
 *   on a layer between them. Every other edge between those two rows gets a label of no size
 *   (`spacers`), so its target is kept on the row below that layer, beside the label's target,
 *   instead of moving up onto it.
 *
 * Edges that run against the rows are handed to ELK turned (`turned`), so ELK never leads one out
 * of the bottom of a group into the top of a group above it.
 */
export interface RowItem {
  readonly id: string;
  /** 0 external, 1 org content, 2 ISA-95 level 4, 3 level 3, 4 levels 2–0. */
  readonly band: number;
}

export interface RowEdge {
  readonly id: string;
  /** The top-level items the edge's source and target lie in (or are). */
  readonly source: string;
  readonly target: string;
  /** ELK gets a label for it: text, journey steps or badges. */
  readonly labelled: boolean;
}

export interface Rows {
  /** The row of every top-level item: its ELK partition. */
  readonly rows: ReadonlyMap<string, number>;
  /** Edges that run up the rows as derived: ELK gets them from their target to their source. */
  readonly turned: ReadonlySet<string>;
  /** Edges without a label that ELK gets a label of no size for (see "Label rows"). */
  readonly spacers: ReadonlySet<string>;
}

/** The rows of `items` from the `edges` between them (edges inside one item are left out). */
export function topLevelRows(items: readonly RowItem[], edges: readonly RowEdge[]): Rows {
  const bands = new Map(items.map((item) => [item.id, item.band]));
  const ids = [...bands.keys()].sort(compareStrings);
  const between = [...edges]
    .filter((e) => e.source !== e.target && bands.has(e.source) && bands.has(e.target))
    .sort((a, b) => compareStrings(a.id, b.id));

  // Same-band edges keep their direction unless they close a cycle (greedy order of the band).
  const position = greedyOrder(
    ids,
    between.filter((e) => bands.get(e.source) === bands.get(e.target)),
  );
  const down = (edge: RowEdge): boolean => {
    const from = bands.get(edge.source) ?? 0;
    const to = bands.get(edge.target) ?? 0;
    if (from !== to) return from < to;
    return (position.get(edge.source) ?? 0) < (position.get(edge.target) ?? 0);
  };
  const arcs = between.map((edge) =>
    down(edge)
      ? { edge, from: edge.source, to: edge.target }
      : { edge, from: edge.target, to: edge.source },
  );

  const predecessors = new Map<string, string[]>();
  for (const { from, to } of arcs) predecessors.set(to, [...(predecessors.get(to) ?? []), from]);
  const rows = new Map<string, number>();
  const byBand = [...new Set(bands.values())].sort((a, b) => a - b);
  let bottom = -1;
  for (const band of byBand) {
    const floor = band >= 2 ? bottom + 1 : 0;
    // Items of the band in the greedy order: every same-band predecessor comes first.
    const members = ids
      .filter((id) => bands.get(id) === band)
      .sort((a, b) => (position.get(a) ?? 0) - (position.get(b) ?? 0));
    for (const id of members) {
      let row = floor;
      for (const from of predecessors.get(id) ?? []) row = Math.max(row, (rows.get(from) ?? 0) + 1);
      rows.set(id, row);
    }
    if (band >= 1) for (const id of members) bottom = Math.max(bottom, rows.get(id) ?? 0);
  }

  const rowOf = (id: string) => rows.get(id) ?? 0;
  const labelRows = new Set(
    arcs.filter(({ edge, from, to }) => edge.labelled && rowOf(to) === rowOf(from) + 1),
  );
  const labelled = new Set([...labelRows].map(({ from }) => rowOf(from)));
  const spacers = new Set(
    arcs
      .filter(
        ({ edge, from, to }) =>
          !edge.labelled && rowOf(to) === rowOf(from) + 1 && labelled.has(rowOf(from)),
      )
      .map(({ edge }) => edge.id),
  );
  const turned = new Set(
    arcs.filter(({ edge, from }) => from !== edge.source).map((a) => a.edge.id),
  );
  return { rows, turned, spacers };
}

/**
 * Eades, Lin and Smyth's greedy heuristic for a small feedback arc set, as ELK's `GREEDY` cycle
 * breaker: sinks go last, sources first, else the item with the largest out- minus in-degree
 * (edges counted with their multiplicity), ties by id. Returns every id's position in the order;
 * an edge from a later to an earlier item closes a cycle.
 */
function greedyOrder(ids: readonly string[], edges: readonly RowEdge[]): Map<string, number> {
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, string[]>();
  for (const edge of edges) {
    outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge.target]);
    incoming.set(edge.target, [...(incoming.get(edge.target) ?? []), edge.source]);
  }
  const left = new Set(ids);
  const degree = (id: string, map: Map<string, string[]>) =>
    (map.get(id) ?? []).filter((other) => left.has(other)).length;
  const first: string[] = [];
  const last: string[] = [];
  while (left.size > 0) {
    let changed = true;
    while (changed) {
      changed = false;
      for (const id of [...left]) {
        if (degree(id, outgoing) === 0) {
          last.unshift(id);
          left.delete(id);
          changed = true;
        }
      }
      for (const id of [...left]) {
        if (degree(id, incoming) === 0) {
          first.push(id);
          left.delete(id);
          changed = true;
        }
      }
    }
    let best: string | undefined;
    let bestDelta = Number.NEGATIVE_INFINITY;
    for (const id of left) {
      const delta = degree(id, outgoing) - degree(id, incoming);
      if (delta > bestDelta) {
        best = id;
        bestDelta = delta;
      }
    }
    if (best !== undefined) {
      first.push(best);
      left.delete(best);
    }
  }
  return new Map([...first, ...last].map((id, i) => [id, i]));
}

/**
 * The rows of an overview whose top-level items are all collapsed groups (readable at company
 * size, 2026-11-17): their lines are bundles, drawn without direction, so the rows need
 * not follow the edges' direction, and `topLevelRows` stacked the departments of a company of 20
 * seven rows deep along the chain of its interfaces, 2100 × 1400 px with lines across all rows.
 * Here the items of each band are packed into as few rows as their widths allow (`limit` wide,
 * `spacing` apart), no two items with a line between them on one row (ELK would put one below
 * the other): the item with the most lines first (id on a tie), each into the row with room and
 * none of its partners that lies nearest the rows of its partners placed so far (the middle row
 * for the first, the upper on a tie). When an item fits no row, the band gets a row more and is
 * packed again. Every edge then runs down the rows (`turned`: those handed to ELK the other way
 * round); no spacers. Deterministic: sorted by id, no randomness.
 */
export function packedRows(
  items: readonly (RowItem & { readonly width: number })[],
  edges: readonly RowEdge[],
  spacing: number,
  limit: number,
): Rows {
  const ids = items.map((item) => item.id).sort(compareStrings);
  const byId = new Map(items.map((item) => [item.id, item]));
  const partners = new Map<string, Set<string>>(ids.map((id) => [id, new Set()]));
  for (const edge of edges) {
    if (edge.source === edge.target || !byId.has(edge.source) || !byId.has(edge.target)) continue;
    partners.get(edge.source)?.add(edge.target);
    partners.get(edge.target)?.add(edge.source);
  }
  const rows = new Map<string, number>();
  let next = 0;
  for (const band of [...new Set(items.map((item) => item.band))].sort((a, b) => a - b)) {
    const members = ids
      .filter((id) => byId.get(id)?.band === band)
      .sort(
        (a, b) =>
          (partners.get(b)?.size ?? 0) - (partners.get(a)?.size ?? 0) || compareStrings(a, b),
      );
    const total = members.reduce((sum, id) => sum + (byId.get(id)?.width ?? 0) + spacing, 0);
    for (let count = Math.max(1, Math.ceil(total / limit)); ; count++) {
      const packed = packBand(members, count);
      if (packed === undefined) continue;
      for (const [id, row] of packed) rows.set(id, next + row);
      next += count;
      break;
    }
  }

  function packBand(members: readonly string[], count: number): Map<string, number> | undefined {
    const used = Array.from({ length: count }, () => 0);
    const placed = new Map<string, number>();
    const middle = (count - 1) / 2;
    for (const id of members) {
      const width = (byId.get(id)?.width ?? 0) + spacing;
      const near = [...(partners.get(id) ?? [])].flatMap((other) => {
        const row = placed.get(other);
        return row === undefined ? [] : [row];
      });
      let best: number | undefined;
      let bestCost = Number.POSITIVE_INFINITY;
      for (let row = 0; row < count; row++) {
        const fits = used[row] === 0 || (used[row] ?? 0) + width <= limit + spacing;
        if (!fits) continue;
        if ([...(partners.get(id) ?? [])].some((other) => placed.get(other) === row)) continue;
        const cost =
          near.length === 0
            ? Math.abs(row - middle)
            : near.reduce((sum, other) => sum + Math.abs(other - row), 0);
        if (cost < bestCost) {
          best = row;
          bestCost = cost;
        }
      }
      if (best === undefined) return undefined;
      placed.set(id, best);
      used[best] = (used[best] ?? 0) + width;
    }
    return placed;
  }

  const rowOf = (id: string) => rows.get(id) ?? 0;
  const turned = new Set(
    edges.filter((edge) => rowOf(edge.source) > rowOf(edge.target)).map((edge) => edge.id),
  );
  return { rows, turned, spacers: new Set() };
}
