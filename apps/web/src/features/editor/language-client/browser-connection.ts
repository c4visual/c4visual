/**
 * The browser end of the language client's connection: JSON-RPC over the working-copy worker's
 * port (`WorkingCopyClient.languageServer`, ADR-0028). Kept apart from `lsp-client.ts`, whose
 * protocol half runs in Node tests, where `vscode-languageserver-protocol/browser` does not load.
 */
import {
  BrowserMessageReader,
  BrowserMessageWriter,
  createProtocolConnection,
  type ProtocolConnection,
} from "vscode-languageserver-protocol/browser";

export function browserConnection(port: MessagePort): ProtocolConnection {
  return createProtocolConnection(new BrowserMessageReader(port), new BrowserMessageWriter(port));
}
