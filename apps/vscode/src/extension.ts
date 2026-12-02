import * as vscode from "vscode";
import { LanguageClient, type ServerOptions, TransportKind } from "vscode-languageclient/node";
import { CheckoutClients, watchCheckoutRoots } from "./checkout-clients";
import { checkoutClientOptions, clientName, findCheckoutRoots } from "./client-options";
import { BUNDLE_PATHS, COMMANDS, LANGUAGE_ID } from "./index";
import { Preview } from "./preview";
import type { PreviewSource } from "./preview-session";
import {
  DECLARATION_AT_REQUEST,
  declarationKey,
  MODEL_CHANGED_NOTIFICATION,
  type PreviewGraph,
  VIEW_REQUEST,
  type ViewParams,
} from "./protocol";

interface RunningClient {
  readonly client: LanguageClient;
  readonly watchers: readonly vscode.Disposable[];
  /** The preview's requests to this client's server. */
  readonly source: PreviewSource;
}

let clients: CheckoutClients<RunningClient> | undefined;
let preview: Preview | undefined;

/** The preview's requests (`c4v/declarationAt`, `c4v/view`) to one language server. */
function previewSource(client: LanguageClient): PreviewSource {
  return {
    async declarationAt({ uri, line, character }) {
      const answer = await client.sendRequest(DECLARATION_AT_REQUEST, {
        textDocument: { uri: client.code2ProtocolConverter.asUri(vscode.Uri.parse(uri)) },
        position: { line, character },
      });
      return declarationKey(answer);
    },
    view(key, collapsed) {
      const params: ViewParams = { key, ...(collapsed === undefined ? {} : { collapsed }) };
      return client.sendRequest<PreviewGraph | null>(VIEW_REQUEST, params);
    },
  };
}

/** The running client whose checkout holds `uri`: the innermost root. */
function clientFor(uri: vscode.Uri): RunningClient | undefined {
  const target = uri.toString();
  let found: { readonly client: RunningClient; readonly length: number } | undefined;
  for (const candidate of clients?.running ?? []) {
    const root = candidate.root.toString().replace(/\/+$/, "");
    if (!target.startsWith(`${root}/`)) continue;
    if (found === undefined || root.length > found.length) {
      found = { client: candidate.client, length: root.length };
    }
  }
  return found?.client;
}

/**
 * Starts one language server (`dist/server.cjs`, a Node process over IPC) per checkout root, a
 * folder of the open workspace that holds `c4visual.json` (`findCheckoutRoots`), and registers the
 * commands. The servers follow the roots (`CheckoutClients`, `watchCheckoutRoots`): a
 * `c4visual.json` that appears or goes (also with its folder, copied in or deleted outside VS
 * Code), or another set of open folders, starts and stops servers without a restart, and a
 * root whose nested roots changed gets a new one. "Sprachserver neu
 * starten" stops every server, looks for the roots again and starts them anew. "Vorschau öffnen"
 * opens the preview (`Preview`), which asks the server of the cursor's checkout. VS Code activates
 * the extension when the workspace contains a `c4visual.json` or a `.c4v` file opens
 * (`activationEvents`); a `.c4v` file outside every root gets no language server.
 */
export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const server = {
    module: context.asAbsolutePath(BUNDLE_PATHS.server),
    transport: TransportKind.ipc,
  };
  const serverOptions: ServerOptions = { run: server, debug: server };
  const shown = new Preview(context, { sourceFor: (uri) => clientFor(uri)?.source });
  preview = shown;

  const checkouts = new CheckoutClients<RunningClient>({
    findRoots: findCheckoutRoots,
    create(root, roots) {
      const { options, watchers } = checkoutClientOptions(root, vscode.env.language, roots);
      const client = new LanguageClient(LANGUAGE_ID, clientName(root), serverOptions, options);
      const source = previewSource(client);
      const modelChanged = client.onNotification(MODEL_CHANGED_NOTIFICATION, () =>
        shown.modelChanged(source),
      );
      return { client, watchers: [...watchers, modelChanged], source };
    },
    start: ({ client }) => client.start(),
    async stop({ client, watchers, source }) {
      preview?.forget(source);
      try {
        await client.stop();
      } finally {
        for (const watcher of watchers) watcher.dispose();
      }
    },
  });
  clients = checkouts;

  // A client that does not start reports it itself (its notification and output channel).
  const refresh = () => {
    checkouts.refresh().catch(() => undefined);
  };
  context.subscriptions.push(
    shown,
    ...watchCheckoutRoots(refresh, () => checkouts.running.map(({ root }) => root)),
    vscode.commands.registerCommand(COMMANDS.restartServer, () => checkouts.restart()),
    vscode.commands.registerCommand(COMMANDS.openPreview, () => shown.open()),
  );
  await checkouts.refresh();
}

/** Stops the language servers. */
export async function deactivate(): Promise<void> {
  await clients?.stopAll();
  clients = undefined;
  preview = undefined;
}
