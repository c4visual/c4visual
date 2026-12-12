import type {
  ProcessDescription,
  ProcessDescriptionFlow,
  ProcessDescriptionNode,
  ProcessLoopSplit,
  ProcessParallelSplit,
  ProcessXorSplit,
} from "@c4visual/model";
import type { BpmnBounds } from "./types";

export interface DraftPoint {
  readonly x: number;
  readonly y: number;
}
export interface DraftEdge {
  readonly points: readonly DraftPoint[];
  readonly label?: BpmnBounds;
}
export interface DraftLayout {
  readonly pool: BpmnBounds;
  readonly lanes: ReadonlyMap<string, BpmnBounds>;
  readonly nodes: ReadonlyMap<string, BpmnBounds>;
  readonly labels: ReadonlyMap<string, BpmnBounds>;
  readonly edges: ReadonlyMap<string, DraftEdge>;
}
const LABEL_WIDTH = 280;
const PAD = 40;
/** The first column's centre in a diagram with gateways. */
const FIRST_CENTER = 320;
/** The gap between two column bands that no corridor widens: two 40-unit turn approaches. */
const MIN_GAP = 80;
/** The spacing of a split's branch corridors leaving its column band, one per branch. */
const CORRIDOR = 32;
const rank = (path: readonly number[]) => (path[0] ?? 0) * 3 + (path[1] ?? 0);
const labelHeight = (text: string) => Math.max(28, Math.ceil(text.length / 21) * 16 + 12);
const taskHeight = (text: string) => Math.max(100, Math.ceil(text.length / 20) * 16 + 40);
const cy = (box: BpmnBounds) => box.y + box.height / 2;
const isSplit = (
  node: ProcessDescriptionNode | undefined,
): node is ProcessXorSplit | ProcessParallelSplit =>
  node?.kind === "xorSplit" || node?.kind === "parallelSplit";
const isGateway = (node: ProcessDescriptionNode) =>
  node.kind !== "noneStart" && node.kind !== "noneEnd" && node.kind !== "task";

/** Lane/column layout for the already validated subset; each graph node is visited once. */
export function layoutDraft(value: ProcessDescription): DraftLayout {
  const byId = new Map(value.nodes.map((node) => [node.id, node]));
  // A loop's repeat flow goes back; columns and tracks follow the forward flows only.
  const repeats = new Set(
    value.nodes.flatMap((node) => (node.kind === "loopSplit" ? [node.repeat.flow] : [])),
  );
  const outgoing = new Map<string, ProcessDescriptionFlow[]>();
  const degree = new Map(value.nodes.map((node) => [node.id, 0]));
  for (const flow of value.flows) {
    if (repeats.has(flow.id)) continue;
    const edges = outgoing.get(flow.source) ?? [];
    edges.push(flow);
    outgoing.set(flow.source, edges);
    degree.set(flow.target, (degree.get(flow.target) ?? 0) + 1);
  }
  const columns = new Map<string, number>();
  const ready = value.nodes.filter((node) => node.kind === "noneStart").map(({ id }) => id);
  for (let at = 0; at < ready.length; at++) {
    const id = ready[at] ?? "";
    for (const edge of outgoing.get(id) ?? []) {
      columns.set(edge.target, Math.max(columns.get(edge.target) ?? 0, (columns.get(id) ?? 0) + 1));
      const left = (degree.get(edge.target) ?? 0) - 1;
      degree.set(edge.target, left);
      if (left === 0) ready.push(edge.target);
    }
  }
  const tracks = new Map<string, number>();
  const branches = new Map<string, { track: number; index: number; count: number }>();
  // Per loop split: the row its repeat flow runs back in, just above the loop's own track.
  const corridors = new Map<string, number>();
  const edgesById = new Map(value.flows.map((edge) => [edge.id, edge]));
  const visit = (
    first: string,
    stop: string | undefined,
    path: readonly number[],
    depth: number,
  ): void => {
    let id = first;
    while (id !== stop) {
      const node = byId.get(id);
      if (!node) return;
      tracks.set(id, rank(path));
      if (node.kind === "noneEnd") return;
      if (isSplit(node)) {
        node.branches.forEach((branch, index) => {
          const child = [...path, index];
          branches.set(branch.flow, { track: rank(child), index, count: node.branches.length });
          visit(edgesById.get(branch.flow)?.target ?? "", node.pairedJoin, child, depth + 1);
        });
        if (node.pairedJoin === undefined) return;
        tracks.set(node.pairedJoin, rank(path));
        id = outgoing.get(node.pairedJoin)?.[0]?.target ?? "";
      } else if (node.kind === "loopJoin") {
        // The repeated part stays on the loop's track. An enclosing loop's corridor lies above
        // a nested one's, so its vertical approaches stay outside the nested span.
        corridors.set(node.loop, rank(path) - 0.4 + 0.1 * depth);
        visit(outgoing.get(id)?.[0]?.target ?? "", node.loop, path, depth + 1);
        tracks.set(node.loop, rank(path));
        const split = byId.get(node.loop);
        id = split?.kind === "loopSplit" ? (edgesById.get(split.exit.flow)?.target ?? "") : "";
      } else id = outgoing.get(id)?.[0]?.target ?? "";
    }
  };
  visit(ready[0] ?? "", undefined, [], 0);
  const laneTracks = new Map(value.lanes.map((lane) => [lane.id, new Set<number>()]));
  for (const node of value.nodes) laneTracks.get(node.lane)?.add(tracks.get(node.id) ?? 0);
  // Empty branches need a reserved corridor too, otherwise their edge would cross the other task.
  for (const flow of value.flows) {
    const source = byId.get(flow.source);
    const branch = branches.get(flow.id);
    if (isSplit(source) && source.pairedJoin === flow.target && branch)
      laneTracks.get(source.lane)?.add(branch.track);
  }
  // A repeat flow runs back in an empty row of the split's lane and, across lanes, of the join's.
  for (const node of value.nodes) {
    const corridor = corridors.get(node.id);
    if (node.kind !== "loopSplit" || corridor === undefined) continue;
    laneTracks.get(node.lane)?.add(corridor);
    laneTracks.get(byId.get(node.join)?.lane ?? "")?.add(corridor);
  }
  const plain = !value.nodes.some(isGateway);
  // Every node and label height below raises the cell; no fixed floor beyond the plain one.
  let halfCell = 60;
  for (const node of value.nodes) {
    if (node.kind === "task") halfCell = Math.max(halfCell, taskHeight(node.name) / 2 + 24);
    else if ("name" in node && node.name)
      halfCell = Math.max(halfCell, 25 + labelHeight(node.name) + 12);
  }
  for (const node of value.nodes)
    for (const branch of node.kind === "xorSplit"
      ? node.branches
      : node.kind === "loopSplit"
        ? [node.repeat, node.exit]
        : [])
      halfCell = Math.max(halfCell, labelHeight(branch.label) + 32);
  const pitch = 2 * halfCell + 60;
  const rows = new Map([...laneTracks].map(([id, used]) => [id, [...used].sort((a, b) => a - b)]));
  const heights = value.lanes.map((lane) =>
    Math.max(
      240,
      plain
        ? Math.max(0, (rows.get(lane.id)?.length ?? 0) - 1) * pitch + 2 * halfCell + 2 * PAD
        : (rows.get(lane.id)?.length ?? 0) * pitch + 2 * PAD,
      lane.name.length * 6 + 80,
    ),
  );
  const totalHeight = heights.reduce((sum, height) => sum + height, 0);
  const extra = Math.max(0, value.name.length * 6 + 80 - totalHeight);
  const laneBoxes = new Map<string, BpmnBounds>();
  let y = 40;
  value.lanes.forEach((lane, index) => {
    const height = (heights[index] ?? 240) + (index === value.lanes.length - 1 ? extra : 0);
    laneBoxes.set(lane.id, { x: 70, y, width: 0, height });
    y += height;
  });
  const trackY = (lane: string, track: number) => {
    const box = laneBoxes.get(lane);
    const list = rows.get(lane) ?? [];
    return (
      (box?.y ?? 40) +
      ((box?.height ?? 240) - list.length * pitch) / 2 +
      (Math.max(0, list.indexOf(track)) + 0.5) * pitch
    );
  };
  // Plain sequences have no branch corridors. Space their complete node/label envelopes
  // with an 80-unit gap, keeping the existing 40-unit vertical routing approach clear.
  // Diagrams with gateways retain their proven band spacing and track geometry unchanged.
  const plainCenters = new Map<number, number>();
  if (plain) {
    const halves = new Map<number, number>();
    for (const node of value.nodes) {
      const column = columns.get(node.id) ?? 0;
      const half = node.kind === "task" ? 150 : "name" in node && node.name ? LABEL_WIDTH / 2 : 18;
      halves.set(column, Math.max(halves.get(column) ?? 0, half));
    }
    let center = 260;
    let previousHalf = 0;
    for (const [column, half] of [...halves].sort(([a], [b]) => a - b)) {
      if (plainCenters.size > 0) center += previousHalf + 80 + half;
      plainCenters.set(column, center);
      previousHalf = half;
    }
  }
  const width = (node: ProcessDescriptionNode) =>
    node.kind === "task" ? 300 : isGateway(node) ? 50 : 36;
  // Diagrams with gateways: each column band is as wide as its nodes and labels (with their
  // track offsets), and the gap after it is as wide as its corridors need (issue #391).
  const gatewayCenters = new Map<number, number>();
  // Per column: the most branches of a split in it. Every split's corridors leave the band
  // right of it, so the answers of the column start after the widest one's (#429).
  const columnBranches = new Map<number, number>();
  for (const node of value.nodes)
    if (isSplit(node)) {
      const column = columns.get(node.id) ?? 0;
      columnBranches.set(column, Math.max(columnBranches.get(column) ?? 0, node.branches.length));
    }
  /** Where the answers of `column`'s gap may start: right of all its splits' corridors. */
  const answersFrom = (column: number, bandRight: number) => {
    const count = columnBranches.get(column);
    return count === undefined ? -Infinity : bandRight + 40 + (count - 1) * CORRIDOR + 20;
  };
  if (!plain) {
    const extents = new Map<number, { left: number; right: number }>();
    const gaps = new Map<number, number>();
    const widen = (column: number, gap: number) =>
      gaps.set(column, Math.max(gaps.get(column) ?? MIN_GAP, gap));
    for (const node of value.nodes) {
      const column = columns.get(node.id) ?? 0;
      const offset = (tracks.get(node.id) ?? 0) * 18;
      const half = Math.max(
        width(node) / 2,
        node.kind !== "task" && "name" in node && node.name ? LABEL_WIDTH / 2 : 0,
      );
      const extent = extents.get(column);
      extents.set(column, {
        left: Math.min(extent?.left ?? Infinity, offset - half),
        right: Math.max(extent?.right ?? -Infinity, offset + half),
      });
      if (isSplit(node)) {
        // The branch corridors leave right of the band, 32 apart, clear of the next band's
        // 40-unit approaches; an exclusive split's answers sit between them and the targets.
        const count = columnBranches.get(column) ?? node.branches.length;
        const corridors = 40 + (count - 1) * CORRIDOR + 20 + 40;
        widen(column, node.kind === "xorSplit" ? corridors + 20 + LABEL_WIDTH : corridors);
      } else if (node.kind === "loopSplit") {
        // Both answers start right of the split (the repeat one 12 right of its centre, the exit
        // one 20 right of its edge), whose centre lies at least half a label inside the band:
        // they end 20 before the next band's 40-unit approach (#429).
        widen(column, 25 + 20 + LABEL_WIDTH / 2 + 20 + 40);
        // Beside a split of the same column they start after its corridors.
        const count = columnBranches.get(column);
        if (count !== undefined) widen(column, 40 + (count - 1) * CORRIDOR + 20 + LABEL_WIDTH + 60);
      }
    }
    let previous: { center: number; right: number } | undefined;
    for (const [column, extent] of [...extents].sort(([a], [b]) => a - b)) {
      const center = previous
        ? previous.center + previous.right + (gaps.get(column - 1) ?? MIN_GAP) - extent.left
        : FIRST_CENTER;
      gatewayCenters.set(column, center);
      previous = { center, right: extent.right };
    }
  }
  const nodeBoxes = new Map<string, BpmnBounds>();
  const labels = new Map<string, BpmnBounds>();
  for (const node of value.nodes) {
    const nodeWidth = width(node);
    const height = node.kind === "task" ? taskHeight(node.name) : nodeWidth;
    const column = columns.get(node.id) ?? 0;
    const centerX = plain
      ? (plainCenters.get(column) ?? 260)
      : (gatewayCenters.get(column) ?? FIRST_CENTER) + (tracks.get(node.id) ?? 0) * 18;
    const centerY = trackY(node.lane, tracks.get(node.id) ?? 0);
    const box = {
      x: centerX - nodeWidth / 2,
      y: centerY - height / 2,
      width: nodeWidth,
      height,
    };
    nodeBoxes.set(node.id, box);
    if (node.kind !== "task" && "name" in node && node.name) {
      const h = labelHeight(node.name);
      labels.set(node.id, {
        x: centerX - LABEL_WIDTH / 2,
        // A split's branches leave downwards; a loop split's repeat flow leaves upwards.
        y: isSplit(node) ? box.y - h - 12 : box.y + box.height + 12,
        width: LABEL_WIDTH,
        height: h,
      });
    }
  }
  // Track offsets differ within each column. Reserve the gap outside the entire band,
  // so crossing lanes never puts a vertical segment through a sibling in that column.
  const bands = new Map<number, { left: number; right: number }>();
  for (const [id, box] of nodeBoxes) {
    const column = columns.get(id) ?? 0;
    const band = bands.get(column);
    const label = labels.get(id);
    bands.set(column, {
      left: Math.min(band?.left ?? Infinity, box.x, label?.x ?? Infinity),
      right: Math.max(
        band?.right ?? -Infinity,
        box.x + box.width,
        label ? label.x + label.width : -Infinity,
      ),
    });
  }
  /**
   * Up from the split's top into its corridor row, back to the left (across lanes through the gap
   * left of the split's column band), and down into the join's top. The answer sits under the
   * corridor, right of the rising segment, clear of the exit flow's label further down.
   */
  const repeatEdge = (split: ProcessLoopSplit, from: BpmnBounds, to: BpmnBounds): DraftEdge => {
    const corridor = corridors.get(split.id) ?? 0;
    const sx = from.x + from.width / 2;
    const jx = to.x + to.width / 2;
    const splitY = trackY(split.lane, corridor);
    const joinY = trackY(byId.get(split.join)?.lane ?? "", corridor);
    const gap = (bands.get(columns.get(split.id) ?? 0)?.left ?? sx) - 20;
    const points: DraftPoint[] = [];
    for (const point of [
      { x: sx, y: from.y },
      { x: sx, y: splitY },
      { x: gap, y: splitY },
      { x: gap, y: joinY },
      { x: jx, y: joinY },
      { x: jx, y: to.y },
    ]) {
      const last = points[points.length - 1];
      if (last && last.x === point.x && last.y === point.y) continue;
      const before = points[points.length - 2];
      // Drop a middle point on a straight run, so a same-lane corridor is one segment.
      if (
        last &&
        before &&
        ((before.x === last.x && last.x === point.x) || (before.y === last.y && last.y === point.y))
      )
        points.pop();
      points.push(point);
    }
    const height = labelHeight(split.repeat.label);
    const column = columns.get(split.id) ?? 0;
    const x = Math.max(sx + 12, answersFrom(column, bands.get(column)?.right ?? sx));
    return { points, label: { x, y: splitY + 14, width: LABEL_WIDTH, height } };
  };
  const edgeBoxes = new Map<string, DraftEdge>();
  for (const flow of value.flows) {
    const from = nodeBoxes.get(flow.source);
    const to = nodeBoxes.get(flow.target);
    if (!from || !to) continue;
    const source = byId.get(flow.source);
    if (source?.kind === "loopSplit" && repeats.has(flow.id)) {
      edgeBoxes.set(flow.id, repeatEdge(source, from, to));
      continue;
    }
    const branch = branches.get(flow.id);
    const sx = from.x + from.width;
    const sy = cy(from);
    const tx = to.x;
    const ty = cy(to);
    const skip = isSplit(source) && source.pairedJoin === flow.target && branch !== undefined;
    const routeY = skip ? trackY(source.lane, branch.track) : ty;
    const sourceRight = bands.get(columns.get(flow.source) ?? 0)?.right ?? sx;
    const targetLeft = bands.get(columns.get(flow.target) ?? 0)?.left ?? tx;
    const turn = branch
      ? sourceRight + 40 + (branch.count - 1 - branch.index) * 32
      : targetLeft - 40;
    const endTurn = skip ? targetLeft - 40 : turn;
    const raw = [
      { x: sx, y: sy },
      { x: turn, y: sy },
      { x: turn, y: routeY },
      { x: endTurn, y: routeY },
      { x: endTurn, y: ty },
      { x: tx, y: ty },
    ];
    const points = raw.filter(
      (point, index) =>
        index === 0 || point.x !== raw[index - 1]?.x || point.y !== raw[index - 1]?.y,
    );
    let label: BpmnBounds | undefined;
    if (source?.kind === "loopSplit") {
      // The exit answer sits above the flow's first horizontal run, right of the split, in the
      // gap the split reserved (#429).
      const name = source.exit.label;
      label = {
        x: Math.max(sx + 20, answersFrom(columns.get(source.id) ?? 0, sourceRight)),
        y: sy - labelHeight(name) - 14,
        width: LABEL_WIDTH,
        height: labelHeight(name),
      };
    } else if (source?.kind === "xorSplit" && branch) {
      const name = source.branches[branch.index]?.label ?? "";
      const fromLabel = labels.get(source.id);
      // Right of the split's corridors, in the gap the split reserved: it ends 20 before the
      // next band's 40-unit approach, where other flows run vertically (#429).
      const left = Math.max(
        answersFrom(columns.get(flow.source) ?? 0, sourceRight),
        (fromLabel ? fromLabel.x + fromLabel.width : sx) + 20,
      );
      label = {
        x: left,
        y: routeY - labelHeight(name) - 14,
        width: LABEL_WIDTH,
        height: labelHeight(name),
      };
    }
    edgeBoxes.set(flow.id, { points, ...(label ? { label } : {}) });
  }
  let right = 0;
  for (const box of [
    ...nodeBoxes.values(),
    ...labels.values(),
    ...[...edgeBoxes.values()].flatMap((edge) => (edge.label ? [edge.label] : [])),
  ])
    right = Math.max(right, box.x + box.width);
  const pool = { x: 40, y: 40, width: right + PAD - 40, height: y - 40 };
  for (const [id, box] of laneBoxes) laneBoxes.set(id, { ...box, width: pool.width - 30 });
  return { pool, lanes: laneBoxes, nodes: nodeBoxes, labels, edges: edgeBoxes };
}
