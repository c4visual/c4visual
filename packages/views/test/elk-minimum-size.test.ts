/**
 * ELK 0.12 layered applies a compound's `elk.nodeSize.minimum` with x and y swapped when it lays
 * out across hierarchy levels (`elk.hierarchyHandling: INCLUDE_CHILDREN`) with direction DOWN.
 * The layout relies on it: `minimumWidth` in src/layout/layout-view.ts passes a
 * compound element card's or a group lane's minimum width second, `(0, width)`. This pins the
 * behaviour on the layout's own root options, so that an elkjs upgrade that fixes it fails here,
 * naming the cause, before compound card widths silently turn into heights.
 */

import ELK from "elkjs/lib/elk.bundled.js";
import type { ElkNode } from "elkjs/lib/elk-api";
import { beforeAll, describe, expect, test } from "vitest";
import { ELK_LAYOUT_OPTIONS } from "../src/layout/layout-view";

/** A compound with one 100 × 40 child and 20 px padding: 140 × 80 without a minimum size. */
function compound(id: string, minimum: string): ElkNode {
  return {
    id,
    layoutOptions: {
      "elk.padding": "[top=20,left=20,bottom=20,right=20]",
      "elk.nodeSize.constraints": "MINIMUM_SIZE",
      "elk.nodeSize.minimum": minimum,
    },
    children: [{ id: `${id}_child`, width: 100, height: 40 }],
  };
}

const FIX =
  "ELK now applies elk.nodeSize.minimum the right way round under INCLUDE_CHILDREN and " +
  "direction DOWN: switch `minimumWidth` (used by `compoundOptions`) in " +
  "src/layout/layout-view.ts to `(w, 0)` and update this test";

let laidOut: ReadonlyMap<string, { width?: number; height?: number }> = new Map();

// Loading ELK and the one layout go into the hook: the cases only read the result.
beforeAll(async () => {
  const result = await new ELK().layout({
    id: "root",
    layoutOptions: { ...ELK_LAYOUT_OPTIONS },
    children: [compound("written", "(228, 0)"), compound("transposed", "(0, 228)")],
  });
  laidOut = new Map((result.children ?? []).map((child) => [child.id, child]));
});

describe("ELK's transposed nodeSize.minimum for compounds", () => {
  test("the layout's root options are layered, top-down, across hierarchy levels", () => {
    expect(ELK_LAYOUT_OPTIONS).toMatchObject({
      "elk.algorithm": "layered",
      "elk.direction": "DOWN",
      "elk.hierarchyHandling": "INCLUDE_CHILDREN",
    });
  });

  test("a minimum of (228, 0) comes back 140 × 228: its x is applied to the height", () => {
    const { width, height } = laidOut.get("written") ?? {};
    expect({ width, height }, FIX).toEqual({ width: 140, height: 228 });
  });

  test("a minimum of (0, 228), as the layout passes it, makes the compound 228 wide", () => {
    const { width, height } = laidOut.get("transposed") ?? {};
    expect({ width, height }, FIX).toEqual({ width: 228, height: 80 });
  });
});
