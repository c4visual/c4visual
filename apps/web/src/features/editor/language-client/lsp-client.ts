/**
 * The protocol half of the editor's thin language client (ADR-0028, editor-language-client): LSP
 * over a `ProtocolConnection` to the working-copy worker's language server. It imports neither
 * Monaco nor the DOM, so tests drive it against the real language server over in-memory streams;
 * `../monaco/language-features.ts` maps it to Monaco.
 *
 * - **Documents** are what the editor's models hold: `open`, a full-text `change` per edit (Langium
 *   parses the whole file anyway) and `close`, by URI (`c4visual:/<path>`). Every message waits
 *   for `initialize`, in the order sent.
 * - **Findings** arrive as `textDocument/publishDiagnostics` (the engine's, in the UI language);
 *   the client keeps the last list per URI (`diagnostics()`), since the server sends only changes.
 * - **Requests:** hover, completion (the client declares `snippetSupport`, so the declaration
 *   snippets and `schedule "$1"` come too), definition, references, document highlights
 *   (per dot-path segment), the outline (hierarchical document symbols), prepareRename and
 *   rename. A refused rename is a `ResponseError` (`RequestFailed`) whose message is the reason in
 *   the UI language: `{ refused }` here, so the editor shows it. Quick fixes (`codeActions`): the
 *   client declares quick-fix literals and workspace edits that create files, so a promote into
 *   a new catalog file comes too; each answer becomes a `QuickFix` (text edits by URI, files to
 *   create, the renamed keys). Semantic tokens: the whole file's tokens by role, in the legend of
 *   `@c4visual/dsl/semantic-tokens`. `declarationAt` is our own `c4v/declarationAt` (the keyed
 *   declaration around a position, for the live preview).
 */

import { SEMANTIC_TOKENS_LEGEND } from "@c4visual/dsl/semantic-tokens";
import type { RenamedKeys } from "@c4visual/model";
import {
  type CancellationToken,
  type CodeAction,
  CodeActionRequest,
  type Command,
  type CompletionItem,
  CompletionRequest,
  type Definition,
  DefinitionRequest,
  type Diagnostic,
  DidChangeTextDocumentNotification,
  DidCloseTextDocumentNotification,
  DidOpenTextDocumentNotification,
  type DocumentHighlight,
  DocumentHighlightRequest,
  type DocumentSymbol,
  DocumentSymbolRequest,
  type Hover,
  HoverRequest,
  InitializedNotification,
  InitializeRequest,
  type Location,
  type LocationLink,
  LSPErrorCodes,
  type Position,
  PrepareRenameRequest,
  type ProtocolConnection,
  PublishDiagnosticsNotification,
  type Range,
  ReferencesRequest,
  RenameRequest,
  ResponseError,
  type SemanticTokens,
  SemanticTokensRequest,
  type SymbolInformation,
  type TextEdit,
  type WorkspaceEdit,
} from "vscode-languageserver-protocol";
import {
  DECLARATION_AT_REQUEST,
  type DeclarationAt,
  isDeclarationAt,
} from "../../working-copy/worker/protocol";

/** The language id of `.c4v` documents (also Monaco's, `C4V_LANGUAGE`). */
export const LANGUAGE_ID = "c4visual";

export type DiagnosticsListener = (uri: string, diagnostics: readonly Diagnostic[]) => void;

/** A definition target: where it is, and the part under the cursor that leads there. */
export interface DefinitionTarget {
  readonly uri: string;
  /** The whole target (a declaration). */
  readonly range: Range;
  /** The part to select and reveal (its identifier). */
  readonly selectionRange: Range;
  /** The segment under the cursor (a link's origin), when the server says it. */
  readonly originRange?: Range;
}

/** A rename the server refused, with the reason in the UI language. */
export interface RenameRefused {
  readonly refused: string;
}

/** A rename: the text edits per document URI and the keys it renames (for the save gate). */
export interface RenameResult {
  readonly changes: Readonly<Record<string, readonly TextEdit[]>>;
  readonly renamedKeys: RenamedKeys;
}

/** A file a quick fix creates: its document URI and whole text. */
export interface QuickFixCreate {
  readonly uri: string;
  readonly text: string;
}

/**
 * A quick fix of the language server: promote or map a local element, or a reference's
 * suggestion; or a refactoring („Prozess löschen“, kind `refactor`). `changes` are text edits per
 * existing document URI, `creates` the files it makes, `deletes` the document URIs it deletes
 * where they exist (a deleted process's diagram), `renamedKeys` the keys it renames (a
 * promote's, for the save gate; empty otherwise).
 */
export interface QuickFix {
  readonly title: string;
  /** `quickfix` or `refactor`. */
  readonly kind: "quickfix" | "refactor";
  readonly isPreferred: boolean;
  /** The findings it fixes, as published. */
  readonly diagnostics: readonly Diagnostic[];
  readonly changes: Readonly<Record<string, readonly TextEdit[]>>;
  readonly creates: readonly QuickFixCreate[];
  readonly deletes: readonly string[];
  readonly renamedKeys: RenamedKeys;
}

export interface LanguageClient {
  /** Resolves once `initialize` is answered and `initialized` sent. */
  readonly ready: Promise<void>;
  open(uri: string, text: string, version: number): void;
  change(uri: string, text: string, version: number): void;
  close(uri: string): void;
  /** Every `publishDiagnostics` from now on; returns the unsubscribe. */
  onDiagnostics(listener: DiagnosticsListener): () => void;
  /** The last findings published per URI (files without findings left out). */
  diagnostics(): ReadonlyMap<string, readonly Diagnostic[]>;
  hover(uri: string, position: Position, token?: CancellationToken): Promise<Hover | null>;
  completion(uri: string, position: Position, token?: CancellationToken): Promise<CompletionItem[]>;
  definition(
    uri: string,
    position: Position,
    token?: CancellationToken,
  ): Promise<DefinitionTarget[]>;
  references(
    uri: string,
    position: Position,
    includeDeclaration: boolean,
    token?: CancellationToken,
  ): Promise<Location[]>;
  /** The other uses of the reference or declaration at `position` in the same document. */
  documentHighlights(
    uri: string,
    position: Position,
    token?: CancellationToken,
  ): Promise<DocumentHighlight[]>;
  /** The outline of the document: its declarations, nested as written. */
  documentSymbols(uri: string, token?: CancellationToken): Promise<DocumentSymbol[]>;
  /** The whole document's semantic tokens (`SEMANTIC_TOKENS_LEGEND`), `null` when there are none. */
  semanticTokens(uri: string, token?: CancellationToken): Promise<SemanticTokens | null>;
  /** The range to rename at `position`, `null` when there is nothing, or the refusal. */
  prepareRename(
    uri: string,
    position: Position,
    token?: CancellationToken,
  ): Promise<{ readonly range: Range } | RenameRefused | null>;
  rename(
    uri: string,
    position: Position,
    newName: string,
    token?: CancellationToken,
  ): Promise<RenameResult | RenameRefused>;
  /**
   * The quick fixes for `diagnostics` (published ones of `range`) in the document `uri`, and the
   * refactorings at `range`.
   */
  codeActions(
    uri: string,
    range: Range,
    diagnostics: readonly Diagnostic[],
    token?: CancellationToken,
  ): Promise<QuickFix[]>;
  /** The keyed declaration around `position` (`c4v/declarationAt`), `null` outside of one. */
  declarationAt(
    uri: string,
    position: Position,
    token?: CancellationToken,
  ): Promise<DeclarationAt | null>;
  /** Closes the connection (a stopped or replaced worker). */
  dispose(): void;
}

export function isRenameRefused(value: unknown): value is RenameRefused {
  return typeof value === "object" && value !== null && "refused" in value;
}

/** A refused rename (the server's `RequestFailed`), else the error again. */
function refusal(error: unknown): RenameRefused {
  if (error instanceof ResponseError && error.code === LSPErrorCodes.RequestFailed) {
    return { refused: error.message };
  }
  throw error;
}

function definitionTargets(result: Definition | LocationLink[] | null): DefinitionTarget[] {
  if (result === null) return [];
  return (Array.isArray(result) ? result : [result]).map((entry: Location | LocationLink) =>
    "targetUri" in entry
      ? {
          uri: entry.targetUri,
          range: entry.targetRange,
          selectionRange: entry.targetSelectionRange,
          ...(entry.originSelectionRange === undefined
            ? {}
            : { originRange: entry.originSelectionRange }),
        }
      : { uri: entry.uri, range: entry.range, selectionRange: entry.range },
  );
}

/**
 * The outline as `DocumentSymbol`s. The client declares hierarchical support, so the server sends
 * those; a flat `SymbolInformation` list (a server without it) becomes top-level symbols.
 */
function documentSymbolsOf(
  result: DocumentSymbol[] | SymbolInformation[] | null,
): DocumentSymbol[] {
  if (result === null) return [];
  return result.map((entry: DocumentSymbol | SymbolInformation) =>
    "location" in entry
      ? {
          name: entry.name,
          kind: entry.kind,
          range: entry.location.range,
          selectionRange: entry.location.range,
        }
      : entry,
  );
}

/**
 * A code action of the server as a `QuickFix`, or `undefined` for one the editor does not apply:
 * a command, an action without an edit or of another kind, an edit that renames files, deletes
 * one without `ignoreIfNotExists`, or a snippet edit. A created file's text is what the edits of
 * its document insert (the server writes it at the start).
 */
export function quickFixOf(action: Command | CodeAction): QuickFix | undefined {
  // A bare `Command` names its command by id (a string); a `CodeAction` has an edit.
  if (typeof action.command === "string") return undefined;
  const { title, isPreferred, diagnostics, edit, kind } = action as CodeAction & {
    readonly edit?: WorkspaceEdit & { readonly renamedKeys?: RenamedKeys };
  };
  if (edit === undefined) return undefined;
  const fixKind = kind === "refactor" ? "refactor" : kind === "quickfix" ? "quickfix" : undefined;
  if (fixKind === undefined) return undefined;
  const changes: Record<string, TextEdit[]> = {};
  const created = new Map<string, string>();
  const deletes: string[] = [];
  const add = (uri: string, edits: readonly TextEdit[]) => {
    changes[uri] = [...(changes[uri] ?? []), ...edits];
  };
  for (const [uri, edits] of Object.entries(edit.changes ?? {})) add(uri, edits);
  for (const change of edit.documentChanges ?? []) {
    if ("kind" in change) {
      if (change.kind === "delete" && change.options?.ignoreIfNotExists === true) {
        deletes.push(change.uri);
        continue;
      }
      if (change.kind !== "create" || created.has(change.uri)) return undefined;
      created.set(change.uri, "");
      continue;
    }
    const { uri } = change.textDocument;
    // The server sends plain text edits; a snippet edit (LSP 3.18) is not applied.
    const edits: TextEdit[] = [];
    for (const each of change.edits) {
      if (!("newText" in each)) return undefined;
      edits.push({ range: each.range, newText: each.newText });
    }
    const text = created.get(uri);
    if (text === undefined) add(uri, edits);
    else created.set(uri, text + edits.map(({ newText }) => newText).join(""));
  }
  return {
    title,
    kind: fixKind,
    isPreferred: isPreferred === true,
    diagnostics: diagnostics ?? [],
    changes,
    creates: [...created].map(([uri, text]) => ({ uri, text })),
    deletes,
    renamedKeys: edit.renamedKeys ?? {},
  };
}

/** Starts the client on `connection` (it listens and initializes at once). */
export function createLanguageClient(connection: ProtocolConnection): LanguageClient {
  const listeners = new Set<DiagnosticsListener>();
  const published = new Map<string, readonly Diagnostic[]>();
  connection.onNotification(PublishDiagnosticsNotification.type, ({ uri, diagnostics }) => {
    if (diagnostics.length === 0) published.delete(uri);
    else published.set(uri, diagnostics);
    for (const listener of [...listeners]) listener(uri, diagnostics);
  });
  connection.listen();

  const ready = (async () => {
    await connection.sendRequest(InitializeRequest.type, {
      processId: null,
      rootUri: null,
      workspaceFolders: null,
      capabilities: {
        textDocument: {
          synchronization: { dynamicRegistration: false },
          publishDiagnostics: { relatedInformation: false },
          hover: { contentFormat: ["markdown", "plaintext"] },
          completion: {
            completionItem: {
              // The declaration snippets and `schedule "$1"`; Monaco inserts them.
              snippetSupport: true,
              documentationFormat: ["markdown", "plaintext"],
              labelDetailsSupport: true,
            },
          },
          definition: { linkSupport: true },
          references: {},
          documentHighlight: {},
          documentSymbol: { hierarchicalDocumentSymbolSupport: true },
          // The colouring by role: whole files, one token per line.
          semanticTokens: {
            requests: { full: true },
            tokenTypes: [...SEMANTIC_TOKENS_LEGEND.tokenTypes],
            tokenModifiers: [...SEMANTIC_TOKENS_LEGEND.tokenModifiers],
            formats: ["relative"],
            multilineTokenSupport: false,
            overlappingTokenSupport: false,
          },
          rename: { prepareSupport: true },
          // Quick fixes: literals of kind `quickfix`, `isPreferred` for the suggestion; the
          // refactoring „Prozess löschen“ of kind `refactor`.
          codeAction: {
            codeActionLiteralSupport: { codeActionKind: { valueSet: ["quickfix", "refactor"] } },
            isPreferredSupport: true,
          },
        },
        // A promote into a new catalog file creates it (`documentChanges` with `CreateFile`), a
        // deleted process its diagram (`DeleteFile`).
        workspace: {
          workspaceEdit: { documentChanges: true, resourceOperations: ["create", "delete"] },
        },
      },
    });
    await connection.sendNotification(InitializedNotification.type, {});
  })();
  // A failed start shows as rejected requests; nothing waits on `ready` alone.
  ready.catch(() => undefined);

  /** Notifications wait for `initialize`; awaiting one promise keeps their order. */
  const notify = (send: () => Promise<void>) => {
    void ready.then(send).catch(() => undefined);
  };
  const textDocument = (uri: string) => ({ uri });

  return {
    ready,
    open(uri, text, version) {
      notify(() =>
        connection.sendNotification(DidOpenTextDocumentNotification.type, {
          textDocument: { uri, languageId: LANGUAGE_ID, version, text },
        }),
      );
    },
    change(uri, text, version) {
      notify(() =>
        connection.sendNotification(DidChangeTextDocumentNotification.type, {
          textDocument: { uri, version },
          contentChanges: [{ text }],
        }),
      );
    },
    close(uri) {
      notify(() =>
        connection.sendNotification(DidCloseTextDocumentNotification.type, {
          textDocument: textDocument(uri),
        }),
      );
    },
    onDiagnostics(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    diagnostics: () => new Map(published),
    async hover(uri, position, token) {
      await ready;
      return connection.sendRequest(
        HoverRequest.type,
        { textDocument: textDocument(uri), position },
        token,
      );
    },
    async completion(uri, position, token) {
      await ready;
      const result = await connection.sendRequest(
        CompletionRequest.type,
        { textDocument: textDocument(uri), position },
        token,
      );
      if (result === null) return [];
      return Array.isArray(result) ? result : result.items;
    },
    async definition(uri, position, token) {
      await ready;
      return definitionTargets(
        await connection.sendRequest(
          DefinitionRequest.type,
          { textDocument: textDocument(uri), position },
          token,
        ),
      );
    },
    async references(uri, position, includeDeclaration, token) {
      await ready;
      const result = await connection.sendRequest(
        ReferencesRequest.type,
        { textDocument: textDocument(uri), position, context: { includeDeclaration } },
        token,
      );
      return result ?? [];
    },
    async documentHighlights(uri, position, token) {
      await ready;
      const result = await connection.sendRequest(
        DocumentHighlightRequest.type,
        { textDocument: textDocument(uri), position },
        token,
      );
      return result ?? [];
    },
    async documentSymbols(uri, token) {
      await ready;
      return documentSymbolsOf(
        await connection.sendRequest(
          DocumentSymbolRequest.type,
          { textDocument: textDocument(uri) },
          token,
        ),
      );
    },
    async semanticTokens(uri, token) {
      await ready;
      return connection.sendRequest(
        SemanticTokensRequest.type,
        { textDocument: textDocument(uri) },
        token,
      );
    },
    async prepareRename(uri, position, token) {
      await ready;
      try {
        const result = await connection.sendRequest(
          PrepareRenameRequest.type,
          { textDocument: textDocument(uri), position },
          token,
        );
        if (result === null || !("start" in result || "range" in result)) return null;
        return "range" in result ? { range: result.range } : { range: result };
      } catch (error) {
        return refusal(error);
      }
    },
    async rename(uri, position, newName, token) {
      await ready;
      try {
        const result = await connection.sendRequest(
          RenameRequest.type,
          { textDocument: textDocument(uri), position, newName },
          token,
        );
        // The language server adds the renamed keys to the LSP `WorkspaceEdit`.
        const renamedKeys = (result as { renamedKeys?: RenamedKeys } | null)?.renamedKeys ?? {};
        return { changes: result?.changes ?? {}, renamedKeys };
      } catch (error) {
        return refusal(error);
      }
    },
    async codeActions(uri, range, diagnostics, token) {
      await ready;
      const result = await connection.sendRequest(
        CodeActionRequest.type,
        {
          textDocument: textDocument(uri),
          range,
          context: { diagnostics: [...diagnostics], only: ["quickfix", "refactor"] },
        },
        token,
      );
      return (result ?? []).flatMap((action) => quickFixOf(action) ?? []);
    },
    async declarationAt(uri, position, token) {
      await ready;
      const params = { textDocument: textDocument(uri), position };
      // A method name counts every argument as a parameter: an `undefined` token would send
      // `[params, null]`, so the token goes only when there is one.
      const result: unknown = await (token === undefined
        ? connection.sendRequest(DECLARATION_AT_REQUEST, params)
        : connection.sendRequest(DECLARATION_AT_REQUEST, params, token));
      // A cancelled request's error object can arrive as the result: none.
      return isDeclarationAt(result) ? result : null;
    },
    dispose() {
      listeners.clear();
      connection.dispose();
    },
  };
}
