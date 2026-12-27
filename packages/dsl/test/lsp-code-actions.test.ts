import type { Diagnostic } from "@c4visual/model";
import { type LangiumDocument, URI } from "langium";
import { describe, expect, test } from "vitest";
import type { CodeActionParams, InitializeParams } from "vscode-languageserver";
import {
  applyTextEdits,
  createWorkspaceSession,
  workspaceDocumentUri,
  workspaceFilePath,
} from "../src/index.js";
import {
  type C4visualCodeAction,
  C4visualCodeActionProvider,
  type C4visualLspContext,
  createC4visualLspServices,
  type LspDiagnostic,
  toLspDiagnostic,
} from "../src/lsp/index.js";
import { link } from "./link-helpers.js";

// Quick fixes: a local element offers promote (C4V-LOC-001) and map (C4V-LOC-002), a
// reference finding its suggestion ("did you mean"), each as targeted text edits. The findings
// are LSP diagnostics as `publishWorkspaceDiagnostics` sends them: the REF ones from the linking
// checks here, the LOC ones (model rules, run by the engine) written as the engine reports them.

const DEPARTMENT = "departments/einkauf/einkauf.c4v";
const SYSTEMS = "catalog/systems.c4v";

const FILES: Readonly<Record<string, string>> = {
  [SYSTEMS]: `system erp "ERP" {
  module pps "PPS"
}

system dms "DMS" {} // Dokumente
`,
  [DEPARTMENT]: `department einkauf "Einkauf" {
  role einkaeufer "Einkäufer" { uses erp.ppz, liste, dokumente }

  // Excel-Liste der Lieferanten
  local system liste "Liste.xlsx" {
    description "Lieferanten"
  }

  local system dokumente "DMS" {}
}
`,
};

interface Workspace {
  readonly provider: C4visualCodeActionProvider;
  /** The linking checks' findings as LSP diagnostics, by file. */
  readonly published: ReadonlyMap<string, readonly LspDiagnostic[]>;
  document(file: string): LangiumDocument;
  /** The quick fixes for `diagnostics` in `file`. */
  actions(
    file: string,
    diagnostics: readonly LspDiagnostic[],
    only?: string[],
  ): C4visualCodeAction[];
  /** Every file's text after applying `action`'s `changes`. */
  applied(action: C4visualCodeAction): Record<string, string>;
}

async function workspace(
  files: Readonly<Record<string, string>> = FILES,
  context: C4visualLspContext = {},
  initialize?: InitializeParams,
): Promise<Workspace> {
  const services = createC4visualLspServices(context);
  if (initialize !== undefined) await services.shared.lsp.LanguageServer.initialize(initialize);
  const session = createWorkspaceSession({ shared: services.shared });
  const { linked } = await session.load(Object.entries(files));
  const published = new Map<string, LspDiagnostic[]>();
  for (const diagnostic of linked.diagnostics) {
    const file = diagnostic.source?.file ?? "";
    published.set(file, [
      ...(published.get(file) ?? []),
      toLspDiagnostic(diagnostic, ({ code }) => code),
    ]);
  }
  const provider = services.C4visual.lsp.CodeActionProvider as C4visualCodeActionProvider;
  const document = (file: string) => {
    const found = services.shared.workspace.LangiumDocuments.getDocument(
      workspaceDocumentUri(file),
    );
    if (found === undefined) throw new Error(`no document ${file}`);
    return found;
  };
  return {
    provider,
    published,
    document,
    actions(file, diagnostics, only) {
      const start = { line: 0, character: 0 };
      const params: CodeActionParams = {
        textDocument: { uri: workspaceDocumentUri(file).toString() },
        range: { start, end: start },
        context: { diagnostics: [...diagnostics], ...(only === undefined ? {} : { only }) },
      };
      return provider.getCodeActions(document(file), params);
    },
    applied(action) {
      const texts: Record<string, string> = { ...files };
      for (const [uri, edits] of Object.entries(action.edit.changes ?? {})) {
        const file = workspaceFilePath(URI.parse(uri));
        if (file === undefined) throw new Error(`not a workspace URI: ${uri}`);
        texts[file] = applyTextEdits(texts[file] ?? "", edits);
      }
      return texts;
    },
  };
}

/** A finding of a model rule (as the engine reports it) on `element`'s declaration line. */
function finding(
  code: Diagnostic["code"],
  params: Diagnostic["params"],
  line: number,
  severity: Diagnostic["severity"] = "warning",
): LspDiagnostic {
  return toLspDiagnostic(
    {
      code,
      severity,
      params,
      source: {
        file: DEPARTMENT,
        range: { start: { line, character: 2 }, end: { line: line + 2, character: 3 } },
      },
    },
    ({ code: own }) => own,
  );
}

const PROMOTE_LISTE = finding(
  "C4V-LOC-001",
  { element: "element:einkauf.liste", department: "org:einkauf" },
  4,
);
const MAP_DOKUMENTE = finding(
  "C4V-LOC-002",
  { element: "element:einkauf.dokumente", catalogElement: "element:dms" },
  8,
);

describe("quick fixes", () => {
  test("are C4visual's provider", async () => {
    const { provider } = await workspace();
    expect(provider).toBeInstanceOf(C4visualCodeActionProvider);
  });

  test("an unresolved reference offers its suggestion, one edit of its text", async () => {
    const ws = await workspace();
    const unresolved = (ws.published.get(DEPARTMENT) ?? []).filter(
      ({ code }) => code === "C4V-REF-001",
    );
    expect(unresolved.map(({ data }) => data)).toEqual([
      {
        params: { reference: "erp.ppz", prefix: "element:erp", suggestion: "erp.pps" },
        target: "role:einkauf.einkaeufer",
      },
    ]);
    const [action, ...more] = ws.actions(DEPARTMENT, unresolved);
    expect(more).toEqual([]);
    expect(action).toMatchObject({
      title: "erp.ppz → erp.pps",
      kind: "quickfix",
      isPreferred: true,
      diagnostics: unresolved,
    });
    expect(action?.edit.changes).toEqual({
      [workspaceDocumentUri(DEPARTMENT).toString()]: [
        {
          range: { start: { line: 1, character: 37 }, end: { line: 1, character: 44 } },
          newText: "erp.pps",
        },
      ],
    });
    const texts = ws.applied(action as C4visualCodeAction);
    expect(texts[DEPARTMENT]).toBe(
      (FILES[DEPARTMENT] ?? "").replace("uses erp.ppz,", "uses erp.pps,"),
    );
    expect(texts[SYSTEMS]).toBe(FILES[SYSTEMS]);
  });

  test("a local element offers promote: moved to the catalog, references kept, keys renamed", async () => {
    const ws = await workspace();
    const [action, ...more] = ws.actions(DEPARTMENT, [PROMOTE_LISTE]);
    expect(more).toEqual([]);
    expect(action).toMatchObject({
      title: "promoteLocal element:einkauf.liste",
      kind: "quickfix",
      diagnostics: [PROMOTE_LISTE],
    });
    expect(action?.isPreferred).toBeUndefined();
    expect(action?.edit.renamedKeys).toEqual({ "element:einkauf.liste": "element:liste" });
    const texts = ws.applied(action as C4visualCodeAction);
    expect(texts[DEPARTMENT]).toBe(`department einkauf "Einkauf" {
  role einkaeufer "Einkäufer" { uses erp.ppz, liste, dokumente }

  local system dokumente "DMS" {}
}
`);
    // After `erp`, the greatest smaller system id.
    expect(texts[SYSTEMS]).toBe(`system erp "ERP" {
  module pps "PPS"
}

// Excel-Liste der Lieferanten
system liste "Liste.xlsx" {
  description "Lieferanten"
  owner einkauf
}

system dms "DMS" {} // Dokumente
`);
  });

  test("a local like a catalog element offers map: references rewritten, the local gone", async () => {
    const ws = await workspace();
    const actions = ws.actions(DEPARTMENT, [MAP_DOKUMENTE]);
    expect(actions.map(({ title }) => title)).toEqual([
      "mapLocal element:einkauf.dokumente → element:dms",
    ]);
    const [action] = actions;
    // `{ local → target }` is no rename a save may carry: the target existed before.
    expect(action?.edit.renamedKeys).toBeUndefined();
    const texts = ws.applied(action as C4visualCodeAction);
    expect(texts[DEPARTMENT]).toBe(`department einkauf "Einkauf" {
  role einkaeufer "Einkäufer" { uses erp.ppz, liste, dms }

  // Excel-Liste der Lieferanten
  local system liste "Liste.xlsx" {
    description "Lieferanten"
  }
}
`);
    expect(texts[SYSTEMS]).toBe(FILES[SYSTEMS]);
  });

  test("titles come from codeActionTitle; each fix once, in the order of the findings", async () => {
    const ws = await workspace(FILES, {
      codeActionTitle: (fix) => `${fix.fix}!`,
    });
    const reference = (ws.published.get(DEPARTMENT) ?? []).filter(
      ({ code }) => code === "C4V-REF-001",
    );
    const actions = ws.actions(DEPARTMENT, [
      MAP_DOKUMENTE,
      PROMOTE_LISTE,
      ...reference,
      PROMOTE_LISTE,
    ]);
    expect(actions.map(({ title }) => title)).toEqual([
      "mapLocal!",
      "promoteLocal!",
      "replaceReference!",
    ]);
  });

  test("a refused plan, a stale finding, another source or kind offers nothing", async () => {
    const ws = await workspace({
      ...FILES,
      [SYSTEMS]: `${FILES[SYSTEMS]}system liste "Andere Liste" {}\n`,
    });
    // `liste` is taken in the catalog: promoteLocal refuses with `id_taken`.
    expect(ws.actions(DEPARTMENT, [PROMOTE_LISTE])).toEqual([]);
    // The local is gone (a finding older than the text): not_found.
    const gone = finding("C4V-LOC-001", { element: "element:einkauf.fehlt" }, 4);
    expect(ws.actions(DEPARTMENT, [gone])).toEqual([]);
    // No reference has the finding's range any more.
    const stale = finding("C4V-REF-001", { reference: "erp.ppz", suggestion: "erp.pps" }, 3);
    expect(ws.actions(DEPARTMENT, [stale])).toEqual([]);
    // Not the engine's finding, or only refactorings asked for.
    expect(ws.actions(DEPARTMENT, [{ ...MAP_DOKUMENTE, source: "other" }])).toEqual([]);
    expect(ws.actions(DEPARTMENT, [MAP_DOKUMENTE], ["refactor"])).toEqual([]);
    expect(ws.actions(DEPARTMENT, [MAP_DOKUMENTE], ["quickfix"])).toHaveLength(1);
  });

  test("while the host could not read a file, only the fix within the file is offered", async () => {
    let unreadable: string | undefined = "departments/vertrieb/vertrieb.c4v";
    const ws = await workspace(FILES, { unreadableFile: () => unreadable });
    const findings = [PROMOTE_LISTE, MAP_DOKUMENTE, ...(ws.published.get(DEPARTMENT) ?? [])];
    const offered = () => ws.actions(DEPARTMENT, findings).map(({ title }) => title);
    const suggestion = "erp.ppz → erp.pps";
    expect(offered()).toEqual([suggestion]);
    unreadable = undefined;
    expect(offered()).toHaveLength(3);
    expect(offered()).toContain(suggestion);
  });

  test("a promote into a new catalog file needs a client that creates files", async () => {
    const files = {
      [DEPARTMENT]: `department einkauf "Einkauf" {
  local system liste "Liste.xlsx" {}
}
`,
    };
    const promote = finding("C4V-LOC-001", { element: "element:einkauf.liste" }, 1);
    const without = await workspace(files);
    expect(without.actions(DEPARTMENT, [promote])).toEqual([]);

    const ws = await workspace(
      files,
      {},
      {
        processId: null,
        rootUri: null,
        capabilities: {
          workspace: { workspaceEdit: { documentChanges: true, resourceOperations: ["create"] } },
        },
      },
    );
    const [action] = ws.actions(DEPARTMENT, [promote]);
    const start = { line: 0, character: 0 };
    expect(action?.edit.changes).toBeUndefined();
    expect(action?.edit.documentChanges).toEqual([
      { kind: "create", uri: workspaceDocumentUri(SYSTEMS).toString() },
      {
        textDocument: { uri: workspaceDocumentUri(SYSTEMS).toString(), version: null },
        edits: [
          {
            range: { start, end: start },
            newText: 'system liste "Liste.xlsx" { owner einkauf }\n',
          },
        ],
      },
      {
        textDocument: { uri: workspaceDocumentUri(DEPARTMENT).toString(), version: null },
        edits: [
          {
            range: { start: { line: 1, character: 0 }, end: { line: 2, character: 0 } },
            newText: "",
          },
        ],
      },
    ]);
    expect(action?.edit.renamedKeys).toEqual({ "element:einkauf.liste": "element:liste" });
  });
});

describe("„Prozess löschen“ (#264): a refactoring on a process's header line", () => {
  const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
  const PROCESSES: Readonly<Record<string, string>> = {
    [VERTRIEB]: `department vertrieb "Vertrieb" {
  process angebot "Angebot" {
    triggers testprozess
  }

  process testprozess "Testprozess" {
    bpmn "processes/test.bpmn"
    step pruefen {}
  }
}
`,
  };
  const at = (ws: Workspace, line: number, only?: string[], character = 4) =>
    ws.provider.getCodeActions(ws.document(VERTRIEB), {
      textDocument: { uri: workspaceDocumentUri(VERTRIEB).toString() },
      range: { start: { line, character }, end: { line, character } },
      context: { diagnostics: [], ...(only === undefined ? {} : { only }) },
    });

  test("removes the process and the own department's references", async () => {
    const ws = await workspace(PROCESSES, {
      codeActionTitle: (fix) => (fix.fix === "removeProcess" ? `Löschen ${fix.process}` : ""),
    });
    expect(at(ws, 2)).toEqual([]);
    expect(at(ws, 5, ["quickfix"])).toEqual([]);
    const incomplete = await workspace(PROCESSES, { unreadableFile: () => "departments/a/a.c4v" });
    expect(at(incomplete, 5, ["refactor"])).toEqual([]);
    const [action, ...more] = at(ws, 5, ["refactor"]);
    expect(more).toEqual([]);
    expect(action?.title).toBe("Löschen process:testprozess");
    expect(action?.kind).toBe("refactor");
    // Without a client that deletes files, the diagram stays (C4V-PR-008 then names it).
    expect(
      ws.applied(action as C4visualCodeAction)[VERTRIEB],
    ).toBe(`department vertrieb "Vertrieb" {
  process angebot "Angebot" {
  }
}
`);
  });

  test("is offered for the only process a document describes: the document stays (#562)", async () => {
    const ws = await workspace({
      [VERTRIEB]: `department vertrieb "Vertrieb" {
  process ziel "Ziel" {
    step a "A" { manual }
  }

  document anleitung "Anleitung" {
    kind work_instruction
    file "anleitung.md"
    // Der erste Schritt.
    describes ziel step "a"
  }
}
`,
    });
    const [action] = at(ws, 1, ["refactor"]);
    const after = ws.applied(action as C4visualCodeAction);
    expect(after[VERTRIEB]).toBe(`department vertrieb "Vertrieb" {
  document anleitung "Anleitung" {
    kind work_instruction
    file "anleitung.md"
    // Der erste Schritt.
  }
}
`);
    expect((await link(after)).diagnostics).toEqual([]);
  });

  test("clears the `calls` of the own department's steps, not another department's", async () => {
    const LOGISTIK = "departments/logistik/logistik.c4v";
    const logistik =
      'department logistik "Logistik" {\n  process l "L" {\n    step s "S" { calls ziel }\n  }\n}\n';
    const ws = await workspace({
      [VERTRIEB]: `department vertrieb "Vertrieb" {
  process ziel "Ziel" {}
  process angebot "Angebot" {
    step a "A" {
      manual
      calls ziel
    }
  }
}
`,
      [LOGISTIK]: logistik,
    });
    const [action] = at(ws, 1, ["refactor"]);
    const after = ws.applied(action as C4visualCodeAction);
    expect(after[VERTRIEB]).toBe(`department vertrieb "Vertrieb" {
  process angebot "Angebot" {
    step a "A" {
      manual
    }
  }
}
`);
    expect(after[LOGISTIK] ?? logistik).toBe(logistik);
  });

  test("compact declarations remove only the process at the cursor and its diagram", async () => {
    const text =
      'department vertrieb "Vertrieb" { process first "First" { bpmn "first.bpmn" } process second "Second" { bpmn "second.bpmn" triggers first } }';
    const ws = await workspace(
      { [VERTRIEB]: text },
      {},
      {
        processId: null,
        rootUri: null,
        capabilities: {
          workspace: { workspaceEdit: { documentChanges: true, resourceOperations: ["delete"] } },
        },
      },
    );
    for (const [target, remaining] of [
      ["first", "second"],
      ["second", "first"],
    ] as const) {
      const actions = at(ws, 0, ["refactor"], text.indexOf(target));
      expect(actions.map((action) => action.title)).toEqual([`removeProcess process:${target}`]);
      const changes = actions[0]?.edit.documentChanges ?? [];
      expect(changes).toHaveLength(2);
      const edit = changes[0];
      if (!edit || !("textDocument" in edit)) throw new Error("Missing process text edit");
      if (!edit.edits.every((change) => "newText" in change))
        throw new Error("Unexpected snippet edit");
      const after = applyTextEdits(text, edit.edits);
      expect(after).toContain(`process ${remaining}`);
      expect(after).not.toContain(`process ${target}`);
      expect(after).not.toContain("triggers first");
      expect(changes[1]).toMatchObject({
        kind: "delete",
        uri: workspaceDocumentUri(`departments/vertrieb/${target}.bpmn`).toString(),
      });
    }
    expect(at(ws, 0, ["refactor"], text.indexOf("triggers"))).toEqual([]);
  });

  test("a client that deletes files also gets the diagram's DeleteFile", async () => {
    const ws = await workspace(
      PROCESSES,
      {},
      {
        processId: null,
        rootUri: null,
        capabilities: {
          workspace: {
            workspaceEdit: { documentChanges: true, resourceOperations: ["create", "delete"] },
          },
        },
      },
    );
    const [action] = at(ws, 5);
    expect(action?.edit.changes).toBeUndefined();
    expect(action?.edit.documentChanges?.at(-1)).toEqual({
      kind: "delete",
      uri: workspaceDocumentUri("departments/vertrieb/processes/test.bpmn").toString(),
      options: { ignoreIfNotExists: true },
    });
  });

  // #303: after error recovery a `bpmn` statement exists without its path.
  const DELETES: InitializeParams = {
    processId: null,
    rootUri: null,
    capabilities: {
      workspace: { workspaceEdit: { documentChanges: true, resourceOperations: ["delete"] } },
    },
  };

  test("a `bpmn` statement without its path yet keeps the other quick fixes (#303)", async () => {
    const ws = await workspace(
      {
        [VERTRIEB]: `department vertrieb "Vertrieb" {
  process angebot "Angebot" {
    triggers testprozes
  }

  process testprozess "Testprozess" {
    bpmn
    step pruefen {}
  }
}
`,
      },
      {},
      DELETES,
    );
    const diagnostics = (ws.published.get(VERTRIEB) ?? []).filter(
      ({ code }) => code === "C4V-REF-001",
    );
    expect(diagnostics).toHaveLength(1);
    const actions = ws.provider.getCodeActions(ws.document(VERTRIEB), {
      textDocument: { uri: workspaceDocumentUri(VERTRIEB).toString() },
      range: { start: { line: 5, character: 4 }, end: { line: 5, character: 4 } },
      context: { diagnostics: [...diagnostics] },
    });
    // The reference's suggestion; no „Prozess löschen“ in a file with a syntax error.
    expect(actions.map((action) => action.kind)).toEqual(["quickfix"]);
    expect(at(ws, 5, ["refactor"])).toEqual([]);
  });
});
