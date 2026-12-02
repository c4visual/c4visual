import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { maintainInterviewSessions } from "../src/ai/session-maintenance.ts";
import { InterviewSessionStore } from "../src/ai/session-store.ts";
import { emptySessionContent } from "../src/ai/session-types.ts";
import type { Database } from "../src/db/client.ts";
import {
  aiBudgetCalls,
  aiInterviewUsage,
  aiMonthlyUsage,
  aiSettings,
  auditEvents,
  interviewSessions,
  interviews,
  proposals,
  users,
} from "../src/db/schema.ts";
import { useTestDatabases } from "./helpers.ts";

/** The stored content of the session row: the store's `read` selects the row without it. */
async function storedContent(s: { readonly db: Database; readonly id: string }) {
  const [row] = await s.db
    .select({ content: interviewSessions.content })
    .from(interviewSessions)
    .where(eq(interviewSessions.interviewId, s.id));
  return row?.content;
}

const database = useTestDatabases();
const START = new Date("2026-11-08T12:00:00Z");
const day = (n: number) => new Date(START.getTime() + n * 86400000);
async function fixture() {
  const { db } = await database();
  let clock = START;
  const owner = randomUUID();
  const id = randomUUID();
  await db
    .insert(users)
    .values({ id: owner, provider: "fixture", subject: owner, lastLoginAt: START });
  await db
    .insert(aiSettings)
    .values({ id: 1, settings: { ...defaultAiSettings(), enabled: true } });
  await db.insert(interviews).values({
    id,
    userId: owner,
    department: "vertrieb",
    expiresAt: day(14),
    createdAt: START,
    updatedAt: START,
  });
  const store = new InterviewSessionStore({ db, keyConfigured: true, now: () => clock });
  await store.begin(id, owner, "5", "a".repeat(40));
  const content = {
    ...emptySessionContent(),
    transcript: [
      {
        id: randomUUID(),
        role: "user" as const,
        text: "Sensitive interview answer",
        complete: true,
        createdAt: START.toISOString(),
      },
    ],
    generatedBpmn: [{ path: "departments/vertrieb/p.bpmn", content: "<definitions/>" }],
    providerHistory: [{ serverOnly: "Sensitive provider blocks" }],
  };
  await db.update(interviewSessions).set({ content }).where(eq(interviewSessions.interviewId, id));
  return {
    db,
    store,
    owner,
    id,
    content,
    time: (value: Date) => {
      clock = value;
    },
  };
}

test("catch-up expiry prunes from the logical deadline while AI is off, without erasing identity/audit/accounting", async () => {
  const s = await fixture();
  await s.db.update(aiSettings).set({ settings: defaultAiSettings() }).where(eq(aiSettings.id, 1));
  await s.db
    .insert(aiInterviewUsage)
    .values({ interviewId: s.id, consumedTokens: 123, reservedTokens: 22 });
  await s.db
    .insert(aiMonthlyUsage)
    .values({ month: "2026-11", consumedTokens: 123, reservedTokens: 22 });
  await s.db.insert(aiBudgetCalls).values({
    id: randomUUID(),
    interviewId: s.id,
    month: "2026-11",
    model: "fixture-model",
    requestHash: "a".repeat(64),
    estimatedInputTokens: 10,
    maximumOutputTokens: 113,
    reservedTokens: 123,
    interviewLimit: 200000,
    monthlyLimit: 2000000,
    state: "settled",
    chargedTokens: 123,
    createdAt: START,
    expiresAt: day(1),
  });
  await s.db
    .insert(auditEvents)
    .values({ type: "interview-invite", actorId: s.owner, details: { interviewId: s.id } });
  s.time(day(100));
  expect(await maintainInterviewSessions(s.db, s.store)).toBe(1);
  const [identity] = await s.db.select().from(interviews).where(eq(interviews.id, s.id));
  const [session] = await s.db
    .select()
    .from(interviewSessions)
    .where(eq(interviewSessions.interviewId, s.id));
  expect(identity?.status).toBe("abandoned");
  expect(session?.terminalAt).toEqual(day(7));
  expect(session?.content).toEqual(emptySessionContent());
  expect(session?.contentPrunedAt).toEqual(day(100));
  expect((await s.db.select().from(aiInterviewUsage))[0]).toMatchObject({
    consumedTokens: 123,
    reservedTokens: 22,
  });
  expect((await s.db.select().from(aiMonthlyUsage))[0]).toMatchObject({
    consumedTokens: 123,
    reservedTokens: 22,
  });
  expect(await s.db.select().from(aiBudgetCalls)).toHaveLength(1);
  expect(await s.db.select().from(auditEvents)).toHaveLength(1);
  expect(await maintainInterviewSessions(s.db, s.store)).toBe(0);
});

test("cancelled cleanup occurs at its configured boundary, and never at a later sweep's invented end time", async () => {
  const s = await fixture();
  await s.db
    .update(interviews)
    .set({ status: "cancelled", updatedAt: day(2) })
    .where(eq(interviews.id, s.id));
  await s.db
    .update(interviewSessions)
    .set({ terminalAt: day(2) })
    .where(eq(interviewSessions.interviewId, s.id));
  s.time(new Date(day(32).getTime() - 1));
  expect(await s.store.maintain(s.id, s.owner)).toBe(false);
  expect(await storedContent(s)).toEqual(s.content);
  s.time(day(32));
  expect(await s.store.maintain(s.id, s.owner)).toBe(true);
});

test.each(["merged", "declined", "withdrawn"] as const)(
  "submitted contents wait for actual %s proposal closure plus ninety days",
  async (status) => {
    const s = await fixture();
    const [proposal] = await s.db
      .insert(proposals)
      .values({
        title: "Interview proposal",
        ref: "proposal/1",
        targetRef: "main",
        baseCommit: "a".repeat(40),
        headCommit: "b".repeat(40),
        origin: "interview",
        originRef: s.id,
        createdBy: s.owner,
        createdAt: START,
        updatedAt: START,
      })
      .returning();
    if (!proposal) throw new Error("No proposal");
    await s.db.update(interviews).set({ status: "submitted" }).where(eq(interviews.id, s.id));
    await s.db
      .update(interviewSessions)
      .set({ proposalNumber: proposal.number })
      .where(eq(interviewSessions.interviewId, s.id));
    s.time(day(100));
    expect(await s.store.maintain(s.id, s.owner)).toBe(false); // Submission age is not closure age.
    await s.db
      .update(proposals)
      .set({ status, ...(status === "merged" ? { mergedAt: day(30) } : { closedAt: day(30) }) })
      .where(eq(proposals.number, proposal.number));
    expect(await s.store.maintain(s.id, s.owner)).toBe(false);
    s.time(day(120));
    expect(await s.store.maintain(s.id, s.owner)).toBe(true);
    expect(await storedContent(s)).toEqual(emptySessionContent());
    expect((await s.db.select().from(proposals))[0]?.status).toBe(status);
  },
);

test("missing or mismatched durable proposal association never substitutes for actual closure", async () => {
  const s = await fixture();
  const [proposal] = await s.db
    .insert(proposals)
    .values({
      title: "Another interview",
      ref: "proposal/9",
      targetRef: "main",
      baseCommit: "a".repeat(40),
      headCommit: "b".repeat(40),
      origin: "interview",
      originRef: randomUUID(),
      createdBy: s.owner,
      status: "withdrawn",
      closedAt: day(1),
    })
    .returning();
  if (!proposal) throw new Error("No proposal");
  await s.db.update(interviews).set({ status: "submitted" }).where(eq(interviews.id, s.id));
  s.time(day(200));
  expect(await s.store.maintain(s.id, s.owner)).toBe(false);
  await s.db
    .update(interviewSessions)
    .set({ proposalNumber: proposal.number })
    .where(eq(interviewSessions.interviewId, s.id));
  expect(await s.store.maintain(s.id, s.owner)).toBe(false);
  expect(await storedContent(s)).toEqual(s.content);
});
