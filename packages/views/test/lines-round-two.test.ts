/**
 * Lines round two: labels on their own line
 * (`labels.ts`), lines that end side by side on one box joined into a trunk (`trunks.ts`) and the
 * short way across a band even where it crosses a line (`shortcuts.ts`). Tiny hand-made routes,
 * one rule per case; the example views are covered by the size budget (`layout-budget.test.ts`).
 */

import type { ViewBox, ViewPoint } from "@c4visual/views";
import { beforeAll, describe, expect, test } from "vitest";
import type { ElkRoute } from "../src/layout/header-detours";
import { LABEL_BUDGET, placeLabels } from "../src/layout/labels";
import { shortcutRoutes } from "../src/layout/shortcuts";
import { joinTrunks, type TrunkEnds } from "../src/layout/trunks";
import { warmUpLayout } from "./warm-up";

beforeAll(warmUpLayout);

const box = (x: number, y: number, width: number, height: number): ViewBox => ({
  x,
  y,
  width,
  height,
});
const route = (id: string, source: string, target: string, points: ViewPoint[]): ElkRoute => ({
  id,
  source,
  target,
  points,
});
const bounds = { width: 1000, height: 1000 };
const noParents = new Map<string, string>();

describe("labels on their own line", () => {
  const boxes = new Map([
    ["a", box(100, 100, 120, 56)],
    ["b", box(100, 500, 120, 56)],
  ]);
  const around = {
    boxes,
    solid: new Set(boxes.keys()),
    keepOut: [],
    gap: 4,
    parents: noParents,
    bounds,
  };
  const count = { width: 16, height: 18 };

  test("a count sits centred on its line, at the middle of the route", () => {
    const line = route("e", "a", "b", [
      { x: 160, y: 156 },
      { x: 160, y: 500 },
    ]);
    const { labels } = placeLabels([line], new Map([["e", count]]), new Map(), around);
    expect(labels.get("e")).toEqual({ x: 152, y: 319, width: 16, height: 18 });
  });

  test("never over a heading: it moves along its line, away from the lane's label row", () => {
    const line = route("e", "a", "b", [
      { x: 160, y: 156 },
      { x: 160, y: 500 },
    ]);
    const heading = box(140, 300, 200, 60);
    const { labels } = placeLabels([line], new Map([["e", count]]), new Map(), {
      ...around,
      keepOut: [heading],
    });
    const placed = labels.get("e") as ViewBox;
    expect(placed.x).toBe(152);
    // Clear of the heading by its clearance, still on the line.
    expect(
      placed.y + placed.height <= heading.y - 12 || placed.y >= heading.y + heading.height + 12,
    ).toBe(true);
  });

  test("never on a stretch another line shares (a trunk): it sits on the line's own part", () => {
    const own = route("e", "a", "b", [
      { x: 160, y: 156 },
      { x: 160, y: 300 },
      { x: 180, y: 300 },
      { x: 180, y: 500 },
    ]);
    const other = route("f", "a", "b", [
      { x: 200, y: 156 },
      { x: 200, y: 300 },
      { x: 180, y: 300 },
      { x: 180, y: 500 },
    ]);
    const { labels } = placeLabels([own, other], new Map([["e", count]]), new Map(), around);
    const placed = labels.get("e") as ViewBox;
    // On the stretch at x 160 above the join, not on the shared trunk at x 180.
    expect(placed.x + placed.width / 2).toBe(160);
    expect(placed.y + placed.height).toBeLessThanOrEqual(300);
  });

  test("a label with few free places goes first, so two labels never overlap", () => {
    const boxesTwo = new Map([
      ["a", box(100, 100, 300, 56)],
      ["b", box(100, 400, 300, 56)],
    ]);
    const wide = { width: 120, height: 20 };
    const left = route("a-left", "a", "b", [
      { x: 200, y: 156 },
      { x: 200, y: 400 },
    ]);
    const right = route("b-right", "a", "b", [
      { x: 300, y: 156 },
      { x: 300, y: 400 },
    ]);
    const { labels, work } = placeLabels(
      [left, right],
      new Map([
        ["a-left", wide],
        ["b-right", wide],
      ]),
      new Map(),
      { ...around, boxes: boxesTwo, solid: new Set(boxesTwo.keys()) },
    );
    const [p, q] = [labels.get("a-left") as ViewBox, labels.get("b-right") as ViewBox];
    const overlap =
      p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height;
    expect(overlap).toBe(false);
    expect(work).toBeLessThanOrEqual(LABEL_BUDGET);
  });
});

describe("trunks: lines of one look that end side by side on one box", () => {
  const boxes = new Map([
    ["s1", box(0, 0, 100, 40)],
    ["s2", box(200, 0, 100, 40)],
    ["s3", box(400, 0, 100, 40)],
    ["t", box(150, 300, 200, 56)],
  ]);
  const plain: TrunkEnds = { look: "connector|", startHead: false, endHead: true };
  const around = (ends: Record<string, TrunkEnds>, labels = new Map()) => ({
    boxes,
    solid: new Set(boxes.keys()),
    keepOut: [],
    parents: noParents,
    ends: new Map(Object.entries(ends)),
    labels,
  });
  // Three strands 16 px apart that come down side by side into the top of `t`.
  const strands = [
    route("e1", "s1", "t", [
      { x: 50, y: 40 },
      { x: 50, y: 120 },
      { x: 234, y: 120 },
      { x: 234, y: 300 },
    ]),
    route("e2", "s2", "t", [
      { x: 250, y: 40 },
      { x: 250, y: 300 },
    ]),
    route("e3", "s3", "t", [
      { x: 450, y: 40 },
      { x: 450, y: 120 },
      { x: 266, y: 120 },
      { x: 266, y: 300 },
    ]),
  ];

  test("join far from the box and reach it as one trunk, one end point and one head", () => {
    const { routes } = joinTrunks(strands, around({ e1: plain, e2: plain, e3: plain }));
    const ends = routes.map((r) => r.points[r.points.length - 1]);
    expect(new Set(ends.map((p) => `${p?.x},${p?.y}`))).toEqual(new Set(["250,300"]));
    // They join where all three head straight down, as far from the box as that is free.
    // (e2 is the trunk; e1 and e3 run across to it 12 px below where they turned.)
    for (const r of [routes[0], routes[2]]) expect(r?.points).toContainEqual({ x: 250, y: 132 });
    // Still orthogonal.
    for (const r of routes)
      for (let i = 1; i < r.points.length; i++) {
        const [a, b] = [r.points[i - 1] as ViewPoint, r.points[i] as ViewPoint];
        expect(a.x === b.x || a.y === b.y).toBe(true);
      }
  });

  test("a line with a head never joins one without: they keep their own ends", () => {
    const { routes } = joinTrunks(
      strands,
      around({ e1: plain, e2: { ...plain, endHead: false }, e3: plain }),
    );
    expect(routes.map((r) => r.points[r.points.length - 1]?.x)).toEqual([234, 250, 266]);
  });

  test("a line of another look between them splits the group", () => {
    const { routes } = joinTrunks(
      strands,
      around({ e1: plain, e2: { ...plain, look: "info|" }, e3: plain }),
    );
    expect(routes.map((r) => r.points[r.points.length - 1]?.x)).toEqual([234, 250, 266]);
  });

  test("a member with a label keeps a stretch of its own long enough for it", () => {
    const { routes } = joinTrunks(
      strands,
      around({ e1: plain, e2: plain, e3: plain }, new Map([["e2", { width: 16, height: 18 }]])),
    );
    // e2 runs alone from its source down to where the others join it (the trunk at x 250): at
    // least the label and its margins.
    const join = Math.min(
      ...routes
        .filter((r) => r.id !== "e2")
        .flatMap((r) => r.points.filter((p) => p.x === 250).map((p) => p.y)),
    );
    expect(routes[1]?.points[0]?.x).toBe(250);
    expect(join - 40).toBeGreaterThanOrEqual(18 + 32);
  });
});

describe("the short way across a band, also where it crosses a line", () => {
  // The drop is 560 px (a multiple of the 8 px grid) or 563 px (not one): straight either way.
  test.each([600, 603])(
    "a line that runs far around takes the straight way down across one other line (target at %i)",
    (bottom) => {
      const boxes = new Map([
        ["top", box(400, 0, 120, 40)],
        ["bottom", box(400, bottom, 120, 40)],
      ]);
      // Far around the right side of a band, back to below the top box.
      const around = route("around", "top", "bottom", [
        { x: 460, y: 40 },
        { x: 460, y: 60 },
        { x: 900, y: 60 },
        { x: 900, y: bottom - 40 },
        { x: 460, y: bottom - 40 },
        { x: 460, y: bottom },
      ]);
      const across = route("across", "x", "y", [
        { x: 100, y: 300 },
        { x: 800, y: 300 },
      ]);
      const result = shortcutRoutes([around, across], {
        boxes,
        solid: new Set(boxes.keys()),
        keepOut: [],
        labels: new Map(),
        labelGap: 4,
        parents: noParents,
        bounds,
      });
      expect(result.routes[0]?.points).toEqual([
        { x: 460, y: 40 },
        { x: 460, y: bottom },
      ]);
    },
  );

  test("not through another line's label that would find no other place", () => {
    const boxes = new Map([
      ["top", box(400, 0, 120, 40)],
      ["bottom", box(400, 600, 120, 40)],
      ["left", box(300, 280, 60, 40)],
      ["right", box(560, 280, 60, 40)],
    ]);
    const around = route("around", "top", "bottom", [
      { x: 460, y: 40 },
      { x: 460, y: 60 },
      { x: 900, y: 60 },
      { x: 900, y: 560 },
      { x: 460, y: 560 },
      { x: 460, y: 600 },
    ]);
    // A short line between two cards whose label fills the gap between them.
    const short = route("short", "left", "right", [
      { x: 360, y: 300 },
      { x: 560, y: 300 },
    ]);
    const result = shortcutRoutes([around, short], {
      boxes,
      solid: new Set(boxes.keys()),
      keepOut: [],
      labels: new Map([["short", box(370, 304, 180, 20)]]),
      labelGap: 4,
      parents: noParents,
      bounds,
    });
    expect(result.routes[0]?.points).not.toEqual([
      { x: 460, y: 40 },
      { x: 460, y: 600 },
    ]);
  });
});
