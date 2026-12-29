import { type ApiError, apiError } from "@c4visual/api-contract";
import type { FastifyBaseLogger } from "fastify";
import { ApiProblem } from "../errors.ts";
import { CompilePoolError } from "../model/compile-pool.ts";
import { compilePoolProblem } from "../model/compile-pool-problem.ts";

// Several writes in one request (ADR-0049, ADR-0023 update 2026-12-27): the proposals of an import, and
// their merges. Each is a write of its own; one that is refused stops no other.

/**
 * How long one request starts new steps. A proxy in front of the server gives up on an answer after a while (the
 * install guide's nginx after 180 seconds), so the client sends what is left in another request.
 */
export const STEPS_BUDGET_MS = 20_000;

export interface StepsResult<Item, Done> {
  readonly done: readonly { readonly item: Item; readonly result: Done }[];
  readonly refused: readonly { readonly item: Item; readonly error: ApiError }[];
  /** Not started: the time was over. */
  readonly waiting: readonly Item[];
}

/** Runs `step` for one item after the other, at least one, and starts none once the time is over. */
export async function runSteps<Item, Done>(
  items: readonly Item[],
  step: (item: Item) => Promise<Done>,
  options: {
    readonly log: Pick<FastifyBaseLogger, "error">;
    readonly budgetMs?: number | undefined;
    readonly now?: (() => number) | undefined;
  },
): Promise<StepsResult<Item, Done>> {
  const now = options.now ?? (() => performance.now());
  const end = now() + (options.budgetMs ?? STEPS_BUDGET_MS);
  const done: { item: Item; result: Done }[] = [];
  const refused: { item: Item; error: ApiError }[] = [];
  for (const [index, item] of items.entries()) {
    if (index > 0 && now() >= end) return { done, refused, waiting: items.slice(index) };
    try {
      done.push({ item, result: await step(item) });
    } catch (error) {
      refused.push({ item, error: stepError(error, options.log) });
    }
  }
  return { done, refused, waiting: [] };
}

/**
 * What became of one step for the list of the refused ones: a refusal and a busy compile pool as a request of its own would answer them.
 * Everything else reads `internal_error`, also a database or git that does not answer, where a request of its own says
 * `service_unavailable`: nobody knows whether the step was written, and „unavailable“ would sound as if it was not.
 */
export function stepError(error: unknown, log: Pick<FastifyBaseLogger, "error">): ApiError {
  if (error instanceof ApiProblem) return apiError(error.code, error.message, error.details);
  if (error instanceof CompilePoolError) {
    return compilePoolProblem(error);
  }
  log.error({ err: error }, "a step of several failed");
  return apiError("internal_error", "Internal server error");
}
