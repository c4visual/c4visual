import { CommentBody, ProposalNumber } from "@c4visual/api-contract";
import { isElementKey } from "@c4visual/model";
import { z } from "zod";
import { McpToolError } from "../errors";
import { commentOutput } from "../format/proposals";
import * as out from "./output";
import { defineTool } from "./tool";

/** The successful comment_on_proposal result, also registered as its MCP output schema. */
export const CommentOnProposalOutputSchema = z.strictObject({
  number: out.count.describe("The proposal number."),
  comment: out.proposalComment.describe("The comment as get_proposal lists it."),
});

export type CommentOnProposalOutput = z.infer<typeof CommentOnProposalOutputSchema>;

/**
 * `comment_on_proposal`: the caller's comment on an open proposal, through the host's
 * `commentOnProposal` (server: `ProposalService.addComment` over transport `mcp`). As the web app's
 * comment (ADR-0023), the proposal author's comment answers an open 'Rückfrage' and resets the
 * review state; anyone else's leaves it. It never asks a Rückfrage itself.
 */
export const commentOnProposalTool = defineTool({
  name: "comment_on_proposal",
  title: "Comment on proposal",
  description: [
    "Adds your comment to an open change proposal's review thread, e.g. to answer a reviewer's 'Rückfrage' (a comment with requestsChanges, see get_proposal) in words instead of with a commit. Your comment on your own proposal answers its open Rückfrage: changesRequested is reset, as when you add a commit. It changes no files; to change them, use propose_change with `proposal`.",
    "Pass `element` (an element key the proposal changes, e.g. the `element` of the comment you answer) to anchor the comment to that element. Closed proposals (merged, declined, withdrawn) take no comments: proposal_closed.",
    "Returns { number, comment: { id, by, mine?, at, body, element? } }: comment = your new comment as get_proposal lists it.",
    'Example: comment_on_proposal {"proposal":42,"body":"Die Bestellungen und die Lieferavis.","element":"org:einkauf"} -> {"number":42,"comment":{"id":"c4","by":"Anna Huber","mine":true,"at":"2026-11-06T11:02:00.000Z","body":"Die Bestellungen und die Lieferavis.","element":"org:einkauf"}}',
  ].join("\n"),
  input: {
    proposal: ProposalNumber.describe(
      "The number of the open proposal to comment on, e.g. 42 (see list_proposals).",
    ),
    body: CommentBody.describe(
      "The comment: plain text, 1-4000 characters, kept as written (never rendered as HTML).",
    ),
    element: z
      .string()
      .refine((value) => isElementKey(value), "Expected an element key <namespace>:<path>")
      .optional()
      .describe(
        "The key of an element the proposal changes, e.g. 'org:einkauf', to anchor the comment to it.",
      ),
  },
  output: CommentOnProposalOutputSchema,
  permission: "comment",
  readsRef: false,
  proposal: (args) => args.proposal,
  async run(args, call) {
    const { ctx } = call;
    const commentOnProposal = ctx.commentOnProposal;
    // Registered only for hosts with `commentOnProposal` (server.ts); kept for the type.
    if (commentOnProposal === undefined) {
      throw new Error("comment_on_proposal without ctx.commentOnProposal");
    }
    const result = await commentOnProposal.call(ctx, {
      proposal: args.proposal,
      body: args.body,
      ...(args.element === undefined ? {} : { element: args.element }),
    });
    if (result.status === "refused") throw new McpToolError(result.code, result.text);
    const [comment] = commentOutput(result.comment, ctx);
    // A new comment is never deleted; kept for the type.
    if (comment === undefined) throw new Error("comment_on_proposal answered a deleted comment");
    return { number: args.proposal, comment };
  },
});
