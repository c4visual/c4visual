import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProposalActivity, ProposalDetail, ProposalsResponse } from "@c4visual/api-contract";
import { type GitRunner, GitWorkspace } from "@c4visual/workspace";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { describe, expect, test } from "vitest";
import type { GrantSource } from "../src/auth/access.ts";
import { createApiToken } from "../src/auth/api-tokens.ts";
import type { Grant } from "../src/auth/permissions.ts";
import { proposalReads } from "../src/db/schema.ts";
import {
  deleteProposal,
  insertEvent,
  insertProposal,
  markProposalRead,
  type NewProposalRow,
  openProposalsWithMergedIntent,
  updateProposal,
} from "../src/proposals/store.ts";
import { knownBare } from "./git-seed.ts";
import { sessionFor, type TestServer, userWith, useTestServer } from "./helpers.ts";

// In-app notifications for proposals (ADR-0023): the list's unread markers, the read marker a
// detail read sets (`proposal_reads`), `GET /api/v1/proposals/activity` and the query that finds
// half-done merges for both. Rows and events are seeded directly, without git or compiles:
// none of this reads a branch.

const startServer = useTestServer();

const ACTIVITY = "/api/v1/proposals/activity";
const COMMIT = "0".repeat(40);

/**
 * The git of a repository without refs, answered without a git process: the list, the
 * detail and the comments look up the proposals' branches and find none, as in a new repository.
 * On a loaded machine those lookups (one per list, two per detail) took longer than the tests.
 * Any other git call fails the test.
 */
const noRefs: GitRunner = {
  run: async (_binary, _gitDir, args) => {
    const answer = { stdout: Buffer.alloc(0), stderr: "", exitCode: 0 };
    if (args[0] === "for-each-ref") return answer;
    throw new Error(`unexpected git ${args.join(" ")}`);
  },
  start: (_binary, _gitDir, args) => {
    throw new Error(`unexpected git ${args.join(" ")}`);
  },
};
const NO_REPOSITORY = join(tmpdir(), "c4v-test-no-repository");

/** A session cookie or an API token. */
type Credentials = { readonly cookie: string } | { readonly token: string };

interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown> & { code?: string };
}

async function call(
  app: FastifyInstance,
  method: "GET" | "POST" | "PATCH",
  url: string,
  credentials: Credentials | null,
  payload?: Record<string, unknown>,
): Promise<Answer> {
  const headers: Record<string, string> = {};
  if (credentials !== null && "cookie" in credentials) headers.cookie = credentials.cookie;
  if (credentials !== null && "token" in credentials) {
    headers.authorization = `Bearer ${credentials.token}`;
  }
  const response = await app.inject({
    method,
    url,
    headers,
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: response.statusCode, body: response.json() };
}

type RoleGrant = { role: "viewer" | "keyuser" | "expert" | "admin"; department?: string };

interface Fixture {
  readonly server: TestServer;
  readonly app: FastifyInstance;
  session(grants: readonly RoleGrant[]): Promise<{ cookie: string; userId: string }>;
  /** Proposal `number` of `createdBy` as a create leaves it: the row and its `created` event. */
  seed(number: number, createdBy: string, values?: Partial<NewProposalRow>): Promise<void>;
  /** The caller's list, as `number → unread`. */
  unread(credentials: Credentials): Promise<Record<number, boolean>>;
  activity(credentials: Credentials): Promise<ProposalActivity>;
  /** Opens the detail, which marks it read. */
  open(credentials: Credentials, number: number): Promise<ProposalDetail>;
  comment(
    credentials: Credentials,
    number: number,
    body?: Record<string, unknown>,
  ): Promise<string>;
}

async function setup(options: { grants?: GrantSource } = {}): Promise<Fixture> {
  const workspace = await GitWorkspace.open(NO_REPOSITORY, { runner: knownBare(noRefs) });
  const server = await startServer({
    config: { repoPath: NO_REPOSITORY },
    deps: { workspace, ...(options.grants ? { grants: options.grants } : {}) },
  });
  // Ready first: the startup reconcile would delete rows seeded before it.
  await server.app.ready();
  const { app } = server;
  return {
    server,
    app,
    session: (grants) => sessionFor(server, grants),
    seed: async (number, createdBy, values = {}) => {
      await insertProposal(server.db, {
        number,
        title: `Vorschlag ${number}`,
        targetRef: "main",
        ref: `proposal/${number}`,
        baseCommit: COMMIT,
        headCommit: COMMIT,
        origin: "form",
        departments: ["vertrieb"],
        createdBy,
        ...values,
      });
      await insertEvent(server.db, {
        number,
        type: "created",
        actor: createdBy,
        data: { commit: COMMIT },
      });
    },
    unread: async (credentials) => {
      const answer = await call(app, "GET", "/api/v1/proposals", credentials);
      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
      return Object.fromEntries(
        ProposalsResponse.parse(answer.body).proposals.map((item) => [item.number, item.unread]),
      );
    },
    activity: async (credentials) => {
      const answer = await call(app, "GET", ACTIVITY, credentials);
      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
      return ProposalActivity.parse(answer.body);
    },
    open: async (credentials, number) => {
      const answer = await call(app, "GET", `/api/v1/proposals/${number}`, credentials);
      expect(answer.status, JSON.stringify(answer.body)).toBe(200);
      return ProposalDetail.parse(answer.body);
    },
    comment: async (credentials, number, body = { body: "Frage" }) => {
      const answer = await call(app, "POST", `/api/v1/proposals/${number}/comments`, credentials, {
        ...body,
      });
      expect(answer.status, JSON.stringify(answer.body)).toBe(201);
      return String(answer.body.id);
    },
  };
}

async function tokenOf(server: TestServer, userId: string) {
  const { token } = await createApiToken(server.db, {
    userId,
    name: "poll",
    expiresInDays: 1,
    scopes: ["read"],
  });
  return { token };
}

describe("proposal_reads", () => {
  test("the migration adds the table; a marker only moves forward and goes with its proposal", async () => {
    const fixture = await setup();
    const { db } = fixture.server;
    const author = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    await fixture.seed(1, author.userId);
    const markers = () =>
      db
        .select({ lastEventId: proposalReads.lastEventId, userId: proposalReads.userId })
        .from(proposalReads)
        .where(eq(proposalReads.number, 1));

    await markProposalRead(db, { number: 1, userId: author.userId, lastEventId: 5 });
    // A read that finishes late (it saw fewer events) brings no news back.
    await markProposalRead(db, { number: 1, userId: author.userId, lastEventId: 3 });
    expect(await markers()).toEqual([{ lastEventId: 5, userId: author.userId }]);
    await markProposalRead(db, { number: 1, userId: author.userId, lastEventId: 8 });
    expect(await markers()).toEqual([{ lastEventId: 8, userId: author.userId }]);

    await deleteProposal(db, 1);
    expect(await markers()).toEqual([]);
  });
});

describe("unread markers", () => {
  test("list items carry unread; reading a detail marks it read up to its newest event", async () => {
    const fixture = await setup();
    const { server } = fixture;
    const author = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const expert = await fixture.session([{ role: "expert" }]);
    const viewer = await fixture.session([{ role: "viewer" }]);
    await fixture.seed(1, author.userId);
    await fixture.seed(2, expert.userId);

    // A new proposal is news for everyone but its creator.
    expect(await fixture.unread(author)).toEqual({ 1: false, 2: true });
    expect(await fixture.unread(expert)).toEqual({ 1: true, 2: false });
    expect(await fixture.unread(viewer)).toEqual({ 1: true, 2: true });

    // Opening the detail clears it for the reader only.
    await fixture.open(expert, 1);
    expect(await fixture.unread(expert)).toEqual({ 1: false, 2: false });
    expect(await fixture.unread(viewer)).toEqual({ 1: true, 2: true });

    // The author's comment is news for the others, never for the author.
    const reply = await fixture.comment(author, 1);
    expect(await fixture.unread(author)).toEqual({ 1: false, 2: true });
    expect(await fixture.unread(expert)).toEqual({ 1: true, 2: false });

    // Edits write no event, so they are no news.
    await fixture.open(expert, 1);
    const edited = await call(
      fixture.app,
      "PATCH",
      `/api/v1/proposals/1/comments/${reply}`,
      author,
      {
        body: "Frage, präzisiert",
      },
    );
    expect(edited.status).toBe(200);
    expect((await fixture.unread(expert))[1]).toBe(false);

    // Commits and the startup reconcile (by nobody) are news; close intents are not.
    await insertEvent(server.db, { number: 1, type: "close_intent", actor: expert.userId });
    expect((await fixture.unread(author))[1]).toBe(false);
    await insertEvent(server.db, {
      number: 1,
      type: "committed",
      actor: expert.userId,
      data: { commit: COMMIT, origin: "editor" },
    });
    expect((await fixture.unread(author))[1]).toBe(true);
    await fixture.open(author, 1);
    await insertEvent(server.db, {
      number: 1,
      type: "reconciled",
      actor: null,
      data: { status: "declined" },
    });
    expect((await fixture.unread(author))[1]).toBe(true);
    expect((await fixture.unread(expert))[1]).toBe(true);

    // Any channel reads for its user: a [read] token opening the detail clears the marker.
    const token = await tokenOf(server, expert.userId);
    expect((await fixture.unread(token))[1]).toBe(true);
    await fixture.open(token, 1);
    expect((await fixture.unread(expert))[1]).toBe(false);
    // The detail itself is unchanged: no unread field, the whole timeline.
    const detail = await fixture.open(expert, 1);
    expect(detail).not.toHaveProperty("unread");
    expect(detail.events.map((event) => event.type)).toEqual([
      "created",
      "commented",
      "committed",
      "reconciled",
    ]);
  });
});

describe("GET /api/v1/proposals/activity", () => {
  test("awaitingReview: open proposals without a Rückfrage that others created, for reviewers", async () => {
    const fixture = await setup();
    const { server } = fixture;
    const keyuser = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const viewer = await fixture.session([{ role: "viewer" }]);
    const expert = await fixture.session([{ role: "expert" }]);
    const admin = await fixture.session([{ role: "admin" }]);
    await fixture.seed(1, keyuser.userId);
    await fixture.seed(2, keyuser.userId, { reviewState: "changes_requested" });
    await fixture.seed(3, keyuser.userId, { status: "declined", closedAt: new Date() });
    await fixture.seed(4, expert.userId);
    await fixture.seed(5, admin.userId);

    // Reviewers count what waits for them: their own proposals and closed ones never.
    expect((await fixture.activity(expert)).awaitingReview).toBe(2); // #1, #5
    expect((await fixture.activity(admin)).awaitingReview).toBe(2); // #1, #4
    // Only Experts and admins review.
    expect((await fixture.activity(keyuser)).awaitingReview).toBe(0);
    expect((await fixture.activity(viewer)).awaitingReview).toBe(0);

    // A Rückfrage hands #1 to its author; the author's reply hands it back.
    await fixture.comment(expert, 1, { body: "Bitte ergänzen", requestsChanges: true });
    expect((await fixture.activity(expert)).awaitingReview).toBe(1);
    await fixture.comment(keyuser, 1, { body: "Ergänzt" });
    expect((await fixture.activity(expert)).awaitingReview).toBe(2);
    // Reading changes nothing here: what waits, waits.
    await fixture.open(expert, 1);
    expect((await fixture.activity(expert)).awaitingReview).toBe(2);
    await updateProposal(server.db, 1, { status: "merged", mergedAt: new Date() });
    expect((await fixture.activity(expert)).awaitingReview).toBe(1);
  });

  test("mineWithNews: the caller's own proposals, any status, with news since their last read", async () => {
    const fixture = await setup();
    const { server } = fixture;
    const author = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const colleague = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const expert = await fixture.session([{ role: "expert" }]);
    await fixture.seed(1, author.userId);
    await fixture.seed(2, author.userId);
    await fixture.seed(3, colleague.userId);

    // Their own creations are no news; others' proposals never count as theirs.
    expect(await fixture.activity(author)).toEqual({ awaitingReview: 0, mineWithNews: 0 });

    // IT asks back on #1 and comments on the colleague's #3.
    await fixture.comment(expert, 1, { body: "Rückfrage", requestsChanges: true });
    await fixture.comment(expert, 3, { body: "Notiz" });
    expect((await fixture.activity(author)).mineWithNews).toBe(1);
    expect((await fixture.activity(colleague)).mineWithNews).toBe(1);

    // Opening the detail clears it; the author's own reply brings nothing back.
    await fixture.open(author, 1);
    expect((await fixture.activity(author)).mineWithNews).toBe(0);
    await fixture.comment(author, 1, { body: "Antwort" });
    expect((await fixture.activity(author)).mineWithNews).toBe(0);

    // A close by a reviewer is news on a closed proposal too.
    await updateProposal(server.db, 2, { status: "declined", closedAt: new Date() });
    await insertEvent(server.db, {
      number: 2,
      type: "declined",
      actor: expert.userId,
      data: { reason: "Doppelt" },
    });
    expect((await fixture.activity(author)).mineWithNews).toBe(1);
    await fixture.open(author, 2);
    expect((await fixture.activity(author)).mineWithNews).toBe(0);
    // The expert's counts do not depend on the author's reads.
    expect((await fixture.activity(expert)).mineWithNews).toBe(0);
  });

  test("every role and [read] tokens poll it; 401 without credentials; no proposal number", async () => {
    const fixture = await setup();
    const { app, server } = fixture;
    const viewer = await fixture.session([{ role: "viewer" }]);
    expect(await fixture.activity(viewer)).toEqual({ awaitingReview: 0, mineWithNews: 0 });
    expect(await fixture.activity(await tokenOf(server, viewer.userId))).toEqual({
      awaitingReview: 0,
      mineWithNews: 0,
    });
    const anonymous = await call(app, "GET", ACTIVITY, null);
    expect([anonymous.status, anonymous.body.code]).toEqual([401, "unauthenticated"]);
    // Not `/api/v1/proposals/:number`, also with a proposal row in the table.
    await fixture.seed(1, viewer.userId);
    expect(Object.keys(await fixture.activity(viewer)).sort()).toEqual([
      "awaitingReview",
      "mineWithNews",
    ]);
  });

  test("a grant-only principal counts and sees news only on its own grant's proposals", async () => {
    // The access hook admits grants bound to the route's transport; these routes are REST.
    const invitation: Grant = {
      actions: ["read", "propose"],
      department: "vertrieb",
      transport: "rest",
      originRef: "interview-1",
    };
    const interviewOnly: Grant = {
      ...invitation,
      transport: "interview",
      originRef: "interview-2",
    };
    const granted = new Map<string, readonly Grant[]>();
    const fixture = await setup({ grants: async (userId) => granted.get(userId) ?? [] });
    const { server } = fixture;
    const invitee = await fixture.session([]);
    const stranger = await fixture.session([]);
    granted.set(invitee.userId, [invitation, interviewOnly]);
    const expert = await userWith(server, [{ role: "expert" }]);
    await fixture.seed(1, invitee.userId, { origin: "interview", originRef: "interview-1" });
    await fixture.seed(2, invitee.userId, { origin: "interview", originRef: "interview-2" });
    for (const number of [1, 2]) {
      await insertEvent(server.db, {
        number,
        type: "commented",
        actor: expert,
        data: { comment: String(number), requestsChanges: false },
      });
    }

    // #2's grant is bound to the interview transport, so over REST only #1 counts.
    expect(await fixture.activity(invitee)).toEqual({ awaitingReview: 0, mineWithNews: 1 });
    expect(await fixture.unread(invitee)).toEqual({ 1: true });
    await fixture.open(invitee, 1);
    expect(await fixture.activity(invitee)).toEqual({ awaitingReview: 0, mineWithNews: 0 });
    // Without a grant, a user without a role has no activity to read.
    const refused = await call(fixture.app, "GET", ACTIVITY, stranger);
    expect([refused.status, refused.body.code]).toEqual([403, "forbidden"]);
  });
});

describe("half-done merges", () => {
  test("one query finds the open proposals whose newest close intent is a merge's", async () => {
    const fixture = await setup();
    const { db } = fixture.server;
    const author = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const intent = (number: number, status: string) =>
      insertEvent(db, { number, type: "close_intent", actor: author.userId, data: { status } });
    for (const number of [1, 2, 3, 4, 5, 6]) await fixture.seed(number, author.userId);
    await intent(1, "merged"); // a merge that did not close: found
    await intent(2, "merged");
    await intent(2, "declined"); // a newer decline's intent decides: not a merge's
    await intent(3, "declined");
    await intent(3, "merged"); // a later merge's intent is the newest again: found
    await updateProposal(db, 4, { status: "merged", mergedAt: new Date() });
    await intent(4, "merged"); // closed: nothing to finish
    await intent(5, "withdrawn");
    // #6: no intent at all.

    expect(await openProposalsWithMergedIntent(db)).toEqual([1, 3]);
  });
});
