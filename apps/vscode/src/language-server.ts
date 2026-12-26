/**
 * The extension's language server on a local checkout: the dsl LSP services
 * (`@c4visual/dsl/lsp`) on the compiler's workspace session, as the web editor's worker runs them
 * (`apps/web/src/features/working-copy/worker/language-server.ts`, written again here: an app does
 * not import an app), with the checkout on disk instead of the page's working copy.
 *
 * - **Reading.** On `initialize` the server reads the checkout once
 *   (`FolderWorkspace.readDecodableFiles()` of `initializationOptions.root`, skipping nested
 *   workspaces: a checkout root inside it is read by its own server) into an in-memory file system
 *   (`CheckoutFileSystem`) and loads it into the compiler (`createCompiler({ session })`). Without
 *   a root it serves an empty workspace. Documents are `c4visual:/<path>`; the client's URI
 *   converters map them to the files.
 * - **Changes.** An open buffer's text (`didOpen`, `didChange`) is the file's text for the compile:
 *   open buffers win. A file event (`workspace/didChangeWatchedFiles`, the client's
 *   `synchronize.fileEvents`) reads that one file again (`FolderWorkspace.readFile`), whose text
 *   counts unless a buffer holds it; closing a buffer reads its file again. An event for a folder
 *   (deleted, created or renamed: VS Code reports the folder, not its files) reads the checkout
 *   again and takes what changed. A file that is not UTF-8 is left out, and the rest is compiled
 *   without it: the file carries an error of the server's own (no `C4V-…` code, as `c4visual
 *   validate` ends with a read error and not a finding), also while a buffer holds it, until the
 *   file on disk is UTF-8 again;
 *   a notification (`window/showMessage`) names the files that became unreadable since the last
 *   publish, together. While a `.c4v` file is left out, a rename is refused and the quick fixes
 *   that edit other files are not offered: its references would be left behind. A read of the
 *   whole checkout that fails (no such folder, no permission) is logged and shown once per
 *   failure, and until one succeeds every file event reads the checkout again instead of its one
 *   file: after the first read failed the server holds nothing, and the fixed file alone would
 *   not be the checkout. The server registers no file watcher of its own (Langium's watches every file of the
 *   VS Code workspace): the client's watchers under the root send the events. Events inside
 *   `node_modules` and dot-folders (`.git`) are ignored, as `FolderWorkspace` skips them. Changes
 *   are debounced (`UPDATE_DEBOUNCE_MS`) and compiled together with `compiler.update`: a `.c4v`, a
 *   `.bpmn` and `c4visual.json` alike.
 * - **Texts of documents** (`.md`, ADR-0049). The compiler gets their list with their content ids
 *   (`FolderWorkspace.readDocuments`), never the texts, so they are not in `CheckoutFileSystem`. A text
 *   counts once it is saved: the client sends no `.md` buffer. A changed one is read alone, a created
 *   or deleted one lists the texts again, and the same list as before compiles nothing. One that is
 *   not UTF-8 or too large stands in the list as unreadable, which is no error of the server's; one
 *   that cannot be read at all (locked, no permission) is logged and keeps what the list had. Neither
 *   holds up the rest of the checkout.
 * - **Findings.** Langium's validation is off. After every compile, once the client is
 *   initialized, the server publishes the engine's findings per file
 *   (`textDocument/publishDiagnostics`, only files whose findings changed) with the CLI's messages
 *   in the VS Code language (`initializationOptions.locale`): `@c4visual/diagnostic-text`, element
 *   keys as DSL paths.
 * - **Words.** Hover labels, the reason of a refused rename and the quick fixes' titles (to
 *   promote or map a local element, a reference's suggestion) come from `packages/i18n` in the
 *   same language; a refusal is a `ResponseError` (`RequestFailed`, the `RenameFailure` as `data`).
 * - **Preview**. After every compile the server sends `c4v/modelChanged` with the
 *   compile's version; `c4v/view` answers the laid-out view of a declaration from the newest
 *   compile (`PreviewViews`, `preview-views.ts`).
 *
 * `src/server.ts` passes a Node IPC or stdio connection; tests pass one over in-memory streams.
 */
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { dslPath, renderDiagnosticWith } from "@c4visual/diagnostic-text";
import { createWorkspaceSession } from "@c4visual/dsl";
import {
  createC4visualLspServices,
  diagnosticsByFile,
  hoverMarkdown,
  quickFixTitle,
  startC4visualLanguageServer,
} from "@c4visual/dsl/lsp";
import { type CompileResult, createCompiler } from "@c4visual/engine";
import type { Locale } from "@c4visual/i18n";
import { contentIdOf, type DocumentFile } from "@c4visual/model";
import {
  FolderWorkspace,
  isDocumentFile,
  isNormalizedWorkspacePath,
  isWorkspaceFile,
  WorkspaceError,
} from "@c4visual/workspace";
import {
  type Connection,
  FileChangeType,
  LSPErrorCodes,
  MessageType,
  ResponseError,
  ShowMessageNotification,
} from "vscode-languageserver";
import { CheckoutFileSystem, checkoutUriPath } from "./checkout-file-system";
import {
  diagnosticTextsOf,
  hoverLabels,
  quickFixTitleText,
  renameRefusalMessage,
  unreadableCheckoutMessage,
  unreadableFileMessage,
  unreadableFilesMessage,
} from "./language-texts";
import { PreviewViews } from "./preview-views";
import {
  isSkippedFolder,
  MODEL_CHANGED_NOTIFICATION,
  type ModelChangedParams,
  readInitOptions,
  UPDATE_DEBOUNCE_MS,
  VIEW_REQUEST,
} from "./protocol";

export interface CheckoutLanguageServerOptions {
  /** How long a change waits for the next one (default `UPDATE_DEBOUNCE_MS`). */
  readonly debounceMs?: number;
}

export interface CheckoutLanguageServer {
  /** The in-memory file system: the checkout as the compiler has it (open buffers included). */
  readonly files: CheckoutFileSystem;
  /**
   * Resolves once every change the server has received is compiled and published; a waiting
   * change is compiled at once, without the rest of its debounce. For tests and callers that
   * answer from the compiled model.
   */
  idle(): Promise<void>;
  /** Drops waiting changes and stops listening to the session. */
  dispose(): void;
}

/**
 * What a URI the client sent names in the checkout: a workspace `file` that
 * `FolderWorkspace.readDecodableFiles()` would read, the `text` of a document that
 * `readDocuments()` would list, another `path` (maybe a folder) outside skipped folders, or
 * `undefined` (not `c4visual:/`, the root, not normalized, skipped).
 */
function checkoutEntry(uri: string): { file?: string; text?: string; path?: string } | undefined {
  const path = checkoutUriPath(uri);
  if (path === undefined || !isNormalizedWorkspacePath(path)) return undefined;
  const segments = path.split("/");
  if (segments.slice(0, -1).some(isSkippedFolder)) return undefined;
  if (isWorkspaceFile(path)) return { file: path };
  if (isDocumentFile(path)) return { text: path };
  return isSkippedFolder(segments.at(-1) ?? "") ? undefined : { path };
}

/** The workspace file a document URI names, or `undefined`. */
function checkoutFile(uri: string): string | undefined {
  return checkoutEntry(uri)?.file;
}

/** True when both lists hold the same documents with the same content. */
function sameTexts(
  a: ReadonlyMap<string, DocumentFile>,
  b: ReadonlyMap<string, DocumentFile>,
): boolean {
  if (a.size !== b.size) return false;
  return [...a.values()].every(({ path, id, unreadable }) => {
    const other = b.get(path);
    return other !== undefined && other.id === id && other.unreadable === unreadable;
  });
}

/** Starts the language server on `connection`. */
export function startCheckoutLanguageServer(
  connection: Connection,
  options: CheckoutLanguageServerOptions = {},
): CheckoutLanguageServer {
  const debounceMs = options.debounceMs ?? UPDATE_DEBOUNCE_MS;
  const files = new CheckoutFileSystem();
  let locale: Locale = "en";
  let checkout: FolderWorkspace | undefined;
  /** A folder event's re-read of the checkout is waiting (one is enough for any number). */
  let rescanning = false;
  /**
   * The last read of the whole checkout failed, so what the server holds is not the checkout
   * (nothing, after the first read): until a read succeeds, a file event reads it whole again.
   */
  let unread = false;
  /** The failed read's line in the output channel: the same failure is not logged again. */
  let readFailure: string | undefined;
  /** The workspace files that are not UTF-8 on disk: the compile has no text of theirs from disk. */
  let undecodable = new Set<string>();
  /** Those of them the user has been told about. */
  let announced: ReadonlySet<string> = new Set();
  /** The texts of documents on disk with their content ids, by path. */
  let texts: ReadonlyMap<string, DocumentFile> = new Map();
  /** The compiler does not have `texts` yet. */
  let textsChanged = false;
  /** A re-read of all texts is waiting (one is enough for any number). */
  let relisting = false;

  const { shared, publishWorkspaceDiagnostics } = createC4visualLspServices({
    connection,
    fileSystemProvider: () => files,
    // The client's watchers under the root report the files: Langium's own `**/*` would
    // bring every file change in the VS Code workspace, of every root.
    fileWatchers: [],
    diagnosticMessage: (diagnostic) =>
      renderDiagnosticWith(diagnostic, diagnosticTextsOf(locale), dslPath),
    formatHover: (info) => hoverMarkdown(info, hoverLabels(locale)),
    renameRefusal: (failure) =>
      new ResponseError(
        LSPErrorCodes.RequestFailed,
        renameRefusalMessage(locale, failure),
        failure,
      ),
    unreadableFile: () => [...undecodable].filter((path) => path.endsWith(".c4v")).sort()[0],
    codeActionTitle: (fix) => quickFixTitleText(locale, fix) ?? quickFixTitle(fix),
  });
  const session = createWorkspaceSession({ shared });
  const compiler = createCompiler({ session });
  const documents = shared.workspace.TextDocuments;

  let initialized = false;
  let disposed = false;
  let last: CompileResult | undefined;
  /** Counts the compiles: `PreviewGraph.version`. */
  let version = 0;
  const views = new PreviewViews();
  /** Every step (the first read, file reads, compiles) runs after the ones before it. */
  let work: Promise<void> = Promise.resolve();
  /** Changes waiting for the debounce: path → text, `undefined` for a deleted file. */
  const pending = new Map<string, string | undefined>();
  let timer: ReturnType<typeof setTimeout> | undefined;

  function enqueue(step: () => Promise<void>): void {
    work = work.then(step).catch((error: unknown) => {
      connection.console.error(`C4visual: ${error instanceof Error ? error.message : error}`);
    });
  }

  /**
   * Publishes the newest compile's findings and the errors of the files that are not UTF-8; those
   * the user has not been told about yet are logged and shown, together in one notification.
   */
  function publish(): void {
    if (last === undefined || !initialized || disposed) return;
    const added = [...undecodable].filter((path) => !announced.has(path)).sort();
    announced = new Set(undecodable);
    for (const path of added) connection.console.error(`C4visual: ${path} is not valid UTF-8`);
    if (added.length > 0) notify(unreadableFilesMessage(locale, added));
    publishWorkspaceDiagnostics(
      diagnosticsByFile(last.diagnostics),
      new Map([...undecodable].map((path) => [path, unreadableFileMessage(locale, path)])),
    );
  }

  /** Shows `message` as an error notification: a notification, not a request that waits for a click. */
  function notify(message: string): void {
    void connection.sendNotification(ShowMessageNotification.type, {
      type: MessageType.Error,
      message,
    });
  }

  function show(result: CompileResult): void {
    if (result !== last) {
      last = result;
      version += 1;
    }
    if (initialized && !disposed) {
      publish();
      const params: ModelChangedParams = { version };
      void connection.sendNotification(MODEL_CHANGED_NOTIFICATION, params);
    }
  }

  /**
   * The checkout's files that are UTF-8 (the others stand in `undecodable`), or `undefined`
   * (logged and shown, once per failure) when the checkout cannot be read.
   */
  async function readCheckout(
    folder: FolderWorkspace,
  ): Promise<ReadonlyMap<string, string> | undefined> {
    try {
      const read = await folder.readDecodableFiles();
      unread = false;
      readFailure = undefined;
      undecodable = new Set(read.undecodable.keys());
      return read.files;
    } catch (error) {
      unread = true;
      const reason = error instanceof Error ? error.message : String(error);
      if (reason !== readFailure) {
        connection.console.error(`C4visual: ${folder.root}: ${reason}`);
        notify(unreadableCheckoutMessage(locale, folder.root, reason));
      }
      readFailure = reason;
      return undefined;
    }
  }

  /** Logs why the text of a document was not read; never an error, the rest is as usual. */
  function logUnreadText(error: unknown): void {
    connection.console.warn(`C4visual: ${error instanceof Error ? error.message : error}`);
  }

  /** The text at `path` as it is on disk now; what the list had when it cannot be read. */
  async function readText(
    folder: FolderWorkspace,
    path: string,
  ): Promise<DocumentFile | undefined> {
    try {
      return await folder.readDocument(path, contentIdOf);
    } catch (error) {
      logUnreadText(error);
      return texts.get(path);
    }
  }

  /** The texts of documents as they are on disk now. */
  async function readTexts(folder: FolderWorkspace): Promise<ReadonlyMap<string, DocumentFile>> {
    try {
      const read = await folder.readDocuments(contentIdOf);
      return new Map(read.map((document) => [document.path, document]));
    } catch (error) {
      logUnreadText(error);
      return texts;
    }
  }

  /** Takes `read` as the texts for the next compile, unless they are the ones it has. */
  function takeTexts(read: ReadonlyMap<string, DocumentFile>): void {
    if (sameTexts(texts, read)) return;
    texts = read;
    textsChanged = true;
    schedule();
  }

  async function load(root: string | undefined): Promise<void> {
    let read: ReadonlyMap<string, string> = new Map();
    if (root !== undefined) {
      checkout = new FolderWorkspace(root, { skipNestedWorkspaces: true });
      const onDisk = await readCheckout(checkout);
      if (onDisk !== undefined) {
        read = onDisk;
        texts = await readTexts(checkout);
      }
    }
    files.replace(read);
    show(await compiler.load(read, [...texts.values()]));
  }

  /** Compiles the waiting changes that differ from what the compiler has. */
  async function flush(): Promise<void> {
    const upsert: [string, string][] = [];
    const deleted: string[] = [];
    for (const [path, text] of pending) {
      if (files.text(path) === text) continue;
      if (text === undefined) deleted.push(path);
      else upsert.push([path, text]);
      files.set(path, text);
    }
    pending.clear();
    if (upsert.length + deleted.length === 0 && !textsChanged) {
      // The files are the compiled ones, but one may have become readable or unreadable.
      publish();
      return;
    }
    textsChanged = false;
    show(await compiler.update({ upsert, delete: deleted, documents: [...texts.values()] }));
  }

  /** Restarts the debounce: a `flush` compiles what waits by then, or only publishes. */
  function schedule(): void {
    if (disposed) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      enqueue(flush);
    }, debounceMs);
  }

  /** Records a change of `path` for the next compile. */
  function change(path: string, text: string | undefined): void {
    pending.set(path, text);
    schedule();
  }

  /**
   * Reads `path` from disk again. An open buffer's text stays the file's text (open buffers win);
   * the read then only tells whether the saved file is UTF-8.
   */
  function reread(path: string): void {
    enqueue(async () => {
      if (unread) {
        readAgain();
        return;
      }
      let text: string | undefined;
      try {
        text = await checkout?.readFile(path);
        undecodable.delete(path);
      } catch (error) {
        if (!(error instanceof WorkspaceError && error.code === "invalid-encoding")) {
          // Not read (locked, no permission): the compiler keeps what it had.
          connection.console.error(`C4visual: ${error instanceof Error ? error.message : error}`);
          return;
        }
        undecodable.add(path);
      }
      if (documents.keys().some((uri) => checkoutFile(uri) === path)) schedule();
      else change(path, text);
    });
  }

  /** Reads the changed text of the document at `path` again. */
  function rereadText(path: string): void {
    enqueue(async () => {
      if (checkout === undefined) return;
      if (unread) {
        readAgain();
        return;
      }
      const read = new Map(texts);
      const document = await readText(checkout, path);
      if (document === undefined) read.delete(path);
      else read.set(path, document);
      takeTexts(read);
    });
  }

  /**
   * Reads all texts again (once for any number of calls) after one was created or deleted. Not that
   * one alone: after a rename that changes only the letter case, Windows and macOS still find the file
   * by its old name.
   */
  function relistTexts(): void {
    if (relisting) return;
    relisting = true;
    enqueue(async () => {
      relisting = false;
      if (checkout === undefined) return;
      if (unread) readAgain();
      else takeTexts(await readTexts(checkout));
    });
  }

  /** True for a folder the checkout has files in (unreadable ones too) or that is on disk now. */
  async function isFolder(path: string): Promise<boolean> {
    const known = [...files.paths(), ...undecodable, ...texts.keys()];
    if (known.some((file) => file.startsWith(`${path}/`))) return true;
    if (checkout === undefined) return false;
    const info = await stat(join(checkout.root, ...path.split("/"))).catch(() => undefined);
    return info?.isDirectory() ?? false;
  }

  /**
   * Reads the checkout again (once for any number of calls) and takes the texts of documents and
   * every file a buffer does not hold.
   */
  function readAgain(): void {
    const folder = checkout;
    if (rescanning || folder === undefined) return;
    rescanning = true;
    enqueue(async () => {
      rescanning = false;
      const read = await readCheckout(folder);
      if (read === undefined) return;
      takeTexts(await readTexts(folder));
      const open = new Set(documents.keys().map(checkoutFile));
      for (const file of new Set([...files.paths(), ...read.keys()])) {
        if (!open.has(file)) change(file, read.get(file));
      }
      // Also without a file to take: one may have become readable or unreadable.
      schedule();
    });
  }

  /** A folder changed (or any path, while the checkout is unread): reads the checkout again. */
  function rescan(path: string): void {
    enqueue(async () => {
      if (rescanning || checkout === undefined) return;
      if (unread || (await isFolder(path))) readAgain();
    });
  }

  const subscriptions = [
    connection.onRequest(VIEW_REQUEST, (params: unknown) =>
      views.view(
        last === undefined ? undefined : { version, result: last },
        (params as { key?: unknown } | null)?.key,
        (params as { collapsed?: unknown } | null)?.collapsed,
      ),
    ),
    shared.lsp.LanguageServer.onInitialize((params) => {
      const init = readInitOptions(params.initializationOptions);
      if (init.locale !== undefined) locale = init.locale;
      enqueue(() => load(init.root));
    }),
    shared.lsp.LanguageServer.onInitialized(() => {
      initialized = true;
      if (last !== undefined) show(last);
    }),
    // `onDidChangeContent` also fires when a buffer opens.
    documents.onDidChangeContent(({ document }) => {
      const path = checkoutFile(document.uri);
      if (path?.endsWith(".c4v")) change(path, document.getText());
    }),
    documents.onDidClose(({ document }) => {
      const path = checkoutFile(document.uri);
      if (path !== undefined) reread(path);
    }),
    shared.lsp.DocumentUpdateHandler.onWatchedFilesChange(({ changes }) => {
      const seen = new Set<string>();
      for (const { uri, type } of changes) {
        const entry = checkoutEntry(uri);
        const path = entry?.file ?? entry?.text ?? entry?.path;
        if (path === undefined || seen.has(path)) continue;
        seen.add(path);
        if (entry?.file !== undefined) reread(path);
        else if (entry?.text === undefined) rescan(path);
        else if (type === FileChangeType.Changed) rereadText(path);
        else relistTexts();
      }
    }),
  ];

  startC4visualLanguageServer(shared);

  return {
    files,
    async idle() {
      for (;;) {
        const current = work;
        await current;
        if (timer !== undefined) {
          clearTimeout(timer);
          timer = undefined;
          enqueue(flush);
          continue;
        }
        if (current === work) return;
      }
    },
    dispose() {
      disposed = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      pending.clear();
      for (const subscription of subscriptions) subscription.dispose();
      session.dispose();
    },
  };
}
