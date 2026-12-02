// The capability map fills its canvas: the page measures its content column and the
// height the window leaves a diagram (`diagramAreaHeight`) and lays the map out for what a fit
// shows of them (`fitRoom`); the canvas starts with the map's whole width. jsdom lays nothing
// out, so this file checks the numbers behind it on the example's map; that the page draws the
// demo company's map across the window at 3840, 1920 and 1440px is
// e2e/demo/map-capability-columns.spec.ts.
import {
  FIT_MAX_ZOOM,
  fitRoom,
  READABLE_ZOOM,
  startViewport,
  viewBounds,
} from "@c4visual/diagram-ui";
import {
  CAPABILITY_READABLE_ZOOM,
  type CapabilityHeatmapRequest,
  type ViewBox,
} from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { CAPABILITY_MIN_ZOOM } from "../src/features/capabilities/capabilities-page";
import { diagramAreaHeight } from "../src/features/views/view-frame";
import { deriveAndLayout } from "../src/features/views/worker/derive";
import { exampleCompiled } from "./example";

const REQUEST: CapabilityHeatmapRequest = {
  type: "capabilityHeatmap",
  audience: "management",
  filters: {},
  ref: "main",
};

/** The map laid out for a panel `canvas` px wide in a window `window` px high, and its start. */
async function mapFor(canvas: number, window: number) {
  const room = { width: fitRoom(canvas), height: fitRoom(diagramAreaHeight(window)) };
  const graph = await deriveAndLayout(await exampleCompiled(), REQUEST, { locale: "de", ...room });
  const bounds = viewBounds(graph) as ViewBox;
  const start = startViewport(
    bounds,
    canvas,
    diagramAreaHeight(window),
    0.1,
    CAPABILITY_MIN_ZOOM,
    "top",
    FIT_MAX_ZOOM,
    "width",
  );
  return { graph, room, start };
}

describe("the capability map in its canvas", () => {
  test("the height a diagram gets: the window less its margin and the legend row", () => {
    expect(diagramAreaHeight(1080)).toBe(1080 - 24 - 64);
    // a small window caps the canvas at 420px, the legend row included
    expect(diagramAreaHeight(300)).toBe(420 - 64);
  });

  test("a wide window: the columns fill the panel's width at zoom 1", async () => {
    const { graph, room, start } = await mapFor(3554, 1859);
    const width = graph.layout?.width ?? 0;
    expect(width).toBeLessThanOrEqual(room.width);
    expect(width).toBeGreaterThan(room.width - 8);
    expect(start.zoom).toBe(1);
  });

  test("a small window: the map starts at a readable zoom, filling the panel's width", async () => {
    const { graph, room, start } = await mapFor(700, 700);
    const width = graph.layout?.width ?? 0;
    expect(start.zoom).toBeGreaterThanOrEqual(READABLE_ZOOM);
    expect(start.zoom).toBeLessThanOrEqual(1);
    expect(room.width - width * start.zoom).toBeLessThan(8);
    expect(CAPABILITY_READABLE_ZOOM).toBe(READABLE_ZOOM);
    // the start floor stays below the readable zoom, for a single column wider than the page
    expect(CAPABILITY_MIN_ZOOM).toBeLessThan(READABLE_ZOOM);
  });
});
