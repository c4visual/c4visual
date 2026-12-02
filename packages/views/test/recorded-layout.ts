/**
 * Lays out a view through an injected engine (a fresh ELK instance, or one a test file shares)
 * that records what ELK gets and returns on each run, and finds the run the view draws.
 * `layoutView` lays a landscape out with ELK's own layering (bands) and with the rows of
 * `layout/rows.ts`, so the last run is not always the drawn one: the runs of the
 * layering that is not kept can come after it.
 */

import { type LayoutEngine, layoutView, type ViewGraph, type ViewRequest } from "@c4visual/views";
import type { ELK, ElkNode } from "elkjs/lib/elk-api";
import { onceByRequest } from "./layout-once";

/** One ELK run: its input (a copy, as handed to ELK) and its result. */
export interface ElkRun {
  readonly input: ElkNode;
  readonly output: ElkNode;
}

export interface RecordedLayout {
  readonly graph: ViewGraph;
  /** Every ELK run, in order. */
  readonly runs: readonly ElkRun[];
  /** The run whose result the view draws. */
  readonly drawn: ElkRun | undefined;
  /** The runs of the drawn run's layering (same partitions and spacer labels), in order. */
  readonly layering: readonly ElkRun[];
}

/** A fresh ELK instance. */
async function freshElk(): Promise<ELK> {
  const bundled = (await import("elkjs/lib/elk.bundled.js")).default;
  return new bundled();
}

/**
 * Lays out `view` through an engine that records every ELK run. ELK is `elk`, or a fresh
 * instance: either way the runs are those of this layout only.
 */
export async function recordLayout(
  view: ViewGraph,
  elk?: Promise<ELK> | ELK,
): Promise<RecordedLayout> {
  const runs: ElkRun[] = [];
  const instance = await (elk ?? freshElk());
  const engine: LayoutEngine = {
    layout: async (input) => {
      const copy = JSON.parse(JSON.stringify(input));
      const output = await instance.layout(input);
      runs.push({ input: copy, output });
      return output;
    },
  };
  const graph = await layoutView(view, { engine });
  const same = (output: ElkNode) =>
    Math.round(output.width ?? 0) === graph.layout?.width &&
    Math.round(output.height ?? 0) === graph.layout?.height &&
    graph.groups.every((group) => {
      const child = output.children?.find((candidate) => candidate.id === group.id);
      return (
        Math.round(child?.x ?? 0) === group.layout?.x &&
        Math.round(child?.y ?? 0) === group.layout?.y
      );
    });
  // Both layerings run until their detour room is settled, and the rows can end on
  // the very drawing of ELK's own layering (L0 by ISA-95 level). Then ELK's own is drawn: the rows
  // replace it only when they zoom out clearly less, so a drawing both share is ELK's own.
  const matching = runs.filter((run) => same(run.output));
  const first = runs[0];
  const own = matching.filter((run) => first !== undefined && sameLayering(run, first));
  const drawn = (own.length > 0 ? own : matching).at(-1);
  const layering = drawn === undefined ? [] : runs.filter((run) => sameLayering(run, drawn));
  return { graph, runs, drawn, layering };
}

/** A laid-out view and the ELK input of the run it draws. */
export interface DrawnLayout {
  readonly graph: ViewGraph;
  readonly drawn: ElkNode | undefined;
}

/**
 * `recordLayout` once per view and test file, like `layoutOnce`: a file that checks the
 * laid-out views and what ELK got for them lays each view out once, through one ELK instance. Only
 * the drawn run's input is kept, not every run.
 */
export function recordedLayoutOnce(
  derive: (request: ViewRequest) => ViewGraph,
): (request: ViewRequest) => Promise<DrawnLayout> {
  let elk: Promise<ELK> | undefined;
  return onceByRequest(async (request) => {
    elk ??= freshElk();
    const { graph, drawn } = await recordLayout(derive(request), elk);
    return { graph, drawn: drawn?.input };
  });
}

/**
 * Two runs of one layering: the same partitions, the same labels of no size (spacers) and the
 * same node placement in the ISA-95 level bands.
 */
export function sameLayering(a: ElkRun, b: ElkRun): boolean {
  return layeringKey(a.input) === layeringKey(b.input);
}

/** The ELK partition of every top-level item in an ELK input. */
export function partitions(input: ElkNode | undefined): Record<string, string | undefined> {
  return Object.fromEntries(
    (input?.children ?? []).map((child) => [
      child.id,
      child.layoutOptions?.["elk.partitioning.partition"],
    ]),
  );
}

/** The node placement ELK gets for every top-level item that sets one (the bands). */
export function placements(input: ElkNode | undefined): Record<string, string> {
  return Object.fromEntries(
    (input?.children ?? []).flatMap((child) => {
      const strategy = child.layoutOptions?.["elk.layered.nodePlacement.strategy"];
      return strategy === undefined ? [] : [[child.id, strategy]];
    }),
  );
}

/**
 * What tells the layerings apart: the partitions, the labels of no size (spacers) and the
 * bands' node placement.
 */
function layeringKey(input: ElkNode): string {
  const spacers = (input.edges ?? [])
    .filter((edge) => (edge.labels ?? []).some((label) => label.width === 0))
    .map((edge) => edge.id)
    .sort();
  return JSON.stringify([partitions(input), spacers, placements(input)]);
}
