import type {
  MergeImportProposalsRequest,
  MergeImportProposalsResponse,
  ProposalDetail,
} from "@c4visual/api-contract";
import type { Signature } from "@c4visual/workspace";
import type { FastifyBaseLogger } from "fastify";
import { ApiProblem } from "../errors.ts";
import { runSteps } from "../write/steps.ts";
import type { Acting, ProposalService } from "./proposal-service.ts";

// Marked proposals of one Word import are merged in one go (ADR-0023 update 2026-12-27): each by the
// same `ProposalService.merge` as from its review page, with its own gate, merge commit and audit entries.

/** How often a merge starts again because someone else moved the target meanwhile. */
const MERGE_ATTEMPTS = 3;

export async function mergeImportProposals(
  deps: {
    readonly proposals: ProposalService;
    readonly log: Pick<FastifyBaseLogger, "error">;
    readonly budgetMs?: number | undefined;
  },
  input: Acting & MergeImportProposalsRequest & { readonly author: Signature },
): Promise<MergeImportProposalsResponse> {
  const { done, refused, waiting } = await runSteps(
    input.proposals,
    (item) => mergeOne(deps.proposals, input, item),
    { log: deps.log, budgetMs: deps.budgetMs },
  );
  return {
    merged: done.map(({ item, result }) => ({ number: item.number, commit: result })),
    refused: refused.map(({ item, error }) => ({ number: item.number, error })),
    waiting: waiting.map(({ number }) => number),
  };
}

/** Merges the proposal at the head the Expert saw onto the target as it is now; answers the merge commit. */
async function mergeOne(
  proposals: ProposalService,
  input: Acting & { readonly import: string; readonly author: Signature },
  { number, expectedHead }: MergeImportProposalsRequest["proposals"][number],
): Promise<string> {
  const { principal, transport, author } = input;
  for (let attempt = 1; ; attempt++) {
    const { targetHead } = await proposals.reviewHeads(number, { principal, transport });
    try {
      const { commit } = await proposals.merge({
        principal,
        transport,
        author,
        number,
        expectedHead,
        // The merge before this one moved it; without a target the merge says so itself.
        expectedTargetHead: targetHead ?? "",
        wordImport: input.import,
      });
      return commit;
    } catch (error) {
      if (error instanceof ApiProblem) {
        if (error.code === "ref_changed" && attempt < MERGE_ATTEMPTS) continue;
        // Merged already: a repeated request, or someone was faster.
        if (error.code !== "proposal_not_open") throw error;
      }
      const merged = await mergedAlready(proposals, number, { principal, transport });
      if (merged?.proposal.import !== input.import) throw error;
      return merged.commit;
    }
  }
}

/**
 * After a merge that failed or was refused as closed: the proposal and its merge commit when it is merged all the same. An
 * error may come after the target moved, and reading the proposal finishes its close.
 */
export async function mergedAlready(
  proposals: ProposalService,
  number: number,
  acting: Acting,
): Promise<{ readonly proposal: ProposalDetail; readonly commit: string } | undefined> {
  const proposal = await proposals.read(number, acting);
  const merged = proposal.events.findLast((event) => event.type === "merged");
  return proposal.status === "merged" && merged !== undefined
    ? { proposal, commit: merged.commit }
    : undefined;
}
