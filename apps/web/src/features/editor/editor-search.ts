import type { SourceLocation } from "@c4visual/model";
import { type HistoryState, useLocation } from "@tanstack/react-router";
import { z } from "zod";
import type { CursorPosition } from "./monaco/editor-session";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /**
     * A navigation that reveals a place in the editor (a finding, a source link, go to
     * definition) counts up from the current one (`revealState`): the editor reveals it again
     * also when the URL stays the same and the cursor moved since.
     */
    readonly reveal?: number;
    /**
     * The page load whose click made `reveal` (`performance.timeOrigin`): the browser keeps the
     * history state over a reload, but a reveal of an earlier load did not come from a click of
     * this one and takes no focus (`isClickReveal`).
     */
    readonly revealLoad?: number;
  }
}

/** This page load, as `revealState` stamps it on a reveal. */
const PAGE_LOAD = performance.timeOrigin;

/**
 * Search params of `/r/$ref/editor`: the workspace path to open and the 1-based line and column to
 * reveal (`?file=catalog/systems.c4v&line=12&column=3`), and with `endLine` and `endColumn` (1-based,
 * exclusive) the range from there to select (a finding's whole range); `full=1` shows the editor
 * in full screen. Invalid values are dropped, so old or hand-made links still open
 * the editor.
 */
export const EditorSearch = z.object({
  file: z.string().min(1).optional().catch(undefined),
  line: z.coerce.number().int().positive().optional().catch(undefined),
  column: z.coerce.number().int().positive().optional().catch(undefined),
  endLine: z.coerce.number().int().positive().optional().catch(undefined),
  endColumn: z.coerce.number().int().positive().optional().catch(undefined),
  full: z.literal(1).optional().catch(undefined),
});

export type EditorSearch = z.infer<typeof EditorSearch>;

/**
 * `validateSearch` of the route. An invalid value stays in the result as `undefined`: the router
 * lays the validated search over the raw one, so a missing key would keep the raw value.
 */
export function parseEditorSearch(search: Record<string, unknown>): EditorSearch {
  return EditorSearch.parse(search);
}

/** The file a search opens: the named one, else `c4visual.json`, else the first file. */
export function fileToOpen(
  search: EditorSearch,
  paths: readonly string[],
): { readonly path: string; readonly exists: boolean } | undefined {
  if (search.file !== undefined) return { path: search.file, exists: paths.includes(search.file) };
  const path = paths.includes("c4visual.json") ? "c4visual.json" : paths[0];
  return path === undefined ? undefined : { path, exists: true };
}

/** A range to reveal in the editor: its 1-based start and, for a range with text, its end. */
export interface EditorRange {
  readonly at: CursorPosition;
  readonly end?: CursorPosition;
}

/**
 * The 1-based range of `source`: the model's 0-based lines and characters as the editor's lines
 * and columns. An empty range has no `end`: the editor only moves the cursor there.
 */
export function editorRangeOf(source: SourceLocation): EditorRange {
  const { start, end } = source.range;
  const at = { line: start.line + 1, column: start.character + 1 };
  return end.line === start.line && end.character === start.character
    ? { at }
    : { at, end: { line: end.line + 1, column: end.character + 1 } };
}

/** The search part of a range (`line`, `column`, and `endLine`, `endColumn` with an end). */
export function rangeSearch(range: EditorRange): {
  readonly line: number;
  readonly column: number;
  readonly endLine?: number;
  readonly endColumn?: number;
} {
  const { at, end } = range;
  return end === undefined
    ? { line: at.line, column: at.column }
    : { line: at.line, column: at.column, endLine: end.line, endColumn: end.column };
}

/**
 * The history state of a navigation that reveals a place: `reveal` one up from the current
 * location's. A new state makes the router commit the navigation also to the same URL (it skips
 * one with the same URL and state), and the editor reveals the place again (`useRevealRequest`).
 * As a state updater it counts at the click, from the location then.
 */
export function revealState(current: HistoryState): HistoryState {
  return { reveal: (current.reveal ?? 0) + 1, revealLoad: PAGE_LOAD };
}

/** The location's `reveal` (`revealState`): a new value asks the editor to reveal again. */
export function useRevealRequest(): number | undefined {
  return useLocation({ select: (location) => location.state.reveal });
}

/**
 * The state's reveal came from a click on a finding or a source link in this page load, so the
 * editor takes the focus with it, as VS Code's problems panel does. A reload keeps
 * the history state of an earlier load and a pasted link with `?line` has none: neither steals
 * the focus.
 */
export function isClickReveal(state: HistoryState): boolean {
  return state.reveal !== undefined && state.revealLoad === PAGE_LOAD;
}

/** `isClickReveal` of the location's state. */
export function useRevealFocus(): boolean {
  return useLocation({ select: (location) => isClickReveal(location.state) });
}

/** The search that opens `source` in the editor and selects its range. */
export function editorSearchAt(source: SourceLocation): {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly endLine?: number;
  readonly endColumn?: number;
} {
  return { file: source.file, ...rangeSearch(editorRangeOf(source)) };
}
