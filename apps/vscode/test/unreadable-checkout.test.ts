// What the server does with files it cannot read: a file that is not valid UTF-8 (at the start, after
// a file event, after a folder event, behind an open buffer) carries an error and is shown once in a
// notification, while the rest is compiled; a checkout folder that cannot be read at all is shown,
// and the next file event reads it whole. One tiny workspace; the cases run in order.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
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
  DidChangeWatchedFilesNotification,
  DidCloseTextDocumentNotification,
  DidOpenTextDocumentNotification,
  FileChangeType,
  InitializedNotification,
  InitializeRequest,
  LogMessageNotification,
  type Diagnostic as LspDiagnostic,
  MessageType,
  type ProtocolConnection,
  PublishDiagnosticsNotification,
  RenameRequest,
  ShowMessageNotification,
  StreamMessageReader,
  StreamMessageWriter,
} from "vscode-languageserver/node";
import { type CheckoutLanguageServer, startCheckoutLanguageServer } from "../src/language-server";
import {
  renameRefusalMessage,
  unreadableFileMessage,
  unreadableFilesMessage,
} from "../src/language-texts";

const SYSTEMS = "catalog/systems.c4v";
const NOTES = "notes.c4v";
const MORE = "catalog/more.c4v";
const BPMN = "departments/vertrieb/processes/auftrag.bpmn";
const NEW_BPMN = "departments/einkauf/processes/bestellung.bpmn";
const NEW_BPMN_2 = "departments/einkauf/processes/eingang.bpmn";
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
const NOTES_NOT_UTF8 = Buffer.from('system notiz "Prüfung" {}\n', "latin1");

const uri = (path: string) => `c4visual:/${path}`;

let root: string;
let server: CheckoutLanguageServer;
let client: ProtocolConnection;
let streams: { toServer: PassThrough; toClient: PassThrough };
/** The last `publishDiagnostics` per URI. */
const published = new Map<string, readonly LspDiagnostic[]>();
/** Every line the server wrote to the output channel. */
const logged: string[] = [];
/** Every notification the server showed. */
const shown: { type: MessageType; message: string }[] = [];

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

/** The published diagnostics as `<uri> <code>`, sorted; the error of an unreadable file as `not UTF-8`. */
function findings(): string[] {
  return [...published]
    .flatMap(([target, diagnostics]) =>
      diagnostics.map(({ code }) => `${target} ${code ?? "not UTF-8"}`),
    )
    .sort();
}

/**
 * What the server should hold and publish: the files on disk that are UTF-8 as the CLI compiles
 * them, and an error at each of the `unreadable` ones.
 */
async function expected(
  unreadable: readonly string[] = [],
): Promise<{ files: [string, string][]; findings: string[] }> {
  const folder = new FolderWorkspace(root, { skipNestedWorkspaces: true });
  const { files, undecodable } = await folder.readDecodableFiles();
  expect([...undecodable.keys()]).toEqual(unreadable);
  const result = await compile(files, await folder.readDocuments(contentIdOf));
  return {
    files: [...files].sort(([a], [b]) => (a < b ? -1 : 1)),
    findings: [
      ...unreadable.map((path) => `${uri(path)} not UTF-8`),
      ...[...diagnosticsByFile(result.diagnostics)].flatMap(([path, diagnostics]) =>
        diagnostics.map(({ code }) => `${uri(path)} ${code}`),
      ),
    ].sort(),
  };
}

function held(): [string, string | undefined][] {
  return server.files
    .paths()
    .map((path): [string, string | undefined] => [path, server.files.text(path)])
    .sort(([a], [b]) => (a < b ? -1 : 1));
}

/** Starts a server on `root` with a client that records what it gets. */
async function start(): Promise<void> {
  for (const record of [logged, shown]) record.length = 0;
  published.clear();
  streams = { toServer: new PassThrough(), toClient: new PassThrough() };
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
  client.onNotification(ShowMessageNotification.type, ({ type, message }) => {
    shown.push({ type, message });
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
}

function stop(): void {
  client?.dispose();
  server?.dispose();
  streams?.toServer.end();
  streams?.toClient.end();
}

describe("a checkout with a file that is not UTF-8", () => {
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "c4visual-vscode-unreadable-"));
    for (const [path, text] of Object.entries(FILES)) await write(path, text);
    await write(BPMN, NOT_UTF8);
    await start();
  });

  afterAll(async () => {
    stop();
    if (root !== undefined) await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });

  test("compiles the other files, marks the file and shows it once", async () => {
    const { files, findings: expectedFindings } = await expected([BPMN]);
    expect(files.map(([path]) => path)).toEqual(["c4visual.json", SYSTEMS, MORE, NOTES].sort());
    expect(held()).toEqual(files);
    // The error, and a finding of the files that could be read.
    expect(expectedFindings.length).toBeGreaterThan(1);
    expect(findings()).toEqual(expectedFindings);
    const message = unreadableFileMessage("de", BPMN);
    expect(message).toContain(`„${BPMN}“ ist kein gültiges UTF-8`);
    expect(published.get(uri(BPMN))).toEqual([
      {
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
        severity: 1,
        source: "c4visual",
        message,
      },
    ]);
    expect(shown).toEqual([{ type: MessageType.Error, message }]);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain(BPMN);
  });

  test("follows the other files meanwhile, without a second notification", async () => {
    await write(SYSTEMS, 'system erp "ERP 2" {}\n');
    await fileEvents(FileChangeType.Changed, SYSTEMS, BPMN);

    expect(server.files.text(SYSTEMS)).toBe('system erp "ERP 2" {}\n');
    expect(findings()).toEqual((await expected([BPMN])).findings);
    expect(shown).toHaveLength(1);
    expect(logged).toHaveLength(1);
  });

  test("takes the file and drops its error after it is fixed", async () => {
    await write(BPMN, BPMN_TEXT);
    // Not reported: only the reported file is read again.
    await write(MORE, 'system mes "MES 2" {}\n');
    await fileEvents(FileChangeType.Changed, BPMN);

    expect(server.files.text(BPMN)).toBe(BPMN_TEXT);
    expect(server.files.text(MORE)).toBe(FILES[MORE]);
    await fileEvents(FileChangeType.Changed, MORE);
    const { files, findings: expectedFindings } = await expected();
    expect(held()).toEqual(files);
    expect(findings()).toEqual(expectedFindings);
    expect(shown).toHaveLength(1);
  });

  test("a file that is saved in another encoding later is left out, marked and shown", async () => {
    await write(NOTES, NOTES_NOT_UTF8);
    await fileEvents(FileChangeType.Changed, NOTES);

    const { files, findings: expectedFindings } = await expected([NOTES]);
    expect(held()).toEqual(files);
    expect(findings()).toEqual(expectedFindings);
    expect(shown).toHaveLength(2);
    expect(shown[1]?.message).toBe(unreadableFileMessage("de", NOTES));
  });

  test("an open buffer's text is compiled, and the error stays until the file is saved as UTF-8", async () => {
    const text = 'system notiz "Prüfung" {}\n';
    await client.sendNotification(DidOpenTextDocumentNotification.type, {
      textDocument: { uri: uri(NOTES), languageId: "c4visual", version: 1, text },
    });
    await settled();
    const outsideLayout = `${uri(NOTES)} C4V-FILE-006`;
    expect(server.files.text(NOTES)).toBe(text);
    expect(findings()).toEqual(expect.arrayContaining([`${uri(NOTES)} not UTF-8`, outsideLayout]));

    await write(NOTES, text);
    await fileEvents(FileChangeType.Changed, NOTES);
    expect(findings()).toEqual((await expected()).findings);
    expect(findings()).toContain(outsideLayout);

    await client.sendNotification(DidCloseTextDocumentNotification.type, {
      textDocument: { uri: uri(NOTES) },
    });
    await settled();
    expect(held()).toEqual((await expected()).files);
    expect(shown).toHaveLength(2);
  });

  test("a folder event takes the folder's other files and shows its unreadable ones together", async () => {
    await write(NEW_NOTES, 'system zettel "Zettel" {}\n');
    await write(NEW_BPMN, NOT_UTF8);
    await write(NEW_BPMN_2, NOT_UTF8);
    await fileEvents(FileChangeType.Created, "departments/einkauf");

    const { files, findings: expectedFindings } = await expected([NEW_BPMN, NEW_BPMN_2]);
    expect(files.map(([path]) => path)).toContain(NEW_NOTES);
    expect(held()).toEqual(files);
    expect(findings()).toEqual(expectedFindings);
    expect(shown.slice(2).map(({ message }) => message)).toEqual([
      unreadableFilesMessage("de", [NEW_BPMN, NEW_BPMN_2]),
    ]);
  });

  test("a deleted file takes its error with it", async () => {
    for (const path of [NEW_BPMN, NEW_BPMN_2]) await rm(onDisk(path));
    await fileEvents(FileChangeType.Deleted, NEW_BPMN, NEW_BPMN_2);

    expect(findings()).toEqual((await expected()).findings);
    expect(shown).toHaveLength(3);
  });

  test("a folder that brings only an unreadable file gets its error too", async () => {
    await write(NEW_BPMN, NOT_UTF8);
    await fileEvents(FileChangeType.Created, "departments/einkauf/processes");

    expect(findings()).toEqual((await expected([NEW_BPMN])).findings);
    expect(shown).toHaveLength(4);
  });
});

describe("several files that become unreadable", () => {
  const DEPARTMENTS = ["einkauf", "lager", "vertrieb"];
  const paths = DEPARTMENTS.map((id) => `departments/${id}/${id}.c4v`);
  const text = (id: string) => `department ${id} "${id} für ERP" {\n  uses erp\n}\n`;
  const rename = () =>
    client
      .sendRequest(RenameRequest.type, {
        textDocument: { uri: uri(SYSTEMS) },
        position: { line: 0, character: "system ".length },
        newName: "sap",
      })
      .then(
        (edit) => Object.keys(edit?.changes ?? {}).sort(),
        ({ message }: Error) => message,
      );

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "c4visual-vscode-several-"));
    for (const [path, content] of Object.entries(FILES)) await write(path, content);
    for (const id of DEPARTMENTS) await write(`departments/${id}/${id}.c4v`, text(id));
    await start();
  });

  afterAll(async () => {
    stop();
    if (root !== undefined) await rm(root, { recursive: true, force: true, maxRetries: 3 });
  });

  test("by one event are shown in one notification, also behind open buffers", async () => {
    expect(await rename()).toEqual([SYSTEMS, ...paths].map(uri).sort());
    for (const [index, id] of DEPARTMENTS.entries()) {
      await write(paths[index] as string, Buffer.from(text(id), "latin1"));
      if (index === 0) continue;
      await client.sendNotification(DidOpenTextDocumentNotification.type, {
        textDocument: {
          uri: uri(paths[index] as string),
          languageId: "c4visual",
          version: 1,
          text: text(id),
        },
      });
    }
    await fileEvents(FileChangeType.Changed, ...paths);

    expect(shown.map(({ message }) => message)).toEqual([unreadableFilesMessage("de", paths)]);
    expect(findings().filter((finding) => finding.endsWith("not UTF-8"))).toEqual(
      paths.map((path) => `${uri(path)} not UTF-8`),
    );
  });

  test("refuse a rename that would miss their references, and say which file", async () => {
    expect(await rename()).toBe(
      renameRefusalMessage("de", {
        reason: "file_unreadable",
        params: { file: paths[0] as string },
      }),
    );
  });

  test("lose their errors with their deleted folder", async () => {
    for (const path of paths) {
      await client.sendNotification(DidCloseTextDocumentNotification.type, {
        textDocument: { uri: uri(path) },
      });
    }
    await settled();
    expect(server.files.paths().filter((path) => path.startsWith("departments/"))).toEqual([]);
    await rm(onDisk("departments"), { recursive: true });
    await fileEvents(FileChangeType.Deleted, "departments");

    expect(findings()).toEqual((await expected()).findings);
    expect(await rename()).toEqual([uri(SYSTEMS)]);
    expect(shown).toHaveLength(1);
  });
});

test("an empty checkout that gets a folder with only an unreadable file shows its error", async () => {
  root = await mkdtemp(join(tmpdir(), "c4visual-vscode-empty-"));
  try {
    await start();
    await write(NEW_BPMN, NOT_UTF8);
    await fileEvents(FileChangeType.Created, "departments");
    expect(server.files.paths()).toEqual([]);
    expect(findings()).toContain(`${uri(NEW_BPMN)} not UTF-8`);
    expect(shown).toHaveLength(1);
  } finally {
    stop();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
});

describe("a checkout folder that cannot be read", () => {
  beforeAll(async () => {
    root = join(await mkdtemp(join(tmpdir(), "c4visual-vscode-missing-")), "checkout");
    await start();
  });

  afterAll(async () => {
    stop();
    if (root !== undefined) {
      await rm(join(root, ".."), { recursive: true, force: true, maxRetries: 3 });
    }
  });

  test("is served empty and shown once", async () => {
    await fileEvents(FileChangeType.Changed, SYSTEMS);

    expect(server.files.paths()).toEqual([]);
    expect(findings()).toEqual([]);
    expect(logged).toHaveLength(1);
    expect(shown).toHaveLength(1);
    expect(shown[0]?.type).toBe(MessageType.Error);
    expect(shown[0]?.message).toContain(`kann den Ordner „${root}“ nicht lesen`);
  });

  test("is read whole by the next file event once it can be read", async () => {
    for (const [path, text] of Object.entries(FILES)) await write(path, text);
    await fileEvents(FileChangeType.Changed, SYSTEMS);

    const { files, findings: expectedFindings } = await expected();
    expect(files).toHaveLength(Object.keys(FILES).length);
    expect(held()).toEqual(files);
    expect(expectedFindings.length).toBeGreaterThan(0);
    expect(findings()).toEqual(expectedFindings);
    expect(shown).toHaveLength(1);
  });
});

test("the notification about many files names the first three and says how many there are", () => {
  const paths = ["a.c4v", "b.c4v", "c.c4v", "d.c4v"];
  expect(unreadableFilesMessage("en", paths)).toMatch(
    /^4 files are not valid UTF-8, .*: a\.c4v, b\.c4v, c\.c4v, …\. /,
  );
  expect(unreadableFilesMessage("de", paths.slice(0, 2))).toMatch(
    /^2 Dateien sind kein gültiges UTF-8, .*: a\.c4v, b\.c4v\. /,
  );
});

test("the messages say to reopen the file with its encoding before saving it as UTF-8", () => {
  for (const paths of [["a.c4v"], ["a.c4v", "b.c4v"]]) {
    expect(unreadableFilesMessage("en", paths)).toMatch(
      /not save .*�.*“Reopen with Encoding”.*“Save with Encoding” and UTF-8/,
    );
    expect(unreadableFilesMessage("de", paths)).toMatch(
      /nicht, solange sie � .*„Mit Codierung erneut öffnen“.*„Mit Codierung speichern“ und UTF-8/,
    );
  }
});
