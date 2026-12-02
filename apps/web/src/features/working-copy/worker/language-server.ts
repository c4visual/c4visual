/**
 * The Langium language server of the working-copy worker (editor-language-worker, ADR-0028): the
 * dsl LSP services (`@c4visual/dsl/lsp`) on the compiler's workspace session, so definition,
 * references, outline, completion and hover see exactly the documents the compile linked, with
 * the in-memory working copy (`WorkingCopyFileSystem`) as their file system.
 *
 * - **One build path.** Working-copy messages (`load`, `update`, `locale`) go to the working-copy
 *   handler as before, and the compiler's session update is the Langium build of the files they
 *   change. The language client's open documents (`didOpen`, `didChange`) and its file events
 *   (`workspace/didChangeWatchedFiles`) also change the working copy: a document's text becomes an
 *   upsert and a deleted file a delete, debounced and compiled with the page's updates
 *   (`handler.change`). A created or changed file is read from the in-memory file system, which
 *   already holds what the page sent, so it changes nothing. An `apply`'s files reach the file
 *   system with its `applied` answer, and that answer is published like a compile.
 * - **Findings.** Langium's own validation is off. After every compile answer (also the
 *   re-render of a `locale`), once the client is initialized, the server publishes the engine's
 *   findings per file (`textDocument/publishDiagnostics`: the message in the UI locale, the
 *   `C4V-…` code, `data` `{ params, target? }`; only files whose findings changed) and then
 *   `c4v/compiled` (`CompiledParams`: the compile result and every rendered finding).
 * - **Words** (editor-language-client). The hover's labels and a refused rename's reason come from
 *   the texts the page sends with `load` and `locale` (`RenderSettings.language`), read when the
 *   request comes, so a language switch applies at once. A refusal is a `ResponseError`
 *   (`RequestFailed`, the reason in the UI language, the `RenameFailure` as `data`).
 *
 * The worker passes a `vscode-languageserver/browser` connection; tests pass one over in-memory
 * streams (`vscode-languageserver/node`).
 */
import { createWorkspaceSession } from "@c4visual/dsl";
import {
  createC4visualLspServices,
  diagnosticsByFile,
  hoverMarkdown,
  quickFixTitle,
  startC4visualLanguageServer,
} from "@c4visual/dsl/lsp";
import { createCompiler } from "@c4visual/engine";
import type { Diagnostic } from "@c4visual/model";
import { type Connection, LSPErrorCodes, ResponseError } from "vscode-languageserver";
import { conflictingPaths } from "./changes";
import { WorkingCopyFileSystem, workingCopyPath } from "./file-system";
import { createWorkingCopyHandler, type WorkingCopyHandler } from "./handler";
import { hoverLabels, quickFixTitleText, renameRefusalMessage } from "./language-texts";
import {
  COMPILED_NOTIFICATION,
  type CompiledParams,
  type LanguageTexts,
  type WorkingCopyRequest,
  type WorkingCopyResponse,
} from "./protocol";

/** LSP `FileChangeType.Deleted` (a stable protocol constant). */
const FILE_DELETED = 3;

export interface WorkingCopyLanguageServerOptions {
  /** How long an update waits for the next one (default `UPDATE_DEBOUNCE_MS`). */
  readonly debounceMs?: number;
}

export interface WorkingCopyLanguageServer {
  /** Handles one working-copy message (the in-memory file system follows it). */
  handle(message: WorkingCopyRequest): void;
  /** The working-copy handler on the language server's compiler. */
  readonly handler: WorkingCopyHandler;
  /** The in-memory file system: the working copy as the page sent it. */
  readonly files: WorkingCopyFileSystem;
  /** Drops waiting updates and stops listening to the session. */
  dispose(): void;
}

/**
 * Starts the language server on `connection` and returns the working copy it serves. Answers of
 * the working-copy protocol go to `post`.
 */
export function startWorkingCopyLanguageServer(
  connection: Connection,
  post: (response: WorkingCopyResponse) => void,
  options: WorkingCopyLanguageServerOptions = {},
): WorkingCopyLanguageServer {
  const files = new WorkingCopyFileSystem();
  /** The rendered message of each finding of the last answer, by the finding object. */
  let messages = new Map<Diagnostic, string>();
  /** The page's words for hovers, rename refusals and quick fixes (`load`, `locale`). */
  let texts: LanguageTexts | undefined;
  const { shared, publishWorkspaceDiagnostics } = createC4visualLspServices({
    connection,
    fileSystemProvider: () => files,
    diagnosticMessage: (diagnostic) => messages.get(diagnostic) ?? diagnostic.code,
    formatHover: (info) => hoverMarkdown(info, hoverLabels(texts)),
    renameRefusal: (failure) =>
      new ResponseError(LSPErrorCodes.RequestFailed, renameRefusalMessage(texts, failure), failure),
    codeActionTitle: (fix) => quickFixTitleText(texts, fix) ?? quickFixTitle(fix),
    placeholderText: (key) => texts?.placeholders?.[key] ?? "",
  });
  const session = createWorkspaceSession({ shared });
  const compiler = createCompiler({ session });

  let initialized = false;
  let last: CompiledParams | undefined;

  function publish(compiled: CompiledParams): void {
    const { result, diagnostics } = compiled;
    messages = new Map(
      result.diagnostics.map((diagnostic, index) => [
        diagnostic,
        diagnostics[index]?.message ?? diagnostic.code,
      ]),
    );
    publishWorkspaceDiagnostics(diagnosticsByFile(result.diagnostics));
    void connection.sendNotification(COMPILED_NOTIFICATION, compiled);
  }

  const handler = createWorkingCopyHandler(
    (response) => {
      if (response.type === "applied") {
        // The applied operations' files: the file system follows the compiler.
        files.apply({ upsert: [...response.files], delete: response.deleted });
      }
      post(response);
      if (response.type !== "compiled" && response.type !== "applied") return;
      const { version, result, diagnostics } = response;
      const compiled = { version, result, diagnostics };
      last = compiled;
      if (initialized) publish(compiled);
    },
    {
      compiler,
      ...(options.debounceMs === undefined ? {} : { debounceMs: options.debounceMs }),
    },
  );

  /** A change from the language client: into the file system and the next compile. */
  function change(upsert: [string, string][], deleted: string[]): void {
    const next = {
      upsert: upsert.filter(([path, text]) => files.text(path) !== text),
      delete: deleted.filter((path) => files.text(path) !== undefined),
    };
    if (next.upsert.length + next.delete.length === 0) return;
    files.apply(next);
    handler.change(next);
  }

  const subscriptions = [
    shared.lsp.LanguageServer.onInitialized(() => {
      initialized = true;
      if (last !== undefined) publish(last);
    }),
    // `onDidChangeContent` also fires when a document opens.
    shared.workspace.TextDocuments.onDidChangeContent(({ document }) => {
      const path = workingCopyPath(document.uri);
      if (path !== undefined) change([[path, document.getText()]], []);
    }),
    shared.lsp.DocumentUpdateHandler.onWatchedFilesChange(({ changes }) => {
      // The last event of a path wins. A created or changed file is already what the page sent
      // (the in-memory file system), so only deletions change the working copy.
      const latest = new Map<string, number>();
      for (const { uri, type } of changes) {
        const path = workingCopyPath(uri);
        if (path !== undefined) latest.set(path, type);
      }
      const deleted = [...latest].filter(([, type]) => type === FILE_DELETED).map(([path]) => path);
      change([], deleted);
    }),
  ];

  startC4visualLanguageServer(shared);

  return {
    handler,
    files,
    handle(message) {
      if (message.type === "load" || message.type === "locale") texts = message.render.language;
      if (message.type === "load") files.replace(message.files);
      else if (message.type === "update" && conflictingPaths(message.change).length === 0) {
        files.apply(message.change);
      }
      handler.handle(message);
    },
    dispose() {
      for (const subscription of subscriptions) subscription.dispose();
      handler.dispose();
      session.dispose();
    },
  };
}
