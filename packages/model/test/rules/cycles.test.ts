import { describe, expect, test } from "vitest";
import type { MeasureKey } from "../../src/keys";
import {
  componentCycles,
  cyclicComponents,
  MAX_CYCLE_KEYS,
  rotation,
} from "../../src/rules/cycles";

type Graph = Map<MeasureKey, MeasureKey[]>;

/** `measure:<prefix><index>` with the index padded, so key order is index order. */
function key(index: number): MeasureKey {
  return `measure:n${String(index).padStart(5, "0")}`;
}

/** A graph whose node `i` (of `length`) leads to the nodes `successors(i)`, sorted by key. */
function graphOf(length: number, successors: (index: number) => number[]): Graph {
  return new Map(
    Array.from({ length }, (_, index) => [
      key(index),
      [...new Set(successors(index).map(key))].sort(),
    ]),
  );
}

/** Every step of `cycle` follows an edge of `graph`. */
function followsEdges(graph: Graph, cycle: readonly MeasureKey[]): boolean {
  return cycle.slice(1).every((next, at) => graph.get(cycle[at] as MeasureKey)?.includes(next));
}

/** The cycles of every member of every cyclic component of `graph`. */
function allCycles(graph: Graph): Map<MeasureKey, readonly MeasureKey[]> {
  const cycles = new Map<MeasureKey, readonly MeasureKey[]>();
  for (const component of cyclicComponents(graph)) {
    for (const [member, cycle] of componentCycles(graph, component)) cycles.set(member, cycle);
  }
  return cycles;
}

describe("the cycle helpers of the rules", () => {
  test(`a ring of ${MAX_CYCLE_KEYS - 1} is reported in full, from each member back to it`, () => {
    const length = MAX_CYCLE_KEYS - 1;
    const cycles = allCycles(graphOf(length, (i) => [(i + 1) % length]));
    expect(cycles.size).toBe(length);
    expect(cycles.get(key(5))).toEqual([
      ...Array.from({ length }, (_, i) => key((5 + i) % length)),
      key(5),
    ]);
  });

  test(`a longer ring: the first ${MAX_CYCLE_KEYS} keys of a walk along its edges`, () => {
    const length = 1000;
    const graph = graphOf(length, (i) => [(i + 1) % length]);
    const cycles = allCycles(graph);
    expect(cycles.size).toBe(length);
    for (const [member, cycle] of cycles) {
      expect(cycle).toHaveLength(MAX_CYCLE_KEYS);
      expect(cycle[0]).toBe(member);
      expect(followsEdges(graph, cycle)).toBe(true);
    }
  });

  test("a closed walk shorter than the cap ends with its member", () => {
    // A ring of 100 with a shortcut 50 → 0: the shortest cycle through 0 has 52 keys, through 70
    // only the whole ring (101 keys, beyond the cap, so the walk is capped).
    const graph = graphOf(100, (i) => (i === 50 ? [51, 0] : [(i + 1) % 100]));
    const cycles = allCycles(graph);
    expect(cycles.get(key(0))).toHaveLength(52);
    expect(cycles.get(key(0))?.at(-1)).toBe(key(0));
    expect(cycles.get(key(70))).toHaveLength(MAX_CYCLE_KEYS);
    for (const [member, cycle] of cycles) {
      expect(cycle[0]).toBe(member);
      expect(followsEdges(graph, cycle)).toBe(true);
    }
  });

  test("a dense component: each search is bounded; every member still gets a path", () => {
    // Each node leads to the next ten: the shortest way back is beyond the cap for every node,
    // and each search stops at its step limit.
    const length = 2000;
    const graph = graphOf(length, (i) =>
      Array.from({ length: 10 }, (_, s) => (i + s + 1) % length),
    );
    const cycles = allCycles(graph);
    expect(cycles.size).toBe(length);
    for (const [member, cycle] of cycles) {
      expect(cycle[0]).toBe(member);
      expect(cycle.length).toBeLessThanOrEqual(MAX_CYCLE_KEYS);
      expect(cycle.at(-1) === member || cycle.length === MAX_CYCLE_KEYS).toBe(true);
      expect(followsEdges(graph, cycle)).toBe(true);
    }
  });

  test("a member's cycle depends only on the cycles through it, not on the rest of the component", () => {
    // A dense ring of 400 whose last node also names itself, and node 0 on a 2-cycle with an
    // extra node of the smallest key (`n00000` itself is node 0; the extra one is node 400 here,
    // keyed below every other through the prefix).
    const extra: MeasureKey = "measure:a";
    const ring = (withExtra: boolean): Graph => {
      const graph = graphOf(400, (i) => [
        ...Array.from({ length: 3 }, (_, s) => (i + s + 1) % 400),
        ...(i === 399 ? [399] : []),
      ]);
      if (withExtra) {
        graph.set(key(0), [...(graph.get(key(0)) ?? []), extra].sort());
        graph.set(extra, [key(0)]);
      }
      return graph;
    };
    const before = allCycles(ring(true));
    const after = allCycles(ring(false));
    expect(before.get(key(399))).toEqual([key(399), key(399)]);
    expect(before.get(extra)).toEqual([extra, key(0), extra]);
    expect(after.has(extra)).toBe(false);
    // Only the members on the fixed cycle (the extra node and node 0) may change.
    for (const [member, cycle] of after) {
      if (member === key(0)) continue;
      expect(cycle, member).toEqual(before.get(member));
    }
  });

  test("past the cap, as far as every cycle through the member agrees", () => {
    // A ring of 200 whose node 160 also leads to 162: every way back from any node has more keys
    // than the cap. From 150 every cycle runs to 160, where they part.
    const graph = graphOf(200, (i) => (i === 160 ? [161, 162] : [(i + 1) % 200]));
    expect(allCycles(graph).get(key(150))).toEqual(
      Array.from({ length: 11 }, (_, i) => key(150 + i)),
    );
    expect(allCycles(graph).get(key(160))).toEqual([key(160)]);
    expect(allCycles(graph).get(key(0))).toEqual(
      Array.from({ length: MAX_CYCLE_KEYS }, (_, i) => key(i)),
    );
  });

  test("a ring of 16000 costs linear time and output", () => {
    const length = 16_000;
    const cycles = allCycles(graphOf(length, (i) => [(i + 1) % length]));
    let keys = 0;
    for (const cycle of cycles.values()) keys += cycle.length;
    expect(keys).toBe(length * MAX_CYCLE_KEYS);
  });

  test("rotation: from the member back to it, capped", () => {
    const ring = [key(0), key(1), key(2)];
    expect(rotation(ring, 1)).toEqual([key(1), key(2), key(0), key(1)]);
    expect(rotation([key(0)], 0)).toEqual([key(0), key(0)]);
    const long = Array.from({ length: 500 }, (_, i) => key(i));
    expect(rotation(long, 499)).toEqual([
      key(499),
      ...Array.from({ length: MAX_CYCLE_KEYS - 1 }, (_, i) => key(i)),
    ]);
  });
});
