/**
 * The extension's language server, a Node process the extension starts over IPC, one per checkout
 * root: `startCheckoutLanguageServer` (`language-server.ts`) on the connection that the process
 * arguments name (`--node-ipc` from the extension, `--stdio` in the bundle test).
 */
import "./object-group-by";
import { createConnection, ProposedFeatures } from "vscode-languageserver/node";
import { startCheckoutLanguageServer } from "./language-server";

startCheckoutLanguageServer(createConnection(ProposedFeatures.all));
