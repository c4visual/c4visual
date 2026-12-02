/**
 * Inserting from the „Bausteine | Elemente“ panel into the shown editor: a
 * template as a snippet with Monaco's snippet session (the tab stops the completion's snippets
 * have), on a line of its own at the cursor's block depth; an element's path as plain text at the
 * cursor. One undo step each; the editor takes the focus.
 */
import type { editor } from "monaco-editor";

/** What the panel inserts (`CodeEditorProps.insertRequest`). */
export interface InsertRequest {
  /** A new id per click: the same template twice inserts twice. */
  readonly id: number;
  /** The file the panel read the cursor's place in; another shown file inserts nothing. */
  readonly path: string;
  /** A template's snippet (`templateSnippet` of `@c4visual/dsl/templates`), with tab stops. */
  readonly snippet?: string;
  /** An element's DSL path, inserted as it is. */
  readonly text?: string;
  /** The open blocks around the cursor (`declarationPlaceAt`): the snippet's indent. */
  readonly depth: number;
}

/**
 * Where a snippet goes on the cursor's line `line`: a blank line takes it in place of its blanks,
 * after `depth` indents; on a line with text it starts a new line after it, same indent.
 */
export function snippetPlacement(
  line: string,
  depth: number,
  unit: string,
): { readonly replaceLine: boolean; readonly text: string } {
  const indent = unit.repeat(Math.max(0, depth));
  return line.trim() === ""
    ? { replaceLine: true, text: indent }
    : { replaceLine: false, text: `\n${indent}` };
}

/** The text an element's path is inserted as: a space first when it would join a word before. */
export function elementInsertText(before: string, path: string): string {
  return /[A-Za-z0-9_"]$/.test(before) ? ` ${path}` : path;
}

/** Monaco's snippet controller (`snippetController2`, loaded with the suggest controller). */
interface SnippetController {
  insert(
    template: string,
    options?: { readonly undoStopBefore?: boolean; readonly undoStopAfter?: boolean },
  ): void;
}

/** Inserts `request` into `target` at its cursor (see the module's comment). */
export function insertInto(target: editor.ICodeEditor, request: InsertRequest): void {
  const model = target.getModel();
  const selection = target.getSelection();
  if (model === null || selection === null) return;
  target.pushUndoStop();
  if (request.snippet !== undefined) {
    const lineNumber = selection.positionLineNumber;
    const options = model.getOptions();
    const unit = options.insertSpaces ? " ".repeat(options.indentSize) : "\t";
    const placement = snippetPlacement(model.getLineContent(lineNumber), request.depth, unit);
    const end = model.getLineMaxColumn(lineNumber);
    target.executeEdits("c4visual.blocks", [
      {
        range: {
          startLineNumber: lineNumber,
          startColumn: placement.replaceLine ? 1 : end,
          endLineNumber: lineNumber,
          endColumn: end,
        },
        text: placement.text,
        forceMoveMarkers: true,
      },
    ]);
    const line = placement.replaceLine ? lineNumber : lineNumber + 1;
    target.setPosition({ lineNumber: line, column: model.getLineMaxColumn(line) });
    target
      .getContribution<SnippetController & editor.IEditorContribution>("snippetController2")
      ?.insert(request.snippet, { undoStopBefore: false });
  } else if (request.text !== undefined) {
    const before = model.getValueInRange({
      startLineNumber: selection.startLineNumber,
      startColumn: 1,
      endLineNumber: selection.startLineNumber,
      endColumn: selection.startColumn,
    });
    target.executeEdits("c4visual.elements", [
      { range: selection, text: elementInsertText(before, request.text), forceMoveMarkers: true },
    ]);
    target.pushUndoStop();
  }
  target.focus();
}
