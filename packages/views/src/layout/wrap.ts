import type { ElkExtendedEdge, ElkNode } from "elkjs/lib/elk-api";
import { compareStrings } from "../compare";

/**
 * Wide rows wrap (readable at company size, 2026-11-17): ELK lays siblings that no edge orders
 * side by side in one layer, so the twenty departments around a company's ERP, or its partners in
 * the ERP's own ISA-95 lane, made one row 3000 to 4000 px wide that fits a canvas only far below
 * the readable zoom. Here such a row is cut into balanced rows, as the capability map's columns
 * are: rows = ceil(width / `WRAP_WIDTH`), per row = ceil(n / rows), in id order, the last
 * row taking the rest. ELK keeps them apart through edges of its own (`wrap:…`, from the i-th
 * item of a row to the i-th of the next), which `layoutView` drops from every result: they are
 * never drawn, never read and never counted.
 *
 * A row is found before ELK runs, from the ELK input alone: the siblings of one parent (and, at
 * the top level, of one partition) on the same step of the longest path along the edges between
 * them. Widths are the input's sizes; a compound's is estimated from its members' rows, its
 * minimum width and its padding. A row wraps only when all of these hold:
 *
 * - it is wider than `WRAP_WIDTH` and holds more than `WRAP_MIN_ITEMS` items;
 * - its items are cards: leaves, or compounds no wider than `WRAP_CARD_WIDTH` (a master-data
 *   object with its attribute group); a zone with its assets or a lane takes its lines inside,
 *   and wrapping it made the drawing larger;
 * - its parent wraps (`layoutView`: the top level and group lanes, never an element card), and
 *   a lane's members are not a mesh: fewer lines join them, besides those of the lane's hub (the
 *   member with the most), than half their number. An opened ISA-95 band of 38 systems joined by
 *   45 lines only got taller.
 *
 * Deterministic: same input, same edges. No example view has such a row, so every example view
 * is laid out as before (the size budget, test/layout-budget.test.ts).
 *
 * The rows are the capability map's approved rule, the width the readable zoom's.
 */

/**
 * The widest row of siblings that stays one row, in px: a 1920 px window's canvas (about
 * 1620 px) shows about 2000 px of the drawing at the readable zoom (`READABLE_ZOOM` 0.8 of
 * diagram-ui), less room for the lanes and lines beside the row.
 */
export const WRAP_WIDTH = 1600;

/**
 * A row wraps only with more items than this: the example's widest row of cards (the nine
 * Stammdaten objects and user lanes above its ERP, L2 Expert, 1900 px) keeps its approved look; a
 * company's hub has twenty and more.
 */
export const WRAP_MIN_ITEMS = 9;

/** The widest compound that wraps with the cards of its row, in px (`CARD_MAX_WIDTH` and more). */
const WRAP_CARD_WIDTH = 400;

/** The id prefix of the edges that keep wrapped rows apart; never part of a view graph. */
export const WRAP_EDGE_PREFIX = "wrap:";

/** Whether an ELK edge id is one of the wrapped rows' own edges. */
export function isWrapEdge(id: string): boolean {
  return id.startsWith(WRAP_EDGE_PREFIX);
}

/**
 * The number of items in each row when `widths` (in order) with `spacing` between them are cut
 * into rows of at most `limit`: one row when they fit, else rows = ceil(width / limit) (more
 * while a row is still wider and holds more than one item), per row = ceil(n / rows).
 */
export function wrapRowLengths(
  widths: readonly number[],
  spacing: number,
  limit: number,
): number[] {
  const n = widths.length;
  if (n === 0) return [];
  const total = widths.reduce((sum, width) => sum + width, 0) + spacing * (n - 1);
  if (total <= limit || n === 1) return [n];
  for (let rows = Math.ceil(total / limit); rows <= n; rows++) {
    const perRow = Math.ceil(n / rows);
    const lengths: number[] = [];
    for (let left = n; left > 0; left -= perRow) lengths.push(Math.min(perRow, left));
    let index = 0;
    const fits = lengths.every((length) => {
      const row = widths.slice(index, index + length);
      index += length;
      return length === 1 || rowWidth(row, spacing) <= limit;
    });
    if (fits) return lengths;
  }
  return widths.map(() => 1);
}

function rowWidth(widths: readonly number[], spacing: number): number {
  return widths.reduce((sum, width) => sum + width, 0) + spacing * Math.max(0, widths.length - 1);
}

/** The left and right padding of an ELK `elk.padding` value ("[top=…,left=…,…]"). */
function sidePadding(padding: string | undefined): number {
  if (padding === undefined) return 0;
  const side = (name: string) =>
    Number(new RegExp(`${name}=(\\d+(?:\\.\\d+)?)`).exec(padding)?.[1] ?? 0);
  return side("left") + side("right");
}

/** The width an ELK input's `elk.nodeSize.minimum` asks for (written `(0, w)` or `(w, 0)`). */
function minimumWidth(node: ElkNode): number {
  const minimum = node.layoutOptions?.["elk.nodeSize.minimum"];
  if (minimum === undefined) return 0;
  const numbers = [...minimum.matchAll(/\d+(?:\.\d+)?/g)].map((match) => Number(match[0]));
  return Math.max(0, ...numbers);
}

interface Sibling {
  readonly node: ElkNode;
  readonly width: number;
}

/**
 * The edges that wrap every row of siblings in the ELK input `root` wider than `limit` that
 * `wraps` (given the parent's id, `root`'s for the top level, and the row's ids), given the input's `edges` (as ELK gets them: turned ones
 * reversed). `rootSpacing` is the space between
 * top-level items, a compound's own `elk.spacing.nodeNode` the space between its members.
 */
export function wrapEdges(
  root: ElkNode,
  edges: readonly ElkExtendedEdge[],
  rootSpacing: number,
  wraps: (parent: string, row: readonly string[]) => boolean,
  limit = WRAP_WIDTH,
): ElkExtendedEdge[] {
  const parents = new Map<string, string>();
  const visit = (node: ElkNode) => {
    for (const child of node.children ?? []) {
      parents.set(child.id, node.id);
      visit(child);
    }
  };
  visit(root);
  /** The path from the root's child down to `id`. */
  const path = (id: string): string[] => {
    const ids = [id];
    for (let parent = parents.get(id); parent !== undefined && parent !== root.id; ) {
      ids.unshift(parent);
      parent = parents.get(parent);
    }
    return ids;
  };
  /** Per parent: the edges between two of its children (the sides of each edge's ends). */
  const between = new Map<string, [string, string][]>();
  for (const edge of edges) {
    const [source] = edge.sources;
    const [target] = edge.targets;
    if (source === undefined || target === undefined) continue;
    const sources = path(source);
    const targets = path(target);
    let i = 0;
    while (i < sources.length && i < targets.length && sources[i] === targets[i]) i++;
    const from = sources[i];
    const to = targets[i];
    if (from === undefined || to === undefined) continue;
    const parent = parents.get(from) ?? root.id;
    between.set(parent, [...(between.get(parent) ?? []), [from, to]]);
  }

  const wrapped: ElkExtendedEdge[] = [];
  /** The estimated width of `node`, wrapping its members' rows on the way. */
  const widthOf = (node: ElkNode, spacing: number): number => {
    const children = node.children ?? [];
    if (children.length === 0) return node.width ?? 0;
    const own = Number(node.layoutOptions?.["elk.spacing.nodeNode"] ?? spacing);
    const links = between.get(node.id) ?? [];
    const rows = siblingRows(node, children, links, own);
    // Members joined among themselves are laid out along their lines, and a wrapped row only
    // makes such a group taller (an opened ISA-95 band of 38 systems with 45 lines between
    // them): a group wraps only while fewer lines join its members than half their number.
    const sparse = node === root || meshLinks(links) * 2 < children.length;
    let widest = 0;
    for (const [key, row] of rows) {
      // Only rows of cards wrap: a wide compound (a zone with its assets, a lane) takes its
      // lines inside, and wrapping it made the drawing larger; a card with a part or two in it
      // (a master-data object with its attribute group) is a card.
      const cards = row.every(
        (sibling) => (sibling.node.children ?? []).length === 0 || sibling.width <= WRAP_CARD_WIDTH,
      );
      const lengths =
        sparse &&
        cards &&
        row.length > WRAP_MIN_ITEMS &&
        wraps(
          node.id,
          row.map((sibling) => sibling.node.id),
        )
          ? wrapRowLengths(
              row.map((s) => s.width),
              own,
              limit,
            )
          : [row.length];
      let index = 0;
      let previous: Sibling[] | undefined;
      lengths.forEach((length, n) => {
        const items = row.slice(index, index + length);
        index += length;
        widest = Math.max(
          widest,
          rowWidth(
            items.map((s) => s.width),
            own,
          ),
        );
        if (previous !== undefined) {
          items.forEach((item, i) => {
            const above = previous?.[Math.min(i, (previous?.length ?? 1) - 1)];
            if (above === undefined) return;
            wrapped.push({
              id: `${WRAP_EDGE_PREFIX}${node.id}:${key}:${n}:${i}`,
              sources: [above.node.id],
              targets: [item.node.id],
            });
          });
        }
        previous = items;
      });
    }
    const padding = node === root ? 0 : sidePadding(node.layoutOptions?.["elk.padding"]);
    return Math.max(minimumWidth(node), widest + padding);
  };
  /** The rows of `node`'s children: by partition (top level) and step of the longest path. */
  const siblingRows = (
    node: ElkNode,
    children: readonly ElkNode[],
    links: readonly [string, string][],
    spacing: number,
  ): [string, Sibling[]][] => {
    const siblings = children
      .map((child) => ({ node: child, width: widthOf(child, spacing) }))
      .sort((a, b) => compareStrings(a.node.id, b.node.id));
    const partition = (id: string) =>
      node === root
        ? Number(
            children.find((child) => child.id === id)?.layoutOptions?.[
              "elk.partitioning.partition"
            ] ?? 0,
          )
        : 0;
    const steps = longestPath(
      siblings.map((s) => s.node.id),
      links.filter(([from, to]) => partition(from) === partition(to)),
    );
    const rows = new Map<string, Sibling[]>();
    for (const sibling of siblings) {
      const id = sibling.node.id;
      const key = `${partition(id)}.${steps.get(id) ?? 0}`;
      rows.set(key, [...(rows.get(key) ?? []), sibling]);
    }
    return [...rows].sort(([a], [b]) => compareStrings(a, b));
  };
  widthOf(root, rootSpacing);
  return wrapped.sort((a, b) => compareStrings(a.id, b.id));
}

/**
 * The links among a parent's members that do not touch its hub (the member with the most links,
 * the first by id on a tie): a focus's partners in its own lane are joined through it alone.
 */
function meshLinks(links: readonly [string, string][]): number {
  const degree = new Map<string, number>();
  for (const [from, to] of links) {
    degree.set(from, (degree.get(from) ?? 0) + 1);
    degree.set(to, (degree.get(to) ?? 0) + 1);
  }
  let hub: string | undefined;
  for (const [id, count] of [...degree].sort(([a], [b]) => compareStrings(a, b))) {
    if (hub === undefined || count > (degree.get(hub) ?? 0)) hub = id;
  }
  return links.filter(([from, to]) => from !== hub && to !== hub).length;
}

/**
 * The step of every id on the longest path along `links` (from the sources); a link that closes
 * a cycle (found depth-first in id order) is left out.
 */
function longestPath(
  ids: readonly string[],
  links: readonly [string, string][],
): Map<string, number> {
  const out = new Map<string, string[]>();
  for (const [from, to] of links) {
    if (from === to) continue;
    out.set(from, [...(out.get(from) ?? []), to]);
  }
  for (const targets of out.values()) targets.sort(compareStrings);
  const state = new Map<string, "open" | "done">();
  const order: string[] = [];
  const acyclic = new Map<string, string[]>();
  const visit = (id: string) => {
    state.set(id, "open");
    for (const next of out.get(id) ?? []) {
      const seen = state.get(next);
      if (seen === "open") continue;
      acyclic.set(id, [...(acyclic.get(id) ?? []), next]);
      if (seen === undefined) visit(next);
    }
    state.set(id, "done");
    order.push(id);
  };
  for (const id of ids) if (!state.has(id)) visit(id);
  const steps = new Map<string, number>(ids.map((id) => [id, 0]));
  for (const id of order.reverse()) {
    for (const next of acyclic.get(id) ?? []) {
      steps.set(next, Math.max(steps.get(next) ?? 0, (steps.get(id) ?? 0) + 1));
    }
  }
  return steps;
}
