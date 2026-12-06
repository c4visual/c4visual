// The editor's language client in process (editor-language-client): its Monaco half
// (`bindLanguageFeatures`) on a fake Monaco namespace, its protocol half (`createLanguageClient`)
// against the real language server of the working-copy worker, connected by in-memory streams
// instead of the worker's channel. Markers, hover and completion texts from i18n, a definition in
// another file that opens a tab, references across files, rename refusals in German and English,
// and a rename that edits several files and whose keys the working copy records; the texts the
// page sends the worker for them. Snippets: the client declares snippet support, a snippet
// item becomes a Monaco snippet, and Monaco's own snippet parser shows what picking one inserts;
// a declaration snippet's row says "Vorlage"/"Template" beside its keyword's twin.
// Document highlights and the outline: the uses of one dot-path segment, not the same word
// elsewhere, and the file's declarations nested as written, with Monaco's own enum values.
// Model URIs are built with Monaco's own URI class, so they are the language server's documents.
// Quick fixes: a typo's suggestion and a local element's promote, applied by their command,
// a fix that creates a file, and a fix whose file changed meanwhile. F12 and F2 from the
// comparison's right side. Semantic tokens: the client declares them with the dsl's
// legend, the provider maps the server's tokens to Monaco's and asks again on a new client and
// after a compile, never for the comparison's read-only side.
// One server per file: the cases share it and run in order.
import { PassThrough } from "node:stream";
import { diagnosticTexts } from "@c4visual/diagnostic-text";
import { RENAME_FAILURE_REASONS, workspaceDocumentUri } from "@c4visual/dsl";
import { diagnosticsByFile, HOVER_FACT_NAMES, QUICK_FIXES } from "@c4visual/dsl/lsp";
import { SEMANTIC_TOKENS_LEGEND } from "@c4visual/dsl/semantic-tokens";
import { getResources, type Locale } from "@c4visual/i18n";
import type { RenamedKeys } from "@c4visual/model";
import { URI } from "monaco-editor/base/common/uri";
import {
  DocumentHighlightKind as MonacoHighlightKind,
  SymbolKind as MonacoSymbolKind,
} from "monaco-editor/editor/common/standalone/standaloneEnums";
import { SnippetParser } from "monaco-editor/editor/contrib/snippet/browser/snippetParser";
import type * as Monaco from "monaco-editor/editor/editor.api";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  createConnection,
  StreamMessageReader as ServerReader,
  StreamMessageWriter as ServerWriter,
} from "vscode-languageserver/node";
import {
  DocumentHighlightKind,
  type InitializeParams,
  LSPErrorCodes,
  type ProtocolConnection,
  SymbolKind,
} from "vscode-languageserver-protocol";
import {
  createProtocolConnection,
  StreamMessageReader,
  StreamMessageWriter,
} from "vscode-languageserver-protocol/node";
import {
  COMPARE_URI_SCHEME,
  editorLanguageOf,
  editorPath,
  editorUriParts,
} from "../src/features/editor/editor-files";
import {
  type CursorDeclaration,
  createDeclarationTracker,
} from "../src/features/editor/language-client/declaration-tracker";
import {
  createLanguageClient,
  type LanguageClient,
  type QuickFix,
  quickFixOf,
} from "../src/features/editor/language-client/lsp-client";
import type { CursorPosition } from "../src/features/editor/monaco/editor-session";
import {
  bindLanguageFeatures,
  type LanguageFeatures,
  MARKER_OWNER,
  MESSAGE_CONTROLLER,
  toCompletion,
  toDocumentHighlight,
  toDocumentSymbol,
} from "../src/features/editor/monaco/language-features";
import type { MonacoApi } from "../src/features/editor/monaco/load-monaco";
import {
  changedFiles,
  createWorkingCopyStore,
  editFile,
  recordRenamedKeys,
} from "../src/features/editor/working-copy-store";
import { languageTexts } from "../src/features/working-copy/language-texts";
import { workingCopyPath } from "../src/features/working-copy/worker/file-system";
import {
  startWorkingCopyLanguageServer,
  type WorkingCopyLanguageServer,
} from "../src/features/working-copy/worker/language-server";
import {
  quickFixTitleText,
  renameRefusalMessage,
} from "../src/features/working-copy/worker/language-texts";
import type { RenderSettings } from "../src/features/working-copy/worker/protocol";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const SYSTEMS = "catalog/systems.c4v";
const INTERFACES = "catalog/interfaces.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";

function settings(locale: Locale): RenderSettings {
  return { texts: diagnosticTexts(locale), audience: "expert", language: languageTexts(locale) };
}

// --- a fake Monaco: models, markers, providers, the editor opener ---------------------------------

type Listener = () => void;

interface FakeModel {
  readonly uri: Monaco.Uri;
  getLanguageId(): string;
  getValue(): string;
  getVersionId(): number;
  onDidChangeContent(listener: Listener): Monaco.IDisposable;
  getWordUntilPosition(position: Monaco.IPosition): Monaco.editor.IWordAtPosition;
  getValueInRange(range: Monaco.IRange): string;
  pushStackElement(): void;
  pushEditOperations(
    selections: unknown,
    operations: readonly { range: Monaco.IRange; text: string }[],
    cursor: unknown,
  ): null;
  /** Test only: a new text, as typing or an applied edit would leave it. */
  setValue(text: string): void;
}

/** Offset of a 1-based Monaco position in `text`. */
function offsetOf(text: string, line: number, column: number): number {
  const lines = text.split("\n");
  return lines.slice(0, line - 1).reduce((sum, each) => sum + each.length + 1, 0) + column - 1;
}

function fakeModel(path: string, text: string): FakeModel {
  let value = text;
  let version = 1;
  const listeners = new Set<Listener>();
  return {
    uri: URI.from(editorUriParts(path)),
    getLanguageId: () => editorLanguageOf(path),
    getValue: () => value,
    getVersionId: () => version,
    onDidChangeContent(listener) {
      listeners.add(listener);
      return { dispose: () => listeners.delete(listener) };
    },
    getWordUntilPosition(position) {
      const line = value.split("\n")[position.lineNumber - 1] ?? "";
      const before = line.slice(0, position.column - 1);
      const word = /\w*$/.exec(before)?.[0] ?? "";
      return {
        word,
        startColumn: position.column - word.length,
        endColumn: position.column,
      };
    },
    getValueInRange(range) {
      return value.slice(
        offsetOf(value, range.startLineNumber, range.startColumn),
        offsetOf(value, range.endLineNumber, range.endColumn),
      );
    },
    pushStackElement() {},
    pushEditOperations(_selections, operations) {
      // As Monaco applies them: all at once, so from the end of the text.
      let next = value;
      const sorted = [...operations].sort(
        (a, b) =>
          offsetOf(value, b.range.startLineNumber, b.range.startColumn) -
          offsetOf(value, a.range.startLineNumber, a.range.startColumn),
      );
      for (const { range, text: inserted } of sorted) {
        next =
          next.slice(0, offsetOf(value, range.startLineNumber, range.startColumn)) +
          inserted +
          next.slice(offsetOf(value, range.endLineNumber, range.endColumn));
      }
      this.setValue(next);
      return null;
    },
    setValue(next) {
      value = next;
      version += 1;
      for (const listener of [...listeners]) listener();
    },
  };
}

type Providers = {
  hover?: Monaco.languages.HoverProvider;
  completion?: Monaco.languages.CompletionItemProvider;
  definition?: Monaco.languages.DefinitionProvider;
  references?: Monaco.languages.ReferenceProvider;
  rename?: Monaco.languages.RenameProvider;
  highlights?: Monaco.languages.DocumentHighlightProvider;
  symbols?: Monaco.languages.DocumentSymbolProvider;
  codeAction?: Monaco.languages.CodeActionProvider;
  semanticTokens?: Monaco.languages.DocumentSemanticTokensProvider;
};

function fakeMonaco(files: ReadonlyMap<string, string>) {
  const models = new Map<string, FakeModel>(
    [...files].map(([path, text]) => [path, fakeModel(path, text)]),
  );
  const byUri = (uri: { toString(): string }) =>
    [...models.values()].find((model) => model.uri.toString() === uri.toString()) ?? null;
  /** The language server's markers by path. */
  const markers = new Map<string, Monaco.editor.IMarkerData[]>();
  const markerWaits = new Set<() => void>();
  const providers: Providers = {};
  const openers: Monaco.editor.ICodeEditorOpener[] = [];
  /** Monaco's command registry: id → handler (the accessor first). */
  const commands = new Map<string, (accessor: unknown, ...args: unknown[]) => void>();
  const register =
    <K extends keyof Providers>(kind: K) =>
    (_language: string, provider: NonNullable<Providers[K]>) => {
      providers[kind] = provider;
      return { dispose: () => delete providers[kind] };
    };
  const kinds = [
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
  ];
  const monaco = {
    Uri: URI,
    MarkerSeverity: { Hint: 1, Info: 2, Warning: 4, Error: 8 },
    languages: {
      CompletionItemKind: Object.fromEntries(kinds.map((name, index) => [name, 100 + index])),
      CompletionItemInsertTextRule: { None: 0, KeepWhitespace: 1, InsertAsSnippet: 4 },
      registerHoverProvider: register("hover"),
      registerCompletionItemProvider: register("completion"),
      registerDefinitionProvider: register("definition"),
      registerReferenceProvider: register("references"),
      registerRenameProvider: register("rename"),
      registerDocumentHighlightProvider: register("highlights"),
      registerDocumentSymbolProvider: register("symbols"),
      registerCodeActionProvider: register("codeAction"),
      registerDocumentSemanticTokensProvider: register("semanticTokens"),
    },
    editor: {
      getModels: () => [...models.values()],
      getModel: byUri,
      onDidCreateModel: () => ({ dispose() {} }),
      onWillDisposeModel: () => ({ dispose() {} }),
      setModelMarkers(model: FakeModel, owner: string, data: Monaco.editor.IMarkerData[]) {
        if (owner !== MARKER_OWNER) return;
        markers.set(editorPath(model.uri) ?? "", data);
        for (const check of [...markerWaits]) check();
      },
      registerEditorOpener(opener: Monaco.editor.ICodeEditorOpener) {
        openers.push(opener);
        return { dispose: () => openers.splice(openers.indexOf(opener), 1) };
      },
      registerCommand(id: string, handler: (accessor: unknown, ...args: unknown[]) => void) {
        commands.set(id, handler);
        return { dispose: () => commands.delete(id) };
      },
    },
  };
  let shown = models.get(VERTRIEB);
  /** A comparison is open: its right side (the diff editor's modified editor) shows `shown`. */
  let comparing = false;
  /** The overlay messages drawn (Monaco's message controller), with their position. */
  const messages: [string, Monaco.IPosition][] = [];
  /** The editor each overlay message was drawn on. */
  const drawnOn: ("plain" | "compare")[] = [];
  const codeEditor = (name: "plain" | "compare") => {
    const messageController = {
      showMessage: (message: string, position: Monaco.IPosition) => {
        messages.push([message, position]);
        drawnOn.push(name);
      },
    };
    return {
      getModel: () => shown ?? null,
      getContribution: (id: string) => (id === MESSAGE_CONTROLLER ? messageController : null),
    } as unknown as Monaco.editor.ICodeEditor;
  };
  const instance = codeEditor("plain");
  const modified = codeEditor("compare");
  /** Resolves once `accept` holds for the markers (checked on every `setModelMarkers`). */
  const markersWhere = (accept: () => boolean) =>
    new Promise<void>((resolve) => {
      const check = () => {
        if (!accept()) return;
        markerWaits.delete(check);
        resolve();
      };
      markerWaits.add(check);
      check();
    });
  return {
    monaco: monaco as unknown as MonacoApi,
    instance,
    /** The comparison's right side, one of `editors()` while `compare(true)`. */
    modified,
    /** The session's editors, the shown one first (`EditorSession.editors`). */
    editors: (): readonly Monaco.editor.ICodeEditor[] =>
      comparing ? [modified, instance] : [instance],
    compare: (open: boolean) => {
      comparing = open;
    },
    show: (path: string) => {
      shown = models.get(path);
    },
    models,
    markers,
    messages,
    drawnOn,
    markersWhere,
    providers,
    openers,
    /** Runs a code action's command, as Monaco does when it is picked. */
    run(action: Monaco.languages.CodeAction) {
      const command = action.command;
      if (command === undefined) throw new Error(`no command: ${action.title}`);
      commands.get(command.id)?.(undefined, ...(command.arguments ?? []));
    },
  };
}

const TOKEN = {
  isCancellationRequested: false,
  onCancellationRequested: () => ({ dispose() {} }),
} as Monaco.CancellationToken;

function at(lineNumber: number, column: number): Monaco.Position {
  return { lineNumber, column } as Monaco.Position;
}

function model(path: string): Monaco.editor.ITextModel {
  const found = fake.models.get(path);
  if (found === undefined) throw new Error(`no model ${path}`);
  return found as unknown as Monaco.editor.ITextModel;
}

function provider<K extends keyof Providers>(kind: K): NonNullable<Providers[K]> {
  const found = fake.providers[kind];
  if (found === undefined) throw new Error(`no ${kind} provider`);
  return found as NonNullable<Providers[K]>;
}

const ELEMENT_KINDS: Readonly<Record<string, string>> = getResources("de", "enums").elementKind;

/** The family modifiers of a semantic token's modifier bits. */
function familiesOf(bits: number): string[] {
  return SEMANTIC_TOKENS_LEGEND.tokenModifiers.filter((_, bit) => (bits & (1 << bit)) !== 0);
}

/** The locale of the shared binding's snippet description: read on every completion. */
let snippetLocale: Locale = "de";
/** A snippet row's description: its template's name, else "Vorlage". */
const snippetLabel = (locale: Locale, template?: string) => {
  const templates: Readonly<Record<string, { readonly name: string }>> = getResources(locale, "ui")
    .editor.blocks.templates;
  return template !== undefined && Object.hasOwn(templates, template)
    ? (templates[template]?.name ?? template)
    : getResources(locale, "ui").editor.completion.snippet;
};
/** Labels for `toCompletion` that pass the keyword through. */
const PLAIN_LABELS = { kindLabel: (keyword: string) => keyword, snippetLabel: () => "Vorlage" };

/** Monaco's `CompletionItemInsertTextRule.InsertAsSnippet`. */
const INSERT_AS_SNIPPET = 4;

function labelOf(item: Monaco.languages.CompletionItem): string {
  return typeof item.label === "string" ? item.label : item.label.label;
}

/** 1-based `line:column` of an offset in `text`. */
function positionAt(text: string, offset: number): string {
  const before = text.slice(0, offset).split("\n");
  return `${before.length}:${(before.at(-1)?.length ?? 0) + 1}`;
}

/**
 * What picking `item` in `text` leaves, as Monaco's suggest controller inserts it: a snippet item
 * (`InsertAsSnippet`) parsed as a snippet, any other text escaped first, both by Monaco's own
 * parser with a final tab stop. `stops` are the tab stops in the order Tab visits them (the
 * cursor starts at the first), as `line:column`. Monaco also indents a multi-line snippet's tab
 * (`\t`) as the file does; the text here keeps it.
 */
function picked(
  text: string,
  item: Monaco.languages.CompletionItem,
): { readonly text: string; readonly stops: readonly string[] } {
  const range = item.range as Monaco.IRange;
  const start = offsetOf(text, range.startLineNumber, range.startColumn);
  const end = offsetOf(text, range.endLineNumber, range.endColumn);
  const template =
    ((item.insertTextRules ?? 0) & INSERT_AS_SNIPPET) !== 0
      ? item.insertText
      : SnippetParser.escape(item.insertText);
  const snippet = new SnippetParser().parse(template, true);
  const result = text.slice(0, start) + snippet.toString() + text.slice(end);
  const stops = new Map<number, number>();
  for (const placeholder of snippet.placeholders) {
    if (!stops.has(placeholder.index)) stops.set(placeholder.index, snippet.offset(placeholder));
  }
  const order = [...stops.keys()].sort((a, b) => (a === 0 ? 1 : b === 0 ? -1 : a - b));
  return {
    text: result,
    stops: order.map((index) => positionAt(result, start + (stops.get(index) ?? 0))),
  };
}

let server: WorkingCopyLanguageServer;
let fake: ReturnType<typeof fakeMonaco>;
let features: LanguageFeatures;
let client: LanguageClient;
const opened: [string, CursorPosition][] = [];
const renamed: RenamedKeys[] = [];
const created: [string, string][] = [];
const deleted: string[] = [];

beforeAll(async () => {
  const toServer = new PassThrough();
  const toClient = new PassThrough();
  server = startWorkingCopyLanguageServer(
    createConnection(new ServerReader(toServer), new ServerWriter(toClient)),
    () => undefined,
    { debounceMs: 5 },
  );
  server.handle({ type: "load", version: 1, files: EXAMPLE_FILES, render: settings("de") });
  await server.handler.idle();

  fake = fakeMonaco(EXAMPLE_FILES);
  features = bindLanguageFeatures(fake.monaco, fake.editors, {
    onOpen: (path, position) => opened.push([path, position]),
    onRenamed: (keys) => renamed.push(keys),
    onCreateFile: (path, text) => created.push([path, text]),
    onDeleteFile: (path) => deleted.push(path),
    kindLabel: (keyword) => ELEMENT_KINDS[keyword] ?? keyword,
    snippetLabel: (template) => snippetLabel(snippetLocale, template),
  });
  client = createLanguageClient(
    createProtocolConnection(new StreamMessageReader(toClient), new StreamMessageWriter(toServer)),
  );
  features.connect(client);
});

afterAll(() => {
  features.dispose();
  client.dispose();
  server.dispose();
});

describe("the language server's texts", () => {
  test("every rename refusal reason has its text in German and English", () => {
    for (const locale of ["de", "en"] as const) {
      const texts = languageTexts(locale);
      expect(Object.keys(texts.rename).sort(), locale).toEqual(
        [...RENAME_FAILURE_REASONS, "suggestion"].sort(),
      );
      expect(Object.keys(texts.hover).sort(), locale).toEqual(["facts", "file", "key", "owner"]);
      expect(Object.keys(texts.hover.facts).sort(), locale).toEqual([...HOVER_FACT_NAMES].sort());
      expect(texts.kinds.masterData, locale).toBe(
        getResources(locale, "enums").elementKind.masterData,
      );
    }
  });

  test("a refusal names keys by their DSL path; without texts it is the reason code", () => {
    const failure = { reason: "id_taken", params: { id: "pps", key: "element:erp.pps" } };
    expect(renameRefusalMessage(languageTexts("de"), failure)).toBe(
      "Den Bezeichner „pps“ gibt es schon: erp.pps.",
    );
    expect(renameRefusalMessage(languageTexts("en"), failure)).toBe(
      "The identifier “pps” is already taken: erp.pps.",
    );
    expect(renameRefusalMessage(undefined, failure)).toBe("id_taken");
    expect(renameRefusalMessage(languageTexts("de"), { reason: "later", params: {} })).toBe(
      "later",
    );
  });
});

describe("quick fixes: texts and the client's half", () => {
  test("every quick fix has its title in German and English, keys as DSL paths", () => {
    for (const locale of ["de", "en"] as const) {
      expect(Object.keys(languageTexts(locale).codeAction).sort(), locale).toEqual(
        [...QUICK_FIXES].sort(),
      );
    }
    const map = {
      fix: "mapLocal",
      local: "element:einkauf.dokumente",
      target: "element:dms",
    } as const;
    expect(quickFixTitleText(languageTexts("de"), map)).toBe(
      "einkauf.dokumente dem vorhandenen Element dms zuordnen",
    );
    expect(quickFixTitleText(languageTexts("en"), map)).toBe(
      "Map einkauf.dokumente to the existing element dms",
    );
    const promote = { fix: "promoteLocal", local: "element:einkauf.liste" } as const;
    expect(quickFixTitleText(languageTexts("en"), promote)).toBe(
      "Promote einkauf.liste to the catalog",
    );
    const reference = { fix: "replaceReference", reference: "dmx", suggestion: "dms" } as const;
    expect(quickFixTitleText(languageTexts("de"), reference)).toBe("Durch dms ersetzen");
    expect(quickFixTitleText(undefined, reference)).toBeUndefined();
  });

  test("a code action becomes a quick fix; a created file's text comes from its edits", () => {
    const start = { line: 0, character: 0 };
    const edit = {
      range: { start: { line: 1, character: 0 }, end: { line: 2, character: 0 } },
      newText: "",
    };
    expect(
      quickFixOf({
        title: "promote",
        kind: "quickfix",
        edit: {
          documentChanges: [
            { kind: "create", uri: "c4visual:/catalog/systems.c4v" },
            {
              textDocument: { uri: "c4visual:/catalog/systems.c4v", version: null },
              edits: [{ range: { start, end: start }, newText: "system x {}\n" }],
            },
            {
              textDocument: { uri: "c4visual:/departments/a/a.c4v", version: null },
              edits: [edit],
            },
          ],
          renamedKeys: { "element:a.x": "element:x" },
        } as never,
      }),
    ).toEqual({
      title: "promote",
      kind: "quickfix",
      isPreferred: false,
      diagnostics: [],
      changes: { "c4visual:/departments/a/a.c4v": [edit] },
      creates: [{ uri: "c4visual:/catalog/systems.c4v", text: "system x {}\n" }],
      deletes: [],
      renamedKeys: { "element:a.x": "element:x" },
    });
    // A command, an action without an edit, or one that deletes a file that must exist: nothing
    // to apply.
    expect(quickFixOf({ title: "run", command: "c4visual.run" })).toBeUndefined();
    expect(quickFixOf({ title: "nothing", kind: "quickfix" })).toBeUndefined();
    expect(
      quickFixOf({
        title: "delete",
        kind: "refactor",
        edit: { documentChanges: [{ kind: "delete", uri: "c4visual:/a.c4v" }] },
      }),
    ).toBeUndefined();
    // „Prozess löschen“: a refactoring whose diagram goes where it is there.
    expect(
      quickFixOf({
        title: "delete process",
        kind: "refactor",
        edit: {
          documentChanges: [
            {
              textDocument: { uri: "c4visual:/departments/a/a.c4v", version: null },
              edits: [edit],
            },
            { kind: "delete", uri: "c4visual:/a.bpmn", options: { ignoreIfNotExists: true } },
          ],
        },
      }),
    ).toMatchObject({
      kind: "refactor",
      changes: { "c4visual:/departments/a/a.c4v": [edit] },
      deletes: ["c4visual:/a.bpmn"],
    });
  });

  test("the command creates the files, edits each model, records the keys; a stale fix does nothing", async () => {
    const department = "departments/a/a.c4v";
    const text = 'department a "A" {\n  local system x "X" {}\n}\n';
    const local = fakeMonaco(new Map([[department, text]]));
    const uri = workspaceDocumentUri(department).toString();
    const fix: QuickFix = {
      title: "promote",
      kind: "quickfix",
      isPreferred: false,
      diagnostics: [
        {
          range: { start: { line: 1, character: 2 }, end: { line: 1, character: 23 } },
          message: "local",
          code: "C4V-LOC-001",
          source: "c4visual",
        },
      ],
      changes: {
        [uri]: [
          {
            range: { start: { line: 1, character: 0 }, end: { line: 2, character: 0 } },
            newText: "",
          },
        ],
      },
      creates: [{ uri: workspaceDocumentUri(SYSTEMS).toString(), text: 'system x "X" {}\n' }],
      deletes: [],
      renamedKeys: { "element:a.x": "element:x" },
    };
    const asked: unknown[] = [];
    const stub = {
      open() {},
      change() {},
      close() {},
      codeActions: async (...args: unknown[]) => {
        asked.push(args.slice(0, 3));
        return [fix];
      },
      diagnostics: () => new Map([[uri, fix.diagnostics]]),
      onDiagnostics: () => () => {},
      dispose() {},
    } as unknown as LanguageClient;
    const keys: RenamedKeys[] = [];
    const files: [string, string][] = [];
    const bound = bindLanguageFeatures(local.monaco, local.editors, {
      onOpen() {},
      onRenamed: (renamedKeys) => keys.push(renamedKeys),
      onCreateFile: (path, content) => files.push([path, content]),
      onDeleteFile() {},
      kindLabel: (keyword) => keyword,
      snippetLabel: () => "Vorlage",
    });
    bound.connect(stub);
    const shown = local.models.get(department) as unknown as Monaco.editor.ITextModel;
    const codeActions = local.providers.codeAction;
    const context = { markers: [], trigger: 1 } as unknown as Monaco.languages.CodeActionContext;
    const cursor = { startLineNumber: 2, startColumn: 5, endLineNumber: 2, endColumn: 5 };
    const list = await codeActions?.provideCodeActions(
      shown,
      cursor as Monaco.Range,
      context,
      TOKEN,
    );
    // The client sends the published findings of the range, with their data.
    expect(asked).toEqual([
      [uri, { start: { line: 1, character: 4 }, end: { line: 1, character: 4 } }, fix.diagnostics],
    ]);
    const [action] = list?.actions ?? [];
    expect(action).toMatchObject({ title: "promote", kind: "quickfix", isPreferred: false });
    expect(action?.diagnostics?.map(({ code }) => code)).toEqual(["C4V-LOC-001"]);

    // The file changed after the request: the fix does nothing.
    const model = local.models.get(department);
    model?.setValue(`${text}\n`);
    local.run(action as Monaco.languages.CodeAction);
    expect([files, keys, model?.getValue()]).toEqual([[], [], `${text}\n`]);
    model?.setValue(text);

    // Asked again on the current text: applied.
    const again = await codeActions?.provideCodeActions(
      shown,
      cursor as Monaco.Range,
      context,
      TOKEN,
    );
    local.run(again?.actions[0] as Monaco.languages.CodeAction);
    expect(files).toEqual([[SYSTEMS, 'system x "X" {}\n']]);
    expect(model?.getValue()).toBe('department a "A" {\n}\n');
    expect(keys).toEqual([{ "element:a.x": "element:x" }]);

    // No finding at the cursor: the server is asked for its refactorings only, without findings.
    await codeActions?.provideCodeActions(
      shown,
      { startLineNumber: 3, startColumn: 2, endLineNumber: 3, endColumn: 2 } as Monaco.Range,
      context,
      TOKEN,
    );
    expect(asked).toHaveLength(3);
    expect(asked[2]).toEqual([
      uri,
      { start: { line: 2, character: 1 }, end: { line: 2, character: 1 } },
      [],
    ]);
    bound.dispose();
  });
});

describe("snippets", () => {
  test("the client declares snippet support when it initializes the server", async () => {
    let initialize: InitializeParams | undefined;
    const connection = {
      onNotification: () => ({ dispose() {} }),
      listen() {},
      async sendRequest(type: { method: string }, params: InitializeParams) {
        if (type.method === "initialize") initialize = params;
        return { capabilities: {} };
      },
      async sendNotification() {},
      dispose() {},
    } as unknown as ProtocolConnection;
    const started = createLanguageClient(connection);
    await started.ready;
    expect(initialize?.capabilities.textDocument?.completion?.completionItem).toMatchObject({
      snippetSupport: true,
    });
    started.dispose();
  });

  test("an item in snippet format (2) is inserted as a Monaco snippet, any other as text", () => {
    const { monaco } = fakeMonaco(new Map());
    const fallback = { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 };
    const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 2 } };
    const complete = (insertTextFormat?: 1 | 2) =>
      toCompletion(
        monaco,
        {
          label: "system",
          kind: 15,
          textEdit: { range, newText: 'system $1 "$2" {\n\t$0\n}' },
          ...(insertTextFormat === undefined ? {} : { insertTextFormat }),
        },
        fallback,
        PLAIN_LABELS,
      );
    expect(complete(2)).toMatchObject({
      insertText: 'system $1 "$2" {\n\t$0\n}',
      insertTextRules: INSERT_AS_SNIPPET,
      range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 3 },
    });
    expect(complete(1)).not.toHaveProperty("insertTextRules");
    expect(complete()).not.toHaveProperty("insertTextRules");
    // Without a text edit the item's own insertText is the snippet.
    const plain = toCompletion(
      monaco,
      { label: "schedule", insertText: 'schedule "$1"', insertTextFormat: 2 },
      fallback,
      PLAIN_LABELS,
    );
    expect(plain).toMatchObject({
      insertText: 'schedule "$1"',
      insertTextRules: INSERT_AS_SNIPPET,
    });
  });

  test("a declaration snippet's row has the snippet description, its keyword's row none", () => {
    const { monaco } = fakeMonaco(new Map());
    const fallback = { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 };
    const complete = (item: Parameters<typeof toCompletion>[1]) =>
      toCompletion(monaco, item, fallback, PLAIN_LABELS).label;
    const snippet = 'system $1 "$2" {\n\t$0\n}';
    // Kind Snippet in snippet format: the declaration snippet.
    expect(
      complete({ label: "system", kind: 15, insertText: snippet, insertTextFormat: 2 }),
    ).toEqual({ label: "system", description: "Vorlage" });
    // The keyword (kind Keyword, plain text) and a value in snippet format keep a plain label.
    expect(complete({ label: "system", kind: 14 })).toBe("system");
    expect(
      complete({ label: "schedule", kind: 20, insertText: 'schedule "$1"', insertTextFormat: 2 }),
    ).toBe("schedule");
    // A snippet item in plain text format is no snippet.
    expect(complete({ label: "system", kind: 15, insertText: "system" })).toBe("system");
    // The server's own description wins.
    expect(
      complete({
        label: "crm",
        kind: 15,
        insertTextFormat: 2,
        insertText: "crm",
        labelDetails: { description: "CRM" },
      }),
    ).toEqual({ label: "crm", description: "CRM" });
  });

  test("the snippet description is the UI's text in German and English", () => {
    expect(snippetLabel("de")).toBe("Vorlage");
    expect(snippetLabel("en")).toBe("Template");
  });
});

describe("document highlights and the outline", () => {
  test("the client asks for hierarchical symbols and highlights when it initializes", async () => {
    const toServer = new PassThrough();
    const toClient = new PassThrough();
    const server = createProtocolConnection(
      new StreamMessageReader(toServer),
      new StreamMessageWriter(toClient),
    );
    const initialized = new Promise<InitializeParams>((resolve) => {
      server.onRequest("initialize", (params: InitializeParams) => {
        resolve(params);
        return { capabilities: {} };
      });
    });
    server.listen();
    const probe = createLanguageClient(
      createProtocolConnection(
        new StreamMessageReader(toClient),
        new StreamMessageWriter(toServer),
      ),
    );
    const { textDocument } = (await initialized).capabilities;
    expect(textDocument?.documentHighlight).toEqual({});
    expect(textDocument?.documentSymbol?.hierarchicalDocumentSymbolSupport).toBe(true);
    probe.dispose();
    server.dispose();
  });

  test("every LSP symbol and highlight kind becomes Monaco's kind of the same name", () => {
    const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };
    for (const [name, kind] of Object.entries(SymbolKind)) {
      if (typeof kind !== "number") continue;
      const symbol = toDocumentSymbol({ name: "x", kind, range, selectionRange: range });
      expect([name, symbol.kind]).toEqual([
        name,
        MonacoSymbolKind[name as keyof typeof MonacoSymbolKind],
      ]);
    }
    for (const [name, kind] of Object.entries(DocumentHighlightKind)) {
      if (typeof kind !== "number") continue;
      expect([name, toDocumentHighlight({ range, kind }).kind]).toEqual([
        name,
        MonacoHighlightKind[name as keyof typeof MonacoHighlightKind],
      ]);
    }
    // No kind is a textual occurrence, as in LSP.
    expect(toDocumentHighlight({ range }).kind).toBe(MonacoHighlightKind.Text);
  });
});

describe("semantic tokens", () => {
  test("a document the server has not added yet falls back to local syntax colouring", async () => {
    const file = fakeModel(
      "catalog/new.c4v",
      'system newly_created "New" {}',
    ) as unknown as Monaco.editor.ITextModel;
    await expect(client.semanticTokens(file.uri.toString(), TOKEN)).rejects.toMatchObject({
      code: LSPErrorCodes.ServerCancelled,
    });
    await expect(
      provider("semanticTokens").provideDocumentSemanticTokens(file, null, TOKEN),
    ).resolves.toBeNull();
  });

  test("the client asks for whole files' tokens in the dsl's legend when it initializes", async () => {
    const toServer = new PassThrough();
    const toClient = new PassThrough();
    const server = createProtocolConnection(
      new StreamMessageReader(toServer),
      new StreamMessageWriter(toClient),
    );
    const initialized = new Promise<InitializeParams>((resolve) => {
      server.onRequest("initialize", (params: InitializeParams) => {
        resolve(params);
        return { capabilities: {} };
      });
    });
    server.listen();
    const probe = createLanguageClient(
      createProtocolConnection(
        new StreamMessageReader(toClient),
        new StreamMessageWriter(toServer),
      ),
    );
    const { textDocument } = (await initialized).capabilities;
    expect(textDocument?.semanticTokens).toEqual({
      requests: { full: true },
      tokenTypes: SEMANTIC_TOKENS_LEGEND.tokenTypes,
      tokenModifiers: SEMANTIC_TOKENS_LEGEND.tokenModifiers,
      formats: ["relative"],
      multilineTokenSupport: false,
      overlappingTokenSupport: false,
    });
    probe.dispose();
    server.dispose();
  });
});

describe("Monaco models are the language server's documents", () => {
  test("a workspace path's model URI is workspaceDocumentUri's, also with spaces, umlauts, #", () => {
    for (const path of [SYSTEMS, "catalog/a b.c4v", "departments/qualität/#1.c4v"]) {
      const uri = URI.from(editorUriParts(path)).toString();
      expect(uri).toBe(workspaceDocumentUri(path).toString());
      expect(editorPath(URI.parse(uri))).toBe(path);
      expect(workingCopyPath(uri)).toBe(path);
    }
  });

  test("the read-only side of a comparison is no document of the language server", async () => {
    const local = fakeMonaco(new Map([[SYSTEMS, 'system erp "ERP" {}\n']]));
    const compare: FakeModel = {
      ...fakeModel(SYSTEMS, 'system erp "ERP (SAP)" {}\n'),
      uri: URI.from({ scheme: COMPARE_URI_SCHEME, path: `/${SYSTEMS}` }),
    };
    local.models.set("compare", compare);
    const documents: string[] = [];
    const requests: string[] = [];
    const asked = (kind: string) => async () => {
      requests.push(kind);
      return null;
    };
    const stub = {
      open: (uri: string) => documents.push(uri),
      change: (uri: string) => documents.push(`change ${uri}`),
      close() {},
      hover: asked("hover"),
      completion: asked("completion"),
      definition: asked("definition"),
      references: asked("references"),
      documentHighlights: asked("documentHighlights"),
      documentSymbols: asked("documentSymbols"),
      prepareRename: asked("prepareRename"),
      rename: asked("rename"),
      codeActions: asked("codeActions"),
      semanticTokens: asked("semanticTokens"),
      diagnostics: () => new Map(),
      onDiagnostics: () => () => {},
      dispose() {},
    } as unknown as LanguageClient;
    const bound = bindLanguageFeatures(local.monaco, local.editors, {
      onOpen() {},
      onRenamed() {},
      onCreateFile() {},
      onDeleteFile() {},
      kindLabel: (keyword) => keyword,
      snippetLabel: () => "Vorlage",
    });
    bound.connect(stub);
    compare.setValue("system x {}\n");

    expect(documents).toEqual([workspaceDocumentUri(SYSTEMS).toString()]);

    // Hover, completion, definition, references, highlights, the outline and rename ask nothing
    // about it either.
    const model = compare as unknown as Monaco.editor.ITextModel;
    const at = { lineNumber: 1, column: 8 } as Monaco.Position;
    const token = { isCancellationRequested: false } as Monaco.CancellationToken;
    const context = { triggerKind: 0 } as Monaco.languages.CompletionContext;
    const {
      hover,
      completion,
      definition,
      references,
      highlights,
      symbols,
      rename,
      codeAction,
      semanticTokens,
    } = local.providers;
    expect(await hover?.provideHover(model, at, token)).toBeUndefined();
    expect(await completion?.provideCompletionItems(model, at, context, token)).toEqual({
      suggestions: [],
    });
    expect(await definition?.provideDefinition(model, at, token)).toBeUndefined();
    expect(
      await references?.provideReferences(model, at, { includeDeclaration: true }, token),
    ).toEqual([]);
    expect(await highlights?.provideDocumentHighlights(model, at, token)).toBeUndefined();
    expect(await symbols?.provideDocumentSymbols(model, token)).toBeUndefined();
    expect(await rename?.resolveRenameLocation?.(model, at, token)).toBeUndefined();
    expect(await rename?.provideRenameEdits(model, at, "y", token)).toBeUndefined();
    const range = { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 1 };
    const actions = await codeAction?.provideCodeActions(
      model,
      range as Monaco.Range,
      { markers: [], trigger: 1 } as unknown as Monaco.languages.CodeActionContext,
      token,
    );
    expect(actions?.actions).toEqual([]);
    expect(await semanticTokens?.provideDocumentSemanticTokens(model, null, token)).toBeNull();
    expect(requests).toEqual([]);
    bound.dispose();
  });
});

describe("language client against the working-copy language server", () => {
  test("marks every file's findings with the page's messages and follows a typo", async () => {
    const expected = diagnosticsByFile((await compiledExample()).diagnostics);
    await fake.markersWhere(() =>
      [...expected].every(([file, list]) => fake.markers.get(file)?.length === list.length),
    );
    const marker = fake.markers.get(VERTRIEB)?.find(({ code }) => code === "C4V-PR-003");
    expect(marker?.source).toBe("c4visual");
    expect(marker?.message).toMatch(/Medienbruch/);

    const vertrieb = fake.models.get(VERTRIEB);
    const text = vertrieb?.getValue() ?? "";
    vertrieb?.setValue(text.replace("    uses crm\n", "    uses crmx\n"));
    const unresolved = () => fake.markers.get(VERTRIEB)?.find(({ code }) => code === "C4V-REF-001");
    await fake.markersWhere(() => unresolved() !== undefined);
    expect(unresolved()).toMatchObject({ severity: 8, startLineNumber: 8, startColumn: 10 });
    expect(unresolved()?.message).toContain("crmx");

    vertrieb?.setValue(text);
    await fake.markersWhere(() => unresolved() === undefined);
  });

  test("hover and completion speak the UI language", async () => {
    // `uses crm` in line 8: the reference to the catalog's CRM.
    const hover = await provider("hover").provideHover(model(VERTRIEB), at(8, 11), TOKEN);
    const markdown = hover?.contents.map(({ value }) => value).join("\n") ?? "";
    expect(markdown).toContain("**CRM** IT\\-System");
    expect(markdown).toContain("Schlüssel: `element:crm`");
    expect(markdown).toContain("Datei: catalog/systems\\.c4v");

    const list = await provider("completion").provideCompletionItems(
      model(VERTRIEB),
      at(8, 13),
      { triggerKind: 0 } as Monaco.languages.CompletionContext,
      TOKEN,
    );
    const crm = list?.suggestions.find(
      ({ label }) => (typeof label === "string" ? label : label.label) === "crm",
    );
    expect(crm).toMatchObject({
      label: { label: "crm", description: "CRM" },
      detail: "IT-System",
      insertText: "crm",
    });
    expect((crm?.documentation as Monaco.IMarkdownString | undefined)?.value).toContain(
      "Schlüssel",
    );
  });

  /**
   * The completion at `line:column` of `path` while it holds `typed`; the file's text is back
   * afterwards, also when the request fails, so the cases after it see the example.
   */
  async function completionWhile(
    path: string,
    typed: (text: string) => string,
    line: number,
    column: number,
  ): Promise<{ readonly text: string; readonly suggestions: Monaco.languages.CompletionItem[] }> {
    const file = fake.models.get(path);
    if (file === undefined) throw new Error(`no model ${path}`);
    const original = file.getValue();
    const text = typed(original);
    file.setValue(text);
    try {
      const list = await provider("completion").provideCompletionItems(
        model(path),
        at(line, column),
        { triggerKind: 0 } as Monaco.languages.CompletionContext,
        TOKEN,
      );
      return { text, suggestions: list?.suggestions ?? [] };
    } finally {
      file.setValue(original);
    }
  }

  test("picking a declaration snippet inserts its body with tab stops", async () => {
    const original = fake.models.get(SYSTEMS)?.getValue() ?? "";
    // A new last line `sy` after the catalog's systems: the cursor after it.
    const line = original.split("\n").length;
    const { text, suggestions } = await completionWhile(SYSTEMS, (t) => `${t}sy`, line, 3);
    const { Keyword, Snippet } = fake.monaco.languages.CompletionItemKind;
    const items = suggestions.filter((item) => labelOf(item) === "system");
    expect(items.map(({ kind }) => kind)).toEqual([Keyword, Snippet]);
    const [keyword, snippet] = items;
    if (keyword === undefined || snippet === undefined) throw new Error("no system items");
    expect(keyword.insertTextRules).toBeUndefined();
    // The template of the „Bausteine“ panel, its placeholders in the UI language.
    expect(snippet).toMatchObject({
      insertText:
        // biome-ignore lint/suspicious/noTemplateCurlyInString: snippet tab stops.
        'system ${1:id} "${2:Name}" {\n\tcategory ${3:erp}\n\tvendor "${4:Hersteller}"\n\towner ${5:abteilung}\n}',
      insertTextRules: INSERT_AS_SNIPPET,
    });
    // The rows tell themselves apart by more than the icon: the snippet names its template.
    //
    expect(keyword.label).toBe("system");
    expect(snippet.label).toEqual({ label: "system", description: "System" });
    // The typed `sy` is replaced; Tab goes id → display name → category → vendor → owner.
    expect(picked(text, snippet)).toEqual({
      text: `${original}system id "Name" {\n\tcategory erp\n\tvendor "Hersteller"\n\towner abteilung\n}`,
      // The end of the snippet is Monaco's final tab stop.
      stops: [
        `${line}:8`,
        `${line}:12`,
        `${line + 1}:11`,
        `${line + 2}:10`,
        `${line + 3}:8`,
        `${line + 4}:2`,
      ],
    });
    // In English the snippet's row names its template in English.
    snippetLocale = "en";
    try {
      const english = await completionWhile(SYSTEMS, (t) => `${t}sy`, line, 3);
      const rows = english.suggestions.filter((item) => labelOf(item) === "system");
      expect(rows.map(({ label }) => label)).toEqual([
        "system",
        { label: "system", description: "System" },
      ]);
    } finally {
      snippetLocale = "de";
    }
  });

  test("picking schedule after trigger inserts its quotes, the cursor between them", async () => {
    const lines = (fake.models.get(INTERFACES)?.getValue() ?? "").split("\n");
    const line = lines.indexOf("  trigger event") + 1;
    expect(line).toBeGreaterThan(0);
    // That line's `trigger event` becomes `trigger sch`: the cursor after `sch`.
    const { text, suggestions } = await completionWhile(
      INTERFACES,
      (t) => t.replace("  trigger event\n", "  trigger sch\n"),
      line,
      14,
    );
    const schedule = suggestions.find((item) => labelOf(item) === "schedule");
    if (schedule === undefined) throw new Error("no schedule item");
    expect(schedule).toMatchObject({
      insertText: 'schedule "$1"',
      insertTextRules: INSERT_AS_SNIPPET,
    });
    // A value, not a declaration snippet: its row carries no "Vorlage".
    expect(schedule.label).toBe("schedule");
    const inserted = picked(text, schedule);
    expect(inserted.text.split("\n")[line - 1]).toBe('  trigger schedule ""');
    expect(inserted.stops[0]).toBe(`${line}:21`);
    // The other values stay plain text.
    const event = suggestions.find((item) => labelOf(item) === "event");
    expect(event?.insertTextRules).toBeUndefined();
  });

  test("a definition in another file opens it in a tab; references span the files", async () => {
    const definitions = await provider("definition").provideDefinition(
      model(VERTRIEB),
      at(8, 11),
      TOKEN,
    );
    const [target] = (definitions ?? []) as Monaco.languages.LocationLink[];
    expect(target?.uri.toString()).toBe(workspaceDocumentUri(SYSTEMS).toString());
    // `system crm "CRM"` in line 57; the origin is the segment under the cursor.
    expect(target?.targetSelectionRange).toMatchObject({ startLineNumber: 57, startColumn: 8 });
    expect(target?.originSelectionRange).toMatchObject({ startLineNumber: 8, startColumn: 10 });

    const [opener] = fake.openers;
    const selection = target?.targetSelectionRange;
    expect(opener?.openCodeEditor(fake.instance, target?.uri as Monaco.Uri, selection)).toBe(true);
    expect(opened).toEqual([[SYSTEMS, { line: 57, column: 8 }]]);
    // The shown file and other editors are Monaco's own business.
    expect(opener?.openCodeEditor(fake.instance, model(VERTRIEB).uri, selection)).toBe(false);
    expect(opener?.openCodeEditor({} as Monaco.editor.ICodeEditor, target?.uri as Monaco.Uri)).toBe(
      false,
    );

    const references = await provider("references").provideReferences(
      model(SYSTEMS),
      at(57, 9),
      { includeDeclaration: true },
      TOKEN,
    );
    const files = new Set((references ?? []).map(({ uri }) => editorPath(uri)));
    expect([...files].sort()).toEqual([
      "catalog/interfaces.c4v",
      "catalog/masterdata.c4v",
      SYSTEMS,
      VERTRIEB,
    ]);
  });

  test("F12 from the comparison's right side into another file opens it; F2's refusal shows there", async () => {
    opened.length = 0;
    fake.compare(true);
    try {
      const definitions = await provider("definition").provideDefinition(
        model(VERTRIEB),
        at(8, 11),
        TOKEN,
      );
      const [target] = (definitions ?? []) as Monaco.languages.LocationLink[];
      const selection = target?.targetSelectionRange;
      const [opener] = fake.openers;
      expect(opener?.openCodeEditor(fake.modified, target?.uri as Monaco.Uri, selection)).toBe(
        true,
      );
      expect(opened).toEqual([[SYSTEMS, { line: 57, column: 8 }]]);
      // The file the right side shows: Monaco moves its cursor itself.
      expect(opener?.openCodeEditor(fake.modified, model(VERTRIEB).uri, selection)).toBe(false);

      // A refused new name is drawn on the right side, the editor the file is shown in.
      fake.messages.length = 0;
      fake.drawnOn.length = 0;
      await provider("rename").provideRenameEdits(model(VERTRIEB), at(8, 11), "system", TOKEN);
      expect(fake.drawnOn).toEqual(["compare"]);
      expect(renamed).toEqual([]);
    } finally {
      fake.compare(false);
      fake.messages.length = 0;
      fake.drawnOn.length = 0;
    }
    // Once the comparison is closed, its editor is none of the session's.
    const [opener] = fake.openers;
    expect(opener?.openCodeEditor(fake.modified, model(SYSTEMS).uri)).toBe(false);
    expect(opened).toEqual([[SYSTEMS, { line: 57, column: 8 }]]);
  });

  test("highlights mark one dot-path segment's uses, not the same word elsewhere", async () => {
    const highlights = provider("highlights");
    const lines = async (position: Monaco.Position) =>
      ((await highlights.provideDocumentHighlights(model(VERTRIEB), position, TOKEN)) ?? []).map(
        ({ range }) =>
          `${range.startLineNumber}:${range.startColumn}-${range.endLineNumber}:${range.endColumn}`,
      );
    const text = model(VERTRIEB).getValue().split("\n");
    // `crm` in `uses crm`: its references in the file, not the word in a comment.
    const crm = await lines(at(8, 11));
    const words = text.flatMap((line, index) =>
      [...line.matchAll(/\bcrm\b/g)].map((match) => [index + 1, line, match.index] as const),
    );
    const comment = ([, line]: (typeof words)[number]) => line.trimStart().startsWith("//");
    expect(words.filter(comment).length).toBeGreaterThan(0);
    expect(crm).toEqual(
      words
        .filter((word) => !comment(word))
        .map(([line, , start]) => `${line}:${start + 1}-${line}:${start + 4}`),
    );
    // `vertrieb` of `erp.vertrieb` is the module (the reference: the whole path), not the
    // department `vertrieb` of line 1.
    expect(text[11]?.slice(14, 26)).toBe("erp.vertrieb");
    const module = await lines(at(12, 20));
    expect(module).toContain("12:15-12:27");
    expect(module.some((range) => range.startsWith("1:"))).toBe(false);
    // `erp` of `erp.vertrieb` is the system: its segment in every path, not the modules.
    const system = await lines(at(12, 16));
    expect(system).toEqual(expect.arrayContaining(["12:15-12:18", "12:29-12:32"]));
    expect(system).not.toContain("12:15-12:27");
    // Nothing to highlight on a keyword.
    expect(await lines(at(1, 3))).toEqual([]);
  });

  test("the outline lists the file's declarations, nested as written, with their names", async () => {
    const symbols =
      (await provider("symbols").provideDocumentSymbols(model(VERTRIEB), TOKEN)) ?? [];
    const [department] = symbols;
    expect(symbols.map(({ name, detail, kind }) => [name, detail, kind])).toEqual([
      ["vertrieb", "Vertrieb", MonacoSymbolKind.Namespace],
    ]);
    expect(department?.selectionRange).toMatchObject({
      startLineNumber: 1,
      startColumn: 12,
      endColumn: 20,
    });
    const children = department?.children ?? [];
    expect(children.slice(0, 2).map(({ name, detail, kind }) => [name, detail, kind])).toEqual([
      ["aussendienst", "Außendienst", MonacoSymbolKind.Object],
      ["innendienst", "Vertriebsinnendienst", MonacoSymbolKind.Object],
    ]);
    const process = children.find(({ name }) => name === "o2c");
    expect([process?.detail, process?.kind]).toEqual(["Order-to-Cash", MonacoSymbolKind.Function]);
    const steps = (process?.children ?? []).map(({ name, kind }) => [name, kind]);
    expect(steps).toContainEqual(["Lane_Innendienst", MonacoSymbolKind.Field]);
    expect(steps).toContainEqual(["Task_Angebot", MonacoSymbolKind.Method]);
  });

  test("semantic tokens colour the file by role, in the server's legend", async () => {
    const semantic = provider("semanticTokens");
    expect(semantic.getLegend()).toEqual(SEMANTIC_TOKENS_LEGEND);
    const result = await semantic.provideDocumentSemanticTokens(model(INTERFACES), null, TOKEN);
    if (result === null || result === undefined || !("data" in result)) {
      throw new Error("no semantic tokens");
    }
    expect(result.data).toBeInstanceOf(Uint32Array);
    // Monaco's decoding: relative lines and characters, the type's index, the modifier bits.
    const text = model(INTERFACES).getValue().split("\n");
    const roles: string[] = [];
    let line = 0;
    let char = 0;
    for (let at = 0; at < result.data.length; at += 5) {
      const [deltaLine = 0, deltaChar = 0, length = 0, type = 0, bits = 0] = result.data.slice(
        at,
        at + 5,
      );
      line += deltaLine;
      char = deltaLine === 0 ? char + deltaChar : deltaChar;
      const role = [SEMANTIC_TOKENS_LEGEND.tokenTypes[type], ...familiesOf(bits)].join(".");
      roles.push(`${line + 1} ${text[line]?.slice(char, char + length)} ${role}`);
    }
    const declaration = text.findIndex((each) => each.startsWith("interface crm_erp_kunde")) + 1;
    expect(roles.filter((role) => role.startsWith(`${declaration} `))).toEqual([
      `${declaration} interface declarationKeyword`,
      `${declaration} crm_erp_kunde declaredId.architecture`,
      `${declaration} crm reference.architecture`,
      `${declaration} -> operator`,
      `${declaration} erp reference.architecture`,
      `${declaration} "Kundenkontaktdaten" string`,
      `${declaration} { operator`,
    ]);
    expect(roles).toContain(`${declaration + 1} protocol attributeKeyword`);
    expect(roles).toContain(`${declaration + 1} rest fixedValue`);
    expect(roles).toContain(`${declaration + 4} kunde reference.data`);
    expect(roles[0]).toMatch(/^1 \/\/ .* comment$/);
  });

  test("a new client and every compile ask Monaco for the semantic tokens again", async () => {
    const semantic = provider("semanticTokens");
    let asked = 0;
    const listening = semantic.onDidChange?.(() => {
      asked += 1;
    });
    // The same worker's client again (the surface mounted anew).
    features.connect(undefined);
    features.connect(client);
    expect(asked).toBe(1);
    // A compile publishes findings: a reference in the shown file may resolve differently now.
    const systems = fake.models.get(SYSTEMS);
    const before = systems?.getValue() ?? "";
    systems?.setValue(`${before}\nsystem tippfehler "T" {\n  owner itt\n}\n`);
    await fake.markersWhere(() => (fake.markers.get(SYSTEMS) ?? []).length > 0);
    expect(asked).toBeGreaterThan(1);
    systems?.setValue(before);
    await fake.markersWhere(() => (fake.markers.get(SYSTEMS) ?? []).length === 0);
    listening?.dispose();
  });

  test("a refused rename says why, in German and in English", async () => {
    const rename = provider("rename");
    const edits = (name: string) =>
      rename.provideRenameEdits(model(VERTRIEB), at(8, 11), name, TOKEN);
    expect(await edits("system")).toEqual({
      edits: [],
      rejectReason: "„system“ ist kein gültiger Bezeichner oder ein reserviertes Wort.",
    });
    expect((await edits("Kunden-Management"))?.rejectReason).toBe(
      "„Kunden-Management“ ist kein gültiger Bezeichner oder ein reserviertes Wort. Vorschlag: kunden_management",
    );
    // A step's id is a BPMN element id (line 33, `step Task_Angebot`); departments wait.
    const step = await rename.resolveRenameLocation?.(model(VERTRIEB), at(33, 12), TOKEN);
    expect(step?.rejectReason).toBe(
      "„Task_Angebot“ ist die ID eines BPMN-Elements und lässt sich hier nicht umbenennen.",
    );
    const department = await rename.resolveRenameLocation?.(model(VERTRIEB), at(1, 14), TOKEN);
    expect(department?.rejectReason).toMatch(
      /^Abteilungen lassen sich noch nicht umbenennen: Die ID „vertrieb“/,
    );

    server.handle({ type: "locale", render: settings("en") });
    expect((await edits("system"))?.rejectReason).toBe(
      "“system” is not a valid identifier or is a reserved word.",
    );
    const english = await rename.resolveRenameLocation?.(model(VERTRIEB), at(33, 12), TOKEN);
    expect(english?.rejectReason).toBe(
      "“Task_Angebot” is the id of a BPMN element and cannot be renamed here.",
    );
    server.handle({ type: "locale", render: settings("de") });
    expect(renamed).toEqual([]);
  });

  test("a refusal of the new name is drawn as the overlay message at the cursor", async () => {
    const rename = provider("rename");
    fake.messages.length = 0;
    // Monaco draws a prepareRename refusal itself: nothing is drawn here for it.
    await rename.resolveRenameLocation?.(model(VERTRIEB), at(33, 12), TOKEN);
    expect(fake.messages).toEqual([]);

    // A reserved word, an invalid id and a taken key, refused at rename time.
    await rename.provideRenameEdits(model(VERTRIEB), at(8, 11), "system", TOKEN);
    await rename.provideRenameEdits(model(VERTRIEB), at(8, 11), "Kunden-Management", TOKEN);
    await rename.provideRenameEdits(model(VERTRIEB), at(8, 11), "erp", TOKEN);
    expect(fake.messages.map(([message]) => message)).toEqual([
      "„system“ ist kein gültiger Bezeichner oder ein reserviertes Wort.",
      "„Kunden-Management“ ist kein gültiger Bezeichner oder ein reserviertes Wort. Vorschlag: kunden_management",
      expect.stringMatching(/^Den Bezeichner „erp“ gibt es schon: /),
    ]);
    expect(fake.messages[0]?.[1]).toEqual(at(8, 11));

    // A cancelled request, or a file the editor does not show, draws nothing.
    fake.messages.length = 0;
    const cancelled = { ...TOKEN, isCancellationRequested: true } as Monaco.CancellationToken;
    await rename.provideRenameEdits(model(VERTRIEB), at(8, 11), "system", cancelled);
    fake.show(SYSTEMS);
    await rename.provideRenameEdits(model(VERTRIEB), at(8, 11), "system", TOKEN);
    fake.show(VERTRIEB);
    expect(fake.messages).toEqual([]);
    expect(renamed).toEqual([]);
  });

  test("F2 renames in every file and the working copy records the renamed keys", async () => {
    const rename = provider("rename");
    const location = await rename.resolveRenameLocation?.(model(VERTRIEB), at(8, 11), TOKEN);
    expect(location).toEqual({
      range: { startLineNumber: 8, startColumn: 10, endLineNumber: 8, endColumn: 13 },
      text: "crm",
    });
    const result = await rename.provideRenameEdits(
      model(VERTRIEB),
      at(8, 11),
      "kundenmanagement",
      TOKEN,
    );
    expect(result?.rejectReason).toBeUndefined();
    expect(renamed).toEqual([{ "element:crm": "element:kundenmanagement" }]);

    // What Monaco's bulk edit does: each file's edits at once, from the end.
    const edits = (result?.edits ?? []) as Monaco.languages.IWorkspaceTextEdit[];
    const byPath = new Map<string, Monaco.languages.IWorkspaceTextEdit[]>();
    for (const edit of edits) {
      const path = editorPath(edit.resource) ?? "";
      byPath.set(path, [...(byPath.get(path) ?? []), edit]);
    }
    expect([...byPath.keys()].sort()).toEqual([
      "catalog/interfaces.c4v",
      "catalog/masterdata.c4v",
      SYSTEMS,
      VERTRIEB,
    ]);
    let store = createWorkingCopyStore("main", {
      commit: EXAMPLE_COMMIT,
      files: [...EXAMPLE_FILES].map(([path, content]) => ({ path, content })),
    });
    for (const [path, list] of byPath) {
      const target = fake.models.get(path);
      let text = target?.getValue() ?? "";
      const sorted = [...list].sort(
        (a, b) =>
          offsetOf(text, b.textEdit.range.startLineNumber, b.textEdit.range.startColumn) -
          offsetOf(text, a.textEdit.range.startLineNumber, a.textEdit.range.startColumn),
      );
      for (const { textEdit } of sorted) {
        const { range } = textEdit;
        text =
          text.slice(0, offsetOf(text, range.startLineNumber, range.startColumn)) +
          textEdit.text +
          text.slice(offsetOf(text, range.endLineNumber, range.endColumn));
      }
      target?.setValue(text);
      store = editFile(store, path, text);
    }
    for (const keys of renamed) store = recordRenamedKeys(store, keys);

    expect(store.renamedKeys).toEqual({ "element:crm": "element:kundenmanagement" });
    expect(changedFiles(store).map(({ path }) => path)).toEqual([
      "catalog/interfaces.c4v",
      "catalog/masterdata.c4v",
      SYSTEMS,
      VERTRIEB,
    ]);
    const systems = store.files.get(SYSTEMS) ?? "";
    expect(systems).toContain('system kundenmanagement "CRM" {');
    // Only the id: the category value `crm` is no reference.
    expect(systems).toContain("  category crm\n");
    expect(store.files.get(VERTRIEB)).toContain("    uses kundenmanagement\n");

    // The renamed working copy compiles with the new id in its messages and links throughout.
    await fake.markersWhere(
      () =>
        fake.markers
          .get(VERTRIEB)
          ?.some(
            ({ code, message }) => code === "C4V-PR-003" && message.includes("kundenmanagement"),
          ) ?? false,
    );
    for (const list of fake.markers.values()) {
      expect(list.filter(({ code }) => code === "C4V-REF-001")).toEqual([]);
    }
  });

  test("the declaration at the cursor (c4v/declarationAt) follows the cursor and the text", async () => {
    const reported: CursorDeclaration[] = [];
    const waits = new Set<() => void>();
    const tracker = createDeclarationTracker(
      (found) => {
        reported.push(found);
        for (const check of [...waits]) check();
      },
      { delayMs: 1 },
    );
    const next = () =>
      new Promise<CursorDeclaration>((resolve) => {
        const seen = reported.length;
        const check = () => {
          const found = reported[seen];
          if (found === undefined) return;
          waits.delete(check);
          resolve(found);
        };
        waits.add(check);
      });
    const place = (path: string, line: number, character: number) => ({
      uri: model(path).uri.toString(),
      path,
      position: { line, character },
      c4v: true,
    });
    tracker.connect(client);

    // In `carries kunde.kontakt` of the first interface: the interface, with its whole text.
    let found = next();
    tracker.move(place(INTERFACES, 6, 12));
    expect((await found).declaration).toEqual({
      key: "interface:crm_erp_kunde",
      kind: "interface",
      range: { start: { line: 2, character: 0 }, end: { line: 8, character: 1 } },
      // The reference position at the cursor, for the „Elemente“ panel.
      reference: { keyword: "carries", accepts: ["masterData", "group", "transactionData"] },
    });
    // On the blank line between two interfaces: none.
    found = next();
    tracker.move(place(INTERFACES, 9, 0));
    expect((await found).declaration).toBeNull();
    // In a module of the ERP.
    found = next();
    tracker.move(place(SYSTEMS, 30, 4));
    expect((await found).declaration?.key).toBe("element:erp.vertrieb");

    // A typed id: the language server answers from the edited text.
    const interfaces = fake.models.get(INTERFACES);
    const text = interfaces?.getValue() ?? "";
    interfaces?.setValue(text.replace("interface crm_erp_kunde ", "interface crm_erp_kontakt "));
    found = next();
    tracker.move(place(INTERFACES, 3, 4));
    expect((await found).declaration?.key).toBe("interface:crm_erp_kontakt");
    interfaces?.setValue(text);
    found = next();
    tracker.refresh();
    expect((await found).declaration?.key).toBe("interface:crm_erp_kunde");
    tracker.dispose();
  });

  test("a typo offers its suggestion (in German); the command fixes the reference", async () => {
    const einkauf = fake.models.get(EINKAUF);
    const text = einkauf?.getValue() ?? "";
    einkauf?.setValue(text.replace("uses erp.einkauf, dms,", "uses erp.einkauf, dmx,"));
    const unresolved = () => fake.markers.get(EINKAUF)?.find(({ code }) => code === "C4V-REF-001");
    await fake.markersWhere(() => unresolved() !== undefined);
    const marker = unresolved() as Monaco.editor.IMarkerData;
    const list = await provider("codeAction").provideCodeActions(
      model(EINKAUF),
      marker as unknown as Monaco.Range,
      { markers: [marker], trigger: 1 } as unknown as Monaco.languages.CodeActionContext,
      TOKEN,
    );
    const fixes = (list?.actions ?? []).filter(({ diagnostics }) =>
      diagnostics?.some(({ code }) => code === "C4V-REF-001"),
    );
    expect(fixes.map(({ title, isPreferred }) => [title, isPreferred])).toEqual([
      ["Durch dms ersetzen", true],
    ]);
    fake.run(fixes[0] as Monaco.languages.CodeAction);
    expect(einkauf?.getValue()).toBe(text);
    await fake.markersWhere(() => unresolved() === undefined);
  });

  test("a local element offers promote; the command moves it and records its keys", async () => {
    const einkauf = fake.models.get(EINKAUF);
    const systems = fake.models.get(SYSTEMS);
    const before = [einkauf?.getValue() ?? "", systems?.getValue() ?? ""] as const;
    const local = () =>
      fake.markers
        .get(EINKAUF)
        ?.find(({ code, startLineNumber }) => code === "C4V-LOC-001" && startLineNumber === 13);
    await fake.markersWhere(() => local() !== undefined);
    // The cursor on the local's id.
    const cursor = { startLineNumber: 13, startColumn: 20, endLineNumber: 13, endColumn: 20 };
    const list = await provider("codeAction").provideCodeActions(
      model(EINKAUF),
      cursor as Monaco.Range,
      { markers: [], trigger: 1 } as unknown as Monaco.languages.CodeActionContext,
      TOKEN,
    );
    const titles = (list?.actions ?? []).map(({ title }) => title);
    expect(titles).toContain("einkauf.lieferantenbewertung in den Katalog übernehmen");
    const promote = list?.actions.find(({ title }) => title.includes("Katalog"));
    renamed.length = 0;
    fake.run(promote as Monaco.languages.CodeAction);

    expect(created).toEqual([]);
    expect(renamed).toEqual([
      { "element:einkauf.lieferantenbewertung": "element:lieferantenbewertung" },
    ]);
    expect(einkauf?.getValue()).not.toContain("local system lieferantenbewertung");
    // Only the local's lines went; the rest of the file is as it was.
    expect(einkauf?.getValue()).toContain("    uses erp.einkauf, dms, lieferantenbewertung\n");
    // The catalog gets it in id order: after `kundenmanagement` (the F2 test above renamed
    // `crm`), the greatest smaller system id, and in front of `plm`. One insertion: the text to
    // both sides is as it was.
    const plm = before[1].indexOf('\nsystem plm "PLM" {\n');
    const after = systems?.getValue() ?? "";
    expect(before[1].slice(0, plm)).toMatch(
      /\nsystem kundenmanagement "CRM" \{\n(?: [^\n]*\n|\n)*\}\n$/,
    );
    expect(after.startsWith(before[1].slice(0, plm))).toBe(true);
    expect(after.endsWith(before[1].slice(plm))).toBe(true);
    expect(after.slice(plm, after.length - (before[1].length - plm))).toContain(
      '\nsystem lieferantenbewertung "Lieferantenbewertung.xlsx" {\n',
    );
    await fake.markersWhere(() => local() === undefined);

    einkauf?.setValue(before[0]);
    systems?.setValue(before[1]);
    renamed.length = 0;
    await fake.markersWhere(() => local() !== undefined);
  });

  test("a process's header offers „Prozess löschen“; the command removes it and its diagram", async () => {
    const vertrieb = fake.models.get(VERTRIEB);
    const before = vertrieb?.getValue() ?? "";
    const line = before.split("\n").findIndex((each) => each.includes('process o2c "')) + 1;
    expect(line).toBeGreaterThan(0);
    const cursor = { startLineNumber: line, startColumn: 5, endLineNumber: line, endColumn: 5 };
    const list = await provider("codeAction").provideCodeActions(
      model(VERTRIEB),
      cursor as Monaco.Range,
      { markers: [], trigger: 1 } as unknown as Monaco.languages.CodeActionContext,
      TOKEN,
    );
    const remove = list?.actions.find(({ kind }) => kind === "refactor");
    expect(remove?.title).toBe(
      "Prozess o2c löschen (mit den Verweisen der eigenen Abteilung und dem Diagramm)",
    );
    deleted.length = 0;
    fake.run(remove as Monaco.languages.CodeAction);
    expect(vertrieb?.getValue()).not.toContain('process o2c "');
    expect(deleted).toEqual(["departments/vertrieb/processes/order-to-cash.bpmn"]);
    vertrieb?.setValue(before);
    deleted.length = 0;
  });

  test("a stopped language server leaves no markers; the same client again brings them back", () => {
    const before = new Map(fake.markers);
    expect([...before.values()].flat().length).toBeGreaterThan(0);
    features.connect(undefined);
    expect([...fake.markers.values()].flat()).toEqual([]);
    // The surface mounted anew on the same worker: its client's last findings, no new publish.
    features.connect(client);
    expect(fake.markers).toEqual(before);
  });
});
