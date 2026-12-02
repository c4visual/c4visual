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

  test("dense components share one bounded budget; every member still gets a walk", () => {
    // Each node leads to the next ten: the shortest way back is beyond the cap for every node,
    // and the searches use up the component's budget before the last members.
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
