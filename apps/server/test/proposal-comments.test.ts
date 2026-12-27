import {
  AuditEventsResponse,
  type FileChanges,
  ProposalComment,
  ProposalCommentsResponse,
  ProposalDetail,
  ProposalSummary,
  ProposalsResponse,
  ROUTES,
  type TokenScope,
} from "@c4visual/api-contract";
import { type CompileResult, compile } from "@c4visual/engine";
import type { FileSet, GitWorkspace } from "@c4visual/workspace";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { beforeAll, describe, expect, test, vi } from "vitest";
import { databaseAudit } from "../src/audit/store.ts";
import type { GrantSource } from "../src/auth/access.ts";
import { createApiToken } from "../src/auth/api-tokens.ts";
import type { Grant } from "../src/auth/permissions.ts";
import { auditEvents, proposalComments, proposals } from "../src/db/schema.ts";
import type { CompileFunction } from "../src/model/model-service.ts";
import { insertEvent, insertProposal, type NewProposalRow } from "../src/proposals/store.ts";
import type { RecordAudit } from "../src/write/audit.ts";
import { useSeededRepository } from "./git-seed.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// Comments on proposals (ADR-0023) over REST on real git and PGlite: every role reads and
// writes, own edits and deletes, admins delete any, closed proposals are read-only (but for an
// admin's delete, audited in its transaction), anchors on changed elements, and the
// 'Rückfrage' review state. Every test copies one seeded repository and writes its proposal rows
// directly; only the anchor and commit checks compile, from a cache of the file. Under a parallel
// full run every git process and compile costs seconds, so the tests run as few as they can.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true });

const VERTRIEB_FILE = "departments/vertrieb/vertrieb.c4v";
const VERTRIEB = (name = "Vertrieb") => `department vertrieb "${name}" {\n  uses erp\n}\n`;

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
  "departments/einkauf/einkauf.c4v": 'department einkauf "Einkauf" {\n  uses erp\n}\n',
  [VERTRIEB_FILE]: VERTRIEB(),
};

/** The proposal numbers every test's repository has a branch for. */
const PROPOSALS = [1, 2, 3] as const;

// Every test copies this repository: `main` holds BASE, and `proposal/<n>` one commit
// over it renaming Vertrieb to "Vertrieb <n>", as a create leaves it. A test's seed writes only
// the rows, so seeding runs no git process; a branch without a row is no proposal.
const seeded = useSeededRepository(
  [
    { ref: "main", parent: null, files: BASE },
    ...PROPOSALS.map((number) => ({
      ref: `proposal/${number}`,
      parent: 0,
      files: { [VERTRIEB_FILE]: VERTRIEB(`Vertrieb ${number}`) },
    })),
  ],
  { answerRepeats: true },
);

/** The names of Vertrieb that the commits tests commit (see {@link COMPILED}). */
const BY_EXPERT = "Vertrieb (Expert)";
const BY_AUTHOR = "Vertrieb (Autor)";

/**
 * Every workspace the tests compile: `main`, the head of proposal/1 (the anchor checks diff both)
 * and the commit of each commits test (the gate compiles each).
 */
const COMPILED = [undefined, "Vertrieb 1", BY_EXPERT, BY_AUTHOR].map(
  (name): FileSet =>
    new Map(
      Object.entries(name === undefined ? BASE : { ...BASE, [VERTRIEB_FILE]: VERTRIEB(name) }),
    ),
);

// The servers compile through a cache of the whole file, by file set: every copy holds the
// same trees, and the anchor and commit checks compile the same workspaces in every test. Each is
// compiled once, in this test thread, before the first test; a test compiles nothing (pinned:
// `compiles`). The cache keeps the promise, so a result is never compiled twice.
const compiled = new Map<string, Promise<CompileResult>>();
let compiles = 0;
const keyOf = (files: FileSet) => JSON.stringify([...files].sort(([a], [b]) => (a < b ? -1 : 1)));
const compileOnce: CompileFunction = (files) => {
  const key = keyOf(files);
  let result = compiled.get(key);
  if (result === undefined) {
    compiles++;
    result = compile(files);
    compiled.set(key, result);
  }
  return result;
};
beforeAll(async () => {
  await Promise.all(COMPILED.map((files) => compileOnce(files)));
  compiles = 0;
});

/** A session cookie or an API token. */
type Credentials = { readonly cookie: string } | { readonly token: string };

interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown> & { code?: string; details?: Record<string, unknown> };
}

async function call(
  app: FastifyInstance,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  url: string,
  credentials: Credentials,
  payload?: unknown,
): Promise<Answer> {
  const headers: Record<string, string> =
    "cookie" in credentials
      ? { cookie: credentials.cookie }
      : { authorization: `Bearer ${credentials.token}` };
  const response = await app.inject({
    method,
    url,
    headers,
    ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
  });
  return {
    status: response.statusCode,
    body: response.body === "" ? {} : (response.json() as Answer["body"]),
  };
}

type RoleGrant = { role: "viewer" | "keyuser" | "expert" | "admin"; department?: string };

interface Fixture {
  readonly server: TestServer;
  readonly app: FastifyInstance;
  readonly repository: GitWorkspace;
  /** The seeded `main`. */
  readonly main: string;
  session(grants: readonly RoleGrant[]): Promise<{ cookie: string; userId: string }>;
  token(userId: string, scopes: readonly TokenScope[]): Promise<{ token: string }>;
  /**
   * Proposal `number` (1-3) of `createdBy` on `main` as a create leaves it: the row and its
   * `created` event over the seeded branch (one commit renaming Vertrieb); returns its head.
   */
  seed(
    createdBy: string,
    number?: (typeof PROPOSALS)[number],
    values?: Partial<NewProposalRow>,
  ): Promise<string>;
}

async function setup(
  options: { grants?: GrantSource; recordAudit?: RecordAudit } = {},
): Promise<Fixture> {
  const copy = seeded();
  // The requests read the same commits again and again; each such read runs git once,
  // across the file's copies (`answerRepeats`).
  const { repoPath, workspace: repository } = await copy.copy();
  const server = await startServer({
    config: { repoPath },
    deps: {
      workspace: repository,
      compile: compileOnce,
      ...(options.grants ? { grants: options.grants } : {}),
      ...(options.recordAudit ? { recordAudit: options.recordAudit } : {}),
    },
  });
  // Ready first (sessionFor): the startup reconcile would delete rows seeded before it.
  await server.app.ready();
  const [main, ...heads] = copy.commits as [string, ...string[]];
  return {
    server,
    app: server.app,
    repository,
    main,
    session: (grants) => sessionFor(server, grants),
    token: async (userId, scopes) => {
      const { token } = await createApiToken(server.db, {
        userId,
        name: "test",
        expiresInDays: 1,
        scopes,
      });
      return { token };
    },
    seed: async (createdBy, number = 1, values = {}) => {
      const head = heads[number - 1] as string;
      await insertProposal(server.db, {
        number,
        title: `Vorschlag ${number}`,
        targetRef: "main",
        ref: `proposal/${number}`,
        baseCommit: main,
        headCommit: head,
        origin: "form",
        departments: ["vertrieb"],
        createdBy,
        ...values,
      });
      await insertEvent(server.db, {
        number,
        type: "created",
        actor: createdBy,
        data: { commit: head },
      });
      return head;
    },
  };
}

const COMMENTS = "/api/v1/proposals/1/comments";

/** The `comment-delete` events of the admin audit log, newest first. */
async function commentDeletes(fixture: Fixture, admin: Credentials) {
  const answer = await call(fixture.app, "GET", "/api/v1/admin/audit?type=comment-delete", admin);
  expect(answer.status).toBe(200);
  return AuditEventsResponse.parse(answer.body).events;
}

async function thread(fixture: Fixture, credentials: Credentials, number = 1) {
  const answer = await call(
    fixture.app,
    "GET",
    `/api/v1/proposals/${number}/comments`,
    credentials,
  );
  expect(answer.status).toBe(200);
  return ProposalCommentsResponse.parse(answer.body).comments;
}

async function detail(fixture: Fixture, credentials: Credentials, number = 1) {
  const answer = await call(fixture.app, "GET", `/api/v1/proposals/${number}`, credentials);
  expect(answer.status).toBe(200);
  return ProposalDetail.parse(answer.body);
}

async function post(
  fixture: Fixture,
  credentials: Credentials,
  payload: Record<string, unknown>,
  number = 1,
): Promise<ProposalComment> {
  const answer = await call(
    fixture.app,
    "POST",
    `/api/v1/proposals/${number}/comments`,
    credentials,
    payload,
  );
  expect(answer.status, JSON.stringify(answer.body)).toBe(201);
  return ProposalComment.parse(answer.body);
}

describe("roles", () => {
  test("every role reads and writes; tokens need propose; plain text 1-4000", async () => {
    const fixture = await setup();
    const { app, server } = fixture;
    const author = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const viewer = await fixture.session([{ role: "viewer" }]);
    const einkauf = await fixture.session([{ role: "keyuser", department: "einkauf" }]);
    const expert = await fixture.session([{ role: "expert" }]);
    const admin = await fixture.session([{ role: "admin" }]);
    await fixture.seed(author.userId);

    const secret = "Bitte <b>prüfen</b> & melden: geheim-4711";
    const posted: ProposalComment[] = [];
    for (const [credentials, body] of [
      [viewer, secret],
      [einkauf, "Betrifft uns nicht"],
      [expert, "Sieht gut aus"],
      [admin, "  Leerzeichen bleiben  "],
      [author, "Danke"],
    ] as const) {
      posted.push(await post(fixture, credentials, { body }));
    }
    expect(posted[0]).toMatchObject({
      proposal: 1,
      author: { id: viewer.userId },
      // Plain text, kept as written: no HTML handling, no trimming.
      body: secret,
      requestsChanges: false,
      editedAt: null,
      deletedAt: null,
    });
    expect(posted[0]).not.toHaveProperty("elementKey");
    expect(posted[3]?.body).toBe("  Leerzeichen bleiben  ");

    // Everyone reads the one thread, oldest first.
    const comments = await thread(fixture, viewer);
    expect(comments.map((comment) => comment.id)).toEqual(posted.map((comment) => comment.id));
    expect(comments.map((comment) => comment.author.id)).toEqual([
      viewer.userId,
      einkauf.userId,
      expert.userId,
      admin.userId,
      author.userId,
    ]);

    // Events and commentCount.
    const read = await detail(fixture, viewer);
    expect(read.commentCount).toBe(5);
    expect(read.events.filter((event) => event.type === "commented")).toEqual(
      posted.map((comment) =>
        expect.objectContaining({ comment: comment.id, requestsChanges: false }),
      ),
    );
    expect(read.updatedAt).toBe(posted.at(-1)?.createdAt);
    const listed = ProposalsResponse.parse(
      (await call(app, "GET", "/api/v1/proposals", viewer)).body,
    );
    expect(listed.proposals.map((proposal) => proposal.commentCount)).toEqual([5]);

    // Text rules.
    for (const body of ["", "   \n\t", "x".repeat(4001)]) {
      const refused = await call(app, "POST", COMMENTS, expert, { body });
      expect([refused.status, refused.body.code], JSON.stringify(body)).toEqual([
        400,
        "bad_request",
      ]);
    }
    await post(fixture, expert, { body: "x".repeat(4000) });

    // Token scopes: writes need propose, reads read (ADR-0024).
    const readToken = await fixture.token(viewer.userId, ["read"]);
    expect((await call(app, "GET", COMMENTS, readToken)).status).toBe(200);
    const byReadToken = await call(app, "POST", COMMENTS, readToken, { body: "Hallo" });
    expect([byReadToken.status, byReadToken.body.code, byReadToken.body.details]).toEqual([
      403,
      "forbidden",
      { scope: "propose" },
    ]);
    const proposeToken = await fixture.token(author.userId, ["read", "propose"]);
    const byToken = await post(fixture, proposeToken, { body: "Per Token" });
    expect(byToken.author.id).toBe(author.userId);
    // The writes' scope is propose alone: a propose-only token posts, edits and deletes.
    const proposeOnly = await fixture.token(author.userId, ["propose"]);
    const byProposeOnly = await post(fixture, proposeOnly, { body: "Nur propose" });
    const edited = await call(app, "PATCH", `${COMMENTS}/${byProposeOnly.id}`, proposeOnly, {
      body: "Nur propose, bearbeitet",
    });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    const deleted = await call(app, "DELETE", `${COMMENTS}/${byProposeOnly.id}`, proposeOnly);
    expect(deleted.status, JSON.stringify(deleted.body)).toBe(204);

    // No comment text in the logs.
    expect(server.logs.join("\n")).not.toContain("geheim-4711");
    expect(server.logs.some((line) => line.includes("proposal comment added"))).toBe(true);
  });

  test("a missing proposal is 404, a missing comment 404, a foreign proposal's comment 404", async () => {
    const fixture = await setup();
    const { app } = fixture;
    const author = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const admin = await fixture.session([{ role: "admin" }]);
    await fixture.seed(author.userId, 1);
    await fixture.seed(author.userId, 2);
    const onTwo = await post(fixture, author, { body: "Auf #2" }, 2);

    const missing = await call(app, "POST", "/api/v1/proposals/9/comments", author, { body: "x" });
    expect([missing.status, missing.body.code]).toEqual([404, "proposal_not_found"]);
    for (const id of ["999", "abc", onTwo.id]) {
      for (const [method, payload] of [
        ["PATCH", { body: "Neu" }],
        ["DELETE", undefined],
      ] as const) {
        const answer = await call(app, method, `${COMMENTS}/${id}`, admin, payload);
        expect([answer.status, answer.body.code], `${method} ${id}`).toEqual([
          404,
          "comment_not_found",
        ]);
      }
    }
  });
});

describe("own vs foreign, admin", () => {
  test("authors edit and delete their own; admins delete any, edit none", async () => {
    const fixture = await setup();
    const { app, server } = fixture;
    const author = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const viewer = await fixture.session([{ role: "viewer" }]);
    const expert = await fixture.session([{ role: "expert" }]);
    const admin = await fixture.session([{ role: "admin" }]);
    await fixture.seed(author.userId);
    const byViewer = await post(fixture, viewer, { body: "Erster Gedanke" });
    const byExpert = await post(fixture, expert, { body: "Zweiter Gedanke" });
    const url = (comment: ProposalComment) => `${COMMENTS}/${comment.id}`;

    // Someone else's comment: no edit (an admin's neither), no delete below admin.
    for (const credentials of [author, expert, admin]) {
      const edit = await call(app, "PATCH", url(byViewer), credentials, { body: "Fremd" });
      expect([edit.status, edit.body.code, edit.body.details]).toEqual([
        403,
        "forbidden",
        { reason: "role" },
      ]);
    }
    for (const credentials of [author, viewer]) {
      const remove = await call(app, "DELETE", url(byExpert), credentials);
      expect([remove.status, remove.body.code, remove.body.details]).toEqual([
        403,
        "forbidden",
        { reason: "role" },
      ]);
    }
    const blank = await call(app, "PATCH", url(byViewer), viewer, { body: " " });
    expect([blank.status, blank.body.code]).toEqual([400, "bad_request"]);

    // The viewer edits its own.
    const edited = await call(app, "PATCH", url(byViewer), viewer, { body: "Besserer Gedanke" });
    expect(edited.status).toBe(200);
    const after = ProposalComment.parse(edited.body);
    expect(after).toMatchObject({ id: byViewer.id, body: "Besserer Gedanke", deletedAt: null });
    expect(after.editedAt).not.toBeNull();
    expect(after.createdAt).toBe(byViewer.createdAt);

    // The viewer deletes its own, the admin the Expert's: soft deletes in place, text gone.
    const own = await call(app, "DELETE", url(byViewer), viewer);
    expect([own.status, own.body]).toEqual([204, {}]);
    const moderated = await call(app, "DELETE", url(byExpert), admin);
    expect(moderated.status).toBe(204);
    const comments = await thread(fixture, author);
    expect(comments.map((comment) => [comment.id, comment.body])).toEqual([
      [byViewer.id, ""],
      [byExpert.id, ""],
    ]);
    expect(comments.every((comment) => comment.deletedAt !== null)).toBe(true);
    const stored = await server.db
      .select()
      .from(proposalComments)
      .where(eq(proposalComments.number, 1))
      .orderBy(proposalComments.id);
    expect(stored.map((row) => [row.body, row.deletedBy])).toEqual([
      ["", viewer.userId],
      ["", admin.userId],
    ]);
    expect((await detail(fixture, author)).commentCount).toBe(0);
    // Deletes on an open proposal are not in the audit log; only closed ones are.
    expect(await commentDeletes(fixture, admin)).toEqual([]);

    // A deleted comment is gone for edits and deletes.
    for (const [method, payload] of [
      ["PATCH", { body: "Wieder da" }],
      ["DELETE", undefined],
    ] as const) {
      const answer = await call(app, method, url(byViewer), viewer, payload);
      expect([answer.status, answer.body.code], method).toEqual([404, "comment_not_found"]);
    }
  });
});

describe("closed proposals", () => {
  // One server for both rules: booting is the slow part.
  test("take no new comments or edits; only an admin deletes, on merged, declined or withdrawn ones, audited without text", async () => {
    // The app's audit port, which fails on demand for a comment delete.
    let failCommentDelete = false;
    let audit: RecordAudit = async () => {};
    const fixture = await setup({
      recordAudit: async (event, tx) => {
        if (failCommentDelete && event.type === "comment-delete") throw new Error("audit down");
        await audit(event, tx);
      },
    });
    const { app, server } = fixture;
    audit = databaseAudit(server.db);
    const author = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const expert = await fixture.session([{ role: "expert" }]);
    const admin = await fixture.session([{ role: "admin" }]);
    const adminReader = await fixture.token(admin.userId, ["read"]);
    const comments: Record<number, { own: ProposalComment; asked: ProposalComment }> = {};
    for (const number of PROPOSALS) {
      await fixture.seed(author.userId, number);
      comments[number] = {
        own: await post(fixture, author, { body: "Telefon 0151 1234567" }, number),
        // A Rückfrage open at the close: its delete leaves the closed row as it is.
        asked: await post(fixture, expert, { body: "Wer?", requestsChanges: true }, number),
      };
    }
    // #1 is withdrawn through the route; the service reads only the status, so #2 and #3 get the
    // rows a decline and a merge leave (a merge would need a compile).
    const withdrawn = await call(app, "POST", "/api/v1/proposals/1/withdraw", author);
    expect(withdrawn.status).toBe(200);
    const at = new Date();
    await server.db
      .update(proposals)
      .set({ status: "declined", closedAt: at, closedBy: expert.userId, closeReason: "Doppelt" })
      .where(eq(proposals.number, 2));
    await server.db
      .update(proposals)
      .set({ status: "merged", closedAt: at, mergedAt: at, mergedBy: expert.userId })
      .where(eq(proposals.number, 3));

    for (const [number, status] of [
      [1, "withdrawn"],
      [2, "declined"],
      [3, "merged"],
    ] as const) {
      const { own, asked } = comments[number] as { own: ProposalComment; asked: ProposalComment };
      const before = await detail(fixture, admin, number);
      expect([before.status, before.commentCount]).toEqual([status, 2]);
      const base = `/api/v1/proposals/${number}/comments`;
      const url = (comment: ProposalComment) => `${base}/${comment.id}`;

      // New comments and edits: proposal_not_open, for admins too; so are others' deletes.
      for (const [method, path, payload, credentials] of [
        ["POST", base, { body: "Danach" }, author],
        ["POST", base, { body: "Danach" }, admin],
        ["PATCH", url(own), { body: "Danach" }, author],
        ["PATCH", url(asked), { body: "Danach" }, expert],
        ["DELETE", url(own), undefined, author],
        ["DELETE", url(asked), undefined, expert],
      ] as const) {
        const answer = await call(app, method, path, credentials, payload);
        expect([answer.status, answer.body.code], `${method} ${path}`).toEqual([
          409,
          "proposal_not_open",
        ]);
      }
      expect(await thread(fixture, author, number)).toEqual([own, asked]);
      // An admin's token still needs the propose scope.
      const scoped = await call(app, "DELETE", url(own), adminReader);
      expect([scoped.status, scoped.body.code]).toEqual([403, "forbidden"]);

      // The admin deletes both: soft deletes in place, text gone, the proposal row untouched. On
      // #1 the audit record of the first fails: logged, and the delete stands.
      for (const comment of [own, asked]) {
        failCommentDelete = number === 1 && comment === own;
        const answer = await call(app, "DELETE", url(comment), admin);
        failCommentDelete = false;
        expect([answer.status, answer.body], `#${number}`).toEqual([204, {}]);
      }
      const deleted = await thread(fixture, author, number);
      expect(deleted.map((each) => [each.id, each.body, each.deletedAt !== null])).toEqual([
        [own.id, "", true],
        [asked.id, "", true],
      ]);
      const stored = await server.db
        .select()
        .from(proposalComments)
        .where(eq(proposalComments.number, number))
        .orderBy(proposalComments.id);
      expect(stored.map((row) => [row.body, row.deletedBy])).toEqual([
        ["", admin.userId],
        ["", admin.userId],
      ]);
      const after = await detail(fixture, admin, number);
      expect({ ...after, commentCount: 2 }).toEqual(before);
      expect(after.commentCount).toBe(0);
      const again = await call(app, "DELETE", url(own), admin);
      expect([again.status, again.body.code]).toEqual([404, "comment_not_found"]);
    }

    // One `comment-delete` event per delete: the admin, the proposal, the comment and the
    // proposal's status, newest first; the denied deletes and the failed record left none.
    const events = await commentDeletes(fixture, admin);
    expect(
      events.map((event) => [
        event.actor?.id,
        event.token,
        event.transport,
        event.proposal?.number,
        event.comment,
      ]),
    ).toEqual(
      (
        [
          [3, "merged"],
          [2, "declined"],
          [1, "withdrawn"],
        ] as const
      ).flatMap(([number, status]) => {
        const { own, asked } = comments[number] as { own: ProposalComment; asked: ProposalComment };
        return (number === 1 ? [asked] : [asked, own]).map((comment) => [
          admin.userId,
          null,
          "rest",
          number,
          { id: comment.id, status },
        ]);
      }),
    );
    expect(events[0]?.proposal).toEqual({ number: 3, title: "Vorschlag 3" });
    // The kind filter "Vorschläge" lists them.
    const kind = await call(app, "GET", "/api/v1/admin/audit?kind=proposals", admin);
    const proposalEvents = AuditEventsResponse.parse(kind.body).events;
    expect(proposalEvents.filter((event) => event.type === "comment-delete")).toHaveLength(5);
    // Never the comment's text: not in the answer, not in the stored rows.
    const rows = await server.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.type, "comment-delete"));
    expect(rows).toHaveLength(5);
    for (const stored of [JSON.stringify(events), JSON.stringify(rows)]) {
      expect(stored).not.toContain("Telefon");
      expect(stored).not.toContain("Wer?");
    }
    expect(rows.map((row) => Object.keys(row.details).sort())).toEqual(
      Array(5).fill(["comment", "proposal", "status"]),
    );
    // The failed record is logged with ids, never the text.
    const failed = server.logs
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((line) => line.msg === "audit record failed");
    expect(failed.map(({ auditType, number, comment }) => [auditType, number, comment])).toEqual([
      ["comment-delete", 1, comments[1]?.own.id],
    ]);
    expect(JSON.stringify(failed)).not.toContain("Telefon");
  });
});

describe("Rückfrage", () => {
  test("an Expert's or admin's Rückfrage sets changes_requested; the author's comment resets it", async () => {
    const fixture = await setup();
    const { app } = fixture;
    const author = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const viewer = await fixture.session([{ role: "viewer" }]);
    const keyuser = await fixture.session([{ role: "keyuser", department: "einkauf" }]);
    const expert = await fixture.session([{ role: "expert" }]);
    const admin = await fixture.session([{ role: "admin" }]);
    const expertAuthor = await fixture.session([{ role: "expert" }]);
    await fixture.seed(author.userId, 1);
    await fixture.seed(expertAuthor.userId, 2);
    // The stored review state of #1, read without a request (each detail reads git); the
    // detail answers it twice below.
    const reviewState = async () => {
      const [row] = await fixture.server.db
        .select({ reviewState: proposals.reviewState })
        .from(proposals)
        .where(eq(proposals.number, 1));
      return row?.reviewState ?? undefined;
    };

    // Viewers never ask one, KeyUsers only about their documents (ADR-0051), nor the author of the proposal itself.
    for (const [credentials, number, expertsOnly] of [
      [viewer, 1],
      [keyuser, 1, "content"],
      [author, 1],
      [expertAuthor, 2],
    ] as const) {
      const refused = await call(app, "POST", `/api/v1/proposals/${number}/comments`, credentials, {
        body: "Rückfrage",
        requestsChanges: true,
      });
      expect([refused.status, refused.body.code, refused.body.details]).toEqual([
        403,
        "forbidden",
        { reason: "role", ...(expertsOnly === undefined ? {} : { expertsOnly }) },
      ]);
    }
    expect(await reviewState()).toBeUndefined();

    const question = await post(fixture, expert, { body: "Warum?", requestsChanges: true });
    expect(question.requestsChanges).toBe(true);
    const asked = await detail(fixture, viewer);
    expect(asked.reviewState).toBe("changes_requested");
    const filtered = ProposalsResponse.parse(
      (await call(app, "GET", "/api/v1/proposals?reviewState=changes_requested", viewer)).body,
    );
    expect(filtered.proposals.map((proposal) => proposal.number)).toEqual([1]);
    expect(asked.events.at(-1)).toMatchObject({
      type: "commented",
      comment: question.id,
      requestsChanges: true,
      by: { id: expert.userId },
    });

    // Others' plain comments and the Expert's own edits leave it open.
    await post(fixture, keyuser, { body: "Uns auch unklar" });
    await post(fixture, expert, { body: "Nachtrag" });
    const edited = await call(app, "PATCH", `${COMMENTS}/${question.id}`, expert, {
      body: "Warum so?",
    });
    expect(edited.status).toBe(200);
    expect(await reviewState()).toBe("changes_requested");

    // The author's reply resets it.
    await post(fixture, author, { body: "Weil es so heißt" });
    expect((await detail(fixture, viewer)).reviewState).toBeUndefined();

    // An admin asks again; deleting that Rückfrage ends it, deleting an older one does not.
    const older = await post(fixture, admin, { body: "Und das?", requestsChanges: true });
    const newer = await post(fixture, expert, { body: "Und dies?", requestsChanges: true });
    expect(await reviewState()).toBe("changes_requested");
    expect((await call(app, "DELETE", `${COMMENTS}/${older.id}`, admin)).status).toBe(204);
    expect(await reviewState()).toBe("changes_requested");
    expect((await call(app, "DELETE", `${COMMENTS}/${newer.id}`, expert)).status).toBe(204);
    expect(await reviewState()).toBeUndefined();
    // A Rückfrage the author already answered stays answered when it is deleted.
    await post(fixture, author, { body: "Noch etwas" });
    expect((await call(app, "DELETE", `${COMMENTS}/${question.id}`, expert)).status).toBe(204);
    expect(await reviewState()).toBeUndefined();
  });
});

describe("anchors", () => {
  test("anchor only to an element the proposal changes", async () => {
    const fixture = await setup();
    const { app } = fixture;
    const author = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const expert = await fixture.session([{ role: "expert" }]);
    await fixture.seed(author.userId);

    // The seed renames Vertrieb: org:vertrieb changes, org:einkauf and the ERP do not.
    const anchored = await post(fixture, expert, {
      body: "Neuer Name?",
      elementKey: "org:vertrieb",
      requestsChanges: true,
    });
    expect(anchored).toMatchObject({ elementKey: "org:vertrieb", requestsChanges: true });
    expect((await thread(fixture, author))[0]?.elementKey).toBe("org:vertrieb");
    for (const elementKey of ["org:einkauf", "element:erp", "element:missing"]) {
      const answer = await call(app, "POST", COMMENTS, expert, { body: "Hier?", elementKey });
      expect([answer.status, answer.body.code], elementKey).toEqual([404, "element_not_found"]);
    }
    const malformed = await call(app, "POST", COMMENTS, expert, {
      body: "Hier?",
      elementKey: "no key",
    });
    expect([malformed.status, malformed.body.code]).toEqual([400, "bad_request"]);
    expect((await thread(fixture, author)).length).toBe(1);
    // Both sides compiled from the file's cache (see COMPILED).
    expect(compiles).toBe(0);
  });

  test("an anchor on a proposal whose branch is gone answers the declared proposal_changed", async () => {
    const fixture = await setup();
    const { app } = fixture;
    const author = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const expert = await fixture.session([{ role: "expert" }]);
    const head = await fixture.seed(author.userId);
    // A crash between deleting the branch and closing the row, before the startup reconcile.
    expect(await fixture.repository.deleteBranch("proposal/1", head)).toMatchObject({
      status: "deleted",
    });

    const anchored = await call(app, "POST", COMMENTS, expert, {
      body: "Neuer Name?",
      elementKey: "org:vertrieb",
    });
    expect([anchored.status, anchored.body.code]).toEqual([409, "proposal_changed"]);
    expect(ROUTES.createComment.errors).toContain(anchored.body.code);
    expect(await thread(fixture, author)).toEqual([]);
    // Without an anchor nothing reads the branch.
    await post(fixture, expert, { body: "Wo ist der Zweig?" });
    expect((await thread(fixture, author)).length).toBe(1);
  });
});

// One commit per test: a commit through the write path alone runs about 14 git processes.
describe("commits", () => {
  /** Proposal 1 of a Vertrieb KeyUser with an Expert's open Rückfrage; returns its head. */
  async function askedBack() {
    const fixture = await setup();
    const author = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const expert = await fixture.session([{ role: "expert" }]);
    const head = await fixture.seed(author.userId);
    const question = await post(fixture, expert, { body: "Warum?", requestsChanges: true });
    return { fixture, author, expert, head, question };
  }

  const commit = (
    fixture: Fixture,
    credentials: Credentials,
    head: string,
    name: string,
    origin: "editor" | "form",
  ) =>
    call(fixture.app, "POST", "/api/v1/proposals/1/commits", credentials, {
      expectedHead: head,
      changes: {
        upsert: [{ path: VERTRIEB_FILE, content: VERTRIEB(name) }],
        delete: [],
      } satisfies FileChanges,
      origin,
    });

  test("a reviewer's commit leaves the Rückfrage open", async () => {
    const { fixture, expert, head } = await askedBack();
    const byExpert = await commit(fixture, expert, head, BY_EXPERT, "editor");
    expect(byExpert.status).toBe(200);
    // The commit answers the summary after it: no detail read needed.
    const after = ProposalSummary.parse(byExpert.body);
    expect(after.head).not.toBe(head);
    expect(after.reviewState).toBe("changes_requested");
    // The commit compiled from the file's cache (see COMPILED).
    expect(compiles).toBe(0);
  });

  test("the author's commit answers the Rückfrage; deleting it afterwards changes nothing", async () => {
    const { fixture, author, expert, head, question } = await askedBack();
    const byAuthor = await commit(fixture, author, head, BY_AUTHOR, "form");
    expect(byAuthor.status).toBe(200);
    expect(ProposalSummary.parse(byAuthor.body).reviewState).toBeUndefined();
    const deleted = await call(fixture.app, "DELETE", `${COMMENTS}/${question.id}`, expert);
    expect(deleted.status).toBe(204);
    const [stored] = await fixture.server.db
      .select({ reviewState: proposals.reviewState })
      .from(proposals)
      .where(eq(proposals.number, 1));
    expect(stored?.reviewState).toBeNull();
    expect(compiles).toBe(0);
  });
});

describe("grant-only principals (ADR-0017 invitees)", () => {
  test("comment on their own grant's proposals only, and ask no Rückfrage", async () => {
    const invitation: Grant = {
      actions: ["read", "propose"],
      department: "vertrieb",
      transport: "rest",
      originRef: "interview-1",
    };
    const readOnly: Grant = { ...invitation, actions: ["read"] };
    const granted = new Map<string, readonly Grant[]>();
    const fixture = await setup({ grants: async (userId) => granted.get(userId) ?? [] });
    const { app } = fixture;
    const invitee = await fixture.session([]);
    const reader = await fixture.session([]);
    granted.set(invitee.userId, [invitation]);
    granted.set(reader.userId, [readOnly]);
    const expert = await fixture.session([{ role: "expert" }]);
    await fixture.seed(invitee.userId, 1, { origin: "interview", originRef: "interview-1" });
    await fixture.seed(expert.userId, 2, { origin: "interview", originRef: "interview-2" });

    const question = await post(fixture, expert, { body: "Rückfrage", requestsChanges: true });
    const own = await post(fixture, invitee, { body: "Antwort" });
    expect(own.author.id).toBe(invitee.userId);
    // The invitee created #1: its reply answers the Rückfrage.
    expect((await detail(fixture, invitee)).reviewState).toBeUndefined();
    const edited = await call(app, "PATCH", `${COMMENTS}/${own.id}`, invitee, { body: "Besser" });
    expect(edited.status).toBe(200);
    for (const [method, url, payload] of [
      ["POST", COMMENTS, { body: "Nochmal", requestsChanges: true }],
      ["DELETE", `${COMMENTS}/${question.id}`, undefined],
    ] as const) {
      const refused = await call(app, method, url, invitee, payload);
      expect([refused.status, refused.body.details], method).toEqual([403, { reason: "role" }]);
    }
    const foreign = await call(app, "POST", "/api/v1/proposals/2/comments", invitee, {
      body: "Fremd",
    });
    expect([foreign.status, foreign.body.code]).toEqual([403, "forbidden"]);
    // A read-only grant reads the thread but writes nothing.
    expect((await thread(fixture, reader)).map((comment) => comment.id)).toEqual([
      question.id,
      own.id,
    ]);
    const byReader = await call(app, "POST", COMMENTS, reader, { body: "Darf ich?" });
    expect([byReader.status, byReader.body.code, byReader.body.details]).toEqual([
      403,
      "forbidden",
      { reason: "role" },
    ]);
    expect((await call(app, "DELETE", `${COMMENTS}/${own.id}`, invitee)).status).toBe(204);
  });
});
