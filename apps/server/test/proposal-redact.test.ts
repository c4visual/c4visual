import {
  AuditEventsResponse,
  PROPOSAL_REDACTED_TEXT,
  ProposalDetail,
  ProposalSummary,
  ProposalsResponse,
} from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { expect, test, vi } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { proposalEvents, proposals } from "../src/db/schema.ts";
import { seedProposal, useSeededRepository } from "./git-seed.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// Redacting a closed proposal's own texts for a data-protection request over REST on real
// git and PGlite, with the app's own audit port: admins only, from a session only, closed
// proposals only; the title, the description and a decline's reason (row, timeline, close intent)
// become the fixed text; one `proposal-redact` audit event per redaction that changed something,
// never with a text. Every test copies a repository seeded once per file and writes its proposals
// without the service, so a server per case costs little.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer();

const VERTRIEB = (name: string) => `department vertrieb "${name}" {\n  uses erp\n}\n`;

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
  "departments/vertrieb/vertrieb.c4v": VERTRIEB("Vertrieb"),
};

// `main` holds BASE; the test copies it.
const seededBase = useSeededRepository([{ ref: "main", parent: null, files: BASE }]);

/** The personal data the texts carry; none may survive anywhere the app answers. */
const PERSONAL = ["Max Mustermann", "0151 1234567", "Erika Musterfrau"];

interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown> & { code?: string };
}

async function call(
  app: FastifyInstance,
  method: "GET" | "POST",
  url: string,
  auth: { readonly cookie: string } | { readonly token: string },
  payload?: unknown,
): Promise<Answer> {
  const response = await app.inject({
    method,
    url,
    headers: "cookie" in auth ? { cookie: auth.cookie } : { authorization: `Bearer ${auth.token}` },
    ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
  });
  return {
    status: response.statusCode,
    body: response.body === "" ? {} : (response.json() as Answer["body"]),
  };
}

type Auth = { readonly cookie: string } | { readonly token: string };

/**
 * A server on a copy of the seeded `main`, a Vertrieb KeyUser (the proposals' author), an Expert
 * and an admin, and the calls of the tests. `seed` writes proposal `number` without the service
 * (`seedProposal`); `decline(2)` and `withdraw(3)` close the two this file closes, through
 * the routes: the decline's reason names a person.
 */
async function setup() {
  const { commits, copy } = seededBase();
  const { repoPath, workspace } = await copy();
  const server = await startServer({ config: { repoPath }, deps: { workspace } });
  const { app } = server;
  // Ready first (sessionFor): the startup reconcile would delete rows seeded before it.
  const author = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
  const expert = await sessionFor(server, [{ role: "expert" }]);
  const admin = await sessionFor(server, [{ role: "admin" }]);
  const [main] = commits as [string];
  const seed = async (number: 1 | 2 | 3) => {
    const [title, description] = TEXTS[number];
    await seedProposal(server, {
      number,
      base: main,
      files: { "departments/vertrieb/vertrieb.c4v": VERTRIEB(`Vertrieb ${number}`) },
      createdBy: author.userId,
      title,
      description,
    });
  };
  const decline = async () => {
    const declined = await call(app, "POST", "/api/v1/proposals/2/decline", expert, {
      reason: "Doppelt, siehe Mail von Erika Musterfrau",
    });
    expect(declined.status, JSON.stringify(declined.body)).toBe(200);
  };
  const withdraw = async () => {
    const withdrawn = await call(app, "POST", "/api/v1/proposals/3/withdraw", author);
    expect(withdrawn.status, JSON.stringify(withdrawn.body)).toBe(200);
  };
  const redact = (number: number, fields: unknown, auth: Auth = admin) =>
    call(app, "POST", `/api/v1/proposals/${number}/redact`, auth, { fields });
  const detail = async (number: number) => {
    const answer = await call(app, "GET", `/api/v1/proposals/${number}`, author);
    expect(answer.status).toBe(200);
    return ProposalDetail.parse(answer.body);
  };
  const closedList = async () => {
    const list = await call(
      app,
      "GET",
      "/api/v1/proposals?status=declined&status=withdrawn",
      author,
    );
    expect(list.status).toBe(200);
    return ProposalsResponse.parse(list.body).proposals;
  };
  const auditLog = async (query = "type=proposal-redact") => {
    const answer = await call(app, "GET", `/api/v1/admin/audit?${query}`, admin);
    expect(answer.status).toBe(200);
    return AuditEventsResponse.parse(answer.body).events;
  };
  /** The `proposal-redact` events, newest first, as the admin's REST redactions record them. */
  const redactions = (entries: ReadonlyArray<readonly [number, readonly string[]]>) =>
    entries.map(([number, fields]) => ({
      type: "proposal-redact",
      by: { id: admin.userId, displayName: null, deleted: false },
      via: null,
      transport: "rest",
      proposal: { number, title: null },
      redaction: { fields },
      ref: null,
    }));
  return {
    server,
    author,
    expert,
    admin,
    seed,
    decline,
    withdraw,
    redact,
    detail,
    closedList,
    auditLog,
    redactions,
  };
}

/** The texts of the proposals: title and description. */
const TEXTS = {
  1: ["Anruf bei Max Mustermann", "Tel. 0151 1234567"],
  2: ["Kunde Max Mustermann", ""],
  3: ["Rückruf Erika Musterfrau", "Erika Musterfrau, 0151 1234567"],
} as const;

/** What the audit log tells of a redaction: never a text. */
function shown(events: Awaited<ReturnType<Awaited<ReturnType<typeof setup>>["auditLog"]>>) {
  return events.map(({ type, actor: by, token: via, transport, proposal, redaction, ref }) => ({
    type,
    by,
    via,
    transport,
    proposal,
    redaction,
    ref,
  }));
}

// One case per test: the refusals, a declined proposal, a withdrawn one.

test("refusals change nothing and record nothing: open, not an admin, a token, unknown, bad fields", async () => {
  const { server, author, expert, admin, seed, decline, redact, detail, auditLog } = await setup();
  // #1 open, #2 declined.
  await seed(1);
  await seed(2);
  await decline();
  const { token } = await createApiToken(server.db, {
    userId: admin.userId,
    name: "all",
    expiresInDays: 1,
    scopes: ["read", "propose", "commit"],
  });
  for (const [number, fields, auth, expected] of [
    [1, ["title"], admin, [409, "proposal_open"]],
    [2, ["title"], expert, [403, "forbidden"]],
    [2, ["title"], author, [403, "forbidden"]],
    [2, ["title"], { token }, [403, "session_required"]],
    [9, ["title"], admin, [404, "proposal_not_found"]],
    [2, [], admin, [400, "bad_request"]],
    [2, ["title", "title"], admin, [400, "bad_request"]],
    [2, ["body"], admin, [400, "bad_request"]],
  ] as const) {
    const answer = await redact(number, fields, auth);
    expect([answer.status, answer.body.code], `#${number} ${JSON.stringify(fields)}`).toEqual(
      expected,
    );
  }
  const [open, declined] = [await detail(1), await detail(2)];
  expect([open.title, open.redacted]).toEqual([TEXTS[1][0], undefined]);
  expect([declined.title, declined.redacted]).toEqual([TEXTS[2][0], undefined]);
  expect(await auditLog()).toEqual([]);
});

test("a declined proposal: its title and reason become the fixed text (row, timeline, close intent), audited without text", async () => {
  const fixture = await setup();
  const { server, seed, decline, redact, detail, closedList, auditLog, redactions } = fixture;
  await seed(2);
  await decline();

  // Its empty description stays as it is and is not listed.
  const before = await detail(2);
  const answer = await redact(2, ["reason", "description", "title"]);
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  const summary = ProposalSummary.parse(answer.body);
  expect([summary.title, summary.redacted]).toEqual([PROPOSAL_REDACTED_TEXT, ["title", "reason"]]);
  const after = await detail(2);
  expect(after).toEqual({
    ...before,
    title: PROPOSAL_REDACTED_TEXT,
    redacted: ["title", "reason"],
    events: before.events.map((event) =>
      event.type === "declined" ? { ...event, reason: PROPOSAL_REDACTED_TEXT } : event,
    ),
  });
  expect(after.events.map((event) => event.type)).toEqual(["created", "declined"]);
  const [row] = await server.db.select().from(proposals).where(eq(proposals.number, 2));
  expect([row?.title, row?.description, row?.closeReason, row?.redactedFields]).toEqual([
    PROPOSAL_REDACTED_TEXT,
    "",
    PROPOSAL_REDACTED_TEXT,
    ["title", "reason"],
  ]);
  // The close intent kept the reason for a crash repair; it is redacted too.
  const stored = await server.db
    .select()
    .from(proposalEvents)
    .where(eq(proposalEvents.number, 2))
    .orderBy(proposalEvents.id);
  expect(stored.map((event) => [event.type, event.data.reason])).toEqual([
    ["created", undefined],
    ["close_intent", PROPOSAL_REDACTED_TEXT],
    ["declined", PROPOSAL_REDACTED_TEXT],
  ]);

  // Again: nothing left to change, the same answer, no second event.
  const again = await redact(2, ["title", "reason"]);
  expect([again.status, again.body]).toEqual([200, answer.body]);

  // The list carries the fixed text and the marker.
  const list = await closedList();
  expect(list.map((each) => [each.number, each.title, each.redacted])).toEqual([
    [2, PROPOSAL_REDACTED_TEXT, ["title", "reason"]],
  ]);
  // One event: who, which proposal, which fields. A redacted title is not joined in, here or on
  // the proposal's ref updates (the decline's archive).
  expect(shown(await auditLog())).toEqual(redactions([[2, ["title", "reason"]]]));
  const log = await auditLog("kind=proposals");
  expect(log.filter((event) => event.type === "proposal-redact")).toHaveLength(1);
  expect(log.some((event) => event.ref === "proposal/2" && event.proposal?.title === null)).toBe(
    true,
  );
  const everything = JSON.stringify([log, after, list]);
  for (const text of PERSONAL) expect(everything, text).not.toContain(text);
});

test("a withdrawn proposal: its description, then its title, each audited once; it has no reason to redact", async () => {
  const { seed, withdraw, redact, detail, closedList, auditLog, redactions } = await setup();
  await seed(3);
  await withdraw();

  const description = await redact(3, ["description", "reason"]);
  expect(description.status).toBe(200);
  expect(ProposalSummary.parse(description.body).redacted).toEqual(["description"]);
  const redacted = await detail(3);
  expect([redacted.title, redacted.description]).toEqual([TEXTS[3][0], PROPOSAL_REDACTED_TEXT]);
  const title = await redact(3, ["title"]);
  expect(ProposalSummary.parse(title.body).redacted).toEqual(["title", "description"]);

  const list = await closedList();
  expect(list.map((each) => [each.number, each.title, each.redacted])).toEqual([
    [3, PROPOSAL_REDACTED_TEXT, ["title", "description"]],
  ]);
  // One event per redaction that changed something, newest first.
  const log = await auditLog();
  expect(shown(log)).toEqual(
    redactions([
      [3, ["title"]],
      [3, ["description"]],
    ]),
  );
  // Nor on the withdraw's ref updates.
  const everything = JSON.stringify([await auditLog("kind=proposals"), await detail(3), list]);
  for (const text of PERSONAL) expect(everything, text).not.toContain(text);
});
