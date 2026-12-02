/**
 * Whether the viewer changes a proposal as its author (ADR-0023: a keyuser adds commits to and
 * refreshes their own proposals), as the web decides which actions to show. An interview proposal
 * (origin `interview`) has no such author: after its submit the participant reads and comments
 * only, and Experts amend and refresh it (ADR-0017, the ADR-0023 note "Interview proposals"),
 * also when the participant is a self-started KeyUser who created it. The client mirror of the
 * server's `isAuthorOrReviewer` without its reviewer part (`apps/server/src/proposals/
 * proposal-service.ts`); this only shapes the UI, the server decides (invariant 8).
 */
import type { ProposalSummary } from "@c4visual/api-contract";

export function changesAsAuthor(
  proposal: Pick<ProposalSummary, "origin" | "createdBy">,
  userId: string | undefined,
): boolean {
  return (
    userId !== undefined && proposal.origin !== "interview" && proposal.createdBy.id === userId
  );
}
