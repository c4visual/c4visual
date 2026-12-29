import { describe, expect, test, vi } from "vitest";
import { ApiProblem } from "../src/errors.ts";
import { CompilePoolError } from "../src/model/compile-pool.ts";
import { runSteps } from "../src/write/steps.ts";

// Several writes in one request: each on its own, for a limited time (`write/steps.ts`).

const log = () => ({ error: vi.fn() });

describe("runSteps", () => {
  test("one that fails is answered as its own request would be, and the others go on", async () => {
    const logger = log();
    const failures = [
      new ApiProblem("merge_conflict", "#2 conflicts", { conflicts: [] }),
      new CompilePoolError("overloaded"),
      new Error("select secret from users"),
    ];
    const { done, refused, waiting } = await runSteps(
      [0, 1, 2, 3],
      async (item) => {
        const failure = failures[item - 1];
        if (failure !== undefined) throw failure;
        return `done ${item}`;
      },
      { log: logger },
    );
    expect(done).toEqual([{ item: 0, result: "done 0" }]);
    expect(waiting).toEqual([]);
    expect(refused).toEqual([
      {
        item: 1,
        error: { code: "merge_conflict", message: "#2 conflicts", details: { conflicts: [] } },
      },
      {
        item: 2,
        error: {
          code: "service_unavailable",
          message: "Compiler temporarily unavailable",
          details: { dependency: "compile_pool", reason: "overloaded", retryable: true },
        },
      },
      // What went wrong inside is for the log only.
      { item: 3, error: { code: "internal_error", message: "Internal server error" } },
    ]);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  test("a content that takes too long to compile says so, as a request of its own would", async () => {
    const step = () => Promise.reject(new CompilePoolError("execution_timeout"));
    const { refused } = await runSteps(["a"], step, { log: log() });
    expect(refused).toMatchObject([
      {
        error: {
          code: "service_unavailable",
          message: "The content is too complex: compiling it took longer than the time limit",
          details: { reason: "execution_timeout", retryable: false },
        },
      },
    ]);
  });

  test("starts none once the time is over, but always one", async () => {
    let clock = 0;
    const run = (budgetMs: number) => {
      clock = 0;
      return runSteps(
        ["a", "b", "c"],
        async (item) => {
          clock += 10;
          return item;
        },
        { log: log(), budgetMs, now: () => clock },
      );
    };
    expect((await run(0)).waiting).toEqual(["b", "c"]);
    expect((await run(15)).waiting).toEqual(["c"]);
    expect((await run(100)).waiting).toEqual([]);
  });
});
