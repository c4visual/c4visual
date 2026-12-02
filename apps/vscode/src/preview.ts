import { randomBytes } from "node:crypto";
import { editorPreviewTitles } from "@c4visual/i18n/editor-preview-titles";
import * as vscode from "vscode";
import { BUNDLE_PATHS, LANGUAGE_ID } from "./index";
import { uiLocale } from "./locale";
import { previewHtml } from "./preview-html";
import { type HostMessage, isDarkTheme, isWebviewMessage } from "./preview-messages";
import { PreviewSession, type PreviewSource } from "./preview-session";

/** The webview panel type of the preview. */
export const PREVIEW_VIEW_TYPE = "c4visual.preview";

/**
 * How long the preview waits after a cursor move before it asks for the declaration there (ms):
 * the web editor's `DECLARATION_DELAY_MS`, so a burst of moves (typing) is one request.
 */
export const DECLARATION_DELAY_MS = 50;

/** Where the preview finds the language server of a document's checkout. */
export interface PreviewSources {
  /** The language server of the checkout `uri` is in (the innermost root), if any. */
  sourceFor(uri: vscode.Uri): PreviewSource | undefined;
}

/**
 * "C4visual: Vorschau öffnen": the Editor design's "Vorschau" in a webview beside the
 * editor, the canvas filling its column. One panel, revealed again while it is open. It
 * follows the declaration at the cursor of the active `.c4v` editor (`PreviewSession`), renders
 * the laid-out view its language server answers (`c4v/view`) and takes light or dark from VS
 * Code's theme kind.
 */
export class Preview implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private session: PreviewSession | undefined;
  private listeners: vscode.Disposable[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly sources: PreviewSources,
  ) {}

  /** Opens the preview beside the active editor, or reveals it. */
  open(): void {
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.Beside, true);
      return;
    }
    const editor = vscode.window.activeTextEditor;
    const locale = uiLocale(vscode.env.language);
    const panel = vscode.window.createWebviewPanel(
      PREVIEW_VIEW_TYPE,
      editorPreviewTitles[locale],
      { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
      {
        enableScripts: true,
        localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, BUNDLE_PATHS.webview)],
      },
    );
    const { webview } = panel;
    const uri = (file: string) =>
      webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, file)).toString();
    webview.html = previewHtml({
      cspSource: webview.cspSource,
      scriptUri: uri(BUNDLE_PATHS.webviewScript),
      styleUri: uri(BUNDLE_PATHS.webviewStyle),
      nonce: randomBytes(16).toString("base64"),
      lang: locale,
      dark: isDarkTheme(vscode.window.activeColorTheme.kind),
    });
    const post = (message: HostMessage) => {
      void webview.postMessage(message);
    };
    const session = new PreviewSession((state) => post({ type: "state", state }));
    this.panel = panel;
    this.session = session;
    this.listeners = [
      webview.onDidReceiveMessage((message: unknown) => {
        if (!isWebviewMessage(message)) return;
        if (message.type === "togglePin") {
          void session.togglePin();
          return;
        }
        if (message.type === "toggleGroup") {
          void session.toggleGroup(message.key, message.group);
          return;
        }
        // `ready`: a new page (opened, or reloaded after it was hidden) gets theme and state.
        post({ type: "theme", dark: isDarkTheme(vscode.window.activeColorTheme.kind) });
        post({ type: "state", state: session.state });
      }),
      vscode.window.onDidChangeActiveColorTheme((theme) => {
        post({ type: "theme", dark: isDarkTheme(theme.kind) });
      }),
      vscode.window.onDidChangeTextEditorSelection(({ textEditor }) => this.follow(textEditor)),
      vscode.window.onDidChangeActiveTextEditor((active) => {
        if (active !== undefined) this.follow(active);
      }),
      panel.onDidDispose(() => this.closed()),
    ];
    if (editor !== undefined) this.follow(editor);
  }

  /** A language server compiled again. */
  modelChanged(source: PreviewSource): void {
    void this.session?.modelChanged(source);
  }

  /** A language server stopped. */
  forget(source: PreviewSource): void {
    this.session?.forget(source);
  }

  dispose(): void {
    this.panel?.dispose();
    this.closed();
  }

  /** Asks for the declaration at the cursor of a `.c4v` editor, once the cursor rests. */
  private follow(editor: vscode.TextEditor): void {
    const { document } = editor;
    if (document.languageId !== LANGUAGE_ID || this.session === undefined) return;
    const session = this.session;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      const { line, character } = editor.selection.active;
      const file = document.uri.path.split("/").at(-1) ?? "";
      void session.cursorMoved(
        this.sources.sourceFor(document.uri),
        { uri: document.uri.toString(), line, character },
        file,
      );
    }, DECLARATION_DELAY_MS);
  }

  private closed(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    for (const listener of this.listeners) listener.dispose();
    this.listeners = [];
    this.panel = undefined;
    this.session = undefined;
  }
}
