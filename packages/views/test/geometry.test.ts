import type { ViewBox, ViewPoint } from "@c4visual/views";
import { describe, expect, test } from "vitest";
import {
  alongside,
  ancestors,
  crosses,
  distance,
  distanceToRoute,
  ROUTE_GAP,
  type Segment,
  segmentsOf,
  through,
  within,
} from "../src/layout/geometry";

// The geometry every pass over the routes shares (`src/layout/geometry.ts`). The cases at the
// edges are what the passes rely on: touching is not crossing, and a segment of no length.

const at = (x: number, y: number): ViewPoint => ({ x, y });
const segment = (ax: number, ay: number, bx: number, by: number): Segment => [
  at(ax, ay),
  at(bx, by),
];
const BOX: ViewBox = { x: 10, y: 10, width: 20, height: 10 };

describe("a segment and a box", () => {
  test("a segment runs through the inside, not along an edge and not up to it", () => {
    expect(through(segment(0, 15, 40, 15), BOX)).toBe(true);
    expect(through(segment(20, 0, 20, 12), BOX)).toBe(true);
    // Along the top edge and the left edge.
    expect(through(segment(0, 10, 40, 10), BOX)).toBe(false);
    expect(through(segment(10, 0, 10, 40), BOX)).toBe(false);
    // It ends on the edge.
    expect(through(segment(20, 0, 20, 10), BOX)).toBe(false);
  });

  test("a segment of no length runs through a box it lies inside", () => {
    expect(through(segment(20, 15, 20, 15), BOX)).toBe(true);
    expect(through(segment(10, 15, 10, 15), BOX)).toBe(false);
  });

  test("the distance is 0 where they touch, else the shortest way", () => {
    expect(distance(BOX, segment(20, 0, 20, 40))).toBe(0);
    expect(distance(BOX, segment(20, 0, 20, 10))).toBe(0);
    expect(distance(BOX, segment(0, 25, 40, 25))).toBe(5);
    // Past the corner: 3 across, 4 down.
    expect(distance(BOX, segment(33, 24, 60, 24))).toBe(5);
  });

  test("a route is as far as its nearest segment, also one of no length", () => {
    expect(distanceToRoute(BOX, [at(0, 60), at(20, 60), at(20, 27)])).toBe(7);
    expect(distanceToRoute(BOX, [at(20, 27), at(20, 27)])).toBe(7);
    expect(distanceToRoute(BOX, [at(20, 27)])).toBe(Number.POSITIVE_INFINITY);
  });

  test("a box lies within another also where their edges touch", () => {
    expect(within(BOX, BOX)).toBe(true);
    expect(within({ ...BOX, x: 11 }, BOX)).toBe(false);
    expect(within({ ...BOX, height: 11 }, BOX)).toBe(false);
  });
});

describe("two segments", () => {
  test("they cross inside both, in either order; touching ends do not count", () => {
    const across = segment(0, 10, 20, 10);
    expect(crosses(across, segment(10, 0, 10, 20))).toBe(true);
    expect(crosses(segment(10, 20, 10, 0), across)).toBe(true);
    // A T: the vertical one ends on the horizontal one, or starts at its end.
    expect(crosses(across, segment(10, 0, 10, 10))).toBe(false);
    expect(crosses(across, segment(20, 0, 20, 20))).toBe(false);
  });

  test("parallel ones, one on the other and those of no length do not cross", () => {
    const across = segment(0, 10, 20, 10);
    expect(crosses(across, segment(5, 10, 15, 10))).toBe(false);
    expect(crosses(across, segment(0, 12, 20, 12))).toBe(false);
    expect(crosses(across, segment(10, 10, 10, 10))).toBe(false);
    expect(crosses(segment(10, 10, 10, 10), segment(10, 0, 10, 20))).toBe(false);
  });

  test("a slanted one crosses nothing: the routes are orthogonal", () => {
    const slanted = segment(0, 5, 20, 15);
    expect(crosses(segment(10, 0, 10, 20), slanted)).toBe(false);
    expect(crosses(slanted, segment(10, 0, 10, 20))).toBe(false);
    expect(crosses(slanted, segment(0, 10, 20, 10))).toBe(false);
  });

  test("they run alongside closer than the gap where they share some extent", () => {
    const down = segment(0, 0, 0, 40);
    expect(alongside(down, segment(ROUTE_GAP - 1, 20, ROUTE_GAP - 1, 60))).toBe(true);
    expect(alongside(down, segment(ROUTE_GAP, 20, ROUTE_GAP, 60))).toBe(false);
    // One goes on where the other ends.
    expect(alongside(down, segment(0, 40, 0, 60))).toBe(false);
    expect(alongside(down, segment(5, 20, 5, 60), 5)).toBe(false);
  });
});

test("a route's segments leave out those of no length", () => {
  expect(segmentsOf([at(0, 0), at(0, 0), at(0, 5), at(5, 5), at(5, 5)])).toEqual([
    segment(0, 0, 0, 5),
    segment(0, 5, 5, 5),
  ]);
});

test("the ancestors of an item, the nearest first", () => {
  const parents = new Map([
    ["module", "card"],
    ["card", "lane"],
  ]);
  expect(ancestors("module", parents)).toEqual(["card", "lane"]);
  expect(ancestors("lane", parents)).toEqual([]);
});
