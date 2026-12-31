// The view worker: the pure derive + layout function, the worker's message handling and the page
// side's client, driven through a fake Worker (jsdom has none).
import { type CompanyModel, diff, type ModelElement } from "@c4visual/model";
import {
  deriveView,
  layoutView,
  type ViewGraph,
  type ViewLabel,
  type ViewRequest,
} from "@c4visual/views";
import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { describe, expect, test, vi } from "vitest";
import { useViewGraph } from "../src/features/views/use-view-graph";
import {
  createViewWorkerClient,
  ViewDeriveError,
  viewWorker,
} from "../src/features/views/worker/client";
import { type DeriveInput, deriveAndLayout } from "../src/features/views/worker/derive";
import { createViewWorkerHandler } from "../src/features/views/worker/handler";
import { labelTextIn } from "../src/features/views/worker/label-text";
import type { ViewWorkerRequest, ViewWorkerResponse } from "../src/features/views/worker/protocol";
import { createI18n } from "../src/i18n";
import { createQueryClient } from "../src/lib/query-client";
import { exampleCompiled } from "./example";

const LANDSCAPE: ViewRequest = {
  type: "landscape",
  level: "L0",
  grouping: "isa95",
  audience: "management",
  filters: {},
  ref: "main",
};

const JOURNEY: ViewRequest = {
  type: "processJourney",
  focus: "process:o2c",
  audience: "keyUser",
  filters: {},
  ref: "main",
};

async function input(): Promise<DeriveInput> {
  const { model, diagnostics, stepSequences } = await exampleCompiled();
  return { model, diagnostics, stepSequences };
}

describe("deriveAndLayout", () => {
  test("a system's context is centred, a department's context layered", async () => {
    const data = await input();
    const derive = (request: ViewRequest) =>
      deriveView(data.model, request, data.diagnostics, { stepSequences: data.stepSequences });
    const system: ViewRequest = { ...LANDSCAPE, level: "L2", focus: "element:erp" };
    expect((await deriveAndLayout(data, system)).layout).toEqual(
      (await layoutView(derive(system), { arrangement: "centred" })).layout,
    );
    const department: ViewRequest = { ...LANDSCAPE, level: "L1", focus: "org:vertrieb" };
    expect((await deriveAndLayout(data, department)).layout).toEqual(
      (await layoutView(derive(department))).layout,
    );
  });

  test.each(["de", "en"] as const)(
    "Key-User finding tooltips use complete named diagnostic messages in %s",
    async (locale) => {
      const data = await input();
      const graph = await deriveAndLayout(data, JOURNEY, { locale });
      const badge = graph.badges.find(
        (badge) => badge.kind === "finding" && badge.code === "C4V-PR-003",
      );
      expect(badge?.label).toEqual({
        key: "views.badge.finding",
        params: { code: "C4V-PR-003", count: 1 },
      });
      if (badge?.kind !== "finding") throw new Error("Missing real process finding");
      expect(badge.title).toContain("Order-to-Cash");
      expect(badge.title).toContain("Angebot erstellen");
      expect(badge.title).not.toMatch(/Task_Angebot|Task_Auftrag/);
      expect(badge.title).toContain(
        locale === "de" ? "Medienbruch im Prozess" : "Manual handover (Medienbruch) in the process",
      );
      const expert = await deriveAndLayout(data, { ...JOURNEY, audience: "expert" }, { locale });
      expect(expert.badges.every((badge) => !("title" in badge))).toBe(true);
    },
  );

  test("derives the example landscape and lays it out, deterministically", async () => {
    const data = await input();
    const graph = await deriveAndLayout(data, LANDSCAPE);
    expect(graph.type).toBe("landscape");
    expect(graph.layout?.width).toBeGreaterThan(0);
    const erp = graph.nodes.find((node) => node.id === "element:erp");
    expect(erp?.layout).toMatchObject({ x: expect.any(Number), width: expect.any(Number) });
    expect(await deriveAndLayout(data, LANDSCAPE)).toEqual(graph);
  });

  test("uses the BPMN step order: the journey's steps follow order-to-cash.bpmn", async () => {
    const data = await input();
    const graph = await deriveAndLayout(data, JOURNEY);
    const steps = graph.journey?.steps.map((step) => step.id) ?? [];
    // The BPMN order has the events too; the steps are its tasks, in that order.
    const order = data.stepSequences["process:o2c"]?.order ?? [];
    expect(steps).toEqual(order.filter((id) => steps.includes(id)));
    expect(steps).toEqual([
      "Task_Angebot",
      "Task_Auftrag",
      "Task_Auftragsbestaetigung",
      "Task_Kommissionieren",
      "Task_Versand",
      "Task_Rechnung",
    ]);
    expect(graph.journey?.bpmnFile).toBe("departments/vertrieb/processes/order-to-cash.bpmn");
  });
});

describe("worker handler", () => {
  async function run(messages: readonly ViewWorkerRequest[]): Promise<ViewWorkerResponse[]> {
    const posted: ViewWorkerResponse[] = [];
    const handle = createViewWorkerHandler((response) => posted.push(response));
    for (const message of messages) await handle(message);
    return posted;
  }

  test("answers a derive of a loaded commit with the laid-out graph", async () => {
    const data = await input();
    const [answer] = await run([
      { type: "load", commit: "a", input: data },
      { type: "derive", id: 7, commit: "a", request: LANDSCAPE },
    ]);
    expect(answer?.type).toBe("graph");
    expect(answer?.id).toBe(7);
    expect(answer?.type === "graph" && answer.graph.layout).toBeTruthy();
  });

  test("reports view request errors with their code, and unknown commits", async () => {
    const data = await input();
    const answers = await run([
      { type: "load", commit: "a", input: data },
      { type: "derive", id: 1, commit: "a", request: { ...JOURNEY, focus: "process:nope" } },
      { type: "derive", id: 2, commit: "b", request: LANDSCAPE },
    ]);
    expect(answers).toEqual([
      { type: "error", id: 1, error: expect.objectContaining({ code: "focusNotFound" }) },
      { type: "error", id: 2, error: expect.objectContaining({ code: "notLoaded" }) },
    ]);
  });

  test("keeps the two most recently loaded commits", async () => {
    const data = await input();
    const answers = await run([
      { type: "load", commit: "a", input: data },
      { type: "load", commit: "b", input: data },
      { type: "load", commit: "c", input: data },
      { type: "derive", id: 1, commit: "a", request: LANDSCAPE },
      { type: "derive", id: 2, commit: "c", request: LANDSCAPE },
    ]);
    expect(answers.map((answer) => answer.type)).toEqual(["error", "graph"]);
  });
});

/** A Worker that runs the real handler, with structured clones in both directions. */
class FakeWorker extends EventTarget {
  readonly received: ViewWorkerRequest[] = [];
  terminated = false;
  private readonly handle = createViewWorkerHandler((response) => {
    this.dispatchEvent(new MessageEvent("message", { data: structuredClone(response) }));
  });

  postMessage(message: ViewWorkerRequest): void {
    const copy = structuredClone(message);
    this.received.push(copy);
    void this.handle(copy);
  }

  terminate(): void {
    this.terminated = true;
  }
}

describe("worker client", () => {
  test("sends the change overlay with the request; the commit is loaded once", async () => {
    const compiled = await exampleCompiled();
    const dms = compiled.model.elements["element:dms"] as ModelElement;
    const base: CompanyModel = {
      ...compiled.model,
      elements: {
        ...compiled.model.elements,
        "element:altsystem": { ...dms, key: "element:altsystem", name: "Altsystem" },
      } as CompanyModel["elements"],
    };
    const worker = new FakeWorker();
    const client = createViewWorkerClient(() => worker as unknown as Worker);
    const changes = { diff: diff(base, compiled.model), base };
    const [plain, compared] = await Promise.all([
      client.derive(compiled, LANDSCAPE),
      client.derive(compiled, LANDSCAPE, { changes }),
    ]);
    expect(plain.nodes.some((node) => node.change !== undefined)).toBe(false);
    expect(compared.nodes.find((node) => node.id === "element:altsystem")?.change).toBe("removed");
    expect(worker.received.map((message) => message.type)).toEqual(["load", "derive", "derive"]);
    expect(worker.received.map((message) => "changes" in message)).toEqual([false, false, true]);
  });

  test("loads a commit once, then sends only requests", async () => {
    const compiled = await exampleCompiled();
    const worker = new FakeWorker();
    const client = createViewWorkerClient(() => worker as unknown as Worker);
    const [landscape, journey] = await Promise.all([
      client.derive(compiled, LANDSCAPE),
      client.derive(compiled, JOURNEY),
    ]);
    expect(landscape.type).toBe("landscape");
    expect(journey.journey?.process).toBe("process:o2c");
    expect(worker.received.map((message) => message.type)).toEqual(["load", "derive", "derive"]);
  });

  test("loads a commit again after the worker dropped it", async () => {
    const compiled = await exampleCompiled();
    const worker = new FakeWorker();
    const client = createViewWorkerClient(() => worker as unknown as Worker);
    // What is loaded is asked here, so the view is a small one.
    for (const commit of ["a", "b", "c", "a"]) {
      await client.derive({ ...compiled, commit }, JOURNEY);
    }
    expect(worker.received.filter((message) => message.type === "load")).toHaveLength(4);
  });

  test("rejects with the error code of the worker", async () => {
    const compiled = await exampleCompiled();
    const client = createViewWorkerClient(() => new FakeWorker() as unknown as Worker);
    const failure = client.derive(compiled, { ...JOURNEY, focus: "process:nope" });
    await expect(failure).rejects.toBeInstanceOf(ViewDeriveError);
    await expect(failure).rejects.toMatchObject({ code: "focusNotFound" });
  });

  test("derives on the main thread without Worker support", async () => {
    const compiled = await exampleCompiled();
    const client = createViewWorkerClient(() => undefined);
    const graph = await client.derive(compiled, LANDSCAPE);
    expect(graph).toEqual(await deriveAndLayout(compiled, LANDSCAPE));
    await expect(
      client.derive(compiled, { ...JOURNEY, focus: "process:nope" }),
    ).rejects.toMatchObject({ code: "focusNotFound" });
  });

  test("fails pending derivations when stopped", async () => {
    const compiled = await exampleCompiled();
    const worker = new FakeWorker();
    const client = createViewWorkerClient(() => worker as unknown as Worker);
    const pending = client.derive(compiled, LANDSCAPE);
    client.terminate();
    await expect(pending).rejects.toMatchObject({ code: "failed" });
    expect(worker.terminated).toBe(true);
  });
});

// The layout sizes generated labels by their text in the page's language. The worker
// resolves them with its own i18next on the same resources as the page, and the page asks for
// the view again when the language changes.
describe("labels sized in the page's language", () => {
  const HEATMAP: ViewRequest = {
    type: "capabilityHeatmap",
    audience: "keyUser",
    colorBy: "coverage",
    filters: {},
    ref: "main",
  };

  /** The tiles whose bucket is "ein System" / "one system". */
  function singleTiles(graph: ViewGraph): string[] {
    const bucket = graph.heatmap?.buckets.find((candidate) => candidate.value === "single");
    return [...(bucket?.capabilities ?? [])];
  }

  const widthOf = (graph: ViewGraph, id: string) =>
    graph.nodes.find((node) => node.id === id)?.layout?.width ?? 0;

  test.each(["de", "en"] as const)("the worker's texts are the page's in %s", (locale) => {
    const page = createI18n(locale);
    const labels: ViewLabel[] = [
      { key: "views.heatmap.coverage.single" },
      { key: "views.landscape.edge.interfaces", params: { count: 3 } },
      { key: "views.badge.findings", params: { count: 1 } },
      { key: "views.badge.finding", params: { code: "C4V-MD-001", count: 2 } },
      { key: "lifecycle.active", params: { ns: "enums" } },
      { key: "views.badge.collapsed.asset", params: { count: 4 } },
      { key: "views.landscape.summary.leadingData", params: { count: 5 } },
      { text: "ERP" },
    ];
    // diagram-ui's `labelText`: the name, or the key's text with its params
    const t = page.t.bind(page) as unknown as (key: string, options?: object) => string;
    const shown = (label: ViewLabel) => ("text" in label ? label.text : t(label.key, label.params));
    for (const label of labels) expect(labelTextIn(locale)(label)).toBe(shown(label));
    expect(labelTextIn(locale)({ key: "views.heatmap.coverage.single" })).toBe(
      locale === "de" ? "ein System" : "one system",
    );
  });

  test("tiles are sized by their bucket in German and English, deterministically", async () => {
    const data = await input();
    const [nominal, german, english] = await Promise.all([
      deriveAndLayout(data, HEATMAP),
      deriveAndLayout(data, HEATMAP, { locale: "de" }),
      deriveAndLayout(data, HEATMAP, { locale: "en" }),
    ]);
    expect(await deriveAndLayout(data, HEATMAP, { locale: "de" })).toEqual(german);
    // the nominal lengths cover both languages; every tile of the map is as
    // wide as the widest needs, so a language changes them only where a bucket sets that width
    const tiles = singleTiles(nominal);
    expect(tiles.length).toBeGreaterThan(0);
    for (const tile of tiles) {
      expect(widthOf(german, tile), tile).toBeLessThanOrEqual(widthOf(nominal, tile));
      expect(widthOf(english, tile), tile).toBeLessThanOrEqual(widthOf(nominal, tile));
    }
  });

  test("the client sends the canvas the map is drawn in", async () => {
    const compiled = await exampleCompiled();
    const worker = new FakeWorker();
    const client = createViewWorkerClient(() => worker as unknown as Worker);
    const canvas = { width: 2400, height: 900 };
    const graph = await client.derive(compiled, HEATMAP, { locale: "de", ...canvas });
    expect(worker.received.at(-1)).toMatchObject({ type: "derive", locale: "de", ...canvas });
    expect(graph).toEqual(await deriveAndLayout(compiled, HEATMAP, { locale: "de", ...canvas }));
    expect(graph.layout?.width).toBeGreaterThan(2400 - 8);
  });

  test("the client sends the language with the request", async () => {
    const compiled = await exampleCompiled();
    const worker = new FakeWorker();
    const client = createViewWorkerClient(() => worker as unknown as Worker);
    const graph = await client.derive(compiled, HEATMAP, { locale: "en" });
    expect(worker.received.at(-1)).toMatchObject({ type: "derive", locale: "en" });
    expect(graph).toEqual(await deriveAndLayout(compiled, HEATMAP, { locale: "en" }));
  });

  test("useViewGraph lays the view out again when the language changes", async () => {
    const compiled = await exampleCompiled();
    const i18n = createI18n("de");
    const queryClient = createQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(
        I18nextProvider,
        { i18n },
        createElement(QueryClientProvider, { client: queryClient }, children),
      );
    const { result } = renderHook(() => useViewGraph(compiled, HEATMAP), { wrapper });
    await waitFor(() => expect(result.current.data).toBeDefined());
    const german = await deriveAndLayout(compiled, HEATMAP, { locale: "de" });
    expect(result.current.data).toEqual(german);
    await act(() => i18n.changeLanguage("en"));
    const english = await deriveAndLayout(compiled, HEATMAP, { locale: "en" });
    await waitFor(() => expect(result.current.data).toEqual(english));
    queryClient.clear();
  });
});

// The process editor reads the journey's data (tasks, badges, coverage), not its positions,
// and asks without the layout; the views pages that draw the journey still get it laid out.
describe("derive-only requests", () => {
  test("deriveAndLayout with deriveOnly: the same data, no positions and no layout", async () => {
    const data = await input();
    const [laidOut, derived] = await Promise.all([
      deriveAndLayout(data, JOURNEY),
      deriveAndLayout(data, JOURNEY, { deriveOnly: true }),
    ]);
    expect(laidOut.layout).toBeDefined();
    expect(derived.layout).toBeUndefined();
    expect(derived.nodes.every((node) => node.layout === undefined)).toBe(true);
    expect(derived.journey).toEqual(laidOut.journey);
    expect(derived.badges).toEqual(laidOut.badges);
  });

  test("the client sends deriveOnly and no language; a plain request sends neither flag", async () => {
    const compiled = await exampleCompiled();
    const worker = new FakeWorker();
    const client = createViewWorkerClient(() => worker as unknown as Worker);
    const derived = await client.derive(compiled, JOURNEY, { deriveOnly: true });
    const laidOut = await client.derive(compiled, JOURNEY, { locale: "de" });
    const [, first, second] = worker.received;
    expect(first).toMatchObject({ type: "derive", deriveOnly: true });
    expect(first !== undefined && "locale" in first).toBe(false);
    expect(second !== undefined && "deriveOnly" in second).toBe(false);
    expect(derived.layout).toBeUndefined();
    expect(laidOut.layout).toBeDefined();
  });

  test("useViewGraph caches a derive-only graph apart from the laid-out one", async () => {
    const compiled = await exampleCompiled();
    const i18n = createI18n("de");
    const queryClient = createQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(
        I18nextProvider,
        { i18n },
        createElement(QueryClientProvider, { client: queryClient }, children),
      );
    const { result } = renderHook(
      () => ({
        data: useViewGraph(compiled, JOURNEY, { deriveOnly: true }),
        drawn: useViewGraph(compiled, JOURNEY),
      }),
      { wrapper },
    );
    await waitFor(() => {
      expect(result.current.data.data).toBeDefined();
      expect(result.current.drawn.data).toBeDefined();
    });
    expect(result.current.data.data?.layout).toBeUndefined();
    expect(result.current.drawn.data?.layout).toBeDefined();
    expect(result.current.data.data?.journey).toEqual(result.current.drawn.data?.journey);
    queryClient.clear();
  });
});

// A large landscape takes seconds to lay out. A view nobody waits for any more is given up,
// so it never holds back the view asked for after it: the client hands the worker one request at
// a time, drops a waiting one, and stops the worker over a running one.
describe("requests that are given up", () => {
  /** A Worker that answers only when the test says so. */
  class ManualWorker extends EventTarget {
    readonly received: ViewWorkerRequest[] = [];
    terminated = false;

    postMessage(message: ViewWorkerRequest): void {
      this.received.push(structuredClone(message));
    }

    terminate(): void {
      this.terminated = true;
    }

    /** The `derive` messages it was sent, in order. */
    get derives() {
      return this.received.filter((message) => message.type === "derive");
    }

    answer(id: number, graph: ViewGraph): void {
      this.dispatchEvent(new MessageEvent("message", { data: { type: "graph", id, graph } }));
    }
  }

  const GRAPH = { type: "landscape", nodes: [], edges: [], groups: [], badges: [], legend: [] };
  const graphOf = (marker: string): ViewGraph =>
    ({ ...GRAPH, legend: [{ facet: "status", value: marker, label: { text: marker } }] }) as never;

  /** A client over workers the test answers by hand; `workers` holds each one it started. */
  function manualClient() {
    const workers: ManualWorker[] = [];
    const client = createViewWorkerClient(() => {
      const worker = new ManualWorker();
      workers.push(worker);
      return worker as unknown as Worker;
    });
    return { client, workers };
  }

  test("the worker gets one request at a time, in the order they were asked", async () => {
    const compiled = await exampleCompiled();
    const { client, workers } = manualClient();
    const first = client.derive(compiled, LANDSCAPE);
    const second = client.derive(compiled, JOURNEY);
    await Promise.resolve();
    const [worker] = workers;
    expect(worker?.received.map((message) => message.type)).toEqual(["load", "derive"]);
    expect(worker?.derives[0]).toMatchObject({ id: 1, request: LANDSCAPE });
    worker?.answer(1, graphOf("first"));
    expect((await first).legend[0]?.value).toBe("first");
    expect(worker?.derives[1]).toMatchObject({ id: 2, request: JOURNEY });
    worker?.answer(2, graphOf("second"));
    expect((await second).legend[0]?.value).toBe("second");
    expect(workers).toHaveLength(1);
  });

  test("a waiting request that is given up is dropped: the worker never sees it", async () => {
    const compiled = await exampleCompiled();
    const { client, workers } = manualClient();
    const abort = new AbortController();
    const first = client.derive(compiled, LANDSCAPE);
    const dropped = client.derive(compiled, JOURNEY, {}, abort.signal);
    const third = client.derive(compiled, { ...LANDSCAPE, grouping: "site" });
    await Promise.resolve();
    abort.abort(new Error("left the page"));
    await expect(dropped).rejects.toThrow("left the page");
    const [worker] = workers;
    worker?.answer(1, graphOf("first"));
    await first;
    expect(worker?.derives.map((message) => message.id)).toEqual([1, 3]);
    worker?.answer(3, graphOf("third"));
    expect((await third).legend[0]?.value).toBe("third");
    expect(worker?.terminated).toBe(false);
    expect(workers).toHaveLength(1);
  });

  test("the running request given up stops the worker; a new one loads the commit and takes the next request", async () => {
    const compiled = await exampleCompiled();
    const { client, workers } = manualClient();
    const abort = new AbortController();
    const large = client.derive(compiled, LANDSCAPE, {}, abort.signal);
    const next = client.derive(compiled, JOURNEY, { locale: "de" });
    await Promise.resolve();
    expect(workers[0]?.derives).toHaveLength(1);
    abort.abort();
    await expect(large).rejects.toMatchObject({ name: "AbortError" });
    expect(workers[0]?.terminated).toBe(true);
    expect(workers).toHaveLength(2);
    expect(workers[1]?.received.map((message) => message.type)).toEqual(["load", "derive"]);
    expect(workers[1]?.derives[0]).toMatchObject({ id: 2, request: JOURNEY, locale: "de" });
    // A late answer of the stopped worker reaches nobody.
    workers[0]?.answer(2, graphOf("stale"));
    workers[1]?.answer(2, graphOf("next"));
    expect((await next).legend[0]?.value).toBe("next");
  });

  test("the running request given up with nothing waiting: the worker stops, the next call starts one", async () => {
    const compiled = await exampleCompiled();
    const { client, workers } = manualClient();
    const abort = new AbortController();
    const large = client.derive(compiled, LANDSCAPE, {}, abort.signal);
    await Promise.resolve();
    abort.abort();
    await expect(large).rejects.toMatchObject({ name: "AbortError" });
    expect(workers[0]?.terminated).toBe(true);
    expect(workers).toHaveLength(1);
    const later = client.derive(compiled, JOURNEY);
    await Promise.resolve();
    expect(workers).toHaveLength(2);
    workers[1]?.answer(2, graphOf("later"));
    expect((await later).legend[0]?.value).toBe("later");
  });

  test("a signal that fired before the call: rejected at once, nothing sent", async () => {
    const compiled = await exampleCompiled();
    const { client, workers } = manualClient();
    const abort = new AbortController();
    abort.abort();
    await expect(client.derive(compiled, LANDSCAPE, {}, abort.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(workers).toHaveLength(0);
  });

  test("an answered request no longer listens to its signal: a later abort stops nothing", async () => {
    const compiled = await exampleCompiled();
    const { client, workers } = manualClient();
    const abort = new AbortController();
    const done = client.derive(compiled, LANDSCAPE, {}, abort.signal);
    await Promise.resolve();
    workers[0]?.answer(1, graphOf("done"));
    await done;
    const running = client.derive(compiled, JOURNEY);
    await Promise.resolve();
    abort.abort();
    expect(workers[0]?.terminated).toBe(false);
    workers[0]?.answer(2, graphOf("running"));
    expect((await running).legend[0]?.value).toBe("running");
  });

  test("a crashed worker fails the request it computed; the waiting one runs on a new worker", async () => {
    const compiled = await exampleCompiled();
    const { client, workers } = manualClient();
    const crashed = client.derive(compiled, LANDSCAPE);
    const waiting = client.derive(compiled, JOURNEY);
    await Promise.resolve();
    const failure = new Event("error", { cancelable: true });
    Object.assign(failure, { message: "out of memory" });
    workers[0]?.dispatchEvent(failure);
    await expect(crashed).rejects.toMatchObject({ code: "failed", message: "out of memory" });
    expect(workers).toHaveLength(2);
    workers[1]?.answer(2, graphOf("waiting"));
    expect((await waiting).legend[0]?.value).toBe("waiting");
  });

  test("useViewGraph hands the query's signal on: a view nobody shows any more is given up", async () => {
    const compiled = await exampleCompiled();
    const signals: (AbortSignal | undefined)[] = [];
    const derive = vi
      .spyOn(viewWorker(), "derive")
      .mockImplementation((_source, _request, _options, signal) => {
        signals.push(signal);
        return new Promise<ViewGraph>((_, reject) => {
          signal?.addEventListener("abort", () => reject(signal.reason));
        });
      });
    const i18n = createI18n("de");
    const queryClient = createQueryClient();
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(
        I18nextProvider,
        { i18n },
        createElement(QueryClientProvider, { client: queryClient }, children),
      );
    try {
      const { rerender, unmount } = renderHook(
        ({ request }: { request: ViewRequest }) => useViewGraph(compiled, request),
        { wrapper, initialProps: { request: LANDSCAPE } },
      );
      await waitFor(() => expect(signals).toHaveLength(1));
      expect(signals[0]?.aborted).toBe(false);
      // Another request (the grouping changed): the first one is given up.
      rerender({ request: { ...LANDSCAPE, grouping: "site" } });
      await waitFor(() => expect(signals).toHaveLength(2));
      await waitFor(() => expect(signals[0]?.aborted).toBe(true));
      expect(signals[1]?.aborted).toBe(false);
      // The page left: the second one too.
      unmount();
      await waitFor(() => expect(signals[1]?.aborted).toBe(true));
    } finally {
      derive.mockRestore();
      queryClient.clear();
    }
  });
});
