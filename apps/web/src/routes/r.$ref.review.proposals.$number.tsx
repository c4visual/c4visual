import { ProposalNumber } from "@c4visual/api-contract";
import { createFileRoute, notFound } from "@tanstack/react-router";
import { ProposalActionsProvider } from "../features/proposals/proposal-action-buttons";
import { ProposalConversationProvider } from "../features/proposals/proposal-conversation-panel";
import { ProposalReviewPage } from "../features/proposals/proposal-review-page";
import { PROPOSAL_REVIEW_SLOTS } from "../features/proposals/review-slots";

/**
 * The review page of one proposal (`#<n>`): what it changes, the diagnostics delta, the merge
 * check, the actions and the Gespräch. `$number` is the decimal proposal number; anything else is
 * not found.
 */
export const Route = createFileRoute("/r/$ref/review/proposals/$number")({
  beforeLoad: ({ params }) => {
    if (!/^[1-9][0-9]{0,14}$/.test(params.number)) throw notFound();
    if (!ProposalNumber.safeParse(Number(params.number)).success) throw notFound();
  },
  component: ProposalReviewRoute,
});

function ProposalReviewRoute() {
  const { ref, number } = Route.useParams();
  const proposal = Number(number);
  return (
    // Keyed by the number: another proposal starts with an empty comment box and without the
    // last one's action note.
    <ProposalConversationProvider key={proposal} number={proposal}>
      <ProposalActionsProvider key={proposal}>
        <ProposalReviewPage currentRef={ref} number={proposal} slots={PROPOSAL_REVIEW_SLOTS} />
      </ProposalActionsProvider>
    </ProposalConversationProvider>
  );
}
