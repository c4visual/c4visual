// The page side of the working-copy worker: the client through a fake Worker (structured clones,
// a crash) and on the main thread, and the useWorkingCopy hook, which in jsdom (no Worker) runs
// the handler in process.
import { diagnosticTexts } from "@c4visual/diagnostic-text";
import { compile } from "@c4visual/engine";
import type { FileSet } from "@c4visual/model";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { describe, expect, test } from "vitest";
import {
  createWorkingCopyClient,
  MAX_RESTARTS,
  RESTART_WINDOW_MS,
} from "../src/features/working-copy/client";
import { useWorkingCopy } from "../src/features/working-copy/use-working-copy";
import { createWorkingCopyHandler } from "../src/features/working-copy/worker/handler";
import {
  isJsonRpcMessage,
  type RenderSettings,
  type WorkingCopyRequest,
  type WorkingCopyResponse,
} from "../src/features/working-copy/worker/protocol";
import { createI18n } from "../src/i18n";
import { EXAMPLE_FILES } from "./example";

const SYSTEMS = "catalog/systems.c4v";
const ACTORS = "catalog/actors.c4v";

/** A tiny workspace: the actor uses a system of another file. */
const FILES: FileSet = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [SYSTEMS, 'system erp "ERP"\n'],
  [ACTORS, 'actor kunde "Kunde" {\n  uses erp\n}\n'],
]);

const GERMAN: RenderSettings = { texts: diagnosticTexts("de"), audience: "keyuser" };

const UNRESOLVED = "C4V-REF-001";

/** An edit operation of the example workspace: it rewrites `SYSTEMS`. */
const DESCRIBE_ERP = {
  op: "setDescription",
  element: "element:erp",
  description: "Das ERP",
} as const;

/** Whether an answer has a C4V-REF-001 (the tiny workspace has other findings too). */
function unresolved(response: WorkingCopyResponse | undefined): boolean {
  return response?.type === "compiled" && response.diagnostics.some((d) => d.code === UNRESOLVED);
}

/** A Worker that runs the real handler (no debounce), with structured clones both ways. */
class FakeWorker extends EventTarget {
  readonly received: WorkingCopyRequest[] = [];
  terminated = false;
  readonly handler = createWorkingCopyHandler(
    (response) => {
      this.dispatchEvent(new MessageEvent("message", { data: structuredClone(response) }));
    },
    { debounceMs: 0 },
  );

  postMessage(message: WorkingCopyRequest): void {
    const copy = structuredClone(message);
    this.received.push(copy);
    // The language server's JSON-RPC shares the channel; this fake has no language server.
    if (!isJsonRpcMessage(copy)) this.handler.handle(copy);
  }

  terminate(): void {
    this.terminated = true;
    this.handler.dispose();
  }

  crash(): void {
    this.dispatchEvent(new ErrorEvent("error", { message: "boom", cancelable: true }));
  }
}

function collect(client: ReturnType<typeof createWorkingCopyClient>): WorkingCopyResponse[] {
  const answers: WorkingCopyResponse[] = [];
  client.subscribe((answer) => answers.push(answer));
  return answers;
}

describe("working-copy client", () => {
  test("loads, updates and keeps the working-copy files", async () => {
    const workers: FakeWorker[] = [];
    const client = createWorkingCopyClient(() => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker as unknown as Worker;
    });
    const answers = collect(client);
    expect(client.load(FILES, GERMAN)).toBe(1);
    await workers[0]?.handler.idle();
    expect(answers.at(-1)).toMatchObject({ type: "compiled", version: 1 });
    expect(unresolved(answers.at(-1))).toBe(false);

    expect(client.update({ delete: [SYSTEMS] })).toBe(2);
    await workers[0]?.handler.idle();
    expect(answers.at(-1)).toMatchObject({ type: "compiled", version: 2 });
    expect(unresolved(answers.at(-1))).toBe(true);
    expect([...client.files().keys()]).toEqual(["c4visual.json", ACTORS]);
    expect(workers[0]?.received.map((message) => message.type)).toEqual(["load", "update"]);
    client.terminate();
    expect(workers[0]?.terminated).toBe(true);
  });

  test("replaces a crashed worker with one that loads the files as typed", async () => {
    const workers: FakeWorker[] = [];
    const client = createWorkingCopyClient(() => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker as unknown as Worker;
    });
    const answers = collect(client);
    client.load(FILES, GERMAN);
    client.update({ delete: [SYSTEMS] });
    await workers[0]?.handler.idle();
    workers[0]?.crash();
    expect(workers).toHaveLength(2);
    expect(workers[0]?.terminated).toBe(true);
    await workers[1]?.handler.idle();
    expect(answers.slice(-2)).toMatchObject([
      { type: "error", version: 2, code: "failed" },
      { type: "compiled", version: 3 },
    ]);
    expect(unresolved(answers.at(-1))).toBe(true);
    const reload = workers[1]?.received[0];
    expect(reload?.type === "load" && [...reload.files.keys()]).toEqual(["c4visual.json", ACTORS]);
    client.terminate();
  });

  test("a new worker gets the documents as last listed, a load without them none", async () => {
    const workers: FakeWorker[] = [];
    const client = createWorkingCopyClient(() => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker as unknown as Worker;
    });
    const loaded = [{ path: "catalog/a.md", id: "1".repeat(40) }];
    const changed = [{ path: "catalog/a.md", id: "2".repeat(40) }];
    client.load(FILES, GERMAN, loaded);
    client.update({ documents: changed });
    expect(client.documents()).toEqual(changed);
    await workers[0]?.handler.idle();
    workers[0]?.crash();
    expect(workers[1]?.received[0]).toMatchObject({ type: "load", documents: changed });
    client.load(FILES, GERMAN);
    expect(client.documents()).toBeUndefined();
    expect(workers[1]?.received.at(-1)).not.toHaveProperty("documents");
    await workers[1]?.handler.idle();
    client.terminate();
  });

  test("hands the language server's port of every worker to the language client", async () => {
    const workers: FakeWorker[] = [];
    const client = createWorkingCopyClient(() => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker as unknown as Worker;
    });
    const answers = collect(client);
    const ports: (MessagePort | undefined)[] = [];
    const stop = client.languageServer((port) => ports.push(port));
    expect(ports).toEqual([]);
    client.load(FILES, GERMAN);
    expect(ports).toHaveLength(1);
    const [first] = ports;
    if (first === undefined) throw new Error("no port");
    // JSON-RPC goes both ways on the worker's channel, apart from the working-copy protocol.
    const received: unknown[] = [];
    first.onmessage = (event) => received.push(event.data);
    const rpc = { jsonrpc: "2.0", id: 1, result: null };
    workers[0]?.dispatchEvent(new MessageEvent("message", { data: rpc }));
    expect(received).toEqual([rpc]);
    const initialized = { jsonrpc: "2.0", method: "initialized", params: {} };
    first.postMessage(initialized);
    expect(workers[0]?.received.at(-1)).toEqual(initialized);
    await workers[0]?.handler.idle();
    expect(answers.map(({ type }) => type)).toEqual(["compiled"]);

    // A late listener gets the running worker's port; a crash ends it and brings a new one.
    const late: (MessagePort | undefined)[] = [];
    const stopLate = client.languageServer((port) => late.push(port));
    expect(late).toEqual([first]);
    stopLate();
    workers[0]?.crash();
    expect(ports).toHaveLength(3);
    expect(ports[1]).toBeUndefined();
    expect(ports[2]).toBeDefined();
    expect(ports[2]).not.toBe(first);
    expect(late).toHaveLength(1);
    await workers[1]?.handler.idle();
    client.terminate();
    expect(ports).toHaveLength(4);
    expect(ports[3]).toBeUndefined();
    stop();
  });

  test("drops answers to versions before the last load", async () => {
    const worker = new FakeWorker();
    const client = createWorkingCopyClient(() => worker as unknown as Worker);
    const answers = collect(client);
    client.load(FILES, GERMAN);
    client.load(new Map([...FILES, [ACTORS, "// leer\n"]]), GERMAN);
    await worker.handler.idle();
    expect(answers.map((answer) => answer.version)).toEqual([2]);
    client.terminate();
  });

  test("an apply waits for the first load, follows its answer, and a load drops it", async () => {
    const worker = new FakeWorker();
    const client = createWorkingCopyClient(() => worker as unknown as Worker);
    const answers = collect(client);
    const describe = {
      op: "setDescription",
      element: "element:erp",
      description: "Das ERP",
    } as const;
    const first = client.apply([describe]);
    expect(worker.received).toEqual([]);
    client.load(EXAMPLE_FILES, GERMAN);
    expect(worker.received.map((message) => message.type)).toEqual(["load", "apply"]);
    const answer = await first;
    if (answer.type !== "applied") throw new Error(`expected applied, got ${answer.type}`);
    expect(answer.version).toBe(2);
    expect(answer.files.get(SYSTEMS)).toContain("Das ERP");
    expect(client.files().get(SYSTEMS)).toBe(answer.files.get(SYSTEMS));
    expect(answers.map((response) => response.type)).toEqual(["compiled", "applied"]);

    // A load replaces the working copy before the next apply is answered.
    const second = client.apply([{ ...describe, description: null }]);
    client.load(EXAMPLE_FILES, GERMAN);
    expect(await second).toEqual({ type: "dropped", version: 3 });
    await worker.handler.idle();
    expect(client.files()).toStrictEqual(EXAMPLE_FILES);
    client.terminate();
  });

  test("an apply waits for the first load also when the render settings came first", async () => {
    const worker = new FakeWorker();
    const client = createWorkingCopyClient(() => worker as unknown as Worker);
    // The hook hands over its settings on mount, before the files are there.
    client.setRender(GERMAN);
    const first = client.apply([DESCRIBE_ERP]);
    expect(worker.received).toEqual([]);
    client.load(EXAMPLE_FILES, GERMAN);
    expect(worker.received.map((message) => message.type)).toEqual(["load", "apply"]);
    const answer = await first;
    if (answer.type !== "applied") throw new Error(`expected applied, got ${answer.type}`);
    expect(answer.files.get(SYSTEMS)).toContain("Das ERP");
    client.terminate();
  });

  test("a late applied answer keeps the text of a change sent after the apply", async () => {
    const worker = new FakeWorker();
    const client = createWorkingCopyClient(() => worker as unknown as Worker);
    const answers = collect(client);
    client.load(EXAMPLE_FILES, GERMAN);
    const applied = client.apply([DESCRIBE_ERP]);
    const typed = `${EXAMPLE_FILES.get(SYSTEMS) ?? ""}// getippt\n`;
    const update = client.update({ upsert: [[SYSTEMS, typed]] });
    const answer = await applied;
    if (answer.type !== "applied") throw new Error(`expected applied, got ${answer.type}`);
    expect(answer.files.get(SYSTEMS)).toContain("Das ERP");
    await worker.handler.idle();
    // The worker ends with the change's text (sent after the apply), and so does the copy here.
    expect(answers.at(-1)).toMatchObject({ type: "compiled", version: update });
    expect(client.files().get(SYSTEMS)).toBe(typed);
    client.terminate();
  });

  test("a worker that keeps crashing is replaced at most MAX_RESTARTS times, until the next load", async () => {
    const workers: FakeWorker[] = [];
    let time = 0;
    const client = createWorkingCopyClient(
      () => {
        const worker = new FakeWorker();
        workers.push(worker);
        return worker as unknown as Worker;
      },
      { now: () => time },
    );
    const answers = collect(client);
    client.load(FILES, GERMAN);
    for (let crash = 0; crash < MAX_RESTARTS; crash += 1) workers.at(-1)?.crash();
    expect(workers).toHaveLength(1 + MAX_RESTARTS);
    // Crashes older than the window no longer count.
    time += RESTART_WINDOW_MS;
    for (let crash = 0; crash < MAX_RESTARTS; crash += 1) workers.at(-1)?.crash();
    expect(workers).toHaveLength(1 + 2 * MAX_RESTARTS);
    // One crash more within the window: no new worker.
    workers.at(-1)?.crash();
    expect(workers).toHaveLength(1 + 2 * MAX_RESTARTS);
    expect(workers.every((worker) => worker.terminated)).toBe(true);

    // Without a worker every change and apply is answered `failed` at once; nothing is started.
    const version = client.update({ delete: [SYSTEMS] });
    expect(answers.at(-1)).toMatchObject({ type: "error", version, code: "failed" });
    expect(await client.apply([DESCRIBE_ERP])).toMatchObject({
      type: "error",
      version: version + 1,
      code: "failed",
    });
    expect(workers).toHaveLength(1 + 2 * MAX_RESTARTS);
    expect([...client.files().keys()]).toEqual(["c4visual.json", ACTORS]);

    // A new load starts again.
    const loaded = client.load(FILES, GERMAN);
    expect(workers).toHaveLength(2 + 2 * MAX_RESTARTS);
    await workers.at(-1)?.handler.idle();
    expect(answers.at(-1)).toMatchObject({ type: "compiled", version: loaded });
    client.terminate();
  });

  test("runs the handler on the main thread without Worker support", async () => {
    const client = createWorkingCopyClient(() => undefined);
    const answers = collect(client);
    client.load(FILES, GERMAN);
    await waitFor(() => expect(answers).toHaveLength(1));
    const answer = answers[0];
    expect(answer?.type === "compiled" && answer.result).toStrictEqual(await compile(FILES));
    client.terminate();
  });
});

describe("useWorkingCopy", () => {
  test("compiles in process in jsdom, follows changes and re-renders on a language switch", async () => {
    expect(typeof Worker).toBe("undefined");
    const i18n = createI18n("de");
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
    );
    const { result, unmount } = renderHook(
      () => useWorkingCopy({ files: FILES, audience: "keyuser" }),
      { wrapper },
    );
    expect(result.current.pending).toBe(true);
    await waitFor(() => expect(result.current.compiled?.version).toBe(1));
    expect(result.current.pending).toBe(false);
    expect(result.current.compiled?.result).toStrictEqual(await compile(FILES));

    act(() => result.current.update({ delete: [SYSTEMS] }));
    expect(result.current.version).toBe(2);
    expect(result.current.pending).toBe(true);
    await waitFor(() => expect(result.current.compiled?.version).toBe(2));
    const german = result.current.compiled?.diagnostics.find((d) => d.code === UNRESOLVED);
    expect(german?.params).toEqual({ reference: "erp" });
    const t = (lng: string) =>
      i18n.t(UNRESOLVED, { ns: "diagnostics", lng, replace: { reference: "erp" } } as never);
    expect(german?.message).toBe(t("de"));

    await act(() => i18n.changeLanguage("en"));
    const english = () =>
      result.current.compiled?.diagnostics.find((d) => d.code === UNRESOLVED)?.message;
    await waitFor(() => expect(english()).toBe(t("en")));
    expect(t("en")).not.toBe(t("de"));
    expect(result.current.compiled?.version).toBe(2);
    expect(result.current.files().has(SYSTEMS)).toBe(false);
    unmount();
  });

  test("is no longer pending once the reload after a worker crash is compiled", async () => {
    const i18n = createI18n("de");
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
    );
    const workers: FakeWorker[] = [];
    const factory = () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker as unknown as Worker;
    };
    const { result, unmount } = renderHook(
      () => useWorkingCopy({ files: FILES, audience: "keyuser", factory }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.compiled?.version).toBe(1));
    act(() => result.current.update({ delete: [SYSTEMS] }));
    await waitFor(() => expect(result.current.compiled?.version).toBe(2));

    act(() => workers[0]?.crash());
    expect(workers).toHaveLength(2);
    await waitFor(() => expect(result.current.compiled?.version).toBe(3));
    expect(result.current.version).toBe(3);
    expect(result.current.pending).toBe(false);
    expect(result.current.error).toBeUndefined();
    expect(result.current.compiled?.diagnostics.some((d) => d.code === UNRESOLVED)).toBe(true);

    act(() => result.current.update({ upsert: [[SYSTEMS, FILES.get(SYSTEMS) ?? ""]] }));
    expect(result.current.version).toBe(4);
    expect(result.current.pending).toBe(true);
    await waitFor(() => expect(result.current.compiled?.version).toBe(4));
    expect(result.current.pending).toBe(false);
    unmount();
  });

  test("reports a refused change without waiting for a compile", async () => {
    const i18n = createI18n("de");
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
    );
    const { result, unmount } = renderHook(
      () => useWorkingCopy({ files: FILES, audience: "expert" }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.compiled?.version).toBe(1));
    act(() => result.current.update({ upsert: [[ACTORS, ""]], delete: [ACTORS] }));
    await waitFor(() => expect(result.current.error?.code).toBe("invalidChange"));
    expect(result.current.pending).toBe(false);
    expect(result.current.compiled?.version).toBe(1);
    unmount();
  });

  test("never returns the compile of other files: none while the new ones load or are gone", async () => {
    const i18n = createI18n("de");
    const wrapper = ({ children }: { readonly children: ReactNode }) => (
      <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
    );
    const other: FileSet = new Map([...FILES, [SYSTEMS, 'system crm "CRM"\n']]);
    // Every render's files and compile, as a page reads them while it renders.
    const renders: { files: FileSet | undefined; erp: boolean | undefined }[] = [];
    const { result, rerender, unmount } = renderHook(
      ({ files }: { files: FileSet | undefined }) => {
        const workingCopy = useWorkingCopy({ files, audience: "expert" });
        const model = workingCopy.compiled?.result.model;
        renders.push({
          files,
          erp: model === undefined ? undefined : "element:erp" in model.elements,
        });
        return workingCopy;
      },
      { wrapper, initialProps: { files: FILES as FileSet | undefined } },
    );
    await waitFor(() => expect(result.current.compiled).toBeDefined());
    expect(renders.at(-1)?.erp).toBe(true);

    renders.length = 0;
    rerender({ files: undefined });
    expect(result.current.compiled).toBeUndefined();
    rerender({ files: other });
    await waitFor(() => expect(result.current.compiled).toBeDefined());
    // No render after the switch saw `erp` (the first files' compile).
    expect(renders.some((render) => render.erp === true)).toBe(false);
    expect(renders.at(-1)).toEqual({ files: other, erp: false });
    unmount();
  });
});
