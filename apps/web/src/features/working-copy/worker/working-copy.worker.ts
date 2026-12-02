/// <reference lib="webworker" />
/**
 * The working-copy worker (a Vite module worker): the incremental compile of unsaved changes and
 * the Langium language server on the same compiler session, off the main thread
 * (`language-server.ts`). Both share the worker's message channel: JSON-RPC messages
 * (`isJsonRpcMessage`) go to the language server's connection (`vscode-languageserver/browser`),
 * every other message is the working-copy protocol. The file name is the bundle guard's budget key
 * (`working-copy.worker`, see apps/web/CLAUDE.md "Editor").
 */
import {
  BrowserMessageReader,
  BrowserMessageWriter,
  createConnection,
} from "vscode-languageserver/browser";
import { jsonRpcPort } from "./json-rpc-port";
import { startWorkingCopyLanguageServer } from "./language-server";
import { isJsonRpcMessage, type WorkingCopyRequest } from "./protocol";

const scope = self as unknown as DedicatedWorkerGlobalScope;
const lsp = jsonRpcPort(scope);
const server = startWorkingCopyLanguageServer(
  createConnection(new BrowserMessageReader(lsp.port), new BrowserMessageWriter(lsp.port)),
  (response) => scope.postMessage(response),
);

scope.addEventListener("message", (event: MessageEvent<WorkingCopyRequest>) => {
  if (isJsonRpcMessage(event.data)) lsp.receive(event);
  else server.handle(event.data);
});
