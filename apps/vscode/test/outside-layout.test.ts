// A `.c4v` file outside the layout (C4V-FILE-006, spec §3) is ignored whatever brings it to the
// server: a file event for it alone, an open buffer, a new file, a move into the layout and back.
// After every step the server publishes what the CLI's compile of the checkout on disk reports
// (#356). One tiny workspace, one server.
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { diagnosticsByFile } from "@c4visual/dsl/lsp";
import { compile } from "@c4visual/engine";
import { contentIdOf } from "@c4visual/model";
import { FolderWorkspace } from "@c4visual/workspace";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  createConnection,
  createProtocolConnection,
  DefinitionRequest,
  DidChangeTextDocumentNotification,
  DidChangeWatchedFilesNotification,
  DidCloseTextDocumentNotification,
  DidOpenTextDocumentNotification,
  FileChangeType,
  InitializedNotification,
  InitializeRequest,
  type Diagnostic as LspDiagnostic,
  type ProtocolConnection,
  PublishDiagnosticsNotification,
  StreamMessageReader,
  StreamMessageWriter,
} from "vscode-languageserver/node";
import { type CheckoutLanguageServer, startCheckoutLanguageServer } from "../src/language-server";

const SYSTEMS = "catalog/systems.c4v";
const NOTES = "notes.c4v";
const DRAFT = "drafts/draft.c4v";
const MOVED = "catalog/notes.c4v";

/** A system without an owner (C4V-SYS-001) that nothing uses (C4V-SYS-002), were it compiled. */
const NOTES_TEXT = 'system notiz "Notiz" {}\n';

const FILES: Record<string, string> = {
  "c4visual.json": '{ "dslVersion": "0", "defaultLocale": "de" }\n',
  // `notiz` is declared outside the layout only: C4V-REF-001.
  [SYSTEMS]: 'system erp "ERP" {}\ninterface erp_notiz erp -> notiz "Notizen" {}\n',
  [NOTES]: NOTES_TEXT,
};

const uri = (path: string) => `c4visual:/${path}`;

let root: string;
let server: CheckoutLanguageServer;
let client: ProtocolConnection;
const streams = { toServer: new PassThrough(), toClient: new PassThrough() };
/** The last `publishDiagnostics` per URI. */
const published = new Map<string, readonly LspDiagnostic[]>();

const onDisk = (path: string) => join(root, ...path.split("/"));

async function write(path: string, text: string): Promise<void> {
  await mkdir(join(onDisk(path), ".."), { recursive: true });
  await writeFile(onDisk(path), text);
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

/** The published findings as `<uri> <code> <line>`, sorted. */
function findings(): string[] {
  return [...published]
    .flatMap(([target, diagnostics]) =>
      diagnostics.map(({ code, range }) => `${target} ${code} ${range.start.line}`),
    )
    .sort();
}

/** What the server should publish: the checkout on disk (with `buffers`) as the CLI compiles it. */
async function expected(buffers: Record<string, string> = {}): Promise<string[]> {
  const folder = new FolderWorkspace(root);
  const files = new Map(await folder.readFiles());
  for (const [path, text] of Object.entries(buffers)) files.set(path, text);
  const result = await compile(files, await folder.readDocuments(contentIdOf));
  return [...diagnosticsByFile(result.diagnostics)]
    .flatMap(([path, diagnostics]) =>
      diagnostics.map(({ code, source }) => `${uri(path)} ${code} ${source?.range.start.line}`),
    )
    .sort();
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "c4visual-vscode-outside-"));
  for (const [path, text] of Object.entries(FILES)) await write(path, text);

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

describe("a .c4v file outside the layout", () => {
  test("is C4V-FILE-006 after the first read, and its declarations are unknown", async () => {
    const codes = findings().map((finding) => finding.split(" ")[1]);
    expect(codes).toContain("C4V-FILE-006");
    expect(codes).toContain("C4V-REF-001");
    expect(codes.filter((code) => code === "C4V-SYS-001")).toHaveLength(1);
    expect(findings()).toEqual(await expected());
  });

  test("stays ignored after a file event for it alone", async () => {
    await write(NOTES, `${NOTES_TEXT}system zettel "Zettel" {}\n`);
    await fileEvents(FileChangeType.Changed, NOTES);

    expect(findings()).toEqual(await expected());
  });

  test("stays ignored while a buffer holds it, edited and closed", async () => {
    const text = `${NOTES_TEXT}system merker "Merker" {}\n`;
    await client.sendNotification(DidOpenTextDocumentNotification.type, {
      textDocument: { uri: uri(NOTES), languageId: "c4visual", version: 1, text },
    });
    await settled();
    expect(findings()).toEqual(await expected({ [NOTES]: text }));

    const edited = `${text}system block "Block" {}\n`;
    await client.sendNotification(DidChangeTextDocumentNotification.type, {
      textDocument: { uri: uri(NOTES), version: 2 },
      contentChanges: [{ text: edited }],
    });
    await settled();
    expect(findings()).toEqual(await expected({ [NOTES]: edited }));

    // A reference in the layout does not reach a declaration outside it.
    const definition = await client.sendRequest(DefinitionRequest.type, {
      textDocument: { uri: uri(SYSTEMS) },
      position: { line: 1, character: 29 },
    });
    expect(definition ?? []).toEqual([]);

    await client.sendNotification(DidCloseTextDocumentNotification.type, {
      textDocument: { uri: uri(NOTES) },
    });
    await settled();
    expect(findings()).toEqual(await expected());
  });

  test("a new one is ignored, and so is its change", async () => {
    await write(DRAFT, 'system entwurf "Entwurf" {}\n');
    await fileEvents(FileChangeType.Created, DRAFT);
    expect(findings()).toEqual(await expected());

    await write(DRAFT, 'system entwurf "Entwurf 2" {}\n');
    await fileEvents(FileChangeType.Changed, DRAFT);
    expect(findings()).toEqual(await expected());
  });

  test("a deleted one takes its C4V-FILE-006 with it", async () => {
    await rm(onDisk(DRAFT));
    await fileEvents(FileChangeType.Deleted, DRAFT);

    expect(findings()).toEqual(await expected());
    expect(findings().filter((finding) => finding.includes(DRAFT))).toEqual([]);
  });

  test("moved into the layout it is compiled, and moved back it is ignored again", async () => {
    await rename(onDisk(NOTES), onDisk(MOVED));
    await fileEvents(FileChangeType.Deleted, NOTES);
    await fileEvents(FileChangeType.Created, MOVED);
    const inLayout = findings();
    expect(inLayout).toEqual(await expected());
    expect(inLayout.map((finding) => finding.split(" ")[1])).not.toContain("C4V-REF-001");
    expect(inLayout.filter((finding) => finding.startsWith(`${uri(MOVED)} C4V-SYS-`))).not.toEqual(
      [],
    );

    await rename(onDisk(MOVED), onDisk(NOTES));
    await fileEvents(FileChangeType.Deleted, MOVED);
    await fileEvents(FileChangeType.Created, NOTES);
    expect(findings()).toEqual(await expected());
  });
});
