// The extension's language server on a local checkout, driven over in-memory streams
// on a copy of examples/muster-fertigung: exactly the README's expected diagnostics with the
// CLI's messages, F12 across files, a table's hover facts and the column template, F2
// with `renamedKeys` and a refusal in the VS Code language,
// an unsaved buffer winning over its file, a `.bpmn` change and a deleted folder on disk
// recompiling, and the preview's requests: `c4v/view` answers the laid-out view
// `previewTarget` picks for the declaration at the cursor, every compile sends `c4v/modelChanged`,
// and a key the newest compile lacks answers `null`, so a pinned preview keeps its view. One
// server per file: a compile of the example is the expensive step, so the cases share it and run
// in order. A layout is the other one: one case per laid-out view, and the expected view laid out
// once in its hook.
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { dslPath, renderDiagnostic } from "@c4visual/diagnostic-text";
import { diagnosticsByFile } from "@c4visual/dsl/lsp";
import { type CompileResult, compile } from "@c4visual/engine";
import { getResources } from "@c4visual/i18n";
import { contentIdOf, type DocumentList } from "@c4visual/model";
import {
  deriveView,
  elementDetails,
  layoutView,
  type PreviewTarget,
  previewTarget,
  type ViewGraph,
} from "@c4visual/views";
import { FolderWorkspace } from "@c4visual/workspace";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  type CodeAction,
  CodeActionRequest,
  CompletionItemKind,
  CompletionRequest,
  createConnection,
  createProtocolConnection,
  DefinitionRequest,
  DidChangeTextDocumentNotification,
  DidChangeWatchedFilesNotification,
  DidCloseTextDocumentNotification,
  DidOpenTextDocumentNotification,
  FileChangeType,
  HoverRequest,
  InitializedNotification,
  InitializeRequest,
  type Location,
  type LocationLink,
  LSPErrorCodes,
  type Diagnostic as LspDiagnostic,
  type MarkupContent,
  type Position,
  type ProtocolConnection,
  PublishDiagnosticsNotification,
  RegistrationRequest,
  RenameRequest,
  ResponseError,
  StreamMessageReader,
  StreamMessageWriter,
} from "vscode-languageserver/node";
import { type CheckoutLanguageServer, startCheckoutLanguageServer } from "../src/language-server";
import { hoverLabels, quickFixTitleText, renameRefusalMessage } from "../src/language-texts";
import { previewFacts } from "../src/preview-views";
import {
  CHECKOUT_REF,
  DECLARATION_AT_REQUEST,
  declarationKey,
  MODEL_CHANGED_NOTIFICATION,
  type ModelChangedParams,
  PREVIEW_AUDIENCE,
  PREVIEW_FACTS,
  type PreviewGraph,
  VIEW_REQUEST,
} from "../src/protocol";
import { REPO_ROOT } from "./helpers";

const EXAMPLE = join(REPO_ROOT, "examples", "muster-fertigung");
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const SYSTEMS = "catalog/systems.c4v";
const SCHEMAS = "catalog/schemas/erp.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";
const BPMN = "departments/vertrieb/processes/order-to-cash.bpmn";
const LOCALE = "de";
const SEVERITY: Record<number, string> = { 1: "error", 2: "warning", 3: "info" };

const uri = (path: string) => `c4visual:/${path}`;

let root: string;
let files: ReadonlyMap<string, string>;
let documents: DocumentList;
let baseline: CompileResult;
let server: CheckoutLanguageServer;
let client: ProtocolConnection;
const streams = { toServer: new PassThrough(), toClient: new PassThrough() };
/** The last `publishDiagnostics` per URI. */
const published = new Map<string, readonly LspDiagnostic[]>();
/** The versions of every `c4v/modelChanged`, in order. */
const compiled: number[] = [];
/** The methods of every `client/registerCapability` the server sent. */
const registered: string[] = [];

/** The server's `c4v/view` answer for `params`. */
function viewOf(params: unknown): Promise<PreviewGraph | null> {
  return client.sendRequest(VIEW_REQUEST, params);
}

const onDisk = (path: string) => join(root, ...path.split("/"));

/**
 * Waits until the server handled everything sent before and the client received what it
 * published: a request round trip (messages are handled in order), the server's work, another one.
 */
async function settled(): Promise<void> {
  const roundTrip = () => client.sendRequest("c4visual/test/ping").catch(() => undefined);
  await roundTrip();
  await server.idle();
  await roundTrip();
}

/** What the server should publish for `result`: the CLI's messages, per file with findings. */
function expectedPublished(result: CompileResult) {
  return new Map(
    [...diagnosticsByFile(result.diagnostics)].map(([file, diagnostics]) => [
      uri(file),
      diagnostics.map((diagnostic) => ({
        code: diagnostic.code,
        message: renderDiagnostic(diagnostic, LOCALE, dslPath),
        range: diagnostic.source?.range,
        data:
          diagnostic.target === undefined
            ? { params: diagnostic.params }
            : { params: diagnostic.params, target: diagnostic.target },
      })),
    ]),
  );
}

/** The published diagnostics in the fields of `expectedPublished`, files with findings only. */
function publishedNow() {
  return new Map(
    [...published]
      .filter(([, diagnostics]) => diagnostics.length > 0)
      .map(([target, diagnostics]) => [
        target,
        diagnostics.map(({ code, message, range, data }) => ({ code, message, range, data })),
      ]),
  );
}

/** The workspace's files with `path` replaced, compiled as the CLI compiles them. */
function compileWith(path: string, text: string): Promise<CompileResult> {
  return compile(new Map([...files, [path, text]]), documents);
}

function positionOf(text: string, needle: string, offset = 0): Position {
  const index = text.indexOf(needle) + offset;
  const before = text.slice(0, index).split("\n");
  return { line: before.length - 1, character: before.at(-1)?.length ?? 0 };
}

function referencesOf(path: string, code: string): unknown[] {
  return (published.get(uri(path)) ?? [])
    .filter((diagnostic) => diagnostic.code === code)
    .map(({ data }) => (data as { params: Record<string, unknown> }).params.reference);
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "c4visual-vscode-checkout-"));
  await cp(EXAMPLE, root, { recursive: true });
  files = await new FolderWorkspace(root).readFiles();
  documents = await new FolderWorkspace(root).readDocuments(contentIdOf);
  baseline = await compile(files, documents);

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
  client.onNotification(MODEL_CHANGED_NOTIFICATION, ({ version }: ModelChangedParams) => {
    compiled.push(version);
  });
  client.onRequest(RegistrationRequest.type, ({ registrations }) => {
    registered.push(...registrations.map(({ method }) => method));
  });
  client.listen();
  await client.sendRequest(InitializeRequest.type, {
    processId: null,
    rootUri: null,
    workspaceFolders: null,
    // As VS Code: Langium would register its `**/*` watcher for the whole VS Code workspace, and
    // completion items may be snippets.
    capabilities: {
      workspace: { didChangeWatchedFiles: { dynamicRegistration: true } },
      textDocument: { completion: { completionItem: { snippetSupport: true } } },
    },
    initializationOptions: { root, locale: LOCALE },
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

describe("language server on a local checkout", () => {
  test("reports exactly the README's expected diagnostics, with the CLI's messages", async () => {
    const readme = await readFile(join(EXAMPLE, "README.md"), "utf8");
    const expected = [
      ...readme.matchAll(/^\| (error|warning|info) \| (C4V-[A-Z]+-\d{3}) \| `([^`]+)`/gm),
    ]
      .map(([, severity, code, target]) => `${severity} ${code} ${target}`)
      .sort();
    expect(expected.length).toBeGreaterThan(0);
    const reported = [...published.values()]
      .flat()
      .map(({ severity, code, data }) => {
        const { target } = data as { target?: string };
        return `${SEVERITY[severity ?? 0]} ${code} ${target}`;
      })
      .sort();
    expect(reported).toEqual(expected);
    expect(publishedNow()).toEqual(expectedPublished(baseline));
    for (const [target, diagnostics] of published) {
      expect(target.startsWith("c4visual:/")).toBe(true);
      for (const diagnostic of diagnostics) expect(diagnostic.source).toBe("c4visual");
    }
  });

  test("registers no file watcher of its own, though the client allows it", () => {
    // The client's watchers under the root (`checkoutClientOptions`) send the file events.
    expect(registered).toEqual([]);
  });

  test("F12 resolves a reference to its declaration in another file", async () => {
    const text = files.get(VERTRIEB) ?? "";
    const definition = (await client.sendRequest(DefinitionRequest.type, {
      textDocument: { uri: uri(VERTRIEB) },
      position: positionOf(text, "uses crm", "uses ".length + 1),
    })) as (Location | LocationLink)[] | null;
    const [target] = definition ?? [];
    expect(target !== undefined && "targetUri" in target ? target.targetUri : target?.uri).toBe(
      uri(SYSTEMS),
    );
  });

  // One case per laid-out view, and the expected one laid out in the hook: ELK's first
  // layout loads its bundle, and under CI load that, the server's two layouts and the test's own
  // did not fit one test's budget.
  describe("c4v/view", () => {
    let expected: { target: PreviewTarget; graph: ViewGraph };

    beforeAll(async () => {
      const target = previewTarget(baseline.model, "element:crm", {
        audience: PREVIEW_AUDIENCE,
        ref: CHECKOUT_REF,
      });
      if (target === undefined) throw new Error("no view for element:crm");
      const graph = await layoutView(
        deriveView(baseline.model, target.request, baseline.diagnostics, {
          stepSequences: baseline.stepSequences,
        }),
      );
      expected = { target, graph };
    });

    test("answers the laid-out view previewTarget picks for the declaration at the cursor", async () => {
      const text = files.get(SYSTEMS) ?? "";
      const declaration = await client.sendRequest(DECLARATION_AT_REQUEST, {
        textDocument: { uri: uri(SYSTEMS) },
        position: positionOf(text, 'system crm "CRM"', "system ".length + 1),
      });
      const key = declarationKey(declaration);
      expect(key).toBe("element:crm");
      expect(compiled.length).toBeGreaterThan(0);

      const answer = await viewOf({ key });
      if (answer === null) throw new Error("no view");
      expect(answer.target).toEqual(expected.target);
      expect(answer.target).toMatchObject({ view: "systemContext", focus: "element:crm" });
      expect(answer.version).toBe(compiled.at(-1));
      expect(answer.focusName).toBe("CRM");
      expect(answer.graph).toEqual(expected.graph);
      expect(answer.graph.nodes.every((node) => node.layout !== undefined)).toBe(true);
      // The list under the canvas: the first six details of each drawn element, names for keys.
      expect(answer.facts).toEqual(previewFacts(baseline.model, answer.graph, "element:crm"));
      const details = elementDetails(baseline.model, "element:crm") ?? [];
      expect(answer.facts["element:crm"]?.map((fact) => fact.name)).toEqual(
        details.slice(0, PREVIEW_FACTS).map((fact) => fact.name),
      );
      expect(JSON.stringify(answer.facts)).not.toContain('"kind":"element"');
    });

    test("centres a part's view on its system, and the meta line names the system", async () => {
      expect(await viewOf({ key: "element:erp.pps" })).toMatchObject({
        target: { view: "systemContext", focus: "element:erp", selection: "element:erp.pps" },
        focusName: "ERP",
      });
    });

    test("draws the groups the params collapse", async () => {
      const group = expected.graph.groups.find((candidate) => candidate.collapsible === true);
      if (group === undefined) throw new Error("no group of the CRM's context can collapse");
      const answer = await viewOf({ key: "element:crm", collapsed: [group.id] });
      expect(answer?.target.request).toMatchObject({ collapsed: [group.id] });
      const drawn = answer?.graph.groups.find((candidate) => candidate.id === group.id);
      expect(drawn?.collapsed).toBeDefined();
    });

    test("answers null for a key the compile lacks and for what is no key", async () => {
      // A key being typed, and what is no key: no view.
      expect(await viewOf({ key: "element:crmx" })).toBeNull();
      expect(await viewOf({ key: 42 })).toBeNull();
      expect(await viewOf(null)).toBeNull();
    });
  });

  test("every compile sends c4v/modelChanged; a key the newest compile lacks answers null", async () => {
    const text = files.get(SYSTEMS) ?? "";
    const before = compiled.at(-1) ?? 0;
    await client.sendNotification(DidOpenTextDocumentNotification.type, {
      textDocument: { uri: uri(SYSTEMS), languageId: "c4visual", version: 1, text },
    });
    const renamed = text.replace('system crm "CRM"', 'system crm "CRM-System"');
    await client.sendNotification(DidChangeTextDocumentNotification.type, {
      textDocument: { uri: uri(SYSTEMS), version: 2 },
      contentChanges: [{ text: renamed }],
    });
    await settled();
    const after = compiled.at(-1) ?? 0;
    expect(after).toBeGreaterThan(before);
    expect(await viewOf({ key: "element:crm" })).toMatchObject({
      version: after,
      focusName: "CRM-System",
    });

    // The id is being retyped: the newest compile lacks `element:crm`, so a pinned preview keeps
    // the view it shows.
    await client.sendNotification(DidChangeTextDocumentNotification.type, {
      textDocument: { uri: uri(SYSTEMS), version: 3 },
      contentChanges: [{ text: text.replace('system crm "CRM"', 'system cr "CRM"') }],
    });
    await settled();
    expect(compiled.at(-1)).toBeGreaterThan(after);
    expect(await viewOf({ key: "element:crm" })).toBeNull();

    await client.sendNotification(DidCloseTextDocumentNotification.type, {
      textDocument: { uri: uri(SYSTEMS) },
    });
    await settled();
    expect(await viewOf({ key: "element:crm" })).toMatchObject({ focusName: "CRM" });
    expect(publishedNow()).toEqual(expectedPublished(baseline));
  });

  test("the hover's labels are in the VS Code language", async () => {
    const text = files.get(VERTRIEB) ?? "";
    const hover = await client.sendRequest(HoverRequest.type, {
      textDocument: { uri: uri(VERTRIEB) },
      position: positionOf(text, "uses crm", "uses ".length + 1),
    });
    const markdown = (hover?.contents as MarkupContent | undefined)?.value ?? "";
    const labels = hoverLabels(LOCALE);
    expect(labels.key).toBe("Schlüssel");
    expect(markdown).toContain(`${labels.key}: \`element:crm\``);
    expect(markdown).toContain(`${labels.owner}: Vertrieb`);
    expect(markdown).toContain(`${labels.file}: catalog/systems\\.c4v`);
    // Markdown escapes the hyphen of "IT-System".
    expect(markdown.replaceAll("\\", "")).toContain(
      `**CRM** ${getResources(LOCALE, "enums").elementKind.system}`,
    );
  });

  // Spec 1.2: a table's hover names its physical facts in the VS Code language, and inside
  // a table the column comes as a template (VS Code declares snippet support: the editor's
  // „Bausteine“ template).
  test("a schema's tables get their hover facts and the column template", async () => {
    const text = files.get(SCHEMAS) ?? "";
    const hover = await client.sendRequest(HoverRequest.type, {
      textDocument: { uri: uri(SCHEMAS) },
      position: positionOf(text, 'table umsatz "UMSATZ"', "table ".length + 1),
    });
    const markdown = ((hover?.contents as MarkupContent | undefined)?.value ?? "").replaceAll(
      "\\",
      "",
    );
    const { facts } = hoverLabels(LOCALE);
    expect(facts.physicalName).toBe("Physischer Name");
    expect(markdown).toContain(`${facts.physicalName}: \`ERPDB.report.UMSATZ\``);
    expect(markdown).toContain(
      `${facts.loadsFrom}: RECHNUNGSPOS \`schema:erp_dbo.rechnungsposition\`, RECHNUNGSKOPF \`schema:erp_dbo.rechnungskopf\``,
    );
    expect(markdown).toContain(`${facts.dbt}: \`fct_umsatz\``);

    const typed = text.replace('    dbt "fct_umsatz"\n', '    dbt "fct_umsatz"\n    \n');
    expect(typed).not.toBe(text);
    await client.sendNotification(DidOpenTextDocumentNotification.type, {
      textDocument: { uri: uri(SCHEMAS), languageId: "c4visual", version: 1, text: typed },
    });
    const completion = await client.sendRequest(CompletionRequest.type, {
      textDocument: { uri: uri(SCHEMAS) },
      position: positionOf(typed, 'dbt "fct_umsatz"\n    \n', 'dbt "fct_umsatz"\n    '.length),
    });
    const items = Array.isArray(completion) ? completion : (completion?.items ?? []);
    const templates = items.filter((item) => item.kind === CompletionItemKind.Snippet);
    // The editor's „Bausteine“ template, its tab stops without words in VS Code.
    expect(templates.map((item) => item.textEdit?.newText ?? item.insertText)).toEqual([
      'column $1 "$2" { datatype "$3"  maps $4 }',
    ]);
    await client.sendNotification(DidCloseTextDocumentNotification.type, {
      textDocument: { uri: uri(SCHEMAS) },
    });
    await settled();
    expect(publishedNow()).toEqual(expectedPublished(baseline));
  });

  test("F2 renames across files with renamedKeys, and a refusal says why in German", async () => {
    const text = files.get(VERTRIEB) ?? "";
    const position = positionOf(text, "uses crm", "uses ".length + 1);
    const edit = (await client.sendRequest(RenameRequest.type, {
      textDocument: { uri: uri(VERTRIEB) },
      position,
      newName: "crm_neu",
    })) as { changes?: Record<string, unknown[]>; renamedKeys?: Record<string, string> } | null;
    expect(Object.keys(edit?.changes ?? {})).toEqual(
      expect.arrayContaining([uri(SYSTEMS), uri(VERTRIEB)]),
    );
    expect(edit?.renamedKeys).toEqual({ "element:crm": "element:crm_neu" });

    const refused = await client
      .sendRequest(RenameRequest.type, {
        textDocument: { uri: uri(VERTRIEB) },
        position,
        newName: "erp",
      })
      .then(
        () => undefined,
        (error: unknown) => error,
      );
    expect(refused).toBeInstanceOf(ResponseError);
    const { code, message, data } = refused as ResponseError<{
      reason: string;
      params: Record<string, string>;
    }>;
    expect(code).toBe(LSPErrorCodes.RequestFailed);
    expect(data?.reason).toBe("id_taken");
    expect(message).toBe(renameRefusalMessage(LOCALE, data as never));
    expect(message.startsWith("Den Bezeichner „erp“")).toBe(true);
  });

  test("a local element and a typo offer quick fixes, titled in the VS Code language", async () => {
    const local = (published.get(uri(EINKAUF)) ?? []).filter(
      ({ code, data }) =>
        code === "C4V-LOC-001" &&
        (data as { params: { element?: string } }).params.element ===
          "element:einkauf.lieferantenbewertung",
    );
    expect(local).toHaveLength(1);
    const [finding] = local as [LspDiagnostic];
    const actions = (await client.sendRequest(CodeActionRequest.type, {
      textDocument: { uri: uri(EINKAUF) },
      range: finding.range,
      context: { diagnostics: [finding] },
    })) as CodeAction[] | null;
    const promote = { fix: "promoteLocal", local: "element:einkauf.lieferantenbewertung" } as const;
    expect(actions?.map(({ title, kind }) => [title, kind])).toEqual([
      [quickFixTitleText(LOCALE, promote), "quickfix"],
    ]);
    expect(quickFixTitleText(LOCALE, promote)).toBe(
      "einkauf.lieferantenbewertung in den Katalog übernehmen",
    );
    // „Prozess löschen“ (#264), the refactoring on a process's header line.
    expect(quickFixTitleText(LOCALE, { fix: "removeProcess", process: "process:o2c" })).toBe(
      "Prozess o2c löschen (mit den Verweisen der eigenen Abteilung und dem Diagramm)",
    );
    // Targeted edits of both files; a client that applies them asks the server nothing more.
    const edit = actions?.[0]?.edit as
      | { changes?: Record<string, unknown[]>; renamedKeys?: Record<string, string> }
      | undefined;
    expect(Object.keys(edit?.changes ?? {}).sort()).toEqual([uri(SYSTEMS), uri(EINKAUF)].sort());
    expect(edit?.renamedKeys).toEqual({
      "element:einkauf.lieferantenbewertung": "element:lieferantenbewertung",
    });

    // A real typo in an unsaved buffer: the published C4V-REF-001 carries the suggestion.
    const text = files.get(EINKAUF) ?? "";
    const typed = text.replace(
      "uses erp.einkauf, dms, lieferantenbewertung",
      "uses erp.einkauf, dmx, lieferantenbewertung",
    );
    expect(typed).not.toBe(text);
    await client.sendNotification(DidOpenTextDocumentNotification.type, {
      textDocument: { uri: uri(EINKAUF), languageId: "c4visual", version: 1, text: typed },
    });
    await settled();
    const typos = (published.get(uri(EINKAUF)) ?? []).filter(
      ({ code, data }) =>
        code === "C4V-REF-001" &&
        (data as { params: { reference?: string } }).params.reference === "dmx",
    );
    expect(typos).toHaveLength(1);
    const [typo] = typos as [LspDiagnostic];
    const fixes = (await client.sendRequest(CodeActionRequest.type, {
      textDocument: { uri: uri(EINKAUF) },
      range: typo.range,
      context: { diagnostics: [typo] },
    })) as CodeAction[] | null;
    expect(fixes?.map(({ title, isPreferred }) => [title, isPreferred])).toEqual([
      ["Durch dms ersetzen", true],
    ]);
    const changes = (fixes?.[0]?.edit as { changes?: Record<string, unknown[]> } | undefined)
      ?.changes;
    expect(changes).toEqual({
      [uri(EINKAUF)]: [
        {
          range: {
            start: positionOf(typed, "dmx"),
            end: positionOf(typed, "dmx", "dmx".length),
          },
          newText: "dms",
        },
      ],
    });

    await client.sendNotification(DidCloseTextDocumentNotification.type, {
      textDocument: { uri: uri(EINKAUF) },
    });
    await settled();
    expect(publishedNow()).toEqual(expectedPublished(baseline));
  });

  test("an unsaved buffer wins over its file until it closes", async () => {
    const text = files.get(VERTRIEB) ?? "";
    await client.sendNotification(DidOpenTextDocumentNotification.type, {
      textDocument: { uri: uri(VERTRIEB), languageId: "c4visual", version: 1, text },
    });
    const typo = text.replace("    uses crm\n", "    uses crmx\n");
    expect(typo).not.toBe(text);
    await client.sendNotification(DidChangeTextDocumentNotification.type, {
      textDocument: { uri: uri(VERTRIEB), version: 2 },
      contentChanges: [{ text: typo }],
    });
    await settled();
    expect(referencesOf(VERTRIEB, "C4V-REF-001")).toEqual(["crmx"]);
    expect(publishedNow()).toEqual(expectedPublished(await compileWith(VERTRIEB, typo)));

    // The file changes on disk while the buffer is open: the buffer still counts.
    const other = text.replace("    uses crm\n", "    uses crmy\n");
    await writeFile(onDisk(VERTRIEB), other);
    await client.sendNotification(DidChangeWatchedFilesNotification.type, {
      changes: [{ uri: uri(VERTRIEB), type: FileChangeType.Changed }],
    });
    await settled();
    expect(referencesOf(VERTRIEB, "C4V-REF-001")).toEqual(["crmx"]);
    expect(server.files.text(VERTRIEB)).toBe(typo);

    // Closed without saving: the file on disk counts again.
    await client.sendNotification(DidCloseTextDocumentNotification.type, {
      textDocument: { uri: uri(VERTRIEB) },
    });
    await settled();
    expect(referencesOf(VERTRIEB, "C4V-REF-001")).toEqual(["crmy"]);
    expect(server.files.text(VERTRIEB)).toBe(other);

    await writeFile(onDisk(VERTRIEB), text);
    await client.sendNotification(DidChangeWatchedFilesNotification.type, {
      changes: [{ uri: uri(VERTRIEB), type: FileChangeType.Changed }],
    });
    await settled();
    expect(publishedNow()).toEqual(expectedPublished(baseline));
  });

  test("a .bpmn change on disk recompiles", async () => {
    const original = files.get(BPMN) ?? "";
    const changed = original.replaceAll("Task_Angebot", "Task_Offerte");
    expect(changed).not.toBe(original);
    const expected = expectedPublished(await compileWith(BPMN, changed));
    expect(expected).not.toEqual(expectedPublished(baseline));

    await writeFile(onDisk(BPMN), changed);
    await client.sendNotification(DidChangeWatchedFilesNotification.type, {
      changes: [{ uri: uri(BPMN), type: FileChangeType.Changed }],
    });
    await settled();
    expect(publishedNow()).toEqual(expected);

    await writeFile(onDisk(BPMN), original);
    await client.sendNotification(DidChangeWatchedFilesNotification.type, {
      changes: [{ uri: uri(BPMN), type: FileChangeType.Changed }],
    });
    await settled();
    expect(publishedNow()).toEqual(expectedPublished(baseline));
  });

  test("a deleted folder leaves the compile, and restoring it brings its files back", async () => {
    // VS Code reports a deleted or created folder, not the files in it.
    const folder = "departments/einkauf";
    const kept = new Map([...files].filter(([path]) => !path.startsWith(`${folder}/`)));
    expect(kept.size).toBeLessThan(files.size);
    const keptDocuments = documents.filter(({ path }) => !path.startsWith(`${folder}/`));
    const expected = expectedPublished(await compile(kept, keptDocuments));
    expect(expected).not.toEqual(expectedPublished(baseline));

    await rm(onDisk(folder), { recursive: true, force: true });
    await client.sendNotification(DidChangeWatchedFilesNotification.type, {
      changes: [{ uri: uri(folder), type: FileChangeType.Deleted }],
    });
    await settled();
    expect(publishedNow()).toEqual(expected);
    expect(server.files.paths().filter((path) => path.startsWith(`${folder}/`))).toEqual([]);

    await cp(join(EXAMPLE, ...folder.split("/")), onDisk(folder), { recursive: true });
    await client.sendNotification(DidChangeWatchedFilesNotification.type, {
      changes: [{ uri: uri(folder), type: FileChangeType.Created }],
    });
    await settled();
    expect(publishedNow()).toEqual(expectedPublished(baseline));
  });
});
