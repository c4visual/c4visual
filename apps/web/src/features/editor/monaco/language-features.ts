/**
 * The Monaco half of the editor's thin language client (ADR-0028, editor-language-client): maps a
 * `LanguageClient` (`../language-client/lsp-client.ts`) to Monaco. Only types come from Monaco;
 * the namespace is passed in, so tests drive it with a fake.
 *
 * - **Documents:** every `.c4v` model is open on the server (`c4visual:/<path>`, all files, so
 *   requests always see what the editor holds); each edit goes out at once as the model's full
 *   text, before any request it triggers (completion after a keystroke).
 *   The read-only side of a comparison (`c4visual-compare:`) is no document: it is
 *   never opened, and the providers below answer nothing for it.
 * - **Markers** on every model from `publishDiagnostics` (owner `c4visual`): the engine's findings
 *   with their message in the UI language and the `C4V-…` code. A model created later gets the
 *   last ones published for it.
 * - **Hover, completion** (the declaration keyword shown as its `enums:elementKind` label, the
 *   display name as description, the hover as documentation; a snippet item, `insertTextFormat`
 *   2, inserted as a Monaco snippet with its tab stops), **definition** and **references**.
 *   A target in another file opens that file in a tab (`onOpen`): Monaco's standalone editor opens
 *   nothing by itself. That holds for every editor of the page's session (`editors`), so F12 from
 *   the comparison's right side (the diff editor's modified editor) opens a tab too.
 * - **Document highlights** (the other uses of the reference or declaration at the cursor, per
 *   dot-path segment, instead of Monaco's plain-text word matching) and the **outline** (the
 *   file's declarations, nested as written: Ctrl+Shift+O, "Gehe zu Symbol").
 * - **Semantic tokens**: the file's words by role from the language server (declaration
 *   and attribute keywords, fixed values, declared ids, references by family, unresolved ones,
 *   literals, operators, comments; `SEMANTIC_TOKENS_LEGEND`), over the Monarch first pass. Monaco
 *   asks for the models an editor shows; they are asked again when the client changes and after
 *   every `publishDiagnostics` (a compile finished: a reference in the shown file may resolve
 *   differently now that another file changed).
 * - **Rename (F2):** the server's prepareRename and rename. A refusal shows its reason as Monaco's
 *   overlay message at the cursor: Monaco draws a prepareRename refusal itself, but hands one of
 *   the rename (a new name that is invalid, reserved or taken) to its notification
 *   service, which in the standalone editor only logs it, so that one is drawn here. A rename is
 *   applied by Monaco to every file it edits (one undo step per file) and its `renamedKeys` go to
 *   `onRenamed`, which records them in the working copy for the save gate (the page drops them
 *   again once a compile shows the rename no longer holds: undone, or not applied).
 * - **Quick fixes** (Ctrl+. and the light bulb): the server's code actions for the published
 *   findings at the cursor (promote or map a local element, a reference's suggestion). Each is a
 *   Monaco command, not an edit, because Monaco's standalone edit service creates no files and
 *   tells nobody it applied: the command checks that no model it edits changed since the request
 *   (else it does nothing, as a rename), creates the new files through `onCreateFile`, applies
 *   the text edits to each model as one undo step, and hands a promote's renamed keys to
 *   `onRenamed`. Read-only editors have none (Monaco's own rule).
 * - **`connect(client)`** switches to a client (a new or replaced worker, or the same worker's
 *   client again after the surface mounted anew): the markers become the client's last findings
 *   and every `.c4v` model is opened on it. Clients belong to the caller, which disposes them.
 */
import { SEMANTIC_TOKENS_LEGEND } from "@c4visual/dsl/semantic-tokens";
import type { RenamedKeys } from "@c4visual/model";
import type {
  editor,
  IDisposable,
  IEvent,
  IMarkdownString,
  IPosition,
  IRange,
  languages,
  Position as MonacoPosition,
  Uri,
} from "monaco-editor/editor/editor.api";
import type {
  CompletionItem,
  Diagnostic,
  DocumentHighlight,
  DocumentSymbol,
  Hover,
  InsertTextFormat,
  Position,
  Range,
} from "vscode-languageserver-protocol";
import { LSPErrorCodes, ResponseError } from "vscode-languageserver-protocol";
import { C4V_LANGUAGE, EDITOR_URI_SCHEME, editorPath } from "../editor-files";
import { isRenameRefused, type LanguageClient, type QuickFix } from "../language-client/lsp-client";
import type { CursorPosition } from "./editor-session";
import type { MonacoApi } from "./load-monaco";

/** Monaco's editor contribution that draws the overlay message (`MessageController.ID`). */
export const MESSAGE_CONTROLLER = "editor.contrib.messageController";

/** The part of Monaco's `MessageController` the rename uses (no public type). */
interface MessageController extends editor.IEditorContribution {
  showMessage(message: string, position: IPosition): void;
}

/** The owner of the language server's markers. */
export const MARKER_OWNER = "c4visual";

export interface LanguageFeatureOptions {
  /** A definition or reference in another file: open it in a tab at `position` (1-based). */
  readonly onOpen: (path: string, position: CursorPosition) => void;
  /** A rename or a promote was applied: record its keys (old → new) in the working copy. */
  readonly onRenamed: (renamedKeys: RenamedKeys) => void;
  /** A quick fix creates the file `path` with `text` (a promote into a new catalog file). */
  readonly onCreateFile: (path: string, text: string) => void;
  /** A refactoring deletes the file `path` if it is there (a deleted process's diagram). */
  readonly onDeleteFile: (path: string) => void;
  /** The label of a declaration keyword (`system` → "IT-System"). */
  readonly kindLabel: (keyword: string) => string;
  /**
   * The description of a declaration snippet's row beside its keyword's row: the name of the
   * template it inserts (`data.template` of `@c4visual/dsl/templates`, „Kennzahl aus Daten“), or
   * "Vorlage" for one without.
   */
  readonly snippetLabel: (template: string | undefined) => string;
}

/** The UI's texts a completion item carries (`toCompletion`). */
export type CompletionLabels = Pick<LanguageFeatureOptions, "kindLabel" | "snippetLabel">;

export interface LanguageFeatures {
  /** Uses `client` from now on (`undefined`: no language server, e.g. a stopped worker). */
  connect(client: LanguageClient | undefined): void;
  /** Unregisters everything and clears the markers; the client stays open. */
  dispose(): void;
}

/** LSP (0-based) → Monaco (1-based). */
export function toMonacoRange(range: Range): IRange {
  return {
    startLineNumber: range.start.line + 1,
    startColumn: range.start.character + 1,
    endLineNumber: range.end.line + 1,
    endColumn: range.end.character + 1,
  };
}

/** Monaco (1-based) → LSP (0-based). */
export function toLspRange(range: IRange): Range {
  return {
    start: { line: range.startLineNumber - 1, character: range.startColumn - 1 },
    end: { line: range.endLineNumber - 1, character: range.endColumn - 1 },
  };
}

/** Whether two LSP ranges overlap or touch (a cursor right after a reference is on it). */
export function rangesMeet(a: Range, b: Range): boolean {
  const before = (x: Range["start"], y: Range["start"]) =>
    x.line < y.line || (x.line === y.line && x.character <= y.character);
  return before(a.start, b.end) && before(b.start, a.end);
}

/** Monaco (1-based) → LSP (0-based). */
export function toLspPosition(position: MonacoPosition): Position {
  return { line: position.lineNumber - 1, character: position.column - 1 };
}

export function toMarker(monaco: MonacoApi, diagnostic: Diagnostic): editor.IMarkerData {
  const severity = monaco.MarkerSeverity;
  return {
    ...toMonacoRange(diagnostic.range),
    message: typeof diagnostic.message === "string" ? diagnostic.message : diagnostic.message.value,
    // LSP: Error 1, Warning 2, Information 3, Hint 4.
    severity:
      diagnostic.severity === 1
        ? severity.Error
        : diagnostic.severity === 2
          ? severity.Warning
          : diagnostic.severity === 3
            ? severity.Info
            : severity.Hint,
    ...(typeof diagnostic.code === "string" ? { code: diagnostic.code } : {}),
    ...(diagnostic.source === undefined ? {} : { source: diagnostic.source }),
  };
}

/** LSP `CompletionItemKind` (1-based) by name; Monaco's enum has the same names, other values. */
const LSP_COMPLETION_KINDS = [
  "Text",
  "Method",
  "Function",
  "Constructor",
  "Field",
  "Variable",
  "Class",
  "Interface",
  "Module",
  "Property",
  "Unit",
  "Value",
  "Enum",
  "Keyword",
  "Snippet",
  "Color",
  "File",
  "Reference",
  "Folder",
  "EnumMember",
  "Constant",
  "Struct",
  "Event",
  "Operator",
  "TypeParameter",
] as const;

function completionKind(monaco: MonacoApi, kind: number | undefined): languages.CompletionItemKind {
  const name = kind === undefined ? undefined : LSP_COMPLETION_KINDS[kind - 1];
  return monaco.languages.CompletionItemKind[name ?? "Text"];
}

function markdown(value: CompletionItem["documentation"] | Hover["contents"]): IMarkdownString[] {
  if (value === undefined) return [];
  if (typeof value === "string") return [{ value }];
  if (Array.isArray(value)) return value.flatMap((part) => markdown(part));
  if ("kind" in value) return [{ value: value.value }];
  return [{ value: `\`\`\`${value.language}\n${value.value}\n\`\`\`` }];
}

/** LSP `InsertTextFormat.Snippet`: `insertText` (or the edit's `newText`) has tab stops. */
const SNIPPET_FORMAT: InsertTextFormat = 2;
/** LSP `CompletionItemKind.Snippet`: the language server's declaration snippets. */
const SNIPPET_KIND = 15;

/**
 * Whether `item` is a declaration snippet: kind Snippet in snippet format. Its keyword's row has
 * the same label, so the snippet's row gets a description; `trigger schedule`, a value in
 * snippet format, has no twin and none.
 */
function isDeclarationSnippet(item: CompletionItem): boolean {
  return item.kind === SNIPPET_KIND && item.insertTextFormat === SNIPPET_FORMAT;
}

/** The declaration template a snippet item inserts (`data.template`), if it names one. */
function templateOf(item: CompletionItem): string | undefined {
  const data: unknown = item.data;
  if (typeof data !== "object" || data === null || !("template" in data)) return undefined;
  return typeof data.template === "string" ? data.template : undefined;
}

export function toCompletion(
  monaco: MonacoApi,
  item: CompletionItem,
  fallback: IRange,
  labels: CompletionLabels,
): languages.CompletionItem {
  const edit = item.textEdit;
  const range =
    edit === undefined ? fallback : toMonacoRange("range" in edit ? edit.range : edit.replace);
  // Right of the label: a reference's display name, a declaration snippet's "Vorlage".
  const description =
    item.labelDetails?.description ??
    (isDeclarationSnippet(item) ? labels.snippetLabel(templateOf(item)) : undefined);
  const [documentation] = markdown(item.documentation);
  return {
    label: description === undefined ? item.label : { label: item.label, description },
    kind: completionKind(monaco, item.kind),
    // The language server names the declaration keyword (`system`); the label is the UI's.
    ...(item.detail === undefined ? {} : { detail: labels.kindLabel(item.detail) }),
    ...(documentation === undefined ? {} : { documentation }),
    ...(item.sortText === undefined ? {} : { sortText: item.sortText }),
    ...(item.filterText === undefined ? {} : { filterText: item.filterText }),
    insertText: edit?.newText ?? item.insertText ?? item.label,
    // A snippet's `$1 … $0` become tab stops; any other text is inserted as it is.
    ...(item.insertTextFormat === SNIPPET_FORMAT
      ? { insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet }
      : {}),
    range,
  };
}

/**
 * LSP `DocumentHighlightKind` (Text 1, Read 2, Write 3) → Monaco's (Text 0, Read 1, Write 2); none
 * is Text, as in LSP.
 */
export function toDocumentHighlight(highlight: DocumentHighlight): languages.DocumentHighlight {
  const kind = (highlight.kind ?? 1) - 1;
  return { range: toMonacoRange(highlight.range), kind };
}

/**
 * An outline entry with its children. LSP's `SymbolKind` starts at File 1, Monaco's at File 0, in
 * the same order; the detail is the display name (`C4visualDocumentSymbolProvider`).
 */
export function toDocumentSymbol(symbol: DocumentSymbol): languages.DocumentSymbol {
  return {
    name: symbol.name,
    detail: symbol.detail ?? "",
    kind: symbol.kind - 1,
    tags: [],
    range: toMonacoRange(symbol.range),
    selectionRange: toMonacoRange(symbol.selectionRange),
    ...(symbol.children === undefined ? {} : { children: symbol.children.map(toDocumentSymbol) }),
  };
}

/** The start of a selection or position Monaco opens (1-based). */
function startOf(selection: IRange | IPosition | undefined): CursorPosition {
  if (selection === undefined) return { line: 1, column: 1 };
  return "startLineNumber" in selection
    ? { line: selection.startLineNumber, column: selection.startColumn }
    : { line: selection.lineNumber, column: selection.column };
}

/** Each binding's quick-fix command has an id of its own (Monaco's command registry is global). */
let bindings = 0;

/**
 * Binds the language features to the editors `editors` returns (asked each time: the comparison's
 * diff editor comes and goes), the shown one first: the plain editor, or the comparison's right
 * side while a comparison is open (`EditorSession.editors`).
 */
export function bindLanguageFeatures(
  monaco: MonacoApi,
  editors: () => readonly editor.ICodeEditor[],
  options: LanguageFeatureOptions,
): LanguageFeatures {
  bindings += 1;
  const applyQuickFixCommand = `c4visual.applyQuickFix.${bindings}`;
  let client: LanguageClient | undefined;
  let stopDiagnostics: (() => void) | undefined;
  /** The last findings per URI, for models created later and a reconnect. */
  const published = new Map<string, readonly Diagnostic[]>();
  /** Each tracked model's content listener. */
  const tracked = new Map<editor.ITextModel, IDisposable>();
  /** Monaco's listeners for "ask for the semantic tokens again" (`onDidChange` of the provider). */
  const tokensChanged = new Set<() => void>();
  const semanticTokensChanged: IEvent<void> = (listener) => {
    const each = () => listener();
    tokensChanged.add(each);
    return { dispose: () => tokensChanged.delete(each) };
  };
  const refreshSemanticTokens = () => {
    for (const listener of [...tokensChanged]) listener();
  };

  // Workspace files only: the read-only side of a comparison (`c4visual-compare:`) is no document,
  // so it is never opened on the server and the providers ask nothing about it.
  const isWorkspaceModel = (model: editor.ITextModel) => model.uri.scheme === EDITOR_URI_SCHEME;
  const isC4v = (model: editor.ITextModel) =>
    model.getLanguageId() === C4V_LANGUAGE && isWorkspaceModel(model);

  /**
   * A refused rename's reason as the overlay message Monaco shows for a prepareRename refusal, on
   * the first editor that shows `model`: the shown one, the comparison's right side while it is
   * open (Monaco's message controller; it closes on the next cursor move, edit or blur).
   */
  const showRefusal = (model: editor.ITextModel, position: IPosition, reason: string) => {
    const shown = editors().find((each) => each.getModel() === model);
    shown?.getContribution<MessageController>(MESSAGE_CONTROLLER)?.showMessage(reason, position);
  };

  const setMarkers = (model: editor.ITextModel) => {
    const diagnostics = published.get(model.uri.toString()) ?? [];
    monaco.editor.setModelMarkers(
      model,
      MARKER_OWNER,
      diagnostics.map((diagnostic) => toMarker(monaco, diagnostic)),
    );
  };

  const openOn = (target: LanguageClient, model: editor.ITextModel) => {
    if (isC4v(model)) target.open(model.uri.toString(), model.getValue(), model.getVersionId());
  };

  const track = (model: editor.ITextModel) => {
    if (tracked.has(model)) return;
    tracked.set(
      model,
      model.onDidChangeContent(() => {
        if (isC4v(model)) {
          client?.change(model.uri.toString(), model.getValue(), model.getVersionId());
        }
      }),
    );
    if (client !== undefined) openOn(client, model);
    setMarkers(model);
  };

  const untrack = (model: editor.ITextModel) => {
    tracked.get(model)?.dispose();
    if (!tracked.delete(model)) return;
    // Monaco keeps markers by URI: a new model of the path starts from what was published.
    monaco.editor.setModelMarkers(model, MARKER_OWNER, []);
    if (isC4v(model)) client?.close(model.uri.toString());
  };

  for (const model of monaco.editor.getModels()) track(model);

  /**
   * Runs a request on the current client. An answer for a client that was replaced meanwhile, or
   * for a cancelled request, is dropped (`undefined`), also when it failed.
   */
  async function request<T>(
    token: { readonly isCancellationRequested: boolean },
    run: (target: LanguageClient) => Promise<T>,
  ): Promise<T | undefined> {
    const target = client;
    if (target === undefined) return undefined;
    try {
      const result = await run(target);
      return token.isCancellationRequested || target !== client ? undefined : result;
    } catch (error) {
      // Langium can cancel a request for a new file before its document is available.
      if (error instanceof ResponseError && error.code === LSPErrorCodes.ServerCancelled)
        return undefined;
      if (token.isCancellationRequested || target !== client) return undefined;
      throw error;
    }
  }

  const uriOf = (value: string): Uri => monaco.Uri.parse(value);

  /**
   * Applies a quick fix, unless a model it edits changed since the request (`versions`) or a file
   * it creates is there already: the new files first, then each model's edits as one undo step,
   * then a promote's renamed keys.
   */
  const applyQuickFix = (fix: QuickFix, versions: ReadonlyMap<string, number>) => {
    const targets: [editor.ITextModel, QuickFix["changes"][string]][] = [];
    for (const [uri, edits] of Object.entries(fix.changes)) {
      const target = monaco.editor.getModel(uriOf(uri));
      if (target === null || versions.get(uri) !== target.getVersionId()) return;
      targets.push([target, edits]);
    }
    const creates: [string, string][] = [];
    for (const { uri, text } of fix.creates) {
      const path = editorPath(uriOf(uri));
      if (path === undefined || monaco.editor.getModel(uriOf(uri)) !== null) return;
      creates.push([path, text]);
    }
    for (const [path, text] of creates) options.onCreateFile(path, text);
    for (const uri of fix.deletes) {
      const path = editorPath(uriOf(uri));
      if (path !== undefined) options.onDeleteFile(path);
    }
    for (const [target, edits] of targets) {
      target.pushStackElement();
      target.pushEditOperations(
        [],
        edits.map(({ range, newText }) => ({ range: toMonacoRange(range), text: newText })),
        () => null,
      );
      target.pushStackElement();
    }
    if (Object.keys(fix.renamedKeys).length > 0) options.onRenamed(fix.renamedKeys);
  };

  const disposables: IDisposable[] = [
    monaco.editor.onDidCreateModel(track),
    monaco.editor.onWillDisposeModel(untrack),
    monaco.languages.registerHoverProvider(C4V_LANGUAGE, {
      async provideHover(model, position, token) {
        if (!isWorkspaceModel(model)) return undefined;
        const hover = await request(token, (target) =>
          target.hover(model.uri.toString(), toLspPosition(position), token),
        );
        if (hover === undefined || hover === null) return undefined;
        return {
          contents: markdown(hover.contents),
          ...(hover.range === undefined ? {} : { range: toMonacoRange(hover.range) }),
        };
      },
    }),
    monaco.languages.registerCompletionItemProvider(C4V_LANGUAGE, {
      triggerCharacters: ["."],
      async provideCompletionItems(model, position, _context, token) {
        if (!isWorkspaceModel(model)) return { suggestions: [] };
        const items = await request(token, (target) =>
          target.completion(model.uri.toString(), toLspPosition(position), token),
        );
        const word = model.getWordUntilPosition(position);
        const fallback: IRange = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: word.startColumn,
          endColumn: word.endColumn,
        };
        return {
          suggestions: (items ?? []).map((item) => toCompletion(monaco, item, fallback, options)),
        };
      },
    }),
    monaco.languages.registerDefinitionProvider(C4V_LANGUAGE, {
      async provideDefinition(model, position, token) {
        if (!isWorkspaceModel(model)) return undefined;
        const targets = await request(token, (target) =>
          target.definition(model.uri.toString(), toLspPosition(position), token),
        );
        return (targets ?? []).map((target) => ({
          uri: uriOf(target.uri),
          range: toMonacoRange(target.range),
          targetSelectionRange: toMonacoRange(target.selectionRange),
          ...(target.originRange === undefined
            ? {}
            : { originSelectionRange: toMonacoRange(target.originRange) }),
        }));
      },
    }),
    monaco.languages.registerReferenceProvider(C4V_LANGUAGE, {
      async provideReferences(model, position, context, token) {
        if (!isWorkspaceModel(model)) return [];
        const locations = await request(token, (target) =>
          target.references(
            model.uri.toString(),
            toLspPosition(position),
            context.includeDeclaration,
            token,
          ),
        );
        return (locations ?? []).map((location) => ({
          uri: uriOf(location.uri),
          range: toMonacoRange(location.range),
        }));
      },
    }),
    monaco.languages.registerDocumentHighlightProvider(C4V_LANGUAGE, {
      async provideDocumentHighlights(model, position, token) {
        if (!isWorkspaceModel(model)) return undefined;
        const highlights = await request(token, (target) =>
          target.documentHighlights(model.uri.toString(), toLspPosition(position), token),
        );
        return highlights?.map(toDocumentHighlight);
      },
    }),
    monaco.languages.registerDocumentSymbolProvider(C4V_LANGUAGE, {
      async provideDocumentSymbols(model, token) {
        if (!isWorkspaceModel(model)) return undefined;
        const symbols = await request(token, (target) =>
          target.documentSymbols(model.uri.toString(), token),
        );
        return symbols?.map(toDocumentSymbol);
      },
    }),
    monaco.languages.registerDocumentSemanticTokensProvider(C4V_LANGUAGE, {
      onDidChange: semanticTokensChanged,
      getLegend: () => SEMANTIC_TOKENS_LEGEND,
      async provideDocumentSemanticTokens(model, _lastResultId, token) {
        if (!isWorkspaceModel(model)) return null;
        const result = await request(token, (target) =>
          target.semanticTokens(model.uri.toString(), token),
        );
        // No answer (no server, a replaced client, cancelled): Monaco keeps the Monarch colours.
        if (result === undefined || result === null) return null;
        return { data: Uint32Array.from(result.data) };
      },
      releaseDocumentSemanticTokens() {},
    }),
    monaco.languages.registerRenameProvider(C4V_LANGUAGE, {
      async resolveRenameLocation(model, position, token) {
        if (!isWorkspaceModel(model)) return undefined;
        const result = await request(token, (target) =>
          target.prepareRename(model.uri.toString(), toLspPosition(position), token),
        );
        // Nothing from the server: Monaco says "no result" in its own words.
        if (result === undefined || result === null) return undefined;
        if (isRenameRefused(result)) {
          const at = {
            startLineNumber: position.lineNumber,
            startColumn: position.column,
            endLineNumber: position.lineNumber,
            endColumn: position.column,
          };
          return { range: at, text: "", rejectReason: result.refused };
        }
        const range = toMonacoRange(result.range);
        return { range, text: model.getValueInRange(range) };
      },
      async provideRenameEdits(model, position, newName, token) {
        if (!isWorkspaceModel(model)) return undefined;
        // The texts the server renames: a model edited before the answer comes is not renamed.
        const versions = new Map(
          monaco.editor.getModels().map((each) => [each.uri.toString(), each.getVersionId()]),
        );
        const result = await request(token, (target) =>
          target.rename(model.uri.toString(), toLspPosition(position), newName, token),
        );
        if (result === undefined) return undefined;
        if (isRenameRefused(result)) {
          if (!token.isCancellationRequested) showRefusal(model, position, result.refused);
          return { edits: [], rejectReason: result.refused };
        }
        const edits: languages.IWorkspaceTextEdit[] = [];
        for (const [uri, textEdits] of Object.entries(result.changes)) {
          const resource = uriOf(uri);
          const target = monaco.editor.getModel(resource);
          if (target === null || versions.get(uri) !== target.getVersionId()) return undefined;
          for (const edit of textEdits) {
            edits.push({
              resource,
              textEdit: { range: toMonacoRange(edit.range), text: edit.newText },
              versionId: undefined,
            });
          }
        }
        options.onRenamed(result.renamedKeys);
        return { edits };
      },
    }),
    monaco.editor.registerCommand(applyQuickFixCommand, (_accessor, fix, versions) => {
      applyQuickFix(fix as QuickFix, versions as ReadonlyMap<string, number>);
    }),
    monaco.languages.registerCodeActionProvider(
      C4V_LANGUAGE,
      {
        async provideCodeActions(model, range, _context, token) {
          const none = { actions: [], dispose() {} };
          if (!isWorkspaceModel(model)) return none;
          const uri = model.uri.toString();
          const asked = toLspRange(range);
          // The findings of the range as the server published them (with their `data`).
          const diagnostics = (published.get(uri) ?? []).filter((diagnostic) =>
            rangesMeet(diagnostic.range, asked),
          );
          // The texts the server plans on: a model edited before the fix is applied is not fixed.
          const versions = new Map(
            monaco.editor.getModels().map((each) => [each.uri.toString(), each.getVersionId()]),
          );
          const fixes = await request(token, (target) =>
            target.codeActions(uri, asked, diagnostics, token),
          );
          return {
            actions: (fixes ?? []).map((fix) => ({
              title: fix.title,
              kind: fix.kind,
              isPreferred: fix.isPreferred,
              diagnostics: fix.diagnostics.map((diagnostic) => toMarker(monaco, diagnostic)),
              command: { id: applyQuickFixCommand, title: fix.title, arguments: [fix, versions] },
            })),
            dispose() {},
          };
        },
      },
      { providedCodeActionKinds: ["quickfix", "refactor"] },
    ),
    monaco.editor.registerEditorOpener({
      openCodeEditor(source, resource, selectionOrPosition) {
        // Other editors on the page (a proposal's conflict comparison) are Monaco's own business.
        if (!editors().includes(source)) return false;
        const path = editorPath(resource);
        // The file `source` shows: Monaco moves the cursor itself.
        if (path === undefined || source.getModel()?.uri.toString() === resource.toString()) {
          return false;
        }
        options.onOpen(path, startOf(selectionOrPosition));
        return true;
      },
    }),
  ];

  function connect(next: LanguageClient | undefined): void {
    if (next === client) return;
    stopDiagnostics?.();
    stopDiagnostics = undefined;
    client = next;
    // The markers are the client's findings; a stopped server has none.
    published.clear();
    for (const [uri, diagnostics] of next?.diagnostics() ?? []) published.set(uri, diagnostics);
    for (const model of tracked.keys()) setMarkers(model);
    if (next === undefined) return;
    stopDiagnostics = next.onDiagnostics((uri, diagnostics) => {
      published.set(uri, diagnostics);
      const model = monaco.editor.getModel(uriOf(uri));
      if (model !== null) setMarkers(model);
      refreshSemanticTokens();
    });
    for (const model of tracked.keys()) openOn(next, model);
    refreshSemanticTokens();
  }

  return {
    connect,
    dispose() {
      connect(undefined);
      for (const model of [...tracked.keys()]) {
        tracked.get(model)?.dispose();
        monaco.editor.setModelMarkers(model, MARKER_OWNER, []);
      }
      tracked.clear();
      for (const disposable of disposables) disposable.dispose();
    },
  };
}
