import type { MailKind } from "@c4visual/api-contract";
import { eq, isNull, sql } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { upsertOidcUser } from "../src/auth/oidc-users.ts";
import { endUserSessions } from "../src/auth/sessions.ts";
import { MAIL_OFF, type MailConfig, parseSmtpUrl } from "../src/config.ts";
import type { Database } from "../src/db/client.ts";
import {
  interviewSessions,
  interviewSubmissionAttempts,
  interviews,
  mailCursor,
  mailOutbox,
  mailScannedEvents,
  proposalComments,
  proposalEvents,
  proposals,
  roleAssignments,
  roleMappings,
  userPreferences,
  users,
} from "../src/db/schema.ts";
import { MAIL_DROP_AFTER_MS, MailService } from "../src/mail/mail-service.ts";
import type { MailMessage } from "../src/mail/transport.ts";
import { insertEvent, insertProposal } from "../src/proposals/store.ts";
import type { AuditEvent } from "../src/write/audit.ts";
import { useTestDatabases } from "./helpers.ts";

// MailService (ADR-0036) on PGlite with a recording transport and a clock the test moves: who
// gets a mail for which timeline event (never the one who did it, only who may open the proposal,
// only with an address, only while the switch is on, an interview's author only with consent),
// the digest (one mail per person and proposal per window), the retries and the 24-hour drop, the
// mail's language and content, and what the log and the audit carry (no address, no text).
// The events are written as `ProposalService` writes them (`insertEvent`, the same `data`).

const newDatabase = useTestDatabases();

const PASSWORD = "smtp-pass-for-mail-service-test";
const CONFIG: MailConfig = {
  smtp: parseSmtpUrl(`smtp://mailer:${PASSWORD}@mail.example.com:587`),
  from: "C4visual <c4visual@example.com>",
};
const PUBLIC_URL = "https://c4visual.example.com";
const COMMIT = "a".repeat(40);
const MINUTE = 60_000;
const DIGEST = 10 * MINUTE;

interface Harness {
  readonly db: Database;
  readonly mail: MailService;
  readonly sent: MailMessage[];
  readonly audits: AuditEvent[];
  readonly logs: { level: string; object: object; message: string }[];
  /** Moves the clock. */
  advance(ms: number): void;
  /** The clock. */
  now(): number;
  /** The transport refuses mails while set. */
  fail: string | null;
  /** Runs as the transport takes a mail, before it is recorded. */
  onSend: (() => void) | null;
  person(options?: {
    name?: string | null;
    email?: string | null;
    role?: "viewer" | "keyuser" | "expert" | "admin";
    department?: string;
  }): Promise<string>;
  proposal(author: string, values?: Partial<typeof proposals.$inferInsert>): Promise<number>;
  event(
    number: number,
    type: "created" | "commented" | "merged" | "declined" | "refreshed" | "committed" | "withdrawn",
    actor: string | null,
    data?: Record<string, unknown>,
  ): Promise<void>;
  comment(number: number, author: string, body: string, requestsChanges?: boolean): Promise<void>;
  /** One round, then the kinds queued (unsent) per recipient. */
  queued(): Promise<{ userId: string; kind: MailKind }[]>;
}

async function harness(
  options: {
    config?: MailConfig;
    locale?: "de" | "en";
    product?: string | null;
    settleMs?: number;
  } = {},
): Promise<Harness> {
  const { db } = await newDatabase();
  let now = new Date("2026-11-14T08:00:00.000Z").getTime();
  const sent: MailMessage[] = [];
  const audits: AuditEvent[] = [];
  const logs: Harness["logs"] = [];
  const log = (level: string) => (object: object, message: string) => {
    logs.push({ level, object, message });
  };
  let nextNumber = 1;
  const state = { fail: null as string | null, onSend: null as (() => void) | null };
  const mail = new MailService({
    config: options.config ?? CONFIG,
    publicUrl: PUBLIC_URL,
    product: options.product ?? null,
    db,
    log: { info: log("info"), warn: log("warn"), error: log("error") },
    recordAudit: async (event) => {
      audits.push(event);
    },
    workspaceLocale: async () => options.locale,
    transport: async (message) => {
      if (state.fail !== null) throw new Error(state.fail);
      state.onSend?.();
      sent.push(message);
    },
    now: () => new Date(now),
    settleMs: options.settleMs ?? 0,
  });
  // The first round only sets the cursor (nothing from before is mailed).
  await mail.tick();
  const harnessed: Harness = {
    db,
    mail,
    sent,
    audits,
    logs,
    advance: (ms) => {
      now += ms;
    },
    now: () => now,
    get fail() {
      return state.fail;
    },
    set fail(value) {
      state.fail = value;
    },
    get onSend() {
      return state.onSend;
    },
    set onSend(value) {
      state.onSend = value;
    },
    person: async ({ name, email, role, department } = {}) => {
      const subject = crypto.randomUUID();
      const [user] = await db
        .insert(users)
        .values({
          provider: "test",
          subject,
          displayName: name === undefined ? `Person ${subject.slice(0, 4)}` : name,
          email: email === undefined ? `${subject}@example.com` : email,
        })
        .returning({ id: users.id });
      if (!user) throw new Error("no user");
      if (role !== undefined) {
        await db
          .insert(roleAssignments)
          .values({ userId: user.id, role, department: department ?? null });
      }
      return user.id;
    },
    proposal: async (author, values = {}) => {
      const number = nextNumber++;
      await insertProposal(db, {
        number,
        title: `Vorschlag ${number}`,
        targetRef: "main",
        ref: `proposal/${number}`,
        baseCommit: COMMIT,
        headCommit: COMMIT,
        origin: "form",
        departments: ["vertrieb"],
        createdBy: author,
        ...values,
      });
      return number;
    },
    event: async (number, type, actor, data = {}) => {
      await insertEvent(db, { number, type, actor, data, at: new Date(now) });
    },
    comment: async (number, author, body, requestsChanges = false) => {
      const [row] = await db
        .insert(proposalComments)
        .values({ number, author, body, requestsChanges })
        .returning({ id: proposalComments.id });
      if (!row) throw new Error("no comment");
      await insertEvent(db, {
        number,
        type: "commented",
        actor: author,
        data: { comment: String(row.id), requestsChanges },
        at: new Date(now),
      });
    },
    queued: async () => {
      await mail.tick();
      const rows = await db
        .select({ userId: mailOutbox.userId, kind: mailOutbox.kind, sentAt: mailOutbox.sentAt })
        .from(mailOutbox)
        .orderBy(mailOutbox.id);
      return rows
        .filter((row) => row.sentAt === null)
        .map(({ userId, kind }) => ({ userId, kind }));
    },
  };
  return harnessed;
}

/** Lets the digest window pass and runs a round; answers the mails sent in it. */
async function digest(h: Harness): Promise<MailMessage[]> {
  const before = h.sent.length;
  h.advance(DIGEST);
  await h.mail.tick();
  return h.sent.slice(before);
}

/** Takes a sequence id without committing an event, as an open or rolled-back writer would. */
async function reserveEventId(db: Database, number: number): Promise<number> {
  const [row] = await db
    .select({ id: sql`nextval(pg_get_serial_sequence('proposal_events', 'id'))`.mapWith(Number) })
    .from(proposals)
    .where(eq(proposals.number, number));
  if (!row) throw new Error("no proposal");
  return row.id;
}

async function addressOf(db: Database, userId: string): Promise<string> {
  const [user] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId));
  return user?.email ?? "";
}

describe("who gets what (ADR-0036)", () => {
  test("a new proposal goes to Experts and admins, never to its author or to other roles", async () => {
    const h = await harness();
    const author = await h.person({ role: "expert" });
    const expert = await h.person({ role: "expert" });
    const admin = await h.person({ role: "admin" });
    await h.person({ role: "keyuser", department: "vertrieb" });
    await h.person({ role: "viewer" });
    await h.person();
    const number = await h.proposal(author);
    await h.event(number, "created", author, { commit: COMMIT });

    const queued = await h.queued();
    expect(queued.map((row) => row.kind)).toEqual(["review-requested", "review-requested"]);
    expect(new Set(queued.map((row) => row.userId))).toEqual(new Set([expert, admin]));

    const mails = await digest(h);
    expect(mails.map((mail) => mail.to).sort()).toEqual(
      [await addressOf(h.db, expert), await addressOf(h.db, admin)].sort(),
    );
    expect(mails[0]?.from).toBe(CONFIG.from);
  });

  test("a reviewer by an IdP group mapping is a reviewer too", async () => {
    const h = await harness();
    const author = await h.person({ role: "keyuser", department: "vertrieb" });
    const mapped = await h.person();
    await h.db
      .update(users)
      .set({ groups: ["it-architects"] })
      .where(eq(users.id, mapped));
    await h.db.insert(roleMappings).values({ idpGroup: "it-architects", role: "expert" });
    const number = await h.proposal(author);
    await h.event(number, "created", author, { commit: COMMIT });
    expect(await h.queued()).toEqual([{ userId: mapped, kind: "review-requested" }]);
  });

  test("a Rückfrage, a comment, a merge, a decline and a refresh by someone else go to the author", async () => {
    const h = await harness();
    const author = await h.person({ role: "keyuser", department: "vertrieb" });
    const expert = await h.person({ role: "expert", email: null });
    const numbers = {
      asked: await h.proposal(author),
      commented: await h.proposal(author),
      merged: await h.proposal(author),
      declined: await h.proposal(author),
      refreshed: await h.proposal(author),
    };
    await h.comment(numbers.asked, expert, "Welches System führt?", true);
    await h.comment(numbers.commented, expert, "Sieht gut aus.");
    await h.event(numbers.merged, "merged", expert, { commit: COMMIT });
    await h.event(numbers.declined, "declined", expert, { reason: "Doppelt" });
    await h.event(numbers.refreshed, "refreshed", expert, { commit: COMMIT, targetHead: COMMIT });

    expect(await h.queued()).toEqual([
      { userId: author, kind: "changes-requested" },
      { userId: author, kind: "commented" },
      { userId: author, kind: "merged" },
      { userId: author, kind: "declined" },
      { userId: author, kind: "refreshed" },
    ]);
    // One mail per proposal: five proposals, five mails, all to the author.
    const mails = await digest(h);
    expect(mails).toHaveLength(5);
    expect(new Set(mails.map((mail) => mail.to))).toEqual(new Set([await addressOf(h.db, author)]));
    // The decline's reason is not part of a mail.
    expect(JSON.stringify(mails)).not.toContain("Doppelt");
  });

  test("the author's reply goes to whoever asked the Rückfrage, not to other commenters", async () => {
    const h = await harness();
    const author = await h.person({ role: "keyuser", department: "vertrieb" });
    const asker = await h.person({ role: "expert" });
    const bystander = await h.person({ role: "expert" });
    const number = await h.proposal(author);
    await h.comment(number, asker, "Welches System führt?", true);
    await h.comment(number, bystander, "Gute Frage.");
    await digest(h);
    await h.comment(number, author, "Das ERP.");

    expect(await h.queued()).toEqual([{ userId: asker, kind: "author-replied" }]);
  });

  test("nobody gets a mail about their own action", async () => {
    const h = await harness();
    const expert = await h.person({ role: "expert" });
    const number = await h.proposal(expert);
    await h.event(number, "created", expert, { commit: COMMIT });
    await h.comment(number, expert, "Eine Notiz für mich.");
    await h.event(number, "refreshed", expert, { commit: COMMIT, targetHead: COMMIT });
    await h.event(number, "merged", expert, { commit: COMMIT });
    await h.event(number, "declined", expert, { reason: "" });

    expect(await h.queued()).toEqual([]);
    expect(await digest(h)).toEqual([]);
  });

  test("a commit, a withdrawal and the server's own events mail nobody", async () => {
    const h = await harness();
    const author = await h.person({ role: "keyuser", department: "vertrieb" });
    const expert = await h.person({ role: "expert" });
    const number = await h.proposal(author);
    await h.event(number, "committed", expert, { commit: COMMIT });
    await h.event(number, "withdrawn", author);
    expect(await h.queued()).toEqual([]);
    const [last] = await h.db
      .select({ id: sql`max(${proposalEvents.id})`.mapWith(Number) })
      .from(proposalEvents);
    const [cursor] = await h.db.select().from(mailCursor);
    expect(cursor?.lastEventId).toBe(last?.id);
    expect(await h.db.select().from(mailScannedEvents)).toEqual([]);
  });

  test("no address from sign-in, no mail", async () => {
    const h = await harness();
    const author = await h.person({ role: "keyuser", department: "vertrieb", email: null });
    const blank = await h.person({ role: "expert", email: "not an address" });
    const number = await h.proposal(author);
    await h.event(number, "created", author, { commit: COMMIT });
    await h.event(number, "merged", blank, { commit: COMMIT });
    expect(await h.queued()).toEqual([]);
  });

  test("an author who can no longer open the proposal gets no mail", async () => {
    const h = await harness();
    const author = await h.person();
    const expert = await h.person({ role: "expert" });
    const number = await h.proposal(author);
    // No role: the proposal is not theirs to read any more.
    await h.event(number, "merged", expert, { commit: COMMIT });
    expect(await h.queued()).toEqual([]);
  });

  test("a role lost during the digest window stops the mail before it is sent", async () => {
    const h = await harness();
    const author = await h.person({ role: "keyuser", department: "vertrieb" });
    const expert = await h.person({ role: "expert" });
    const number = await h.proposal(author);
    await h.event(number, "created", author, { commit: COMMIT });
    expect(await h.queued()).toEqual([{ userId: expert, kind: "review-requested" }]);

    await h.db.delete(roleAssignments).where(eq(roleAssignments.userId, expert));
    expect(await digest(h)).toEqual([]);
    expect(await h.queued()).toEqual([]);
  });

  test("a reviewer demoted during the digest window gets no review request", async () => {
    const h = await harness();
    const author = await h.person({ role: "keyuser", department: "vertrieb" });
    const demoted = await h.person({ role: "expert" });
    const expert = await h.person({ role: "expert" });
    const number = await h.proposal(author);
    await h.event(number, "created", author, { commit: COMMIT });
    expect((await h.queued()).map((row) => row.kind)).toEqual([
      "review-requested",
      "review-requested",
    ]);

    // Still a role that may open the proposal, but no reviewer any more.
    await h.db
      .update(roleAssignments)
      .set({ role: "viewer" })
      .where(eq(roleAssignments.userId, demoted));
    const mails = await digest(h);
    expect(mails.map((mail) => mail.to)).toEqual([await addressOf(h.db, expert)]);
    expect(await h.queued()).toEqual([]);
  });

  test.each(["merged", "declined", "withdrawn"] as const)(
    "a proposal %s during the digest window asks nobody for a review",
    async (status) => {
      const h = await harness();
      const author = await h.person({ role: "keyuser", department: "vertrieb" });
      await h.person({ role: "expert" });
      const number = await h.proposal(author);
      await h.event(number, "created", author, { commit: COMMIT });
      expect((await h.queued()).map((row) => row.kind)).toEqual(["review-requested"]);

      await h.db.update(proposals).set({ status }).where(eq(proposals.number, number));
      expect(await digest(h)).toEqual([]);
      expect(await h.queued()).toEqual([]);

      // Closed before the round that reads the event: nothing is queued at all.
      const closed = await h.proposal(author);
      await h.db.update(proposals).set({ status }).where(eq(proposals.number, closed));
      await h.event(closed, "created", author, { commit: COMMIT });
      expect(await h.queued()).toEqual([]);
    },
  );
});

describe("leavers (ADR-0036: ending a person's sessions pauses their mails)", () => {
  /** An Expert by an IdP group mapping only, as the groups of their last sign-in say. */
  async function mappedExpert(h: Harness) {
    const userId = await h.person();
    await h.db
      .update(users)
      .set({ groups: ["it-architects"] })
      .where(eq(users.id, userId));
    await h.db.insert(roleMappings).values({ idpGroup: "it-architects", role: "expert" });
    return userId;
  }

  test("a group-mapped Expert whose sessions an admin ended gets no mail, until they sign in again", async () => {
    const h = await harness();
    const author = await h.person({ role: "keyuser", department: "vertrieb" });
    const leaver = await mappedExpert(h);
    const first = await h.proposal(author);
    await h.event(first, "created", author, { commit: COMMIT });
    expect(await h.queued()).toEqual([{ userId: leaver, kind: "review-requested" }]);

    // The leaver step: the stored groups, and with them the mapped role, stay as they are.
    expect(await endUserSessions(h.db, leaver)).toBe(0);
    // What was queued is not sent,
    expect(await digest(h)).toEqual([]);
    expect(await h.queued()).toEqual([]);
    // and nothing new is queued: no review request, no reply to their Rückfrage.
    const second = await h.proposal(author);
    await h.event(second, "created", author, { commit: COMMIT });
    await h.comment(first, leaver, "Welches System führt?", true);
    await h.comment(first, author, "SAP.");
    expect((await h.queued()).filter((row) => row.userId === leaver)).toEqual([]);

    // A new sign-in (the IdP still lets them in: they did not leave) lifts the pause.
    const [user] = await h.db.select().from(users).where(eq(users.id, leaver));
    if (!user) throw new Error("no user");
    await upsertOidcUser(h.db, {
      issuer: user.provider,
      subject: user.subject,
      displayName: user.displayName,
      email: user.email,
      emailVerified: null,
      groups: user.groups,
      groupsOverage: false,
      idToken: "id-token",
    });
    const third = await h.proposal(author);
    await h.event(third, "created", author, { commit: COMMIT });
    expect((await h.queued()).filter((row) => row.userId === leaver)).toEqual([
      { userId: leaver, kind: "review-requested" },
    ]);
    const mails = await digest(h);
    expect(mails.map((mail) => mail.to)).toContain(await addressOf(h.db, leaver));
  });

  test("the pause holds for an author with a direct role too; other people's mails go on", async () => {
    const h = await harness();
    const author = await h.person({ role: "keyuser", department: "vertrieb" });
    const expert = await h.person({ role: "expert" });
    const number = await h.proposal(author);
    await endUserSessions(h.db, author);
    await h.comment(number, expert, "Welches System führt?", true);
    await h.event(number, "created", author, { commit: COMMIT });
    expect(await h.queued()).toEqual([{ userId: expert, kind: "review-requested" }]);
  });
});

describe("opt-out per person (Konto → Benachrichtigungen)", () => {
  test("each switch turns off its kinds only; missing means on", async () => {
    const h = await harness();
    const author = await h.person({ role: "expert" });
    const noReview = await h.person({ role: "expert" });
    const noActivity = await h.person({ role: "expert" });
    await h.db.insert(userPreferences).values([
      { userId: noReview, mailReview: false },
      { userId: noActivity, mailActivity: false },
    ]);
    // Review requests: `noReview` gets none, `noActivity` still does.
    const first = await h.proposal(author);
    await h.event(first, "created", author, { commit: COMMIT });
    expect(await h.queued()).toEqual([{ userId: noActivity, kind: "review-requested" }]);

    // Activity on their own proposals: the other way round.
    const theirs = await h.proposal(noReview);
    const other = await h.proposal(noActivity);
    await h.event(theirs, "merged", author, { commit: COMMIT });
    await h.event(other, "merged", author, { commit: COMMIT });
    expect((await h.queued()).filter((row) => row.kind === "merged")).toEqual([
      { userId: noReview, kind: "merged" },
    ]);
  });

  test("a switch turned off during the window stops the queued mail", async () => {
    const h = await harness();
    const author = await h.person({ role: "keyuser", department: "vertrieb" });
    const expert = await h.person({ role: "expert" });
    const number = await h.proposal(author);
    await h.event(number, "merged", expert, { commit: COMMIT });
    expect(await h.queued()).toHaveLength(1);
    await h.db.insert(userPreferences).values({ userId: author, mailActivity: false });
    expect(await digest(h)).toEqual([]);
  });
});

describe("interview participants", () => {
  async function interviewProposal(h: Harness, consent: boolean, role = false) {
    const participant = await h.person(
      role ? { role: "keyuser", department: "vertrieb" } : { name: "Petra Teilnehmerin" },
    );
    const [interview] = await h.db
      .insert(interviews)
      .values({
        userId: participant,
        department: "vertrieb",
        status: "submitted",
        expiresAt: new Date("2027-01-01T00:00:00Z"),
        mailNotifications: consent,
      })
      .returning({ id: interviews.id });
    if (!interview) throw new Error("no interview");
    const number = await h.proposal(participant, { origin: "interview", originRef: interview.id });
    await h.db.insert(interviewSessions).values({
      interviewId: interview.id,
      firstStartedAt: new Date("2026-11-13T08:00:00Z"),
      lastParticipantActivityAt: new Date("2026-11-13T08:00:00Z"),
      deadlineKind: "idle",
      noticeVersion: "test",
      noticeAcceptedAt: new Date("2026-11-13T08:00:00Z"),
      content: {} as never,
      proposalNumber: number,
    });
    return { participant, number, interviewId: interview.id };
  }

  test("without the consent of the data notice, an interview's author gets no mail at all", async () => {
    const h = await harness();
    const expert = await h.person({ role: "expert" });
    const { number } = await interviewProposal(h, false);
    await h.comment(number, expert, "Wer gibt frei?", true);
    await h.event(number, "merged", expert, { commit: COMMIT });
    expect(await h.queued()).toEqual([]);
  });

  test("with it, they get the Rückfrage mail only, linked to the interview's proposal page", async () => {
    const h = await harness();
    const expert = await h.person({ role: "expert" });
    const { participant, number, interviewId } = await interviewProposal(h, true);
    await h.comment(number, expert, "Wer gibt frei?", true);
    await h.comment(number, expert, "Noch eine Anmerkung.");
    await h.event(number, "merged", expert, { commit: COMMIT });

    expect(await h.queued()).toEqual([{ userId: participant, kind: "changes-requested" }]);
    const [mail] = await digest(h);
    expect(mail?.text).toContain(`${PUBLIC_URL}/interviews/${interviewId}/proposal`);
    // An account without a role has no `/account` page: its switch is in the participant shell.
    expect(mail?.text).toContain(`${PUBLIC_URL}/interviews/notifications`);
    expect(mail?.text).not.toContain("/account/notifications");
    expect(mail?.text).toContain("beim Start des Interviews");
    expect(mail?.text).not.toContain("/review/proposals/");
  });

  test("a participant with a role is linked to the review page, still only with consent", async () => {
    const h = await harness();
    const expert = await h.person({ role: "expert" });
    const withConsent = await interviewProposal(h, true, true);
    const without = await interviewProposal(h, false, true);
    await h.comment(withConsent.number, expert, "Wer gibt frei?", true);
    await h.comment(without.number, expert, "Wer gibt frei?", true);
    expect(await h.queued()).toEqual([
      { userId: withConsent.participant, kind: "changes-requested" },
    ]);
    const [mail] = await digest(h);
    expect(mail?.text).toContain(`${PUBLIC_URL}/r/main/review/proposals/${withConsent.number}`);
  });

  test("revoked proposal access stops the mail of a participant without a role", async () => {
    const h = await harness();
    const expert = await h.person({ role: "expert" });
    const { number, interviewId } = await interviewProposal(h, true);
    await h.db
      .update(interviewSessions)
      .set({ proposalAccessRevokedAt: new Date("2026-11-14T07:00:00Z") })
      .where(eq(interviewSessions.interviewId, interviewId));
    await h.comment(number, expert, "Wer gibt frei?", true);
    expect(await h.queued()).toEqual([]);
  });

  test.each(["merged", "declined"] as const)(
    "a participant without a role gets no mail about a proposal %s meanwhile: its page is closed to them",
    async (status) => {
      const h = await harness();
      const expert = await h.person({ role: "expert" });
      const { participant, number } = await interviewProposal(h, true);
      await h.comment(number, expert, "Wer gibt frei?", true);
      expect(await h.queued()).toEqual([{ userId: participant, kind: "changes-requested" }]);

      await h.db.update(proposals).set({ status }).where(eq(proposals.number, number));
      expect(await digest(h)).toEqual([]);
      expect(await h.queued()).toEqual([]);
    },
  );

  test("nor while a close of the proposal is under way", async () => {
    const h = await harness();
    const expert = await h.person({ role: "expert" });
    const { number } = await interviewProposal(h, true);
    await insertEvent(h.db, {
      number,
      type: "close_intent",
      actor: expert,
      data: { status: "merged" },
      at: new Date("2026-11-14T08:00:00.000Z"),
    });
    await h.comment(number, expert, "Wer gibt frei?", true);
    expect(await h.queued()).toEqual([]);
  });

  test("a participant with a role still gets the Rückfrage mail of a closed proposal: the review page stays open to them", async () => {
    const h = await harness();
    const expert = await h.person({ role: "expert" });
    const { participant, number } = await interviewProposal(h, true, true);
    await h.db.update(proposals).set({ status: "merged" }).where(eq(proposals.number, number));
    await h.comment(number, expert, "Wer gibt frei?", true);
    expect(await h.queued()).toEqual([{ userId: participant, kind: "changes-requested" }]);
  });

  test("the reviewers get their mail about an interview's proposal as about any other", async () => {
    const h = await harness();
    const expert = await h.person({ role: "expert" });
    const { participant, number } = await interviewProposal(h, false);
    await h.event(number, "created", participant, { commit: COMMIT });
    expect(await h.queued()).toEqual([{ userId: expert, kind: "review-requested" }]);
  });

  test("a mail about an interview's proposal waits while its own submission is pending; another proposal's goes out", async () => {
    const h = await harness();
    const expert = await h.person({ role: "expert" });
    const pending = await interviewProposal(h, false);
    const other = await interviewProposal(h, false);
    const hash = "a".repeat(64);
    const at = new Date(h.now());
    const [attempt] = await h.db
      .insert(interviewSubmissionAttempts)
      .values({
        interviewId: pending.interviewId,
        confirmationId: crypto.randomUUID(),
        revision: 0,
        generation: 0,
        confirmationHash: hash,
        baseCommit: COMMIT,
        planHash: hash,
        resultHash: hash,
        contentHash: hash,
        intent: {} as never,
        proposalNumber: pending.number,
        createdAt: at,
        updatedAt: at,
      })
      .returning({ id: interviewSubmissionAttempts.id });
    if (!attempt) throw new Error("no attempt");
    await h.event(pending.number, "created", pending.participant, { commit: COMMIT });
    await h.event(other.number, "created", other.participant, { commit: COMMIT });
    await h.mail.tick();

    // Only the other proposal's mail: the pending submission keeps its own proposal private.
    const mails = await digest(h);
    expect(mails.map((mail) => mail.subject)).toEqual([
      expect.stringContaining(`#${other.number}`),
    ]);

    await h.db
      .update(interviewSubmissionAttempts)
      .set({ state: "completed", proposalCommit: COMMIT, completedAt: at, intent: null })
      .where(eq(interviewSubmissionAttempts.id, attempt.id));
    const later = await digest(h);
    expect(later.map((mail) => [mail.to, mail.subject])).toEqual([
      [await addressOf(h.db, expert), expect.stringContaining(`#${pending.number}`)],
    ]);
  });
});

describe("reading the timeline", () => {
  test("an event that commits after a newer one was read is still mailed, once", async () => {
    const h = await harness();
    const author = await h.person({ role: "keyuser", department: "vertrieb" });
    const expert = await h.person({ role: "expert" });
    const first = await h.proposal(author);
    const second = await h.proposal(author);
    // A transaction takes its id first and commits after a later one: the later one is read.
    const id = await reserveEventId(h.db, first);
    await h.event(second, "merged", expert, { commit: COMMIT });
    expect(await h.queued()).toEqual([{ userId: author, kind: "merged" }]);
    await h.db.execute(
      sql`insert into proposal_events (id, number, type, actor, data, at) overriding system value
          values (${id}, ${first}, 'declined', ${expert}, '{}'::json, ${new Date(h.now())})`,
    );
    expect(await h.queued()).toEqual([
      { userId: author, kind: "merged" },
      { userId: author, kind: "declined" },
    ]);
    // Read once: a further round queues nothing more.
    expect(await h.queued()).toHaveLength(2);
  });

  test("an old event read beside a settling one never moves the cursor past the settling one", async () => {
    const h = await harness({ settleMs: 2_000 });
    const author = await h.person({ role: "keyuser", department: "vertrieb" });
    const expert = await h.person({ role: "expert" });
    const number = await h.proposal(author);
    // A fresh merge, still settling, then an event written with a time past the drop limit
    // (a repair of an old one): the round reads the old one only.
    await h.event(number, "merged", expert, { commit: COMMIT });
    await insertEvent(h.db, {
      number,
      type: "committed",
      actor: expert,
      data: { commit: COMMIT },
      at: new Date(h.now() - MAIL_DROP_AFTER_MS - MINUTE),
    });
    expect(await h.queued()).toEqual([]);
    h.advance(3_000);
    expect(await h.queued()).toEqual([{ userId: author, kind: "merged" }]);
  });

  test("a backdated repair stays behind a reserved id until its writer commits", async () => {
    const h = await harness();
    const author = await h.person({ role: "keyuser", department: "vertrieb" });
    const expert = await h.person({ role: "expert" });
    const number = await h.proposal(author);
    const gap = await reserveEventId(h.db, number);
    const repair = await insertEvent(h.db, {
      number,
      type: "merged",
      actor: expert,
      data: { commit: COMMIT },
      at: new Date(h.now() - MAIL_DROP_AFTER_MS - MINUTE),
    });
    expect(repair).toBe(gap + 1);
    expect(await h.queued()).toEqual([]);
    const [cursor] = await h.db.select().from(mailCursor);
    expect(cursor?.lastEventId).toBeLessThan(gap);
    await h.db.execute(
      sql`insert into proposal_events (id, number, type, actor, data, at) overriding system value
          values (${gap}, ${number}, 'declined', ${expert}, '{}'::json, ${new Date(h.now())})`,
    );
    expect(await h.queued()).toEqual([{ userId: author, kind: "declined" }]);
    expect(await h.mail.scan()).toBe(0);
    expect(await h.db.select().from(mailScannedEvents)).toEqual([]);
  });

  test("an unused id is passed only after the following event has been read for the drop window", async () => {
    const h = await harness();
    const author = await h.person({ role: "keyuser", department: "vertrieb" });
    const number = await h.proposal(author);
    const gap = await reserveEventId(h.db, number);
    await h.event(number, "withdrawn", author);
    await h.mail.scan();
    const [seen] = await h.db.select().from(mailScannedEvents);
    expect(seen).toEqual({ eventId: gap + 1, readAt: new Date(h.now()) });

    h.advance(MAIL_DROP_AFTER_MS);
    await h.mail.scan();
    const [waiting] = await h.db.select().from(mailCursor);
    expect(waiting?.lastEventId).toBe(gap - 1);
    h.advance(1);
    await h.mail.scan();
    const [finished] = await h.db.select().from(mailCursor);
    expect(finished?.lastEventId).toBe(gap + 1);
    expect(await h.db.select().from(mailScannedEvents)).toEqual([]);
  });
});

describe("digest, not a storm", () => {
  test("events of one proposal within the window become one mail, sent when the window ends", async () => {
    const h = await harness();
    const author = await h.person({ role: "keyuser", department: "vertrieb" });
    const expert = await h.person({ role: "expert", name: "Erika Expertin" });
    const number = await h.proposal(author, { title: "Vertrieb umbenennen" });
    await h.comment(number, expert, "Erste Frage", true);
    await h.mail.tick();
    h.advance(4 * MINUTE);
    await h.comment(number, expert, "Zweite Anmerkung");
    h.advance(5 * MINUTE);
    await h.mail.tick();
    // 9 minutes after the first event: nothing yet.
    expect(h.sent).toEqual([]);

    h.advance(MINUTE);
    await h.mail.tick();
    expect(h.sent).toHaveLength(1);
    const [mail] = h.sent;
    expect(mail?.subject).toBe("C4visual: Vorschlag #1 „Vertrieb umbenennen“");
    expect(mail?.text).toContain("gibt es 2 Neuigkeiten");
    expect(mail?.text).toContain("Erika Expertin hat eine Rückfrage gestellt.");
    expect(mail?.text).toContain("> Erste Frage");
    expect(mail?.text).toContain("Erika Expertin hat kommentiert.");
    expect(mail?.text).toContain("> Zweite Anmerkung");
    expect(mail?.text).toContain(`${PUBLIC_URL}/r/main/review/proposals/1`);
    expect(mail?.text).toContain(`${PUBLIC_URL}/account/notifications`);
    expect(mail?.html).toContain(`href="${PUBLIC_URL}/r/main/review/proposals/1"`);
  });

  test("at most one mail per recipient and proposal per window; other proposals are their own", async () => {
    const h = await harness();
    const author = await h.person({ role: "keyuser", department: "vertrieb" });
    const expert = await h.person({ role: "expert" });
    const first = await h.proposal(author);
    const second = await h.proposal(author);
    await h.comment(first, expert, "Eins");
    await h.comment(second, expert, "Zwei");
    expect(await digest(h)).toHaveLength(2);

    // Right after the mail: a new event waits a full window from now, not from the last event.
    h.advance(MINUTE);
    await h.comment(first, expert, "Drei");
    h.advance(9 * MINUTE);
    await h.mail.tick();
    expect(h.sent).toHaveLength(2);
    h.advance(MINUTE);
    await h.mail.tick();
    expect(h.sent).toHaveLength(3);
    expect(h.sent[2]?.text).toContain("gibt es eine Neuigkeit");
  });

  test("an event from before mail was first started is never mailed", async () => {
    const { db } = await newDatabase();
    const sent: MailMessage[] = [];
    const [author] = await db
      .insert(users)
      .values({ provider: "test", subject: "a", email: "a@example.com" })
      .returning({ id: users.id });
    const [expert] = await db
      .insert(users)
      .values({ provider: "test", subject: "e", email: "e@example.com" })
      .returning({ id: users.id });
    if (!author || !expert) throw new Error("no users");
    await db.insert(roleAssignments).values({ userId: expert.id, role: "expert" });
    await insertProposal(db, {
      number: 1,
      title: "Alt",
      targetRef: "main",
      ref: "proposal/1",
      baseCommit: COMMIT,
      headCommit: COMMIT,
      origin: "form",
      createdBy: author.id,
    });
    await insertEvent(db, { number: 1, type: "created", actor: author.id, data: {} });
    let now = Date.now() + MINUTE;
    const mail = new MailService({
      config: CONFIG,
      publicUrl: PUBLIC_URL,
      product: null,
      db,
      log: { info: () => {}, warn: () => {}, error: () => {} },
      recordAudit: async () => {},
      workspaceLocale: async () => undefined,
      transport: async (message) => {
        sent.push(message);
      },
      now: () => new Date(now),
      settleMs: 0,
    });
    await mail.tick();
    now += DIGEST;
    await mail.tick();
    expect(sent).toEqual([]);
    expect(await db.select().from(mailOutbox)).toEqual([]);
  });
});

describe("a failing SMTP server", () => {
  test("is retried with backoff, logged without the address, and the mail goes out once it works", async () => {
    const h = await harness();
    const author = await h.person({ role: "keyuser", department: "vertrieb" });
    const expert = await h.person({ role: "expert" });
    const address = await addressOf(h.db, author);
    const number = await h.proposal(author);
    await h.comment(number, expert, "Frage", true);
    h.fail = `535 authentication failed for mailer:${PASSWORD} sending to ${address}`;
    expect(await digest(h)).toEqual([]);
    expect((await h.mail.status()).state).toBe("failing");
    const status = await h.mail.status();
    expect(status.lastError?.message).toContain("535 authentication failed");
    expect(status.queued).toBe(1);

    // 30 seconds later: still inside the first backoff (1 minute), nothing is tried.
    h.fail = "must not be tried";
    h.advance(30_000);
    await h.mail.tick();
    expect((await h.mail.status()).lastError?.message).toContain("535");

    h.advance(30_000);
    await h.mail.tick();
    expect((await h.mail.status()).lastError?.message).toBe("must not be tried");
    // Second failure: the wait doubles to two minutes.
    h.fail = null;
    h.advance(MINUTE);
    await h.mail.tick();
    expect(h.sent).toEqual([]);
    h.advance(MINUTE);
    await h.mail.tick();
    expect(h.sent).toHaveLength(1);
    expect((await h.mail.status()).state).toBe("ok");
    expect((await h.mail.status()).queued).toBe(0);

    // Neither the password nor the address is in a log line or in the status.
    const readable = JSON.stringify([h.logs, status]);
    expect(readable).not.toContain(PASSWORD);
    expect(readable).not.toContain(address);
    expect(h.logs.some((entry) => entry.message === "mail delivery failed")).toBe(true);
  });

  test("a notification is dropped and logged 24 hours after it was due", async () => {
    const h = await harness();
    const author = await h.person({ role: "keyuser", department: "vertrieb" });
    const expert = await h.person({ role: "expert" });
    const number = await h.proposal(author);
    await h.event(number, "merged", expert, { commit: COMMIT });
    h.fail = "connection refused";
    expect(await digest(h)).toEqual([]);

    h.advance(MAIL_DROP_AFTER_MS - MINUTE);
    await h.mail.tick();
    expect(await h.db.select().from(mailOutbox)).toHaveLength(1);
    h.advance(2 * MINUTE);
    h.fail = null;
    await h.mail.tick();
    expect(await h.db.select().from(mailOutbox)).toEqual([]);
    expect(h.sent).toEqual([]);
    const dropped = h.logs.find((entry) => entry.message.includes("dropped after 24 hours"));
    expect(dropped?.object).toEqual({ proposal: number, userId: author, kind: "merged" });
  });

  test("one failed mail ends the round: the server is not asked once per waiting mail", async () => {
    const h = await harness();
    const author = await h.person({ role: "keyuser", department: "vertrieb" });
    const expert = await h.person({ role: "expert" });
    for (let index = 0; index < 3; index++) {
      await h.event(await h.proposal(author), "merged", expert, { commit: COMMIT });
    }
    h.fail = "421 try again later";
    await digest(h);
    expect(h.logs.filter((entry) => entry.message === "mail delivery failed")).toHaveLength(1);
  });
});

describe("stopping", () => {
  test("a stop during a round ends it after the mail being sent, not after the whole backlog", async () => {
    const h = await harness();
    const author = await h.person({ role: "keyuser", department: "vertrieb" });
    const expert = await h.person({ role: "expert" });
    for (let index = 0; index < 3; index++) {
      await h.event(await h.proposal(author), "merged", expert, { commit: COMMIT });
    }
    let stopping: Promise<void> | undefined;
    h.onSend = () => {
      // As the server shuts down while the first mail is with the SMTP server.
      stopping ??= h.mail.stop();
    };
    expect(await digest(h)).toHaveLength(1);
    await stopping;
    const waiting = await h.db.select().from(mailOutbox).where(isNull(mailOutbox.sentAt));
    expect(waiting).toHaveLength(2);
    // Stopped: no later round sends them.
    await h.mail.tick();
    expect(h.sent).toHaveLength(1);
  });
});

describe("content and language", () => {
  async function oneMail(h: Harness, prepare?: (author: string) => Promise<void>) {
    const author = await h.person({ role: "keyuser", department: "vertrieb", name: "Karl Key" });
    const expert = await h.person({ role: "expert", name: "Erika <b>Expertin</b>" });
    await prepare?.(author);
    const number = await h.proposal(author, { title: 'Titel mit <script> & "Zeichen"' });
    await h.comment(number, expert, `${"x".repeat(250)} geheimes Ende`, true);
    const [mail] = await digest(h);
    if (!mail) throw new Error("no mail");
    return mail;
  }

  test("German by default; a comment is quoted up to 200 characters; HTML is escaped", async () => {
    const mail = await oneMail(await harness());
    expect(mail.text).toContain("Guten Tag Karl Key,");
    expect(mail.text).toContain(`> ${"x".repeat(200)}…`);
    expect(mail.text).not.toContain("geheimes Ende");
    expect(mail.html).not.toContain("geheimes Ende");
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).not.toContain("<b>Expertin</b>");
    expect(mail.html).toContain("&lt;script&gt; &amp; &quot;Zeichen&quot;");
    expect(mail.text).toContain("weil es um Ihren Vorschlag in C4visual geht");
  });

  test("the workspace language when the person chose none, their own when they did", async () => {
    const english = await oneMail(await harness({ locale: "en" }));
    expect(english.subject).toContain("proposal #1");
    expect(english.text).toContain("Hello Karl Key,");
    expect(english.text).toContain("requested changes.");

    const h = await harness({ locale: "en" });
    const german = await oneMail(h, async (author) => {
      await h.db.insert(userPreferences).values({ userId: author, locale: "de" });
    });
    expect(german.text).toContain("Guten Tag Karl Key,");
  });

  test("a title redacted meanwhile reads as in the app, in the subject and the text", async () => {
    const h = await harness();
    const author = await h.person({ role: "keyuser", department: "vertrieb" });
    const expert = await h.person({ role: "expert" });
    const number = await h.proposal(author, { title: "Frau Muster kündigt" });
    await h.event(number, "declined", expert, { reason: "" });
    await h.event(number, "refreshed", expert, { commit: COMMIT, targetHead: COMMIT });
    await h.db
      .update(proposals)
      .set({ title: "[redacted]", redactedFields: ["title"] })
      .where(eq(proposals.number, number));
    const [mail] = await digest(h);
    expect(mail?.subject).toBe(`C4visual: Vorschlag #${number} (Titel geschwärzt)`);
    expect(mail?.text).toContain(
      `zum Vorschlag #${number} (Titel geschwärzt) gibt es 2 Neuigkeiten:`,
    );
    expect(JSON.stringify(mail)).not.toContain("Frau Muster");
    expect(JSON.stringify(mail)).not.toContain("[redacted]");
  });

  test("the company's name replaces C4visual; a deleted comment is not quoted", async () => {
    const h = await harness({ product: "Muster Fertigung" });
    const author = await h.person({ role: "keyuser", department: "vertrieb", name: null });
    const expert = await h.person({ role: "expert" });
    const number = await h.proposal(author);
    await h.comment(number, expert, "Bitte nicht zitieren");
    await h.db
      .update(proposalComments)
      .set({ body: "", deletedAt: new Date(), deletedBy: expert })
      .where(eq(proposalComments.number, number));
    const [mail] = await digest(h);
    expect(mail?.subject).toBe(`Muster Fertigung: Vorschlag #${number} „Vorschlag ${number}“`);
    expect(mail?.text).toContain("Guten Tag,");
    expect(mail?.text).not.toContain("Bitte nicht zitieren");
    expect(mail?.text).not.toContain(">");
  });
});

describe("audit and status", () => {
  test("a queued mail is audited by kind, proposal and recipient id, never by address or text", async () => {
    const h = await harness();
    const author = await h.person({ role: "keyuser", department: "vertrieb" });
    const expert = await h.person({ role: "expert" });
    const number = await h.proposal(author);
    await h.comment(number, expert, "Vertraulicher Kommentar", true);
    await digest(h);
    expect(h.audits).toEqual([
      {
        type: "mail-queue",
        actor: null,
        kind: "changes-requested",
        proposal: number,
        userId: author,
      },
    ]);
    const readable = JSON.stringify([h.audits, h.logs]);
    expect(readable).not.toContain(await addressOf(h.db, author));
    expect(readable).not.toContain("Vertraulicher Kommentar");
  });

  test("off without both variables: no rounds, no outbox, the status names what is missing", async () => {
    const off = await harness({ config: MAIL_OFF });
    expect(off.mail.enabled).toBe(false);
    expect(await off.mail.status()).toMatchObject({
      state: "off",
      missing: ["C4V_SMTP_URL", "C4V_MAIL_FROM"],
      host: null,
    });
    const author = await off.person({ role: "keyuser", department: "vertrieb" });
    const expert = await off.person({ role: "expert" });
    await off.event(await off.proposal(author), "merged", expert, { commit: COMMIT });
    expect(await digest(off)).toEqual([]);
    expect(await off.db.select().from(mailOutbox)).toEqual([]);
    expect(await off.db.select().from(mailCursor)).toEqual([]);

    const urlOnly = await harness({ config: { ...MAIL_OFF, smtp: CONFIG.smtp } });
    expect(await urlOnly.mail.status()).toMatchObject({
      state: "off",
      missing: ["C4V_MAIL_FROM"],
      host: "mail.example.com:587",
    });
    const fromOnly = await harness({ config: { ...MAIL_OFF, from: CONFIG.from } });
    expect((await fromOnly.mail.status()).missing).toEqual(["C4V_SMTP_URL"]);
  });

  test("the test mail goes to the caller's own address at once, in their language", async () => {
    const h = await harness({ locale: "en" });
    const admin = await h.person({ role: "admin" });
    expect(await h.mail.sendTest(admin)).toEqual({ sent: true, error: null });
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]?.to).toBe(await addressOf(h.db, admin));
    expect(h.sent[0]?.subject).toBe("C4visual: test email");
    expect(h.sent[0]?.text).toContain(`${PUBLIC_URL}/admin/mail`);
    expect((await h.mail.status()).state).toBe("ok");

    h.fail = `454 TLS not available for ${PASSWORD}`;
    const failed = await h.mail.sendTest(admin);
    expect(failed).toEqual({ sent: false, error: "454 TLS not available for ***" });
    expect((await h.mail.status()).state).toBe("failing");

    const noAddress = await h.person({ role: "admin", email: null });
    expect(await h.mail.sendTest(noAddress)).toBeNull();
  });
});
