// an MCP client follows up on its proposal: list_proposals and get_proposal read the
// proposals, their review comments and the files they change through ProposalService,
// propose_change with `proposal` adds a commit to the caller's open proposal
// (ProposalService.append, origin and transport `mcp`) instead of opening a new one, and
// comment_on_proposal answers in words (ProposalService.addComment over `mcp`). The SDK's
// Streamable HTTP client runs against a listening server on real git and PGlite. The proposals and
// comments the tools read are seeded as the service leaves them: their commits once per file (one
// git fast-import), their rows and the Rückfrage in each test's database. A test makes few MCP
// calls and at most one write.

import type { TokenScope } from "@c4visual/api-contract";
import type { GitWorkspace } from "@c4visual/workspace";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { describe, expect, test, vi } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { type Principal, principalFromAuth } from "../src/auth/permissions.ts";
import type { Role } from "../src/auth/roles.ts";
import { commentIdOf, insertComment } from "../src/proposals/comments.ts";
import { archiveRefOf } from "../src/proposals/proposal-service.ts";
import { insertEvent, updateProposal } from "../src/proposals/store.ts";
import { proposalCommit, seedProposal, useSeededRepository } from "./git-seed.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// Each test compiles a tiny workspace a few times (base, proposal heads) on one server.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const EINKAUF = "departments/einkauf/einkauf.c4v";
const EINKAUF_TEXT = 'department einkauf "Einkauf" {\n  uses erp\n}\n';
const TITLE = "Einkauf heißt jetzt Einkauf und Beschaffung";
/** The proposal's one commit: the department's new display name. */
const RENAMED = { [EINKAUF]: EINKAUF_TEXT.replace('"Einkauf"', '"Einkauf und Beschaffung"') };

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
  [EINKAUF]: EINKAUF_TEXT,
};

/**
 * `main`, proposal #1's commit on its branch and proposal #2's (the same files) on its archive ref,
 * as a withdraw leaves it; each test copies it.
 */
const seeded = useSeededRepository([
  { ref: "main", parent: null, files: BASE },
  proposalCommit({ number: 1, parent: 0, files: RENAMED, title: TITLE, origin: "editor" }),
  {
    ...proposalCommit({ number: 2, parent: 0, files: RENAMED, title: TITLE, origin: "editor" }),
    ref: archiveRefOf(2),
  },
]);

type CallResult = Awaited<ReturnType<Client["callTool"]>>;

/** The JSON text of a tool answer, parsed. */
function jsonOf(result: CallResult) {
  const content = result.content as ReadonlyArray<{ type: string; text?: string }>;
  return JSON.parse(content.map((item) => item.text ?? "").join(""));
}

interface Caller {
  readonly authorization: string;
  readonly userId: string;
  /** The same user as a principal over REST, to read through ProposalService directly. */
  readonly principal: Principal;
}

interface Fixture {
  readonly server: TestServer;
  readonly repository: GitWorkspace;
  /** The seeded `main` commit. */
  readonly main: string;
  token(
    grants: ReadonlyArray<{ role: Role; department?: string }>,
    scopes: readonly TokenScope[],
  ): Promise<Caller>;
  /** Calls one tool over Streamable HTTP as `caller`; `listed` gets the tool names. */
  call(caller: Caller, name: string, args: object, listed?: string[]): Promise<CallResult>;
  /**
   * Proposal #1 by `author` as `ProposalService.create` leaves it (the department's new display
   * name, on `main`; `origin` default `editor`), or with `withdrawn` #2, closed by its author.
   * Returns its head.
   */
  propose(author: Caller, options?: { origin?: "interview"; withdrawn?: boolean }): Promise<string>;
  /** `reviewer`'s Rückfrage on proposal #1, as `ProposalService.addComment` stores it. */
  askBack(reviewer: Caller, body: string, elementKey?: string): Promise<void>;
}

async function setup(): Promise<Fixture> {
  const { repoPath, workspace: repository } = await seeded().copy();
  const [main, head, archived] = seeded().commits as [string, string, string];
  const server = await startServer({ config: { repoPath }, deps: { workspace: repository } });
  const base = await server.app.listen({ host: "127.0.0.1", port: 0 });
  return {
    server,
    repository,
    main,
    async token(grants, scopes) {
      const { userId } = await sessionFor(server, grants);
      const { token } = await createApiToken(server.db, {
        userId,
        name: "mcp client",
        expiresInDays: 1,
        scopes,
      });
      const role = grants[0]?.role ?? null;
      const departments = grants.flatMap((grant) => grant.department ?? []);
      const principal = principalFromAuth({ userId, role, departments }, "rest");
      return { authorization: `Bearer ${token}`, userId, principal };
    },
    async call(caller, name, args, listed) {
      const client = new Client({ name: "c4visual-test", version: "0.0.0" });
      await client.connect(
        new StreamableHTTPClientTransport(new URL("/mcp?lang=en", base), {
          requestInit: { headers: { authorization: caller.authorization } },
        }),
      );
      try {
        if (listed !== undefined) {
          listed.push(...(await client.listTools()).tools.map((tool) => tool.name));
        }
        return await client.callTool({ name, arguments: args as Record<string, unknown> });
      } finally {
        await client.close();
      }
    },
    propose: (author, options = {}) =>
      seedProposal(server, {
        number: options.withdrawn ? 2 : 1,
        base: main,
        head: options.withdrawn ? archived : head,
        files: RENAMED,
        title: TITLE,
        origin: options.origin ?? "editor",
        createdBy: author.userId,
        ...(options.withdrawn ? { closed: { status: "withdrawn" } } : {}),
      }),
    async askBack(reviewer, body, elementKey) {
      const at = new Date();
      const comment = await insertComment(server.db, {
        number: 1,
        author: reviewer.userId,
        body,
        elementKey: elementKey ?? null,
        requestsChanges: true,
        at,
      });
      await insertEvent(server.db, {
        number: 1,
        type: "commented",
        actor: reviewer.userId,
        data: { comment: commentIdOf(comment.id), requestsChanges: true },
        at,
      });
      await updateProposal(server.db, 1, { updatedAt: at, reviewState: "changes_requested" });
    },
  };
}

/** The answer to the reviewer: a second edit on the proposal's version of the file. */
const answer = {
  proposal: 1,
  title: "Antwort: die Beschaffung kam aus der Logistik",
  description: "Auf die Rückfrage von IT.",
  changes: [
    {
      path: EINKAUF,
      edits: [
        { find: "  uses erp\n", replace: "  uses erp\n  // Beschaffung: aus der Logistik\n" },
      ],
    },
  ],
};

const KEYUSER = [{ role: "keyuser", department: "einkauf" }] as const;

describe("list_proposals and get_proposal over Streamable HTTP", () => {
  test("a keyuser finds its proposal with IT's Rückfrage and reads the comment", async () => {
    const fixture = await setup();
    const keyuser = await fixture.token(KEYUSER, ["read", "propose"]);
    const expert = await fixture.token([{ role: "expert" }], ["read", "propose"]);
    const head = await fixture.propose(keyuser);
    await fixture.askBack(expert, "Warum der neue Name?", "org:einkauf");

    const listed: string[] = [];
    const mine = await fixture.call(
      keyuser,
      "list_proposals",
      { mine: true, changesRequested: true },
      listed,
    );
    expect(listed).toEqual(expect.arrayContaining(["list_proposals", "get_proposal"]));
    expect(jsonOf(mine)).toEqual({
      proposals: [
        expect.objectContaining({
          number: 1,
          ref: "proposal/1",
          status: "open",
          target: "main",
          origin: "editor",
          departments: ["org:einkauf"],
          mine: true,
          head,
          commentCount: 1,
          changesRequested: true,
          unread: true,
        }),
      ],
      // Named on the default ref.
      names: { "org:einkauf": "Einkauf" },
    });

    const detail = jsonOf(await fixture.call(keyuser, "get_proposal", { proposal: 1 }));
    expect(detail).toMatchObject({
      number: 1,
      base: fixture.main,
      mine: true,
      changesRequested: true,
      // The files it changes against main, for get_file with `ref` = proposal/1.
      files: [{ path: EINKAUF, change: "updated" }],
      events: [{ type: "created", commit: head }],
      comments: [{ body: "Warum der neue Name?", element: "org:einkauf", requestsChanges: true }],
      // Named on the proposal's head.
      names: { "org:einkauf": "Einkauf und Beschaffung" },
    });
    expect(detail.comments[0]).not.toHaveProperty("mine");
    // get_proposal marked it read, as the web app's detail does.
    const after = await fixture.server.app.proposals.list(
      {},
      {
        principal: keyuser.principal,
        transport: "mcp",
      },
    );
    expect(after.proposals[0]?.unread).toBe(false);
  });

  test("an expert's view: not theirs; unknown numbers are not_found", async () => {
    const fixture = await setup();
    const keyuser = await fixture.token(KEYUSER, ["read", "propose"]);
    const expert = await fixture.token([{ role: "expert" }], ["read"]);
    await fixture.propose(keyuser);
    const all = jsonOf(
      await fixture.call(expert, "list_proposals", { status: ["open", "merged"] }),
    );
    expect(all.proposals.map((item: { number: number }) => item.number)).toEqual([1]);
    expect(all.proposals[0]).not.toHaveProperty("mine");
    const unknown = await fixture.call(expert, "get_proposal", { proposal: 99 });
    expect(jsonOf(unknown).error.code).toBe("not_found");
  });
});

describe("propose_change with proposal over Streamable HTTP", () => {
  test("the author's answer is one commit on the proposal; main never moves", async () => {
    const fixture = await setup();
    const keyuser = await fixture.token(KEYUSER, ["read", "propose"]);
    const expert = await fixture.token([{ role: "expert" }], ["read", "propose"]);
    const head = await fixture.propose(keyuser);
    await fixture.askBack(expert, "Warum der neue Name?");

    const appended = await fixture.call(keyuser, "propose_change", answer);
    expect(appended.isError, JSON.stringify(appended)).toBeFalsy();
    const result = jsonOf(appended);
    expect(result).toMatchObject({
      ref: "main",
      proposal: {
        number: 1,
        ref: "proposal/1",
        url: "http://localhost:3000/r/main/review/proposals/1",
      },
      appended: true,
      files: [{ path: EINKAUF, change: "updated" }],
    });
    expect(await fixture.repository.resolve("refs/heads/main")).toBe(fixture.main);
    expect(await fixture.repository.resolve("refs/heads/proposal/1")).toBe(result.commit);
    const files = await fixture.repository.readFiles(result.commit);
    expect(files.get(EINKAUF)).toBe(
      'department einkauf "Einkauf und Beschaffung" {\n  uses erp\n  // Beschaffung: aus der Logistik\n}\n',
    );
    const commit = await fixture.repository.readCommit(result.commit);
    expect(commit?.parents).toEqual([head]);
    expect(commit?.message).toMatch(
      /^Antwort: die Beschaffung kam aus der Logistik\n\nAuf die Rückfrage von IT\./,
    );

    // The author's commit resets the Rückfrage; the timeline names the channel.
    const detail = await fixture.server.app.proposals.get(1);
    expect(detail?.reviewState).toBeUndefined();
    expect(detail?.head).toBe(result.commit);
    expect(detail?.events.at(-1)).toMatchObject({
      type: "committed",
      commit: result.commit,
      origin: "mcp",
    });
  });

  test("refusals: a colleague, a viewer, an unknown and a withdrawn proposal", async () => {
    const fixture = await setup();
    const author = await fixture.token(KEYUSER, ["read", "propose"]);
    const colleague = await fixture.token(KEYUSER, ["read", "propose"]);
    const viewer = await fixture.token([{ role: "viewer" }], ["read"]);
    const head = await fixture.propose(author);
    await fixture.propose(author, { withdrawn: true });
    const errorOf = async (caller: Caller, args: object) => {
      const result = await fixture.call(caller, "propose_change", args);
      expect(result.isError).toBe(true);
      return jsonOf(result).error;
    };

    // Only the author or a reviewer adds commits (ADR-0023); a viewer may not propose at all.
    expect(await errorOf(colleague, answer)).toMatchObject({ code: "forbidden" });
    expect(await errorOf(viewer, answer)).toMatchObject({ code: "forbidden" });
    expect((await errorOf(colleague, answer)).message).toContain(
      "Only its author, Experts and admins add to this proposal",
    );
    expect(await errorOf(author, { ...answer, proposal: 99 })).toMatchObject({
      code: "not_found",
    });
    expect(await fixture.repository.resolve("refs/heads/proposal/1")).toBe(head);

    // Closed proposals take no commits: #2, withdrawn by its author.
    expect(await errorOf(author, { ...answer, proposal: 2 })).toMatchObject({
      code: "proposal_closed",
    });
    expect(await fixture.repository.resolve("refs/heads/main")).toBe(fixture.main);
  });

  test("an interview proposal takes no commit from its KeyUser creator", async () => {
    // ADR-0017: after an interview's submit its participant reads and comments only; an Expert
    // amends the files (the REST case: interview-proposal-access.test.ts).
    const fixture = await setup();
    const keyuser = await fixture.token(KEYUSER, ["read", "propose"]);
    const head = await fixture.propose(keyuser, { origin: "interview" });
    const refused = await fixture.call(keyuser, "propose_change", answer);
    expect(refused.isError).toBe(true);
    expect(jsonOf(refused).error).toMatchObject({ code: "forbidden" });
    expect(await fixture.repository.resolve("refs/heads/proposal/1")).toBe(head);
  });
});

describe("comment_on_proposal over Streamable HTTP", () => {
  const ANSWER = "Die Beschaffung kam aus der Logistik.";

  test("the author's comment answers the Rückfrage (ADR-0023): the review state is reset", async () => {
    const fixture = await setup();
    const keyuser = await fixture.token(KEYUSER, ["read", "propose"]);
    const expert = await fixture.token([{ role: "expert" }], ["read", "propose"]);
    await fixture.propose(keyuser);
    await fixture.askBack(expert, "Warum der neue Name?", "org:einkauf");

    const listed: string[] = [];
    const answered = await fixture.call(
      keyuser,
      "comment_on_proposal",
      { proposal: 1, body: ANSWER, element: "org:einkauf" },
      listed,
    );
    expect(answered.isError, JSON.stringify(answered)).toBeFalsy();
    expect(listed).toContain("comment_on_proposal");
    expect(jsonOf(answered)).toEqual({
      number: 1,
      comment: {
        id: expect.any(String),
        by: expect.any(String),
        mine: true,
        at: expect.any(String),
        body: ANSWER,
        element: "org:einkauf",
      },
    });
    const detail = await fixture.server.app.proposals.get(1);
    expect(detail?.reviewState).toBeUndefined();
    expect(detail?.commentCount).toBe(2);
    expect(detail?.events.at(-1)).toMatchObject({
      type: "commented",
      by: { id: keyuser.userId },
      requestsChanges: false,
    });
  });

  test("another user's comment is added; the Rückfrage stays open for the author", async () => {
    const fixture = await setup();
    const keyuser = await fixture.token(KEYUSER, ["read", "propose"]);
    const expert = await fixture.token([{ role: "expert" }], ["read", "propose"]);
    const colleague = await fixture.token(
      [{ role: "keyuser", department: "vertrieb" }],
      ["read", "propose"],
    );
    await fixture.propose(keyuser);
    await fixture.askBack(expert, "Warum der neue Name?");

    const other = await fixture.call(colleague, "comment_on_proposal", {
      proposal: 1,
      body: "Bei uns heißt es auch so.",
    });
    expect(other.isError, JSON.stringify(other)).toBeFalsy();
    // Mine for the colleague who wrote it; not a Rückfrage.
    expect(jsonOf(other).comment).toMatchObject({ mine: true, body: "Bei uns heißt es auch so." });
    expect(jsonOf(other).comment).not.toHaveProperty("requestsChanges");
    const detail = await fixture.server.app.proposals.get(1);
    expect(detail?.reviewState).toBe("changes_requested");
    expect(detail?.commentCount).toBe(2);
  });

  test("refusals: a closed proposal, an unknown one, an anchor it does not change, a read-only token", async () => {
    const fixture = await setup();
    const author = await fixture.token(KEYUSER, ["read", "propose"]);
    const viewer = await fixture.token([{ role: "viewer" }], ["read"]);
    await fixture.propose(author);
    await fixture.propose(author, { withdrawn: true });
    const errorOf = async (caller: Caller, args: object) => {
      const result = await fixture.call(caller, "comment_on_proposal", args);
      expect(result.isError).toBe(true);
      return jsonOf(result).error;
    };

    // A closed proposal is read-only (ADR-0023): #2, withdrawn by its author.
    expect(await errorOf(author, { proposal: 2, body: ANSWER })).toMatchObject({
      code: "proposal_closed",
      message:
        "Proposal #2 is closed (merged, declined or withdrawn) and takes no comments; nothing was posted.",
    });
    expect(await errorOf(author, { proposal: 99, body: ANSWER })).toMatchObject({
      code: "not_found",
    });
    expect(
      await errorOf(author, { proposal: 1, body: ANSWER, element: "element:erp" }),
    ).toMatchObject({ code: "not_found", message: expect.stringContaining('"element:erp"') });
    // Commenting needs the propose scope (ADR-0024).
    expect(await errorOf(viewer, { proposal: 1, body: ANSWER })).toMatchObject({
      code: "forbidden",
    });
    // Only the token is the reason: a viewer may comment (#760).
    expect((await errorOf(viewer, { proposal: 1, body: ANSWER })).message).toBe(
      'You may not call comment_on_proposal on proposal #1. This connection lacks the permission "Propose".',
    );
    const detail = await fixture.server.app.proposals.get(1);
    expect(detail?.commentCount).toBe(0);
  });
});
