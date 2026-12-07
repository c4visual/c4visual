import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { InterviewSessionStore } from "../src/ai/session-store.ts";
import {
  aiSettings,
  interviewSessions,
  interviews,
  interviewTurns,
  users,
} from "../src/db/schema.ts";
import { useTestDatabases, useTestServer } from "./helpers.ts";

const database = useTestDatabases();
const startServer = useTestServer({ warm: true });
const START = new Date("2026-11-08T12:00:00Z");
const RESTART = new Date("2026-11-08T12:00:30Z");

test("a start releases the turn a killed process left claimed and keeps the tab's writer", async () => {
  const fixture = await database();
  const { db } = fixture;
  const owner = randomUUID();
  const id = randomUUID();
  await db
    .insert(users)
    .values({ id: owner, provider: "oidc", subject: owner, lastLoginAt: START });
  await db
    .insert(aiSettings)
    .values({ id: 1, settings: { ...defaultAiSettings(), enabled: true } });
  await db.insert(interviews).values({
    id,
    userId: owner,
    department: "vertrieb",
    invitedBy: owner,
    createdAt: START,
    updatedAt: START,
    expiresAt: new Date(START.getTime() + 14 * 86_400_000),
  });
  const killed = new InterviewSessionStore({ db, now: () => START, keyConfigured: true });
  await killed.begin(id, owner, "6", "a".repeat(40));
  const { writer } = await killed.acquire(id, owner, { takeover: false });
  if (!writer) throw new Error("Missing writer");
  const turn = await killed.claimTurn(id, owner, writer, {
    requestId: randomUUID(),
    inputHash: "1".repeat(64),
    revision: 0,
  });
  if (!turn.fence) throw new Error("Missing turn fence");
  const [before] = await db
    .select()
    .from(interviewSessions)
    .where(eq(interviewSessions.interviewId, id));
  expect(before?.activeTurnId).toBe(turn.fence.turnId);

  const server = await startServer({ database: fixture, deps: { now: () => RESTART } });
  await server.app.ready();

  const [after] = await db
    .select()
    .from(interviewSessions)
    .where(eq(interviewSessions.interviewId, id));
  expect(after).toEqual({ ...before, activeTurnId: null });
  expect(await db.select().from(interviewTurns)).toMatchObject([
    { id: turn.fence.turnId, status: "aborted", stopReason: null, finishedAt: RESTART },
  ]);
  const released = server.logs.filter((line) => line.includes("Orphaned interview turns released"));
  expect(released.map((line) => JSON.parse(line).released)).toEqual([1]);
  expect(released.join("")).not.toContain(id);
});
