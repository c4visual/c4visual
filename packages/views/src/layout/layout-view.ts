import type { ElkExtendedEdge, ElkLabel, ElkNode, LayoutOptions } from "elkjs/lib/elk-api";
import { drawnEnds } from "../bundle-edges";
import { compareStrings } from "../compare";
import type {
  ViewBadge,
  ViewBox,
  ViewEdge,
  ViewEdgeLayout,
  ViewGraph,
  ViewGroup,
  ViewNode,
  ViewPoint,
} from "../types";
import { withoutBacktracks, withoutStubs } from "./backtracks";
import { layoutCapabilityMap } from "./capability-columns";
import { centredLayout } from "./centred";
import {
  cardBox,
  childrenBelowText,
  clearHeaders,
  compoundPadding,
  type DetourCard,
  detourLevels,
  detourRoom,
  type ElkRoute,
  type HeaderClearance,
  lanePadding,
} from "./header-detours";
import { placeLabels } from "./labels";
import { layoutLineage } from "./lineage-columns";
import { layoutProcessMap } from "./process-map-columns";
import { packedRows, type RowEdge, type RowItem, type Rows, topLevelRows } from "./rows";
import { shortcutRoutes } from "./shortcuts";
import {
  cardContentWidth,
  cardWidth,
  collapsedGroupSize,
  compoundHeaderBoxes,
  compoundHeaderHeight,
  type EdgeLabelContent,
  edgeLabelSize,
  emptyGroupSize,
  hasEdgeLabel,
  type LabelText,
  laneLabelBox,
  laneMinWidth,
  nodeSize,
  titleBadgeRoom,
} from "./sizes";
import { joinTrunks, type TrunkEnds } from "./trunks";
import { isWrapEdge, WRAP_WIDTH, wrapEdges } from "./wrap";

/** The part of the elkjs API `layoutView` uses. Every `ELK` instance has it. */
export interface LayoutEngine {
  layout(graph: ElkNode): Promise<ElkNode>;
}

export interface LayoutViewOptions {
  /**
   * The ELK instance. Default: elkjs' bundled build, loaded on first use; it runs in Node and,
   * inside a Web Worker, off the main thread. Pass `new ELK({ workerUrl })` from
   * `elkjs/lib/elk-api.js` to let ELK start its own worker instead.
   */
  readonly engine?: LayoutEngine;
  /**
   * The display text of a label in the language the view is shown in (apps/web passes
   * i18next's). With it, heatmap tiles, edge labels, badges and summary cards are as wide as their
   * text in that language, deterministic per language; without it, generated labels (i18n keys)
   * are sized by nominal lengths that cover every translation.
   */
  readonly labelText?: LabelText;
  /**
   * Called once with what the layout took, when it is done: tests bound a view's cost by
   * it, since it is the same on every machine and time is not.
   */
  readonly onWork?: (work: LayoutWork) => void;
  /**
   * How a landscape with a focus (the context of a department, site or system) or a data model's
   * star is arranged: `layered` (the default) top-down in layers; `centred` the focus in the
   * middle and its neighbours around it (`centred.ts`; `contextArrangement` picks it). Every
   * other view is laid out in layers either way.
   */
  readonly arrangement?: "layered" | "centred";
  /**
   * The canvas the view is drawn in, in px at zoom 1: the capability map chooses its
   * column count by it and fills its width (`capability-columns.ts`; apps/web passes its panel's
   * width and the height the window leaves it). Without them the map takes the aspect of
   * `CAPABILITY_MAP_WIDTH` × `CAPABILITY_MAP_HEIGHT` with its columns at their narrowest. The
   * process map's stage columns grow to fill `width` (`process-map-columns.ts`). Every other view
   * ignores them.
   */
  readonly width?: number;
  readonly height?: number;
}

/** What one `layoutView` call took: counts of its own work, never time. */
export interface LayoutWork {
  /** ELK runs; a run repeated without post-compaction (`withRetry`) counts twice. */
  readonly elkRuns: number;
  /** The candidate ways its header-detour passes weighed (`DETOUR_BUDGET` at most per pass). */
  readonly detourWork: number;
  /** The candidate shapes its shortcut passes weighed (`SHORTCUT_BUDGET` at most per pass). */
  readonly shortcutWork: number;
  /** The label places its label passes weighed (`LABEL_BUDGET` at most per pass). */
  readonly labelWork: number;
  /** The candidate joins its trunk passes weighed (`TRUNK_BUDGET` at most per pass). */
  readonly trunkWork: number;
  /**
   * The expansions its centred arrangement's ways took (`centred.ts`, at most its own budget over
   * every attempt); 0 for a layered layout.
   */
  readonly gridWork: number;
}

/** No work yet. */
function noWork(): Layouter["work"] {
  return { elkRuns: 0, detourWork: 0, shortcutWork: 0, labelWork: 0, trunkWork: 0, gridWork: 0 };
}

/** What every ELK run of one `layoutView` call uses: the engine and the labels' texts. */
interface Layouter {
  readonly engine: LayoutEngine;
  readonly labelText: LabelText | undefined;
  /** The call's work so far (`LayoutWork`). */
  readonly work: {
    elkRuns: number;
    detourWork: number;
    shortcutWork: number;
    labelWork: number;
    trunkWork: number;
    gridWork: number;
  };
}

/**
 * Fixed options (deterministic layout; never derived from the environment). Layered top-down,
 * across group boundaries (`INCLUDE_CHILDREN`), orthogonal edges, absolute coordinates.
 * Partitions keep the top-level items in order: the bands (external, then org content, ISA-95
 * level 4, 3, 2–0) or a landscape's rows (`rows.ts`).
 * Compact: network-simplex node placement and edge-length post-compaction pull the layers
 * together, 32px between the top-level layers (groups and bands).
 */
export const ELK_LAYOUT_OPTIONS: Readonly<LayoutOptions> = {
  "elk.algorithm": "layered",
  "elk.direction": "DOWN",
  "elk.hierarchyHandling": "INCLUDE_CHILDREN",
  "elk.edgeRouting": "ORTHOGONAL",
  "elk.randomSeed": "1",
  "elk.partitioning.activate": "true",
  "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
  "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
  "elk.layered.compaction.postCompaction.strategy": "EDGE_LENGTH",
  "elk.layered.spacing.nodeNodeBetweenLayers": "32",
  "elk.layered.spacing.edgeNodeBetweenLayers": "20",
  "elk.layered.spacing.edgeEdgeBetweenLayers": "16",
  "elk.spacing.nodeNode": "32",
  "elk.spacing.edgeNode": "24",
  "elk.spacing.edgeEdge": "16",
  "elk.spacing.edgeLabel": "4",
  "elk.edgeLabels.placement": "CENTER",
  "elk.padding": "[top=24,left=24,bottom=24,right=24]",
  "elk.json.shapeCoords": "ROOT",
  "elk.json.edgeCoords": "ROOT",
};

/**
 * Spacing inside a group or a compound element card: ELK's own layered defaults, written
 * out so they are a documented choice and not an accident. ELK reads spacing per graph, also with
 * `INCLUDE_CHILDREN`, so `ELK_LAYOUT_OPTIONS` spaces only the top-level items (groups, bands,
 * rows); inside a compound the members sit closer together, which keeps groups and cards compact.
 * What audiences see changes only with an approved look, so the drawn look stays as it is.
 */
export const COMPOUND_SPACING_OPTIONS: Readonly<LayoutOptions> = {
  "elk.layered.spacing.nodeNodeBetweenLayers": "20",
  "elk.layered.spacing.edgeNodeBetweenLayers": "14",
  "elk.layered.spacing.edgeEdgeBetweenLayers": "14",
  "elk.spacing.nodeNode": "20",
  "elk.spacing.edgeNode": "16",
  "elk.spacing.edgeEdge": "14",
  "elk.spacing.edgeLabel": "2",
};

const POST_COMPACTION = "elk.layered.compaction.postCompaction.strategy";

/**
 * A large view: more than this many nodes, groups and edges together. The example's
 * largest view has 66 (the Stammdaten map of all objects; its largest landscape 53), a company of
 * 70 systems about 220 on its expanded L0, one of 140 systems 400 to 550. One ELK run of such a
 * view takes from half a second to several seconds (the layout across group boundaries grows
 * faster than the view), and a view below the mark takes up to 2 × 6 runs for each of up to three
 * layerings. So a large view is laid out once, with the cheaper choices below:
 *
 * - ELK's own layering only: neither the rows of `rows.ts` nor the bands aligned up are tried
 *   (each costs a settled sequence, to replace a drawing only where it zooms out 5 % less);
 * - no second settle for edges between siblings that turn back;
 * - at most `LARGE_LAYOUT_RUNS` ELK runs instead of `MAX_LAYOUT_RUNS`;
 * - no edge-length post-compaction (`LARGE_VIEW_OPTIONS`): it costs about a fifth of a run, and
 *   it is what throws on large graphs (`withRetry`), after most of the run's time;
 * - node placement by linear segments instead of network simplex (`LARGE_VIEW_OPTIONS`): network
 *   simplex is what a landscape by department spends its ELK time on (measured on 69 and 137
 *   systems: 0.9 to 5 s a run, against 0.3 to 1.8 s), and the view comes out about as wide
 *   (between 15 % narrower and twice as wide; Brandes-Köpf: 1.2 to 2.4 times as wide).
 *
 * Cheaper ELK options and fewer runs above a size threshold, and the look of small diagrams stays
 * as it is: the mark lies at three times the example's largest
 * landscape, so the example's budgets and golden layouts are untouched, and a view above it is
 * panned and zoomed anyway (it does not fit the canvas at a readable size).
 */
export const LARGE_VIEW_ITEMS = 160;

/**
 * The ELK runs of a large view (`LARGE_VIEW_ITEMS`): the first one, one with the edges turned
 * that point up (they would loop around the whole drawing), and one for the room the cards
 * and lanes then ask for (`clearHeaders`). What a further run would settle stays as it is, the
 * cards and lanes still short of room named in `layout.uncleared`.
 */
const LARGE_LAYOUT_RUNS = 3;

/**
 * `ELK_LAYOUT_OPTIONS` for a large view (`LARGE_VIEW_ITEMS`): without post-compaction, node
 * placement by linear segments.
 */
const LARGE_NODE_PLACEMENT = "LINEAR_SEGMENTS";

export const LARGE_VIEW_OPTIONS: Readonly<LayoutOptions> = {
  ...Object.fromEntries(
    Object.entries(ELK_LAYOUT_OPTIONS).filter(([key]) => key !== POST_COMPACTION),
  ),
  "elk.layered.nodePlacement.strategy": LARGE_NODE_PLACEMENT,
};

/**
 * The engine with one retry per run. ELK 0.12's edge-length post-compaction throws on
 * some graphs ("Invalid hitboxes for scanline constraint calculation": a landscape by department
 * of 70 systems, one expanded department of twelve cards): the same graph always, so reloading
 * never helped. Such a run is repeated on a copy of the graph without that option, on the root
 * and on every compound; a graph without the option, or a second failure, throws as before. Same
 * graph, same failure, same second run: the layout stays deterministic, and a graph that does not
 * throw is laid out exactly as before. `onRun` is called for every run handed to the engine.
 */
export function withRetry(engine: LayoutEngine, onRun: () => void = () => {}): LayoutEngine {
  return {
    async layout(graph) {
      onRun();
      // The copy first: ELK writes its result into the graph it is given.
      const plain = withoutPostCompaction(graph);
      try {
        return await engine.layout(graph);
      } catch (error) {
        if (plain === undefined) throw error;
        onRun();
        return engine.layout(plain);
      }
    },
  };
}

/** A copy of an ELK graph without post-compaction; undefined if nothing in it asks for it. */
function withoutPostCompaction(graph: ElkNode): ElkNode | undefined {
  let found = false;
  const copy = (node: ElkNode): ElkNode => {
    const { layoutOptions, children, edges, labels, ...rest } = node;
    const options = { ...layoutOptions };
    if (POST_COMPACTION in options) found = true;
    delete options[POST_COMPACTION];
    return {
      ...rest,
      ...(layoutOptions === undefined ? {} : { layoutOptions: options }),
      ...(children === undefined ? {} : { children: children.map(copy) }),
      ...(labels === undefined ? {} : { labels: labels.map((label) => ({ ...label })) }),
      ...(edges === undefined
        ? {}
        : {
            edges: edges.map((edge) => ({
              ...edge,
              sources: [...edge.sources],
              targets: [...edge.targets],
              ...(edge.labels === undefined
                ? {}
                : { labels: edge.labels.map((label) => ({ ...label })) }),
            })),
          }),
    };
  };
  const plain = copy(graph);
  return found ? plain : undefined;
}

let bundled: Promise<LayoutEngine> | undefined;

function bundledEngine(): Promise<LayoutEngine> {
  bundled ??= import("elkjs/lib/elk.bundled.js").then((module) => new module.default());
  return bundled;
}

/**
 * At most this many ELK runs per settled sequence (`settledRunWith`): the first one, then one per
 * round of turned edges (`upwardEdges`) and one per round of room for compound cards and lanes
 * (`clearHeaders`; a card whose children lie below its text gets its room without one,
 * `roomBelowText`). When edges still point up after the last one, the sequence keeps the latest
 * run with the fewest of them (`fewestUpward`). A card or lane still short of room then is
 * reported on the graph's layout (`uncleared`). A layering settles once, and a second time
 * where ELK leads an edge between siblings back (`siblingsTurningBack`), so one layering
 * takes at most 2 × `MAX_LAYOUT_RUNS` runs. A large view takes `LARGE_LAYOUT_RUNS` in all
 * (`LARGE_VIEW_ITEMS`).
 */
const MAX_LAYOUT_RUNS = 6;

/** The ELK runs a settled sequence may take (`MAX_LAYOUT_RUNS`; a large view's fewer). */
function maxRuns(structure: Structure): number {
  return structure.large ? LARGE_LAYOUT_RUNS : MAX_LAYOUT_RUNS;
}

/**
 * The work a view below the large-view mark may spend on its ELK runs, in items × runs (an ELK
 * run costs about as much as the view has nodes, groups and edges; readable at company size,
 * 2026-11-17). The example's views spend at most 400 (50 items in 8 runs), so they are laid out
 * as before; a view just under the mark (157 items: the demo company's ISA-95 landscape opened,
 * Expert) spent 8 runs, about 3.5 s, against 1.4 s for a view just over it in its three. Within
 * the budget a view takes four runs of 160 items: at least the large view's three
 * (`LARGE_LAYOUT_RUNS`), more while the work allows, and tries the further layerings (rows,
 * packed rows, aligned bands, siblings turned) only while one more run fits. So the work rises
 * smoothly with the size, without a step at the mark: decided by work, not by a hard count of
 * items, and the work is a count, never time.
 */
export const LAYOUT_WORK_BUDGET = 640;

/** Whether a sequence that has taken `runs` ELK runs may take one more (`LAYOUT_WORK_BUDGET`). */
function mayRunAgain(layouter: Layouter, structure: Structure, runs: number): boolean {
  if (runs >= maxRuns(structure)) return false;
  return (
    structure.large || layouter.work.elkRuns < LARGE_LAYOUT_RUNS || affordable(layouter, structure)
  );
}

/** Whether one more ELK run stays within `LAYOUT_WORK_BUDGET` (never for a large view). */
function affordable(layouter: Layouter, structure: Structure): boolean {
  return !structure.large && withinWorkBudget(structure.items, layouter.work.elkRuns);
}

/**
 * Whether a view of `items` nodes, groups and edges that has taken `runs` ELK runs may take one
 * more within `LAYOUT_WORK_BUDGET`.
 */
export function withinWorkBudget(items: number, runs: number): boolean {
  return (runs + 1) * items <= LAYOUT_WORK_BUDGET;
}

/**
 * Computes positions for a derived graph with elkjs and returns a copy with `layout` set on the
 * graph, every node, group and edge. Deterministic: items are handed to ELK sorted by id with
 * fixed options, so the same graph always gets the same positions (rounded to whole px). The
 * capability map is the exception: its value-chain columns are placed arithmetically for
 * `options.width` (`capability-columns.ts`), without ELK.
 *
 * ELK leads an edge out of a compound (group, card with children) at the bottom and into one at
 * the top, so an edge between compounds that points up (MES → ERP in the ISA-95 bands) loops
 * around the whole drawing. Such edges are handed to ELK turned around in a further run, and
 * their routes are turned back; the drawing is the same edge, without the loop. So are edges
 * between siblings that ELK leads down and back up, where that leaves the view no larger;
 * the routes that still go back on themselves lose their loops and stubs (`backtracks.ts`).
 *
 * A landscape is laid out twice: with ELK's own layering (every top-level item in its band) and
 * with the rows of `rows.ts`. The rows replace ELK's layering when the view, as drawn after
 * the runs for detour room, then zooms out at least 5 % less to fit the canvas, and leads
 * no more routes back up. Labels of no size keep
 * the rows level; where they make ELK lead a route back up, the rows go without them. A view
 * grouped by ISA-95 level is laid out once more with the layering kept, its bands' members
 * aligned up (`ALIGNED_UP_BAND_OPTIONS`); that replaces it on the same terms.
 *
 * Routes into the children of a compound element card keep the card's header text free: they
 * cross the empty part of the header, shift past the text or go around the header
 * (`header-detours.ts`). A card gets room for detours only when a route into it can do neither of
 * the first two: in the same run when its children lie below its text wherever ELK puts them
 * (`roomBelowText`), else in a further run. Routes keep the label of a group lane free the same
 * way: they shift past it or run under it on a level of their own, which ELK reserves in a further
 * run (`lanePadding`); lanes get no detour room. A card or lane whose text the runs could not keep
 * clear is named in `layout.uncleared`.
 *
 * A large view (`LARGE_VIEW_ITEMS`) is laid out once, with ELK's own layering and at most
 * `LARGE_LAYOUT_RUNS` runs, and every pass over the routes stops at its budget
 * (`DETOUR_BUDGET`): a company of 140 systems takes seconds, not minutes. A run that ELK's
 * post-compaction fails is repeated without it (`withRetry`).
 */
export async function layoutView(
  graph: ViewGraph,
  options: LayoutViewOptions = {},
): Promise<ViewGraph> {
  // The capability map: value-chain columns, laid out without ELK.
  if (graph.type === "capabilityHeatmap") {
    const laidOut = layoutCapabilityMap(graph, {
      ...(options.width === undefined ? {} : { width: options.width }),
      ...(options.height === undefined ? {} : { height: options.height }),
      ...(options.labelText === undefined ? {} : { labelText: options.labelText }),
    });
    options.onWork?.(noWork());
    return laidOut;
  }
  // The lineage diagram: four fixed lanes, laid out without ELK.
  if (graph.type === "lineage") {
    const laidOut = layoutLineage(graph, {
      ...(options.labelText === undefined ? {} : { labelText: options.labelText }),
    });
    options.onWork?.(noWork());
    return laidOut;
  }
  // The process map: stage columns and department rows, laid out without ELK.
  if (graph.type === "processMap") {
    const laidOut = layoutProcessMap(graph, {
      ...(options.labelText === undefined ? {} : { labelText: options.labelText }),
      ...(options.width === undefined ? {} : { width: options.width }),
    });
    options.onWork?.(noWork());
    return laidOut;
  }
  // The whole call's work: a centred arrangement's sub-layouts and its own, then (when it falls
  // back) the layered layout's; reported once, when the call is done.
  const work = noWork();
  if (
    options.arrangement === "centred" &&
    (graph.type === "landscape" || graph.type === "dataModel")
  ) {
    const parts: LayoutViewOptions = {
      ...options,
      arrangement: "layered",
      onWork: (done) => {
        for (const key of Object.keys(work) as (keyof LayoutWork)[]) work[key] += done[key];
      },
    };
    const centred = await centredLayout(
      graph,
      (part) => layoutView(part, parts),
      options.labelText,
      work,
    );
    if (centred !== undefined) {
      options.onWork?.({ ...work });
      return centred;
    }
  }
  const layouter: Layouter = {
    engine: withRetry(options.engine ?? (await bundledEngine()), () => {
      work.elkRuns++;
    }),
    labelText: options.labelText,
    work,
  };
  const structure = structureOf(graph, layouter.labelText);
  const settle = (rows: Rows, placement: BandPlacement = "networkSimplex") =>
    settledRun(layouter, graph, structure, rows, placement);
  const finish = (run: Run) => finishedRun(layouter, graph, structure, run);
  const own = await settle(bandRows(graph, structure));
  let state = own;
  // The spacer check below compares settled layerings, before either run for detour room
  // (`finish` changes `own` in place).
  const ownSettledBack = routesTurningBack(own.result);
  let read = await finish(own);
  // A large view keeps ELK's own layering (`LARGE_VIEW_ITEMS`).
  if (graph.type === "landscape" && affordable(layouter, structure)) {
    const rows = rowsOf(graph, structure);
    let level = await settle(rows);
    // Labels of no size can make ELK lead a route back up (a route from the external group down
    // to a department turned up and down again, L0 by department, Management); then without them.
    if (routesTurningBack(level.result) > ownSettledBack && rows.spacers.size > 0)
      level = await settle({ ...rows, spacers: new Set() });
    // Both layerings compared as they are drawn, after the runs for detour room: that
    // room can change either size. The rows also when they lead fewer routes back up and zoom out
    // no more (L1 of Vertrieb by ISA-95 level, Key user).
    const levelRead = await finish(level);
    const fewerBack =
      routesTurningBack(level.result) < routesTurningBack(own.result) &&
      zoom(level.result) >= zoom(own.result);
    if (clearlyBetter(level.result, own.result) || fewerBack) {
      state = level;
      read = levelRead;
    }
  }
  // An overview of collapsed groups that falls below the readable zoom: its bundles packed into
  // as few rows as fit (`packedRows`), when that is smaller and zooms out no more, compared as
  // drawn.
  if (affordable(layouter, structure) && isOverview(graph) && zoom(state.result) < READABLE_ZOOM) {
    const packed = await settle(overviewRows(graph, structure, layouter.labelText));
    const packedRead = await finish(packed);
    if (smallerOverview(packed.result, state.result)) {
      state = packed;
      read = packedRead;
    }
  }
  // A view grouped by ISA-95 level: the bands' members aligned up, when that fits it clearly
  // better, compared as drawn.
  if (affordable(layouter, structure) && graph.groups.some((group) => group.kind === "level")) {
    const placed = await settle(state.rows, "alignedUp");
    const placedRead = await finish(placed);
    if (clearlyBetter(placed.result, state.result)) {
      state = placed;
      read = placedRead;
    }
  }
  // Cards and lanes that need more room than they got (the runs ran out) or that a route still
  // runs through: the view says so.
  const short = [...read.clearance.levels].filter(([id, n]) => n > (state.levels.get(id) ?? 0));
  const uncleared = new Set([...short.map(([id]) => id), ...read.clearance.crossed]);
  options.onWork?.({ ...work });
  return applyLayout(graph, read, state.turned, [...uncleared].sort(compareStrings));
}

/**
 * The further ELK runs of a settled layering (`settledRun`): one per round of turned edges and
 * one per round of room for compound cards and lanes (`clearHeaders`), until nothing changes or
 * the runs run out (`MAX_LAYOUT_RUNS`), then back to the run with the fewest edges that point up
 * (`fewestUpward`). Returns the layout read from the run the layering ends with.
 */
async function finishedRun(
  layouter: Layouter,
  graph: ViewGraph,
  structure: Structure,
  state: Run,
): Promise<ReadLayout> {
  const reread = () =>
    readLayout(graph, state.result, structure, state.rows, state.levels, state.turned, layouter);
  let read = reread();
  while (mayRunAgain(layouter, structure, state.runs)) {
    if (!turnUpward(state)) {
      // Room only grows, so the runs end: at most one detour level per two routes of a card,
      // one level below a lane's label per route under it.
      const more = [...read.clearance.levels].filter(([id, n]) => n > (state.levels.get(id) ?? 0));
      if (more.length === 0) break;
      for (const [id, n] of more) state.levels.set(id, n);
    }
    await rerun(layouter, graph, structure, state);
    read = reread();
  }
  if (fewestUpward(state)) read = reread();
  return read;
}

/**
 * The canvas a view is shown in: 1104 × 756 px at a 1440 px window (apps/web `canvasHeight`,
 * docs/design/README.md). A larger view zooms out to fit it; below about 0.7 its 12 px labels are
 * no longer readable without zooming in.
 */
const CANVAS = { width: 1104, height: 756 } as const;

/**
 * A landscape's rows (`rows.ts`) replace ELK's own layering only when the view then zooms out at
 * least 5 % less: a smaller gain is not worth a different drawing.
 */
const CLEARLY_LARGER = 1.05;

/**
 * A layout replaces another only when it zooms out at least 5 % less (`CLEARLY_LARGER`) and leads
 * no more routes back up.
 */
function clearlyBetter(candidate: ElkNode, kept: ElkNode): boolean {
  return (
    routesTurningBack(candidate) <= routesTurningBack(kept) &&
    zoom(candidate) >= zoom(kept) * CLEARLY_LARGER
  );
}

/**
 * How ELK places the members of an ISA-95 level band within its layers: by network
 * simplex like everything else (`ELK_LAYOUT_OPTIONS`), or aligned up (`ALIGNED_UP_BAND_OPTIONS`).
 */
type BandPlacement = "networkSimplex" | "alignedUp";

/**
 * Node placement inside an ISA-95 level band, when `layoutView` tries it: Brandes-Köpf,
 * every member aligned with its neighbours above and packed to the left. ELK places the members
 * of every compound with the compound's own options (`INCLUDE_CHILDREN`), so this moves only the
 * band's members, and with them where the band's routes leave it; the row above the band follows
 * them. By network simplex the example's ERP (L2 by ISA-95 level, Key user) sits at the right end
 * of the level-4 band, under its row of interface partners, and ELK lays the row above the band
 * out around the ERP, past the band's right end: 1929 px wide. Aligned up, the ERP sits near the
 * band's middle and the row above lies within the band: 1685 px, with fewer bends.
 * The target is a width of about 1800 px, by the node placement of that row: of the placements
 * measured in the bands (linear segments,
 * Brandes-Köpf balanced and in each of its four alignments) it is the only one that leaves the
 * example's ISA-95 views with fewer bends than network simplex. It is kept only where it fits the
 * view clearly better (`clearlyBetter`): of the example views, the ERP's L2 by ISA-95 level (Key
 * user 1929 × 1144 → 1685 × 1094, Expert 2437 → 2275 px wide).
 */
export const ALIGNED_UP_BAND_OPTIONS: Readonly<LayoutOptions> = {
  "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
  "elk.layered.nodePlacement.bk.fixedAlignment": "LEFTUP",
};

/**
 * An overview's packed rows (`packedRows`) replace its layering when they lead no more routes
 * back up, zoom out no more and take less room: the rows only ever get fewer, and a wider canvas
 * than `CANVAS` (a 1920 px window) gains what a narrower one does not show.
 */
function smallerOverview(candidate: ElkNode, kept: ElkNode): boolean {
  const area = (result: ElkNode) => (result.width ?? 0) * (result.height ?? 0);
  return (
    routesTurningBack(candidate) <= routesTurningBack(kept) &&
    zoom(candidate) >= zoom(kept) &&
    area(candidate) < area(kept)
  );
}

/** The zoom at which a laid-out view fits the canvas, at most 1. */
function zoom(result: ElkNode): number {
  return Math.min(1, CANVAS.width / (result.width || 1), CANVAS.height / (result.height || 1));
}

/** The routes of an ELK result that go down and up again (or up and down). */
function routesTurningBack(result: ElkNode): number {
  return (result.edges ?? []).filter(turnsBack).length;
}

/** An ELK route goes down and up again, or up and down. */
function turnsBack(edge: ElkExtendedEdge): boolean {
  let direction = 0;
  let previous: number | undefined;
  for (const section of edge.sections ?? []) {
    for (const point of [section.startPoint, ...(section.bendPoints ?? []), section.endPoint]) {
      const step = previous === undefined ? 0 : Math.sign(Math.round(point.y - previous));
      if (step !== 0 && direction !== 0 && step !== direction) return true;
      if (step !== 0) direction = step;
      previous = point.y;
    }
  }
  return false;
}

/** An ELK result with the turned edges and the detour room it was laid out with. */
interface RunResult {
  readonly result: ElkNode;
  readonly turned: ReadonlySet<string>;
  readonly levels: ReadonlyMap<string, number>;
  /** The result's edges that point up (`upwardEdges`). */
  readonly upward: readonly string[];
}

/** One sequence of ELK runs with one set of rows and one placement in the bands. */
interface Run {
  readonly rows: Rows;
  readonly placement: BandPlacement;
  /** The turned edges and detour room of `result`, or of the next run once changed. */
  readonly turned: Set<string>;
  readonly levels: Map<string, number>;
  /** The last run's result and its edges that point up. */
  result: ElkNode;
  upward: readonly string[];
  /** The latest run with the fewest edges that point up (`fewestUpward`). */
  best: RunResult;
  runs: number;
  /** Edges between siblings whose routes turn back count as pointing up (`siblingsTurningBack`). */
  readonly siblings: boolean;
}

/**
 * The first ELK run with `rows`, and further runs until no edge points up (`upwardEdges`). When
 * ELK then leads an edge between siblings down and back up (`siblingsTurningBack`), the
 * runs are made again with those edges turned too; that layout is kept when fewer routes turn back
 * and it is no wider and no higher.
 */
async function settledRun(
  layouter: Layouter,
  graph: ViewGraph,
  structure: Structure,
  rows: Rows,
  placement: BandPlacement,
): Promise<Run> {
  const plain = await settledRunWith(
    layouter,
    graph,
    structure,
    rows,
    placement,
    rows.turned,
    false,
  );
  // A large view settles once (`LARGE_VIEW_ITEMS`).
  const back = affordable(layouter, structure) ? siblingsTurningBack(plain.result) : [];
  if (back.length === 0) return plain;
  const turned = new Set([...plain.turned, ...back]);
  const siblings = await settledRunWith(layouter, graph, structure, rows, placement, turned, true);
  const keep =
    routesTurningBack(siblings.result) < routesTurningBack(plain.result) &&
    (siblings.result.width ?? 0) <= (plain.result.width ?? 0) &&
    (siblings.result.height ?? 0) <= (plain.result.height ?? 0);
  return keep ? siblings : plain;
}

/** `settledRun` from `initial` turned edges; `siblings`: as `Run.siblings`. */
async function settledRunWith(
  layouter: Layouter,
  graph: ViewGraph,
  structure: Structure,
  rows: Rows,
  placement: BandPlacement,
  initial: ReadonlySet<string>,
  siblings: boolean,
): Promise<Run> {
  const turned = new Set(initial);
  const levels = new Map<string, number>();
  roomBelowText(graph, structure, turned, levels);
  const result = await elkRun(
    layouter,
    toElk(graph, structure, rows, placement, turned, levels, layouter.labelText),
  );
  const upward = upwardEdges(result, siblings);
  const best = { result, turned: new Set(turned), levels: new Map(levels), upward };
  const state: Run = { rows, placement, turned, levels, result, upward, best, runs: 1, siblings };
  while (mayRunAgain(layouter, structure, state.runs) && turnUpward(state)) {
    await rerun(layouter, graph, structure, state);
  }
  fewestUpward(state);
  return state;
}

/** One more ELK run with the state's turned edges and detour room. */
async function rerun(
  layouter: Layouter,
  graph: ViewGraph,
  structure: Structure,
  state: Run,
): Promise<void> {
  roomBelowText(graph, structure, state.turned, state.levels);
  state.result = await elkRun(
    layouter,
    toElk(
      graph,
      structure,
      state.rows,
      state.placement,
      state.turned,
      state.levels,
      layouter.labelText,
    ),
  );
  state.upward = upwardEdges(state.result, state.siblings);
  state.runs++;
  if (state.upward.length <= state.best.upward.length) {
    state.best = {
      result: state.result,
      turned: new Set(state.turned),
      levels: new Map(state.levels),
      upward: state.upward,
    };
  }
}

/** One ELK run of `input`. */
async function elkRun(layouter: Layouter, input: ElkNode): Promise<ElkNode> {
  const result = await layouter.engine.layout(input);
  // The wrapped rows' own edges (`wrap.ts`) only kept the rows apart.
  if (result.edges?.some((edge) => isWrapEdge(edge.id)))
    result.edges = result.edges.filter((edge) => !isWrapEdge(edge.id));
  return result;
}

/** Turns the edges of the last run that point up (`upwardEdges`); false if there are none. */
function turnUpward(state: Run): boolean {
  for (const id of state.upward) {
    if (!state.turned.delete(id)) state.turned.add(id);
  }
  return state.upward.length > 0;
}

/**
 * When the runs end (`MAX_LAYOUT_RUNS`) with edges that still point up, an edge can go on looping
 * around the drawing: ELK turned it back and forth, or turning one edge made another point up.
 * Then the state goes back to the latest run with the fewest such edges, the same one for
 * the same graph. True if it went back.
 */
function fewestUpward(state: Run): boolean {
  const { best } = state;
  if (state.upward.length <= best.upward.length) return false;
  state.result = best.result;
  state.upward = best.upward;
  state.turned.clear();
  for (const id of best.turned) state.turned.add(id);
  state.levels.clear();
  for (const [id, n] of best.levels) state.levels.set(id, n);
  return true;
}

/** What the layout needs to know about the graph's nesting. */
interface Structure {
  /** Every node and group id. */
  readonly ids: ReadonlySet<string>;
  /** The parent of every node drawn inside another item (a parent outside the graph: none). */
  readonly parents: ReadonlyMap<string, string>;
  /** Compound element cards: nodes with members, except capabilities. */
  readonly cards: ReadonlySet<string>;
  /**
   * The cards whose children lie below their header text however ELK places them
   * (`childrenBelowText`): `every` child, or the `first` from the left. The routes into
   * them go around the header.
   */
  readonly belowText: ReadonlyMap<string, "every" | "first">;
  /** A large view (`LARGE_VIEW_ITEMS`): laid out once, with fewer runs and cheaper options. */
  readonly large: boolean;
  /** Nodes, groups and edges: the cost of one ELK run (`LAYOUT_WORK_BUDGET`). */
  readonly items: number;
  /** Where an edge is drawn from and to (`drawnEnds`): a system's part from outside, its system. */
  readonly ends: ReturnType<typeof drawnEnds>;
}

function structureOf(graph: ViewGraph, labelText: LabelText | undefined): Structure {
  const ids = new Set([...graph.nodes.map((n) => n.id), ...graph.groups.map((g) => g.id)]);
  const parents = new Map<string, string>();
  for (const node of graph.nodes) {
    if (node.parent !== undefined && ids.has(node.parent)) parents.set(node.id, node.parent);
  }
  const withMembers = new Set(parents.values());
  const cards = new Set(
    graph.nodes
      .filter((node) => node.kind !== "capability" && withMembers.has(node.id))
      .map((node) => node.id),
  );
  const badges = badgesByTarget(graph.badges);
  const spacing = Number(COMPOUND_SPACING_OPTIONS["elk.spacing.nodeNode"]);
  const belowText = new Map<string, "every" | "first">();
  for (const node of graph.nodes) {
    if (!cards.has(node.id)) continue;
    const children = graph.nodes.filter((child) => parents.get(child.id) === node.id);
    if (children.some((child) => withMembers.has(child.id))) continue;
    const own = badges.get(node.id) ?? [];
    // As `compoundOptions` sizes the card and `compoundHeaderBoxes` its text.
    const width = cardWidth(node, titleBadgeRoom(node.kind, own, true, labelText), labelText);
    const text = Math.min(width, Math.ceil(cardContentWidth(node, 0, labelText)));
    const widths = children.map(
      (child) => nodeSize(child, badges.get(child.id) ?? [], labelText).width,
    );
    const below = childrenBelowText(width, text, widths, spacing);
    if (below !== undefined) belowText.set(node.id, below);
  }
  const items = graph.nodes.length + graph.groups.length + graph.edges.length;
  const large = items > LARGE_VIEW_ITEMS;
  return { ids, parents, cards, belowText, large, items, ends: drawnEnds(graph) };
}

/**
 * Detour room in the next ELK run for the cards whose children lie below their header text
 * (`Structure.belowText`): a detour level per two edges, as ELK gets them (`turned` ones
 * reversed), that enter the card into one of those children: into every child, or (`first`)
 * into the one with the fewest, which may be the leftmost. Room only grows, as it does from
 * `clearHeaders`; a card that needs more gets it in a further run.
 */
function roomBelowText(
  graph: ViewGraph,
  structure: Structure,
  turned: ReadonlySet<string>,
  levels: Map<string, number>,
): void {
  if (structure.belowText.size === 0) return;
  const entering = new Map<string, number>();
  for (const { source, target } of elkEndpoints(graph, structure, turned)) {
    const card = structure.parents.get(target);
    if (card === undefined || !structure.belowText.has(card)) continue;
    if (source === card || structure.parents.get(source) === card) continue;
    entering.set(target, (entering.get(target) ?? 0) + 1);
  }
  const routes = new Map<string, number>();
  for (const [card, below] of structure.belowText) {
    const counts = graph.nodes
      .filter((child) => structure.parents.get(child.id) === card)
      .map((child) => entering.get(child.id) ?? 0);
    const sum = counts.reduce((total, count) => total + count, 0);
    routes.set(card, below === "every" ? sum : Math.min(...counts));
  }
  for (const [card, count] of routes) {
    if (count > 0) levels.set(card, Math.max(levels.get(card) ?? 0, detourLevels(count)));
  }
}

/** The top-level item a node or group lies in (or is). */
function topLevelOf(structure: Structure, id: string): string {
  let top = id;
  for (let parent = structure.parents.get(top); parent !== undefined; ) {
    top = parent;
    parent = structure.parents.get(top);
  }
  return top;
}

/**
 * ELK's own layering: every top-level item's partition is its band (`bandOf`), and ELK layers the
 * items of a band as their edges and labels lead it.
 */
function bandRows(graph: ViewGraph, structure: Structure): Rows {
  const rows = new Map(topLevelItems(graph, structure).map((item) => [item.id, item.band]));
  return { rows, turned: new Set(), spacers: new Set() };
}

function topLevelItems(graph: ViewGraph, structure: Structure): RowItem[] {
  return [
    ...graph.groups.map((group) => ({ id: group.id, band: bandOf({ id: group.id, group }) })),
    ...graph.nodes
      .filter((node) => !structure.parents.has(node.id))
      .map((node) => ({ id: node.id, band: bandOf({ id: node.id, node }) })),
  ];
}

/** The rows of the top-level items (`rows.ts`), from the edges between them. */
function rowsOf(graph: ViewGraph, structure: Structure): Rows {
  const badges = badgesByTarget(graph.badges);
  const items = topLevelItems(graph, structure);
  const edges: RowEdge[] = elkEndpoints(graph, structure, new Set()).map(({ edge }) => ({
    id: edge.id,
    source: topLevelOf(structure, edge.source),
    target: topLevelOf(structure, edge.target),
    labelled: elkLabelled(edge, badges),
  }));
  return topLevelRows(items, edges);
}

/**
 * A landscape drawn as an overview: groups only, every one collapsed, its lines bundles
 * drawn without direction.
 */
function isOverview(graph: ViewGraph): boolean {
  return (
    graph.type === "landscape" &&
    graph.nodes.length === 0 &&
    graph.groups.length > 0 &&
    graph.groups.every((group) => group.collapsed !== undefined)
  );
}

/** An overview's rows packed by width (`packedRows`), from the edges between its groups. */
function overviewRows(
  graph: ViewGraph,
  structure: Structure,
  labelText: LabelText | undefined,
): Rows {
  const badges = badgesByTarget(graph.badges);
  const groups = new Map(graph.groups.map((group) => [group.id, group]));
  const items = topLevelItems(graph, structure).map((item) => {
    const group = groups.get(item.id);
    const width =
      group === undefined
        ? 0
        : collapsedGroupSize(group, badges.get(item.id) ?? [], labelText).width;
    return { ...item, width };
  });
  const edges: RowEdge[] = elkEndpoints(graph, structure, new Set()).map(({ edge }) => ({
    id: edge.id,
    source: topLevelOf(structure, edge.source),
    target: topLevelOf(structure, edge.target),
    labelled: elkLabelled(edge, badges),
  }));
  return packedRows(items, edges, Number(ELK_LAYOUT_OPTIONS["elk.spacing.nodeNode"]), WRAP_WIDTH);
}

/**
 * The zoom below which card text gets hard to read (diagram-ui's `READABLE_ZOOM`: 14 px titles
 * at 11.2 px, 12 px meta lines at 9.6 px).
 */
const READABLE_ZOOM = 0.8;

/** The edges ELK lays out, from source to target as handed to ELK (`turned` ones reversed). */
function elkEndpoints(
  graph: ViewGraph,
  structure: Structure,
  turned: ReadonlySet<string>,
): { readonly edge: ViewEdge; readonly source: string; readonly target: string }[] {
  return graph.edges
    .filter((edge) => structure.ids.has(edge.source) && structure.ids.has(edge.target))
    .map((edge) => {
      // A line to a system's part ends at the system's border (`drawnEnds`, 2026-11-16).
      const { source, target } = structure.ends(edge);
      return turned.has(edge.id)
        ? { edge, source: target, target: source }
        : { edge, source, target };
    });
}

/**
 * The edges of a laid-out ELK graph that run upwards from one compound to another: the source
 * side of their lowest common ancestor lies below the target side, or the two sides are level
 * (one layer) and the source's partition comes after the target's: the edge runs against the
 * layer order (a department's system to the external group), and ELK leads it out of the
 * bottom and into the top, a loop above both. Edges inside one parent are left alone (ELK routes
 * most without a loop; with `siblings`, those it leads down and back up count too:
 * `siblingsTurningBack`), as are edges to an ancestor. Sorted by id.
 */
function upwardEdges(result: ElkNode, siblings = false): string[] {
  const parents = new Map<string, string>();
  const centres = new Map<string, number>();
  const partitions = new Map<string, number>();
  const visit = (node: ElkNode) => {
    for (const child of node.children ?? []) {
      parents.set(child.id, node.id);
      centres.set(child.id, (child.y ?? 0) + (child.height ?? 0) / 2);
      const partition = child.layoutOptions?.["elk.partitioning.partition"];
      if (partition !== undefined) partitions.set(child.id, Number(partition));
      visit(child);
    }
  };
  visit(result);
  const path = (id: string): string[] => {
    const ids = [id];
    for (let parent = parents.get(id); parent !== undefined; parent = parents.get(parent)) {
      ids.unshift(parent);
    }
    return ids;
  };
  const upward: string[] = [];
  for (const edge of result.edges ?? []) {
    const [source] = edge.sources;
    const [target] = edge.targets;
    if (source === undefined || target === undefined) continue;
    if (parents.get(source) === parents.get(target)) continue;
    const sources = path(source);
    const targets = path(target);
    let i = 0;
    while (i < sources.length && i < targets.length && sources[i] === targets[i]) i++;
    const from = sources[i];
    const to = targets[i];
    if (from === undefined || to === undefined) continue;
    const below = (centres.get(from) ?? 0) - (centres.get(to) ?? 0);
    const against = (partitions.get(from) ?? 0) > (partitions.get(to) ?? 0);
    if (below > 0 || (below === 0 && against)) upward.push(edge.id);
  }
  if (siblings) upward.push(...siblingsTurningBack(result));
  return upward.sort(compareStrings);
}

/**
 * The edges of a laid-out ELK graph between two children of one parent whose source lies wholly
 * below the target and whose route turns back: ELK breaks a cycle (CRM → ERP and ERP →
 * CRM) by reversing one edge and leads it out of the bottom of its source and into the top of its
 * target, a stub down and a route up past the target and down into it. Sorted by id.
 */
function siblingsTurningBack(result: ElkNode): string[] {
  const parents = new Map<string, string>();
  const boxes = new Map<string, ElkNode>();
  const visit = (node: ElkNode) => {
    for (const child of node.children ?? []) {
      parents.set(child.id, node.id);
      boxes.set(child.id, child);
      visit(child);
    }
  };
  visit(result);
  const back: string[] = [];
  for (const edge of result.edges ?? []) {
    const [source] = edge.sources;
    const [target] = edge.targets;
    if (source === undefined || target === undefined) continue;
    if (parents.get(source) !== parents.get(target) || !turnsBack(edge)) continue;
    const from = boxes.get(source);
    const to = boxes.get(target);
    if (from === undefined || to === undefined) continue;
    if (Math.round(from.y ?? 0) >= Math.round((to.y ?? 0) + (to.height ?? 0))) back.push(edge.id);
  }
  return back.sort(compareStrings);
}

type Item = { readonly id: string; readonly parent?: string } & (
  | { readonly node: ViewNode }
  | { readonly group: ViewGroup }
);

/**
 * The ELK input; the ISA-95 level bands get their `placement`, the `turned` edges go from their
 * target to their source, compound cards get room for their detour `levels`; labels are sized
 * with `labelText` (`LayoutViewOptions`).
 */
function toElk(
  graph: ViewGraph,
  structure: Structure,
  rows: Rows,
  placement: BandPlacement,
  turned: ReadonlySet<string>,
  levels: ReadonlyMap<string, number>,
  labelText: LabelText | undefined,
): ElkNode {
  const items: Item[] = [
    ...graph.groups.map((group) => ({ id: group.id, group })),
    ...graph.nodes.map((node) => ({
      id: node.id,
      // A parent outside the graph would lose the node; draw it at the top level instead.
      parent: structure.parents.get(node.id),
      node,
    })),
  ].sort((a, b) => compareStrings(a.id, b.id));

  const children = new Map<string | undefined, Item[]>();
  for (const item of items) {
    children.set(item.parent, [...(children.get(item.parent) ?? []), item]);
  }
  const badges = badgesByTarget(graph.badges);

  const toElkNode = (item: Item, topLevel: boolean): ElkNode => {
    const members = children.get(item.id) ?? [];
    const layoutOptions: LayoutOptions = topLevel
      ? { "elk.partitioning.partition": String(rows.rows.get(item.id) ?? 0) }
      : {};
    if (members.length > 0) {
      Object.assign(layoutOptions, COMPOUND_SPACING_OPTIONS);
      // ELK applies placement per parent: setting only the root leaves nested parents on
      // its default strategy. Keep the existing cheaper large-view policy throughout.
      if (structure.large)
        layoutOptions["elk.layered.nodePlacement.strategy"] = LARGE_NODE_PLACEMENT;
      if (placement === "alignedUp" && "group" in item && item.group.kind === "level")
        Object.assign(layoutOptions, ALIGNED_UP_BAND_OPTIONS);
      Object.assign(
        layoutOptions,
        compoundOptions(item, badges, levels.get(item.id) ?? 0, labelText),
      );
      return { id: item.id, layoutOptions, children: members.map((m) => toElkNode(m, false)) };
    }
    const size =
      "group" in item
        ? item.group.collapsed === undefined
          ? emptyGroupSize(item.group, badges.get(item.id) ?? [], labelText)
          : // A collapsed group is one card, fixed by its content.
            collapsedGroupSize(item.group, badges.get(item.id) ?? [], labelText)
        : nodeSize(item.node, badges.get(item.node.id), labelText);
    return { id: item.id, layoutOptions, ...size };
  };

  const edges: ElkExtendedEdge[] = elkEndpoints(graph, structure, turned).map(
    ({ edge, source, target }) => {
      const content = edgeLabelContent(edge, badges);
      return {
        id: edge.id,
        sources: [source],
        targets: [target],
        ...(elkLabelled(edge, badges)
          ? { labels: [elkEdgeLabel(edge.id, content, labelText)] }
          : rows.spacers.has(edge.id)
            ? { labels: [spacerLabel(edge.id)] }
            : {}),
      };
    },
  );

  const root: ElkNode = {
    id: "root",
    layoutOptions: {
      ...(structure.large ? LARGE_VIEW_OPTIONS : ELK_LAYOUT_OPTIONS),
    },
    children: (children.get(undefined) ?? []).map((item) => toElkNode(item, true)),
    edges,
  };
  // A group's rows of members, and top-level rows of cards (collapsed groups among them), wider
  // than the readable canvas wrap (`wrap.ts`).
  const spacing = Number(ELK_LAYOUT_OPTIONS["elk.spacing.nodeNode"]);
  const groups = new Set(graph.groups.map((group) => group.id));
  // At the top level and in groups; never in a compound element card.
  const wraps = (parent: string) => parent === root.id || groups.has(parent);
  root.edges = [...edges, ...wrapEdges(root, edges, spacing, wraps)];
  return root;
}

/**
 * The options that make a compound of the layered top-down layout (`ELK_LAYOUT_OPTIONS`) at least
 * `width` wide. ELK 0.12 layered applies a compound's `elk.nodeSize.minimum` transposed (x ↔ y)
 * when it lays out across hierarchy levels (`INCLUDE_CHILDREN`) with direction DOWN, so the width
 * goes second. test/elk-minimum-size.test.ts pins that behaviour and fails once an
 * elkjs upgrade applies the minimum the right way round: then this returns `(width, 0)`. The
 * layout tests check the laid-out widths (test/layout-checks.ts
 * `expectCardsFitText`, `expectLaneLabelsFit`).
 */
function minimumWidth(width: number): LayoutOptions {
  return {
    "elk.nodeSize.constraints": "MINIMUM_SIZE",
    "elk.nodeSize.minimum": `(0, ${width})`,
  };
}

/**
 * Padding of a compound: a group's label (with `levels` below it for routes under the label) or a
 * compound element card's header (with room for its detour `levels`); groups and element cards are
 * at least as wide as their label row or header needs. The capability map is laid out without ELK
 * (`capability-columns.ts`).
 */
function compoundOptions(
  item: Item,
  badges: ReadonlyMap<string, readonly ViewBadge[]>,
  levels: number,
  labelText: LabelText | undefined,
): LayoutOptions {
  if ("group" in item) {
    // The lane's label row never truncates.
    return {
      "elk.padding": lanePadding(levels),
      ...minimumWidth(laneMinWidth(item.group, badges.get(item.id) ?? [], labelText)),
    };
  }
  const { node } = item;
  // ELK lays the card out with its detour room on both sides (`cardBox` takes it off again).
  // The header's title keeps the card's badges beside it.
  const room = titleBadgeRoom(node.kind, badges.get(node.id) ?? [], true, labelText);
  return {
    "elk.padding": compoundPadding(levels, badges.has(node.id), compoundHeaderHeight(node)),
    ...minimumWidth(cardWidth(node, room, labelText) + 2 * detourRoom(levels)),
  };
}

function badgesByTarget(badges: readonly ViewBadge[]): Map<string, ViewBadge[]> {
  const result = new Map<string, ViewBadge[]>();
  for (const badge of badges) {
    const list = result.get(badge.target);
    if (list) list.push(badge);
    else result.set(badge.target, [badge]);
  }
  return result;
}

/**
 * What the canvas draws at an edge's label: its label (unless it shows on hover or selection
 * only, `labelOnDemand`), journey steps, badges.
 */
function edgeLabelContent(
  edge: ViewEdge,
  badges: ReadonlyMap<string, readonly ViewBadge[]>,
): EdgeLabelContent {
  const steps = edge.details.steps ?? [];
  const own = badges.get(edge.id) ?? [];
  return edge.label === undefined || edge.labelOnDemand
    ? { steps, badges: own }
    : { label: edge.label, steps, badges: own };
}

/**
 * Whether ELK lays out the edge's label row: every row but the count of a line that stands for
 * several (`bundleEdges`, cleaner lines 2026-11-16), which `placeLabels` puts beside the route
 * after ELK (ELK gives every label a layer of its own; the count needs none).
 */
function elkLabelled(edge: ViewEdge, badges: ReadonlyMap<string, readonly ViewBadge[]>): boolean {
  return hasEdgeLabel(edgeLabelContent(edge, badges)) && !lateLabelled(edge);
}

/** A line that stands for several (`bundleEdges`): its count is placed after ELK. */
function lateLabelled(edge: ViewEdge): boolean {
  return edge.bundle?.edges !== undefined;
}

/**
 * ELK's layered algorithm ignores labels without text: they are never placed and come back at
 * their edge's container origin. So every label carries a text (the element name or the i18n key,
 * else its id; ELK never measures it, the size is the estimate from `edgeLabelSize`). ELK then
 * reserves room for the label beside the middle of its route, and `shapeCoords: ROOT` makes the
 * box absolute like the nodes.
 */
function elkEdgeLabel(
  edgeId: string,
  content: EdgeLabelContent,
  labelText: LabelText | undefined,
): ElkLabel {
  const id = `${edgeId}#label`;
  const { label } = content;
  const text = label === undefined ? "" : "text" in label ? label.text : label.key;
  return { id, text: text === "" ? id : text, ...edgeLabelSize(content, labelText) };
}

/**
 * A label of no size for an edge without one: ELK keeps the edge's target a layer further down,
 * below the labels of the other edges between the same two rows (`rows.ts`). The view gets no
 * label box for it.
 */
function spacerLabel(edgeId: string): ElkLabel {
  const id = `${edgeId}#label`;
  return { id, text: id, width: 0, height: 0 };
}

/** Band of a top-level item (`rows.ts`): external, org content, ISA-95 level 4, 3, 2–0. */
function bandOf(item: Item): number {
  if (!("group" in item)) return 1;
  const group = item.group;
  if (group.kind === "external") return 0;
  if (group.kind !== "level") return 1;
  return group.category === "isa4" ? 2 : group.category === "isa3" ? 3 : 4;
}

/** An ELK result read back: drawn boxes, ELK's routes and labels, the cleared headers. */
interface ReadLayout {
  readonly result: ElkNode;
  /** Node and group boxes; compound cards as drawn (`cardBox`). */
  readonly boxes: ReadonlyMap<string, ViewBox>;
  /** The routes as drawn: after the short way, header text and lane labels, and trunks. */
  readonly routes: readonly ElkRoute[];
  /** The label box of every edge with a label row, on its line (`placeLabels`). */
  readonly labels: ReadonlyMap<string, ViewBox>;
  readonly clearance: HeaderClearance;
}

/**
 * Reads the positions back: compound cards with detour room as drawn (`cardBox`), routes with
 * their headers' text and the group lanes' labels kept free (`clearHeaders`).
 */
function readLayout(
  graph: ViewGraph,
  result: ElkNode,
  structure: Structure,
  rows: Rows,
  levels: ReadonlyMap<string, number>,
  turned: ReadonlySet<string>,
  layouter: Layouter,
): ReadLayout {
  const { labelText } = layouter;
  const boxes = new Map<string, ViewBox>();
  const visit = (node: ElkNode) => {
    for (const child of node.children ?? []) {
      boxes.set(child.id, box(child));
      visit(child);
    }
  };
  visit(result);
  const badges = badgesByTarget(graph.badges);
  const cards = new Map<string, DetourCard>();
  for (const node of graph.nodes) {
    const outer = boxes.get(node.id);
    if (!structure.cards.has(node.id) || outer === undefined) continue;
    const count = levels.get(node.id) ?? 0;
    const own = badges.get(node.id) ?? [];
    const card = cardBox(outer, count, own.length > 0);
    const text = compoundHeaderBoxes(node, own, card, labelText);
    const header = compoundHeaderHeight(node);
    cards.set(node.id, { id: node.id, outer, card, levels: count, header, text });
    boxes.set(node.id, card);
  }
  // Group lanes keep their label row free the same way: routes shift past it or run
  // under it, at the levels below the label that ELK left them (`lanePadding`).
  for (const group of graph.groups) {
    const lane = boxes.get(group.id);
    if (lane === undefined) continue;
    // A collapsed group's badges sit on its count line, below the label row.
    const own = group.collapsed === undefined ? (badges.get(group.id) ?? []) : [];
    const text = [laneLabelBox(group, own, lane, labelText)];
    cards.set(group.id, {
      id: group.id,
      outer: lane,
      card: lane,
      levels: 0,
      header: 0,
      text,
      lane: true,
      room: levels.get(group.id) ?? 0,
    });
  }

  const ancestors = (id: string): string[] => {
    const ids: string[] = [];
    for (let parent = structure.parents.get(id); parent !== undefined; ) {
      ids.push(parent);
      parent = structure.parents.get(parent);
    }
    return ids;
  };
  const elkEdges = result.edges ?? [];
  const nodes = new Map<string, ViewBox>();
  for (const node of graph.nodes) {
    const nodeBox = boxes.get(node.id);
    if (nodeBox !== undefined) nodes.set(node.id, nodeBox);
  }
  const labels = new Map<string, ViewBox>();
  for (const edge of elkEdges) {
    const label = edge.labels?.[0];
    if (label !== undefined && !rows.spacers.has(edge.id)) labels.set(edge.id, box(label));
  }
  const labelGap = Number(ELK_LAYOUT_OPTIONS["elk.spacing.edgeLabel"]) + 2;
  const elkRoutes: ElkRoute[] = elkEdges.map((edge) => {
    const source = edge.sources[0] ?? "";
    const target = edge.targets[0] ?? "";
    const ends = new Set([source, target, ...ancestors(source), ...ancestors(target)]);
    const obstacles = [...nodes].filter(([id]) => !ends.has(id)).map(([, nodeBox]) => nodeBox);
    const label = labels.get(edge.id);
    for (const [id, labelBox] of labels) if (id !== edge.id) obstacles.push(labelBox);
    // A route with a label keeps its loops: the label can sit beside the loop.
    const rounded = roundedRoute(edge);
    const points = label === undefined ? withoutBacktracks(rounded, obstacles) : rounded;
    const surroundings = { source: nodes.get(source), target: nodes.get(target), obstacles };
    return {
      id: edge.id,
      source,
      target,
      points: withoutStubs(points, { ...surroundings, label, labelGap }),
    };
  });
  // The short way where ELK ran around a group (cleaner lines, 2026-11-16, `shortcuts.ts`).
  const collapsed = graph.groups.filter((group) => group.collapsed !== undefined);
  const shortcuts = shortcutRoutes(elkRoutes, {
    boxes,
    solid: new Set([...nodes.keys(), ...collapsed.map((group) => group.id)]),
    keepOut: [...cards.values()].flatMap((card) => card.text),
    labels,
    labelGap: Number(ELK_LAYOUT_OPTIONS["elk.spacing.edgeLabel"]),
    parents: structure.parents,
    bounds: { width: Math.round(result.width ?? 0), height: Math.round(result.height ?? 0) },
  });
  layouter.work.shortcutWork += shortcuts.work;
  const routes = shortcuts.routes;
  const clearance = clearHeaders(routes, cards, {
    nodes,
    labels: shortcuts.labels,
    labelGap,
    routes,
    parents: structure.parents,
  });
  const solid = new Set([...nodes.keys(), ...collapsed.map((group) => group.id)]);
  const keepOut = [...cards.values()].flatMap((card) => card.text);
  // The label row of every edge with one: ELK's box, or a count's size (`lateLabelled`).
  const sizes = new Map<string, { width: number; height: number }>();
  for (const edge of graph.edges) {
    const content = edgeLabelContent(edge, badges);
    if (!hasEdgeLabel(content)) continue;
    const elk = labels.get(edge.id);
    if (lateLabelled(edge)) sizes.set(edge.id, edgeLabelSize(content, labelText));
    else if (elk !== undefined) sizes.set(edge.id, { width: elk.width, height: elk.height });
  }
  // Lines of one look that end on one side of one box join into a trunk (lines round two).
  const trunks = joinTrunks(
    routes.map((route) => ({ ...route, points: clearance.routes.get(route.id) ?? route.points })),
    {
      boxes,
      solid,
      keepOut,
      parents: structure.parents,
      ends: trunkEnds(graph, turned),
      labels: sizes,
    },
  );
  const drawnRoutes = trunks.routes;
  layouter.work.trunkWork += trunks.work;
  // Every label row on its line, as the routes are drawn (`labels.ts`).
  const placed = placeLabels(drawnRoutes, sizes, shortcuts.labels, {
    boxes,
    solid,
    keepOut,
    gap: Number(ELK_LAYOUT_OPTIONS["elk.spacing.edgeLabel"]),
    parents: structure.parents,
    bounds: { width: Math.round(result.width ?? 0), height: Math.round(result.height ?? 0) },
  });
  layouter.work.detourWork += clearance.work;
  layouter.work.labelWork += placed.work;
  return { result, boxes, routes: drawnRoutes, labels: placed.labels, clearance };
}

/**
 * How every edge looks at its two ends for `joinTrunks`, as the canvas and the export draw it:
 * its tone (error, risk or warning, manual, neutral; a removed comparison line is neutral
 * whatever its kind), a removed comparison line's dashes, and its
 * heads (a flow's kind, journey steps, both on a bidirectional flow, none on a bundle), turned to
 * the order of the route's points (`turned` edges run from their target).
 */
function trunkEnds(graph: ViewGraph, turned: ReadonlySet<string>): Map<string, TrunkEnds> {
  const ends = new Map<string, TrunkEnds>();
  for (const edge of graph.edges) {
    const tone =
      edge.change === "removed"
        ? "connector"
        : edge.severity === "error"
          ? "error"
          : edge.kind === "handover" || edge.severity === "warning"
            ? "warning"
            : edge.status.includes("manual")
              ? "info"
              : "connector";
    const look = `${tone}|${edge.change === "removed" ? "removed" : ""}`;
    const steps = (edge.details.steps?.length ?? 0) > 0;
    const arrow =
      edge.bundle !== undefined
        ? "none"
        : edge.kind === "leading"
          ? "start"
          : ["interface", "consumes", "handover"].includes(edge.kind) || steps
            ? "end"
            : "none";
    const sourceHead = arrow === "start" || (arrow !== "none" && edge.bidirectional);
    const targetHead = arrow === "end" || (arrow !== "none" && edge.bidirectional);
    ends.set(
      edge.id,
      turned.has(edge.id)
        ? { look, startHead: targetHead, endHead: sourceHead }
        : { look, startHead: sourceHead, endHead: targetHead },
    );
  }
  return ends;
}

/**
 * An ELK route in whole px, exactly orthogonal. ELK's segments are orthogonal, but the two
 * ends of one can differ by a fraction (439.5 and 439.4999 on one vertical), and rounding each
 * point on its own would leave a 1 px diagonal jog. So a point takes the coordinate it shares with
 * the point before it (the one whose difference along ELK's segment is below 1 px) from that
 * point, and only the other one is rounded. Points that round onto the one before are dropped.
 */
function roundedRoute(edge: ElkExtendedEdge): ViewPoint[] {
  const points: ViewPoint[] = [];
  let previous: { readonly x: number; readonly y: number } | undefined;
  for (const section of edge.sections ?? []) {
    for (const point of [section.startPoint, ...(section.bendPoints ?? []), section.endPoint]) {
      const last = points[points.length - 1];
      let rounded = { x: Math.round(point.x), y: Math.round(point.y) };
      if (last !== undefined && previous !== undefined) {
        const dx = Math.abs(point.x - previous.x);
        const dy = Math.abs(point.y - previous.y);
        if (Math.min(dx, dy) < 1)
          rounded = dx <= dy ? { x: last.x, y: rounded.y } : { x: rounded.x, y: last.y };
      }
      previous = point;
      if (last === undefined || last.x !== rounded.x || last.y !== rounded.y) points.push(rounded);
    }
  }
  return points;
}

/**
 * The graph with its layout; the routes of `turned` edges run from their source again. The
 * `uncleared` cards and lanes go on the graph's layout when there are any.
 */
function applyLayout(
  graph: ViewGraph,
  read: ReadLayout,
  turned: ReadonlySet<string>,
  uncleared: readonly string[],
): ViewGraph {
  const { result, boxes, routes, labels } = read;
  const edgeLayouts = new Map<string, ViewEdgeLayout>();
  for (const route of routes) {
    const points = [...route.points];
    if (turned.has(route.id)) points.reverse();
    // `labels` holds no spacer (`readLayout` leaves them out) but a count placed after ELK.
    const label = labels.get(route.id);
    edgeLayouts.set(route.id, label === undefined ? { points } : { points, label });
  }

  const withBox = <T extends { readonly id: string }>(item: T): T => {
    const layout = boxes.get(item.id);
    return layout === undefined ? item : { ...item, layout };
  };
  const withEdgeLayout = (edge: ViewEdge): ViewEdge => {
    const layout = edgeLayouts.get(edge.id);
    return layout === undefined ? edge : { ...edge, layout };
  };

  return {
    ...graph,
    nodes: graph.nodes.map(withBox),
    groups: graph.groups.map(withBox),
    edges: graph.edges.map(withEdgeLayout),
    layout: {
      width: Math.round(result.width ?? 0),
      height: Math.round(result.height ?? 0),
      ...(uncleared.length === 0 ? {} : { uncleared }),
    },
  };
}

function box(shape: {
  readonly x?: number;
  readonly y?: number;
  readonly width?: number;
  readonly height?: number;
}): ViewBox {
  return {
    x: Math.round(shape.x ?? 0),
    y: Math.round(shape.y ?? 0),
    width: Math.round(shape.width ?? 0),
    height: Math.round(shape.height ?? 0),
  };
}
