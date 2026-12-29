// The texts of documents (`.md`, ADR-0049) of a checkout: the language server hands their list with
// the content ids to every compile and follows them on disk, and one that cannot be read stops
// nothing else. The engine's compiler is the real one, wrapped to see its results: no finding, view
// or preview shows a content id yet. Two tiny checkouts, one inside the other, each with its server;
// each case finds the files as they were at the start.
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { type CompileResult, compile } from "@c4visual/engine";
import { contentIdOf, MAX_DOCUMENT_BYTES, type ModelDocument } from "@c4visual/model";
import { FolderWorkspace } from "@c4visual/workspace";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import {
  createConnection,
  createProtocolConnection,
  DidChangeWatchedFilesNotification,
  FileChangeType,
  InitializedNotification,
  InitializeRequest,
  LogMessageNotification,
  MessageType,
  type ProtocolConnection,
  ShowMessageNotification,
  StreamMessageReader,
  StreamMessageWriter,
} from "vscode-languageserver/node";
import { type CheckoutLanguageServer, startCheckoutLanguageServer } from "../src/language-server";

/** The results of every compiler, in the order the servers were started. */
const compilers = vi.hoisted(() => [] as unknown[][]);

vi.mock("@c4visual/engine", async (importOriginal) => {
  const engine = await importOriginal<typeof import("@c4visual/engine")>();
  return {
    ...engine,
    createCompiler(options?: Parameters<typeof engine.createCompiler>[0]) {
      const compiler = engine.createCompiler(options);
      const results: unknown[] = [];
      compilers.push(results);
      const record = (result: CompileResult) => {
        results.push(result);
        return result;
      };
      return {
        session: compiler.session,
        load: (...args: Parameters<typeof compiler.load>) => compiler.load(...args).then(record),
        update: (...args: Parameters<typeof compiler.update>) =>
          compiler.update(...args).then(record),
        files: () => compiler.files(),
      };
    },
  };
});

const CONFIG = '{ "dslVersion": "0", "defaultLocale": "de" }\n';
const LOGISTIK = "departments/logistik/logistik.c4v";
const ANNEHMEN = "departments/logistik/anleitungen/annehmen.md";
const PRUEFEN = "departments/logistik/anleitungen/pruefen.md";
const STOERUNG = "catalog/stoerung.md";

const document = (id: string, file: string) =>
  `  document ${id} "${id}" { kind work_instruction file "${file}" }\n`;

const FILES: Record<string, string> = {
  "c4visual.json": CONFIG,
  "catalog/systems.c4v": `system erp "ERP" {}\n${document("stoerung", "stoerung.md")}`,
  [LOGISTIK]: `department logistik "Logistik" {\n${document("annehmen", "anleitungen/annehmen.md")}${document("pruefen", "anleitungen/pruefen.md")}}\n`,
  // Windows line endings and a byte order mark: the content id is that of the stored text.
  [ANNEHMEN]: "\ufeff# Annehmen\r\n\r\nPrüfen.\r\n",
  [PRUEFEN]: "# Prüfen\n",
  [STOERUNG]: "# Störung\n",
  // Below neither folder: no document.
  "README.md": "# Firma\n",
  "catalog/inner/c4visual.json": CONFIG,
  "catalog/inner/catalog/systems.c4v": `system mes "MES" {}\n${document("stoerung", "stoerung.md")}`,
  "catalog/inner/catalog/stoerung.md": "# Innen\n",
};

interface RunningServer {
  readonly folder: string;
  readonly server: CheckoutLanguageServer;
  readonly client: ProtocolConnection;
  readonly streams: { readonly toServer: PassThrough; readonly toClient: PassThrough };
  readonly results: readonly CompileResult[];
  /** Every message the server logged or showed as an error. */
  readonly errors: string[];
  /** Every warning in the output channel. */
  readonly warnings: string[];
}

let dir: string;
let outer: RunningServer;
let inner: RunningServer;
/** What the outer server compiled first, before any event. */
let firstCompile: CompileResult | undefined;

const onDisk = (path: string) => join(dir, ...path.split("/"));

async function write(path: string, data: string | Buffer): Promise<void> {
  await mkdir(join(onDisk(path), ".."), { recursive: true });
  await writeFile(onDisk(path), data);
}

async function start(folder: string): Promise<RunningServer> {
  const streams = { toServer: new PassThrough(), toClient: new PassThrough() };
  const server = startCheckoutLanguageServer(
    createConnection(
      new StreamMessageReader(streams.toServer),
      new StreamMessageWriter(streams.toClient),
    ),
    { debounceMs: 5 },
  );
  const results = compilers.at(-1) as CompileResult[];
  const client = createProtocolConnection(
    new StreamMessageReader(streams.toClient),
    new StreamMessageWriter(streams.toServer),
  );
  const errors: string[] = [];
  const warnings: string[] = [];
  client.onNotification(LogMessageNotification.type, ({ type, message }) => {
    (type === MessageType.Error ? errors : warnings).push(message);
  });
  client.onNotification(ShowMessageNotification.type, ({ message }) => {
    errors.push(message);
  });
  client.listen();
  await client.sendRequest(InitializeRequest.type, {
    processId: null,
    rootUri: null,
    workspaceFolders: null,
    capabilities: {},
    initializationOptions: { root: folder, locale: "de" },
  });
  await client.sendNotification(InitializedNotification.type, {});
  const running = { folder, server, client, streams, results, errors, warnings };
  await settled(running);
  return running;
}

function stop({ client, server, streams }: RunningServer): void {
  client.dispose();
  server.dispose();
  streams.toServer.end();
  streams.toClient.end();
}

async function settled({ client, server }: RunningServer): Promise<void> {
  const roundTrip = () => client.sendRequest("c4visual/test/ping").catch(() => undefined);
  await roundTrip();
  await server.idle();
  await roundTrip();
}

/** Watched-files events of the outer checkout, then everything they cause. */
async function fileEvents(...changes: [type: FileChangeType, path: string][]): Promise<void> {
  await outer.client.sendNotification(DidChangeWatchedFilesNotification.type, {
    changes: changes.map(([type, path]) => ({ uri: `c4visual:/${path}`, type })),
  });
  await settled(outer);
}

/** The content id of each declared document in the server's newest compile. */
const contents = ({ results }: RunningServer) => contentsOf(results.at(-1));

function contentsOf(result: CompileResult | undefined): Record<string, string | undefined> {
  return Object.fromEntries(
    Object.entries(result?.model.elements ?? {})
      .filter((entry): entry is [string, ModelDocument] => entry[1].kind === "document")
      .map(([key, element]) => [key, element.content]),
  );
}

/** The newest compile is the one of the checkout as it is on disk, the documents included. */
async function expectAsOnDisk(running: RunningServer): Promise<void> {
  const folder = new FolderWorkspace(running.folder, { skipNestedWorkspaces: true });
  const onDiskNow = await compile(
    await folder.readFiles(),
    await folder.readDocuments(contentIdOf),
  );
  expect(running.results.at(-1)).toEqual(onDiskNow);
}

const ANNEHMEN_ID = contentIdOf("# Annehmen\n\nPrüfen.\n");
const PRUEFEN_ID = contentIdOf("# Prüfen\n");
const STOERUNG_ID = contentIdOf("# Störung\n");
const ALL = {
  "document:logistik.annehmen": ANNEHMEN_ID,
  "document:logistik.pruefen": PRUEFEN_ID,
  "document:stoerung": STOERUNG_ID,
};

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "c4visual-vscode-documents-"));
  for (const [path, text] of Object.entries(FILES)) await write(path, text);
  outer = await start(dir);
  firstCompile = outer.results[0];
  inner = await start(onDisk("catalog/inner"));
});

/** The files of the outer checkout as they were, and the server has seen them. */
beforeEach(async () => {
  await rm(onDisk("departments"), { recursive: true, force: true });
  for (const text of ["stoerung.md", "Stoerung.md"])
    await rm(onDisk(`catalog/${text}`), { force: true });
  const own = Object.keys(FILES).filter((path) => !path.startsWith("catalog/inner/"));
  for (const path of own) await write(path, FILES[path] as string);
  await fileEvents(
    [FileChangeType.Changed, "departments"],
    [FileChangeType.Deleted, "catalog/Stoerung.md"],
    ...own.map((path): [FileChangeType, string] => [FileChangeType.Changed, path]),
  );
  outer.errors.length = 0;
  outer.warnings.length = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  for (const running of [outer, inner]) if (running !== undefined) stop(running);
  if (dir !== undefined) await rm(dir, { recursive: true, force: true, maxRetries: 3 });
});

describe("the texts of documents", () => {
  test("reach the first compile with their content ids, each checkout's its own", async () => {
    expect(contentsOf(firstCompile)).toEqual(ALL);
    expect(contents(outer)).toEqual(ALL);
    expect(contents(inner)).toEqual({ "document:stoerung": contentIdOf("# Innen\n") });
    expect(outer.results.at(-1)?.stats.files.document).toBe(3);
    await expectAsOnDisk(outer);
    await expectAsOnDisk(inner);
    // Never among the files Langium may read.
    expect(outer.server.files.paths().filter((path) => path.endsWith(".md"))).toEqual([]);
  });

  test("a saved text gets its new id, and stays with a change of another file", async () => {
    await write(PRUEFEN, "# Prüfen 2\n");
    await fileEvents([FileChangeType.Changed, PRUEFEN]);
    const changed = { ...ALL, "document:logistik.pruefen": contentIdOf("# Prüfen 2\n") };
    expect(contents(outer)).toEqual(changed);

    await write("catalog/systems.c4v", `${FILES["catalog/systems.c4v"]}system mes "MES" {}\n`);
    await fileEvents([FileChangeType.Changed, "catalog/systems.c4v"]);
    expect(contents(outer)).toEqual(changed);
    await expectAsOnDisk(outer);
  });

  test("an event without a change compiles nothing", async () => {
    const before = outer.results.length;
    // The same stored text, other bytes on disk.
    await write(PRUEFEN, "# Prüfen\r\n");
    await fileEvents([FileChangeType.Changed, PRUEFEN], [FileChangeType.Changed, ANNEHMEN]);
    await fileEvents([FileChangeType.Created, STOERUNG]);
    await fileEvents([FileChangeType.Created, "README.md"]);
    expect(outer.results).toHaveLength(before);
  });

  test("a deleted text leaves the list, a created one comes back", async () => {
    await rm(onDisk(STOERUNG));
    await fileEvents([FileChangeType.Deleted, STOERUNG]);
    expect(contents(outer)["document:stoerung"]).toBeUndefined();
    await expectAsOnDisk(outer);

    await write(STOERUNG, "# Störung\n");
    await fileEvents([FileChangeType.Created, STOERUNG]);
    expect(contents(outer)["document:stoerung"]).toBe(STOERUNG_ID);
  });

  // On Windows and macOS the file is still found by its old name.
  test("a file renamed in its letter case only is listed once", async () => {
    const upper = "catalog/Stoerung.md";
    await rename(onDisk(STOERUNG), onDisk(upper));
    await fileEvents([FileChangeType.Deleted, STOERUNG], [FileChangeType.Created, upper]);
    expect(outer.results.at(-1)?.stats.files.document).toBe(3);
    await expectAsOnDisk(outer);

    await rename(onDisk(upper), onDisk(STOERUNG));
    await fileEvents([FileChangeType.Deleted, upper], [FileChangeType.Created, STOERUNG]);
    expect(contents(outer)["document:stoerung"]).toBe(STOERUNG_ID);
    await expectAsOnDisk(outer);
  });

  test("a folder with nothing but texts is followed when it moves and when it is deleted", async () => {
    const folder = "departments/logistik/anleitungen";
    const moved = "departments/logistik/alt";
    await rename(onDisk(folder), onDisk(moved));
    await fileEvents([FileChangeType.Deleted, folder], [FileChangeType.Created, moved]);
    expect(outer.results.at(-1)?.stats.files.document).toBe(3);
    expect(contents(outer)).toEqual({ "document:stoerung": STOERUNG_ID });
    await expectAsOnDisk(outer);

    await rm(onDisk(moved), { recursive: true });
    await fileEvents([FileChangeType.Deleted, moved]);
    expect(outer.results.at(-1)?.stats.files.document).toBe(1);
    await expectAsOnDisk(outer);

    for (const path of [ANNEHMEN, PRUEFEN]) await write(path, FILES[path] as string);
    await fileEvents([FileChangeType.Created, folder]);
    expect(contents(outer)).toEqual(ALL);
  });

  test("one that is not UTF-8 or too large has no id, and is no error of the server's", async () => {
    await write(ANNEHMEN, Buffer.from("Prüfen", "latin1"));
    await write(STOERUNG, "a".repeat(MAX_DOCUMENT_BYTES + 1));
    await fileEvents([FileChangeType.Changed, ANNEHMEN], [FileChangeType.Changed, STOERUNG]);
    expect(contents(outer)).toEqual({ "document:logistik.pruefen": PRUEFEN_ID });
    expect(outer.results.at(-1)?.stats.files.document).toBe(3);
    await expectAsOnDisk(outer);
    expect([...outer.errors, ...outer.warnings]).toEqual([]);

    for (const path of [ANNEHMEN, STOERUNG]) await write(path, FILES[path] as string);
    await fileEvents([FileChangeType.Changed, ANNEHMEN], [FileChangeType.Changed, STOERUNG]);
    expect(contents(outer)).toEqual(ALL);
  });
});

describe("a text that cannot be read at all", () => {
  /** Reading `path` fails as for a file another program has locked; the list marks it unreadable. */
  function lock(path: string): void {
    const locked = () => new Error(`EBUSY: resource busy or locked: ${path}`);
    const { readDocument, readDocuments } = FolderWorkspace.prototype;
    vi.spyOn(FolderWorkspace.prototype, "readDocuments").mockImplementation(async function (
      this: FolderWorkspace,
      contentId,
    ) {
      const read = await readDocuments.call(this, contentId);
      return read.map((file) =>
        file.path === path ? { path, id: null, unreadable: "encoding" } : file,
      );
    });
    vi.spyOn(FolderWorkspace.prototype, "readDocument").mockImplementation(async function (
      this: FolderWorkspace,
      wanted,
      contentId,
    ) {
      if (wanted === path) throw locked();
      return readDocument.call(this, wanted, contentId);
    });
  }

  test("keeps its last id, while the files and the other texts are read", async () => {
    lock(PRUEFEN);
    await write(ANNEHMEN, "# Neu\n");
    await write("departments/logistik/mehr.c4v", 'department logistik { role lager "Lager" {} }\n');
    await fileEvents(
      [FileChangeType.Changed, PRUEFEN],
      [FileChangeType.Changed, ANNEHMEN],
      [FileChangeType.Created, "departments/logistik/mehr.c4v"],
    );

    expect(contents(outer)).toEqual({
      ...ALL,
      "document:logistik.annehmen": contentIdOf("# Neu\n"),
    });
    expect(outer.server.files.paths()).toContain("departments/logistik/mehr.c4v");
    expect(outer.errors).toEqual([]);
    expect(outer.warnings.at(-1)).toContain(PRUEFEN);
  });

  test("at the start is unreadable alone, and read once it changes", async () => {
    lock(PRUEFEN);
    stop(outer);
    outer = await start(dir);
    expect(outer.server.files.paths()).toContain(LOGISTIK);
    const { "document:logistik.pruefen": _, ...others } = ALL;
    expect(contents(outer)).toEqual(others);
    expect(outer.errors).toEqual([]);

    vi.restoreAllMocks();
    await fileEvents([FileChangeType.Changed, PRUEFEN]);
    expect(contents(outer)["document:logistik.pruefen"]).toBe(PRUEFEN_ID);
    await expectAsOnDisk(outer);
  });

  test("not even the list: the checkout is served as before", async () => {
    const more = "departments/logistik/mehr.c4v";
    await write(more, 'department logistik { role lager "Lager" {} }\n');
    await fileEvents([FileChangeType.Created, more]);
    expect(outer.server.files.paths()).toContain(more);
    vi.spyOn(FolderWorkspace.prototype, "readDocuments").mockRejectedValue(new Error("EACCES"));
    const before = contents(outer);
    expect(before).toEqual(ALL);
    await rm(onDisk(more));
    await fileEvents([FileChangeType.Changed, "departments"]);
    expect(outer.server.files.paths()).not.toContain("departments/logistik/mehr.c4v");
    expect(contents(outer)).toEqual(before);
    expect(outer.errors).toEqual([]);
  });
});
