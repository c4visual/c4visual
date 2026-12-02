import { PROPOSAL_TOOL_NAMES, READ_TOOL_NAMES } from "@c4visual/mcp";
import type { FileSet } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { compiledModel, connect, exampleContext, PROPOSAL_COMMIT, PROPOSAL_STORE } from "./helpers";

// list_proposals: the proposals the caller may read, compact, with a names map.

/**
 * The names map needs only the two departments the proposals name, so `main` is this tiny
 * workspace instead of the example: the first test compiled the whole example and timed out
 * under CI load.
 */
const DEPARTMENTS: FileSet = new Map([
  ["c4visual.json", '{ "dslVersion": "0", "defaultLocale": "de" }\n'],
  ["departments/einkauf/einkauf.c4v", 'department einkauf "Einkauf" {\n}\n'],
  ["departments/produktion/produktion.c4v", 'department produktion "Produktion" {\n}\n'],
]);

// Compiled once per file, before the tests (root CLAUDE.md).
beforeAll(async () => {
  await compiledModel(DEPARTMENTS);
});

async function list(args: Record<string, unknown> = {}, options = {}) {
  const ctx = exampleContext({
    proposalStore: PROPOSAL_STORE,
    userId: "u-anna",
    model: DEPARTMENTS,
    ...options,
  });
  const session = await connect(ctx);
  const outcome = await session.call("list_proposals", args);
  await session.close();
  return { ctx, outcome };
}

describe("list_proposals", () => {
  test("lists the open proposals by default, compact, with the departments' names", async () => {
    const { ctx, outcome } = await list();
    expect(outcome.isError, outcome.text).toBe(false);
    expect(outcome.json).toEqual({
      proposals: [
        {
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
          unread: true,
        },
      ],
      names: { "org:einkauf": "Einkauf" },
    });
    expect(ctx.proposalQueries).toEqual([{ status: ["open"], limit: 20 }]);
    // The names come from the default ref.
    expect(ctx.compiledRefs).toEqual(["main"]);
  });

  test("filters go to the host: statuses in lifecycle order, a bare department id as org key", async () => {
    const { ctx, outcome } = await list({
      status: ["withdrawn", "merged", "open", "merged"],
      target: "scenario/erp-2027",
      department: "einkauf",
      changesRequested: false,
    });
    expect(outcome.isError, outcome.text).toBe(false);
    expect(ctx.proposalQueries).toEqual([
      {
        status: ["open", "merged", "withdrawn"],
        target: "scenario/erp-2027",
        department: "org:einkauf",
        limit: 20,
      },
    ]);
    expect(outcome.json.proposals).toEqual([
      expect.objectContaining({
        number: 40,
        status: "withdrawn",
        departments: ["org:einkauf", "org:produktion"],
        // No display name: the user id.
        by: "u-anna",
        mine: true,
      }),
    ]);
    expect(outcome.json.names).toEqual({
      "org:einkauf": "Einkauf",
      "org:produktion": "Produktion",
    });
  });

  test("closed proposals drop the empty lists and false flags; catalog and stale are flags", async () => {
    const { outcome } = await list({ status: ["merged"] });
    expect(outcome.json).toEqual({
      proposals: [
        {
          number: 41,
          ref: "proposal/41",
          title: "ERP-Kategorie korrigiert",
          status: "merged",
          target: "main",
          origin: "editor",
          catalog: true,
          by: "Jonas Weber",
          createdAt: "2026-11-05T08:00:00.000Z",
          updatedAt: "2026-11-05T09:00:00.000Z",
          head: "41".repeat(20),
          stale: true,
          commentCount: 0,
        },
      ],
      // No element keys: nothing compiled.
      names: {},
    });
  });

  test("mine asks for the caller's proposals; without a user id nothing is the caller's", async () => {
    const mine = await list({ mine: true, changesRequested: true, status: ["open", "merged"] });
    expect(mine.ctx.proposalQueries).toEqual([
      { status: ["open", "merged"], createdBy: "u-anna", changesRequested: true, limit: 20 },
    ]);
    expect(mine.outcome.json.proposals.map((item: { number: number }) => item.number)).toEqual([
      42,
    ]);

    const anonymous = exampleContext({ proposalStore: PROPOSAL_STORE, model: DEPARTMENTS });
    const session = await connect(anonymous);
    const outcome = await session.call("list_proposals", { mine: true });
    const all = await session.call("list_proposals", { status: ["open"] });
    await session.close();
    expect(outcome.json).toEqual({ proposals: [], names: {} });
    expect(anonymous.proposalQueries).toEqual([{ status: ["open"], limit: 20 }]);
    // Without a user id no proposal is marked as the caller's.
    expect(all.json.proposals[0]).not.toHaveProperty("mine");
  });

  test("pages with the host's cursor; an unknown cursor answers invalid_cursor", async () => {
    const statuses = ["open", "merged", "withdrawn"];
    const first = await list({ status: statuses, limit: 2 });
    expect(first.outcome.json.proposals.map((item: { number: number }) => item.number)).toEqual([
      42, 41,
    ]);
    expect(first.outcome.json.nextCursor).toBe("41");
    const second = await list({ status: statuses, limit: 2, cursor: "41" });
    expect(second.outcome.json.proposals.map((item: { number: number }) => item.number)).toEqual([
      40,
    ]);
    expect(second.outcome.json).not.toHaveProperty("nextCursor");
    expect(second.ctx.proposalQueries).toEqual([{ status: statuses, limit: 2, cursor: "41" }]);

    const invalid = await list({ cursor: "abc" });
    expect(invalid.outcome.isError).toBe(true);
    expect(invalid.outcome.json.error.code).toBe("invalid_cursor");
  });

  test("asks once for read, without a ref; a denied call lists nothing", async () => {
    const { ctx } = await list();
    expect(ctx.requests).toEqual([{ permission: "read", tool: "list_proposals" }]);

    const denied = await list({}, { allow: () => false });
    expect(denied.outcome.json.error).toEqual({
      code: "forbidden",
      message: "You may not call list_proposals.",
    });
    expect(denied.ctx.proposalQueries).toEqual([]);
    expect(denied.ctx.compiledRefs).toEqual([]);
  });

  test("a failing host answers internal_error without its message", async () => {
    const { ctx, outcome } = await list({}, { fail: true });
    expect(outcome.json.error.code).toBe("internal_error");
    expect(outcome.text).not.toMatch(/secret/);
    expect(ctx.errors).toHaveLength(1);
  });
});

describe("registration", () => {
  test("a host with proposals lists the proposal tools after the read tools", async () => {
    const session = await connect(exampleContext({ proposalStore: PROPOSAL_STORE }));
    const { tools } = await session.client.listTools();
    await session.close();
    expect(tools.map((tool) => tool.name)).toEqual([...READ_TOOL_NAMES, ...PROPOSAL_TOOL_NAMES]);
    for (const name of PROPOSAL_TOOL_NAMES) {
      expect(tools.find((tool) => tool.name === name)?.annotations).toMatchObject({
        readOnlyHint: true,
        idempotentHint: true,
      });
    }
  });

  test("a host without them (the CLI) gets neither", async () => {
    const session = await connect(exampleContext());
    const { tools } = await session.client.listTools();
    const outcome = await session.call("list_proposals", {});
    await session.close();
    expect(tools.map((tool) => tool.name)).toEqual([...READ_TOOL_NAMES]);
    expect(outcome.text).toMatch(/list_proposals not found/);
  });
});
