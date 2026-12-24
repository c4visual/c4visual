import { readdirSync, readFileSync } from "node:fs";
import { type Diagnostic, SOFT_KEYWORDS } from "@c4visual/model";
import { AstUtils, DocumentState, GrammarAST } from "langium";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  createWorkspaceSession,
  type LinkedWorkspace,
  linkWorkspace,
  type WorkspaceLinkResult,
  type WorkspaceSession,
} from "../src/index.js";
import {
  type C4visualLspContext,
  createC4visualLspServices,
  DIAGNOSTIC_SOURCE,
  diagnosticsByFile,
  type LspDiagnostic,
} from "../src/lsp/index.js";
import { c4visualMonarch } from "../src/monarch.js";
import { summary } from "./link-helpers.js";

// The language server services: a workspace session runs on their shared services,
// Langium's validation stays off, and the engine's findings go out through
// `publishWorkspaceDiagnostics`.

interface Published {
  readonly uri: string;
  readonly diagnostics: readonly LspDiagnostic[];
}

/** A connection that records `textDocument/publishDiagnostics` (the only method used here). */
function recordingConnection(): {
  connection: C4visualLspContext["connection"];
  sent: Published[];
} {
  const sent: Published[] = [];
  const connection = {
    sendDiagnostics: async (params: Published) => {
      sent.push(params);
    },
  } as unknown as C4visualLspContext["connection"];
  return { connection, sent };
}

const root = new URL("../../../examples/muster-fertigung/", import.meta.url);
const example: ReadonlyMap<string, string> = new Map(
  readdirSync(root, { recursive: true, encoding: "utf8" })
    .map((name) => name.replaceAll("\\", "/"))
    .filter((name) => name.endsWith(".c4v"))
    .sort()
    .map((name) => [name, readFileSync(new URL(name, root), "utf8")]),
);

describe("services for a workspace session", () => {
  // The session loads the example and makes one edit once for the file, in `beforeAll`: the cold
  // start and the two links are paid there, and each case checks one thing.
  const file = "departments/vertrieb/vertrieb.c4v";
  const broken = (example.get(file) ?? "").replace("uses crm", "uses crmx");
  let shared: ReturnType<typeof createC4visualLspServices>["shared"];
  let validated = 0;
  let loaded: WorkspaceLinkResult;
  let updated: WorkspaceLinkResult;
  let expected: LinkedWorkspace;
  let session: WorkspaceSession;
  beforeAll(async () => {
    shared = createC4visualLspServices().shared;
    shared.workspace.DocumentBuilder.onDocumentPhase(DocumentState.Validated, () => {
      validated++;
    });
    session = createWorkspaceSession({ shared });
    loaded = await session.load(example);
    updated = await session.update({ upsert: [[file, broken]] });
    expected = await linkWorkspace([...example, [file, broken]]);
  });
  afterAll(() => session.dispose());

  test("a session on the shared services loads the example without diagnostics", () => {
    expect(summary(loaded.linked.diagnostics)).toEqual([]);
  });

  test("an update on the shared services links as linkWorkspace does", () => {
    expect(broken).not.toBe(example.get(file));
    expect(summary(updated.linked.diagnostics)).toEqual(summary(expected.diagnostics));
  });

  test("the update reports the broken reference", () => {
    expect(updated.linked.diagnostics.map(({ code }) => code)).toContain("C4V-REF-001");
  });

  test("Langium's validation never runs", () => {
    expect(validated).toBe(0);
  });

  test("every document stays at IndexedReferences, without Langium diagnostics", () => {
    const documents = shared.workspace.LangiumDocuments.all.toArray();
    expect(documents.length).toBeGreaterThan(0);
    for (const document of documents) {
      expect(document.state).toBe(DocumentState.IndexedReferences);
      expect(document.diagnostics).toBeUndefined();
    }
  });

  test("the shared services build without validation", () => {
    expect(shared.workspace.DocumentBuilder.updateBuildOptions).toEqual({ validation: false });
    expect(shared.workspace.WorkspaceManager.initialBuildOptions).toEqual({ validation: false });
  });
});

describe("publishWorkspaceDiagnostics", () => {
  const error: Diagnostic = {
    code: "C4V-REF-001",
    severity: "error",
    params: { reference: "crmx", suggestion: "crm" },
    target: "org:vertrieb",
    source: {
      file: "departments/vertrieb/vertrieb.c4v",
      range: { start: { line: 2, character: 7 }, end: { line: 2, character: 11 } },
    },
  };
  const warning: Diagnostic = {
    code: "C4V-SYS-001",
    severity: "warning",
    params: { system: "element:erp" },
    target: "element:erp",
    source: {
      file: "catalog/systems.c4v",
      range: { start: { line: 0, character: 7 }, end: { line: 0, character: 10 } },
    },
  };
  const info: Diagnostic = {
    code: "C4V-ID-002",
    severity: "info",
    params: { id: "Kunde" },
    source: {
      file: "catalog/systems.c4v",
      range: { start: { line: 4, character: 6 }, end: { line: 4, character: 11 } },
    },
  };
  const workspaceLevel: Diagnostic = { code: "C4V-ORG-002", severity: "warning", params: {} };

  test("sends each file's findings as LSP diagnostics, in path order", () => {
    const { connection, sent } = recordingConnection();
    const { publishWorkspaceDiagnostics } = createC4visualLspServices({
      connection,
      diagnosticMessage: (diagnostic) => `${diagnostic.code} ${JSON.stringify(diagnostic.params)}`,
    });
    publishWorkspaceDiagnostics(diagnosticsByFile([error, workspaceLevel, info, warning]));
    expect(sent).toEqual([
      {
        uri: "c4visual:/catalog/systems.c4v",
        diagnostics: [
          {
            range: warning.source?.range,
            severity: 2,
            code: "C4V-SYS-001",
            source: DIAGNOSTIC_SOURCE,
            message: 'C4V-SYS-001 {"system":"element:erp"}',
            data: { params: { system: "element:erp" }, target: "element:erp" },
          },
          {
            range: info.source?.range,
            severity: 3,
            code: "C4V-ID-002",
            source: DIAGNOSTIC_SOURCE,
            message: 'C4V-ID-002 {"id":"Kunde"}',
            data: { params: { id: "Kunde" } },
          },
        ],
      },
      {
        uri: "c4visual:/departments/vertrieb/vertrieb.c4v",
        diagnostics: [
          {
            range: error.source?.range,
            severity: 1,
            code: "C4V-REF-001",
            source: DIAGNOSTIC_SOURCE,
            message: 'C4V-REF-001 {"reference":"crmx","suggestion":"crm"}',
            data: { params: error.params, target: "org:vertrieb" },
          },
        ],
      },
    ]);
  });

  test("clears fixed and deleted files and sends only what changed", () => {
    const { connection, sent } = recordingConnection();
    const { publishWorkspaceDiagnostics } = createC4visualLspServices({ connection });
    publishWorkspaceDiagnostics(diagnosticsByFile([error, warning]));
    expect(sent.map(({ uri }) => uri)).toEqual([
      "c4visual:/catalog/systems.c4v",
      "c4visual:/departments/vertrieb/vertrieb.c4v",
    ]);
    // Without a formatter, the message is the code.
    expect(sent[0]?.diagnostics[0]?.message).toBe("C4V-SYS-001");

    sent.length = 0;
    publishWorkspaceDiagnostics(diagnosticsByFile([warning]));
    expect(sent).toEqual([{ uri: "c4visual:/departments/vertrieb/vertrieb.c4v", diagnostics: [] }]);

    sent.length = 0;
    publishWorkspaceDiagnostics(diagnosticsByFile([warning]));
    publishWorkspaceDiagnostics(new Map([["departments/vertrieb/vertrieb.c4v", []]]).entries());
    expect(sent.map(({ uri }) => uri)).toEqual(["c4visual:/catalog/systems.c4v"]);
    expect(sent[0]?.diagnostics).toEqual([]);
  });

  test("needs a connection", () => {
    const { publishWorkspaceDiagnostics } = createC4visualLspServices();
    expect(() => publishWorkspaceDiagnostics([])).toThrow(/no connection/);
  });

  test("puts the host's own error about a file before its findings and takes it back alone", () => {
    const { connection, sent } = recordingConnection();
    const { publishWorkspaceDiagnostics } = createC4visualLspServices({ connection });
    const start = { line: 0, character: 0 };
    const hostError = {
      range: { start, end: start },
      severity: 1,
      source: DIAGNOSTIC_SOURCE,
      message: "not UTF-8",
    };
    const findings = diagnosticsByFile([warning]);
    publishWorkspaceDiagnostics(
      findings,
      new Map([
        ["catalog/systems.c4v", "not UTF-8"],
        ["a.bpmn", "not UTF-8"],
      ]),
    );
    expect(sent).toEqual([
      { uri: "c4visual:/a.bpmn", diagnostics: [hostError] },
      {
        uri: "c4visual:/catalog/systems.c4v",
        diagnostics: [hostError, expect.objectContaining({ code: "C4V-SYS-001" })],
      },
    ]);
    sent.length = 0;
    publishWorkspaceDiagnostics(findings);
    expect(sent).toEqual([
      { uri: "c4visual:/a.bpmn", diagnostics: [] },
      {
        uri: "c4visual:/catalog/systems.c4v",
        diagnostics: [expect.objectContaining({ code: "C4V-SYS-001" })],
      },
    ]);
  });
});

test("the Monarch grammar highlights exactly the grammar's keywords", () => {
  const { C4visual } = createC4visualLspServices();
  const keywords = new Set(
    AstUtils.streamAllContents(C4visual.Grammar)
      .filter(GrammarAST.isKeyword)
      .map((keyword) => keyword.value)
      .filter((value) => /^[A-Za-z]+$/.test(value)),
  );
  // The soft keywords (spec §2) only at a statement start: test/highlighting.test.ts.
  const soft = new Set<string>(SOFT_KEYWORDS);
  expect([...c4visualMonarch.keywords].sort()).toEqual(
    [...keywords].filter((word) => !soft.has(word)).sort(),
  );
  expect([...c4visualMonarch.softKeywords].sort()).toEqual([...soft].sort());
});

describe("file watchers", () => {
  /** The watchers the services register when the client allows dynamic registration. */
  function watchersOf(context: C4visualLspContext): unknown {
    const handler = createC4visualLspServices(context).shared.lsp.DocumentUpdateHandler;
    return (handler as unknown as { getWatchers(): unknown }).getWatchers();
  }

  test("are Langium's by default and the given ones with fileWatchers", () => {
    expect(watchersOf({})).toEqual([{ globPattern: "**/*" }]);
    expect(watchersOf({ fileWatchers: [] })).toEqual([]);
    const relative = { globPattern: { baseUri: "file:///repo", pattern: "**/*.c4v" } };
    expect(watchersOf({ fileWatchers: [relative] })).toEqual([relative]);
  });
});
