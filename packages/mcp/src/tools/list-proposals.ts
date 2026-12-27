import { PROPOSAL_STATUSES } from "@c4visual/api-contract";
import { z } from "zod";
import type { McpContext, McpProposalPage } from "../context";
import { McpToolError } from "../errors";
import { proposalNames, proposalOutput } from "../format/proposals";
import * as out from "./output";
import { cursorArgument, defineTool } from "./tool";

/** The `department` filter as an org key: `einkauf` and `org:einkauf` alike. */
function orgKeyOf(department: string): string {
  return department.startsWith("org:") ? department : `org:${department}`;
}

/** The successful list_proposals result, also registered as its MCP output schema. */
export const ListProposalsOutputSchema = z.strictObject({
  proposals: z.array(
    z.strictObject({
      ...out.proposalFields,
      unread: out.flag.describe("Something happened since you last read it (get_proposal)."),
    }),
  ),
  nextCursor: z.string().optional().describe("Pass it as `cursor` for the next page."),
  names: out.names,
});

export type ListProposalsOutput = z.infer<typeof ListProposalsOutputSchema>;

export const listProposalsTool = defineTool({
  name: "list_proposals",
  title: "List proposals",
  description: [
    "Lists change proposals (proposed changes on which a person decides in the app), newest first. Default: the open ones; `mine` keeps the ones you created, `changesRequested` the ones where a reviewer's 'Rückfrage' (request for changes) waits for an answer.",
    "Read one with get_proposal (description, timeline, review comments); read its files with list_files and get_file with `ref` = the proposal's ref; add to an open proposal of yours with propose_change and `proposal`.",
    "Returns { proposals: [{ number, ref, title, status, target, origin, departments?, catalog?, by, mine?, createdAt, updatedAt, head, stale?, commentCount, changesRequested?, unread? }], nextCursor?, names }: departments = org keys of the departments whose files it changes, and those its setMaintainedBy operations name while it changes a catalog file; unread = something happened since you last read it.",
    'Example: list_proposals {"mine":true} -> {"proposals":[{"number":42,"ref":"proposal/42","title":"Einkauf nutzt das Lieferantenportal","status":"open","target":"main","origin":"mcp","departments":["org:einkauf"],"by":"Anna Huber","mine":true,"createdAt":"2026-11-06T09:12:00.000Z","updatedAt":"2026-11-06T10:30:00.000Z","head":"7d3e…","commentCount":1,"changesRequested":true,"unread":true}],"names":{"org:einkauf":"Einkauf"}}',
  ].join("\n"),
  input: {
    status: z
      .array(z.enum(PROPOSAL_STATUSES))
      .min(1)
      .max(PROPOSAL_STATUSES.length)
      .optional()
      .describe("Statuses to list (any of them), e.g. ['open','merged']. Default: ['open']."),
    target: z
      .string()
      .trim()
      .min(1)
      .max(256)
      .optional()
      .describe("Only proposals into this branch: 'main' or 'scenario/<slug>'."),
    department: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .describe(
        "Only proposals of this department (its files, or a catalog maintainedBy it names): an id or org key, e.g. 'einkauf'.",
      ),
    mine: z.boolean().optional().describe("Only the proposals you created."),
    changesRequested: z
      .boolean()
      .optional()
      .describe("Only proposals with an open 'Rückfrage' (a reviewer asks for changes)."),
    limit: z.number().int().min(1).max(100).default(20).describe("Page size, 1-100 (default 20)."),
    cursor: cursorArgument,
  },
  output: ListProposalsOutputSchema,
  permission: "read",
  readsRef: false,
  async run(args, call) {
    const { ctx } = call;
    const listProposals = ctx.listProposals;
    // Registered only for hosts with proposals (server.ts); kept for the type.
    if (listProposals === undefined) throw new Error("list_proposals without ctx.listProposals");
    const page = await pageOf(ctx, listProposals, args);
    const proposals = page.proposals.map((item) => ({
      ...proposalOutput(item, ctx),
      ...(item.unread ? { unread: true as const } : {}),
    }));
    const keys = proposals.flatMap((item) => item.departments ?? []);
    return {
      proposals,
      ...(page.nextCursor === undefined ? {} : { nextCursor: page.nextCursor }),
      names: keys.length === 0 ? {} : await proposalNames(ctx, [ctx.defaultRef], keys),
    };
  },
});

async function pageOf(
  ctx: McpContext,
  listProposals: NonNullable<McpContext["listProposals"]>,
  args: {
    readonly status?: readonly (typeof PROPOSAL_STATUSES)[number][] | undefined;
    readonly target?: string | undefined;
    readonly department?: string | undefined;
    readonly mine?: boolean | undefined;
    readonly changesRequested?: boolean | undefined;
    readonly limit: number;
    readonly cursor?: string | undefined;
  },
): Promise<McpProposalPage> {
  // A host without a user id has no "mine": nothing is the caller's.
  if (args.mine === true && ctx.userId === undefined) return { proposals: [] };
  const page = await listProposals.call(ctx, {
    status: PROPOSAL_STATUSES.filter((status) => (args.status ?? ["open"]).includes(status)),
    ...(args.target === undefined ? {} : { target: args.target }),
    ...(args.department === undefined ? {} : { department: orgKeyOf(args.department) }),
    ...(args.mine === true && ctx.userId !== undefined ? { createdBy: ctx.userId } : {}),
    ...(args.changesRequested === true ? { changesRequested: true } : {}),
    limit: args.limit,
    ...(args.cursor === undefined ? {} : { cursor: args.cursor }),
  });
  if (page === undefined) {
    throw new McpToolError("invalid_cursor", { key: "invalidCursorFilters" });
  }
  return page;
}
