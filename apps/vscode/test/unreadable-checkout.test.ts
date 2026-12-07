// A checkout whose first read fails (one `.bpmn` that is not valid UTF-8) is served empty and
// logged once; the next file event after the file is fixed loads the whole checkout, not only that
// file. The same after a folder event's read failed. One tiny workspace, one server.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { diagnosticsByFile } from "@c4visual/dsl/lsp";
import { compile } from "@c4visual/engine";
import { FolderWorkspace } from "@c4visual/workspace";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  createConnection,
  createProtocolConnection,
  DidChangeWatchedFilesNotification,
  FileChangeType,
  InitializedNotification,
  InitializeRequest,
  LogMessageNotification,
  type Diagnostic as LspDiagnostic,
  type ProtocolConnection,
  PublishDiagnosticsNotification,
  StreamMessageReader,
  StreamMessageWriter,
} from "vscode-languageserver/node";
import { type CheckoutLanguageServer, startCheckoutLanguageServer } from "../src/language-server";

const SYSTEMS = "catalog/systems.c4v";
const NOTES = "notes.c4v";
const MORE = "catalog/more.c4v";
const BPMN = "departments/vertrieb/processes/auftrag.bpmn";
const NEW_BPMN = "departments/einkauf/processes/bestellung.bpmn";
const NEW_NOTES = "departments/einkauf/notes.c4v";

const FILES: Record<string, string> = {
  "c4visual.json": '{ "dslVersion": "0", "defaultLocale": "de" }\n',
  [SYSTEMS]: 'system erp "ERP" {}\n',
  [MORE]: 'system mes "MES" {}\n',
  // Outside the layout (C4V-FILE-006): a finding to publish.
  [NOTES]: 'system notiz "Notiz" {}\n',
};
const BPMN_TEXT = '<?xml version="1.0" encoding="UTF-8"?>\n<definitions name="Aufträge"/>\n';
/** `BPMN_TEXT` as Windows-1252 writes it: the `ä` is the single byte E4, no valid UTF-8. */
const NOT_UTF8 = Buffer.from(BPMN_TEXT, "latin1");

const uri = (path: string) => `c4visual:/${path}`;

let root: string;
let server: CheckoutLanguageServer;
let client: ProtocolConnection;
const streams = { toServer: new PassThrough(), toClient: new PassThrough() };
/** The last `publishDiagnostics` per URI. */
const published = new Map<string, readonly LspDiagnostic[]>();
/** Every line the server wrote to the output channel. */
const logged: string[] = [];

const onDisk = (path: string) => join(root, ...path.split("/"));

async function write(path: string, data: string | Buffer): Promise<void> {
  await mkdir(join(onDisk(path), ".."), { recursive: true });
  await writeFile(onDisk(path), data);
}

async function settled(): Promise<void> {
  const roundTrip = () => client.sendRequest("c4visual/test/ping").catch(() => undefined);
  await roundTrip();
  await server.idle();
  await roundTrip();
}

/** A watched-files event for each path, then everything it causes. */
async function fileEvents(type: FileChangeType, ...paths: string[]): Promise<void> {
  await client.sendNotification(DidChangeWatchedFilesNotification.type, {
    changes: paths.map((path) => ({ uri: uri(path), type })),
  });
  await settled();
}

/** The published findings as `<uri> <code>`, sorted. */
function findings(): string[] {
  return [...published]
    .flatMap(([target, diagnostics]) => diagnostics.map(({ code }) => `${target} ${code}`))
    .sort();
}

/** What the server should hold and publish: the checkout on disk as the CLI reads and compiles it. */
async function expected(): Promise<{ files: [string, string][]; findings: string[] }> {
  const files = await new FolderWorkspace(root, { skipNestedWorkspaces: true }).readFiles();
  const result = await compile(files);
  return {
    files: [...files].sort(([a], [b]) => (a < b ? -1 : 1)),
    findings: [...diagnosticsByFile(result.diagnostics)]
      .flatMap(([path, diagnostics]) => diagnostics.map(({ code }) => `${uri(path)} ${code}`))
      .sort(),
  };
}

function held(): [string, string | undefined][] {
  return server.files
    .paths()
    .map((path): [string, string | undefined] => [path, server.files.text(path)])
    .sort(([a], [b]) => (a < b ? -1 : 1));
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "c4visual-vscode-unreadable-"));
  for (const [path, text] of Object.entries(FILES)) await write(path, text);
  await write(BPMN, NOT_UTF8);

  server = startCheckoutLanguageServer(
    createConnection(
      new StreamMessageReader(streams.toServer),
      new StreamMessageWriter(streams.toClient),
    ),
    { debounceMs: 5 },
  );
  client = createProtocolConnection(
    new StreamMessageReader(streams.toClient),
    new StreamMessageWriter(streams.toServer),
  );
  client.onNotification(PublishDiagnosticsNotification.type, ({ uri: target, diagnostics }) => {
    published.set(target, diagnostics);
  });
  client.onNotification(LogMessageNotification.type, ({ message }) => {
    logged.push(message);
  });
  client.listen();
  await client.sendRequest(InitializeRequest.type, {
    processId: null,
    rootUri: null,
    workspaceFolders: null,
    capabilities: {},
    initializationOptions: { root, locale: "de" },
  });
  await client.sendNotification(InitializedNotification.type, {});
  await settled();
});

afterAll(async () => {
  client?.dispose();
  server?.dispose();
  streams.toServer.end();
  streams.toClient.end();
  if (root !== undefined) await rm(root, { recursive: true, force: true, maxRetries: 3 });
});

describe("a checkout whose read fails", () => {
  test("is served empty, and the output channel names the file once", () => {
    expect(server.files.paths()).toEqual([]);
    expect(findings()).toEqual([]);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain(BPMN);
  });

  test("stays empty while the file is unreadable, without a second line for the same failure", async () => {
    await write(SYSTEMS, 'system erp "ERP 2" {}\n');
    await fileEvents(FileChangeType.Changed, SYSTEMS);
    await fileEvents(FileChangeType.Changed, BPMN);

    expect(server.files.paths()).toEqual([]);
    expect(logged).toHaveLength(1);
  });

  test("is loaded whole by the file event after the file is fixed", async () => {
    await write(BPMN, BPMN_TEXT);
    await fileEvents(FileChangeType.Changed, BPMN);

    const { files, findings: expectedFindings } = await expected();
    expect(files.map(([path]) => path)).toEqual(
      ["c4visual.json", SYSTEMS, MORE, BPMN, NOTES].sort(),
    );
    expect(held()).toEqual(files);
    expect(expectedFindings.length).toBeGreaterThan(0);
    expect(findings()).toEqual(expectedFindings);
    expect(logged).toHaveLength(1);
  });

  test("then reads a changed file alone again", async () => {
    await write(SYSTEMS, 'system erp "ERP 3" {}\n');
    // Not reported: a whole read would take it, the read of the one reported file does not.
    await write(MORE, 'system mes "MES 2" {}\n');
    await fileEvents(FileChangeType.Changed, SYSTEMS);

    expect(server.files.text(SYSTEMS)).toBe('system erp "ERP 3" {}\n');
    expect(server.files.text(MORE)).toBe(FILES[MORE]);
    await fileEvents(FileChangeType.Changed, MORE);
    expect(held()).toEqual((await expected()).files);
    expect(findings()).toEqual((await expected()).findings);
  });

  test("a folder event's failed read is logged, keeps what was loaded and is made up for by the next file event", async () => {
    const before = held();
    await write(NEW_NOTES, 'system zettel "Zettel" {}\n');
    await write(NEW_BPMN, NOT_UTF8);
    await fileEvents(FileChangeType.Created, "departments/einkauf");

    expect(held()).toEqual(before);
    expect(logged).toHaveLength(2);
    expect(logged[1]).toContain(NEW_BPMN);

    await write(NEW_BPMN, BPMN_TEXT);
    await fileEvents(FileChangeType.Changed, NEW_BPMN);

    const { files, findings: expectedFindings } = await expected();
    expect(files.map(([path]) => path)).toContain(NEW_NOTES);
    expect(held()).toEqual(files);
    expect(findings()).toEqual(expectedFindings);
    expect(logged).toHaveLength(2);
  });
});
