import type { ProposalComment, ProposalListItem, ProposalSummary } from "@c4visual/api-contract";
import type { OrgKey } from "@c4visual/model";
import { type StatusChip, type StatusChipLabel, statusChip } from "./proposal-text";

// "Meine Vorschläge" on Mein Bereich (KeyUser design): the rules behind each row, apart from the
// rendering, so they are tested on their own. A row's line is the Key-User line of the list
// (`keyUserLine` of proposal-line.ts).

/** A chip of "Meine Vorschläge": an open proposal reads "in Prüfung bei der IT" there. */
export interface MyStatusChip extends Omit<StatusChip, "label"> {
  readonly label:
    | StatusChipLabel
    | "proposals.mine.status.open"
    | "proposals.mine.status.department";
  /** `department`: the one that approves it. */
  readonly department?: OrgKey;
}

/**
 * The status chip of an own proposal: the list's (`statusChip`), with "in Prüfung bei der IT"
 * for an open one without a Rückfrage (docs/design/README.md, "Prüfung", status chips). Where a department can approve it
 * (ADR-0051) the chip names it, unless the author is its only KeyUser and the Experts are asked (#573), and while the server still works that out it promises nobody's check.
 */
export function myStatusChip(
  proposal: Pick<ProposalSummary, "status" | "reviewState"> & Pick<ProposalListItem, "approval">,
): MyStatusChip {
  const chip = statusChip(proposal);
  if (chip.label !== "proposals.status.open") return chip;
  const { approval } = proposal;
  if (approval?.by === "department" && approval.asksExperts !== true) {
    const { department } = approval;
    return { ...chip, label: "proposals.mine.status.department", department };
  }
  return approval?.by === "checking" ? chip : { ...chip, label: "proposals.mine.status.open" };
}

/** True while an Expert's or admin's Rückfrage on an open proposal waits for its author. */
export function hasOpenChangesRequest(
  proposal: Pick<ProposalSummary, "status" | "reviewState">,
): boolean {
  return proposal.status === "open" && proposal.reviewState === "changes_requested";
}

/**
 * The rows of "Meine Vorschläge": the latest own proposals (`latest`, the newest
 * `MY_PROPOSALS_LIMIT`) and every own proposal with an open Rückfrage among `changesRequested`,
 * however old, so the question that waits for its author is never cut off. Newest number
 * first, each once.
 */
export function myProposalRows<
  T extends Pick<ProposalSummary, "number" | "status" | "reviewState">,
>(latest: readonly T[], changesRequested: readonly T[]): T[] {
  const rows = new Map(latest.map((proposal) => [proposal.number, proposal]));
  for (const proposal of changesRequested) {
    if (hasOpenChangesRequest(proposal) && !rows.has(proposal.number)) {
      rows.set(proposal.number, proposal);
    }
  }
  return [...rows.values()].sort((a, b) => b.number - a.number);
}

/**
 * The Rückfrage that is open while the review state is `changes_requested` (every caller checks
 * it): the latest live comment marked as one, the one the server's list names. The author's
 * comment, commit or refresh resets the review state; when the latest Rückfrage is deleted, an
 * older live one newer than that keeps it open (the server's `reviewStateAfterDelete`).
 */
export function openChangesRequest(
  comments: readonly ProposalComment[],
): ProposalComment | undefined {
  return comments.findLast((comment) => comment.requestsChanges && comment.deletedAt === null);
}
