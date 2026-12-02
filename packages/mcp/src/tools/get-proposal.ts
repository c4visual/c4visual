import { ProposalNumber } from "@c4visual/api-contract";
import { z } from "zod";
import type { McpContext, McpProposal } from "../context";
import { McpToolError } from "../errors";
import { commentOutput, eventOutput, proposalNames, proposalOutput } from "../format/proposals";
import * as out from "./output";
import { defineTool } from "./tool";

/** The successful get_proposal result, also registered as its MCP output schema. */
export const GetProposalOutputSchema = z.strictObject({
  ...out.proposalFields,
  base: z.string().describe("The target head it was created on or last refreshed onto."),
  description: z.string().optional().describe("The author's description; absent when empty."),
  files: z
    .array(out.changedFile)
    .optional()
    .describe(
      "The files it changes against its target, sorted by path: read them with get_file and `ref` = its ref. Absent when it changes none.",
    ),
  events: z.array(out.proposalEvent).describe("The timeline, oldest first, without comments."),
  comments: z.array(out.proposalComment).describe("The review comments, oldest first."),
  names: out.names,
});

export type GetProposalOutput = z.infer<typeof GetProposalOutputSchema>;

export const getProposalTool = defineTool({
  name: "get_proposal",
  title: "Get proposal",
  description: [
    "Reads one change proposal: what it is, its timeline and its review comments, so you can answer a reviewer. A comment with requestsChanges is a 'Rückfrage': the reviewer asks the author for changes; `element` names the changed element it is about.",
    "To answer with a change, read the proposal's files (`files`, with get_file and `ref` = its ref) and call propose_change with `proposal` = its number: that adds a commit to it instead of opening a new proposal. To answer in words, call comment_on_proposal. Closed proposals (merged, declined, withdrawn) take no commits or comments.",
    "Returns { number, ref, title, status, target, origin, departments?, catalog?, by, mine?, createdAt, updatedAt, head, base, stale?, commentCount, changesRequested?, description?, files?: [{ path, change }], events: [{ type, at, by?, commit?, origin?, reason?, … }], comments: [{ id, by, mine?, at, body, element?, requestsChanges?, editedAt? }], names }: files = the files it changes against its target (created, updated, deleted), sorted by path; events oldest first, without the comments; base = the target head it was created on or last refreshed onto.",
    'Example: get_proposal {"proposal":42} -> {"number":42,"ref":"proposal/42","title":"Einkauf nutzt das Lieferantenportal","status":"open","target":"main","origin":"mcp","departments":["org:einkauf"],"by":"Anna Huber","mine":true,"createdAt":"2026-11-06T09:12:00.000Z","updatedAt":"2026-11-06T10:30:00.000Z","head":"7d3e…","base":"4f2a…","commentCount":1,"changesRequested":true,"files":[{"path":"departments/einkauf/einkauf.c4v","change":"updated"}],"events":[{"type":"created","at":"2026-11-06T09:12:00.000Z","by":"Anna Huber","commit":"7d3e…"}],"comments":[{"id":"c1","by":"Jonas Weber","at":"2026-11-06T10:30:00.000Z","body":"Welche Daten fließen ins Portal?","element":"org:einkauf","requestsChanges":true}],"names":{"org:einkauf":"Einkauf"}}',
  ].join("\n"),
  input: {
    proposal: ProposalNumber.describe("The proposal number, e.g. 42 (see list_proposals)."),
  },
  output: GetProposalOutputSchema,
  permission: "read",
  readsRef: false,
  async run(args, call) {
    const { ctx } = call;
    const { proposal, comments, files } = await readProposal(ctx, args.proposal);
    const thread = comments.flatMap((comment) => commentOutput(comment, ctx));
    const keys = [...proposal.departments, ...thread.flatMap((comment) => comment.element ?? [])];
    return {
      ...proposalOutput(proposal, ctx),
      base: proposal.base,
      ...(proposal.description === "" ? {} : { description: proposal.description }),
      ...(files.length === 0 ? {} : { files: files.map(({ path, change }) => ({ path, change })) }),
      events: proposal.events.flatMap(eventOutput),
      comments: thread,
      names:
        keys.length === 0 ? {} : await proposalNames(ctx, [proposal.head, ctx.defaultRef], keys),
    };
  },
});

/**
 * Proposal `number` from the host (`getProposal`), for `get_proposal` and `propose_change` with
 * `proposal`.
 *
 * @throws McpToolError `not_found` when the host has no such proposal the caller may read, or no
 * proposals at all
 */
export async function readProposal(ctx: McpContext, number: number): Promise<McpProposal> {
  const getProposal = ctx.getProposal;
  if (getProposal === undefined) {
    throw new McpToolError("not_found", { key: "noProposals" });
  }
  const found = await getProposal.call(ctx, number);
  if (found === undefined) {
    throw new McpToolError("not_found", { key: "proposalNotFound", params: { number } });
  }
  return found;
}
