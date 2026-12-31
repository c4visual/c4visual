/**
 * One Monaco editor on the page and the models of the working copy's files, without React. The
 * Monaco namespace is passed in, so this module adds nothing to a bundle by itself and tests can
 * drive it with a fake. Models are `c4visual:/<path>` (`editorUriParts`), one per file, so the
 * language client (`language-features.ts`) opens them all. `compare` shows the open file in
 * Monaco's diff editor instead, beside a read-only text on a `c4visual-compare:` model
 * that the language client leaves alone.
 */
import type { editor, IDisposable } from "monaco-editor/editor/editor.api";
import type { Theme } from "../../../theme/theme";
import { COMPARE_URI_SCHEME, editorLanguageOf, editorUriParts } from "../editor-files";
import type { TextOrigins } from "../working-copy-store";
import type { MonacoApi } from "./load-monaco";
import { monacoTheme, monacoThemeName, type TokenReader } from "./theme";

/** A 1-based cursor position, as Monaco and the status row count. */
export interface CursorPosition {
  readonly line: number;
  readonly column: number;
}

export interface EditorSessionOptions {
  readonly ariaLabel: string;
  readonly readOnly: boolean;
  readonly readOnlyMessage: string;
  readonly theme: Theme;
  readonly tokens: TokenReader;
  /** A file's text changed in the editor (typing, undo, paste). */
  /** `origin`: the one `syncFiles` last had for the file, of the text the change was made in. */
  readonly onChange: (path: string, text: string, origin: object | undefined) => void;
  readonly onCursor: (position: CursorPosition) => void;
}

/**
 * What `open` reveals: the cursor at `line` and `column` (1-based), and with an `end` after it the
 * range up to `end` (exclusive, as Monaco counts) selected, as VS Code's problems panel does.
 */
export interface RevealTarget extends Partial<CursorPosition> {
  readonly end?: CursorPosition;
  /**
   * The shown editor takes the focus after the reveal, so the user can type at once: the reveal
   * came from a click on a finding or a source link, as in VS Code's problems panel.
   */
  readonly focus?: boolean;
}

/** Which way `EditorSession.goToProblem` goes: F8 and Umschalt+F8. */
export type ProblemDirection = "next" | "previous";

/**
 * Monaco's marker navigation behind F8 and Umschalt+F8 (`features/gotoError`): the next or
 * previous finding, on to the other files' when the open file has no more (the file opens through
 * the language features' editor opener).
 */
export const PROBLEM_COMMANDS: Readonly<Record<ProblemDirection, string>> = {
  next: "editor.action.marker.nextInFiles",
  previous: "editor.action.marker.prevInFiles",
};

/** The text the open file is compared with (`EditorSession.compare`). */
export interface CompareText {
  readonly text: string;
  /** Accessible name of the read-only side. */
  readonly ariaLabel: string;
}

export interface EditorSession {
  /** The plain Monaco editor. */
  readonly editor: editor.IStandaloneCodeEditor;
  /**
   * The editors that show the files, for the language features (`bindLanguageFeatures`), the shown
   * one first: while a comparison is open its right side (the diff editor's modified editor, the
   * file's own model), then the plain editor; else the plain editor alone.
   */
  editors(): readonly editor.ICodeEditor[];
  /**
   * Creates, updates (as one undoable edit) and disposes models to match `files`. The text of a file that is there already is taken only when `origins` has something
   * new for it: it comes from elsewhere then. Any other text is one this editor has reported, which the page hands back a moment later. Somebody may have typed on
   * since, and writing it over that would lose their letters (#1074).
   */
  syncFiles(files: ReadonlyMap<string, string>, origins: TextOrigins | undefined): void;
  /**
   * Shows `path` (its last view state), then reveals `reveal` if given, in the shown editor: the
   * comparison's right side while this file is compared. A comparison of another file ends: the
   * plain editor shows `path` until `compare` is called for it.
   */
  open(path: string, reveal?: RevealTarget): void;
  /**
   * Shows no file, because the open one has no text to show (a document still loading, or unreadable):
   * no key typed into the covered editor reaches the file shown before. `open` shows a file again.
   */
  showNothing(): void;
  /**
   * Shows the open file in Monaco's diff editor: `original` read-only on the left, the file's own
   * model (still edited, the language client's) on the right, side by side where there is room.
   * `undefined` goes back to the plain editor. The editor that shows the file next continues where
   * the one before was: cursor, selection, scroll position and focus.
   */
  compare(original: CompareText | undefined): void;
  update(options: {
    readonly ariaLabel: string;
    readonly readOnly: boolean;
    readonly readOnlyMessage: string;
  }): void;
  /**
   * Defines the theme from the tokens again and shows it. A comparison that opens later starts
   * in it too: Monaco's themes are global, and the diff editor sets the one it is created with.
   */
  applyTheme(theme: Theme, tokens: TokenReader): void;
  /**
   * Goes to the next or previous finding in the shown editor, as F8 and Umschalt+F8 do there
   * (`PROBLEM_COMMANDS`): the status line's ↑ and ↓. The editor takes the focus first, so
   * Esc closes Monaco's finding widget and the next F8 goes on from it.
   */
  goToProblem(direction: ProblemDirection): void;
  /** Measures the fonts again once they have loaded. */
  remeasureFonts(): void;
  dispose(): void;
}

/**
 * Brackets in the text colour, set on each model: in Monaco 0.57 standalone the editor's
 * `bracketPairColorization` does not reach the TextModel, which colours bracket pairs by
 * default.
 */
const MODEL_BRACKET_OPTIONS = {
  bracketColorizationOptions: { enabled: false, independentColorPoolPerBracketType: false },
} as const satisfies editor.ITextModelUpdateOptions;

/**
 * The Monaco options of the design: Plex Mono 13/20, no ligatures, no minimap, brackets in the
 * text colour (no bracket-pair colours; the models also need `MODEL_BRACKET_OPTIONS`), the
 * language server's semantic tokens on (a standalone theme turns them off by default).
 */
export function editorOptions(
  options: Pick<EditorSessionOptions, "ariaLabel" | "readOnly" | "readOnlyMessage" | "theme">,
  fontFamily: string,
): editor.IStandaloneEditorConstructionOptions {
  return {
    ariaLabel: options.ariaLabel,
    readOnly: options.readOnly,
    readOnlyMessage: { value: options.readOnlyMessage },
    theme: monacoThemeName(options.theme),
    fontFamily,
    fontSize: 13,
    lineHeight: 20,
    fontLigatures: false,
    minimap: { enabled: false },
    bracketPairColorization: { enabled: false },
    glyphMargin: false,
    padding: { top: 8, bottom: 8 },
    wordWrap: "on",
    scrollBeyondLastLine: false,
    automaticLayout: true,
    fixedOverflowWidgets: true,
    renderLineHighlight: "line",
    "semanticHighlighting.enabled": true,
  };
}

/**
 * The diff editor's own options, over `editorOptions`, for both comparisons: the editor
 * page's (`EditorSession.compare`) and the proposal refresh's conflict dialog
 * (`conflict-compare-editor.tsx`).
 */
export const DIFF_EDITOR_OPTIONS = {
  originalEditable: false,
  // Always side by side, as both say ("links …, rechts …" in the editor's path row,
  // "nebeneinander" in the dialogs' hints): the editor panel is narrower than Monaco's 900px
  // breakpoint for the inline view, and the 1100px dialogs (the refresh conflict dialog and the
  // proposal file diff) are too in a narrow window.
  renderSideBySide: true,
  useInlineViewWhenSpaceIsLimited: false,
  // The CSP has no `wasm-unsafe-eval` (apps/web/CLAUDE.md, "Diff editor").
  diffAlgorithm: "advanced",
  ignoreTrimWhitespace: false,
  // No `renderMarginRevertIcon`: it does nothing while `renderGutterMenu` is on, Monaco's
  // default; the revert arrows are the hunk toolbar between both sides
  // (`features/diffEditor/register`, loaded by features.ts; apps/web/CLAUDE.md, "Diff editor").
} as const satisfies editor.IDiffEditorConstructionOptions;

/** `end` comes after `start`: a range with text to select, not an empty one or a reversed one. */
function isAfter(end: CursorPosition, start: { lineNumber: number; column: number }): boolean {
  return (
    end.line > start.lineNumber || (end.line === start.lineNumber && end.column > start.column)
  );
}

export function createEditorSession(
  monaco: MonacoApi,
  element: HTMLElement,
  options: EditorSessionOptions,
): EditorSession {
  const models = new Map<string, editor.ITextModel>();
  /** Where the text each model was last given from outside came from. */
  const taken = new Map<string, object | undefined>();
  const listeners = new Map<string, IDisposable>();
  const viewStates = new Map<string, editor.ICodeEditorViewState | null>();
  let openPath: string | undefined;

  const defineTheme = (theme: Theme, tokens: TokenReader) => {
    monaco.editor.defineTheme(monacoThemeName(theme), monacoTheme(tokens, theme));
    monaco.editor.setTheme(monacoThemeName(theme));
  };
  defineTheme(options.theme, options.tokens);

  // The plain editor and, once a comparison opens, the diff editor, one shown at a time.
  const host = (hidden: boolean) => {
    const child = element.ownerDocument.createElement("div");
    child.style.height = "100%";
    child.style.width = "100%";
    child.hidden = hidden;
    element.append(child);
    return child;
  };
  const codeHost = host(false);
  const diffHost = host(true);
  const fontFamily = options.tokens("font-mono") || "monospace";
  let current = { ariaLabel: options.ariaLabel, readOnly: options.readOnly, theme: options.theme };

  const instance = monaco.editor.create(codeHost, editorOptions(options, fontFamily));
  const reportCursor = (event: { readonly position: { lineNumber: number; column: number } }) =>
    options.onCursor({ line: event.position.lineNumber, column: event.position.column });
  const cursor = instance.onDidChangeCursorPosition(reportCursor);
  let diffEditor:
    | { readonly editor: editor.IStandaloneDiffEditor; readonly cursor: IDisposable }
    | undefined;
  let originalModel: editor.ITextModel | undefined;

  const createModel = (path: string, text: string) => {
    const uri = monaco.Uri.from(editorUriParts(path));
    // A model of an earlier editor on this page that was not disposed would block the URI.
    monaco.editor.getModel(uri)?.dispose();
    const model = monaco.editor.createModel(text, editorLanguageOf(path), uri);
    model.setEOL(monaco.editor.EndOfLineSequence.LF);
    model.updateOptions({ tabSize: 2, insertSpaces: true, ...MODEL_BRACKET_OPTIONS });
    models.set(path, model);
    listeners.set(
      path,
      model.onDidChangeContent(() => options.onChange(path, model.getValue(), taken.get(path))),
    );
  };

  /** The comparison's right side (the diff editor's modified editor) while a comparison is open. */
  const rightSide = (): editor.ICodeEditor | undefined =>
    diffEditor === undefined || originalModel === undefined
      ? undefined
      : diffEditor.editor.getModifiedEditor();

  // Monaco refuses a model disposed while a diff editor still shows it: reset the diff first.
  const leaveCompare = () => {
    diffEditor?.editor.setModel(null);
    originalModel?.dispose();
    originalModel = undefined;
    diffHost.hidden = true;
    codeHost.hidden = false;
  };

  /**
   * Back to the plain editor, which continues where the right side was: both show the open file's
   * model, each with a view of its own (cursor, selection, scroll position), and one has the focus.
   */
  const showPlain = () => {
    const right = rightSide();
    if (right === undefined) return;
    // Read before the host hides: a hidden editor has no focus.
    const focused = right.hasTextFocus();
    const state = right.saveViewState();
    leaveCompare();
    // Monaco's own layout comes a frame after the host showed; a position revealed before it
    // lands on the top edge, not in the centre.
    instance.layout();
    if (state) instance.restoreViewState(state);
    if (focused) instance.focus();
  };

  const removeModel = (path: string) => {
    if (originalModel !== undefined && path === openPath) leaveCompare();
    listeners.get(path)?.dispose();
    listeners.delete(path);
    models.get(path)?.dispose();
    models.delete(path);
    taken.delete(path);
    viewStates.delete(path);
    // Monaco shows nothing now: a model that comes back for the path is attached again by `open`.
    if (path === openPath) openPath = undefined;
  };

  const editors = (): readonly editor.ICodeEditor[] => {
    const right = rightSide();
    return right === undefined ? [instance] : [right, instance];
  };

  return {
    editor: instance,
    editors,
    syncFiles(files, origins) {
      for (const path of [...models.keys()]) if (!files.has(path)) removeModel(path);
      for (const [path, text] of files) {
        const model = models.get(path);
        const origin = origins?.get(path);
        const isNew = taken.get(path) !== origin;
        // Before the edit, which reports the text to the page.
        taken.set(path, origin);
        if (model === undefined) {
          createModel(path, text);
        } else if (isNew && model.getValue() !== text) {
          // One edit over the whole text and an undo step of its own, so one Ctrl+Z brings the replaced text back: Monaco joins an edit to an open step, here the last letters typed.
          model.pushStackElement();
          model.pushEditOperations([], [{ range: model.getFullModelRange(), text }], () => null);
          model.pushStackElement();
        }
      }
    },
    open(path, reveal) {
      const model = models.get(path);
      if (model === undefined) return;
      if (openPath !== path) {
        // A comparison is of the file shown before: the plain editor takes its place there, then
        // shows this file. `compare` follows for a compared file and takes over from here, so a
        // click that leads into one selects the range on its right side.
        showPlain();
        if (openPath !== undefined) viewStates.set(openPath, instance.saveViewState());
        instance.setModel(model);
        const state = viewStates.get(path);
        if (state) instance.restoreViewState(state);
        openPath = path;
      }
      // The shown editor takes the reveal: in a comparison of this file the right side, which
      // shares the model but has a cursor of its own. The plain editor is hidden then
      // and takes the right side's place when the comparison ends.
      const shown = rightSide() ?? instance;
      if (reveal?.line !== undefined) {
        const position = { lineNumber: reveal.line, column: reveal.column ?? 1 };
        const { end } = reveal;
        if (end !== undefined && isAfter(end, position)) {
          // The cursor ends at the end of the selection, as in VS Code.
          const range = {
            startLineNumber: position.lineNumber,
            startColumn: position.column,
            endLineNumber: end.line,
            endColumn: end.column,
          };
          shown.setSelection(range);
          shown.revealRangeInCenter(range);
        } else {
          shown.setPosition(position);
          shown.revealPositionInCenter(position);
        }
      }
      const position = shown.getPosition();
      if (position) options.onCursor({ line: position.lineNumber, column: position.column });
      if (reveal?.focus === true) shown.focus();
    },
    showNothing() {
      if (openPath === undefined) return;
      showPlain();
      viewStates.set(openPath, instance.saveViewState());
      instance.setModel(null);
      openPath = undefined;
    },
    compare(original) {
      const model = openPath === undefined ? undefined : models.get(openPath);
      // Another text for the same file builds the comparison again, through the plain editor.
      showPlain();
      if (original === undefined || model === undefined || openPath === undefined) return;
      if (diffEditor === undefined) {
        const created = monaco.editor.createDiffEditor(diffHost, {
          ...editorOptions({ ...current, readOnlyMessage: options.readOnlyMessage }, fontFamily),
          ...DIFF_EDITOR_OPTIONS,
        });
        diffEditor = {
          editor: created,
          cursor: created.getModifiedEditor().onDidChangeCursorPosition(reportCursor),
        };
      }
      originalModel = monaco.editor.createModel(
        original.text,
        editorLanguageOf(openPath),
        monaco.Uri.from({ scheme: COMPARE_URI_SCHEME, path: `/${openPath}` }),
      );
      originalModel.setEOL(monaco.editor.EndOfLineSequence.LF);
      originalModel.updateOptions(MODEL_BRACKET_OPTIONS);
      diffEditor.editor.setModel({ original: originalModel, modified: model });
      diffEditor.editor.getOriginalEditor().updateOptions({ ariaLabel: original.ariaLabel });
      const right = diffEditor.editor.getModifiedEditor();
      right.updateOptions({ ariaLabel: current.ariaLabel });
      // The right side continues where the plain editor is: at the range a click just selected
      // there, or where the user was when the comparison opened. Read before the host hides.
      const focused = instance.hasTextFocus();
      const state = instance.saveViewState();
      codeHost.hidden = true;
      diffHost.hidden = false;
      // As in `showPlain`: lay out before the scroll position is restored.
      diffEditor.editor.layout();
      if (state) right.restoreViewState(state);
      if (focused) right.focus();
    },
    update(next) {
      current = { ...current, ariaLabel: next.ariaLabel, readOnly: next.readOnly };
      const changed = {
        ariaLabel: next.ariaLabel,
        readOnly: next.readOnly,
        readOnlyMessage: { value: next.readOnlyMessage },
      };
      instance.updateOptions(changed);
      diffEditor?.editor.getModifiedEditor().updateOptions(changed);
    },
    applyTheme(theme, tokens) {
      // The diff editor is created on the first comparison, with the theme shown then.
      current = { ...current, theme };
      defineTheme(theme, tokens);
    },
    goToProblem(direction) {
      const shown = rightSide() ?? instance;
      shown.focus();
      shown.trigger("status-line", PROBLEM_COMMANDS[direction], null);
    },
    remeasureFonts() {
      monaco.editor.remeasureFonts();
    },
    dispose() {
      leaveCompare();
      cursor.dispose();
      instance.dispose();
      diffEditor?.cursor.dispose();
      diffEditor?.editor.dispose();
      for (const path of [...models.keys()]) removeModel(path);
    },
  };
}
