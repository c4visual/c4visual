// The Editor page's three layouts and the full screen's: the breakpoints are
// the panels' widths and gaps, and the container-query classes Tailwind reads name the same numbers.
import { describe, expect, test } from "vitest";
import {
  BLOCKS_OPEN_WIDE_FROM,
  BLOCKS_RAIL_WIDE_FROM,
  EDITOR_BLOCKS_OPEN_LAYOUT,
  EDITOR_BLOCKS_RAIL_LAYOUT,
  EDITOR_FULL_LAYOUT,
  EDITOR_LAYOUT,
  EDITOR_MIN_WIDTH,
  editorLayout,
  editorLayoutClasses,
  FILES_WIDTH,
  FULL_GAP,
  FULL_LARGE_FROM,
  FULL_MEDIUM_FROM,
  FULL_PREVIEW_WIDTH,
  FULL_WIDE_FROM,
  fullScreenLayout,
  MEDIUM_FROM,
  PANEL_GAP,
  PREVIEW_WIDTH,
  WIDE_FROM,
  WORKSPACE_HEIGHT,
} from "../src/features/editor/editor-layout";

describe("editorLayout", () => {
  test("the editor keeps its minimum width beside the file list and the preview", () => {
    expect(MEDIUM_FROM).toBe(FILES_WIDTH + PANEL_GAP + EDITOR_MIN_WIDTH);
    expect(WIDE_FROM).toBe(MEDIUM_FROM + PANEL_GAP + PREVIEW_WIDTH);
    expect([MEDIUM_FROM, WIDE_FROM]).toEqual([748, 1148]);
  });

  test("wide, medium and narrow by the content's width", () => {
    // The content widths of the checked windows (sidebar 220px or the 64px rail, 2 × 24px padding).
    expect(editorLayout(1920 - 220 - 48)).toBe("wide");
    expect(editorLayout(1920 - 64 - 48)).toBe("wide");
    // The design's 1440px with a classic Windows scrollbar (about 17px): still wide.
    expect(editorLayout(1440 - 17 - 220 - 48)).toBe("wide");
    expect(editorLayout(1180 - 220 - 48)).toBe("medium");
    expect(editorLayout(1180 - 64 - 48)).toBe("medium");
    expect(editorLayout(1000 - 64 - 48)).toBe("medium");
    expect(editorLayout(1000 - 220 - 48)).toBe("narrow");
    expect(editorLayout(WIDE_FROM)).toBe("wide");
    expect(editorLayout(WIDE_FROM - 1)).toBe("medium");
    expect(editorLayout(MEDIUM_FROM)).toBe("medium");
    expect(editorLayout(MEDIUM_FROM - 1)).toBe("narrow");
    expect(editorLayout(320)).toBe("narrow");
  });

  test("the classes query the same breakpoints and widths", () => {
    const classes = Object.values(EDITOR_LAYOUT).join(" ").split(" ");
    const queries = new Set(
      classes.flatMap((name) => /^@min-\[(\d+)px\]:/.exec(name)?.slice(1) ?? []).map(Number),
    );
    expect([...queries].sort((a, b) => a - b)).toEqual([MEDIUM_FROM, WIDE_FROM]);
    expect(EDITOR_LAYOUT.files).toContain(`@min-[${MEDIUM_FROM}px]:w-[${FILES_WIDTH}px]`);
    expect(EDITOR_LAYOUT.preview).toContain(`@min-[${WIDE_FROM}px]:w-[${PREVIEW_WIDTH}px]`);
    expect(EDITOR_LAYOUT.filesButton).toContain(`@min-[${MEDIUM_FROM}px]:hidden`);
    expect(EDITOR_LAYOUT.row).toContain(`@min-[${WIDE_FROM}px]:flex-row`);
    expect(EDITOR_LAYOUT.workspace).toContain(`@min-[${MEDIUM_FROM}px]:flex-row`);
  });
});

describe("the page fits the window where the preview sits beside the editor", () => {
  test.each([
    ["without „Bausteine“", EDITOR_LAYOUT, WIDE_FROM],
    ["with the panel open", EDITOR_BLOCKS_OPEN_LAYOUT, BLOCKS_OPEN_WIDE_FROM],
    ["with the rail", EDITOR_BLOCKS_RAIL_LAYOUT, BLOCKS_RAIL_WIDE_FROM],
  ])("%s: the workspace has the window's height, Diagnosen at most 240px", (_, layout, from) => {
    const at = (classes: string) => `@min-[${from}px]:${classes}`;
    expect(layout.workspace).toContain(at(WORKSPACE_HEIGHT));
    expect(layout.workspace).toContain(at("items-stretch"));
    expect(layout.filesPanel).toContain(at("overflow-y-auto"));
    expect(layout.row).toContain(at("flex-1"));
    expect(layout.source).toContain(at("flex-1"));
    expect(layout.preview).toContain(at("overflow-y-auto"));
    expect(layout.diagnostics).toContain(at("max-h-[240px]"));
    expect(layout.diagnostics).toContain(at("overflow-y-auto"));
  });
});

describe("fullScreenLayout", () => {
  test("the editor keeps its minimum width beside the file list and the 384px or 640px preview", () => {
    expect(FULL_MEDIUM_FROM).toBe(FILES_WIDTH + FULL_GAP + EDITOR_MIN_WIDTH);
    expect(FULL_WIDE_FROM).toBe(FULL_MEDIUM_FROM + FULL_GAP + PREVIEW_WIDTH);
    expect(FULL_LARGE_FROM).toBe(FULL_MEDIUM_FROM + FULL_GAP + FULL_PREVIEW_WIDTH);
    expect([FULL_MEDIUM_FROM, FULL_WIDE_FROM, FULL_LARGE_FROM]).toEqual([744, 1140, 1396]);
  });

  test("at 1920 the 640px preview, at 1280 the 384px one (the window less 2 × 12px)", () => {
    expect(fullScreenLayout(1920 - 2 * FULL_GAP)).toBe("large");
    expect(fullScreenLayout(1280 - 2 * FULL_GAP)).toBe("wide");
    // 1920: Dateien 232 | the editor 1000 | Vorschau 640, as the design draws it.
    expect(1920 - 2 * FULL_GAP - FILES_WIDTH - 2 * FULL_GAP - FULL_PREVIEW_WIDTH).toBe(1000);
    expect(1280 - 2 * FULL_GAP - FILES_WIDTH - 2 * FULL_GAP - PREVIEW_WIDTH).toBeGreaterThanOrEqual(
      EDITOR_MIN_WIDTH,
    );
    expect(fullScreenLayout(FULL_LARGE_FROM - 1)).toBe("wide");
    expect(fullScreenLayout(FULL_WIDE_FROM - 1)).toBe("medium");
    expect(fullScreenLayout(FULL_MEDIUM_FROM - 1)).toBe("narrow");
  });

  test("the classes query the same breakpoints and widths; the page as usual keeps its own", () => {
    const classes = Object.values(EDITOR_FULL_LAYOUT).join(" ").split(" ");
    const queries = new Set(
      classes.flatMap((name) => /^@min-\[(\d+)px\]:/.exec(name)?.slice(1) ?? []).map(Number),
    );
    expect([...queries].sort((a, b) => a - b)).toEqual([
      FULL_MEDIUM_FROM,
      FULL_WIDE_FROM,
      FULL_LARGE_FROM,
    ]);
    expect(EDITOR_FULL_LAYOUT.files).toContain(`@min-[${FULL_MEDIUM_FROM}px]:w-[${FILES_WIDTH}px]`);
    expect(EDITOR_FULL_LAYOUT.preview).toContain(
      `@min-[${FULL_WIDE_FROM}px]:w-[${PREVIEW_WIDTH}px]`,
    );
    expect(EDITOR_FULL_LAYOUT.preview).toContain(
      `@min-[${FULL_LARGE_FROM}px]:w-[${FULL_PREVIEW_WIDTH}px]`,
    );
    expect(EDITOR_FULL_LAYOUT.row).toContain(`@min-[${FULL_WIDE_FROM}px]:flex-row`);
    expect(EDITOR_FULL_LAYOUT.diagnostics).toContain(`@min-[${FULL_WIDE_FROM}px]:h-[240px]`);
    expect(EDITOR_FULL_LAYOUT.room).toContain(`p-${FULL_GAP / 4}`);
    expect(EDITOR_FULL_LAYOUT.workspace).toContain(`gap-${FULL_GAP / 4}`);
    expect(editorLayoutClasses(true)).toBe(EDITOR_FULL_LAYOUT);
    expect(editorLayoutClasses(false)).toBe(EDITOR_LAYOUT);
    expect(Object.keys(EDITOR_FULL_LAYOUT).sort()).toEqual(Object.keys(EDITOR_LAYOUT).sort());
  });
});
