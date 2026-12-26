import { isDocumentPath } from "@c4visual/model";

/**
 * How the editor treats a workspace file: `.c4v` is the DSL with its Monarch highlighting; every
 * other file (`c4visual.json`, `.bpmn`) opens as plain text, without Monaco's JSON or XML services
 * (they would add their workers to the download).
 */
export const C4V_LANGUAGE = "c4visual";

export type EditorLanguage = typeof C4V_LANGUAGE | "plaintext";

export function editorLanguageOf(path: string): EditorLanguage {
  return path.endsWith(".c4v") ? C4V_LANGUAGE : "plaintext";
}

/**
 * True for a file the compiler ignores (spec §3; `classifyFile` of `@c4visual/engine` gives
 * `ignored`): anything but `c4visual.json` at the root, `.c4v` below `catalog/`, `.c4v` or `.bpmn`
 * below `departments/<id>/`, and the texts of documents (`isDocumentPath`). The same rule as the engine's, kept here so the page does not
 * load the engine (and Langium) for it; `test/editor-rules.test.ts` compares both.
 */
export function isIgnoredPath(path: string): boolean {
  if (path === "c4visual.json" || isDocumentPath(path)) return false;
  const segments = path.split("/");
  if (segments[0] === "catalog" && segments.length >= 2) return !path.endsWith(".c4v");
  if (segments[0] === "departments" && segments.length >= 3 && segments[1] !== "") {
    return !path.endsWith(".c4v") && !path.endsWith(".bpmn");
  }
  return true;
}

/** The URI scheme of the editor's models and the language server's documents. */
export const EDITOR_URI_SCHEME = "c4visual";

/**
 * The URI scheme of the read-only side of a comparison: highlighted like the file,
 * but never a document of the language server, which would see its declarations twice.
 */
export const COMPARE_URI_SCHEME = "c4visual-compare";

/**
 * The parts of a workspace path's model URI, for Monaco's `Uri.from`: the same URI as
 * `workspaceDocumentUri(path)` of packages/dsl (`c4visual:/<path>`, encoded alike), so the
 * language server's documents and the editor's models match also for paths with spaces, umlauts
 * or `#`.
 */
export function editorUriParts(path: string): { readonly scheme: string; readonly path: string } {
  return { scheme: EDITOR_URI_SCHEME, path: `/${path}` };
}

/** The workspace path of a model URI (`editorUriParts`), or `undefined` for another URI. */
export function editorPath(uri: {
  readonly scheme: string;
  readonly path: string;
}): string | undefined {
  return uri.scheme === EDITOR_URI_SCHEME && uri.path.startsWith("/")
    ? uri.path.slice(1)
    : undefined;
}

/** Ctrl+S (Windows, Linux) or Cmd+S (macOS): the editor's save, never the browser's. */
export function isSaveShortcut(event: KeyboardEvent): boolean {
  return (
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === "s"
  );
}

/**
 * Ctrl+P (Windows, Linux) or Cmd+P (macOS): the editor's "Datei öffnen", never the browser's
 * print.
 */
export function isQuickOpenShortcut(event: KeyboardEvent): boolean {
  return (
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === "p"
  );
}
