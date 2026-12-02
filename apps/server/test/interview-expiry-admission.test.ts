import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, test, vi } from "vitest";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { createInvitation, invitationGrantSource, listInvitations } from "../src/ai/invitations.ts";
import { InterviewSessionStore } from "../src/ai/session-store.ts";
import { emptySessionContent } from "../src/ai/session-types.ts";
import {
  aiInterviewUsage,
  aiSettings,
  interviewSessions,
  interviews,
  interviewTurns,
  users,
} from "../src/db/schema.ts";
import { useTestDatabases } from "./helpers.ts";

const database = useTestDatabases();
const START = new Date("2026-11-08T12:00:00Z");
const DAY = 86400000;
async function setup(status: "active" | "paused" | "confirmed" = "active") {
  const { db } = await database();
  let now = START;
  const userId = randomUUID();
  await db
    .insert(users)
    .values({ id: userId, provider: "oidc", subject: userId, lastLoginAt: START });
  const policy = { ...defaultAiSettings(), enabled: true };
  await db.insert(aiSettings).values({ id: 1, settings: policy });
  const clock = () => now;
  const input = {
    userId,
    department: "vertrieb",
    invitedBy: userId,
    keyConfigured: true,
    now: clock,
    resumeExisting: false,
  };
  const first = await createInvitation(db, input);
  const store = new InterviewSessionStore({ db, keyConfigured: true, now: clock });
  const id = first.row.id;
  await store.begin(id, userId, "5", "a".repeat(40));
  const writer = (await store.acquire(id, userId, { takeover: false })).writer;
  if (!writer) throw new Error("Writer missing");
  const turn = await store.claimTurn(id, userId, writer, {
    requestId: randomUUID(),
    inputHash: "1".repeat(64),
    revision: 0,
  });
  if (!turn.fence) throw new Error("Turn missing");
  const content = {
    ...emptySessionContent(),
    operations: [
      {
        op: "writeDepartmentText" as const,
        path: "departments/vertrieb/notes.c4v",
        mode: "create" as const,
        text: 'department vertrieb { role helper "Original raw text" }',
      },
    ],
    providerHistory: [{ private: "PRIVATE_PROVIDER_HISTORY" }],
    transcript: [
      {
        id: randomUUID(),
        role: "user" as const,
        text: "Original participant text",
        createdAt: START.toISOString(),
        complete: true,
      },
    ],
  };
  await store.publishTurn(turn.fence, content);
  if (status === "paused") await store.pause(id, userId, writer);
  if (status === "confirmed")
    await db.update(interviews).set({ status }).where(eq(interviews.id, id));
  await db
    .insert(aiInterviewUsage)
    .values({ interviewId: id, consumedTokens: 123, reservedTokens: 45 });
  const [before] = await db
    .select()
    .from(interviewSessions)
    .where(eq(interviewSessions.interviewId, id));
  if (!before) throw new Error("Session missing");
  return {
    db,
    id,
    userId,
    clock,
    input,
    store,
    content,
    before,
    policy,
    time: (value: Date) => {
      now = value;
    },
  };
}

test.each(["active", "paused", "confirmed"] as const)(
  "expired %s intent is fenced before replacement admission, with raw content/accounting preserved",
  async (status) => {
    const s = await setup(status);
    const idleDays = status === "paused" ? 30 : 7;
    s.time(new Date(START.getTime() + (idleDays + 1) * DAY));
    expect(await invitationGrantSource(s.db, s.clock)(s.userId)).toEqual([]);
    const cancelled = vi.fn();
    const replacement = await createInvitation(s.db, { ...s.input, cancelLocal: cancelled });
    expect(replacement.created).toBe(true);
    expect(replacement.row.id).not.toBe(s.id);
    expect(replacement.row.status).toBe("invited");
    const [old] = await s.db.select().from(interviews).where(eq(interviews.id, s.id));
    expect(old).toMatchObject({
      status: "abandoned",
      expiresAt: new Date(START.getTime() + idleDays * DAY),
    });
    const [session] = await s.db
      .select()
      .from(interviewSessions)
      .where(eq(interviewSessions.interviewId, s.id));
    expect(session).toMatchObject({
      generation: s.before.generation + 1,
      activeTurnId: null,
      leaseHash: null,
      leaseExpiresAt: null,
      terminalAt: new Date(START.getTime() + idleDays * DAY),
    });
    expect(session?.content).toEqual(s.content);
    expect(
      (await s.db.select().from(interviewTurns).where(eq(interviewTurns.interviewId, s.id))).every(
        (turn) => turn.status === "aborted",
      ),
    ).toBe(true);
    expect(await s.db.select().from(aiInterviewUsage)).toMatchObject([
      { interviewId: s.id, consumedTokens: 123, reservedTokens: 45 },
    ]);
    expect(cancelled).toHaveBeenCalledExactlyOnceWith(s.id);
  },
);

test("list applies a newly shortened absolute deadline and reports expired without pruning or releasing charges", async () => {
  const s = await setup();
  await s.db
    .update(aiSettings)
    .set({
      settings: { ...s.policy, retention: { ...s.policy.retention, activeAbsoluteExpiryDays: 1 } },
    })
    .where(eq(aiSettings.id, 1));
  s.time(new Date(START.getTime() + 2 * DAY));
  const list = await listInvitations(s.db, { limit: 1 }, s.clock, s.userId);
  expect(list.items).toHaveLength(1);
  expect(list.items[0]).toMatchObject({
    id: s.id,
    status: "expired",
    expiresAt: new Date(START.getTime() + DAY).toISOString(),
  });
  const [session] = await s.db
    .select()
    .from(interviewSessions)
    .where(eq(interviewSessions.interviewId, s.id));
  expect(session?.content).toEqual(s.content);
  expect(session?.generation).toBe(s.before.generation + 1);
  const replacement = await createInvitation(s.db, { ...s.input, resumeExisting: true });
  expect(replacement.created).toBe(true);
});

test("same-department notice excludes another person's policy-expired started session without changing their row under admission locks", async () => {
  const s = await setup();
  await s.db
    .update(aiSettings)
    .set({
      settings: { ...s.policy, retention: { ...s.policy.retention, activeInactivityDays: 1 } },
    })
    .where(eq(aiSettings.id, 1));
  s.time(new Date(START.getTime() + 2 * DAY));
  const second = randomUUID();
  await s.db
    .insert(users)
    .values({ id: second, provider: "oidc", subject: second, lastLoginAt: START });
  const result = await createInvitation(s.db, { ...s.input, userId: second });
  expect(result.otherOpenInterviews).toBe(0);
  expect((await s.db.select().from(interviews).where(eq(interviews.id, s.id)))[0]?.status).toBe(
    "active",
  );
  expect((await listInvitations(s.db, {}, s.clock, s.userId)).items[0]?.status).toBe("abandoned");
});

test("listing/admission never blindly expires a submitting recovery attempt; failed local cancellation does not undo SQL fences", async () => {
  const s = await setup();
  await s.db.update(interviews).set({ status: "submitting" }).where(eq(interviews.id, s.id));
  s.time(new Date(START.getTime() + 8 * DAY));
  expect((await listInvitations(s.db, {}, s.clock, s.userId)).items[0]?.status).toBe("submitting");
  expect(
    (await s.db.select().from(interviewSessions).where(eq(interviewSessions.interviewId, s.id)))[0]
      ?.generation,
  ).toBe(s.before.generation);
  await expect(createInvitation(s.db, s.input)).rejects.toMatchObject({ code: "conflict" });
  await s.db.update(interviews).set({ status: "active" }).where(eq(interviews.id, s.id));
  const result = await createInvitation(s.db, {
    ...s.input,
    cancelLocal: () => {
      throw new Error("local worker unavailable");
    },
  });
  expect(result.created).toBe(true);
  expect((await s.db.select().from(interviews).where(eq(interviews.id, s.id)))[0]?.status).toBe(
    "abandoned",
  );
});
