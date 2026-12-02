import type { ViewBox, ViewPoint } from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { type RouteSurroundings, withoutBacktracks, withoutStubs } from "../src/layout/backtracks";

// Routes that ELK leads down and back up again, on hand-built routes taken from the
// example; the example views are covered by test/layout-budget.test.ts (no route turns back).

const route = (...xy: number[]): ViewPoint[] =>
  Array.from({ length: xy.length / 2 }, (_, i) => ({ x: xy[2 * i] ?? 0, y: xy[2 * i + 1] ?? 0 }));
const box = (x: number, y: number, width: number, height: number): ViewBox => ({
  x,
  y,
  width,
  height,
});

describe("withoutBacktracks", () => {
  // L2 of the MES by ISA-95 level (Expert): a Stammdaten object on the layer of the level-3 lane
  // that holds the MES; ELK enters the lane through its top, above the object's bottom.
  const loop = route(90, 476, 90, 502, 420, 502, 420, 404, 422, 404, 422, 420, 422, 529);

  test("cuts the loop off where the route first turned and goes on across at that height", () => {
    expect(withoutBacktracks(loop, [])).toEqual(route(90, 476, 90, 502, 422, 502, 422, 529));
  });

  test("keeps the loop where the run across would pass through a node or label", () => {
    expect(withoutBacktracks(loop, [box(200, 490, 60, 30)])).toBe(loop);
  });

  test("an obstacle only touched by the run across does not count", () => {
    expect(withoutBacktracks(loop, [box(200, 446, 60, 56)])).not.toBe(loop);
  });

  test("cuts a loop of a route that runs up (an edge turned for ELK) the same way", () => {
    const mirrored = (points: readonly ViewPoint[]) =>
      points.map((point) => ({ x: point.x, y: 1000 - point.y }));
    expect(withoutBacktracks(mirrored(loop), [])).toEqual(
      mirrored(route(90, 476, 90, 502, 422, 502, 422, 529)),
    );
  });

  test("leaves a route without loops as it is", () => {
    const straight = route(10, 10, 10, 50, 80, 50, 80, 90);
    expect(withoutBacktracks(straight, [])).toBe(straight);
    // Up and down without coming back past where it turned: not a loop.
    const hook = route(10, 10, 10, 50, 80, 50, 80, 30, 90, 30, 90, 40);
    expect(withoutBacktracks(hook, [])).toBe(hook);
  });
});

describe("withoutStubs", () => {
  // L3 of the ERP by site (Key user): ERP → CRM, the CRM above the ERP, ELK breaks the cycle
  // CRM ⇄ ERP by reversing it and leads it out of the ERP's bottom.
  const erp = box(151, 669, 836, 104);
  const crm = box(104, 524, 112, 56);
  const around: RouteSurroundings = {
    source: erp,
    target: crm,
    obstacles: [],
    label: box(44, 600, 95, 34),
    labelGap: 4,
  };
  const stub = route(231, 773, 231, 783, 141, 783, 141, 580);

  test("a route that leaves its source past its far side leaves it from the side instead", () => {
    expect(withoutStubs(stub, around)).toEqual(route(151, 721, 141, 721, 141, 580));
  });

  test("a route that runs past its target and back into it reaches it from the side instead", () => {
    // L3 of the ERP by ISA-95 level (Key user): CRM → ERP, up past the ERP's top and down into it.
    const into = route(174, 641, 174, 408, 526, 408, 526, 423);
    const ends = { ...around, source: box(137, 641, 112, 56), target: box(413, 423, 836, 104) };
    expect(withoutStubs(into, { ...ends, label: box(44, 464, 128, 18) })).toEqual(
      route(174, 641, 174, 475, 413, 475),
    );
  });

  test("keeps the stub where the new part would pass through an obstacle", () => {
    expect(withoutStubs(stub, { ...around, obstacles: [box(143, 700, 6, 40)] })).toBe(stub);
  });

  test("keeps the stub where the label would no longer lie beside the route", () => {
    expect(withoutStubs(stub, { ...around, label: box(160, 776, 60, 18) })).toBe(stub);
  });

  test("leaves a route that runs straight on from its source as it is", () => {
    const down = route(231, 773, 231, 800, 141, 800, 141, 900);
    expect(withoutStubs(down, around)).toBe(down);
  });
});
