import type { CompilePoolError } from "./compile-pool.ts";

// A module of its own: `compile-pool.ts` is loaded by the compile workers, which cannot load the API contract, and `errors.ts` must not point
// at the pool.

/** How a client is told that the compile pool did not do its work, with status 503. */
export function compilePoolProblem({ reason, retryable }: CompilePoolError) {
  const message =
    reason === "execution_timeout"
      ? "The content is too complex: compiling it took longer than the time limit"
      : "Compiler temporarily unavailable";
  const details = { dependency: "compile_pool", reason, retryable };
  return { code: "service_unavailable", message, details } as const;
}
