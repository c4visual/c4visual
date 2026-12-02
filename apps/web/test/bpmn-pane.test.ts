import { READABLE_ZOOM } from "@c4visual/diagram-ui";
import { describe, expect, test } from "vitest";
import ARTIKEL_ANLEGEN from "../../../examples/demo-company/departments/arbeitsvorbereitung/processes/artikel-anlegen.bpmn?raw";
import ORDER_TO_CASH from "../../../examples/demo-company/departments/vertrieb/processes/order-to-cash.bpmn?raw";
import {
  bpmnDrawingBox,
  bpmnPaneHeight,
  OVERLAY_ROOM,
  PANE_WINDOW_MARGIN,
} from "../src/lib/bpmn-pane";

// The BPMN pane follows the drawing's lanes (readable at company size, 2026-11-17): a process of
// six or eight lanes is shown whole at the readable zoom where the window is high enough, a small
// one keeps the pane it had.

// The demo company's two largest processes, bundled by Vite (`?raw`), as test/example.ts does.

const FULL_HD = { width: 1920, height: 1080 };

describe("the drawing's box (bpmnDrawingBox)", () => {
  test("the union of the shapes' bounds and the edges' waypoints", () => {
    const xml = `<bpmndi:BPMNDiagram>
      <bpmndi:BPMNShape><dc:Bounds x="160" y="60" width="600" height="250" /></bpmndi:BPMNShape>
      <bpmndi:BPMNEdge><di:waypoint x="100" y="400" /><di:waypoint x="900" y="400" /></bpmndi:BPMNEdge>
    </bpmndi:BPMNDiagram>`;
    expect(bpmnDrawingBox(xml)).toEqual({ x: 100, y: 60, width: 800, height: 340 });
  });

  test("none without diagram interchange", () => {
    expect(bpmnDrawingBox("<definitions><process id='p'/></definitions>")).toBeUndefined();
  });

  test("Order-to-Cash: one pool of six lanes, 780 px high", () => {
    expect(bpmnDrawingBox(ORDER_TO_CASH)?.height).toBeGreaterThanOrEqual(780);
  });
});

describe("the pane's height (bpmnPaneHeight)", () => {
  const options = { min: 400, chrome: 48 } as const;

  test("a drawing of five lanes or more: the whole drawing at the readable zoom, on a 1920 × 1080 screen", () => {
    for (const xml of [ORDER_TO_CASH, ARTIKEL_ANLEGEN]) {
      const box = bpmnDrawingBox(xml);
      if (box === undefined) throw new Error("no drawing");
      const height = bpmnPaneHeight(box, { ...options, width: 1600, window: FULL_HD });
      expect(height).toBeGreaterThan(400);
      expect(height).toBeLessThanOrEqual(FULL_HD.height - PANE_WINDOW_MARGIN);
      // The drawing at the readable zoom, its overlays and the pane's chrome fit the height.
      expect(height).toBeGreaterThanOrEqual(
        Math.min(
          FULL_HD.height - PANE_WINDOW_MARGIN,
          Math.ceil(box.height * READABLE_ZOOM + OVERLAY_ROOM + options.chrome),
        ),
      );
    }
  });

  test("a small drawing keeps the pane it had; no drawing: the least height", () => {
    const small = { x: 0, y: 0, width: 600, height: 200 };
    expect(bpmnPaneHeight(small, { ...options, width: 1600, window: FULL_HD })).toBe(400);
    // The example's Order-to-Cash (two lanes, 1300 × 340) in the e2e suite's 1440 px window.
    const example = { x: 160, y: 60, width: 1300, height: 340 };
    expect(
      bpmnPaneHeight(example, { ...options, width: 1140, window: { width: 1440, height: 900 } }),
    ).toBe(400);
    expect(bpmnPaneHeight(undefined, options)).toBe(400);
  });

  test("never higher than the window less its margin, never lower than the least height", () => {
    const tall = { x: 0, y: 0, width: 1000, height: 3000 };
    expect(bpmnPaneHeight(tall, { ...options, width: 1600, window: FULL_HD })).toBe(
      FULL_HD.height - PANE_WINDOW_MARGIN,
    );
    expect(
      bpmnPaneHeight(tall, { ...options, width: 1600, window: { width: 800, height: 300 } }),
    ).toBe(400);
    // Without a window the height is not capped.
    expect(bpmnPaneHeight(tall, { ...options, width: 1600 })).toBeGreaterThan(2400);
  });

  test("with the page above it, the pane ends above the window's fold", () => {
    const tall = { x: 0, y: 0, width: 1000, height: 3000 };
    expect(bpmnPaneHeight(tall, { ...options, width: 1600, window: FULL_HD, above: 340 })).toBe(
      FULL_HD.height - PANE_WINDOW_MARGIN - 340,
    );
    // Never below the least height.
    expect(bpmnPaneHeight(tall, { ...options, width: 1600, window: FULL_HD, above: 900 })).toBe(
      400,
    );
  });

  test("a narrower pane zooms out no further than the readable zoom", () => {
    const box = { x: 0, y: 0, width: 2000, height: 800 };
    const narrow = bpmnPaneHeight(box, { ...options, width: 800 });
    const wide = bpmnPaneHeight(box, { ...options, width: 4000 });
    expect(narrow).toBe(Math.ceil(800 * READABLE_ZOOM + OVERLAY_ROOM + options.chrome));
    expect(wide).toBe(Math.ceil(800 + OVERLAY_ROOM + options.chrome));
  });
});
