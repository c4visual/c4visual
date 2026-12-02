/**
 * The open interview proposals (origin `interview`), for a keyuser on a proposal ref: an interview
 * proposal takes files and edits from Experts and admins only (ADR-0017, the ADR-0023 note
 * "Interview proposals"). `useProposalAuthor` reads them to tell someone else's interview
 * proposal apart; the upload then is not offered there (`uploadMode`), and a
 * refusal of a stale list names IT only (`forbiddenInterviewProposal`). Every page of the open
 * interview proposals (`GET /api/v1/proposals` with `origin` and `status`, `listEveryProposal`);
 * the proposal's detail is not read, since reading it marks it read (server-proposal-activity).
 * Only hides actions and picks texts: the server decides (invariant 8).
 */
import { queryOptions } from "@tanstack/react-query";
import { listEveryProposal, PROPOSALS_QUERY_KEY } from "../proposals/queries";

/** Every open interview proposal, newest number first (all pages). */
export function openInterviewProposalsQuery() {
  return queryOptions({
    queryKey: [...PROPOSALS_QUERY_KEY, "interview", "open"],
    queryFn: ({ signal }) => listEveryProposal({ origin: ["interview"], status: ["open"] }, signal),
    staleTime: 30_000,
  });
}
