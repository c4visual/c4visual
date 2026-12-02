/**
 * "Erneut versuchen" in the promote and map dialogs without a second proposal. `createProposal`
 * takes no idempotency key, so a create whose answer was lost (a network failure, a 5xx after the
 * server stored it) may have made the proposal already. Before the dialog sends it again, it
 * looks for the proposal the lost create made: the newest open proposals of the user on the
 * target with origin `review`, and among them the one with the same title, base and operations
 * (its change summary), created after the first attempt went out. Found, the dialog shows it as
 * sent; not found, it sends again; the lookup failing, it sends nothing (the note stays).
 * A commit needs no lookup: `commitEdits` carries `expectedHead`, so a second commit after a
 * lost answer is refused (`ref_changed`) instead of landing twice.
 */
import {
  type CreateOperationsProposalRequest,
  type ProposalListItem,
  type ProposalSummary,
  ROUTES,
} from "@c4visual/api-contract";
import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { callApi, refsQuery } from "../../lib/api";
import type { EditSubmitted } from "../edit/submit";
import { PROPOSALS_QUERY_KEY } from "./queries";
import type { ReviewSubmitKind } from "./review-submit";

/** How far the server's clock may be behind the browser's when it stamps `createdAt`. */
export const CLOCK_SKEW_MS = 15 * 60 * 1000;

/** How many of the newest matching proposals the lookup reads. */
const LOOKUP_LIMIT = 20;

/** A create that went out: what it sent, by whom, and when its first attempt started. */
export interface SentProposal {
  readonly request: CreateOperationsProposalRequest;
  /** `Session.user.id`. */
  readonly author: string;
  /** `Date.now()` when the first attempt went out. */
  readonly at: number;
}

/** Whether `item` is the proposal `sent` made. */
export function isSentProposal(item: ProposalListItem, sent: SentProposal): boolean {
  const { request } = sent;
  if (item.status !== "open" || item.origin !== "review") return false;
  if (item.createdBy.id !== sent.author || item.target !== request.target) return false;
  if (item.title !== request.title || item.base !== request.base) return false;
  if (Date.parse(item.createdAt) < sent.at - CLOCK_SKEW_MS) return false;
  const summary = item.changeSummary;
  if (summary === undefined || summary.count !== request.operations.length) return false;
  return summary.summaries.every(
    (line, index) => "op" in line && line.op === request.operations[index]?.op,
  );
}

/** The proposal the create `sent` made, if the server has one; throws when the lookup fails. */
export async function findSentProposal(
  sent: SentProposal,
  signal?: AbortSignal,
): Promise<ProposalSummary | undefined> {
  const answer = await callApi(ROUTES.listProposals, {
    query: {
      status: ["open"],
      target: [sent.request.target],
      origin: ["review"],
      createdBy: sent.author,
      limit: LOOKUP_LIMIT,
    },
    signal,
  });
  return answer.proposals.find((item) => isSentProposal(item, sent));
}

/** What `useReviewRetry` gives a dialog. */
export interface ReviewRetry {
  /** Before every send: the proposal's request, `undefined` for a commit. */
  readonly onSend: (request: CreateOperationsProposalRequest | undefined) => void;
  /** "Erneut versuchen". */
  readonly retry: () => void;
  /** The proposal a lost create made, found by the retry: the dialog shows it as sent. */
  readonly recovered: EditSubmitted | undefined;
}

/**
 * "Erneut versuchen" of a review dialog: a failed preview is fetched again (`retryPreview`), a
 * failed commit sent again (`resend`), a failed proposal sent again only when the lookup finds
 * no proposal it made (`findSentProposal`).
 */
export function useReviewRetry(input: {
  readonly author: string | undefined;
  /** The submit's problem (`useEditSubmit`); `undefined`: the preview's. */
  readonly problem: unknown;
  readonly sending: ReviewSubmitKind;
  readonly resend: () => void;
  readonly retryPreview: () => void;
}): ReviewRetry {
  const queryClient = useQueryClient();
  const sent = useRef<{ request: CreateOperationsProposalRequest; at: number } | undefined>(
    undefined,
  );
  const checking = useRef(false);
  const [recovered, setRecovered] = useState<EditSubmitted | undefined>(undefined);
  const onSend = (request: CreateOperationsProposalRequest | undefined) => {
    if (request === undefined) return;
    const same =
      sent.current !== undefined &&
      JSON.stringify(sent.current.request) === JSON.stringify(request);
    if (!same) sent.current = { request, at: Date.now() };
  };
  const retry = () => {
    const { author, problem, sending } = input;
    if (problem === undefined) {
      input.retryPreview();
      return;
    }
    const last = sent.current;
    if (sending !== "propose" || last === undefined || author === undefined) {
      input.resend();
      return;
    }
    if (checking.current) return;
    checking.current = true;
    findSentProposal({ ...last, author })
      .then((found) => {
        if (found === undefined) {
          input.resend();
          return;
        }
        setRecovered({ kind: "proposal", proposal: found });
        void queryClient.invalidateQueries({ queryKey: PROPOSALS_QUERY_KEY });
        void queryClient.invalidateQueries({ queryKey: refsQuery.queryKey });
      })
      // The lookup failed too: nothing is sent, the note stays for the next try.
      .catch(() => undefined)
      .finally(() => {
        checking.current = false;
      });
  };
  return { onSend, retry, recovered };
}
