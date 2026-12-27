/**
 * Who wrote the open proposal at a ref, as far as `processEditAccess` needs it (ADR-0023: a
 * keyuser adds commits only to their own proposals). Only a keyuser on a proposal ref asks: the
 * session user's own open proposals (`GET /api/v1/proposals` with `createdBy` and `status`
 * `open`, every page: `listEveryProposal`); found at the ref, the author is the user, else
 * `null` (someone else's, or none open). An interview proposal (origin `interview`) is no
 * proposal a keyuser adds to, its creator's neither (`changesAsAuthor`, ADR-0017, the ADR-0023
 * note "Interview proposals"): its author is `null`, and `interview` says why. Someone
 * else's interview proposal is not among the user's own, so the open interview proposals are read
 * too (`openInterviewProposalsQuery`, the upload's query, every page as well). The
 * proposal's detail is not read, since reading it marks it read (server-proposal-activity).
 */
import { hasRole, ProposalRef, type Session } from "@c4visual/api-contract";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { changesAsAuthor } from "../proposals/author-rights";
import { listEveryProposal, PROPOSALS_QUERY_KEY } from "../proposals/queries";
import { openInterviewProposalsQuery } from "../upload/interview-target";

/** Every open proposal of the session user, newest number first (all pages). */
export function ownOpenProposalsQuery(userId: string) {
  return queryOptions({
    queryKey: [...PROPOSALS_QUERY_KEY, "mine", userId, "open"],
    queryFn: ({ signal }) => listEveryProposal({ createdBy: userId, status: ["open"] }, signal),
    staleTime: 30_000,
  });
}

export interface ProposalAuthor {
  /**
   * The author's user id at a proposal ref (the session user's, when it is theirs), `null` when
   * it is someone else's; `undefined` where nobody asks (not a proposal ref, not a keyuser, an
   * expert) or while loading.
   */
  readonly author: string | null | undefined;
  /**
   * The open proposal at the ref is an interview proposal, the user's own or someone else's:
   * Experts and admins amend it, a keyuser reads and comments only (ADR-0017). False
   * everywhere else.
   */
  readonly interview: boolean;
  /** True while the answer is still loading: the page waits before it decides. */
  readonly pending: boolean;
  /** The question got no answer: nobody knows whether the proposal is still the user's own and open. */
  readonly failed?: boolean;
}

/** The author of the open proposal at `ref` for `processEditAccess` (see the module comment). */
export function useProposalAuthor(session: Session | undefined, ref: string): ProposalAuthor {
  const asks =
    session !== undefined &&
    session.role !== null &&
    hasRole(session.role, "keyuser") &&
    !hasRole(session.role, "expert") &&
    ProposalRef.safeParse(ref).success;
  const own = useQuery({ ...ownOpenProposalsQuery(session?.user.id ?? ""), enabled: asks });
  const interviews = useQuery({ ...openInterviewProposalsQuery(), enabled: asks });
  if (!asks) return { author: undefined, interview: false, pending: false };
  if (own.data === undefined || (interviews.data === undefined && !interviews.isError)) {
    return {
      author: undefined,
      interview: false,
      pending: !own.isError,
      failed: own.isError,
    };
  }
  const userId = session?.user.id;
  const mine = own.data.proposals.find((proposal) => proposal.ref === ref);
  const interview =
    mine?.origin === "interview" ||
    (interviews.data?.proposals.some(
      (proposal) => proposal.ref === ref && proposal.origin === "interview",
    ) ??
      false);
  if (mine === undefined) return { author: null, interview, pending: false };
  return {
    author: changesAsAuthor(mine, userId) ? (userId ?? null) : null,
    interview,
    pending: false,
  };
}
