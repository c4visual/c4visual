import type { CompileResult } from "@c4visual/engine";
import type { GitWorkspace } from "@c4visual/workspace";
import { afterEach, describe, expect, test, vi } from "vitest";
import { compiledModels } from "../src/db/schema.ts";
import { scheduleCachePrune } from "../src/model/cache-prune.ts";
import type { CompileCachePruneResult } from "../src/model/compile-cache.ts";
import { useTestServer } from "./helpers.ts";

const SHA = (digit: string) => digit.repeat(40);
const OLD = new Date("2020-01-01T00:00:00Z");
const RESULT = { model: { elements: {} } } as unknown as CompileResult;

function logger() {
  const lines: Array<{ level: "info" | "warn"; object: object; message: string }> = [];
  return {
    lines,
    info: (object: object, message: string) => void lines.push({ level: "info", object, message }),
    warn: (object: object, message: string) => void lines.push({ level: "warn", object, message }),
  };
}

describe("scheduleCachePrune", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("runs on the timer, never two at once, and logs only what deleted rows", async () => {
    vi.useFakeTimers();
    const log = logger();
    let calls = 0;
    let release: (() => void) | undefined;
    const prune = async (): Promise<CompileCachePruneResult> => {
      calls++;
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return calls === 1 ? { otherVersions: 1, expired: 2 } : { otherVersions: 0, expired: 0 };
    };
    const schedule = scheduleCachePrune({ prune, intervalMs: 1000, log });

    const first = schedule.run();
    expect(schedule.run()).toBe(first);
    release?.();
    await first;
    expect(calls).toBe(1);
    expect(log.lines).toEqual([
      { level: "info", object: { otherVersions: 1, expired: 2 }, message: "compile cache pruned" },
    ]);

    schedule.start();
    schedule.start();
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toBe(2);
    // The second prune still runs: the timer's next tick shares it.
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toBe(2);
    release?.();
    await vi.advanceTimersByTimeAsync(1000);
    expect(calls).toBe(3);
    release?.();
    await schedule.stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls).toBe(3);
    expect(log.lines).toHaveLength(1);
  });

  test("logs a failed prune as a warning and never rejects", async () => {
    const log = logger();
    const error = new Error("database down");
    const schedule = scheduleCachePrune({
      prune: () => Promise.reject(error),
      intervalMs: 1000,
      log,
    });
    await expect(schedule.run()).resolves.toBeUndefined();
    expect(log.lines).toEqual([
      { level: "warn", object: { err: error }, message: "compile cache: prune failed" },
    ]);
    await schedule.stop();
  });
});

/** A repository stand-in with the given branch, tag and demo ref commits (no git process). */
function refsOnly(
  branches: Record<string, string>,
  tags: Record<string, string> = {},
  demos: Record<string, string> = {},
) {
  const info = (entries: Record<string, string>, prefix: string) =>
    Object.entries(entries).map(([name, commit]) => ({ name, ref: `${prefix}${name}`, commit }));
  return {
    listBranches: async () => info(branches, "refs/heads/"),
    listTags: async () => info(tags, "refs/tags/"),
    listDemoRefs: async () => info(demos, "refs/"),
  } as unknown as GitWorkspace;
}

describe("the app's compile cache prune", () => {
  const startServer = useTestServer();

  test("prunes at startup, keeping the commits of branches, tags and demo refs", async () => {
    const server = await startServer({
      config: { compileCache: { keepNewest: 1, maxAgeDays: 7 } },
      deps: {
        engineVersion: "v1",
        workspace: refsOnly(
          { main: SHA("a"), "proposal/7": SHA("b"), "scenario/erp-2027": SHA("c") },
          { "snapshot/2026": SHA("d") },
          // ADR-0035: the read-only demo's commits are kept as well.
          { "demo/main": SHA("e") },
        ),
      },
    });
    await server.db.insert(compiledModels).values([
      ...["a", "b", "c", "d", "e", "f"].map((digit) => ({
        commitSha: SHA(digit),
        engineVersion: "v1",
        result: RESULT,
        createdAt: OLD,
        lastUsedAt: OLD,
      })),
      // The newest row stays by `keepNewest`, the row of another version goes.
      { commitSha: SHA("g"), engineVersion: "v1", result: RESULT },
      { commitSha: SHA("a"), engineVersion: "v0", result: RESULT },
    ]);
    await server.app.ready();
    const rows = await server.db
      .select({ commit: compiledModels.commitSha, version: compiledModels.engineVersion })
      .from(compiledModels);
    expect(rows.map((row) => `${row.commit[0]}@${row.version}`).sort()).toEqual([
      "a@v1",
      "b@v1",
      "c@v1",
      "d@v1",
      "e@v1",
      "g@v1",
    ]);
    const pruned = server.logs.map((line) => JSON.parse(line)).find((line) => line.expired);
    expect(pruned).toMatchObject({ msg: "compile cache pruned", otherVersions: 1, expired: 1 });
  });

  test("prunes again on the schedule", async () => {
    const server = await startServer({
      config: { compileCache: { keepNewest: 0, maxAgeDays: 0 } },
      deps: {
        engineVersion: "v1",
        workspace: refsOnly({}),
        compileCachePruneIntervalMs: 20,
      },
    });
    await server.app.ready();
    await server.db
      .insert(compiledModels)
      .values({ commitSha: SHA("a"), engineVersion: "v1", result: RESULT });
    await vi.waitFor(
      async () => {
        expect(await server.db.select().from(compiledModels)).toEqual([]);
      },
      { timeout: 5000, interval: 20 },
    );
  });

  test("starts when the prune fails, and logs a warning", async () => {
    const workspace = {
      listBranches: () => Promise.reject(new Error("git down")),
      listTags: async () => [],
      listDemoRefs: async () => [],
    } as unknown as GitWorkspace;
    const server = await startServer({
      config: { compileCache: { keepNewest: 0, maxAgeDays: 0 } },
      deps: { engineVersion: "v1", workspace },
    });
    await server.db
      .insert(compiledModels)
      .values({ commitSha: SHA("a"), engineVersion: "v1", result: RESULT });
    await server.app.ready();
    expect(await server.db.select().from(compiledModels)).toHaveLength(1);
    expect(server.logs.map((line) => JSON.parse(line))).toContainEqual(
      expect.objectContaining({ level: 40, msg: "compile cache: prune failed" }),
    );
  });
});
