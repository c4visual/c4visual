import {
  compareRefs,
  type FileChanges,
  ProposalDetail,
  ProposalSummary,
  ProposalsResponse,
  RefsResponse,
  ROUTES,
  type TokenScope,
} from "@c4visual/api-contract";
import { type GitRunner, type GitWorkspace, processGitRunner } from "@c4visual/workspace";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { describe, expect, test, vi } from "vitest";
import type { GrantSource } from "../src/auth/access.ts";
import { createApiToken } from "../src/auth/api-tokens.ts";
import type { Grant } from "../src/auth/permissions.ts";
import { proposals } from "../src/db/schema.ts";
import { archiveRefOf } from "../src/proposals/proposal-service.ts";
import {
  insertEvent,
  insertProposal,
  insertProposalOperations,
  loadEvents,
  loadLatestCloseIntent,
  type NewProposalRow,
} from "../src/proposals/store.ts";
import type { RefUpdateEvent } from "../src/write/audit.ts";
import {
  refsOf,
  type SeededRepository,
  seedProposal as seedOpenProposal,
  useSeededRepository,
  writeCommit,
  writeCommits,
} from "./git-seed.ts";
import { sessionFor, type TestServer, userWith, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// The proposal routes (ADR-0023) over REST on real git and PGlite: the access hook (roles, token
// scopes, grantAware), the service behind it (scope, CAS, closes) and the refs' proposal labels.
// Tests that only read seed rows and branches directly, without compiling. On a loaded machine a
// git process costs 150 ms to a second, so a test runs one write of the service (or a refusal and
// the write), seeds with one `writeCommits` and reads the refs with one `refsOf`.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

// Creates and appends compile: the first app and the compile worker start in `beforeAll`.
const startServer = useTestServer({ warm: true, compiles: true });

const VERTRIEB = (name = "Vertrieb") => `department vertrieb "${name}" {\n  uses erp\n}\n`;
const EINKAUF = 'department einkauf "Einkauf" {\n  uses erp\n}\n';

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
  "departments/einkauf/einkauf.c4v": EINKAUF,
  "departments/vertrieb/vertrieb.c4v": VERTRIEB(),
};

function upsert(files: Record<string, string>): FileChanges {
  return {
    upsert: Object.entries(files).map(([path, content]) => ({ path, content })),
    delete: [],
  };
}

function vertriebChange(name = "Vertrieb und Service"): FileChanges {
  return upsert({ "departments/vertrieb/vertrieb.c4v": VERTRIEB(name) });
}

/** A session cookie or an API token. */
type Credentials = { readonly cookie: string } | { readonly token: string };

interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown> & { code?: string; details?: Record<string, unknown> };
}

async function call(
  app: FastifyInstance,
  method: "GET" | "POST",
  url: string,
  credentials: Credentials | null,
  payload?: unknown,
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
    ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
  });
  return { status: response.statusCode, body: response.json() };
}

interface Fixture {
  readonly server: TestServer;
  readonly repository: GitWorkspace;
  readonly audit: RefUpdateEvent[];
  /** A user with direct role assignments and a session for it. */
  session(
    grants: ReadonlyArray<{ role: "viewer" | "keyuser" | "expert" | "admin"; department?: string }>,
  ): Promise<{ cookie: string; userId: string }>;
}

/** A new repository (no `git init` per test); a test on it seeds its own `main`. */
const empty = useSeededRepository([], { answerRepeats: true });
/** `main` with `BASE` (`commits[0]`), seeded once for the file. */
const based = useSeededRepository([{ ref: "main", parent: null, files: BASE }], {
  answerRepeats: true,
});

async function setup(
  options: { grants?: GrantSource; runner?: GitRunner; seed?: () => SeededRepository } = {},
): Promise<Fixture> {
  const audit: RefUpdateEvent[] = [];
  // The app's own repository (`empty` unless the test names a seed), through the test's runner if
  // it has one.
  const { repoPath, workspace: repository } = await (options.seed ?? empty)().copy(
    options.runner ? { runner: options.runner } : {},
  );
  const server = await startServer({
    config: { repoPath },
    deps: {
      recordAudit: async (event) => void (event.type === "ref-update" && audit.push(event)),
      ...(options.grants ? { grants: options.grants } : {}),
      workspace: repository,
    },
  });
  return {
    server,
    repository,
    audit,
    // Ready first (sessionFor): the startup reconcile would delete rows seeded before it.
    session: (grants) => sessionFor(server, grants),
  };
}

/** A proposal row as the service would have stored it (seeded without git). */
function row(number: number, createdBy: string, values: Partial<NewProposalRow>): NewProposalRow {
  return {
    number,
    title: `Vorschlag ${number}`,
    targetRef: "main",
    ref: `proposal/${number}`,
    baseCommit: "0".repeat(40),
    headCommit: "0".repeat(40),
    origin: "form",
    departments: ["vertrieb"],
    createdBy,
    ...values,
  };
}

async function tokenFor(
  fixture: Fixture,
  userId: string,
  scopes: readonly TokenScope[],
): Promise<{ token: string }> {
  const { token } = await createApiToken(fixture.server.db, {
    userId,
    name: "test",
    expiresInDays: 1,
    scopes,
  });
  return { token };
}

describe("access", () => {
  test("401 without a login, 403 below each route's role", async () => {
    const fixture = await setup();
    const { app } = fixture.server;
    const viewer = await fixture.session([{ role: "viewer" }]);
    const keyuser = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const head = "a".repeat(40);
    const create = {
      title: "T",
      target: "main",
      baseCommit: head,
      changes: vertriebChange(),
      origin: "form",
    };
    const routes = [
      { method: "GET", url: "/api/v1/proposals", role: "viewer" },
      { method: "GET", url: "/api/v1/proposals/1", role: "viewer" },
      { method: "GET", url: "/api/v1/proposals/1/comments", role: "viewer" },
      { method: "POST", url: "/api/v1/proposals", role: "keyuser", payload: create },
      {
        method: "POST",
        url: "/api/v1/proposals/1/commits",
        role: "keyuser",
        payload: { expectedHead: head, changes: vertriebChange(), origin: "form" },
      },
      { method: "POST", url: "/api/v1/proposals/1/withdraw", role: "keyuser" },
      {
        method: "POST",
        url: "/api/v1/proposals/1/decline",
        role: "keyuser",
        payload: { reason: "Nein" },
      },
    ] as const;
    for (const route of routes) {
      const payload = "payload" in route ? route.payload : undefined;
      const anonymous = await call(app, route.method, route.url, null, payload);
      expect([anonymous.status, anonymous.body.code], route.url).toEqual([401, "unauthenticated"]);
      for (const [role, credentials] of [
        ["viewer", viewer],
        ["keyuser", keyuser],
      ] as const) {
        const answer = await call(app, route.method, route.url, credentials, payload);
        const below = role === "viewer" ? route.role !== "viewer" : route.role === "expert";
        if (below) {
          expect([answer.status, answer.body], `${role} ${route.url}`).toEqual([
            403,
            { code: "forbidden", message: `Requires role ${route.role}` },
          ]);
        } else {
          // Admitted: the handler answers (no proposals yet, no main).
          expect(answer.status, `${role} ${route.url}`).not.toBe(403);
        }
      }
    }
    expect(await call(app, "GET", "/api/v1/proposals", viewer)).toEqual({
      status: 200,
      body: {
        proposals: [],
        nextCursor: null,
        totals: { open: 0, merged: 0, declined: 0, withdrawn: 0 },
      },
    });
    const missing = await call(app, "GET", "/api/v1/proposals/1", viewer);
    expect([missing.status, missing.body.code]).toEqual([404, "proposal_not_found"]);
    const comments = await call(app, "GET", "/api/v1/proposals/7/comments", viewer);
    expect([comments.status, comments.body.code]).toEqual([404, "proposal_not_found"]);
    const notANumber = await call(app, "GET", "/api/v1/proposals/01", viewer);
    expect([notANumber.status, notANumber.body.code]).toEqual([400, "bad_request"]);
  });
});

/**
 * Proposal `n` of `createdBy` on `base` as the service leaves it after a create (branch, one
 * commit, row, `created` event), written without compiling; returns its head. `branchGone`: the
 * head is on no branch, as after a crash between deleting the branch and closing the row.
 */
async function seedProposal(
  fixture: Fixture,
  base: string,
  createdBy: string,
  number = 1,
  options: { readonly branchGone?: boolean } = {},
): Promise<string> {
  const head = await writeCommit(fixture.server.repoPath, {
    ref: options.branchGone ? null : `proposal/${number}`,
    parent: base,
    files: { "departments/vertrieb/vertrieb.c4v": VERTRIEB("Seed") },
  });
  const { db } = fixture.server;
  await insertProposal(
    db,
    row(number, createdBy, { baseCommit: base, headCommit: head, description: "Neuer Name" }),
  );
  await insertEvent(db, { number, type: "created", actor: createdBy, data: { commit: head } });
  return head;
}

describe("create", () => {
  test("a keyuser proposes within its departments, as the session user, over REST", async () => {
    const fixture = await setup({ seed: based });
    const { server, repository, audit } = fixture;
    const { app } = server;
    const [main] = based().commits as [string];
    const author = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const einkauf = await fixture.session([{ role: "keyuser", department: "einkauf" }]);
    const body = {
      title: "Vertrieb umbenennen",
      description: "Neuer Name",
      target: "main",
      baseCommit: main,
      changes: vertriebChange(),
      origin: "form",
    };

    // Outside the keyuser's departments, and an origin only the server sets.
    const outside = await call(app, "POST", "/api/v1/proposals", einkauf, body);
    expect([outside.status, outside.body.code, outside.body.details]).toEqual([
      403,
      "forbidden",
      { reason: "department" },
    ]);
    const serverOrigin = await call(app, "POST", "/api/v1/proposals", author, {
      ...body,
      origin: "mcp",
    });
    expect([serverOrigin.status, serverOrigin.body.code]).toEqual([400, "bad_request"]);

    const created = await call(app, "POST", "/api/v1/proposals", author, body);
    expect(created.status).toBe(201);
    const summary = ProposalSummary.parse(created.body);
    expect(summary).toMatchObject({
      number: 1,
      ref: "proposal/1",
      title: "Vertrieb umbenennen",
      status: "open",
      origin: "form",
      departments: ["org:vertrieb"],
      createdBy: { id: author.userId },
      base: main,
      stale: false,
    });
    const commit = await repository.readCommit(summary.head);
    expect(commit?.parents).toEqual([main]);
    expect(commit?.author.email).toBe(`${author.userId}@users.c4visual.invalid`);
    expect(commit?.message).toBe("Vertrieb umbenennen\n\nC4visual-Origin: form\n");
    // The transport is the endpoint's: the create's one event is the session's.
    expect(audit.map((event) => [event.ref, event.actor, event.old])).toEqual([
      ["proposal/1", { userId: author.userId, tokenId: null, transport: "rest" }, null],
    ]);
  });
});

describe("renamedKeys (ADR-0021 write gate)", () => {
  // The base carries C4V-MD-002 (two leading systems for `material.dispo`), an inherited error.
  const SYSTEMS = (erp: string) =>
    `system ${erp} "ERP" {\n  category erp\n}\nsystem plm "PLM" {\n  category plm\n}\n`;
  const MASTERDATA = (erp: string) =>
    `masterData material "Material" {\n  group dispo "Dispo" {\n    leading ${erp}\n    leading plm\n  }\n}\n`;
  const renamedTo = (erp: string) => ({
    "catalog/systems.c4v": SYSTEMS(erp),
    "catalog/masterdata.c4v": MASTERDATA(erp),
  });
  const TITLE = "ERP heißt SAP";
  /** `main` (`commits[0]`) with the inherited error, seeded once for these tests. */
  const renameBase = useSeededRepository(
    [
      {
        ref: "main",
        parent: null,
        files: {
          "c4visual.json": WORKSPACE_CONFIG,
          "catalog/organization.c4v": BASE["catalog/organization.c4v"] ?? "",
          ...renamedTo("erp"),
        },
      },
    ],
    { answerRepeats: true },
  );

  /** An Expert on `renameBase`, and the create's body: ERP renamed to SAP. */
  async function renaming() {
    const fixture = await setup({ seed: renameBase });
    const [main] = renameBase().commits as [string];
    const expert = await fixture.session([{ role: "expert" }]);
    const create = {
      title: TITLE,
      target: "main",
      baseCommit: main,
      changes: upsert(renamedTo("sap")),
      origin: "editor",
    };
    return { fixture, app: fixture.server.app, main, expert, create };
  }

  /** {@link renaming} with proposal 1 as its create leaves it (with the trailer); its head. */
  async function renamed() {
    const context = await renaming();
    const head = await seedOpenProposal(context.fixture.server, {
      number: 1,
      base: context.main,
      files: renamedTo("sap"),
      createdBy: context.expert.userId,
      title: TITLE,
      origin: "editor",
      renamedKeys: { "element:erp": "element:sap" },
    });
    const append = { expectedHead: head, changes: upsert(renamedTo("s4")), origin: "editor" };
    return { ...context, append };
  }

  // A gated write compiles two trees and runs ten to twenty-five git processes: each of the
  // refusals and writes is a test of its own, the append's on a seeded proposal.
  test("a create without the rename counts the inherited finding as new", async () => {
    const { app, expert, create } = await renaming();
    const unmapped = await call(app, "POST", "/api/v1/proposals", expert, create);
    expect([unmapped.status, unmapped.body.code]).toEqual([422, "compile_errors"]);
  });

  test("a create with the rename passes the gate and writes its trailer", async () => {
    const { fixture, app, expert, create } = await renaming();
    const created = await call(app, "POST", "/api/v1/proposals", expert, {
      ...create,
      renamedKeys: { "element:erp": "element:sap" },
    });
    expect(created.status).toBe(201);
    const { head } = ProposalSummary.parse(created.body);
    expect((await fixture.repository.readCommit(head))?.message).toBe(
      `${TITLE}\n\nC4visual-Origin: editor\nC4visual-Renamed-Key: element:erp -> element:sap\n`,
    );
  });

  test("a commit without its rename counts the inherited finding as new", async () => {
    const { app, expert, append } = await renamed();
    const unmapped = await call(app, "POST", "/api/v1/proposals/1/commits", expert, append);
    expect([unmapped.status, unmapped.body.code]).toEqual([422, "compile_errors"]);
  });

  test("a commit with its rename passes the gate and writes its trailer", async () => {
    const { fixture, app, expert, append } = await renamed();
    const appended = await call(app, "POST", "/api/v1/proposals/1/commits", expert, {
      ...append,
      renamedKeys: { "element:sap": "element:s4" },
    });
    expect(appended.status).toBe(200);
    const { head } = ProposalSummary.parse(appended.body);
    expect((await fixture.repository.readCommit(head))?.message).toBe(
      `${TITLE} (#1)\n\nC4visual-Origin: editor\nC4visual-Renamed-Key: element:sap -> element:s4\n`,
    );
  });
});

// The compare-and-swap, the append and the withdrawal are three tests: an append runs some
// twenty-five git processes, a withdrawal ten.
describe("add commits and withdraw", () => {
  const append = { changes: vertriebChange("Vertrieb & Service"), origin: "editor" };

  /** A server on `based` with proposal 1 of a Vertrieb keyuser on `main`. */
  async function proposed() {
    const fixture = await setup({ seed: based });
    const [main] = based().commits as [string];
    const author = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const head = await seedProposal(fixture, main, author.userId);
    return { fixture, app: fixture.server.app, main, author, head };
  }

  test("an append on a head that moved answers proposal_changed", async () => {
    const { app, main, author, head } = await proposed();
    const moved = await call(app, "POST", "/api/v1/proposals/1/commits", author, {
      ...append,
      expectedHead: main,
    });
    expect([moved.status, moved.body.code, moved.body.details]).toEqual([
      409,
      "proposal_changed",
      { expected: main, actual: head },
    ]);
  });

  test("the author appends on the head", async () => {
    const { fixture, app, author, head: first } = await proposed();
    const appended = await call(app, "POST", "/api/v1/proposals/1/commits", author, {
      ...append,
      expectedHead: first,
    });
    expect(appended.status).toBe(200);
    const { head } = ProposalSummary.parse(appended.body);
    const commit = await fixture.repository.readCommit(head);
    expect(commit?.parents).toEqual([first]);
    expect(commit?.author.email).toBe(`${author.userId}@users.c4visual.invalid`);
    expect(commit?.message).toBe("Vorschlag 1 (#1)\n\nC4visual-Origin: editor\n");
    // From the table: the detail route would read git again.
    const events = await loadEvents(fixture.server.db, 1);
    expect(events.map(({ row }) => row.type)).toEqual(["created", "committed"]);
  });

  test("only the author withdraws; closed is closed", async () => {
    const { fixture, app, author, head } = await proposed();
    const { server, audit } = fixture;
    const einkauf = await fixture.session([{ role: "keyuser", department: "einkauf" }]);

    const foreign = await call(app, "POST", "/api/v1/proposals/1/withdraw", einkauf);
    expect([foreign.status, foreign.body.code, foreign.body.details]).toEqual([
      403,
      "forbidden",
      { reason: "role" },
    ]);
    audit.length = 0;
    const withdrawn = await call(app, "POST", "/api/v1/proposals/1/withdraw", author);
    expect(withdrawn.status).toBe(200);
    expect(ProposalSummary.parse(withdrawn.body)).toMatchObject({ status: "withdrawn", head });
    const refs = await refsOf(server.repoPath);
    expect(refs.get("refs/heads/proposal/1")).toBeUndefined();
    expect(refs.get(archiveRefOf(1))).toBe(head);
    const [stored] = await server.db.select().from(proposals).where(eq(proposals.number, 1));
    expect(stored).toMatchObject({ status: "withdrawn", closedBy: author.userId });
    expect(stored?.closedAt).toBeInstanceOf(Date);
    expect(audit).toEqual([
      {
        type: "ref-update",
        actor: { userId: author.userId, tokenId: null, transport: "rest" },
        origin: "review",
        ref: "proposal/1",
        old: head,
        new: null,
        paths: [],
      },
    ]);
    const detail = ProposalDetail.parse(
      (await call(app, "GET", "/api/v1/proposals/1", author)).body,
    );
    expect(detail).toMatchObject({ description: "Neuer Name", head });
    expect(detail.events.map((event) => event.type)).toEqual(["created", "withdrawn"]);

    // Closed: no commits and no second close.
    for (const [url, payload] of [
      ["/api/v1/proposals/1/commits", { ...append, expectedHead: head }],
      ["/api/v1/proposals/1/withdraw", undefined],
    ] as const) {
      const closed = await call(app, "POST", url, author, payload);
      expect([closed.status, closed.body.code], url).toEqual([409, "proposal_not_open"]);
    }
  });
});

describe("decline", () => {
  test("a reviewer declines with a reason; a keyuser cannot when it is about more than documents, nor a [read, propose] token", async () => {
    const fixture = await setup({ seed: based });
    const { server } = fixture;
    const { app } = server;
    const [main] = based().commits as [string];
    const author = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const expert = await fixture.session([{ role: "expert" }]);
    const head = await seedProposal(fixture, main, author.userId);
    const url = "/api/v1/proposals/1/decline";

    const byKeyuser = await call(app, "POST", url, author, { reason: "Nein" });
    expect([byKeyuser.status, byKeyuser.body]).toEqual([
      403,
      {
        code: "forbidden",
        message: "Only Experts and admins approve this proposal (content)",
        details: { reason: "role", expertsOnly: "content" },
      },
    ]);
    // An Expert's [read, propose] token never closes a proposal as a reviewer (ADR-0024).
    const proposeToken = await tokenFor(fixture, expert.userId, ["read", "propose"]);
    const byToken = await call(app, "POST", url, proposeToken, { reason: "Nein" });
    expect([byToken.status, byToken.body.code, byToken.body.details]).toEqual([
      403,
      "forbidden",
      { scope: "commit" },
    ]);
    const blank = await call(app, "POST", url, expert, { reason: "   " });
    expect([blank.status, blank.body.code]).toEqual([400, "bad_request"]);
    // PostgreSQL text holds no NUL: refused before the close touches git or the database.
    const nul = await call(app, "POST", url, expert, { reason: "Doppelt\u0000" });
    expect([nul.status, nul.body.code]).toEqual([400, "bad_request"]);
    expect((await refsOf(server.repoPath)).get("refs/heads/proposal/1")).toBe(head);

    const commitToken = await tokenFor(fixture, expert.userId, ["read", "commit"]);
    const declined = await call(app, "POST", url, commitToken, { reason: " Doppelt " });
    expect(declined.status).toBe(200);
    expect(ProposalSummary.parse(declined.body)).toMatchObject({ status: "declined", head });
    const refs = await refsOf(server.repoPath);
    expect(refs.get("refs/heads/proposal/1")).toBeUndefined();
    expect(refs.get(archiveRefOf(1))).toBe(head);
    const [stored] = await server.db.select().from(proposals).where(eq(proposals.number, 1));
    expect(stored).toMatchObject({
      status: "declined",
      closedBy: expert.userId,
      closeReason: "Doppelt",
    });
    expect(stored?.closedAt).toBeInstanceOf(Date);
    const detail = ProposalDetail.parse(
      (await call(app, "GET", "/api/v1/proposals/1", author)).body,
    );
    expect(detail.events.at(-1)).toMatchObject({
      type: "declined",
      reason: "Doppelt",
      by: { id: expert.userId },
    });
    const again = await call(app, "POST", url, expert, { reason: "Nein" });
    expect([again.status, again.body.code]).toEqual([409, "proposal_not_open"]);
  });
});

describe("a close whose branch is gone", () => {
  test("withdraw and decline answer the declared proposal_changed and leave it open", async () => {
    const fixture = await setup({ seed: based });
    const { server, audit } = fixture;
    const { app } = server;
    const [main] = based().commits as [string];
    const author = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const expert = await fixture.session([{ role: "expert" }]);
    // A crash between deleting the branch and closing the row, which the next startup's reconcile
    // would repair: open rows whose heads are on no branch.
    for (const number of [1, 2]) {
      await seedProposal(fixture, main, author.userId, number, { branchGone: true });
    }

    for (const [number, route, credentials, payload] of [
      [1, "withdrawProposal", author, undefined],
      [2, "declineProposal", expert, { reason: "Doppelt" }],
    ] as const) {
      const verb = route === "withdrawProposal" ? "withdraw" : "decline";
      const refused = await call(
        app,
        "POST",
        `/api/v1/proposals/${number}/${verb}`,
        credentials,
        payload,
      );
      expect([refused.status, refused.body.code], route).toEqual([409, "proposal_changed"]);
      expect(ROUTES[route].errors, route).toContain(refused.body.code);
      // Nothing closed: the row stays open, no close intent or event (and no archive ref, below).
      const [stored] = await server.db.select().from(proposals).where(eq(proposals.number, number));
      expect(stored, route).toMatchObject({ status: "open", closedAt: null, closedBy: null });
      const detail = ProposalDetail.parse(
        (await call(app, "GET", `/api/v1/proposals/${number}`, author)).body,
      );
      expect(
        detail.events.map((event) => event.type),
        route,
      ).toEqual(["created"]);
      expect(await loadLatestCloseIntent(server.db, number), route).toBeNull();
    }
    expect([...(await refsOf(server.repoPath)).keys()]).toEqual(["refs/heads/main"]);
    expect(audit).toEqual([]);
  });
});

describe("list and refs", () => {
  test("filters, cursor paging and stale, with one git listing per page", async () => {
    let gitRuns = 0;
    const runner: GitRunner = {
      run: (binary, gitDir, args, options) => {
        gitRuns++;
        return processGitRunner.run(binary, gitDir, args, options);
      },
      start: processGitRunner.start,
    };
    const fixture = await setup({ runner });
    const { server } = fixture;
    const { app } = server;
    const [old, main] = (await writeCommits(server.repoPath, [
      { ref: "main", parent: null, files: BASE },
      { ref: "main", parent: 0, files: { "catalog/more.c4v": "// mehr\n" } },
      { ref: "proposal/1", at: 1 },
      { ref: "proposal/3", at: 0 },
    ])) as [string, string, string, string];
    const viewer = await fixture.session([{ role: "viewer" }]);
    const other = await userWith(server, [{ role: "keyuser", department: "einkauf" }]);
    await insertProposal(
      server.db,
      row(1, viewer.userId, { baseCommit: main, headCommit: main, origin: "form" }),
    );
    await insertProposal(
      server.db,
      row(2, other, {
        status: "withdrawn",
        origin: "upload",
        departments: ["einkauf"],
        baseCommit: old,
        headCommit: old,
      }),
    );
    await insertProposal(
      server.db,
      row(3, viewer.userId, {
        origin: "editor",
        baseCommit: old,
        headCommit: old,
        reviewState: "changes_requested",
      }),
    );

    const list = async (query: string) => {
      const answer = await call(app, "GET", `/api/v1/proposals${query}`, viewer);
      expect(answer.status, query).toBe(200);
      const page = ProposalsResponse.parse(answer.body);
      return { numbers: page.proposals.map((p) => p.number), page };
    };
    const all = await list("");
    expect(all.numbers).toEqual([3, 2, 1]);
    // The target moved past #3's base; #1 sits on the target head; #2 is closed.
    expect(all.page.proposals.map((p) => [p.number, p.stale, p.head])).toEqual([
      [3, true, old],
      [2, false, old],
      [1, false, main],
    ]);
    expect((await list("?status=open")).numbers).toEqual([3, 1]);
    expect((await list("?department=org:einkauf")).numbers).toEqual([2]);
    expect((await list("?origin=form&origin=editor")).numbers).toEqual([3, 1]);
    expect((await list(`?createdBy=${other}`)).numbers).toEqual([2]);
    expect((await list("?reviewState=changes_requested")).numbers).toEqual([3]);
    expect((await list("?target=scenario%2Ferp")).numbers).toEqual([]);

    const pages: number[][] = [];
    let cursor: string | null = "";
    while (cursor !== null) {
      const { numbers, page } = await list(`?limit=1${cursor === "" ? "" : `&cursor=${cursor}`}`);
      pages.push(numbers);
      cursor = page.nextCursor;
    }
    expect(pages).toEqual([[3], [2], [1]]);
    const badCursor = await call(app, "GET", "/api/v1/proposals?cursor=abc", viewer);
    expect([badCursor.status, badCursor.body.code]).toEqual([400, "bad_request"]);

    // Heads and stale come from one branch listing per page, not a git call per proposal.
    gitRuns = 0;
    await list("?limit=1");
    const onePerPage = gitRuns;
    gitRuns = 0;
    await list("?limit=3");
    expect(gitRuns).toBe(onePerPage);
  });

  test("sort=updated pages by last update with an exact cursor; totals per status; orDepartment", async () => {
    const fixture = await setup();
    const { server } = fixture;
    const { app } = server;
    const viewer = await fixture.session([{ role: "viewer" }]);
    const other = await userWith(server, [{ role: "keyuser", department: "einkauf" }]);
    const at = (iso: string) => ({ createdAt: new Date(iso), updatedAt: new Date(iso) });
    const ten = "2026-11-10T10:00:00.000Z";
    await insertProposal(server.db, row(1, viewer.userId, at(ten)));
    await insertProposal(
      server.db,
      row(2, other, {
        status: "withdrawn",
        departments: ["einkauf"],
        ...at("2026-11-12T08:00:00.000Z"),
      }),
    );
    await insertProposal(server.db, row(3, other, at(ten)));
    await insertProposal(
      server.db,
      row(4, other, { status: "merged", departments: ["einkauf"], ...at(ten) }),
    );
    await insertProposal(
      server.db,
      row(5, other, { status: "declined", departments: [], ...at(ten) }),
    );
    // One microsecond after the others of 10:00: the same millisecond, so a cursor that rounds to
    // milliseconds would skip #5, which has the higher number but the earlier update.
    await server.db
      .update(proposals)
      .set({ updatedAt: sql`'2026-11-10T10:00:00.000001Z'::timestamptz` })
      .where(eq(proposals.number, 4));

    const list = async (query: string) => {
      const answer = await call(app, "GET", `/api/v1/proposals${query}`, viewer);
      expect(answer.status, query).toBe(200);
      const page = ProposalsResponse.parse(answer.body);
      return { numbers: page.proposals.map((p) => p.number), page };
    };
    const everyPage = async (query: string) => {
      const pages: number[][] = [];
      let cursor: string | null = "";
      while (cursor !== null) {
        const { numbers, page } = await list(
          `${query}&limit=1${cursor === "" ? "" : `&cursor=${encodeURIComponent(cursor)}`}`,
        );
        pages.push(numbers);
        cursor = page.nextCursor;
      }
      return pages;
    };
    const all = { open: 2, merged: 1, declined: 1, withdrawn: 1 };

    expect((await list("")).numbers).toEqual([5, 4, 3, 2, 1]);
    expect((await list("?sort=number")).numbers).toEqual([5, 4, 3, 2, 1]);
    const updated = await list("?sort=updated");
    expect(updated.numbers).toEqual([2, 4, 5, 3, 1]);
    expect(updated.page.totals).toEqual(all);
    expect(await everyPage("?sort=updated")).toEqual([[2], [4], [5], [3], [1]]);
    expect(await everyPage("?sort=number")).toEqual([[5], [4], [3], [2], [1]]);

    // The totals count every filter but the status, on every page alike.
    const open = await list("?sort=updated&status=open&limit=1");
    expect([open.numbers, open.page.totals]).toEqual([[3], all]);
    expect((await list("?department=org:einkauf")).page.totals).toEqual({
      open: 0,
      merged: 1,
      declined: 0,
      withdrawn: 1,
    });

    // orDepartment widens createdBy: the viewer's own and einkauf's, one request.
    expect((await list(`?createdBy=${viewer.userId}`)).numbers).toEqual([1]);
    const mine = await list(`?createdBy=${viewer.userId}&orDepartment=org:einkauf&sort=updated`);
    expect([mine.numbers, mine.page.totals]).toEqual([
      [2, 4, 1],
      { open: 1, merged: 1, declined: 0, withdrawn: 1 },
    ]);
    expect(
      (await list(`?createdBy=${viewer.userId}&orDepartment=org:einkauf&department=org:einkauf`))
        .numbers,
    ).toEqual([4, 2]);

    for (const query of [
      "?orDepartment=org:einkauf",
      "?sort=updated&cursor=4",
      "?cursor=1789000000000000_4",
      "?sort=updated&cursor=01_4",
      "?sort=created",
    ]) {
      const refused = await call(app, "GET", `/api/v1/proposals${query}`, viewer);
      expect([refused.status, refused.body.code], query).toEqual([400, "bad_request"]);
    }
  });

  test("GET /refs labels open proposals' refs with number and title, sorted by compareRefs", async () => {
    const fixture = await setup();
    const { server } = fixture;
    // Branches of proposals 2 and 10, a pushed branch the server has not registered, a scenario.
    await writeCommits(server.repoPath, [
      { ref: "main", parent: null, files: BASE },
      ...["proposal/2", "proposal/10", "proposal/push-x", "scenario/erp-2027"].map((ref) => ({
        ref,
        at: 0,
      })),
    ]);
    const viewer = await fixture.session([{ role: "viewer" }]);
    for (const number of [2, 10]) {
      await insertProposal(server.db, row(number, viewer.userId, { title: `Nummer ${number}` }));
    }

    const answer = await call(server.app, "GET", "/api/v1/refs", viewer);
    expect(answer.status).toBe(200);
    const { refs } = RefsResponse.parse(answer.body);
    expect(refs.map((ref) => [ref.name, ref.proposal])).toEqual([
      ["main", undefined],
      ["scenario/erp-2027", undefined],
      ["proposal/2", { number: 2, title: "Nummer 2" }],
      ["proposal/10", { number: 10, title: "Nummer 10" }],
      ["proposal/push-x", undefined],
    ]);
    expect([...refs].sort(compareRefs)).toEqual(refs);
  });
});

describe("grant-only principals (ADR-0017 invitees)", () => {
  test("read only their own grant's proposals and nothing else", async () => {
    // The access hook admits grants bound to the route's transport; these routes are REST.
    const invitation: Grant = {
      actions: ["read", "propose"],
      department: "vertrieb",
      transport: "rest",
      originRef: "interview-1",
    };
    // A grant of another transport reveals nothing over REST (grants are transport-bound).
    const interviewOnly: Grant = {
      actions: ["read", "propose"],
      department: "vertrieb",
      transport: "interview",
      originRef: "interview-3",
    };
    const granted = new Map<string, readonly Grant[]>();
    const fixture = await setup({ grants: async (userId) => granted.get(userId) ?? [] });
    const { server } = fixture;
    const { app } = server;
    const invitee = await fixture.session([]);
    const stranger = await fixture.session([]);
    granted.set(invitee.userId, [invitation, interviewOnly]);
    const keyuser = await userWith(server, [{ role: "keyuser", department: "vertrieb" }]);
    await insertProposal(
      server.db,
      row(1, invitee.userId, { origin: "interview", originRef: "interview-1" }),
    );
    await insertProposal(server.db, row(2, keyuser, { origin: "form" }));
    await insertProposal(
      server.db,
      row(3, keyuser, { origin: "interview", originRef: "interview-2" }),
    );
    await insertProposal(
      server.db,
      row(4, invitee.userId, { origin: "interview", originRef: "interview-3" }),
    );

    const listed = await call(app, "GET", "/api/v1/proposals", invitee);
    expect(listed.status).toBe(200);
    expect(ProposalsResponse.parse(listed.body).proposals.map((p) => p.number)).toEqual([1]);
    const own = await call(app, "GET", "/api/v1/proposals/1", invitee);
    expect(own.status).toBe(200);
    expect(ProposalDetail.parse(own.body)).toMatchObject({ number: 1, origin: "interview" });
    expect(await call(app, "GET", "/api/v1/proposals/1/comments", invitee)).toEqual({
      status: 200,
      body: { comments: [] },
    });
    for (const url of [
      "/api/v1/proposals/2",
      "/api/v1/proposals/3",
      "/api/v1/proposals/3/comments",
      "/api/v1/proposals/4",
      "/api/v1/proposals/4/comments",
    ]) {
      const foreign = await call(app, "GET", url, invitee);
      expect([foreign.status, foreign.body.code], url).toEqual([403, "forbidden"]);
    }
    // Routes that are not grantAware refuse a principal without a role.
    for (const [method, url] of [
      ["GET", "/api/v1/refs"],
      ["POST", "/api/v1/proposals/1/withdraw"],
    ] as const) {
      const refused = await call(app, method, url, invitee);
      expect([refused.status, refused.body], url).toEqual([
        403,
        { code: "forbidden", message: expect.stringMatching(/^Requires role/) },
      ]);
    }
    // Without a grant, a user without a role reads nothing.
    const none = await call(app, "GET", "/api/v1/proposals", stranger);
    expect([none.status, none.body.code]).toEqual([403, "forbidden"]);
  });
});

test("proposal detail exposes ordered summary batches, never raw operations, with existing read authorization", async () => {
  const fixture = await setup({ seed: based });
  const { server } = fixture;
  const viewer = await fixture.session([{ role: "viewer" }]);
  const stranger = await fixture.session([]);
  await insertProposal(server.db, row(1, viewer.userId, {}));
  await insertProposal(server.db, row(2, viewer.userId, { origin: "upload" }));
  const first = "a".repeat(40);
  const second = "b".repeat(40);
  await insertProposalOperations(server.db, 1, first, {
    operations: [
      { op: "setDescription", element: "org:vertrieb", description: "private raw operation" },
    ],
    summaries: [{ op: "setDescription", params: { element: "org:vertrieb" } }],
    extraPaths: ["departments/vertrieb/processes/o2c.bpmn"],
  });
  await insertProposalOperations(server.db, 1, second, {
    operations: [{ op: "addRole", department: "org:vertrieb", name: "Disponent" }],
    summaries: [{ op: "addRole", params: { department: "org:vertrieb", name: "Disponent" } }],
    extraPaths: [],
  });
  const answer = await call(server.app, "GET", "/api/v1/proposals/1", viewer);
  expect(answer.status).toBe(200);
  expect(answer.body.operations).toEqual([
    {
      commit: first,
      summaries: [{ op: "setDescription", params: { element: "org:vertrieb" } }],
      extraPaths: ["departments/vertrieb/processes/o2c.bpmn"],
    },
    {
      commit: second,
      summaries: [{ op: "addRole", params: { department: "org:vertrieb", name: "Disponent" } }],
      extraPaths: [],
    },
  ]);
  expect(JSON.stringify(answer.body)).not.toContain("private raw operation");
  expect(ProposalDetail.parse(answer.body).operations).toEqual(answer.body.operations);
  const fileProposal = await call(server.app, "GET", "/api/v1/proposals/2", viewer);
  expect(fileProposal.status).toBe(200);
  expect(fileProposal.body).not.toHaveProperty("operations");
  expect((await call(server.app, "GET", "/api/v1/proposals/1", null)).status).toBe(401);
  expect((await call(server.app, "GET", "/api/v1/proposals/1", stranger)).status).toBe(403);
});
