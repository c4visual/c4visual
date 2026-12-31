// The compile pool: compiles and plans of edit operations (`applyOperations`) run in
// worker threads, so a long one never holds up other requests. The pool's behavior runs against
// the stand-in worker test/fixtures/compile-worker.ts, which starts in a few milliseconds; an
// engine result must cross the thread boundary unchanged.
//
// No test here starts the real compile worker (src/model/compile-worker.ts, the engine's `compile`
// behind `serveCompiles`): from the sources it loads Langium and the compiler into a new thread,
// which takes about a second on an idle machine and several on a loaded one. It runs in
// test/native-start.test.ts (plain Node, its own timeout) and in every test that compiles through
// the pool of `useTestServer` (test/helpers.ts), whose responses come from it.

import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { threadId } from "node:worker_threads";
import {
  type DiagnosticsResponse,
  EditPreview,
  HealthResponse,
  type ModelResponse,
} from "@c4visual/api-contract";
import { type ApplyOptions, applyOperations, compile } from "@c4visual/engine";
import type { EditOperation } from "@c4visual/model";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  CompilePool,
  type CompilePoolOptions,
  defaultCompileWorkers,
} from "../src/model/compile-pool.ts";
import { CompileGate } from "./fixtures/compile-gate.ts";
import type { FixtureWorkerData } from "./fixtures/compile-worker.ts";
import { sessionFor, useSharedRepository, useTestServer } from "./helpers.ts";
import { EXAMPLE_DIR, getJson, readTree, WORKSPACE_CONFIG } from "./model-fixtures.ts";

const FIXTURE_WORKER = new URL("./fixtures/compile-worker.ts", import.meta.url);

const startServer = useTestServer();

const pools: CompilePool[] = [];
afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(pools.splice(0).map((pool) => pool.close()));
});

function fixturePool(
  size: number,
  data: Omit<FixtureWorkerData, "gate"> = {},
  limits: Pick<CompilePoolOptions, "queueWaitMs" | "executionMs" | "memoryLimitMb" | "log"> = {},
) {
  const gate = new CompileGate();
  const workerData: FixtureWorkerData = { gate: gate.buffer, ...data };
  const pool = new CompilePool({ size, workerUrl: FIXTURE_WORKER, workerData, ...limits });
  pools.push(pool);
  return { pool, gate };
}

/** What the fixture worker answers for `echo`. */
interface Echo {
  readonly threadId: number;
  readonly paths: readonly string[];
}

async function echo(pool: CompilePool, files: Record<string, string> = {}): Promise<Echo> {
  return (await pool.compile(new Map(Object.entries(files)))) as unknown as Echo;
}

const command = (name: string) => new Map([["command", name]]);

/** What the fixture worker answers for a plan's `echo`. */
interface PlanEcho extends Echo {
  readonly operations: readonly EditOperation[];
  readonly options: ApplyOptions;
}

const addDisponent: EditOperation = {
  op: "addRole",
  department: "org:vertrieb",
  name: "Disponent",
  id: "disponent",
};

describe("CompilePool", () => {
  test("compiles in a worker thread, which stays for the next compile", async () => {
    const { pool, gate } = fixturePool(2);
    expect(pool.workers).toBe(0);
    const first = await echo(pool, { "catalog/a.c4v": "a", "catalog/b.c4v": "b" });
    expect(first.paths).toEqual(["catalog/a.c4v", "catalog/b.c4v"]);
    expect(first.threadId).not.toBe(threadId);
    const second = await echo(pool);
    expect(second.threadId).toBe(first.threadId);
    expect(pool.workers).toBe(1);
    expect(gate.started).toBe(2);
  });

  test("rejects with what the compile function threw; the worker carries on", async () => {
    const { pool } = fixturePool(1);
    const { threadId: worker } = await echo(pool);
    const failure = await pool.compile(command("throw")).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(failure).toMatchObject({
      name: "EngineFailure",
      message: "the engine failed",
      code: "E_ENGINE",
    });
    expect((failure as Error).stack).toContain("compile-worker.ts");
    await expect(pool.compile(command("throw-string"))).rejects.toThrow(/^not an error$/);
    await expect(pool.compile(command("uncloneable"))).rejects.toMatchObject({
      name: "DataCloneError",
    });
    expect((await echo(pool)).threadId).toBe(worker);
    expect(pool.workers).toBe(1);
  });

  test("a worker that dies fails only its compile, logs a warning; a new worker takes over", async () => {
    const warnings: [object, string][] = [];
    const log = {
      warn: (object: object, message: string) => void warnings.push([object, message]),
    };
    const { pool } = fixturePool(1, {}, { log });
    const { threadId: first } = await echo(pool);
    await expect(pool.compile(command("exit"))).rejects.toThrow(
      "compile worker stopped with exit code 3",
    );
    const { threadId: second } = await echo(pool);
    expect(second).not.toBe(first);
    await expect(pool.compile(command("crash"))).rejects.toThrow("the worker crashed");
    expect((await echo(pool)).threadId).not.toBe(second);
    expect(pool.workers).toBe(1);
    // One content-free warning per crash: the exit code, never the error's message.
    const stopped = "compile worker stopped unexpectedly";
    const exit = { errorCode: null, task: "interactive", memoryLimitMb: null };
    expect(warnings).toEqual([
      [{ exitCode: 3, ...exit }, stopped],
      [{ exitCode: 1, ...exit }, stopped],
    ]);
    expect(pool.stats).toMatchObject({ crashes: 2, failed: 2, completed: 3 });
    // Closing stops the last worker without a warning.
    await pool.close();
    expect(warnings).toHaveLength(2);
    expect(pool.stats.crashes).toBe(2);
  });

  test("a compile past the worker memory limit fails; the pool keeps compiling", async () => {
    // `resourceLimits.maxOldGenerationSizeMb`: the worker ends with
    // ERR_WORKER_OUT_OF_MEMORY instead of the server's heap filling up.
    const warnings: [object, string][] = [];
    const log = {
      warn: (object: object, message: string) => void warnings.push([object, message]),
    };
    const { pool } = fixturePool(1, {}, { log, memoryLimitMb: 32 });
    const { threadId: first } = await echo(pool);
    await expect(pool.compile(command("allocate"))).rejects.toMatchObject({
      code: "ERR_WORKER_OUT_OF_MEMORY",
    });
    expect(warnings).toEqual([
      [
        {
          exitCode: 1,
          errorCode: "ERR_WORKER_OUT_OF_MEMORY",
          task: "interactive",
          memoryLimitMb: 32,
        },
        "compile worker ran out of memory",
      ],
    ]);
    const { threadId: second } = await echo(pool);
    expect(second).not.toBe(first);
    expect(pool.stats).toMatchObject({ crashes: 1, failed: 1, completed: 2, workers: 1 });
    expect(() => new CompilePool({ size: 1, memoryLimitMb: 0 })).toThrow(RangeError);
  });

  test("runs at most `size` compiles at once; the others wait for a worker", async () => {
    const { pool, gate } = fixturePool(2, { command: "hold" });
    const compiles = ["1", "2", "3"].map((n) => echo(pool, { n }));
    expect(pool.workers).toBe(2);
    await gate.waitForStarted(2);
    gate.release();
    const answers = await Promise.all(compiles);
    expect(answers.map(({ paths }) => paths)).toEqual([["n"], ["n"], ["n"]]);
    expect(new Set(answers.map((answer) => answer.threadId)).size).toBe(2);
    expect(gate.started).toBe(3);
    expect(pool.workers).toBe(2);
  });

  test("close stops every worker, also a busy one; pending and later compiles reject", async () => {
    const { pool, gate } = fixturePool(1);
    const running = pool.compile(command("hold"));
    const waiting = pool.compile(command("echo"));
    await gate.waitForStarted(1);
    const rejected = Promise.all(
      [running, waiting].map((compiled) =>
        expect(compiled).rejects.toThrow("compile pool is closed"),
      ),
    );
    await pool.close();
    await rejected;
    expect(pool.workers).toBe(0);
    await expect(pool.compile(command("echo"))).rejects.toThrow("compile pool is closed");
    expect(gate.started).toBe(1);
  });

  test("plans edit operations in a worker thread; of the base only its diagnostics travel", async () => {
    const { pool, gate } = fixturePool(1);
    const { threadId: worker } = await echo(pool);
    const files = new Map([["catalog/a.c4v", "a"]]);
    const base = { model: { elements: {} }, diagnostics: [] } as never;
    const extraChanges = { upsert: [{ path: "catalog/b.c4v", content: "b" }], delete: [] };
    const planned = (await pool.applyOperations(files, [addDisponent], {
      base,
      extraChanges,
    })) as unknown as PlanEcho;
    expect(planned).toEqual({
      threadId: worker,
      paths: ["catalog/a.c4v"],
      operations: [addDisponent],
      options: { base: { diagnostics: [] }, extraChanges },
    });
    const bare = (await pool.applyOperations(files, [])) as unknown as PlanEcho;
    expect(bare.options).toEqual({});
    await expect(pool.applyOperations(command("throw"), [])).rejects.toMatchObject({
      name: "EngineFailure",
      code: "E_ENGINE",
    });
    expect(gate.started).toBe(4);
    expect(pool.workers).toBe(1);
  });

  test("plans and compiles share the queue; a worker without plans answers an error", async () => {
    const held = fixturePool(1, { applyCommand: "hold" });
    const plan = held.pool.applyOperations(new Map(), []);
    const compiled = echo(held.pool, { n: "1" });
    await held.gate.waitForStarted(1);
    held.gate.release();
    expect(((await plan) as unknown as PlanEcho).operations).toEqual([]);
    expect((await compiled).paths).toEqual(["n"]);
    expect(held.gate.started).toBe(2);

    const { pool } = fixturePool(1, { plans: false });
    await expect(pool.applyOperations(new Map(), [])).rejects.toThrow(
      "this compile worker does not plan edit operations",
    );
    expect((await echo(pool)).paths).toEqual([]);
  });

  test("its default size follows the CPUs, leaving one for the server, at most 4", () => {
    expect([1, 2, 3, 4, 5, 32].map((cpus) => defaultCompileWorkers(cpus))).toEqual([
      1, 1, 2, 3, 4, 4,
    ]);
    expect(() => new CompilePool({ size: 0 })).toThrow(RangeError);
  });

  test("an engine result crosses to the server's thread unchanged", async () => {
    // A worker's answer travels by structured clone (postMessage), as `structuredClone` copies: no
    // class instance, function or other value of the example's result may get lost on the way.
    // The same holds for a plan of the example (`applyOperations`), its edits and its compile.
    const files = await readTree(EXAMPLE_DIR);
    const result = await compile(files);
    expect(structuredClone(result)).toStrictEqual(result);
    const applied = await applyOperations(files, [addDisponent], { base: result });
    expect(applied.ok).toBe(true);
    expect(structuredClone(applied)).toStrictEqual(applied);
  });

  test("only the compile worker imports the engine's applyOperations", async () => {
    // Every other module of src/ runs on the server's thread: a plan there would hold up the
    // event loop for a full compile.
    const src = fileURLToPath(new URL("../src/", import.meta.url));
    const importers: string[] = [];
    // Every file read at once: read one after the other, the 160 files hit the 5 s
    // timeout with three server suites side by side.
    const paths = (await readdir(src, { recursive: true })).filter((path) => path.endsWith(".ts"));
    const texts = await Promise.all(paths.map((path) => readFile(join(src, path), "utf8")));
    for (const [index, path] of paths.entries()) {
      const text = texts[index] ?? "";
      const named = [...text.matchAll(/import\s*\{([^}]*)\}\s*from\s*"@c4visual\/engine"/g)].some(
        ([, names]) =>
          // `applyOperations as plan` imports it under another name.
          (names ?? "")
            .split(",")
            .some((name) => name.trim().split(/\s+as\s+/)[0] === "applyOperations"),
      );
      // `import * as engine` reaches it as `engine.applyOperations`.
      const namespace = /import\s*\*\s*as\s+\w+\s+from\s*"@c4visual\/engine"/.test(text);
      if (named || namespace) importers.push(path.replaceAll("\\", "/"));
    }
    expect(importers).toEqual(["model/compile-worker.ts"]);
  });

  test("BPMN files are parsed in the compile worker only", async () => {
    // A large diagram takes its time to parse. The offline evaluation (ai/eval) serves no request.
    const src = fileURLToPath(new URL("../src/", import.meta.url));
    const paths = (await readdir(src, { recursive: true }))
      .map((path) => path.replaceAll("\\", "/"))
      .filter((path) => path.endsWith(".ts") && !path.startsWith("ai/eval/"));
    const texts = await Promise.all(paths.map((path) => readFile(join(src, path), "utf8")));
    const importing = (from: RegExp) =>
      paths
        .filter((_, index) =>
          [...(texts[index] ?? "").matchAll(/^import\s+(?!type\b)[^;]*?from\s*"([^"]+)";/gm)].some(
            ([, specifier]) => from.test(specifier ?? ""),
          ),
        )
        .sort();
    expect(importing(/^@c4visual\/bpmn$/)).toEqual([
      "model/compare-diagram-pairs.ts",
      "model/diagram-nodes.ts",
    ]);
    expect(importing(/\/(compare-diagram-pairs|diagram-nodes)\.ts$/)).toEqual([
      "model/compile-worker.ts",
    ]);
  });
});

describe("the app's compiles", () => {
  const FILES = new Map([
    ["c4visual.json", WORKSPACE_CONFIG],
    ["catalog/systems.c4v", 'system erp "ERP" {\n  category erp\n}\n'],
    ["departments/vertrieb/vertrieb.c4v", 'department vertrieb "Vertrieb" {\n}\n'],
  ]);
  // Seeded before the test: its git processes would take a good part of the test's time on
  // a loaded machine, and the test only reads.
  const sharedRepository = useSharedRepository((repository) =>
    repository.commit({
      ref: "main",
      expectedParent: null,
      changes: { upsert: FILES },
      author: { name: "Test", email: "test@example.com" },
      message: "initial",
    }),
  );

  test("a slow compile does not block /api/v1/health; concurrent requests share it", async () => {
    const { repoPath, seeded } = sharedRepository();
    expect(seeded.status).toBe("committed");
    // The fixture holds its worker thread until the gate opens, answering the engine's result.
    const result = await compile(FILES);
    const { pool, gate } = fixturePool(1, { command: "hold", result });
    const server = await startServer({ config: { repoPath }, deps: { compilePool: pool } });
    const { cookie } = await sessionFor(server, [{ role: "viewer" }]);

    let settled = 0;
    const model = getJson<ModelResponse>(server.app, cookie, "/api/v1/refs/main/model");
    const diagnostics = getJson<DiagnosticsResponse>(
      server.app,
      cookie,
      "/api/v1/refs/main/diagnostics",
    );
    for (const answer of [model, diagnostics]) void answer.finally(() => settled++);
    await gate.waitForStarted(1);
    // Cancelling an independent draft cannot abort the cache's caller-independent compile,
    // even when multiple view requests share it and the draft is queued on the same pool.
    const controller = new AbortController();
    const cancelledDraft = pool
      .applyInterviewOperations("unrelated-draft", new Map(), [], {}, controller.signal)
      .catch((error: unknown) => error);
    controller.abort();
    expect(await cancelledDraft).toMatchObject({ reason: "cancelled" });
    expect(pool.stats.queued.interview).toBe(0);
    const health = await server.app.inject({ method: "GET", url: "/api/v1/health" });
    expect(health.statusCode).toBe(200);
    expect(HealthResponse.parse(health.json())).toMatchObject({
      status: "ok",
      compilePool: { running: { interactive: 1, interview: 0 } },
    });
    expect(settled).toBe(0);

    gate.release();
    expect(await model).toMatchObject({ status: 200, body: { model: result.model } });
    expect(await diagnostics).toMatchObject({
      status: 200,
      body: { diagnostics: result.diagnostics },
    });
    // Single flight: both requests waited for the one compile of the commit.
    expect(gate.started).toBe(1);
    expect(server.app.models.cacheStats).toEqual({ memoryHits: 0, databaseHits: 0, compiles: 1 });

    // The app closes the pool it compiles with.
    await server.app.close();
    expect(pool.workers).toBe(0);
    await expect(pool.compile(FILES)).rejects.toThrow("compile pool is closed");
  });

  test("a timed-out compile says so, not retryable, and a later read compiles again", async () => {
    const { repoPath } = sharedRepository();
    const result = await compile(FILES);
    const { pool, gate } = fixturePool(1, { command: "hold", result }, { executionMs: 10_000 });
    await pool.compile(command("echo"));
    const server = await startServer({ config: { repoPath }, deps: { compilePool: pool } });
    const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const model = getJson<ModelResponse>(server.app, cookie, "/api/v1/refs/main/model");

    await gate.waitForStarted(2);
    await vi.advanceTimersByTimeAsync(10_000);
    const body = {
      code: "service_unavailable",
      message: "The content is too complex: compiling it took longer than the time limit",
      details: { dependency: "compile_pool", reason: "execution_timeout", retryable: false },
    };
    const refused = await model;
    expect(refused.status).toBe(503);
    expect(refused.body).toEqual(body);
    expect(pool.stats.executionTimeouts).toBe(1);
    gate.release();
    const retry = await getJson<ModelResponse>(server.app, cookie, "/api/v1/refs/main/model");
    expect(retry.status).toBe(200);
    expect(gate.started).toBe(3);
    const health = await server.app.inject({ method: "GET", url: "/api/v1/health" });
    expect(HealthResponse.parse(health.json())).toMatchObject({
      status: "ok",
      compilePool: { executionTimeouts: 1, queued: { interactive: 0, interview: 0 } },
    });
  });

  test("a slow plan of edit operations does not block /api/v1/health", async () => {
    const { repoPath } = sharedRepository();
    // The fixture compiles the head at once, then holds its worker thread on the plan until the
    // gate opens, answering the engine's plan.
    const result = await compile(FILES);
    const applied = await applyOperations(FILES, [addDisponent], { base: result });
    if (!applied.ok) throw new Error("refused");
    const { pool, gate } = fixturePool(1, { result, applyCommand: "hold", applied });
    const server = await startServer({ config: { repoPath }, deps: { compilePool: pool } });
    const { cookie } = await sessionFor(server, [{ role: "expert" }]);

    let settled = false;
    const preview = server.app
      .inject({
        method: "POST",
        url: "/api/v1/refs/main/edits/preview",
        headers: { cookie },
        payload: { operations: [addDisponent] },
      })
      .finally(() => {
        settled = true;
      });
    // The head's compile, then the plan.
    await gate.waitForStarted(2);
    const health = await server.app.inject({ method: "GET", url: "/api/v1/health" });
    expect(health.statusCode).toBe(200);
    expect(HealthResponse.parse(health.json())).toMatchObject({
      status: "ok",
      compilePool: { running: { interactive: 1, interview: 0 } },
    });
    expect(settled).toBe(false);

    gate.release();
    const answer = await preview;
    expect(answer.statusCode).toBe(200);
    expect(EditPreview.parse(answer.json())).toMatchObject({
      summaries: [...applied.summaries],
      files: [{ path: "departments/vertrieb/vertrieb.c4v", change: "modified" }],
      canSubmit: true,
    });
    expect(gate.started).toBe(2);
  });
});
