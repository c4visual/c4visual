import { type McpCommentRequest, type McpCommentResult, READ_TOOL_NAMES } from "@c4visual/mcp";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import {
  addedComment,
  connect,
  createdProposal,
  exampleContext,
  PROPOSAL_STORE,
  type TestContext,
} from "./helpers";

// comment_on_proposal: an MCP client answers a review comment in words, through the host's
// `commentOnProposal` (server: ProposalService.addComment over transport `mcp`). The tool checks
// the permission and the input; the host checks the proposal and answers a refusal as a result.

const ANSWER = "Die Bestellungen und die Lieferavis.";

/** What the shared host answers next; `addedComment` unless a case sets it. */
let next: (request: McpCommentRequest) => McpCommentResult = addedComment;

// One host and one session for the file; its records start empty in every case.
let ctx: TestContext;
let session: Awaited<ReturnType<typeof connect>>;
beforeAll(async () => {
  ctx = exampleContext({ comment: (request) => next(request), userId: "u-anna" });
  session = await connect(ctx);
});
afterAll(() => session.close());
beforeEach(() => {
  next = addedComment;
  for (const records of [ctx.requests, ctx.compiledRefs, ctx.errors, ctx.comments]) {
    records.length = 0;
  }
});

describe("comment_on_proposal", () => {
  test("the comment goes to the host with its anchor and comes back as get_proposal lists it", async () => {
    const outcome = await session.call("comment_on_proposal", {
      proposal: 42,
      body: ANSWER,
      element: "org:einkauf",
    });
    expect(outcome.isError, outcome.text).toBe(false);
    expect(outcome.json).toEqual({
      number: 42,
      comment: {
        id: "c4",
        by: "Anna Huber",
        mine: true,
        at: "2026-11-06T11:02:00.000Z",
        body: ANSWER,
        element: "org:einkauf",
      },
    });
    expect(ctx.comments).toEqual([{ proposal: 42, body: ANSWER, element: "org:einkauf" }]);
    // One permission check, about the proposal (no ref); nothing is compiled or read.
    expect(ctx.requests).toEqual([
      { permission: "comment", tool: "comment_on_proposal", proposal: 42 },
    ]);
    expect(ctx.compiledRefs).toEqual([]);
  });

  test("without `element` the comment is not anchored; the body is kept as written", async () => {
    const body = "  Danke!\nIch prüfe das.  ";
    const outcome = await session.call("comment_on_proposal", { proposal: 41, body });
    expect(outcome.isError, outcome.text).toBe(false);
    expect(outcome.json.comment).not.toHaveProperty("element");
    expect(outcome.json.comment.body).toBe(body);
    expect(ctx.comments).toEqual([{ proposal: 41, body }]);
  });

  test.each([
    ["proposal_closed", { key: "commentProposalClosed", params: { number: 40 } }, /is closed/],
    ["not_found", { key: "proposalNotFound", params: { number: 40 } }, /No proposal #40/],
    [
      "forbidden",
      { key: "forbiddenProposal", params: { tool: "comment_on_proposal", number: 40 } },
      /may not call comment_on_proposal on proposal #40/,
    ],
  ] as const)("the host's refusal %s passes through with its text", async (code, text, message) => {
    next = () => ({ status: "refused", code, text });
    const outcome = await session.call("comment_on_proposal", { proposal: 40, body: ANSWER });
    expect(outcome.isError).toBe(true);
    expect(outcome.json).toEqual({ error: { code, message: expect.stringMatching(message) } });
    expect(ctx.errors).toEqual([]);
  });

  test("an anchor the proposal does not change: not_found in the caller's language", async () => {
    const german = exampleContext({
      locale: "de",
      comment: () => ({
        status: "refused",
        code: "not_found",
        text: { key: "commentElementNotChanged", params: { number: 42, element: "data:artikel" } },
      }),
    });
    const own = await connect(german);
    const outcome = await own.call("comment_on_proposal", {
      proposal: 42,
      body: ANSWER,
      element: "data:artikel",
    });
    await own.close();
    expect(outcome.json.error).toEqual({
      code: "not_found",
      message: expect.stringContaining("Vorschlag #42 ändert „data:artikel“ nicht"),
    });
  });

  test.each([
    ["an empty body", { proposal: 42, body: "" }],
    ["a body of only whitespace", { proposal: 42, body: " \n " }],
    ["a body over 4000 characters", { proposal: 42, body: "x".repeat(4001) }],
    ["an anchor that is no element key", { proposal: 42, body: ANSWER, element: "einkauf" }],
    ["no proposal number", { proposal: 0, body: ANSWER }],
  ])("the input schema refuses %s before the host is asked", async (_name, args) => {
    const outcome = await session.call("comment_on_proposal", args);
    expect(outcome.isError).toBe(true);
    expect(outcome.text).toMatch(/Input validation error/);
    expect(ctx.comments).toEqual([]);
  });

  test("a denied call answers forbidden and asks the host nothing", async () => {
    const denied = exampleContext({ comment: addedComment, allow: () => false });
    const own = await connect(denied);
    const outcome = await own.call("comment_on_proposal", { proposal: 42, body: ANSWER });
    await own.close();
    expect(outcome.json.error).toMatchObject({ code: "forbidden" });
    expect(outcome.json.error.message).toMatch(/comment_on_proposal on proposal #42/);
    expect(denied.comments).toEqual([]);
  });

  test("a host that throws answers internal_error and logs, without the detail", async () => {
    const failing = exampleContext({ comment: addedComment, fail: true });
    const own = await connect(failing);
    const outcome = await own.call("comment_on_proposal", { proposal: 42, body: ANSWER });
    await own.close();
    expect(outcome.json.error).toMatchObject({ code: "internal_error" });
    expect(outcome.text).not.toMatch(/secret/);
    expect(failing.errors).toHaveLength(1);
  });
});

describe("registration", () => {
  test("listed after propose_change for a host with commentOnProposal, as a write", async () => {
    const writer = await connect(
      exampleContext({
        propose: createdProposal,
        proposalStore: PROPOSAL_STORE,
        comment: addedComment,
      }),
    );
    const { tools } = await writer.client.listTools();
    await writer.close();
    expect(tools.map((tool) => tool.name).slice(-2)).toEqual([
      "propose_change",
      "comment_on_proposal",
    ]);
    const tool = tools.find((entry) => entry.name === "comment_on_proposal");
    expect(tool?.annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });
    expect([...(tool?.inputSchema.required ?? [])].sort()).toEqual(["body", "proposal"]);
    expect([...(tool?.outputSchema?.required ?? [])].sort()).toEqual(["comment", "number"]);
  });

  test("a host without commentOnProposal (the CLI) does not list it", async () => {
    const reader = await connect(exampleContext({ proposalStore: PROPOSAL_STORE }));
    const { tools } = await reader.client.listTools();
    await reader.close();
    expect(tools.map((tool) => tool.name)).toEqual([
      ...READ_TOOL_NAMES,
      "list_proposals",
      "get_proposal",
    ]);
  });
});
