// The working-copy worker's handler, driven directly: its results equal compile() of the working
// copy's files, updates are debounced and coalesced, a deleted file's references become REF-001,
// messages are rendered in the UI locale (as the page renders them), and an apply runs edit
// operations in order with the updates.
import { createHash } from "node:crypto";
import type { Audience } from "@c4visual/api-contract";
import { diagnosticTexts } from "@c4visual/diagnostic-text";
import { type CompileResult, type Compiler, compile, createCompiler } from "@c4visual/engine";
import type { Locale } from "@c4visual/i18n";
import type { Diagnostic, EditOperation, FileSet } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { diagnosticLabels, diagnosticMessage } from "../src/features/diagnostics/render";
import { documentListOf, writtenDocument } from "../src/features/editor/store-documents";
import { conflictingPaths, PendingChanges } from "../src/features/working-copy/worker/changes";
import { createWorkingCopyHandler } from "../src/features/working-copy/worker/handler";
import type {
  RenderSettings,
  WorkingCopyChange,
  WorkingCopyResponse,
} from "../src/features/working-copy/worker/protocol";
import { compiledExample, EXAMPLE_DOCUMENT_LIST, EXAMPLE_FILES } from "./example";

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const SYSTEMS = "catalog/systems.c4v";
const ACTORS = "catalog/actors.c4v";

function settings(locale: Locale, audience: Audience = "keyuser"): RenderSettings {
  return { texts: diagnosticTexts(locale), audience };
}

/** The page's renderer in the page's locale. */
function pageMessages(result: CompileResult, locale: Locale, audience: Audience): string[] {
  const labels = diagnosticLabels(result.model, audience);
  return result.diagnostics.map((diagnostic) => diagnosticMessage(locale, diagnostic, labels));
}

/** The files after a change, as the working copy holds them. */
function applied(files: FileSet, change: WorkingCopyChange): FileSet {
  const next = new Map(files);
  for (const path of change.delete ?? []) next.delete(path);
  for (const [path, content] of change.upsert ?? []) next.set(path, content);
  return next;
}

function withoutMessages(response: WorkingCopyResponse | undefined): Diagnostic[] {
  if (response?.type !== "compiled") throw new Error(`expected compiled, got ${response?.type}`);
  return response.diagnostics.map(({ message: _message, ...diagnostic }) => diagnostic);
}

/** A compiler that counts its calls and can hold an update until the test releases it. */
function countingCompiler(): {
  compiler: Compiler;
  calls: string[];
  hold(): { started: Promise<void>; release(): void };
} {
  const inner = createCompiler();
  const calls: string[] = [];
  let gate: { started: () => void; released: Promise<void> } | undefined;
  const compiler: Compiler = {
    session: inner.session,
    files: () => inner.files(),
    load(files, documents) {
      calls.push("load");
      return inner.load(files, documents);
    },
    async update(change) {
      calls.push(
        `update ${[...(change.upsert ?? [])].length}+${[...(change.delete ?? [])].length}`,
      );
      const held = gate;
      gate = undefined;
      if (held !== undefined) {
        held.started();
        await held.released;
      }
      return inner.update(change);
    },
  };
  return {
    compiler,
    calls,
    hold() {
      let started!: () => void;
      let release!: () => void;
      const startedPromise = new Promise<void>((resolve) => {
        started = resolve;
      });
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      gate = { started, released };
      return { started: startedPromise, release };
    },
  };
}

function setup(options: { debounceMs?: number; compiler?: Compiler } = {}) {
  const posted: WorkingCopyResponse[] = [];
  const handler = createWorkingCopyHandler((response) => posted.push(response), {
    debounceMs: options.debounceMs ?? 0,
    ...(options.compiler === undefined ? {} : { compiler: options.compiler }),
  });
  return { handler, posted };
}

describe("working-copy handler", () => {
  test("equals compile() after a load and after each change, with the page's messages", async () => {
    const { handler, posted } = setup();
    handler.handle({
      type: "load",
      version: 1,
      files: EXAMPLE_FILES,
      documents: EXAMPLE_DOCUMENT_LIST,
      render: settings("de"),
    });
    await handler.idle();
    const loaded = posted.at(-1);
    expect(loaded).toMatchObject({ type: "compiled", version: 1 });
    expect(loaded?.type === "compiled" && loaded.result).toStrictEqual(await compiledExample());

    const vertrieb = EXAMPLE_FILES.get(VERTRIEB) ?? "";
    const change: WorkingCopyChange = {
      upsert: [[VERTRIEB, vertrieb.replace("uses ", "uses unbekannt, ")]],
    };
    handler.handle({ type: "update", version: 2, change });
    await handler.idle();
    const answer = posted.at(-1);
    if (answer?.type !== "compiled") throw new Error("expected a compile");
    expect(answer.version).toBe(2);
    const expected = await compile(applied(EXAMPLE_FILES, change), EXAMPLE_DOCUMENT_LIST);
    expect(answer.result).toStrictEqual(expected);
    expect(answer.result.diagnostics.some((d) => d.params.reference === "unbekannt")).toBe(true);
    // The diagnostics are the result's, in its order, each with the page's message.
    expect(withoutMessages(answer)).toStrictEqual(answer.result.diagnostics);
    expect(answer.diagnostics.map((d) => d.message)).toEqual(
      pageMessages(answer.result, "de", "keyuser"),
    );
  });

  test("coalesces updates: those within the debounce and those during a compile", async () => {
    const counting = countingCompiler();
    const { handler, posted } = setup({ debounceMs: 5, compiler: counting.compiler });
    handler.handle({
      type: "load",
      version: 1,
      files: EXAMPLE_FILES,
      documents: EXAMPLE_DOCUMENT_LIST,
      render: settings("de"),
    });
    await handler.idle();

    // Three updates in a row: one compile, answered as the last version.
    const extra = "departments/vertrieb/extra.c4v";
    const changes: WorkingCopyChange[] = [
      { upsert: [[extra, "department extra_a {}\n"]] },
      { upsert: [[extra, "department extra_b {}\n"]] },
      { delete: [ACTORS] },
    ];
    changes.forEach((change, index) => {
      handler.handle({ type: "update", version: 2 + index, change });
    });
    await handler.idle();
    expect(counting.calls).toEqual(["load", "update 1+1"]);
    expect(posted.map((answer) => answer.version)).toEqual([1, 4]);
    let files = changes.reduce(applied, EXAMPLE_FILES);
    expect(posted.at(-1)?.type === "compiled" && posted.at(-1)).toMatchObject({
      result: await compile(files, EXAMPLE_DOCUMENT_LIST),
    });

    // While a compile runs, the next updates wait and are compiled together after it.
    const held = counting.hold();
    handler.handle({ type: "update", version: 5, change: { upsert: [[ACTORS, "// leer\n"]] } });
    await held.started;
    handler.handle({ type: "update", version: 6, change: { delete: [extra] } });
    handler.handle({ type: "update", version: 7, change: { upsert: [[extra, "// neu\n"]] } });
    held.release();
    await handler.idle();
    expect(counting.calls.slice(2)).toEqual(["update 1+0", "update 1+0"]);
    expect(posted.map((answer) => answer.version)).toEqual([1, 4, 5, 7]);
    files = applied(applied(files, { upsert: [[ACTORS, "// leer\n"]] }), {
      upsert: [[extra, "// neu\n"]],
    });
    const last = posted.at(-1);
    expect(last?.type === "compiled" && last.result).toStrictEqual(
      await compile(files, EXAMPLE_DOCUMENT_LIST),
    );
  });

  test("a deleted file's references become C4V-REF-001", async () => {
    const { handler, posted } = setup();
    handler.handle({
      type: "load",
      version: 1,
      files: EXAMPLE_FILES,
      documents: EXAMPLE_DOCUMENT_LIST,
      render: settings("de"),
    });
    handler.handle({ type: "update", version: 2, change: { delete: [SYSTEMS] } });
    await handler.idle();
    const answer = posted.at(-1);
    if (answer?.type !== "compiled") throw new Error("expected a compile");
    expect(answer.version).toBe(2);
    const files = applied(EXAMPLE_FILES, { delete: [SYSTEMS] });
    expect(answer.result).toStrictEqual(await compile(files, EXAMPLE_DOCUMENT_LIST));
    const unresolved = answer.diagnostics.filter((d) => d.code === "C4V-REF-001");
    // The actor `kunde` uses the webshop, which only systems.c4v declared.
    const webshop = unresolved.find(
      (d) => d.source?.file === ACTORS && d.params.reference === "webshop",
    );
    expect(webshop?.severity).toBe("error");
    expect(webshop?.message).toBe("Unbekannter Verweis: „webshop“ wurde nicht gefunden.");
    expect(unresolved.some((d) => d.params.reference === "erp")).toBe(true);
    const before = await compiledExample();
    expect(before.diagnostics.filter((d) => d.code === "C4V-REF-001")).toHaveLength(0);
  });

  test("re-renders the last result in a new locale without compiling", async () => {
    const counting = countingCompiler();
    const { handler, posted } = setup({ compiler: counting.compiler });
    handler.handle({
      type: "load",
      version: 1,
      files: EXAMPLE_FILES,
      documents: EXAMPLE_DOCUMENT_LIST,
      render: settings("de"),
    });
    await handler.idle();
    handler.handle({ type: "locale", render: settings("en", "management") });
    await handler.idle();
    expect(counting.calls).toEqual(["load"]);
    const [german, english] = posted;
    if (german?.type !== "compiled" || english?.type !== "compiled") {
      throw new Error("expected two compiled answers");
    }
    expect(english.version).toBe(1);
    expect(english.result).toBe(german.result);
    expect(german.diagnostics.map((d) => d.message)).toEqual(
      pageMessages(german.result, "de", "keyuser"),
    );
    expect(english.diagnostics.map((d) => d.message)).toEqual(
      pageMessages(english.result, "en", "management"),
    );
    expect(english.diagnostics.map((d) => d.message)).not.toEqual(
      german.diagnostics.map((d) => d.message),
    );
    // Experts read DSL paths.
    handler.handle({ type: "locale", render: settings("en", "expert") });
    expect(posted.at(-1)?.type === "compiled" && posted.at(-1)).toMatchObject({ version: 1 });
    const expert = posted.at(-1);
    expect(expert?.type === "compiled" && expert.diagnostics.map((d) => d.message)).toEqual(
      pageMessages(english.result, "en", "expert"),
    );
  });

  test("refuses a change that upserts and deletes one path, and keeps the working copy", async () => {
    const counting = countingCompiler();
    const { handler, posted } = setup({ compiler: counting.compiler });
    handler.handle({
      type: "load",
      version: 1,
      files: EXAMPLE_FILES,
      documents: EXAMPLE_DOCUMENT_LIST,
      render: settings("de"),
    });
    handler.handle({
      type: "update",
      version: 2,
      change: { upsert: [[ACTORS, ""]], delete: [ACTORS] },
    });
    await handler.idle();
    expect(posted.map((answer) => [answer.type, answer.version])).toEqual([
      ["error", 2],
      ["compiled", 1],
    ]);
    expect(posted[0]).toMatchObject({ code: "invalidChange" });
    expect(counting.calls).toEqual(["load"]);
    expect(counting.compiler.files()).toStrictEqual(EXAMPLE_FILES);
  });

  test("a load drops the updates still waiting", async () => {
    const counting = countingCompiler();
    const { handler, posted } = setup({ debounceMs: 1000, compiler: counting.compiler });
    handler.handle({ type: "update", version: 1, change: { delete: [ACTORS] } });
    handler.handle({
      type: "load",
      version: 2,
      files: EXAMPLE_FILES,
      documents: EXAMPLE_DOCUMENT_LIST,
      render: settings("de"),
    });
    await handler.idle();
    expect(counting.calls).toEqual(["load"]);
    expect(posted.map((answer) => answer.version)).toEqual([2]);
    handler.dispose();
  });
});

describe("working-copy apply", () => {
  const BPMN = "departments/vertrieb/processes/order-to-cash.bpmn";
  const READS_KUNDE: EditOperation = {
    op: "linkStep",
    process: "process:o2c",
    step: "Task_Auftrag",
    reads: ["data:kunde"],
  };

  test("runs after the updates before it, writes the drawing first, and answers the compile", async () => {
    const counting = countingCompiler();
    const { handler, posted } = setup({ debounceMs: 1000, compiler: counting.compiler });
    handler.handle({
      type: "load",
      version: 1,
      files: EXAMPLE_FILES,
      documents: EXAMPLE_DOCUMENT_LIST,
      render: settings("de"),
    });
    await handler.idle();
    // Still waiting for its debounce: the apply compiles it first.
    const extra = "departments/vertrieb/extra.c4v";
    const update: WorkingCopyChange = { upsert: [[extra, "department extra_a {}\n"]] };
    handler.handle({ type: "update", version: 2, change: update });
    const drawing = `${EXAMPLE_FILES.get(BPMN) ?? ""}<!-- gezeichnet -->\n`;
    handler.handle({
      type: "apply",
      version: 3,
      operations: [READS_KUNDE],
      change: { upsert: [[BPMN, drawing]] },
    });
    await handler.idle();

    expect(counting.calls).toEqual(["load", "update 1+0", "update 2+0"]);
    expect(posted.map((answer) => [answer.type, answer.version])).toEqual([
      ["compiled", 1],
      ["compiled", 2],
      ["applied", 3],
    ]);
    const answer = posted.at(-1);
    if (answer?.type !== "applied") throw new Error("expected applied");
    expect([...answer.files.keys()].sort()).toEqual([BPMN, VERTRIEB]);
    expect(answer.deleted).toEqual([]);
    expect(answer.files.get(VERTRIEB)).toBe(
      (EXAMPLE_FILES.get(VERTRIEB) ?? "").replace(
        "      reads angebot, kunde\n",
        "      reads kunde\n",
      ),
    );
    const files = applied(applied(EXAMPLE_FILES, update), { upsert: [...answer.files] });
    expect(counting.compiler.files()).toStrictEqual(files);
    expect(answer.result).toStrictEqual(await compile(files, EXAMPLE_DOCUMENT_LIST));
    expect(answer.diagnostics.map((d) => d.message)).toEqual(
      pageMessages(answer.result, "de", "keyuser"),
    );
    // The Medienbruch at Task_Auftrag (angebot from crm to erp) is resolved.
    expect(answer.resolved.map((d) => d.code)).toContain("C4V-PR-003");
  });

  test("a refused operation leaves the working copy; no load is an error", async () => {
    const counting = countingCompiler();
    const { handler, posted } = setup({ compiler: counting.compiler });
    handler.handle({ type: "apply", version: 1, operations: [READS_KUNDE] });
    await handler.idle();
    expect(posted[0]).toMatchObject({ type: "error", version: 1, code: "failed" });

    const broken = new Map(EXAMPLE_FILES).set(
      VERTRIEB,
      `${EXAMPLE_FILES.get(VERTRIEB) ?? ""}\nrole kaputt "x" {\n`,
    );
    handler.handle({ type: "load", version: 2, files: broken, render: settings("de") });
    handler.handle({ type: "apply", version: 3, operations: [READS_KUNDE] });
    await handler.idle();
    expect(posted.at(-1)).toMatchObject({
      type: "refused",
      version: 3,
      failure: { reason: "file_has_errors" },
    });
    expect(counting.calls).toEqual(["load"]);
    expect(counting.compiler.files()).toStrictEqual(broken);
  });
});

describe("documents", () => {
  const TEXT = "catalog/anleitungen/edi.md";
  const DOCUMENT = "document:edi_stoerungen";
  const files: FileSet = new Map([
    ["c4visual.json", '{ "dslVersion": "0" }\n'],
    [
      "catalog/documents.c4v",
      'system erp "ERP" {\n}\ndocument edi_stoerungen "EDI-Störungen" {\n  kind system_guide\n  file "anleitungen/edi.md"\n  describes erp\n}\n',
    ],
  ]);
  /** The list with git's id of the stored text, as the server computes it for a commit. */
  const listOf = (text: string) => [
    {
      path: TEXT,
      id: createHash("sha1")
        .update(`blob ${Buffer.byteLength(text)}\0${text}`)
        .digest("hex"),
    },
  ];
  const contentOf = (response: WorkingCopyResponse | undefined) => {
    if (response === undefined || !("result" in response)) throw new Error("no compile");
    const element = response.result.model.elements[DOCUMENT];
    return element?.kind === "document" ? element.content : undefined;
  };

  test("a load, an update of the list alone and an apply compile with the newest ids", async () => {
    const { handler, posted } = setup();
    const [before] = listOf("alt\n");
    const render = settings("de");
    handler.handle({ type: "load", version: 1, files, documents: listOf("alt\n"), render });
    await handler.idle();
    expect(contentOf(posted.at(-1))).toBe(before?.id);

    // Unsaved text, as the page lists it: the id the server gives it once it is saved.
    const typed = writtenDocument(TEXT, "\ufeffneu mit ü\r\n");
    const documents = documentListOf(new Map([[TEXT, typed]])) ?? [];
    expect(documents).toEqual(listOf("neu mit ü\n"));
    handler.handle({ type: "update", version: 2, change: { documents } });
    await handler.idle();
    const answer = posted.at(-1);
    expect(contentOf(answer)).toBe(documents[0]?.id);
    expect(answer?.type === "compiled" && answer.result).toStrictEqual(
      await compile(files, documents),
    );

    handler.handle({
      type: "apply",
      version: 3,
      operations: [{ op: "setDescription", element: "element:erp", description: "Das ERP" }],
    });
    await handler.idle();
    expect(contentOf(posted.at(-1))).toBe(documents[0]?.id);

    // Another working copy without documents has none of the ones before.
    handler.handle({ type: "load", version: 4, files, render });
    await handler.idle();
    expect(contentOf(posted.at(-1))).toBeUndefined();
  });
});

describe("working-copy pieces", () => {
  test("PendingChanges folds changes: the last write of a path wins", () => {
    const pending = new PendingChanges();
    pending.add({
      upsert: [
        ["a", "1"],
        ["b", "1"],
      ],
    });
    pending.add({ delete: ["a", "c"] });
    pending.add({ upsert: [["c", "2"]] });
    expect(pending.toCompilerChange()).toEqual({
      upsert: [
        ["b", "1"],
        ["c", "2"],
      ],
      delete: ["a"],
    });
    const [older, newer] = [[{ path: "a.md", id: null }], [{ path: "b.md", id: null }]];
    pending.add({ documents: older });
    pending.add({ documents: newer });
    pending.add({ delete: ["b"] });
    expect(pending.toCompilerChange().documents).toBe(newer);
    expect(conflictingPaths({ upsert: [["a", ""]], delete: ["a", "b"] })).toEqual(["a"]);
  });
});
