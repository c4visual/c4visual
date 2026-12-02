import { z } from "zod";
import { IsoDateTime } from "./primitives";
import { CommentBody, ProposalNumber } from "./proposals";

/** Reference read-only (ADR-0017): a reply in the submitted proposal thread, never an operation or file change. */
export const CreateInterviewProposalCommentRequest = z.strictObject({ body: CommentBody });
export type CreateInterviewProposalCommentRequest = z.infer<
  typeof CreateInterviewProposalCommentRequest
>;
export const RevokedInterviewProposalAccess = z.object({
  id: z.uuid(),
  proposalNumber: ProposalNumber,
  revokedAt: IsoDateTime,
});
export type RevokedInterviewProposalAccess = z.infer<typeof RevokedInterviewProposalAccess>;
