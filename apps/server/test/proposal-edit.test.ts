import {
  AuditEventsResponse,
  PROPOSAL_REDACTED_TEXT,
  ProposalDetail,
  ProposalSummary,
} from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { expect, test, vi } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { proposals } from "../src/db/schema.ts";
import { seedProposal, useSeededRepository } from "./git-seed.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// Editing an open proposal's title and description over REST on real git and PGlite, with
// the app's own audit port: its author or a reviewer (an interview proposal's a reviewer only),
// open proposals only, so a redacted text never changes; one `proposal-edit` audit event per edit
// that changed something, never with a text. Every test copies a repository seeded once per file
// and writes its proposals without the service, so a server per case costs little.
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

const TITLE = "Anruf bei Max Mustermann";
const DESCRIPTION = "Tel. 0151 1234567";

type Auth = { readonly cookie: string } | { readonly token: string };

interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown> & { code?: string; details?: { reason?: string } };
}

async function call(
  app: FastifyInstance,
  method: "GET" | "POST" | "PATCH",
  url: string,
  auth: Auth,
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

/**
 * A server on a copy of the seeded `main`, a Vertrieb KeyUser (the proposals' author), an Expert
 * and an admin, and the calls of the tests. `seed` writes proposal `number` without the service
 * (`seedProposal`).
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
  const seed = (
    number: number,
    options: {
      readonly origin?: "form" | "interview";
      readonly closed?: { readonly status: "withdrawn" };
    } = {},
  ) =>
    seedProposal(server, {
      number,
      base: main,
      files: { "departments/vertrieb/vertrieb.c4v": VERTRIEB(`Vertrieb ${number}`) },
      createdBy: author.userId,
      title: TITLE,
      description: DESCRIPTION,
      ...options,
    });
  const edit = (number: number, body: unknown, auth: Auth = author) =>
    call(app, "PATCH", `/api/v1/proposals/${number}`, auth, body);
  const detail = async (number: number) => {
    const answer = await call(app, "GET", `/api/v1/proposals/${number}`, author);
    expect(answer.status).toBe(200);
    return ProposalDetail.parse(answer.body);
  };
  const auditLog = async (query = "type=proposal-edit") => {
    const answer = await call(app, "GET", `/api/v1/admin/audit?${query}`, admin);
    expect(answer.status).toBe(200);
    return AuditEventsResponse.parse(answer.body).events;
  };
  const tokenOf = async (userId: string, scopes: ("read" | "propose" | "commit")[]) => {
    const created = await createApiToken(server.db, {
      userId,
      name: scopes.join("+"),
      expiresInDays: 1,
      scopes,
    });
    return { token: created.token, id: created.info.id };
  };
  return { server, author, expert, admin, seed, edit, detail, auditLog, tokenOf };
}

/** What the audit log tells of an edit: who, how, which proposal and which texts; never a text. */
function shown(events: Awaited<ReturnType<Awaited<ReturnType<typeof setup>>["auditLog"]>>) {
  return events.map(({ type, actor, token, transport, proposal, edit, ref }) => ({
    type,
    by: actor?.id,
    via: token?.id ?? null,
    transport,
    proposal: proposal?.number,
    fields: edit?.fields,
    ref,
  }));
}

// One case per test: the edits, the refusals.

test("the author, a reviewer and the author's token edit an open proposal's texts; audited without text", async () => {
  const { server, author, expert, seed, edit, detail, auditLog, tokenOf } = await setup();
  await seed(1);
  const before = await detail(1);
  expect([before.title, before.description]).toEqual([TITLE, DESCRIPTION]);

  // The author renames it: trimmed, the description stays, the timeline gains nothing.
  const renamed = await edit(1, { title: "  CRM einführen  " });
  expect(renamed.status, JSON.stringify(renamed.body)).toBe(200);
  const summary = ProposalSummary.parse(renamed.body);
  expect([summary.title, summary.status, summary.head]).toEqual([
    "CRM einführen",
    "open",
    before.head,
  ]);
  expect(Date.parse(summary.updatedAt)).toBeGreaterThanOrEqual(Date.parse(before.updatedAt));
  const afterTitle = await detail(1);
  expect(afterTitle).toEqual({ ...before, title: "CRM einführen", updatedAt: summary.updatedAt });

  // A reviewer changes the description; the same texts again write nothing.
  const described = await edit(1, { description: "Ersetzt die Kundenliste." }, expert);
  expect(described.status, JSON.stringify(described.body)).toBe(200);
  const same = await edit(1, { title: "CRM einführen", description: "Ersetzt die Kundenliste." });
  expect(same.status).toBe(200);
  expect(ProposalSummary.parse(same.body).updatedAt).toBe(
    ProposalSummary.parse(described.body).updatedAt,
  );

  // The author's [read, propose] token changes both; an empty description empties it.
  const token = await tokenOf(author.userId, ["read", "propose"]);
  const both = await edit(1, { title: "CRM ablösen", description: "" }, token);
  expect(both.status, JSON.stringify(both.body)).toBe(200);
  const after = await detail(1);
  expect([after.title, after.description, after.redacted]).toEqual(["CRM ablösen", "", undefined]);
  expect(after.events.map((event) => event.type)).toEqual(["created"]);
  const [row] = await server.db.select().from(proposals).where(eq(proposals.number, 1));
  expect([row?.title, row?.description, row?.reviewState]).toEqual(["CRM ablösen", "", null]);

  // One event per edit that changed something, newest first: the texts' names, never a text but
  // the current title the log joins in for every event of the proposal.
  const log = await auditLog();
  expect(shown(log)).toEqual([
    {
      type: "proposal-edit",
      by: author.userId,
      via: token.id,
      transport: "rest",
      proposal: 1,
      fields: ["title", "description"],
      ref: null,
    },
    {
      type: "proposal-edit",
      by: expert.userId,
      via: null,
      transport: "rest",
      proposal: 1,
      fields: ["description"],
      ref: null,
    },
    {
      type: "proposal-edit",
      by: author.userId,
      via: null,
      transport: "rest",
      proposal: 1,
      fields: ["title"],
      ref: null,
    },
  ]);
  expect(log.map((event) => event.proposal?.title)).toEqual([
    "CRM ablösen",
    "CRM ablösen",
    "CRM ablösen",
  ]);
  // The kind filter "Vorschläge" lists them; no earlier text is anywhere in the log.
  const kind = await auditLog("kind=proposals");
  expect(kind.filter((event) => event.type === "proposal-edit")).toHaveLength(3);
  const everything = JSON.stringify(kind);
  for (const text of [TITLE, DESCRIPTION, "CRM einführen", "Ersetzt die Kundenliste."]) {
    expect(everything, text).not.toContain(text);
  }
});

test("refusals change nothing and record nothing: other people, a read token, bad texts, closed and redacted, an interview's participant", async () => {
  const { server, author, expert, admin, seed, edit, detail, auditLog, tokenOf } = await setup();
  const { app } = server;
  // #1 open, #2 withdrawn, #3 an open interview proposal of the same person.
  await seed(1);
  await seed(2, { closed: { status: "withdrawn" } });
  await seed(3, { origin: "interview" });
  const viewer = await sessionFor(server, [{ role: "viewer" }]);
  const colleague = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
  const einkauf = await sessionFor(server, [{ role: "keyuser", department: "einkauf" }]);
  const readOnly = await tokenOf(author.userId, ["read"]);

  for (const [number, body, auth, expected] of [
    // The route's role, then the proposal's own rule (invariant 8).
    [1, { title: "Neu" }, viewer, [403, "forbidden", undefined]],
    [1, { title: "Neu" }, colleague, [403, "forbidden", "role"]],
    [1, { title: "Neu" }, einkauf, [403, "forbidden", "role"]],
    // The author's [read] token lacks the route's scope `propose` (the access hook's refusal).
    [1, { title: "Neu" }, readOnly, [403, "forbidden", undefined]],
    // After its submit an interview's participant reads and comments only (ADR-0017).
    [3, { title: "Neu" }, author, [403, "forbidden", "role"]],
    [1, {}, author, [400, "bad_request", undefined]],
    [1, { title: "  " }, author, [400, "bad_request", undefined]],
    [1, { title: "Zwei\nZeilen" }, author, [400, "bad_request", undefined]],
    [1, { title: "x".repeat(121) }, author, [400, "bad_request", undefined]],
    [1, { description: "x".repeat(4001) }, author, [400, "bad_request", undefined]],
    [1, { title: "Neu", reason: "x" }, author, [400, "bad_request", undefined]],
    [9, { title: "Neu" }, author, [404, "proposal_not_found", undefined]],
    [2, { title: "Neu" }, author, [409, "proposal_not_open", undefined]],
  ] as const) {
    const answer = await edit(number, body, auth);
    expect(
      [answer.status, answer.body.code, answer.body.details?.reason],
      `#${number} ${JSON.stringify(body)}`,
    ).toEqual(expected);
  }

  // A redacted text stays redacted: only a closed proposal has one, and no one edits it.
  const redacted = await call(app, "POST", "/api/v1/proposals/2/redact", admin, {
    fields: ["title"],
  });
  expect(redacted.status, JSON.stringify(redacted.body)).toBe(200);
  for (const auth of [author, expert, admin]) {
    const answer = await edit(2, { title: "Wieder lesbar", description: "Neu" }, auth);
    expect([answer.status, answer.body.code]).toEqual([409, "proposal_not_open"]);
  }
  const closed = await detail(2);
  expect([closed.title, closed.description, closed.redacted]).toEqual([
    PROPOSAL_REDACTED_TEXT,
    DESCRIPTION,
    ["title"],
  ]);

  const [open, interview] = [await detail(1), await detail(3)];
  expect([open.title, open.description]).toEqual([TITLE, DESCRIPTION]);
  expect([interview.title, interview.description]).toEqual([TITLE, DESCRIPTION]);
  expect(await auditLog()).toEqual([]);

  // A reviewer edits the interview proposal's texts.
  const reviewed = await edit(3, { title: "Interview Vertrieb" }, expert);
  expect(reviewed.status, JSON.stringify(reviewed.body)).toBe(200);
  expect((await detail(3)).title).toBe("Interview Vertrieb");
  expect(shown(await auditLog()).map((event) => [event.by, event.proposal, event.fields])).toEqual([
    [expert.userId, 3, ["title"]],
  ]);
});
