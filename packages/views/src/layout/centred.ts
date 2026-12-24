/**
 * The centred arrangement of a context view (`LayoutViewOptions.arrangement: "centred"`, chosen
 * for system contexts only by
 * `contextArrangement`): the view's focus (a department or site at L1, a system at L2) in the
 * middle of the drawing, its neighbours around it, each in its own group or level as in the layered
 * layout, instead of strict top-to-bottom layers. The rules in words are in
 * `notes/cleaner-lines.md` ("Centred context views").
 *
 * - **Units and blocks.** Every card outside a card (with its children) and every collapsed group
 *   is a unit, laid out on its own by the layered layout (`layout`), so cards, headers and lines
 *   inside it look as there. A group lane is a block of its units side by side (at most `ROW_MAX`
 *   in a row), facing the focus; where lines come in from above, its units start after its label
 *   row. A unit outside any lane is a block of its own.
 * - **The focus block.** A focused card in a lane stands in the middle of its lane, its lane
 *   mates in a column left and right of it; a focused lane shows its units in rows (ordered, a few
 *   sweeps, by where their lines go); a focused card outside any lane stands alone.
 * - **Balanced sides.** Every neighbour (block, or mate of the focus card) has a preference: the
 *   share of its lines that run into the focus (positive) or come from it (negative). They are
 *   sorted by it and split into two halves as equal as their number allows (the odd one goes where
 *   its preference points): the half whose lines run into the focus above it (mates: left), the
 *   other below (mates: right). Around a focused lane, or a focused card among mates, the blocks
 *   take only the rows above and below (beyond `ROW_MAX` the last of a row go beside); around a
 *   lone focused card a half of three or more hands its weakest third to the side, the upper
 *   half's to the left, the lower half's to the right.
 * - **Order.** Along a row the blocks follow where their lines meet the focus (x above and below,
 *   y beside), then their preference and id; in a lane, its units the same way; a column of mates
 *   follows whether their other lines go up or down.
 * - **Centre.** The drawing extends as far on each side of the focus as on the other, so the focus
 *   sits in its middle also where one side holds more than the other (or nothing).
 * - **Lines** between units: a line leaves and enters the focus on the side that faces its
 *   neighbour; a neighbour's end takes the side that faces the focus, else one that faces the
 *   other end (`OFF_SIDE` more). The sides are chosen first (`gridRoute` from each side's middle),
 *   then the ends spread along each side in the order that keeps them apart, then the lines are
 *   laid: straight across a gap next to the focus in a channel of their own (`channels`), along a
 *   lane's far side as nested arcs (`arcs`), the others by `gridRoute` on the grid of the
 *   drawing's own lines and the gaps' lanes; never through a card, a lane that holds neither end,
 *   header text or a lane label row. Laid twice (the second time ordered by the first), the one
 *   that crosses less stands.
 * - **Labels** are placed on their lines as in the layered layout (`placeLabels`), keeping
 *   `LABEL_CLEARANCE` from every card, lane border and other label. Where a label finds no such
 *   place or a line no free way, every gap grows by `GROW` (at most `ATTEMPTS` times) and the
 *   drawing is laid again; the attempt with the fewest such problems stands.
 *
 * One step per file in `centred/`, each a function of what the steps before it returned:
 * `context.ts` (lanes, blocks, units, focus), `units.ts` (the units laid out), `sides.ts` (sides
 * and gaps), `placement.ts` (where the units stand), `scene.ts` (what the lines are laid in),
 * `ports.ts` (where they end) and `lines.ts` (their ways). Here: the attempts, the centred drawing
 * and its labels.
 *
 * Deterministic: units, sides and lines are sorted by stable keys; the work is counted
 * (`GRID_BUDGET` per line), never timed (root invariant 2).
 */

import { compareStrings } from "../compare";
import type { ViewBox, ViewGraph, ViewGroup, ViewNode, ViewPoint } from "../types";
import { centredContext, LABEL_CLEARANCE } from "./centred/context";
import { linesOnTheirWays, linesThrough, spentOut, type WayWork } from "./centred/lines";
import { type CentredPlan, placeUnits } from "./centred/placement";
import { boxesOf, moved, openGroups, type PlacedItems, type Scene, sceneOf } from "./centred/scene";
import { balancedSides, baseGaps, type Gaps, widened } from "./centred/sides";
import { type LayoutPart, laidOutUnits, laneOrders } from "./centred/units";
import { ancestors, grown, overlap, within } from "./geometry";
import type { ElkRoute } from "./header-detours";
import { type PlacedLabels, placeLabels } from "./labels";
import type { LabelText } from "./sizes";

/** The drawing's padding (as `elk.padding`). */
const PADDING = 24;
/** Laid again with every gap this much wider while a label or a line has no free place. */
const GROW = 32;
const ATTEMPTS = 3;

/** The centred pass's own work (`LayoutWork`): the ways' expansions and the label places weighed. */
export interface CentredWork {
  gridWork: number;
  labelWork: number;
}

/**
 * The view laid out centred on its focus, or undefined when it has none or nothing around it
 * (then the layered layout stands). `layout` lays out one unit as the layered layout does (and
 * counts its own work); the centred pass adds its own to `work`.
 */
export async function centredLayout(
  graph: ViewGraph,
  layout: LayoutPart,
  labelText: LabelText | undefined,
  work?: CentredWork,
): Promise<ViewGraph | undefined> {
  const context = centredContext(graph, labelText);
  if (context === undefined) return undefined;
  const units = await laidOutUnits(context, layout);
  if (units === undefined) return undefined;
  const laneOrder = await laneOrders(context, layout);
  const sides = balancedSides(context);
  const plan: CentredPlan = { context, units, laneOrder, sides };
  const gaps = baseGaps(context, sides);
  const ways: WayWork = { spent: 0 };
  let labelWork = 0;
  let best: Attempt | undefined;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const result = laidOutWith(plan, widened(gaps, attempt * GROW), ways);
    labelWork += result.labelWork;
    if (best === undefined || result.problems < best.problems) best = result;
    if (result.problems === 0 || spentOut(ways)) break;
  }
  if (work !== undefined) {
    work.gridWork += ways.spent;
    work.labelWork += labelWork;
  }
  return best?.graph;
}

/** The view laid out with one set of gaps. */
interface Attempt {
  readonly graph: ViewGraph;
  /** The lines without a free way and the labels that touch something. */
  readonly problems: number;
  readonly labelWork: number;
}

function laidOutWith(plan: CentredPlan, gaps: Gaps, ways: WayWork): Attempt {
  const scene = sceneOf(plan, placeUnits(plan, gaps));
  const lines = linesOnTheirWays(scene, ways);
  const drawing = centredDrawing(scene, lines.routes);
  const placed = labelsOnLines(scene, drawing);
  return {
    graph: laidOutGraph(plan, drawing, placed.labels),
    problems:
      lines.problems +
      linesThrough(scene, lines.routes) +
      labelsTouching(scene, drawing, placed.labels),
    labelWork: placed.work,
  };
}

/** Every item, line and label where the drawing shows it. */
interface Drawing extends PlacedItems {
  readonly keepOut: readonly ViewBox[];
  readonly width: number;
  readonly height: number;
}

/** The scene with its lines, moved so that it reaches as far on each side of the focus as on the other. */
function centredDrawing(scene: Scene, lines: ReadonlyMap<string, readonly ViewPoint[]>): Drawing {
  const { items, plan, placement } = scene;
  const routes = new Map([...items.routes, ...lines]);
  const focus = items.boxes.get(plan.context.focusId) ?? placement.focusBox;
  const middle = { x: focus.x + focus.width / 2, y: focus.y + focus.height / 2 };
  const all: ViewBox[] = [...items.boxes.values()];
  for (const route of routes.values())
    for (const { x, y } of route) all.push({ x, y, width: 0, height: 0 });
  const reachX = Math.ceil(
    Math.max(...all.map((b) => Math.max(middle.x - b.x, b.x + b.width - middle.x))),
  );
  const reachY = Math.ceil(
    Math.max(...all.map((b) => Math.max(middle.y - b.y, b.y + b.height - middle.y))),
  );
  const dx = Math.round(PADDING + reachX - middle.x);
  const dy = Math.round(PADDING + reachY - middle.y);
  return {
    boxes: new Map([...items.boxes].map(([id, box]) => [id, moved(box, dx, dy)])),
    routes: new Map(
      [...routes].map(([id, route]) => [id, route.map((p) => ({ x: p.x + dx, y: p.y + dy }))]),
    ),
    labels: new Map([...items.labels].map(([id, box]) => [id, moved(box, dx, dy)])),
    keepOut: scene.keepOut.map((box) => moved(box, dx, dy)),
    width: 2 * (reachX + PADDING),
    height: 2 * (reachY + PADDING),
  };
}

/** The labels on their lines, clear of every card, lane border and other label. */
function labelsOnLines({ plan }: Scene, drawing: Drawing): PlacedLabels {
  const { graph, parents, labelSizes, ends } = plan.context;
  const routes = graph.edges.flatMap((edge): ElkRoute[] => {
    const points = drawing.routes.get(edge.id);
    if (points === undefined) return [];
    const { source, target } = ends(edge);
    return [{ id: edge.id, source, target, points }];
  });
  return placeLabels(routes, labelSizes, drawing.labels, {
    boxes: drawing.boxes,
    solid: solidItems(plan),
    keepOut: drawing.keepOut,
    gap: 4,
    parents,
    bounds: { width: drawing.width, height: drawing.height },
    clearance: LABEL_CLEARANCE,
    borders: boxesOf(openGroups(plan.context), drawing.boxes),
  });
}

/** The items a label may not lie on: the cards and the collapsed groups. */
function solidItems({ context }: CentredPlan): ReadonlySet<string> {
  const { nodes, groups } = context.graph;
  return new Set([
    ...nodes.map((node) => node.id),
    ...groups.filter((group) => group.collapsed !== undefined).map((group) => group.id),
  ]);
}

/** How many labels still touch a card, a lane's border or another label. */
function labelsTouching(
  { plan }: Scene,
  drawing: Drawing,
  labels: ReadonlyMap<string, ViewBox>,
): number {
  const { graph, ends, parents } = plan.context;
  const edges = new Map(graph.edges.map((edge) => [edge.id, edge]));
  const solid = [...solidItems(plan)];
  const borders = boxesOf(openGroups(plan.context), drawing.boxes);
  const sorted = [...labels].sort(([a], [b]) => compareStrings(a, b));
  return sorted.filter(([id, box], i) => {
    const room = grown(box, LABEL_CLEARANCE - 1);
    const edge = edges.get(id);
    const drawn = edge === undefined ? undefined : ends(edge);
    const holders = new Set(
      drawn === undefined
        ? []
        : [...ancestors(drawn.source, parents), ...ancestors(drawn.target, parents)],
    );
    const cards = boxesOf(
      solid.filter((other) => !holders.has(other)),
      drawing.boxes,
    );
    return (
      cards.some((card) => overlap(room, card)) ||
      borders.some((border) => overlap(room, border) && !within(room, border)) ||
      sorted.slice(i + 1).some(([, other]) => overlap(room, other))
    );
  }).length;
}

/** The view with the drawing's boxes, routes and labels. */
function laidOutGraph(
  { context, units }: CentredPlan,
  drawing: Drawing,
  labels: ReadonlyMap<string, ViewBox>,
): ViewGraph {
  const { graph } = context;
  const { width, height } = drawing;
  const withBox = <T extends ViewNode | ViewGroup>(item: T): T => {
    const box = drawing.boxes.get(item.id);
    return box === undefined ? item : { ...item, layout: box };
  };
  const uncleared = [
    ...new Set([...units.values()].flatMap((unit) => unit.graph.layout?.uncleared ?? [])),
  ].sort(compareStrings);
  return {
    ...graph,
    nodes: graph.nodes.map(withBox),
    groups: graph.groups.map(withBox),
    edges: graph.edges.map((edge) => {
      const points = drawing.routes.get(edge.id);
      if (points === undefined) return edge;
      const label = labels.get(edge.id);
      return { ...edge, layout: label === undefined ? { points } : { points, label } };
    }),
    layout: { width, height, ...(uncleared.length === 0 ? {} : { uncleared }) },
  };
}
