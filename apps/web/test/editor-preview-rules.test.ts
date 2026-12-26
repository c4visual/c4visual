// The editor's live preview and diagnostics panel as pure rules (editor-live-preview): the page's
// audience and selection around previewTarget (which view a declaration gets, tested in
// packages/views/test/preview-target.test.ts), the preview staying while a key is typed, the
// synthetic commit of a compile, the panel's rows and where a row opens, and the declaration
// tracker on a fake client (only the newest answer counts). The request against the real language
// server is in test/editor-language-client.test.ts, the page in test/editor-preview.test.tsx.
import { PassThrough } from "node:stream";
import { DECLARATION_AT_REQUEST as DSL_DECLARATION_AT } from "@c4visual/dsl/lsp";
import type { CompanyModel, Diagnostic, ElementKey } from "@c4visual/model";
import { deriveView, drawnItem } from "@c4visual/views";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  LSPErrorCodes,
  type Message,
  type ProtocolConnection,
  ResponseError,
} from "vscode-languageserver-protocol";
import {
  createProtocolConnection,
  StreamMessageReader,
  StreamMessageWriter,
} from "vscode-languageserver-protocol/node";
import { deltaCounts, findingPlace, findingRows } from "../src/features/editor/findings-delta";
import {
  type CursorDeclaration,
  createDeclarationTracker,
} from "../src/features/editor/language-client/declaration-tracker";
import {
  createLanguageClient,
  type LanguageClient,
} from "../src/features/editor/language-client/lsp-client";
import { workingCopyCommit, workingCopyCompiled } from "../src/features/editor/live-preview";
import { nextPreview } from "../src/features/editor/preview";
import {
  createWorkingCopyStore,
  deleteFile,
  moveFile,
} from "../src/features/editor/working-copy-store";
import {
  DECLARATION_AT_REQUEST,
  type DeclarationAt,
  isDeclarationAt,
} from "../src/features/working-copy/worker/protocol";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";

const OPTIONS = { audience: "expert", ref: "main" } as const;

const result = await compiledExample();
const model: CompanyModel = result.model;

describe("the view of a declaration", () => {
  test("the signed-in audience is the view's (keyuser is spelled keyUser), with the ref", () => {
    const shown = nextPreview(undefined, { model }, "element:erp", {
      audience: "keyuser",
      ref: "scenario/x",
    });
    expect(shown?.target.request).toMatchObject({ audience: "keyUser", ref: "scenario/x" });
  });

  test("the selection is an item the graph draws, or none", () => {
    const target = nextPreview(undefined, { model }, "interface:crm_erp_kunde", OPTIONS)?.target;
    if (target === undefined) throw new Error("no target");
    const graph = deriveView(model, target.request, result.diagnostics);
    expect(drawnItem(graph, target.selection)).toBe("edge:interface:crm_erp_kunde");
    expect(drawnItem(graph, "edge:nothing")).toBeNull();
  });

  test("the preview stays with its compile while the newest model lacks the key", () => {
    const first = { model };
    const erp = nextPreview(undefined, first, "element:erp", OPTIONS);
    expect(erp?.target.key).toBe("element:erp");
    expect(erp?.source).toBe(first);
    // `element:er` is being typed: the model has no such element yet.
    expect(nextPreview(erp, first, "element:er" as ElementKey, OPTIONS)).toBe(erp);
    expect(nextPreview(erp, undefined, "element:crm", OPTIONS)).toBe(erp);
    // A newer compile without the key (renamed, deleted, not parsing): the last target with the
    // compile it was resolved against, whose model still has its focus.
    const { "element:erp": _erp, ...rest } = model.elements;
    const without = { model: { ...model, elements: rest } };
    expect(nextPreview(erp, without, "element:erp", OPTIONS)).toBe(erp);
    // The same target in a newer compile is the same object, so the request does not change.
    const newer = { model: { ...model } };
    const moved = nextPreview(erp, newer, "element:erp", OPTIONS);
    expect(moved?.target).toBe(erp?.target);
    expect(moved?.source).toBe(newer);
    expect(nextPreview(moved, newer, "element:erp", OPTIONS)).toBe(moved);
    expect(nextPreview(erp, first, "element:crm", OPTIONS)?.target.key).toBe("element:crm");
  });
});

describe("a compile as a commit of its own", () => {
  test("the view cache keys a compile by preview and version, never like a git id", () => {
    expect(workingCopyCommit(":r1:", 7)).toBe("working-copy::r1::7");
    expect(workingCopyCommit(":r1:", 7)).not.toMatch(/^[0-9a-f]{40}$/);
    const compiled = workingCopyCompiled(":r1:", { version: 3, result, diagnostics: [] });
    expect(compiled).toEqual({
      commit: "working-copy::r1::3",
      model: result.model,
      diagnostics: result.diagnostics,
      stepSequences: result.stepSequences,
      bpmnCoverage: result.bpmnCoverage,
    });
    expect(workingCopyCompiled(":r1:", undefined)).toBeUndefined();
  });
});

describe("the diagnostics panel's rows", () => {
  const SYSTEMS = "catalog/systems.c4v";
  const finding = (file: string, line: number, code = "C4V-SYS-002"): Diagnostic => ({
    code: code as Diagnostic["code"],
    severity: "info",
    params: {},
    source: {
      file,
      range: { start: { line, character: 2 }, end: { line, character: 5 } },
    },
  });
  const store = createWorkingCopyStore("main", {
    commit: EXAMPLE_COMMIT,
    files: [...EXAMPLE_FILES].map(([path, content]) => ({ path, content })),
  });

  test("a row opens its file at its range, 1-based; an empty range has no end", () => {
    expect(findingPlace(finding(SYSTEMS, 9), "introduced", store)).toEqual({
      path: SYSTEMS,
      at: { line: 10, column: 3 },
      end: { line: 10, column: 6 },
    });
    const empty = { line: 9, character: 2 };
    const atPoint = {
      ...finding(SYSTEMS, 9),
      source: { file: SYSTEMS, range: { start: empty, end: empty } },
    };
    expect(findingPlace(atPoint, "introduced", store)).toEqual({
      path: SYSTEMS,
      at: { line: 10, column: 3 },
    });
    expect(findingPlace({ ...finding(SYSTEMS, 0), source: undefined }, "unchanged", store)).toBe(
      undefined,
    );
  });

  test("a fixed finding of a moved file opens at its new path, of a deleted one not at all", () => {
    const moved = moveFile(store, SYSTEMS, "catalog/it-systems.c4v");
    if (!moved.ok) throw new Error("move refused");
    expect(findingPlace(finding(SYSTEMS, 3), "resolved", moved.store)?.path).toBe(
      "catalog/it-systems.c4v",
    );
    expect(findingPlace(finding(SYSTEMS, 3), "resolved", deleteFile(store, SYSTEMS))).toBe(
      undefined,
    );
  });

  test("Änderungen lists new then fixed; Alle every current finding, the new ones marked", () => {
    const kept = finding(SYSTEMS, 1, "C4V-IF-002");
    const added = finding(SYSTEMS, 2);
    const fixed = finding(SYSTEMS, 3, "C4V-PR-003");
    const delta = { introduced: [added], resolved: [fixed] };
    const states = (mode: "changes" | "all") =>
      findingRows(delta, [kept, added], mode, store).map(
        (row) => `${row.diagnostic.code} ${row.state}`,
      );
    expect(states("changes")).toEqual(["C4V-SYS-002 introduced", "C4V-PR-003 resolved"]);
    expect(states("all")).toEqual(["C4V-IF-002 unchanged", "C4V-SYS-002 introduced"]);
    expect(deltaCounts(delta)).toEqual({ errors: 0, introduced: 1, resolved: 1 });
    expect(
      deltaCounts({ introduced: [{ ...added, severity: "error" }, added], resolved: [] }),
    ).toEqual({ errors: 1, introduced: 2, resolved: 0 });
    // The panel cuts the list: a new error behind many new warnings still leads it.
    const blocking: Diagnostic = { ...added, severity: "error" };
    expect(
      findingRows({ introduced: [added, blocking], resolved: [] }, [], "changes", store).map(
        (row) => row.diagnostic.severity,
      ),
    ).toEqual(["error", added.severity]);
  });
});

describe("the declaration tracker", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const ERP: DeclarationAt = {
    key: "element:erp",
    kind: "system",
    range: { start: { line: 0, character: 0 }, end: { line: 9, character: 1 } },
  };
  const place = (line: number, path = "catalog/systems.c4v") => ({
    uri: `c4visual:/${path}`,
    path,
    position: { line, character: 0 },
    c4v: path.endsWith(".c4v"),
  });

  /** A client whose answers the test resolves by hand. */
  function fakeClient() {
    const asked: { line: number; answer: (value: DeclarationAt | null) => void }[] = [];
    const client = {
      declarationAt: (_uri: string, position: { line: number }) =>
        new Promise<DeclarationAt | null>((resolve) =>
          asked.push({ line: position.line, answer: resolve }),
        ),
    } as unknown as LanguageClient;
    return { client, asked };
  }

  test("asks once after a burst of moves and reports only the newest answer", async () => {
    const reported: CursorDeclaration[] = [];
    const tracker = createDeclarationTracker((found) => reported.push(found), { delayMs: 50 });
    const { client, asked } = fakeClient();
    tracker.connect(client);
    tracker.move(place(1));
    tracker.move(place(2));
    await vi.advanceTimersByTimeAsync(50);
    expect(asked.map(({ line }) => line)).toEqual([2]);

    tracker.refresh();
    await vi.advanceTimersByTimeAsync(50);
    expect(asked.map(({ line }) => line)).toEqual([2, 2]);
    // The older request answers last: dropped.
    asked[1]?.answer(ERP);
    asked[0]?.answer(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(reported).toEqual([{ path: "catalog/systems.c4v", declaration: ERP }]);
    tracker.dispose();
  });

  test("other files answer null without a request; a replaced client's answer is dropped", async () => {
    const reported: CursorDeclaration[] = [];
    const tracker = createDeclarationTracker((found) => reported.push(found), { delayMs: 10 });
    const first = fakeClient();
    tracker.connect(first.client);
    tracker.move(place(0, "c4visual.json"));
    await vi.advanceTimersByTimeAsync(10);
    expect(first.asked).toEqual([]);
    expect(reported).toEqual([{ path: "c4visual.json", declaration: null }]);

    tracker.move(place(3));
    await vi.advanceTimersByTimeAsync(10);
    const second = fakeClient();
    tracker.connect(second.client);
    first.asked[0]?.answer(ERP);
    await vi.advanceTimersByTimeAsync(10);
    // The new client is asked for the same place.
    second.asked[0]?.answer(null);
    await vi.advanceTimersByTimeAsync(0);
    expect(reported.slice(1)).toEqual([{ path: "catalog/systems.c4v", declaration: null }]);
    tracker.dispose();
  });

  /**
   * Answers that are no declaration: the cancelled request's `ResponseError` Langium
   * returns instead of throwing, the same as plain data (structured clone), objects without a key
   * or with one that is no model key.
   */
  const NOT_DECLARATIONS: readonly unknown[] = [
    new ResponseError(LSPErrorCodes.RequestCancelled, "The request has been cancelled."),
    { code: LSPErrorCodes.RequestCancelled, message: "The request has been cancelled." },
    { kind: "system", range: ERP.range },
    { key: 42, kind: "system", range: ERP.range },
    { key: "erp", kind: "system", range: ERP.range },
    { key: "element:erp", range: ERP.range },
    { key: "element:erp", kind: "system" },
    "element:erp",
  ];

  test("an answer that is no declaration counts as none", async () => {
    expect(NOT_DECLARATIONS.filter(isDeclarationAt)).toEqual([]);
    expect(isDeclarationAt(ERP)).toBe(true);

    const reported: CursorDeclaration[] = [];
    const tracker = createDeclarationTracker((found) => reported.push(found), { delayMs: 10 });
    const { client, asked } = fakeClient();
    tracker.connect(client);
    for (const [line, answer] of NOT_DECLARATIONS.entries()) {
      tracker.move(place(line));
      await vi.advanceTimersByTimeAsync(10);
      asked[line]?.answer(answer as DeclarationAt);
      await vi.advanceTimersByTimeAsync(0);
    }
    expect(reported).toEqual(
      NOT_DECLARATIONS.map(() => ({ path: "catalog/systems.c4v", declaration: null })),
    );
    // A declaration after them is reported as it came.
    tracker.move(place(20));
    await vi.advanceTimersByTimeAsync(10);
    asked[NOT_DECLARATIONS.length]?.answer(ERP);
    await vi.advanceTimersByTimeAsync(0);
    expect(reported.at(-1)).toEqual({ path: "catalog/systems.c4v", declaration: ERP });
    tracker.dispose();
  });

  test("the language client answers null for a result that is no declaration", async () => {
    vi.useRealTimers();
    let answer: unknown;
    const connection = {
      onNotification: () => ({ dispose() {} }),
      listen() {},
      sendRequest: async (type: unknown) =>
        type === DECLARATION_AT_REQUEST ? answer : { capabilities: {} },
      sendNotification: async () => {},
      dispose() {},
    } as unknown as ProtocolConnection;
    const client = createLanguageClient(connection);
    const position = { line: 0, character: 0 };
    for (const each of NOT_DECLARATIONS) {
      answer = each;
      expect(await client.declarationAt("c4visual:/catalog/systems.c4v", position)).toBeNull();
    }
    answer = ERP;
    expect(await client.declarationAt("c4visual:/catalog/systems.c4v", position)).toEqual(ERP);
    client.dispose();
  });

  test("the request without a token sends its position params as one object", async () => {
    vi.useRealTimers();
    const toServer = new PassThrough();
    const toClient = new PassThrough();
    const reader = new StreamMessageReader(toServer);
    const writer = new StreamMessageWriter(toClient);
    const sent: { method: string; params: unknown }[] = [];
    reader.listen((message) => {
      const request = message as unknown as { id?: number; method: string; params: unknown };
      if (request.id === undefined) return;
      sent.push({ method: request.method, params: request.params });
      const result = request.method === DECLARATION_AT_REQUEST ? ERP : { capabilities: {} };
      void writer.write({ jsonrpc: "2.0", id: request.id, result } as Message);
    });
    const client = createLanguageClient(
      createProtocolConnection(
        new StreamMessageReader(toClient),
        new StreamMessageWriter(toServer),
      ),
    );
    const position = { line: 3, character: 4 };
    expect(await client.declarationAt("c4visual:/catalog/systems.c4v", position)).toEqual(ERP);
    expect(sent.find(({ method }) => method === DECLARATION_AT_REQUEST)?.params).toEqual({
      textDocument: { uri: "c4visual:/catalog/systems.c4v" },
      position,
    });
    client.dispose();
    reader.dispose();
    writer.dispose();
  });

  test("the page's request name is the language server's", () => {
    expect(DECLARATION_AT_REQUEST).toBe(DSL_DECLARATION_AT);
  });
});
