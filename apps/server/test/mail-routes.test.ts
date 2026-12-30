import {
  AuditEventsResponse,
  MailStatusResponse,
  MyMailResponse,
  REPEAT_HEADER,
  ROUTES,
  Session,
  TestMailResponse,
} from "@c4visual/api-contract";
import type { GitWorkspace } from "@c4visual/workspace";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { MAIL_OFF, type MailConfig, parseSmtpUrl } from "../src/config.ts";
import { aiSettings, auditEvents, interviews, users } from "../src/db/schema.ts";
import type { MailMessage } from "../src/mail/transport.ts";
import { insertEvent, insertProposal } from "../src/proposals/store.ts";
import { useSeededRepository, writeCommits } from "./git-seed.ts";
import { sessionFor, type TestServer, useSharedRepository, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT } from "./model-fixtures.ts";

// Email notifications over HTTP (ADR-0036): Administration → "E-Mail" (`GET
// /api/v1/admin/mail`, `POST /api/v1/admin/mail/test`: admins only, session only, one `mail-test`
// audit row without values), the caller's own address (`GET /api/v1/me/mail`), the session's
// `mail` flag, the two switches in the preferences, a queued mail in the audit log, and the
// interview's consent stored at begin, and one walk from real proposal actions (a KeyUser's
// create, an Expert's Rückfrage over the routes) to the mails. The SMTP server is a recording
// transport; the password and the addresses are in no answer to others, log line or audit row.

const PASSWORD = "smtp-pass-for-mail-routes-test";
const CONFIG: MailConfig = {
  smtp: parseSmtpUrl(`smtp://mailer:${PASSWORD}@mail.example.com:2525`),
  from: "C4visual <c4visual@example.com>",
};
const STATUS = ROUTES.mailStatus.path;
const TEST = ROUTES.sendTestMail.path;
const MINE = ROUTES.myMail.path;
const ADDRESS = "anna.admin@example.com";

const startServer = useTestServer({ warm: true, compiles: true });

const VERTRIEB_FILE = "departments/vertrieb/department.c4v";
const SEED = {
  ref: "main",
  parent: null,
  files: {
    "c4visual.json": '{"dslVersion":"0"}',
    [VERTRIEB_FILE]: 'department vertrieb "Vertrieb" {}',
  },
} as const;

const repository = useSharedRepository(async (workspace, repoPath) => {
  await writeCommits(repoPath, [SEED]);
  return workspace;
});

/** The same commit in a repository a test copies: for the one test whose server writes to it. */
const writable = useSeededRepository([SEED]);

async function serverWith(
  config: MailConfig,
  fail: { message: string | null } = { message: null },
  options: {
    /** A repository of the test's own (the shared one must not be written to). */
    readonly repository?: { readonly repoPath: string; readonly workspace: GitWorkspace };
    readonly digestMs?: number;
  } = {},
) {
  const sent: MailMessage[] = [];
  const repo = options.repository ?? {
    repoPath: repository().repoPath,
    workspace: repository().seeded,
  };
  const server = await startServer({
    config: {
      mail: config,
      publicUrl: "http://c4visual.example.com",
      repoPath: repo.repoPath,
      ai: { apiKey: "fictional-key-no-provider", defaultModel: "claude-installation" },
    },
    deps: {
      workspace: repo.workspace,
      mail: {
        transport: async (message) => {
          if (fail.message !== null) throw new Error(fail.message);
          sent.push(message);
        },
        settleMs: 0,
        ...(options.digestMs === undefined ? {} : { digestMs: options.digestMs }),
      },
    },
  });
  const admin = await sessionFor(server, [{ role: "admin" }]);
  await server.db.update(users).set({ email: ADDRESS }).where(eq(users.id, admin.userId));
  return { server, admin, sent };
}

const get = (server: TestServer, url: string, cookie: string) =>
  server.app.inject({ method: "GET", url, headers: { cookie } });
const post = (server: TestServer, url: string, cookie: string) =>
  server.app.inject({ method: "POST", url, headers: { cookie } });

/** Everything someone else could read: the log lines and the audit rows. */
async function readable(server: TestServer): Promise<string> {
  return JSON.stringify([server.logs, await server.db.select().from(auditEvents)]);
}

describe("Administration · E-Mail routes", () => {
  test("off: the status names both variables, a test mail is a conflict without audit, no session flag", async () => {
    const { server, admin } = await serverWith(MAIL_OFF);
    const status = await get(server, STATUS, admin.cookie);
    expect(status.statusCode).toBe(200);
    expect(MailStatusResponse.parse(status.json())).toEqual({
      state: "off",
      configured: false,
      missing: ["C4V_SMTP_URL", "C4V_MAIL_FROM"],
      host: null,
      from: null,
      publicUrl: "http://c4visual.example.com",
      queued: 0,
      lastSuccessAt: null,
      lastError: null,
      recipientAddress: true,
    });
    const test = await post(server, TEST, admin.cookie);
    expect(test.statusCode).toBe(409);
    expect(test.json().code).toBe("conflict");
    expect(await server.db.select().from(auditEvents)).toHaveLength(0);

    const session = await get(server, ROUTES.session.path, admin.cookie);
    expect(session.json()).not.toHaveProperty("mail");
    expect(MyMailResponse.parse((await get(server, MINE, admin.cookie)).json())).toEqual({
      configured: false,
      address: ADDRESS,
      interviewConsent: false,
    });
  });

  test("the test mail goes out once for one click, however often the browser sends it (#979)", async () => {
    const { server, admin, sent } = await serverWith(CONFIG);
    const send = () =>
      server.app.inject({
        method: "POST",
        url: TEST,
        headers: { cookie: admin.cookie, [REPEAT_HEADER]: "00000000-0000-4000-8000-000000000001" },
      });
    const both = await Promise.all([send(), send()]);
    expect(both.map((answer) => answer.json())).toEqual(
      both.map(() => ({ sent: true, error: null })),
    );
    expect(sent).toHaveLength(1);
  });

  test("on: host, sender and link base, never the login; the test mail goes to the caller and is audited", async () => {
    const { server, admin, sent } = await serverWith(CONFIG);
    const status = MailStatusResponse.parse((await get(server, STATUS, admin.cookie)).json());
    expect(status).toMatchObject({
      state: "idle",
      configured: true,
      missing: [],
      host: "mail.example.com:2525",
      from: CONFIG.from,
      publicUrl: "http://c4visual.example.com",
      recipientAddress: true,
    });

    const test = await post(server, TEST, admin.cookie);
    expect(test.statusCode, test.body).toBe(200);
    expect(TestMailResponse.parse(test.json())).toEqual({ sent: true, error: null });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ from: CONFIG.from, to: ADDRESS });
    expect(MailStatusResponse.parse((await get(server, STATUS, admin.cookie)).json()).state).toBe(
      "ok",
    );

    const rows = await server.db.select().from(auditEvents);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: "mail-test",
      actorId: admin.userId,
      transport: "rest",
      details: {},
    });
    const log = await get(server, "/api/v1/admin/audit?kind=mail", admin.cookie);
    expect(AuditEventsResponse.parse(log.json()).events.map((event) => event.type)).toEqual([
      "mail-test",
    ]);
    const everything = `${await readable(server)}${JSON.stringify(status)}`;
    expect(everything).not.toContain(PASSWORD);
    expect(everything).not.toContain(ADDRESS);

    const session = Session.parse((await get(server, ROUTES.session.path, admin.cookie)).json());
    expect(session.mail).toBe(true);
  });

  test("a refused test mail answers the sanitised error and the status turns failing", async () => {
    const fail = { message: `535 5.7.8 bad login mailer ${PASSWORD} for ${ADDRESS}` };
    const { server, admin } = await serverWith(CONFIG, fail);
    const test = await post(server, TEST, admin.cookie);
    expect(test.statusCode).toBe(200);
    const answer = TestMailResponse.parse(test.json());
    expect(answer.sent).toBe(false);
    expect(answer.error).toBe("535 5.7.8 bad login *** *** for <address>");
    const status = MailStatusResponse.parse((await get(server, STATUS, admin.cookie)).json());
    expect(status.state).toBe("failing");
    expect(status.lastError?.message).toBe(answer.error);
    expect(`${test.body}${await readable(server)}`).not.toContain(PASSWORD);
  });

  test("an account without an address: the status says so and the test mail is a conflict", async () => {
    const { server } = await serverWith(CONFIG);
    const other = await sessionFor(server, [{ role: "admin" }]);
    const status = MailStatusResponse.parse((await get(server, STATUS, other.cookie)).json());
    expect(status.recipientAddress).toBe(false);
    expect((await post(server, TEST, other.cookie)).statusCode).toBe(409);
    expect(MyMailResponse.parse((await get(server, MINE, other.cookie)).json())).toEqual({
      configured: true,
      address: null,
      interviewConsent: false,
    });
  });

  test("admins only and session only; every signed-in user reads their own address", async () => {
    const { server, admin } = await serverWith(CONFIG);
    const expert = await sessionFor(server, [{ role: "expert" }]);
    expect((await get(server, STATUS, expert.cookie)).statusCode).toBe(403);
    expect((await post(server, TEST, expert.cookie)).statusCode).toBe(403);
    expect((await get(server, STATUS, "")).statusCode).toBe(401);

    const { token } = await createApiToken(server.db, {
      userId: admin.userId,
      name: "test",
      expiresInDays: 1,
      scopes: ["read", "propose", "commit"],
    });
    for (const [method, url] of [
      ["GET", STATUS],
      ["POST", TEST],
      ["GET", MINE],
    ] as const) {
      const response = await server.app.inject({
        method,
        url,
        headers: { authorization: `Bearer ${token}` },
      });
      expect(response.statusCode, url).toBe(403);
      expect(response.json().code, url).toBe("session_required");
    }

    const roleless = await sessionFor(server, []);
    const mine = await get(server, MINE, roleless.cookie);
    expect(mine.statusCode).toBe(200);
    expect(mine.json()).toEqual({ configured: true, address: null, interviewConsent: false });
  });
});

describe("the switches, the audit log and the interview's consent", () => {
  test("the two mail switches are preferences: stored as sent, left out when not chosen", async () => {
    const { server, admin } = await serverWith(CONFIG);
    const put = (payload: unknown) =>
      server.app.inject({
        method: "PUT",
        url: ROUTES.updateUserPreferences.path,
        headers: { cookie: admin.cookie, "content-type": "application/json" },
        payload: JSON.stringify(payload),
      });
    const saved = await put({ locale: "en", mailReview: false, mailActivity: true });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json()).toEqual({ locale: "en", mailReview: false, mailActivity: true });
    const read = await get(server, ROUTES.userPreferences.path, admin.cookie);
    expect(read.json()).toEqual({ locale: "en", mailReview: false, mailActivity: true });
    // The route replaces the whole set: a switch left out is on again.
    expect((await put({ locale: "en" })).json()).toEqual({ locale: "en" });
    expect((await put({ mailReview: "no" })).statusCode).toBe(400);
  });

  test("a queued mail is in the audit log: the server, the kind, the proposal and the recipient", async () => {
    const { server, admin, sent } = await serverWith(CONFIG);
    const author = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
    const commit = "a".repeat(40);
    // The first round set the cursor; the proposal's `created` event comes after it.
    await server.app.mail.tick();
    await insertProposal(server.db, {
      number: 1,
      title: "Vertrieb umbenennen",
      targetRef: "main",
      ref: "proposal/1",
      baseCommit: commit,
      headCommit: commit,
      origin: "form",
      departments: ["vertrieb"],
      createdBy: author.userId,
    });
    await insertEvent(server.db, {
      number: 1,
      type: "created",
      actor: author.userId,
      data: { commit },
      at: new Date(Date.now() - 11 * 60_000),
    });
    // Who decides on it is worked out in the background (ADR-0051), before the mail is due as a rule.
    await get(server, "/api/v1/proposals", admin.cookie);
    await server.app.proposals.approvalsSettled();
    await server.app.mail.tick();

    // Older than the digest window: queued and sent in the same round, to the admin only.
    expect(sent.map((mail) => mail.to)).toEqual([ADDRESS]);
    expect(sent[0]?.subject).toBe("C4visual: Vorschlag #1 „Vertrieb umbenennen“");
    const log = await get(server, "/api/v1/admin/audit?type=mail-queue", admin.cookie);
    const events = AuditEventsResponse.parse(log.json()).events;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "mail-queue",
      actor: null,
      transport: null,
      proposal: { number: 1, title: "Vertrieb umbenennen" },
      mail: { kind: "review-requested", user: { id: admin.userId, deleted: false } },
    });
    const status = MailStatusResponse.parse((await get(server, STATUS, admin.cookie)).json());
    expect(status).toMatchObject({ state: "ok", queued: 0 });
    expect(await readable(server)).not.toContain(ADDRESS);
  });

  // The mails rest on what `ProposalService` writes to the timeline (the events' types, actors
  // and `data`: the comment's id, `requestsChanges`). Every other mail test writes those rows by
  // hand; this one lets the routes write them, so a changed event shape fails here.
  test("from the routes to the mails: a KeyUser's proposal asks the reviewers, an Expert's Rückfrage tells the author", {
    timeout: UPLOAD_TIMEOUT,
  }, async () => {
    const copy = await writable().copy();
    const [main] = writable().commits;
    const { server, admin, sent } = await serverWith(CONFIG, undefined, {
      repository: copy,
      digestMs: 0,
    });
    const author = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const AUTHOR = "karl.keyuser@example.com";
    const EXPERT = "erika.expert@example.com";
    await server.db
      .update(users)
      .set({ email: AUTHOR, displayName: "Karl KeyUser" })
      .where(eq(users.id, author.userId));
    await server.db
      .update(users)
      .set({ email: EXPERT, displayName: "Erika Expert" })
      .where(eq(users.id, expert.userId));
    // The first round only sets the cursor.
    await server.app.mail.tick();

    const created = await server.app.inject({
      method: "POST",
      url: ROUTES.createProposal.path,
      headers: { cookie: author.cookie },
      payload: {
        title: "Vertrieb und Service",
        target: "main",
        baseCommit: main,
        changes: {
          upsert: [
            { path: VERTRIEB_FILE, content: 'department vertrieb "Vertrieb und Service" {}' },
          ],
        },
        origin: "form",
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const { number } = created.json() as { number: number };
    await server.app.mail.tick();

    // The reviewers (the admin and the Expert), never the author.
    expect(sent.map((mail) => mail.to).sort()).toEqual([ADDRESS, EXPERT].sort());
    for (const mail of sent) {
      expect(mail.subject).toBe(`C4visual: Vorschlag #${number} „Vertrieb und Service“`);
      expect(mail.text).toContain("Karl KeyUser hat den Vorschlag eingereicht.");
      expect(mail.text).toContain(`http://c4visual.example.com/r/main/review/proposals/${number}`);
    }

    const QUESTION = "Welches System führt die Kundendaten?";
    const asked = await server.app.inject({
      method: "POST",
      url: ROUTES.createComment.path.replace(":number", String(number)),
      headers: { cookie: expert.cookie },
      payload: { body: QUESTION, requestsChanges: true },
    });
    expect(asked.statusCode, asked.body).toBe(201);
    sent.length = 0;
    await server.app.mail.tick();

    expect(sent.map((mail) => mail.to)).toEqual([AUTHOR]);
    expect(sent[0]?.text).toContain("Erika Expert hat eine Rückfrage gestellt.");
    expect(sent[0]?.text).toContain(QUESTION);

    const log = await get(server, "/api/v1/admin/audit?type=mail-queue", admin.cookie);
    const queued = AuditEventsResponse.parse(log.json()).events.map(
      (event) => `${event.type} ${event.mail?.kind} ${event.mail?.user.id}`,
    );
    expect(queued.sort()).toEqual(
      [
        `mail-queue review-requested ${admin.userId}`,
        `mail-queue review-requested ${expert.userId}`,
        `mail-queue changes-requested ${author.userId}`,
      ].sort(),
    );
  });

  // Default off: a begin without the field (every client before ADR-0036) agrees to nothing. Mail off: the notice
  // offered no choice, so none is stored.
  test.each([
    ["without a choice", CONFIG, undefined, false],
    ["with a yes", CONFIG, true, true],
    ["with a yes while mail is off", MAIL_OFF, true, false],
  ] as const)(
    "an interview's begin stores the participant's mail choice, and only while mail is on: %s",
    async (_, config, mailNotifications, stored) => {
      const { server, admin } = await serverWith(config);
      await server.db
        .insert(aiSettings)
        .values({ id: 1, settings: { ...defaultAiSettings("claude-installation"), enabled: true } })
        .onConflictDoUpdate({
          target: aiSettings.id,
          set: { settings: { ...defaultAiSettings("claude-installation"), enabled: true } },
        });
      const invitee = await sessionFor(server, []);
      await server.db
        .update(users)
        .set({ displayName: "Petra Teilnehmerin", lastLoginAt: new Date() })
        .where(eq(users.id, invitee.userId));
      const invitation = await server.app.inject({
        method: "POST",
        url: ROUTES.createInterviewInvitation.path,
        headers: { cookie: admin.cookie },
        payload: { userId: invitee.userId, department: "org:vertrieb" },
      });
      expect(invitation.statusCode, invitation.body).toBe(201);
      const id: string = invitation.json().invitation.id;
      const begin = await server.app.inject({
        method: "POST",
        url: `/api/v1/interviews/${id}/begin`,
        headers: { cookie: invitee.cookie },
        payload: {
          noticeVersion: "8",
          ...(mailNotifications === undefined ? {} : { mailNotifications }),
        },
      });
      expect(begin.statusCode, begin.body).toBe(200);
      const [row] = await server.db.select().from(interviews).where(eq(interviews.id, id));
      // Konto → "Benachrichtigungen" of the participant shows their switch only with it.
      const mine = MyMailResponse.parse((await get(server, MINE, invitee.cookie)).json());
      expect(mine.interviewConsent).toBe(row?.mailNotifications);
      expect(row?.mailNotifications).toBe(stored);
    },
  );
});
