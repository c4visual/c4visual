import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import {
  compiledExample,
  connect,
  exampleContext,
  MAIN_COMMIT,
  PROPOSAL_COMMIT,
  PROPOSAL_STORE,
  type TestContext,
} from "./helpers";

// get_proposal: one proposal with its timeline and review comments, compact, so an AI
// client answers the reviewers instead of opening a new proposal.

const OPTIONS = { proposalStore: PROPOSAL_STORE, userId: "u-anna" } as const;

// The example's compile and the connect happen once for the file, before the first test: on a
// loaded CI runner the first case would otherwise pay for both. Each case reads through this one
// session; its records start empty in every case.
let ctx: TestContext;
let session: Awaited<ReturnType<typeof connect>>;
beforeAll(async () => {
  await compiledExample();
  ctx = exampleContext(OPTIONS);
  session = await connect(ctx);
});
afterAll(() => session.close());
beforeEach(() => {
  for (const records of [ctx.requests, ctx.compiledRefs, ctx.errors, ctx.proposalReads]) {
    records.length = 0;
  }
});

async function get(args: Record<string, unknown>) {
  return { ctx, outcome: await session.call("get_proposal", args) };
}

/** A call on a host of its own, for the cases that need other options than the shared one. */
async function getOn(options: Parameters<typeof exampleContext>[0], args: Record<string, unknown>) {
  const own = exampleContext({ ...OPTIONS, ...options });
  const ownSession = await connect(own);
  const outcome = await ownSession.call("get_proposal", args);
  await ownSession.close();
  return { ctx: own, outcome };
}

describe("get_proposal", () => {
  test("an open proposal with a Rückfrage: timeline without comments, the thread without deleted ones", async () => {
    const { outcome } = await get({ proposal: 42 });
    expect(outcome.isError, outcome.text).toBe(false);
    expect(outcome.json).toEqual({
      number: 42,
      ref: "proposal/42",
      title: "Einkauf nutzt das Lieferantenportal",
      status: "open",
      target: "main",
      origin: "mcp",
      departments: ["org:einkauf"],
      by: "Anna Huber",
      mine: true,
      createdAt: "2026-11-06T09:12:00.000Z",
      updatedAt: "2026-11-06T10:30:00.000Z",
      head: PROPOSAL_COMMIT,
      commentCount: 2,
      changesRequested: true,
      base: MAIN_COMMIT,
      description: "Aus dem Interview mit dem Einkauf.",
      // The files it changes, sorted by path as the host lists them.
      files: [
        { path: "departments/einkauf/einkauf.c4v", change: "updated" },
        { path: "departments/einkauf/lieferantenportal.c4v", change: "created" },
      ],
      events: [
        {
          type: "created",
          at: "2026-11-06T09:12:00.000Z",
          by: "Anna Huber",
          commit: PROPOSAL_COMMIT,
        },
      ],
      comments: [
        {
          id: "c1",
          by: "Jonas Weber",
          at: "2026-11-06T10:30:00.000Z",
          body: "Welche Daten fließen ins Portal?",
          element: "org:einkauf",
          requestsChanges: true,
        },
        {
          id: "c3",
          by: "Anna Huber",
          mine: true,
          at: "2026-11-06T10:40:00.000Z",
          body: "Die Bestellungen.",
          editedAt: "2026-11-06T10:41:00.000Z",
        },
      ],
      names: { "org:einkauf": "Einkauf" },
    });
  });

  test("an open proposal is read once, its names from the proposal's head, after one read check", async () => {
    const { ctx } = await get({ proposal: 42 });
    expect(ctx.proposalReads).toEqual([42]);
    // Names from the proposal's head first.
    expect(ctx.compiledRefs).toEqual([PROPOSAL_COMMIT]);
    expect(ctx.requests).toEqual([{ permission: "read", tool: "get_proposal" }]);
  });

  test("a closed proposal: the withdrawal in the timeline, no description; names from the default ref", async () => {
    const { ctx, outcome } = await get({ proposal: 40 });
    expect(outcome.json).toMatchObject({
      number: 40,
      status: "withdrawn",
      target: "scenario/erp-2027",
      events: [
        { type: "created", by: "Anna Huber", commit: "40".repeat(20) },
        { type: "withdrawn", at: "2026-11-04T09:00:00.000Z", by: "Anna Huber" },
      ],
      comments: [],
      names: { "org:einkauf": "Einkauf", "org:produktion": "Produktion" },
    });
    expect(outcome.json).not.toHaveProperty("description");
    // It changes no file (any more): no `files`, as compact answers drop empty lists.
    expect(outcome.json).not.toHaveProperty("files");
    // The archived head is unknown to this host: the default ref names the keys.
    expect(ctx.compiledRefs).toEqual(["40".repeat(20), "main"]);
  });

  test("a merged proposal: the merge in the timeline; no names without keys to name", async () => {
    const merged = await get({ proposal: 41 });
    expect(merged.outcome.json.events).toEqual([
      {
        type: "created",
        at: "2026-11-05T08:00:00.000Z",
        by: "Jonas Weber",
        commit: "41".repeat(20),
      },
      {
        type: "merged",
        at: "2026-11-05T09:00:00.000Z",
        by: "Jonas Weber",
        commit: "4e".repeat(20),
      },
    ]);
    expect(merged.outcome.json.names).toEqual({});
    // A merged proposal still lists what it changed.
    expect(merged.outcome.json.files).toEqual([{ path: "catalog/systems.c4v", change: "updated" }]);
    expect(merged.ctx.compiledRefs).toEqual([]);
  });

  test("every other event type is compacted as documented", async () => {
    const [open] = PROPOSAL_STORE;
    if (open === undefined) throw new Error("no proposal");
    const jonas = { id: "u-jonas", displayName: "Jonas Weber" };
    const store = [
      {
        ...open,
        proposal: {
          ...open.proposal,
          events: [
            { type: "committed", at: "t1", by: jonas, commit: "c".repeat(40), origin: "mcp" },
            {
              type: "refreshed",
              at: "t2",
              by: jonas,
              commit: "d".repeat(40),
              targetHead: "e".repeat(40),
              resolved: true,
            },
            {
              type: "refreshed",
              at: "t3",
              by: jonas,
              commit: "f".repeat(40),
              targetHead: "e".repeat(40),
              resolved: false,
            },
            {
              type: "review_restarted",
              at: "t4",
              by: jonas,
              from: "a".repeat(40),
              to: "b".repeat(40),
            },
            { type: "declined", at: "t5", by: jonas, reason: "Doppelt" },
            { type: "reconciled", at: "t6", by: null, status: "merged" },
          ],
        },
      },
    ] as unknown as typeof PROPOSAL_STORE;
    const { outcome } = await getOn({ proposalStore: store }, { proposal: 42 });
    expect(outcome.isError, outcome.text).toBe(false);
    expect(outcome.json.events).toEqual([
      { type: "committed", at: "t1", by: "Jonas Weber", commit: "c".repeat(40), origin: "mcp" },
      {
        type: "refreshed",
        at: "t2",
        by: "Jonas Weber",
        commit: "d".repeat(40),
        targetHead: "e".repeat(40),
        resolved: true,
      },
      {
        type: "refreshed",
        at: "t3",
        by: "Jonas Weber",
        commit: "f".repeat(40),
        targetHead: "e".repeat(40),
      },
      {
        type: "review_restarted",
        at: "t4",
        by: "Jonas Weber",
        from: "a".repeat(40),
        to: "b".repeat(40),
      },
      { type: "declined", at: "t5", by: "Jonas Weber", reason: "Doppelt" },
      { type: "reconciled", at: "t6", status: "merged" },
    ]);
  });

  test("an unknown number answers not_found", async () => {
    const { outcome } = await get({ proposal: 7 });
    expect(outcome.json.error).toEqual({
      code: "not_found",
      message: "No proposal #7; call list_proposals for the proposals you may read.",
    });
  });

  test("a denied call answers forbidden and reads nothing", async () => {
    const denied = await getOn({ allow: () => false }, { proposal: 42 });
    expect(denied.outcome.json.error.code).toBe("forbidden");
    expect(denied.ctx.proposalReads).toEqual([]);
  });

  test("a malformed number fails validation", async () => {
    const invalid = await get({ proposal: 0 });
    expect(invalid.outcome.text).toMatch(/Input validation error/);
    expect(invalid.ctx.proposalReads).toEqual([]);
  });
});
