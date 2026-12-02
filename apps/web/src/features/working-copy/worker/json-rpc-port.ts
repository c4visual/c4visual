/**
 * The language server's share of a message channel that also carries the working-copy protocol:
 * a `MessagePort`-shaped object for `BrowserMessageReader`/`BrowserMessageWriter`
 * (`vscode-languageserver/browser`, `vscode-languageserver-protocol/browser`). The owner of the
 * channel listens once and passes the JSON-RPC messages (`isJsonRpcMessage`) to `receive`; the
 * port posts through the channel. Usable on both ends (the worker scope, the page's `Worker`).
 */

/** What the port needs of the channel: a worker scope or a `Worker`. */
export interface MessageChannelEnd {
  postMessage(message: unknown): void;
  addEventListener(type: "error", listener: (event: Event) => void): void;
}

export interface JsonRpcPort {
  /** Pass it to `BrowserMessageReader` and `BrowserMessageWriter`. */
  readonly port: MessagePort;
  /** Delivers a JSON-RPC message the channel's listener received. */
  receive(event: MessageEvent): void;
}

export function jsonRpcPort(channel: MessageChannelEnd): JsonRpcPort {
  // The reader sets `onmessage` and listens for errors; the writer posts and listens for errors.
  const port: {
    onmessage: ((event: MessageEvent) => void) | null;
    postMessage(message: unknown): void;
    addEventListener(type: string, listener: (event: Event) => void): void;
  } = {
    onmessage: null,
    postMessage: (message) => channel.postMessage(message),
    addEventListener(type, listener) {
      if (type === "error") channel.addEventListener("error", listener);
    },
  };
  return {
    port: port as unknown as MessagePort,
    receive: (event) => port.onmessage?.(event),
  };
}
