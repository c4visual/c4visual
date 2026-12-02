// Request failures over a language server connection: a cancelled or failed request
// reaches the client as a JSON-RPC error, never as a result that holds an error object. Langium's
// `createRequestHandler` returns its `ResponseError` instead of throwing it; the connection only
// sends a returned value as an error when it is a `ResponseError` of the connection's own
// vscode-jsonrpc copy.
import { PassThrough } from "node:stream";
import type { LangiumDocument } from "langium";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  CancellationTokenSource,
  createConnection,
  createProtocolConnection,
  ErrorCodes,
  HoverRequest,
  InitializedNotification,
  InitializeRequest,
  LSPErrorCodes,
  type ProtocolConnection,
  ResponseError,
  StreamMessageReader,
  StreamMessageWriter,
} from "vscode-languageserver/node";
import { createWorkspaceSession, workspaceDocumentUri } from "../src/index.js";
import {
  type C4visualLspServicesResult,
  createC4visualLspServices,
  DECLARATION_AT_REQUEST,
  startC4visualLanguageServer,
} from "../src/lsp/index.js";

const SYSTEMS = "catalog/systems.c4v";
const PENDING = "catalog/pending.c4v";
const TEXT = 'system erp "ERP" {\n  owner it\n}\n';
const AT_OWNER = { line: 1, character: 3 };

const streams = { toServer: new PassThrough(), toClient: new PassThrough() };
let services: C4visualLspServicesResult;
let client: ProtocolConnection;

/** The request's answer: `{ result }`, or `{ error: code }` for a JSON-RPC error. */
async function answer(method: string, params: unknown, cancel = false) {
  const source = new CancellationTokenSource();
  const sent = client.sendRequest(method, params, source.token);
  if (cancel) source.cancel();
  try {
    return { result: await sent };
  } catch (error) {
    if (!(error instanceof ResponseError)) throw error;
    return { error: error.code };
  }
}

const at = (file: string, position = AT_OWNER) => ({
  textDocument: { uri: workspaceDocumentUri(file).toString() },
  position,
});

beforeAll(async () => {
  services = createC4visualLspServices({
    connection: createConnection(
      new StreamMessageReader(streams.toServer),
      new StreamMessageWriter(streams.toClient),
    ),
  });
  startC4visualLanguageServer(services.shared);
  client = createProtocolConnection(
    new StreamMessageReader(streams.toClient),
    new StreamMessageWriter(streams.toServer),
  );
  client.listen();
  await client.sendRequest(InitializeRequest.type, {
    processId: null,
    rootUri: null,
    workspaceFolders: null,
    capabilities: {},
  });
  await client.sendNotification(InitializedNotification.type, {});
  await services.shared.workspace.WorkspaceManager.ready;
  await createWorkspaceSession({ shared: services.shared }).load(new Map([[SYSTEMS, TEXT]]));
  // A document the server knows but has not linked yet (as one that opens during a build): the
  // handler checks the cancellation before it answers, where a linked document answers anyway.
  const pending: LangiumDocument = services.shared.workspace.LangiumDocumentFactory.fromString(
    TEXT,
    workspaceDocumentUri(PENDING),
  );
  services.shared.workspace.LangiumDocuments.addDocument(pending);
});

afterAll(() => {
  client?.dispose();
  services?.shared.lsp.Connection?.dispose();
  streams.toServer.end();
  streams.toClient.end();
});

describe("c4v/declarationAt over a connection", () => {
  test("answers the declaration at the position as its result", async () => {
    expect(await answer(DECLARATION_AT_REQUEST, at(SYSTEMS))).toEqual({
      result: {
        key: "element:erp",
        kind: "system",
        range: { start: { line: 0, character: 0 }, end: { line: 2, character: 1 } },
        // The reference position at the cursor.
        reference: { keyword: "owner", accepts: ["department"] },
      },
    });
  });

  test("a cancelled request reaches the client as RequestCancelled", async () => {
    expect(await answer(DECLARATION_AT_REQUEST, at(PENDING), true)).toEqual({
      error: LSPErrorCodes.RequestCancelled,
    });
  });

  test("a request the server fails reaches the client as an error", async () => {
    // Langium rejects a document it does not know with a ResponseError of its own.
    expect(await answer(DECLARATION_AT_REQUEST, at("catalog/missing.c4v"))).toEqual({
      error: LSPErrorCodes.ServerCancelled,
    });
  });

  test("a handler that throws reaches the client as an internal error", async () => {
    expect(
      await answer(DECLARATION_AT_REQUEST, { textDocument: at(SYSTEMS).textDocument }),
    ).toEqual({ error: ErrorCodes.InternalError });
  });
});

describe("Langium's own requests over a connection", () => {
  // Holds only while the connection and Langium share one vscode-jsonrpc copy.
  test("a cancelled hover reaches the client as RequestCancelled", async () => {
    expect(await answer(HoverRequest.method, at(PENDING), true)).toEqual({
      error: LSPErrorCodes.RequestCancelled,
    });
  });
});
