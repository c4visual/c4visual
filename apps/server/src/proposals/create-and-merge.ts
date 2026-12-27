import { type CreateAndMergeProposalResponse, ProposalSummary } from "@c4visual/api-contract";
import type { Signature } from "@c4visual/workspace";
import type { FastifyBaseLogger } from "fastify";
import { stepError } from "../write/steps.ts";
import { mergedAlready } from "./merge-import.ts";
import type { Acting, ProposalService } from "./proposal-service.ts";

export interface MergeCreatedInput extends Acting {
  /** The merge commit's author: the person who wrote and lets in. */
  readonly author: Signature;
  /** What `ProposalService.create` answered. */
  readonly proposal: ProposalSummary;
  /** The version of the target the person saw: the merge is onto this one or refused (`ref_changed`). */
  readonly seen: string;
}

/**
 * The second half of „Speichern und freigeben“ (#570, ADR-0051): merges the proposal this request made, by the same
 * `ProposalService.merge` as from its review page. From here on the proposal exists, so nothing is thrown any more: a client
 * that saw an error would send the text again and make a second one.
 */
export async function mergeCreated(
  deps: {
    readonly proposals: ProposalService;
    readonly log: Pick<FastifyBaseLogger, "error">;
  },
  { principal, transport, author, proposal, seen }: MergeCreatedInput,
): Promise<CreateAndMergeProposalResponse> {
  const { proposals, log } = deps;
  const { number } = proposal;
  try {
    const { proposal: closed, commit } = await proposals.merge({
      principal,
      transport,
      author,
      number,
      expectedHead: await ownHead(proposals, proposal),
      expectedTargetHead: seen,
    });
    return { merged: true, proposal: closed, commit };
  } catch (error) {
    try {
      // Merged by the first of two equal requests, or an error after the target moved.
      const merged = await mergedAlready(proposals, number, { principal, transport });
      if (merged !== undefined) {
        const { commit } = merged;
        return { merged: true, proposal: ProposalSummary.parse(merged.proposal), commit };
      }
    } catch (unread) {
      // Nobody knows whether it is merged: never the refusal alone, which would say it is not.
      log.error({ err: unread, number }, "a proposal cannot be read after its merge failed");
      return { merged: false, proposal, refused: stepError(unread, log) };
    }
    return { merged: false, proposal, refused: stepError(error, log) };
  }
}

/**
 * The commit the proposal was made with. A repeated request (`requestId`) finds the proposal as it is by now: a commit
 * somebody added since was never seen by the person who saves, so the merge is refused (`proposal_changed`).
 */
async function ownHead(proposals: ProposalService, proposal: ProposalSummary): Promise<string> {
  const detail = await proposals.get(proposal.number);
  const created = detail?.events.find((event) => event.type === "created");
  return created?.commit ?? proposal.head;
}
