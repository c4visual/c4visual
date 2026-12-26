// Two checkout roots, one inside the other, each with its own language server over
// in-memory streams: every finding is published once, by the server of the root
// that holds its file, and the outer server neither reads nor reports a file of the nested root,
// also after a folder event makes it read its checkout again. Tiny workspaces: one compile each.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { diagnosticsByFile } from "@c4visual/dsl/lsp";
import { compile } from "@c4visual/engine";
import { contentIdOf } from "@c4visual/model";
import { FolderWorkspace } from "@c4visual/workspace";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import * as vscode from "vscode";
import {
  createConnection,
  createProtocolConnection,
  DidChangeWatchedFilesNotification,
  FileChangeType,
  InitializedNotification,
  InitializeRequest,
  type Diagnostic as LspDiagnostic,
  type ProtocolConnection,
  PublishDiagnosticsNotification,
  StreamMessageReader,
  StreamMessageWriter,
} from "vscode-languageserver/node";
import { nestedRoots } from "../src/client-options";
import { type CheckoutLanguageServer, startCheckoutLanguageServer } from "../src/language-server";
import { uriConverters } from "../src/uri-converters";

const CONFIG = '{ "dslVersion": "0", "defaultLocale": "de" }\n';

/** The outer root's files and, in `inner/`, the nested root's. */
const FILES: Record<string, string> = {
  "c4visual.json": CONFIG,
  "catalog/systems.c4v": 'system erp "ERP" {}\n',
  // Outside the layout (C4V-FILE-006), in either root.
  "notes.c4v": 'system notiz "Notiz" {}\n',
  "inner/c4visual.json": CONFIG,
  "inner/catalog/systems.c4v": 'system mes "MES" {}\n',
  "inner/notes.c4v": 'system notiz "Notiz" {}\n',
};

interface RunningServer {
  readonly root: vscode.Uri;
  readonly server: CheckoutLanguageServer;
  readonly client: ProtocolConnection;
  readonly streams: { readonly toServer: PassThrough; readonly toClient: PassThrough };
  /** The last `publishDiagnostics` per URI, as the server sent it. */
  readonly published: Map<string, readonly LspDiagnostic[]>;
}

let dir: string;
let roots: vscode.Uri[];
let servers: RunningServer[];

async function start(root: vscode.Uri): Promise<RunningServer> {
  const streams = { toServer: new PassThrough(), toClient: new PassThrough() };
  const server = startCheckoutLanguageServer(
    createConnection(
      new StreamMessageReader(streams.toServer),
      new StreamMessageWriter(streams.toClient),
    ),
    { debounceMs: 5 },
  );
  const client = createProtocolConnection(
    new StreamMessageReader(streams.toClient),
    new StreamMessageWriter(streams.toServer),
  );
  const published = new Map<string, readonly LspDiagnostic[]>();
  client.onNotification(PublishDiagnosticsNotification.type, ({ uri, diagnostics }) => {
    published.set(uri, diagnostics);
  });
  client.listen();
  await client.sendRequest(InitializeRequest.type, {
    processId: null,
    rootUri: null,
    workspaceFolders: null,
    capabilities: {},
    initializationOptions: { root: root.fsPath, locale: "de" },
  });
  await client.sendNotification(InitializedNotification.type, {});
  const running = { root, server, client, streams, published };
  await settled(running);
  return running;
}

/** The server handled everything sent before, and the client has what it published. */
async function settled({ client, server }: RunningServer): Promise<void> {
  const roundTrip = () => client.sendRequest("c4visual/test/ping").catch(() => undefined);
  await roundTrip();
  await server.idle();
  await roundTrip();
}

/** Every finding the servers published, as `<file URI in VS Code> <code> <line>:<character>`. */
function findings(): string[] {
  return servers.flatMap(({ root, published }) => {
    const { protocol2Code } = uriConverters(root, nestedRoots(root, roots));
    return [...published].flatMap(([uri, diagnostics]) =>
      diagnostics.map(
        ({ code, range }) =>
          `${protocol2Code(uri).toString()} ${code} ${range.start.line}:${range.start.character}`,
      ),
    );
  });
}

/**
 * What each root compiles to on its own, nested workspaces skipped as the server skips them, as
 * `findings()` writes it.
 */
async function expectedFindings(): Promise<string[]> {
  const expected: string[] = [];
  for (const root of roots) {
    const folder = new FolderWorkspace(root.fsPath, { skipNestedWorkspaces: true });
    const result = await compile(await folder.readFiles(), await folder.readDocuments(contentIdOf));
    for (const [path, diagnostics] of diagnosticsByFile(result.diagnostics)) {
      const file = vscode.Uri.joinPath(root, ...path.split("/")).toString();
      for (const { code, source } of diagnostics) {
        const start = source?.range.start ?? { line: 0, character: 0 };
        expected.push(`${file} ${code} ${start.line}:${start.character}`);
      }
    }
  }
  return expected;
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "c4visual-vscode-nested-"));
  for (const [path, text] of Object.entries(FILES)) {
    const target = join(dir, ...path.split("/"));
    await mkdir(join(target, ".."), { recursive: true });
    await writeFile(target, text);
  }
  const outer = vscode.Uri.file(dir);
  roots = [outer, vscode.Uri.joinPath(outer, "inner")];
  servers = [];
  for (const root of roots) servers.push(await start(root));
});

afterAll(async () => {
  for (const { client, server, streams } of servers ?? []) {
    client.dispose();
    server.dispose();
    streams.toServer.end();
    streams.toClient.end();
  }
  if (dir !== undefined) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

describe("a checkout root inside another one", () => {
  test("every finding is published once, by the server of its own root", async () => {
    const reported = findings();
    const expected = await expectedFindings();

    expect(reported.length).toBeGreaterThan(0);
    expect(new Set(reported).size).toBe(reported.length);
    expect([...reported].sort()).toEqual([...expected].sort());
    // Each root reports its own C4V-FILE-006 for its notes.c4v.
    const [outer, inner] = roots as [vscode.Uri, vscode.Uri];
    for (const root of [outer, inner]) {
      const notes = `${vscode.Uri.joinPath(root, "notes.c4v").toString()} C4V-FILE-006`;
      expect(reported.filter((finding) => finding.startsWith(notes))).toHaveLength(1);
    }
  });

  test("the outer server neither reads nor reports a file of the nested root", async () => {
    const [outer, inner] = servers as [RunningServer, RunningServer];
    expect(outer.server.files.paths()).toEqual([
      "c4visual.json",
      "catalog/systems.c4v",
      "notes.c4v",
    ]);
    expect(inner.server.files.paths()).toEqual([
      "c4visual.json",
      "catalog/systems.c4v",
      "notes.c4v",
    ]);
    expect([...outer.published.keys()].every((uri) => !uri.startsWith("c4visual:/inner"))).toBe(
      true,
    );

    // A folder event reads the outer checkout again: still without the nested root.
    await outer.client.sendNotification(DidChangeWatchedFilesNotification.type, {
      changes: [{ uri: "c4visual:/catalog", type: FileChangeType.Changed }],
    });
    await settled(outer);
    expect(outer.server.files.paths()).toEqual([
      "c4visual.json",
      "catalog/systems.c4v",
      "notes.c4v",
    ]);
    const reported = findings();
    expect(new Set(reported).size).toBe(reported.length);
    expect([...reported].sort()).toEqual([...(await expectedFindings())].sort());
  });
});
