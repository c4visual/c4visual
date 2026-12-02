/**
 * The messages between the extension and the preview's webview (`postMessage`). Pure
 * and without imports at run time: the extension's bundle and the webview's take it.
 *
 * - Extension → webview (`HostMessage`): `state` (what the preview shows: the laid-out view, the
 *   pin, the file the cursor is in) and `theme` (light or dark, from VS Code's theme kind).
 * - Webview → extension (`WebviewMessage`): `ready` once its script runs (the extension then sends
 *   the theme and the state, also after VS Code reloaded a hidden webview), `togglePin`
 *   ("Anheften" pressed) and `toggleGroup` (a group's chevron pressed on the view of declaration
 *   `key`: the extension collapses or expands it and asks for the view again).
 */
import type { PreviewGraph } from "./protocol";

/** What the preview shows. */
export interface PreviewState {
  /** The view of the followed or pinned declaration; none before the first declaration. */
  readonly view?: PreviewGraph;
  /** "Anheften" is pressed: the view stays with its declaration wherever the cursor goes. */
  readonly pinned: boolean;
  /** The name of the file the cursor is in, for the pinned meta line. */
  readonly cursorFile?: string;
}

export type HostMessage =
  | { readonly type: "state"; readonly state: PreviewState }
  | { readonly type: "theme"; readonly dark: boolean };

export type WebviewMessage =
  | { readonly type: "ready" }
  | { readonly type: "togglePin" }
  | { readonly type: "toggleGroup"; readonly key: string; readonly group: string };

/** Whether a message the webview sent is one of ours (anything else is ignored). */
export function isWebviewMessage(value: unknown): value is WebviewMessage {
  if (typeof value !== "object" || value === null) return false;
  const { type, key, group } = value as { type?: unknown; key?: unknown; group?: unknown };
  if (type === "toggleGroup") {
    return typeof key === "string" && key !== "" && typeof group === "string" && group !== "";
  }
  return type === "ready" || type === "togglePin";
}

/** Whether a message the webview received is one of the extension's. */
export function isHostMessage(value: unknown): value is HostMessage {
  if (typeof value !== "object" || value === null) return false;
  const message = value as { type?: unknown; state?: unknown; dark?: unknown };
  if (message.type === "theme") return typeof message.dark === "boolean";
  if (message.type !== "state" || typeof message.state !== "object" || message.state === null) {
    return false;
  }
  return typeof (message.state as { pinned?: unknown }).pinned === "boolean";
}

/**
 * VS Code's `ColorThemeKind` (`vscode.window.activeColorTheme.kind`): 1 light, 2 dark, 3 high
 * contrast (dark), 4 high contrast light. Named here so the webview's tests need no `vscode`.
 */
export const COLOR_THEME_KIND = { light: 1, dark: 2, highContrast: 3, highContrastLight: 4 };

/** Whether the preview takes the C4visual dark tokens for a theme kind: dark and high contrast. */
export function isDarkTheme(kind: number): boolean {
  return kind === COLOR_THEME_KIND.dark || kind === COLOR_THEME_KIND.highContrast;
}
