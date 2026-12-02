/**
 * The Editor page's three layouts ("Preview below editor"), chosen by the width of the page's
 * content, never by the window alone: the workspace
 * is a CSS container (`@container`) and its panels follow container queries, so an expanded or
 * collapsed sidebar counts as it should.
 *
 * - **Wide** (from `WIDE_FROM`): Dateien | Editor | Vorschau side by side.
 * - **Medium** (from `MEDIUM_FROM`): Dateien | Editor side by side; the preview below the editor,
 *   at the editor's width.
 * - **Narrow** (below `MEDIUM_FROM`): the file list behind a "Dateien" button above the editor;
 *   the preview below the editor.
 *
 * Beside another panel the editor keeps at least `EDITOR_MIN_WIDTH`: the breakpoints are the sums
 * of the panels' widths and the 16px gaps between them. The diagnostics panel stays below the
 * editor and the preview in every layout. Where the preview sits beside the editor the workspace
 * fills the window under the page header (`WORKSPACE_HEIGHT`): the file list and the
 * preview scroll in their panels, „Diagnosen“ takes its rows up to 240px and scrolls beyond, and
 * Monaco takes the rest, so the page itself does not scroll.
 *
 * In full screen (`EDITOR_FULL_LAYOUT`) the panels fill the window under the slim
 * header, 12px apart and 12px from its edges (the design): from `FULL_LARGE_FROM` the preview is
 * 640px wide (E-5), from `FULL_WIDE_FROM` 384px as outside full screen, so the editor keeps its
 * 500px; below that the panels stack as outside full screen and the room under the header scrolls.
 */
export const FILES_WIDTH = 232;
export const PREVIEW_WIDTH = 384;
export const EDITOR_MIN_WIDTH = 500;
export const PANEL_GAP = 16;
export const MEDIUM_FROM = FILES_WIDTH + PANEL_GAP + EDITOR_MIN_WIDTH;
export const WIDE_FROM = MEDIUM_FROM + PANEL_GAP + PREVIEW_WIDTH;

/** Full screen: the gap between the panels and around them. */
export const FULL_GAP = 12;
/** Full screen: the large preview beside the editor (E-5). */
export const FULL_PREVIEW_WIDTH = 640;
export const FULL_MEDIUM_FROM = FILES_WIDTH + FULL_GAP + EDITOR_MIN_WIDTH;
export const FULL_WIDE_FROM = FULL_MEDIUM_FROM + FULL_GAP + PREVIEW_WIDTH;
export const FULL_LARGE_FROM = FULL_MEDIUM_FROM + FULL_GAP + FULL_PREVIEW_WIDTH;

/**
 * The „Bausteine | Elemente“ panel (docs/product/views.md, the DSL editor) between the file
 * list and the editor: 288px open, a 48px rail collapsed. Open, the wide layout starts 304px later
 * (`BLOCKS_OPEN_WIDE_FROM`), the file list sits beside it from `BLOCKS_OPEN_FILES_FROM` and below
 * that behind the „Dateien“ button above the editor, so the editor keeps its 500px beside the
 * panel from `BLOCKS_OPEN_MEDIUM_FROM`. Collapsed, the rail takes 64px of each breakpoint.
 */
export const BLOCKS_WIDTH = 288;
export const BLOCKS_RAIL_WIDTH = 48;
export const BLOCKS_OPEN_MEDIUM_FROM = BLOCKS_WIDTH + PANEL_GAP + EDITOR_MIN_WIDTH;
export const BLOCKS_OPEN_FILES_FROM = FILES_WIDTH + PANEL_GAP + BLOCKS_OPEN_MEDIUM_FROM;
export const BLOCKS_OPEN_WIDE_FROM = WIDE_FROM + BLOCKS_WIDTH + PANEL_GAP;
export const BLOCKS_RAIL_MEDIUM_FROM = MEDIUM_FROM + BLOCKS_RAIL_WIDTH + PANEL_GAP;
export const BLOCKS_RAIL_WIDE_FROM = WIDE_FROM + BLOCKS_RAIL_WIDTH + PANEL_GAP;

/**
 * The workspace's height where the preview sits beside the editor: the window less the
 * page above it (top bar and page header, 193px) and the page's bottom padding (32px), at least
 * 560px. Tailwind reads the classes below, so they repeat it as a literal.
 */
export const WORKSPACE_HEIGHT = "h-[max(560px,calc(100vh-225px))]";

export type EditorLayout = "wide" | "medium" | "narrow";

/** The full screen's layouts: `large` has the 640px preview, `wide` the 384px one. */
export type FullScreenLayout = "large" | EditorLayout;

/** The layout at a content width in CSS px (the container queries of `EDITOR_LAYOUT`). */
export function editorLayout(width: number): EditorLayout {
  if (width >= WIDE_FROM) return "wide";
  if (width >= MEDIUM_FROM) return "medium";
  return "narrow";
}

/** The full screen's layout at the width of the room under its header, in CSS px. */
export function fullScreenLayout(width: number): FullScreenLayout {
  if (width >= FULL_LARGE_FROM) return "large";
  if (width >= FULL_WIDE_FROM) return "wide";
  if (width >= FULL_MEDIUM_FROM) return "medium";
  return "narrow";
}

/**
 * The classes of the layouts. Tailwind reads them from this file, so the breakpoints stand here
 * as literals: 748 is `MEDIUM_FROM`, 1148 `WIDE_FROM`, 232 `FILES_WIDTH` and 384
 * `PREVIEW_WIDTH` (`editor-layout.test.ts` holds them together).
 */
export const EDITOR_LAYOUT = {
  /** The workspace's room, the CSS container: the page's flow. */
  room: "",
  /** The file list (or its button) and the editor's column: stacked when narrow. */
  workspace:
    "flex flex-col gap-4 @min-[748px]:flex-row @min-[748px]:items-start @min-[1148px]:h-[max(560px,calc(100vh-225px))] @min-[1148px]:items-stretch",
  /** The "Dateien" button and the file list together: no box of their own here. */
  filesArea: "contents",
  /** The „Bausteine“ panel or its rail: not on this layout. */
  blocks: "hidden",
  /** The "Dateien" button, only when narrow. */
  filesButton: "self-start @min-[748px]:hidden",
  /** The file list: beside the editor from medium on, else behind the button (`hidden`). */
  files: "@min-[748px]:block @min-[748px]:w-[232px] @min-[748px]:flex-none",
  /** The file list's panel: as tall as its rows; when wide the workspace's height, scrolling. */
  filesPanel: "@min-[1148px]:h-full @min-[1148px]:overflow-y-auto",
  /** The editor, the preview and the diagnostics panel. */
  column: "flex min-w-0 flex-col gap-4 @min-[748px]:flex-1 @min-[1148px]:min-h-0",
  /** The editor and the preview: side by side only when wide, then the room above „Diagnosen“. */
  row: "flex flex-col gap-4 @min-[1148px]:min-h-0 @min-[1148px]:flex-1 @min-[1148px]:flex-row",
  /** The editor panel: the row's room beside the preview. */
  editor: "@min-[1148px]:flex-1",
  /** The open file's tab panel (path row, source, status row). */
  tabPanel: "@min-[1148px]:flex-1",
  /**
   * Monaco's box: the window's height less the page's header and status rows; when wide the
   * panel's room.
   */
  source: "h-[max(420px,calc(100vh-320px))] @min-[1148px]:h-auto @min-[1148px]:flex-1",
  /** The preview: its own width beside the editor (scrolling), else the editor's width below it. */
  preview: "@min-[1148px]:w-[384px] @min-[1148px]:flex-none @min-[1148px]:overflow-y-auto",
  /**
   * The preview's canvas: beside the editor it grows to the panel's height, the editor's; below
   * it the panel has no height of its own, so the canvas is the panel's minimum, 320px, a fixed
   * height (a flexed one would leave the canvas inside it none).
   */
  previewCanvas: "h-[320px] @min-[1148px]:h-auto @min-[1148px]:flex-1",
  /** „Diagnosen“: as tall as its rows; when wide at most 240px, scrolling. */
  diagnostics: "@min-[1148px]:max-h-[240px] @min-[1148px]:flex-none @min-[1148px]:overflow-y-auto",
} as const;

export type EditorLayoutClasses = { readonly [Key in keyof typeof EDITOR_LAYOUT]: string };

/**
 * The classes of the full screen: Dateien | Editor |
 * Vorschau as tall as the window allows above „Diagnosen“ (240px, scrolling), from 1140
 * (`FULL_WIDE_FROM`) on; 744 is `FULL_MEDIUM_FROM`, 1396 `FULL_LARGE_FROM`, 640
 * `FULL_PREVIEW_WIDTH`. Below 1140 the panels stack as outside full screen and the room scrolls.
 */
export const EDITOR_FULL_LAYOUT: EditorLayoutClasses = {
  room: "min-h-0 flex-1 overflow-y-auto p-3",
  filesArea: "contents",
  blocks: "hidden",
  workspace:
    "flex flex-col gap-3 @min-[744px]:flex-row @min-[744px]:items-start @min-[1140px]:h-full @min-[1140px]:items-stretch",
  filesButton: "self-start @min-[744px]:hidden",
  files: "@min-[744px]:block @min-[744px]:w-[232px] @min-[744px]:flex-none",
  filesPanel: "@min-[1140px]:h-full @min-[1140px]:overflow-y-auto",
  column: "flex min-w-0 flex-col gap-3 @min-[744px]:flex-1 @min-[1140px]:min-h-0",
  row: "flex flex-col gap-3 @min-[1140px]:min-h-0 @min-[1140px]:flex-1 @min-[1140px]:flex-row",
  editor: "@min-[1140px]:flex-1",
  tabPanel: "@min-[1140px]:flex-1",
  source: "h-[420px] @min-[1140px]:h-auto @min-[1140px]:flex-1",
  preview:
    "@min-[1140px]:w-[384px] @min-[1140px]:flex-none @min-[1140px]:overflow-y-auto @min-[1396px]:w-[640px]",
  previewCanvas: "h-[320px] @min-[1140px]:h-auto @min-[1140px]:flex-1",
  diagnostics: "@min-[1140px]:h-[240px] @min-[1140px]:flex-none @min-[1140px]:overflow-y-auto",
};

/**
 * The classes with the „Bausteine“ panel open: a grid whose areas
 * follow the content's width. From 1452 (`BLOCKS_OPEN_WIDE_FROM`) Dateien | Bausteine | Editor |
 * Vorschau; from 1052 (`BLOCKS_OPEN_FILES_FROM`) Dateien | Bausteine | Editor with the preview below;
 * from 804 (`BLOCKS_OPEN_MEDIUM_FROM`) Bausteine | Editor with the „Dateien“ button and its list
 * above the editor; below that all stacked. 288 is `BLOCKS_WIDTH`.
 */
export const EDITOR_BLOCKS_OPEN_LAYOUT: EditorLayoutClasses = {
  room: "",
  workspace:
    "grid grid-cols-[minmax(0,1fr)] items-start gap-4 [grid-template-areas:'top'_'blocks'_'main'] @min-[804px]:grid-cols-[288px_minmax(0,1fr)] @min-[804px]:grid-rows-[auto_1fr] @min-[804px]:[grid-template-areas:'blocks_top'_'blocks_main'] @min-[1052px]:grid-cols-[232px_288px_minmax(0,1fr)] @min-[1052px]:grid-rows-[auto] @min-[1052px]:[grid-template-areas:'files_blocks_main'] @min-[1452px]:h-[max(560px,calc(100vh-225px))] @min-[1452px]:grid-rows-[minmax(0,1fr)] @min-[1452px]:items-stretch",
  filesArea: "flex min-w-0 flex-col gap-4 [grid-area:top] @min-[1052px]:[grid-area:files]",
  filesButton: "self-start @min-[1052px]:hidden",
  files: "@min-[1052px]:block @min-[1452px]:min-h-0 @min-[1452px]:flex-1",
  filesPanel: "@min-[1452px]:h-full @min-[1452px]:overflow-y-auto",
  blocks:
    "h-[360px] [grid-area:blocks] @min-[804px]:h-[max(520px,calc(100vh-214px))] @min-[1452px]:h-auto @min-[1452px]:min-h-0",
  column: "flex min-w-0 flex-col gap-4 [grid-area:main] @min-[1452px]:min-h-0",
  row: "flex flex-col gap-4 @min-[1452px]:min-h-0 @min-[1452px]:flex-1 @min-[1452px]:flex-row",
  editor: "@min-[1452px]:flex-1",
  tabPanel: "@min-[1452px]:flex-1",
  source: "h-[max(420px,calc(100vh-320px))] @min-[1452px]:h-auto @min-[1452px]:flex-1",
  preview: "@min-[1452px]:w-[384px] @min-[1452px]:flex-none @min-[1452px]:overflow-y-auto",
  previewCanvas: "h-[320px] @min-[1452px]:h-auto @min-[1452px]:flex-1",
  diagnostics: "@min-[1452px]:max-h-[240px] @min-[1452px]:flex-none @min-[1452px]:overflow-y-auto",
};

/**
 * The classes with the „Bausteine“ panel collapsed to its 48px rail: Dateien |
 * rail | Editor from 812 (`BLOCKS_RAIL_MEDIUM_FROM`), the preview beside from 1212
 * (`BLOCKS_RAIL_WIDE_FROM`); below 812 the „Dateien“ button, the rail as a row and the editor
 * stacked.
 */
export const EDITOR_BLOCKS_RAIL_LAYOUT: EditorLayoutClasses = {
  room: "",
  workspace:
    "grid grid-cols-[minmax(0,1fr)] items-start gap-4 [grid-template-areas:'top'_'blocks'_'main'] @min-[812px]:grid-cols-[232px_48px_minmax(0,1fr)] @min-[812px]:[grid-template-areas:'files_blocks_main'] @min-[1212px]:h-[max(560px,calc(100vh-225px))] @min-[1212px]:grid-rows-[minmax(0,1fr)] @min-[1212px]:items-stretch",
  filesArea: "flex min-w-0 flex-col gap-4 [grid-area:top] @min-[812px]:[grid-area:files]",
  filesButton: "self-start @min-[812px]:hidden",
  files: "@min-[812px]:block @min-[1212px]:min-h-0 @min-[1212px]:flex-1",
  filesPanel: "@min-[1212px]:h-full @min-[1212px]:overflow-y-auto",
  blocks:
    "[grid-area:blocks] @min-[812px]:h-[max(520px,calc(100vh-214px))] @min-[1212px]:h-auto @min-[1212px]:min-h-0",
  column: "flex min-w-0 flex-col gap-4 [grid-area:main] @min-[1212px]:min-h-0",
  row: "flex flex-col gap-4 @min-[1212px]:min-h-0 @min-[1212px]:flex-1 @min-[1212px]:flex-row",
  editor: "@min-[1212px]:flex-1",
  tabPanel: "@min-[1212px]:flex-1",
  source: "h-[max(420px,calc(100vh-320px))] @min-[1212px]:h-auto @min-[1212px]:flex-1",
  preview: "@min-[1212px]:w-[384px] @min-[1212px]:flex-none @min-[1212px]:overflow-y-auto",
  previewCanvas: "h-[320px] @min-[1212px]:h-auto @min-[1212px]:flex-1",
  diagnostics: "@min-[1212px]:max-h-[240px] @min-[1212px]:flex-none @min-[1212px]:overflow-y-auto",
};

/**
 * The classes of the page as usual or in full screen; with the „Bausteine“ panel (`blocks`, the
 * page as usual only: full screen draws none) open or as its rail.
 */
export function editorLayoutClasses(
  full: boolean,
  blocks?: "open" | "closed",
): EditorLayoutClasses {
  if (full) return EDITOR_FULL_LAYOUT;
  if (blocks === "open") return EDITOR_BLOCKS_OPEN_LAYOUT;
  if (blocks === "closed") return EDITOR_BLOCKS_RAIL_LAYOUT;
  return EDITOR_LAYOUT;
}

/** True when `element` is drawn (not `display: none`, nor inside such an element). */
export function isShown(element: HTMLElement | null): boolean {
  return element !== null && element.getClientRects().length > 0;
}
