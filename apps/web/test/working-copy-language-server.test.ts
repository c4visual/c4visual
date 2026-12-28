// The language server of the working-copy worker (editor-language-worker), driven over an
// in-memory connection (Node streams instead of the worker's message channel): it runs on the
// compiler's session, publishes the engine's findings with the page's messages and a
// `c4v/compiled` equal to compile() after every build, clears a fixed typo's marker, and turns a
// deleted file's references into C4V-REF-001. One server per file: a compile of the example is
// the expensive step, so the cases share it and run in order.
import { PassThrough } from "node:stream";
import type { Audience } from "@c4visual/api-contract";
import { diagnosticTexts } from "@c4visual/diagnostic-text";
import { diagnosticsByFile } from "@c4visual/dsl/lsp";
import { type CompileResult, compile } from "@c4visual/engine";
import type { Locale } from "@c4visual/i18n";
import type { FileSet } from "@c4visual/model";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  CompletionRequest,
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
  type Location,
  type LocationLink,
  type Diagnostic as LspDiagnostic,
  type Position,
  type ProtocolConnection,
  PublishDiagnosticsNotification,
  StreamMessageReader,
  StreamMessageWriter,
} from "vscode-languageserver/node";
import { diagnosticLabels, diagnosticMessage } from "../src/features/diagnostics/render";
import { WorkingCopyFileSystem } from "../src/features/working-copy/worker/file-system";
import { jsonRpcPort } from "../src/features/working-copy/worker/json-rpc-port";
import {
  startWorkingCopyLanguageServer,
  type WorkingCopyLanguageServer,
} from "../src/features/working-copy/worker/language-server";
import {
  COMPILED_NOTIFICATION,
  type CompiledParams,
  isJsonRpcMessage,
  type RenderSettings,
  type WorkingCopyResponse,
} from "../src/features/working-copy/worker/protocol";
import { compiledExample, EXAMPLE_DOCUMENT_LIST, EXAMPLE_FILES } from "./example";

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const SYSTEMS = "catalog/systems.c4v";
const AUDIENCE: Audience = "expert";

function uri(path: string): string {
  return `c4visual:/${path}`;
}

function settings(locale: Locale): RenderSettings {
  return { texts: diagnosticTexts(locale), audience: AUDIENCE };
}

/** What the client received, in order. */
interface Received {
  readonly compiled: CompiledParams[];
  /** The last `publishDiagnostics` per URI. */
  readonly published: Map<string, readonly LspDiagnostic[]>;
  /** Every `publishDiagnostics`, in order. */
  readonly publishes: string[];
}

let server: WorkingCopyLanguageServer;
let client: ProtocolConnection;
const answers: WorkingCopyResponse[] = [];
const received: Received = { compiled: [], published: new Map(), publishes: [] };
const waiting = new Set<() => void>();

/** Resolves on the next `c4v/compiled` after the call. */
function nextCompiled(): Promise<CompiledParams> {
  const seen = received.compiled.length;
  return new Promise((resolve) => {
    const check = () => {
      const next = received.compiled[seen];
      if (next === undefined) return;
      waiting.delete(check);
      resolve(next);
    };
    waiting.add(check);
  });
}

/** The working copy as compile() sees it: the files with the change applied. */
function compileWith(change: { upsert?: [string, string][]; delete?: string[] }) {
  const files = new Map(EXAMPLE_FILES);
  for (const path of change.delete ?? []) files.delete(path);
  for (const [path, content] of change.upsert ?? []) files.set(path, content);
  return compile(files, EXAMPLE_DOCUMENT_LIST);
}

/** The page's renderer, per finding of `result`. */
function pageMessages(result: CompileResult, locale: Locale): string[] {
  const labels = diagnosticLabels(result.model, AUDIENCE);
  return result.diagnostics.map((diagnostic) => diagnosticMessage(locale, diagnostic, labels));
}

/** What the server should have published per URI for `result`, files without findings left out. */
function expectedPublished(result: CompileResult, locale: Locale) {
  const messages = new Map(
    result.diagnostics.map((diagnostic, index) => [
      diagnostic,
      pageMessages(result, locale)[index],
    ]),
  );
  return new Map(
    [...diagnosticsByFile(result.diagnostics)].map(([file, diagnostics]) => [
      uri(file),
      diagnostics.map((diagnostic) => ({
        code: diagnostic.code,
        message: messages.get(diagnostic),
        data:
          diagnostic.target === undefined
            ? { params: diagnostic.params }
            : { params: diagnostic.params, target: diagnostic.target },
        range: diagnostic.source?.range,
      })),
    ]),
  );
}

/** The published diagnostics in the fields of `expectedPublished`, files with findings only. */
function publishedNow() {
  return new Map(
    [...received.published]
      .filter(([, diagnostics]) => diagnostics.length > 0)
      .map(([target, diagnostics]) => [
        target,
        diagnostics.map(({ code, message, data, range }) => ({ code, message, data, range })),
      ]),
  );
}

/** JSON over the stream drops `undefined` fields; `toEqual` ignores them as well. */
function sameResult(actual: CompileResult, expected: CompileResult): void {
  expect(actual).toEqual(JSON.parse(JSON.stringify(expected)));
}

/** Waits until the server published something for `target` that `accept` takes. */
function publishedFor(
  target: string,
  accept: (diagnostics: readonly LspDiagnostic[]) => boolean,
): Promise<readonly LspDiagnostic[]> {
  return new Promise((resolve) => {
    const check = () => {
      const diagnostics = received.published.get(target);
      if (diagnostics === undefined || !accept(diagnostics)) return;
      waiting.delete(check);
      resolve(diagnostics);
    };
    waiting.add(check);
    check();
  });
}

function positionOf(text: string, needle: string, offset = 0): Position {
  const index = text.indexOf(needle) + offset;
  const before = text.slice(0, index).split("\n");
  return { line: before.length - 1, character: before.at(-1)?.length ?? 0 };
}

beforeAll(async () => {
  const toServer = new PassThrough();
  const toClient = new PassThrough();
  server = startWorkingCopyLanguageServer(
    createConnection(new StreamMessageReader(toServer), new StreamMessageWriter(toClient)),
    (response) => answers.push(response),
    { debounceMs: 5 },
  );
  client = createProtocolConnection(
    new StreamMessageReader(toClient),
    new StreamMessageWriter(toServer),
  );
  client.onNotification(COMPILED_NOTIFICATION, (params: CompiledParams) => {
    received.compiled.push(params);
    for (const check of [...waiting]) check();
  });
  client.onNotification(PublishDiagnosticsNotification.type, ({ uri: target, diagnostics }) => {
    received.published.set(target, diagnostics);
    received.publishes.push(target);
    for (const check of [...waiting]) check();
  });
  client.listen();

  // The page loads the working copy before a language client connects: the working-copy answer
  // comes, the language server stays silent until the client is initialized.
  server.handle({
    type: "load",
    version: 1,
    files: EXAMPLE_FILES,
    documents: EXAMPLE_DOCUMENT_LIST,
    render: settings("de"),
  });
  await server.handler.idle();
  expect(answers.map(({ type, version }) => `${type} ${version}`)).toEqual(["compiled 1"]);

  const compiled = nextCompiled();
  await client.sendRequest(InitializeRequest.type, {
    processId: null,
    rootUri: null,
    workspaceFolders: null,
    capabilities: {},
  });
  await client.sendNotification(InitializedNotification.type, {});
  await compiled;
});

afterAll(() => {
  client.dispose();
  server.dispose();
});

describe("language server in the working-copy worker", () => {
  test("publishes findings and c4v/compiled equal to compile() once initialized", async () => {
    const expected = await compiledExample();
    expect(received.publishes.length).toBeGreaterThan(0);
    const [first] = received.compiled;
    expect(first?.version).toBe(1);
    sameResult(first?.result as CompileResult, expected);
    expect(first?.diagnostics.map(({ message }) => message)).toEqual(pageMessages(expected, "de"));
    expect(publishedNow()).toEqual(expectedPublished(expected, "de"));
    for (const diagnostics of received.published.values()) {
      for (const diagnostic of diagnostics) expect(diagnostic.source).toBe("c4visual");
    }
  });

  test("navigates and completes on the compiler's session, without opening the files", async () => {
    const text = EXAMPLE_FILES.get(VERTRIEB) ?? "";
    const at = positionOf(text, "uses crm", "uses ".length + 1);
    const definition = (await client.sendRequest(DefinitionRequest.type, {
      textDocument: { uri: uri(VERTRIEB) },
      position: at,
    })) as (Location | LocationLink)[] | null;
    const [target] = definition ?? [];
    expect(target !== undefined && "targetUri" in target ? target.targetUri : target?.uri).toBe(
      uri(SYSTEMS),
    );
    const completion = await client.sendRequest(CompletionRequest.type, {
      textDocument: { uri: uri(VERTRIEB) },
      position: at,
    });
    const items = Array.isArray(completion) ? completion : (completion?.items ?? []);
    expect(items.map(({ label }) => label)).toContain("crm");
  });

  test("a typo in an open document gets its marker, and fixing it clears the marker", async () => {
    const text = EXAMPLE_FILES.get(VERTRIEB) ?? "";
    const typo = text.replace("    uses crm\n", "    uses crmx\n");
    expect(typo).not.toBe(text);
    const before = received.compiled.length;
    await client.sendNotification(DidOpenTextDocumentNotification.type, {
      textDocument: { uri: uri(VERTRIEB), languageId: "c4visual", version: 1, text },
    });

    let compiled = nextCompiled();
    await client.sendNotification(DidChangeTextDocumentNotification.type, {
      textDocument: { uri: uri(VERTRIEB), version: 2 },
      contentChanges: [{ text: typo }],
    });
    const broken = await compiled;
    // Opening the unchanged file compiled nothing; the change is answered with the page's version.
    expect(received.compiled.length).toBe(before + 1);
    expect(broken.version).toBe(1);
    const expected = await compileWith({ upsert: [[VERTRIEB, typo]] });
    sameResult(broken.result, expected);
    const marked = await publishedFor(uri(VERTRIEB), (diagnostics) =>
      diagnostics.some(({ code }) => code === "C4V-REF-001"),
    );
    const marker = marked.find(({ code }) => code === "C4V-REF-001");
    expect(marker?.severity).toBe(1);
    expect(marker?.data).toMatchObject({ params: { reference: "crmx" } });
    expect(publishedNow()).toEqual(expectedPublished(expected, "de"));
    expect(server.files.text(VERTRIEB)).toBe(typo);

    compiled = nextCompiled();
    await client.sendNotification(DidChangeTextDocumentNotification.type, {
      textDocument: { uri: uri(VERTRIEB), version: 3 },
      contentChanges: [{ text }],
    });
    sameResult((await compiled).result, await compiledExample());
    await publishedFor(
      uri(VERTRIEB),
      (diagnostics) => !diagnostics.some(({ code }) => code === "C4V-REF-001"),
    );
    expect(publishedNow()).toEqual(expectedPublished(await compiledExample(), "de"));
  });

  test("a deleted file's references become C4V-REF-001; restoring it clears them", async () => {
    let compiled = nextCompiled();
    await client.sendNotification(DidChangeWatchedFilesNotification.type, {
      changes: [{ uri: uri(SYSTEMS), type: FileChangeType.Deleted }],
    });
    const deleted = await compiled;
    const expected = await compileWith({ delete: [SYSTEMS] });
    sameResult(deleted.result, expected);
    expect(server.files.text(SYSTEMS)).toBeUndefined();
    await publishedFor(uri(VERTRIEB), (diagnostics) =>
      diagnostics.some(
        ({ code, data }) =>
          code === "C4V-REF-001" &&
          (data as { params: Record<string, unknown> }).params.reference === "crm",
      ),
    );
    expect(publishedNow()).toEqual(expectedPublished(expected, "de"));

    // The page puts it back through the working-copy protocol.
    compiled = nextCompiled();
    server.handle({
      type: "update",
      version: 2,
      change: { upsert: [[SYSTEMS, EXAMPLE_FILES.get(SYSTEMS) ?? ""]] },
    });
    const restored = await compiled;
    expect(restored.version).toBe(2);
    sameResult(restored.result, await compiledExample());
    expect(publishedNow()).toEqual(expectedPublished(await compiledExample(), "de"));
  });

  test("an open document outside the layout stays ignored: C4V-FILE-006 and nothing else", async () => {
    // The language server builds a document for the buffer; the compile ignores the file (#356).
    const notes = "notes.c4v";
    const text = 'system notiz "Notiz" {}\n';
    let compiled = nextCompiled();
    await client.sendNotification(DidOpenTextDocumentNotification.type, {
      textDocument: { uri: uri(notes), languageId: "c4visual", version: 1, text },
    });
    let expected = await compileWith({ upsert: [[notes, text]] });
    sameResult((await compiled).result, expected);
    expect(publishedNow()).toEqual(expectedPublished(expected, "de"));
    expect(received.published.get(uri(notes))?.map(({ code }) => code)).toEqual(["C4V-FILE-006"]);

    const edited = `${text}system crm "Zweites CRM" {}\n`;
    compiled = nextCompiled();
    await client.sendNotification(DidChangeTextDocumentNotification.type, {
      textDocument: { uri: uri(notes), version: 2 },
      contentChanges: [{ text: edited }],
    });
    expected = await compileWith({ upsert: [[notes, edited]] });
    sameResult((await compiled).result, expected);
    expect(publishedNow()).toEqual(expectedPublished(expected, "de"));

    // A change of a layout file beside it compiles as compile() does.
    const systems = EXAMPLE_FILES.get(SYSTEMS) ?? "";
    compiled = nextCompiled();
    server.handle({
      type: "update",
      version: 3,
      change: { upsert: [[SYSTEMS, `${systems}\nsystem archiv "Archiv" {\n  owner it\n}\n`]] },
    });
    sameResult(
      (await compiled).result,
      await compileWith({
        upsert: [
          [notes, edited],
          [SYSTEMS, `${systems}\nsystem archiv "Archiv" {\n  owner it\n}\n`],
        ],
      }),
    );

    await client.sendNotification(DidCloseTextDocumentNotification.type, {
      textDocument: { uri: uri(notes) },
    });
    compiled = nextCompiled();
    server.handle({
      type: "update",
      version: 4,
      change: { upsert: [[SYSTEMS, systems]], delete: [notes] },
    });
    sameResult((await compiled).result, await compiledExample());
    expect(publishedNow()).toEqual(expectedPublished(await compiledExample(), "de"));
  });

  test("a new locale publishes the findings again with the page's messages in it", async () => {
    const compiled = nextCompiled();
    server.handle({ type: "locale", render: settings("en") });
    const english = await compiled;
    const expected = await compiledExample();
    expect(english.diagnostics.map(({ message }) => message)).toEqual(pageMessages(expected, "en"));
    expect(publishedNow()).toEqual(expectedPublished(expected, "en"));
  });
});

describe("worker pieces", () => {
  test("the in-memory file system lists and reads the working copy under c4visual:/", async () => {
    const files = new WorkingCopyFileSystem();
    const set: FileSet = new Map([
      ["c4visual.json", "{}"],
      ["catalog/systems.c4v", "system erp"],
      ["departments/vertrieb/vertrieb.c4v", "department vertrieb"],
    ]);
    files.replace(set);
    files.apply({ upsert: [["catalog/actors.c4v", "actor kunde"]], delete: ["c4visual.json"] });
    const { workspaceDocumentUri } = await import("@c4visual/dsl");
    const root = workspaceDocumentUri("");
    const list = (await files.readDirectory(root)).map(
      (entry) => `${entry.isDirectory ? "d" : "f"} ${entry.uri.toString()}`,
    );
    expect(list).toEqual(["d c4visual:/catalog", "d c4visual:/departments"]);
    const catalog = (await files.readDirectory(workspaceDocumentUri("catalog"))).map((entry) =>
      entry.uri.toString(),
    );
    expect(catalog).toEqual(["c4visual:/catalog/actors.c4v", "c4visual:/catalog/systems.c4v"]);
    expect(await files.readFile(workspaceDocumentUri("catalog/systems.c4v"))).toBe("system erp");
    expect(files.existsSync(workspaceDocumentUri("departments"))).toBe(true);
    expect(files.existsSync(workspaceDocumentUri("c4visual.json"))).toBe(false);
    await expect(files.readFile(workspaceDocumentUri("missing.c4v"))).rejects.toThrow();
  });

  test("the JSON-RPC port shares a channel with the working-copy protocol", () => {
    const posted: unknown[] = [];
    const lsp = jsonRpcPort({
      postMessage: (message) => posted.push(message),
      addEventListener() {},
    });
    const delivered: unknown[] = [];
    lsp.port.onmessage = (event) => delivered.push(event.data);
    const rpc = { jsonrpc: "2.0", method: "initialized", params: {} };
    expect(isJsonRpcMessage(rpc)).toBe(true);
    expect(isJsonRpcMessage({ type: "update", version: 1, change: {} })).toBe(false);
    expect(isJsonRpcMessage(null)).toBe(false);
    lsp.receive(new MessageEvent("message", { data: rpc }));
    lsp.port.postMessage({ jsonrpc: "2.0", id: 1, result: null });
    expect(delivered).toEqual([rpc]);
    expect(posted).toEqual([{ jsonrpc: "2.0", id: 1, result: null }]);
  });
});
