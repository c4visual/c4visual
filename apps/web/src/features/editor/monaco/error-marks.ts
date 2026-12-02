/**
 * The error mark beside the line number: every line where an error marker starts
 * gets the error octagon left of its number (`c4v-error-mark`, code-editor.css), drawn in
 * `error-line`; Monaco's glyph margin stays off (`editorOptions`). The marks follow Monaco's
 * markers, whoever set them (the language features' findings), on every model, so the plain
 * editor and a comparison's right side show them alike. The Monaco namespace is passed in, as in
 * `editor-session.ts`, so tests drive this with a fake.
 */
import type { editor, IDisposable } from "monaco-editor/editor/editor.api";
import type { MonacoApi } from "./load-monaco";

/** The class Monaco puts on a marked line's number. */
export const ERROR_MARK_CLASS = "c4v-error-mark";

/** The lines where an error starts, each with its number of errors, in line order. */
export function errorLines(
  markers: readonly Pick<editor.IMarker, "severity" | "startLineNumber">[],
  error: number,
): Map<number, number> {
  const lines = new Map<number, number>();
  for (const marker of markers) {
    if (marker.severity !== error) continue;
    lines.set(marker.startLineNumber, (lines.get(marker.startLineNumber) ?? 0) + 1);
  }
  return new Map([...lines].sort(([one], [other]) => one - other));
}

/**
 * Marks the error lines of every model now and whenever its markers change; `label` is the mark's
 * hover text („1 Fehler in Zeile 28“). Dispose removes the marks.
 */
export function bindErrorMarks(
  monaco: MonacoApi,
  label: (line: number, count: number) => string,
): IDisposable {
  /** The mark decorations per model URI. */
  const marks = new Map<string, string[]>();

  const refresh = (model: editor.ITextModel) => {
    const key = model.uri.toString();
    const lines = errorLines(
      monaco.editor.getModelMarkers({ resource: model.uri }),
      monaco.MarkerSeverity.Error,
    );
    const decorations = [...lines].map(
      ([line, count]): editor.IModelDeltaDecoration => ({
        range: { startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1 },
        options: {
          lineNumberClassName: ERROR_MARK_CLASS,
          lineNumberHoverMessage: { value: label(line, count) },
        },
      }),
    );
    const previous = marks.get(key) ?? [];
    if (previous.length === 0 && decorations.length === 0) return;
    marks.set(key, model.deltaDecorations(previous, decorations));
  };

  for (const model of monaco.editor.getModels()) refresh(model);
  const changes = monaco.editor.onDidChangeMarkers((uris) => {
    for (const uri of uris) {
      const model = monaco.editor.getModel(uri);
      if (model !== null) refresh(model);
    }
  });
  // A new model of the same path starts without the old one's decorations.
  const disposals = monaco.editor.onWillDisposeModel((model) => marks.delete(model.uri.toString()));

  return {
    dispose() {
      changes.dispose();
      disposals.dispose();
      for (const model of monaco.editor.getModels()) {
        const previous = marks.get(model.uri.toString());
        if (previous !== undefined) model.deltaDecorations(previous, []);
      }
      marks.clear();
    },
  };
}
