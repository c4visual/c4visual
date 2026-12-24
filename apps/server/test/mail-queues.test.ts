import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import {
  interviewInvitationMails,
  interviewPendingInvitations,
  interviews,
  mailOutbox,
  roleAssignments,
  userPreferences,
  users,
  valueStreamReportMails,
  valueStreamReports,
} from "../src/db/schema.ts";
import { useTestDatabases } from "./helpers.ts";
import {
  addressOf,
  COMMIT,
  DIGEST,
  type MailHarness,
  MINUTE,
  mailHarness,
} from "./mail-fixture.ts";

// What the three mail queues promise about a mail that waits (ADR-0036): the proposal digest, the
// interview invitation and the scheduled value stream report. The recipient is checked again when
// the mail goes out, and a delivery claims its rows first, so a round that ended half-way is
// repeated after two minutes, not at once. The digest's recipient rules are in
// test/mail-service.test.ts.

const harness = mailHarness(useTestDatabases());

const DAY = 24 * 60 * MINUTE;
const CLAIM = 2 * MINUTE;

/** An invitation of a known account, its mail queued: the interview's and the person's id. */
async function invited(h: MailHarness) {
  const userId = await h.person();
  const [interview] = await h.db
    .insert(interviews)
    .values({ userId, department: "vertrieb", expiresAt: new Date(h.now() + DAY) })
    .returning({ id: interviews.id });
  if (!interview) throw new Error("no interview");
  const queued = { interviewId: interview.id, departmentName: "Vertrieb" };
  expect(await h.mail.queueInvitation(queued)).toBe(true);
  return { userId, interviewId: interview.id };
}

/** An invitation of an address nobody signed in with yet, its mail queued. */
async function pending(h: MailHarness) {
  const email = "anna.berg@example.com";
  const [row] = await h.db
    .insert(interviewPendingInvitations)
    .values({ email, department: "vertrieb", expiresAt: new Date(h.now() + DAY) })
    .returning({ id: interviewPendingInvitations.id });
  if (!row) throw new Error("no pending invitation");
  expect(await h.mail.queueInvitation({ pendingId: row.id, departmentName: "Vertrieb" })).toBe(
    true,
  );
  return { email, pendingId: row.id };
}

/** „Wertstrom-Bericht verfügbar“ queued for one Expert: their id. */
async function reported(h: MailHarness): Promise<string> {
  const userId = await h.person({ role: "expert" });
  const [report] = await h.db
    .insert(valueStreamReports)
    .values({
      id: crypto.randomUUID(),
      valueStream: "valueStream:o2c",
      commit: COMMIT,
      locale: "de",
      promptVersion: "1",
      model: "test",
      score: 5,
      report: { overall: "", strengths: [], weaknesses: [], ideas: [] },
      authorKind: "schedule",
      authorId: null,
      createdAt: new Date(h.now()),
      inputTokens: 0,
      outputTokens: 0,
    })
    .returning({ id: valueStreamReports.id });
  if (!report) throw new Error("no report");
  const queued = await h.mail.queueValueStreamReport({
    reportId: report.id,
    valueStream: "valueStream:o2c",
    valueStreamName: "Order-to-Cash",
    score: 5,
    previousScore: null,
  });
  expect(queued).toBe(1);
  return userId;
}

/** „Bericht übersprungen“ queued for one admin: their id. */
async function skipped(h: MailHarness): Promise<string> {
  const userId = await h.person({ role: "admin" });
  const queued = await h.mail.queueValueStreamReportSkipped({
    valueStream: "valueStream:o2c",
    valueStreamName: "Order-to-Cash",
    reason: "month",
  });
  expect(queued).toBe(1);
  return userId;
}

const pause = (h: MailHarness, userId: string) =>
  h.db.update(users).set({ mailPaused: true }).where(eq(users.id, userId));
const dropAddress = (h: MailHarness, userId: string) =>
  h.db.update(users).set({ email: null }).where(eq(users.id, userId));

/** One round: how many mails went out in it. */
async function round(h: MailHarness): Promise<number> {
  const before = h.sent.length;
  await h.mail.tick();
  return h.sent.length - before;
}

describe("an invitation mail is checked again when it goes out", () => {
  type Change = (h: MailHarness, invitation: Awaited<ReturnType<typeof invited>>) => unknown;
  test.each<[string, number, Change]>([
    ["nothing changed", 1, () => {}],
    ["the account was paused", 0, (h, { userId }) => pause(h, userId)],
    ["the account lost its address", 0, (h, { userId }) => dropAddress(h, userId)],
    [
      "the interview started",
      0,
      (h, { interviewId }) =>
        h.db.update(interviews).set({ status: "active" }).where(eq(interviews.id, interviewId)),
    ],
    [
      "the invitation expired",
      0,
      (h, { interviewId }) =>
        h.db
          .update(interviews)
          .set({ expiresAt: new Date(h.now()) })
          .where(eq(interviews.id, interviewId)),
    ],
  ])("a known account's: %s", async (_name, mails, change) => {
    const h = await harness();
    const invitation = await invited(h);
    await change(h, invitation);
    expect(await round(h)).toBe(mails);
    // Sent or no longer wanted: the row is gone either way.
    expect(await h.db.select().from(interviewInvitationMails)).toEqual([]);
  });

  test.each([
    ["waiting", 1, 1],
    ["expired", 0, 0],
  ])("an address nobody signed in with yet: %s", async (_name, leftMs, mails) => {
    const h = await harness();
    const { email, pendingId } = await pending(h);
    await h.db
      .update(interviewPendingInvitations)
      .set({ expiresAt: new Date(h.now() + leftMs) })
      .where(eq(interviewPendingInvitations.id, pendingId));
    expect(await round(h)).toBe(mails);
    expect(h.sent.map((mail) => mail.to)).toEqual(mails === 0 ? [] : [email]);
    expect(await h.db.select().from(interviewInvitationMails)).toEqual([]);
  });
});

describe("a scheduled report's mail is checked again when it goes out", () => {
  const roleBecomes = (role: "keyuser" | "expert") => (h: MailHarness, userId: string) =>
    h.db.update(roleAssignments).set({ role }).where(eq(roleAssignments.userId, userId));
  const switchOff = (h: MailHarness, userId: string) =>
    h.db.insert(userPreferences).values({ userId, mailActivity: false });

  test.each<[string, number, typeof reported, (h: MailHarness, userId: string) => unknown]>([
    ["report available: nothing changed", 1, reported, () => {}],
    ["report available: the Expert role was lost", 0, reported, roleBecomes("keyuser")],
    ["report available: the account was paused", 0, reported, pause],
    ["report available: the account lost its address", 0, reported, dropAddress],
    ["report available: the switch was turned off", 0, reported, switchOff],
    ["report skipped: nothing changed", 1, skipped, () => {}],
    ["report skipped: an admin became an Expert", 0, skipped, roleBecomes("expert")],
    ["report skipped: the account was paused", 0, skipped, pause],
  ])("%s", async (_name, mails, queue, change) => {
    const h = await harness();
    const userId = await queue(h);
    await change(h, userId);
    expect(await round(h)).toBe(mails);
    // A sent row stays as the mark of the last mail; one that no longer qualifies is deleted.
    const rows = await h.db.select().from(valueStreamReportMails);
    expect(rows.map((row) => row.sentAt?.getTime())).toEqual(mails === 0 ? [] : [h.now()]);
  });
});

describe("a delivery claims its rows first", () => {
  /** A Rückfrage's digest, due now. */
  async function digested(h: MailHarness): Promise<void> {
    const author = await h.person({ role: "keyuser", department: "vertrieb" });
    const expert = await h.person({ role: "expert" });
    await h.comment(await h.proposal(author), expert, "Welches System führt?", true);
    await h.mail.tick();
    h.advance(DIGEST);
  }

  test.each([
    ["the proposal digest", digested, mailOutbox],
    ["an invitation", invited, interviewInvitationMails],
    ["a scheduled report", reported, valueStreamReportMails],
  ] as const)(
    "%s: a round that ended half-way is repeated after two minutes",
    async (_name, queue, table) => {
      const h = await harness();
      await queue(h);
      h.crash = true;
      expect(await round(h)).toBe(0);
      expect(h.logs.at(-1)?.message).toBe("mail round failed");
      h.crash = false;

      // Not a failed delivery: no attempt counted, the rows held for the claim's time.
      const [row] = await h.db.select().from(table);
      expect(row).toMatchObject({ attempts: 0, nextAttemptAt: new Date(h.now() + CLAIM) });
      h.advance(CLAIM - 1);
      expect(await round(h)).toBe(0);
      h.advance(1);
      expect(await round(h)).toBe(1);
      expect(await round(h)).toBe(0);
    },
  );
});

test("the recipient of a retried mail is checked again too", async () => {
  const h = await harness();
  const userId = await reported(h);
  h.fail = "421 try again later";
  expect(await round(h)).toBe(0);
  h.fail = null;
  await pause(h, userId);
  h.advance(MINUTE);
  expect(await round(h)).toBe(0);
  expect(await h.db.select().from(valueStreamReportMails)).toEqual([]);
  expect(JSON.stringify(h.logs)).not.toContain(await addressOf(h.db, userId));
});
