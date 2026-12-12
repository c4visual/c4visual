import { randomUUID } from "node:crypto";
import { DrizzleQueryError, eq, sql } from "drizzle-orm";
import { expect, test, vi } from "vitest";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { freezeInterviewIntent } from "../src/ai/interview-confirmation.ts";
import { draftIntentHash } from "../src/ai/interview-draft-plan.ts";
import {
  INTERVIEW_LEASE_MS,
  InterviewSessionStore,
  type SessionWriter,
  TURN_RELEASE_ATTEMPTS,
} from "../src/ai/session-store.ts";
import { emptySessionContent, type InterviewSessionContent } from "../src/ai/session-types.ts";
import type { Database } from "../src/db/client.ts";
import { aiSettings, interviewSessions, interviews, sessions, users } from "../src/db/schema.ts";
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
const BASE = "a".repeat(40);
const NEXT = "b".repeat(40);
const INPUT = "1".repeat(64);
const DAY = 86_400_000;
async function setup() {
  const { db } = await database();
  let now = START;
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
    expiresAt: new Date(START.getTime() + 14 * 86400000),
  });
  const cancelLocal = vi.fn();
  const log = { error: vi.fn() };
  const makeStore = () =>
    new InterviewSessionStore({ db, now: () => now, keyConfigured: true, cancelLocal, log });
  const store = makeStore();
  const begin = () => store.begin(id, owner, "7", BASE);
  const acquire = async () => {
    const result = await store.acquire(id, owner, { takeover: false });
    expect(result.writable).toBe(true);
    expect(result.writer).not.toBeNull();
    return result.writer as SessionWriter;
  };
  return {
    db,
    id,
    owner,
    store,
    makeStore,
    begin,
    acquire,
    cancelLocal,
    log,
    time: (value: Date) => {
      now = value;
    },
  };
}

test("first begin persists canonical identity, consent and original base; retry never resets first start", async () => {
  const s = await setup();
  await expect(s.store.begin(s.id, s.owner, "old", BASE)).rejects.toMatchObject({
    details: { reason: "notice_changed" },
  });
  expect((await s.store.read(s.id, s.owner)).session).toBeNull();
  const started = await s.begin();
  expect(started.interview).toMatchObject({
    id: s.id,
    status: "active",
    expiresAt: new Date("2026-11-15T12:00:00Z"),
  });
  expect(started.session).toMatchObject({
    interviewId: s.id,
    firstStartedAt: START,
    noticeAcceptedAt: START,
    noticeVersion: "7",
    originalBaseCommit: BASE,
    acceptedBaseCommit: BASE,
    revision: 0,
    generation: 0,
  });
  s.time(new Date("2026-11-09T12:00:00Z"));
  const retried = await s.store.begin(s.id, s.owner, "7", NEXT);
  expect(retried).toEqual(started);
  await expect(s.store.read(s.id, randomUUID())).rejects.toMatchObject({ code: "not_found" });
});

test("a session that accepted an older notice gets no turn until it accepts version 6; content and first start stay (ADR-0017 2026-11-16)", async () => {
  const s = await setup();
  await s.begin();
  const content = {
    ...emptySessionContent(),
    transcript: [
      {
        id: randomUUID(),
        role: "user" as const,
        text: "Vor dem neuen Hinweis",
        createdAt: START.toISOString(),
        complete: true,
      },
    ],
  };
  await s.db
    .update(interviewSessions)
    .set({ noticeVersion: "2", content })
    .where(eq(interviewSessions.interviewId, s.id));
  const writer = await s.acquire();
  const input = { requestId: randomUUID(), inputHash: INPUT, revision: 0 };
  await expect(s.store.claimTurn(s.id, s.owner, writer, input)).rejects.toMatchObject({
    details: { reason: "notice_changed" },
  });
  await expect(s.store.begin(s.id, s.owner, "2", NEXT)).rejects.toMatchObject({
    details: { reason: "notice_changed" },
  });
  const later = new Date(START.getTime() + INTERVIEW_LEASE_MS / 2);
  s.time(later);
  const accepted = await s.store.begin(s.id, s.owner, "7", NEXT);
  expect(accepted.interview.status).toBe("active");
  expect(accepted.session).toMatchObject({
    noticeVersion: "7",
    noticeAcceptedAt: later,
    firstStartedAt: START,
    originalBaseCommit: BASE,
    acceptedBaseCommit: BASE,
  });
  expect(await storedContent(s)).toEqual(content);
  // Accepting the notice is not a takeover: the same writer claims the turn.
  expect((await s.store.claimTurn(s.id, s.owner, writer, input)).launch).toBe(true);
});

test("another process sees one hashed writer; second tab is read-only and explicit takeover fences the first", async () => {
  const s = await setup();
  await s.begin();
  const writer = await s.acquire();
  const other = s.makeStore();
  expect(await other.acquire(s.id, s.owner, { takeover: false })).toMatchObject({
    writable: false,
    writer: null,
  });
  const persisted = (await other.read(s.id, s.owner)).session;
  expect(persisted?.leaseHash).toMatch(/^[a-f0-9]{64}$/);
  expect(persisted?.leaseHash).not.toBe(writer.token);
  const takeover = await other.acquire(s.id, s.owner, { takeover: true });
  expect(takeover.writer?.generation).toBe(writer.generation + 1);
  await expect(s.store.heartbeat(s.id, s.owner, writer)).rejects.toMatchObject({
    details: { reason: "writer_lost" },
  });
  expect(s.cancelLocal).toHaveBeenCalledWith(s.id, "writer");
});

test("heartbeat extends only the write lease, never participant activity, first start or retention", async () => {
  const s = await setup();
  await s.begin();
  const writer = await s.acquire();
  const before = await s.store.read(s.id, s.owner);
  s.time(new Date(START.getTime() + INTERVIEW_LEASE_MS / 2));
  const beat = await s.store.heartbeat(s.id, s.owner, writer);
  expect(beat.leaseExpiresAt).toEqual(new Date(START.getTime() + INTERVIEW_LEASE_MS * 1.5));
  const after = await s.store.read(s.id, s.owner);
  expect(after.interview.expiresAt).toEqual(before.interview.expiresAt);
  expect(after.session?.firstStartedAt).toEqual(before.session?.firstStartedAt);
  expect(after.session?.lastParticipantActivityAt).toEqual(
    before.session?.lastParticipantActivityAt,
  );
});

/** A session with one accepted operation and its prepared confirmation, under a live login. */
async function prepared(s: Awaited<ReturnType<typeof setup>>) {
  await s.begin();
  await s.db
    .update(interviewSessions)
    .set({
      content: {
        ...emptySessionContent(),
        operations: [
          {
            op: "writeDepartmentText" as const,
            path: "departments/vertrieb/notes.c4v",
            mode: "create" as const,
            text: "department vertrieb {}",
          },
        ],
        planHash: "e".repeat(64),
        draft: { preview: {}, processes: [], processSummaries: [] } as unknown as NonNullable<
          InterviewSessionContent["draft"]
        >,
      },
    })
    .where(eq(interviewSessions.interviewId, s.id));
  const login = "c".repeat(64);
  await s.db
    .insert(sessions)
    .values({ tokenHash: login, userId: s.owner, expiresAt: new Date(START.getTime() + DAY) });
  const writer = await s.acquire();
  const review = await s.store.readForReview(s.id, s.owner, writer, login);
  const confirmation = await s.store.prepareConfirmation(
    s.id,
    s.owner,
    writer,
    {
      revision: review.session.revision,
      originalBaseCommit: review.session.originalBaseCommit,
      intentHash: draftIntentHash(freezeInterviewIntent(review.session.content)),
      baseCommit: BASE,
      content: review.session.content,
    },
    login,
  );
  return { writer, login, confirmation };
}

test("a lapsed lease of the same writer renews and keeps the prepared confirmation (#394)", async () => {
  const s = await setup();
  const { writer, login, confirmation } = await prepared(s);
  await s.db
    .update(interviewSessions)
    .set({ needsReconfirmation: true })
    .where(eq(interviewSessions.interviewId, s.id));
  s.cancelLocal.mockClear();
  // The tab slept: no heartbeat for two lease periods, and no other tab took over.
  const woke = new Date(START.getTime() + 2 * INTERVIEW_LEASE_MS);
  s.time(woke);
  expect(await s.store.heartbeat(s.id, s.owner, writer)).toEqual({
    leaseExpiresAt: new Date(woke.getTime() + INTERVIEW_LEASE_MS),
  });
  const renewed = (await s.store.read(s.id, s.owner)).session;
  expect(renewed).toMatchObject({
    generation: writer.generation,
    confirmation,
    needsReconfirmation: true,
  });
  // „Fortsetzen“ (or the review's acquisition) with the same writer renews it as well.
  const later = new Date(woke.getTime() + 2 * INTERVIEW_LEASE_MS);
  s.time(later);
  expect(await s.store.acquire(s.id, s.owner, { takeover: false, writer }, login)).toEqual({
    writable: true,
    writer,
    leaseExpiresAt: new Date(later.getTime() + INTERVIEW_LEASE_MS),
  });
  expect((await s.store.read(s.id, s.owner)).session).toMatchObject({
    generation: writer.generation,
    confirmation,
    needsReconfirmation: true,
  });
  expect(s.cancelLocal).not.toHaveBeenCalled();
});

test("after a lapsed lease another tab still takes over, and the old writer is refused (#394)", async () => {
  const s = await setup();
  const { writer } = await prepared(s);
  s.time(new Date(START.getTime() + 2 * INTERVIEW_LEASE_MS));
  const other = s.makeStore();
  // A lapsed lease is no other tab's: the second tab gets the writer without an explicit takeover.
  const taken = await other.acquire(s.id, s.owner, { takeover: false });
  expect(taken).toMatchObject({ writable: true, writer: { generation: writer.generation + 1 } });
  expect((await other.read(s.id, s.owner)).session).toMatchObject({
    confirmation: null,
    needsReconfirmation: false,
  });
  await expect(s.store.heartbeat(s.id, s.owner, writer)).rejects.toMatchObject({
    code: "conflict",
    details: { reason: "writer_lost" },
  });
  // The old tab presenting its writer gets no write access while the new lease lives.
  expect(await s.store.acquire(s.id, s.owner, { takeover: false, writer })).toMatchObject({
    writable: false,
    writer: null,
  });
  // A pause replaces the writer too: its old token never renews afterwards.
  if (!taken.writer) throw new Error("Missing new writer");
  await other.pause(s.id, s.owner, taken.writer);
  await expect(other.heartbeat(s.id, s.owner, taken.writer)).rejects.toMatchObject({
    details: { reason: "writer_lost" },
  });
});

test("renewing a lapsed lease never revives the turn the lapse ended (#394)", async () => {
  const s = await setup();
  await s.begin();
  const writer = await s.acquire();
  const requestId = randomUUID();
  const turn = await s.store.claimTurn(s.id, s.owner, writer, {
    requestId,
    inputHash: INPUT,
    revision: 0,
  });
  if (!turn.fence) throw new Error("Missing turn");
  s.cancelLocal.mockClear();
  s.time(new Date(START.getTime() + 2 * INTERVIEW_LEASE_MS));
  await s.store.heartbeat(s.id, s.owner, writer);
  expect(s.cancelLocal).toHaveBeenCalledExactlyOnceWith(s.id, "writer");
  expect((await s.store.read(s.id, s.owner)).session).toMatchObject({
    generation: writer.generation,
    activeTurnId: null,
  });
  await expect(s.store.publishTurn(turn.fence, emptySessionContent())).rejects.toMatchObject({
    code: "conflict",
  });
  expect(await s.store.finishTurn(turn.fence, "complete")).toBe(false);
  expect(
    await s.store.claimTurn(s.id, s.owner, writer, { requestId, inputHash: INPUT, revision: 0 }),
  ).toMatchObject({ launch: false, turn: { status: "aborted" } });
  // A heartbeat within the lease leaves a running turn alone, and the writer answers again.
  const fresh = await s.store.claimTurn(s.id, s.owner, writer, {
    requestId: randomUUID(),
    inputHash: INPUT,
    revision: 0,
  });
  if (!fresh.fence) throw new Error("Missing fresh turn");
  await s.store.heartbeat(s.id, s.owner, writer);
  expect((await s.store.read(s.id, s.owner)).session?.activeTurnId).toBe(fresh.fence.turnId);
  expect(await s.store.finishTurn(fresh.fence, "complete")).toBe(true);
});

test("durable turn requests launch once; changed retry input and a second active turn are refused", async () => {
  const s = await setup();
  await s.begin();
  const writer = await s.acquire();
  const input = { requestId: randomUUID(), inputHash: INPUT, revision: 0 };
  const claimed = await s.store.claimTurn(s.id, s.owner, writer, input);
  expect(claimed.launch).toBe(true);
  expect(await s.makeStore().claimTurn(s.id, s.owner, writer, input)).toMatchObject({
    launch: false,
    fence: null,
  });
  await expect(
    s.store.claimTurn(s.id, s.owner, writer, { ...input, inputHash: "2".repeat(64) }),
  ).rejects.toMatchObject({ details: { reason: "request_changed" } });
  await expect(
    s.store.claimTurn(s.id, s.owner, writer, { ...input, requestId: randomUUID() }),
  ).rejects.toMatchObject({ details: { reason: "turn_running" } });
});

test("a turn retains exclusive ownership across tool publications and only its latest revision can publish", async () => {
  const s = await setup();
  await s.begin();
  const writer = await s.acquire();
  const claim = await s.store.claimTurn(s.id, s.owner, writer, {
    requestId: randomUUID(),
    inputHash: INPUT,
    revision: 0,
  });
  if (!claim.fence) throw new Error("Missing turn fence");
  const content = {
    ...emptySessionContent(),
    transcript: [
      {
        id: randomUUID(),
        role: "user" as const,
        text: "Customer approval",
        createdAt: START.toISOString(),
        complete: true,
      },
    ],
  };
  const next = await s.store.publishTurn(claim.fence, content);
  expect(next.revision).toBe(1);
  expect(await storedContent(s)).toEqual(content);
  await expect(s.store.publishTurn(claim.fence, emptySessionContent())).rejects.toMatchObject({
    code: "conflict",
  });
  expect(await s.store.finishTurn(claim.fence, "complete")).toBe(false);
  expect(await s.store.finishTurn(next, "complete")).toBe(true);
  expect((await s.store.read(s.id, s.owner)).session?.activeTurnId).toBeNull();
});

test("takeover and old completion cannot publish or release a new writer's turn", async () => {
  const s = await setup();
  await s.begin();
  const writer = await s.acquire();
  const old = await s.store.claimTurn(s.id, s.owner, writer, {
    requestId: randomUUID(),
    inputHash: INPUT,
    revision: 0,
  });
  if (!old.fence) throw new Error("Missing old turn");
  const taken = await s.makeStore().acquire(s.id, s.owner, { takeover: true });
  if (!taken.writer) throw new Error("Missing new writer");
  const fresh = await s.store.claimTurn(s.id, s.owner, taken.writer, {
    requestId: randomUUID(),
    inputHash: INPUT,
    revision: 0,
  });
  if (!fresh.fence) throw new Error("Missing fresh turn");
  await expect(s.store.publishTurn(old.fence, emptySessionContent())).rejects.toMatchObject({
    code: "conflict",
  });
  expect(await s.store.finishTurn(old.fence, "aborted")).toBe(false);
  expect((await s.store.read(s.id, s.owner)).session?.activeTurnId).toBe(fresh.fence.turnId);
});

test("a turn left claimed by a process that is gone is released at startup, not by the tab's own lease", async () => {
  const s = await setup();
  await s.begin();
  const writer = await s.acquire();
  const requestId = randomUUID();
  const orphan = await s.store.claimTurn(s.id, s.owner, writer, {
    requestId,
    inputHash: INPUT,
    revision: 0,
  });
  if (!orphan.fence) throw new Error("Missing orphaned turn");
  // The process dies here: no finishTurn. The tab keeps its lease alive for five lease periods.
  const restarted = s.makeStore();
  for (let step = 1; step <= 10; step++) {
    s.time(new Date(START.getTime() + (step * INTERVIEW_LEASE_MS) / 2));
    await restarted.heartbeat(s.id, s.owner, writer);
  }
  // Its own writer, even with takeover, only renews the lease.
  expect(await restarted.acquire(s.id, s.owner, { takeover: true, writer })).toMatchObject({
    writable: true,
    writer,
  });
  expect((await restarted.read(s.id, s.owner)).session?.activeTurnId).toBe(orphan.fence.turnId);
  await expect(
    restarted.claimTurn(s.id, s.owner, writer, {
      requestId: randomUUID(),
      inputHash: INPUT,
      revision: 0,
    }),
  ).rejects.toMatchObject({ code: "conflict", details: { reason: "turn_running" } });
  expect(
    await restarted.claimTurn(s.id, s.owner, writer, { requestId, inputHash: INPUT, revision: 0 }),
  ).toMatchObject({ launch: false, turn: { status: "claimed" } });

  const before = (await restarted.read(s.id, s.owner)).session;
  expect(await restarted.releaseOrphanedClaims()).toEqual({ turns: 1, replans: 0 });
  expect(await restarted.releaseOrphanedClaims()).toEqual({ turns: 0, replans: 0 });
  const after = (await restarted.read(s.id, s.owner)).session;
  // The turn is gone; the writer, its lease, the draft's revision and the status stay.
  expect(after).toEqual({ ...before, activeTurnId: null });
  expect((await restarted.read(s.id, s.owner)).interview.status).toBe("active");
  await restarted.heartbeat(s.id, s.owner, writer);
  // A repeat of the lost request answers as not completed; a late owner can no longer publish.
  expect(
    await restarted.claimTurn(s.id, s.owner, writer, { requestId, inputHash: INPUT, revision: 0 }),
  ).toMatchObject({ launch: false, turn: { status: "aborted", stopReason: null } });
  await expect(restarted.publishTurn(orphan.fence, emptySessionContent())).rejects.toMatchObject({
    code: "conflict",
  });
  expect(await restarted.finishTurn(orphan.fence, "complete")).toBe(false);
  // The participant answers again, and a finished turn is never touched.
  const fresh = await restarted.claimTurn(s.id, s.owner, writer, {
    requestId: randomUUID(),
    inputHash: INPUT,
    revision: 0,
  });
  if (!fresh.fence) throw new Error("Missing fresh turn");
  expect(await restarted.finishTurn(fresh.fence, "complete")).toBe(true);
  expect(await restarted.releaseOrphanedClaims()).toEqual({ turns: 0, replans: 0 });
  expect(
    await restarted.claimTurn(s.id, s.owner, writer, {
      requestId: fresh.turn.requestId,
      inputHash: INPUT,
      revision: 0,
    }),
  ).toMatchObject({ launch: false, turn: { status: "complete" } });
});

test("a replan left claimed by a process that is gone is set back at startup, and its claim id fences a late answer (#352)", async () => {
  const s = await setup();
  await s.begin();
  const writer = await s.acquire();
  const content = {
    ...emptySessionContent(),
    generatedBpmn: [{ path: "departments/vertrieb/p.bpmn", content: "<definitions/>" }],
  };
  await s.db
    .update(interviewSessions)
    .set({ content })
    .where(eq(interviewSessions.interviewId, s.id));
  await s.store.resume(s.id, s.owner, writer, NEXT);
  const orphan = await s.store.claimReplan(s.id, s.owner, writer);
  // The process dies here: no finishReplan. The tab keeps its lease alive for five lease periods.
  const restarted = s.makeStore();
  for (let step = 1; step <= 10; step++) {
    s.time(new Date(START.getTime() + (step * INTERVIEW_LEASE_MS) / 2));
    await restarted.heartbeat(s.id, s.owner, writer);
  }
  expect(await restarted.acquire(s.id, s.owner, { takeover: true, writer })).toMatchObject({
    writable: true,
    writer,
  });
  await expect(restarted.resume(s.id, s.owner, writer, NEXT)).rejects.toMatchObject({
    code: "conflict",
    details: { reason: "replan_running" },
  });
  await expect(restarted.claimReplan(s.id, s.owner, writer)).rejects.toMatchObject({
    code: "conflict",
    details: { reason: "replan_not_required" },
  });

  const before = (await restarted.read(s.id, s.owner)).session;
  expect(before).toMatchObject({ replanState: "replanning", replanClaimId: orphan.claimId });
  expect(await restarted.releaseOrphanedClaims()).toEqual({ turns: 0, replans: 1 });
  expect(await restarted.releaseOrphanedClaims()).toEqual({ turns: 0, replans: 0 });
  // The claim is gone; the writer, its lease, the accepted draft, its base and the status stay.
  expect((await restarted.read(s.id, s.owner)).session).toEqual({
    ...before,
    replanState: "replan_required",
    replanClaimId: null,
  });
  expect(await storedContent(s)).toEqual(content);
  expect((await restarted.read(s.id, s.owner)).interview.status).toBe("active");
  // A late answer of the orphaned replan writes nothing, neither now nor beside a newer claim.
  const late = () =>
    restarted.finishReplan(
      s.id,
      s.owner,
      writer,
      { ...orphan, candidateMainCommit: NEXT },
      { ok: true, content: emptySessionContent() },
    );
  await expect(late()).rejects.toMatchObject({ details: { reason: "replan_changed" } });
  await restarted.resume(s.id, s.owner, writer, NEXT);
  const fresh = await restarted.claimReplan(s.id, s.owner, writer);
  expect(fresh).toMatchObject({ revision: orphan.revision });
  expect(fresh.claimId).not.toBe(orphan.claimId);
  await expect(late()).rejects.toMatchObject({ details: { reason: "replan_changed" } });
  expect(await storedContent(s)).toEqual(content);
  expect(
    await restarted.finishReplan(
      s.id,
      s.owner,
      writer,
      { ...fresh, candidateMainCommit: NEXT },
      { ok: true, content },
    ),
  ).toBe(true);
  expect((await restarted.read(s.id, s.owner)).session).toMatchObject({
    replanState: "ready",
    replanClaimId: null,
    acceptedBaseCommit: NEXT,
    revision: 1,
  });
  expect(await restarted.releaseOrphanedClaims()).toEqual({ turns: 0, replans: 0 });
});

test("the end of a turn tries its release a fixed number of times when the storage fails, and no refusal twice (#352)", async () => {
  const s = await setup();
  await s.begin();
  const writer = await s.acquire();
  const claim = async () => {
    const turn = await s.store.claimTurn(s.id, s.owner, writer, {
      requestId: randomUUID(),
      inputHash: INPUT,
      revision: 0,
    });
    if (!turn.fence) throw new Error("Missing turn");
    return turn.fence;
  };
  const sqlFailure = () =>
    new DrizzleQueryError("select 1", [], new Error("connection terminated unexpectedly"));
  const active = async () => (await s.store.read(s.id, s.owner)).session?.activeTurnId;

  // One transient failure: the second attempt releases the turn.
  const first = await claim();
  const transactions = vi.spyOn(s.db, "transaction");
  transactions.mockRejectedValueOnce(sqlFailure());
  expect(await s.store.releaseTurn(first, "complete")).toBe(true);
  expect(transactions).toHaveBeenCalledTimes(2);
  expect(s.log.error.mock.calls).toEqual([
    [{ dependency: "interview_storage", interviewId: s.id }, "Interview SQL operation failed"],
  ]);
  expect(await active()).toBeNull();

  // A failure that is no query error (no connection) is tried again as well.
  const second = await claim();
  transactions.mockClear();
  transactions.mockRejectedValueOnce(new Error("no connection"));
  expect(await s.store.releaseTurn(second, "failed", "draft_unavailable")).toBe(true);
  expect(transactions).toHaveBeenCalledTimes(2);

  // A storage that stays down: exactly the fixed number of attempts, then the last error.
  const third = await claim();
  transactions.mockClear();
  transactions.mockRejectedValue(sqlFailure());
  await expect(s.store.releaseTurn(third, "complete")).rejects.toMatchObject({
    code: "service_unavailable",
    details: { dependency: "interview_storage" },
  });
  expect(transactions).toHaveBeenCalledTimes(TURN_RELEASE_ATTEMPTS);
  transactions.mockRestore();
  expect(await active()).toBe(third.turnId);

  // Neither a release that no longer applies nor a refusal is tried again.
  const counted = vi.spyOn(s.db, "transaction");
  expect(await s.store.releaseTurn({ ...third, token: "wrong-token" }, "complete")).toBe(false);
  expect(counted).toHaveBeenCalledTimes(1);
  counted.mockClear();
  await expect(
    s.store.releaseTurn({ ...third, userId: randomUUID() }, "complete"),
  ).rejects.toMatchObject({ code: "not_found" });
  expect(counted).toHaveBeenCalledTimes(1);
  counted.mockRestore();
  expect(await active()).toBe(third.turnId);
  expect(await s.store.releaseTurn(third, "complete")).toBe(true);
  expect(await active()).toBeNull();
});

test("pause invalidates outstanding work, uses the paused idle policy and preserves immutable first start", async () => {
  const s = await setup();
  await s.begin();
  const writer = await s.acquire();
  await s.store.pause(s.id, s.owner, writer);
  const paused = await s.makeStore().read(s.id, s.owner);
  expect(paused.interview.status).toBe("paused");
  expect(paused.interview.expiresAt).toEqual(new Date("2026-12-08T12:00:00Z"));
  expect(paused.session?.firstStartedAt).toEqual(START);
  expect(paused.session?.leaseHash).toBeNull();
  const resumed = await s.store.resume(s.id, s.owner, await s.acquire(), BASE);
  expect(resumed.interview.status).toBe("active");
  expect(resumed.session?.firstStartedAt).toEqual(START);
  expect(resumed.interview.expiresAt).toEqual(new Date("2026-11-15T12:00:00Z"));
});

// With AI off, the review writer never resumes: a review action is how a paused interview
// becomes active again, so it must establish activity and the active deadline as resume does.
test.each(["prepare", "reopen", "refuse"] as const)(
  "a review action (%s) that leaves a paused interview counts the active deadline from the return",
  async (action) => {
    const s = await setup();
    await s.begin();
    const draft = { preview: {}, processes: [], processSummaries: [] };
    await s.db
      .update(interviewSessions)
      .set({
        content: {
          ...emptySessionContent(),
          operations: [
            {
              op: "writeDepartmentText" as const,
              path: "departments/vertrieb/notes.c4v",
              mode: "create" as const,
              text: "department vertrieb {}",
            },
          ],
          planHash: "e".repeat(64),
          draft: draft as unknown as NonNullable<InterviewSessionContent["draft"]>,
        },
      })
      .where(eq(interviewSessions.interviewId, s.id));
    await s.store.pause(s.id, s.owner, await s.acquire());
    const returned = new Date(START.getTime() + 10 * DAY);
    s.time(returned);
    const login = "c".repeat(64);
    await s.db
      .insert(sessions)
      .values({ tokenHash: login, userId: s.owner, expiresAt: new Date(returned.getTime() + DAY) });
    const writer = (await s.store.acquire(s.id, s.owner, { takeover: false }, login))
      .writer as SessionWriter;
    if (action === "reopen") await s.store.reopen(s.id, s.owner, writer, 0, login);
    else if (action === "refuse")
      await s.store.refuseConfirmation(s.id, s.owner, writer, 0, BASE, [], login);
    else {
      const review = await s.store.readForReview(s.id, s.owner, writer, login);
      await s.store.prepareConfirmation(
        s.id,
        s.owner,
        writer,
        {
          revision: review.session.revision,
          originalBaseCommit: review.session.originalBaseCommit,
          intentHash: draftIntentHash(freezeInterviewIntent(review.session.content)),
          baseCommit: BASE,
          content: review.session.content,
        },
        login,
      );
    }
    s.time(new Date(returned.getTime() + DAY));
    const after = await s.store.read(s.id, s.owner);
    expect(after.interview).toMatchObject({
      status: "active",
      expiresAt: new Date(returned.getTime() + 7 * DAY),
    });
    expect(after.session).toMatchObject({
      firstStartedAt: START,
      lastParticipantActivityAt: returned,
      deadlineKind: "idle",
    });
  },
);

test("live lowered retention expires before the sweeper; refusal still commits the logical deadline fence", async () => {
  const s = await setup();
  await s.begin();
  const writer = await s.acquire();
  const turn = await s.store.claimTurn(s.id, s.owner, writer, {
    requestId: randomUUID(),
    inputHash: INPUT,
    revision: 0,
  });
  if (!turn.fence) throw new Error("Missing turn");
  await s.db
    .update(aiSettings)
    .set({
      settings: {
        ...defaultAiSettings(),
        enabled: true,
        retention: { ...defaultAiSettings().retention, activeInactivityDays: 1 },
      },
    })
    .where(eq(aiSettings.id, 1));
  s.time(new Date("2026-11-09T12:00:00Z"));
  await expect(s.store.publishTurn(turn.fence, emptySessionContent())).rejects.toMatchObject({
    code: "conflict",
  });
  const ended = await s.makeStore().read(s.id, s.owner);
  expect(ended.interview.status).toBe("abandoned");
  expect(ended.session?.terminalAt).toEqual(new Date("2026-11-09T12:00:00Z"));
  expect(ended.session?.generation).toBe(writer.generation + 1);
  expect(ended.session?.activeTurnId).toBeNull();
});

test("disabled AI refuses new turns and late publications while retaining persisted content", async () => {
  const s = await setup();
  await s.begin();
  const writer = await s.acquire();
  const turn = await s.store.claimTurn(s.id, s.owner, writer, {
    requestId: randomUUID(),
    inputHash: INPUT,
    revision: 0,
  });
  if (!turn.fence) throw new Error("Missing turn");
  await s.db.update(aiSettings).set({ settings: defaultAiSettings() }).where(eq(aiSettings.id, 1));
  await expect(s.store.publishTurn(turn.fence, emptySessionContent())).rejects.toMatchObject({
    code: "service_unavailable",
  });
  expect((await s.store.read(s.id, s.owner)).session?.revision).toBe(0);
  expect(await s.store.finishTurn(turn.fence, "aborted")).toBe(true);
});

test("moved main blocks nonempty intent without losing raw fallback, XML, accepted content or base", async () => {
  const s = await setup();
  await s.begin();
  const writer = await s.acquire();
  const content = {
    ...emptySessionContent(),
    operations: [
      {
        op: "writeDepartmentText" as const,
        path: "departments/vertrieb/interview.c4v",
        mode: "create" as const,
        text: "Raw unresolved interview detail",
      },
    ],
    generatedBpmn: [{ path: "departments/vertrieb/process.bpmn", content: "<definitions/>" }],
  };
  await s.db
    .update(interviewSessions)
    .set({ content, revision: 4 })
    .where(eq(interviewSessions.interviewId, s.id));
  await s.db.update(interviews).set({ status: "confirmed" }).where(eq(interviews.id, s.id));
  const stale = await s.makeStore().resume(s.id, s.owner, writer, NEXT);
  expect(stale.interview.status).toBe("active");
  expect(stale.session).toMatchObject({
    replanState: "replan_required",
    acceptedBaseCommit: BASE,
    originalBaseCommit: BASE,
    candidateMainCommit: NEXT,
    content,
    revision: 4,
    needsReconfirmation: true,
  });
  await expect(
    s.store.claimTurn(s.id, s.owner, writer, {
      requestId: randomUUID(),
      inputHash: INPUT,
      revision: 4,
    }),
  ).rejects.toMatchObject({ details: { reason: "not_ready" } });
});

test("empty draft resume accepts one pinned main without fabricating nonempty replay success", async () => {
  const s = await setup();
  await s.begin();
  const writer = await s.acquire();
  const resumed = await s.store.resume(s.id, s.owner, writer, NEXT);
  expect(resumed.session).toMatchObject({
    originalBaseCommit: BASE,
    acceptedBaseCommit: NEXT,
    candidateMainCommit: NEXT,
    revision: 1,
    replanState: "ready",
  });
});

test("late replan cannot overwrite a takeover; a refusal preserves old accepted content and exposes indexed issues", async () => {
  const s = await setup();
  await s.begin();
  const writer = await s.acquire();
  const content = {
    ...emptySessionContent(),
    generatedBpmn: [{ path: "departments/vertrieb/p.bpmn", content: "<definitions/>" }],
  };
  await s.db
    .update(interviewSessions)
    .set({ content })
    .where(eq(interviewSessions.interviewId, s.id));
  await s.store.resume(s.id, s.owner, writer, NEXT);
  const claim = await s.store.claimReplan(s.id, s.owner, writer);
  const taken = await s.makeStore().acquire(s.id, s.owner, { takeover: true });
  await expect(
    s.store.finishReplan(
      s.id,
      s.owner,
      writer,
      { ...claim, candidateMainCommit: NEXT },
      { ok: true, content: emptySessionContent() },
    ),
  ).rejects.toMatchObject({ code: "conflict" });
  if (!taken.writer) throw new Error("Missing new writer");
  const retry = await s.store.claimReplan(s.id, s.owner, taken.writer);
  const issues = [{ kind: "planner" as const, operationIndex: 0, reason: "missing_reference" }];
  expect(
    await s.store.finishReplan(
      s.id,
      s.owner,
      taken.writer,
      { ...retry, candidateMainCommit: NEXT },
      { ok: false, issues },
    ),
  ).toBe(false);
  expect((await s.store.read(s.id, s.owner)).session).toMatchObject({
    replanState: "refused",
    replanIssues: issues,
    acceptedBaseCommit: BASE,
    revision: 0,
  });
  expect(await storedContent(s)).toEqual(content);
});

test("wrong-token completion cannot release a live turn even with current IDs and revision", async () => {
  const s = await setup();
  await s.begin();
  const writer = await s.acquire();
  const turn = await s.store.claimTurn(s.id, s.owner, writer, {
    requestId: randomUUID(),
    inputHash: INPUT,
    revision: 0,
  });
  if (!turn.fence) throw new Error("Missing turn");
  expect(await s.store.finishTurn({ ...turn.fence, token: "wrong-token" }, "complete")).toBe(false);
  expect((await s.store.read(s.id, s.owner)).session?.activeTurnId).toBe(turn.fence.turnId);
});

test("best-effort local cancellation failure never hides a durably acquired plaintext writer token", async () => {
  const s = await setup();
  await s.begin();
  s.cancelLocal.mockImplementationOnce(() => {
    throw new Error("fictional local worker cancellation failure");
  });
  const result = await s.store.acquire(s.id, s.owner, { takeover: false });
  expect(result.writable).toBe(true);
  if (!result.writer) throw new Error("Committed writer capability was lost");
  await expect(s.store.heartbeat(s.id, s.owner, result.writer)).resolves.toHaveProperty(
    "leaseExpiresAt",
  );
});

test("a real failed transcript write cannot escape with SQL parameters into the general request logger", async () => {
  const s = await setup();
  await s.begin();
  const writer = await s.acquire();
  const turn = await s.store.claimTurn(s.id, s.owner, writer, {
    requestId: randomUUID(),
    inputHash: INPUT,
    revision: 0,
  });
  if (!turn.fence) throw new Error("Missing turn");
  const privateMarker = "PRIVATE_DATABASE_LOG_PROBE";
  await s.db.execute(
    sql`alter table interview_sessions add constraint session_fixture_refuse_publish check (content->>'planHash' is null)`,
  );
  try {
    const error = await s.store
      .publishTurn(turn.fence, {
        ...emptySessionContent(),
        planHash: "blocked",
        transcript: [
          {
            id: randomUUID(),
            role: "user",
            text: privateMarker,
            createdAt: START.toISOString(),
            complete: true,
          },
        ],
        providerHistory: [{ providerText: privateMarker }],
      })
      .then(
        () => undefined,
        (failure: unknown) => failure,
      );
    expect(error).toMatchObject({
      code: "service_unavailable",
      details: { dependency: "interview_storage" },
    });
    expect(String(error)).not.toContain(privateMarker);
    expect(JSON.stringify(s.log.error.mock.calls)).not.toContain(privateMarker);
    expect(s.log.error).toHaveBeenCalled();
    const snapshot = await s.store.read(s.id, s.owner);
    expect(snapshot.session?.revision).toBe(0);
    expect(await storedContent(s)).toEqual(emptySessionContent());
  } finally {
    await s.db.execute(
      sql`alter table interview_sessions drop constraint session_fixture_refuse_publish`,
    );
  }
});

test("cleanup SQL failure rolls back expiry and never reports a committed generation or emits raw storage errors", async () => {
  const s = await setup();
  await s.begin();
  s.time(new Date(START.getTime() + 38 * 86400000));
  await s.db.execute(
    sql`alter table interview_sessions add constraint session_fixture_refuse_prune check (content_pruned_at is null)`,
  );
  try {
    const error = await s.store.maintain(s.id, s.owner).then(
      () => undefined,
      (failure: unknown) => failure,
    );
    expect(error).toMatchObject({
      code: "service_unavailable",
      details: { dependency: "interview_storage" },
    });
    expect(s.cancelLocal).not.toHaveBeenCalled();
    const [identity] = await s.db.select().from(interviews).where(eq(interviews.id, s.id));
    const [session] = await s.db
      .select()
      .from(interviewSessions)
      .where(eq(interviewSessions.interviewId, s.id));
    expect(identity?.status).toBe("active");
    expect(session).toMatchObject({ generation: 0, terminalAt: null, contentPrunedAt: null });
  } finally {
    await s.db.execute(
      sql`alter table interview_sessions drop constraint session_fixture_refuse_prune`,
    );
  }
});

// The checks around a turn's worker waits and a preview's checks are fence probes (one
// plain read without content), and the reads whose callers never use the content leave it out.
async function claimed(s: Awaited<ReturnType<typeof setup>>) {
  await s.begin();
  const writer = await s.acquire();
  const turn = await s.store.claimTurn(s.id, s.owner, writer, {
    requestId: randomUUID(),
    inputHash: INPUT,
    revision: 0,
  });
  if (!turn.fence) throw new Error("Missing turn");
  return { writer, fence: turn.fence };
}

test("a turn's fence probe refuses as readTurn does, without content, a transaction or a materialized expiry", async () => {
  const s = await setup();
  const { fence } = await claimed(s);
  const transactions = vi.spyOn(s.db, "transaction");
  const probe = await s.store.probeTurn(fence);
  expect(transactions).not.toHaveBeenCalled();
  transactions.mockRestore();
  expect(probe.interview).toMatchObject({ id: s.id, department: "vertrieb", status: "active" });
  expect(probe.session).toMatchObject({ revision: 0, activeTurnId: fence.turnId });
  expect(probe.session).not.toHaveProperty("content");
  await expect(s.store.probeTurn({ ...fence, userId: randomUUID() })).rejects.toMatchObject({
    code: "not_found",
  });
  await expect(s.store.probeTurn({ ...fence, token: "wrong-token" })).rejects.toMatchObject({
    details: { reason: "writer_lost" },
  });
  // A newer publication of the same turn moves its revision: the old fence is stale.
  const next = await s.store.publishTurn(fence, emptySessionContent());
  await expect(s.store.probeTurn(fence)).rejects.toMatchObject({
    details: { reason: "turn_changed" },
  });
  expect((await s.store.probeTurn(next)).session?.revision).toBe(1);
  await s.db.update(aiSettings).set({ settings: defaultAiSettings() }).where(eq(aiSettings.id, 1));
  await expect(s.store.probeTurn(next)).rejects.toMatchObject({ code: "service_unavailable" });
  await s.db
    .update(aiSettings)
    .set({
      settings: {
        ...defaultAiSettings(),
        enabled: true,
        retention: { ...defaultAiSettings().retention, activeInactivityDays: 1 },
      },
    })
    .where(eq(aiSettings.id, 1));
  s.time(new Date("2026-11-09T12:00:00Z"));
  await expect(s.store.probeTurn(next)).rejects.toMatchObject({
    details: { reason: "not_active" },
  });
  // The probe materialized nothing; the next locked access does, and fences the turn.
  const [identity] = await s.db.select().from(interviews).where(eq(interviews.id, s.id));
  expect(identity?.status).toBe("active");
  expect(s.cancelLocal).not.toHaveBeenCalledWith(s.id, "session");
  await expect(s.store.readTurn(next)).rejects.toMatchObject({ code: "conflict" });
  expect((await s.store.read(s.id, s.owner)).interview.status).toBe("abandoned");
  expect(s.cancelLocal).toHaveBeenCalledWith(s.id, "session");
});

test("a takeover makes the old writer's turn probe refuse while the new writer's turn passes", async () => {
  const s = await setup();
  const { fence } = await claimed(s);
  const taken = await s.makeStore().acquire(s.id, s.owner, { takeover: true });
  if (!taken.writer) throw new Error("Missing new writer");
  await expect(s.store.probeTurn(fence)).rejects.toMatchObject({
    details: { reason: "writer_lost" },
  });
  const fresh = await s.store.claimTurn(s.id, s.owner, taken.writer, {
    requestId: randomUUID(),
    inputHash: INPUT,
    revision: 0,
  });
  if (!fresh.fence) throw new Error("Missing fresh turn");
  expect((await s.store.probeTurn(fresh.fence)).session?.activeTurnId).toBe(fresh.fence.turnId);
});

test("the participant probe sees readForParticipant's visibility without content or materialized expiry", async () => {
  const s = await setup();
  expect((await s.store.probeForParticipant(s.id, s.owner)).session).toBeNull();
  await s.begin();
  const probe = await s.store.probeForParticipant(s.id, s.owner);
  expect(probe.session).toMatchObject({ revision: 0, acceptedBaseCommit: BASE });
  expect(probe.session).not.toHaveProperty("content");
  await expect(s.store.probeForParticipant(s.id, randomUUID())).rejects.toMatchObject({
    code: "not_found",
  });
  s.time(new Date(START.getTime() + 8 * 86400000));
  expect((await s.store.probeForParticipant(s.id, s.owner)).session).toBeNull();
  const [identity] = await s.db.select().from(interviews).where(eq(interviews.id, s.id));
  expect(identity?.status).toBe("active");
  expect((await s.store.readForParticipant(s.id, s.owner)).session).toBeNull();
  expect((await s.store.read(s.id, s.owner)).interview.status).toBe("abandoned");
});

test("the stream's disclosure read locks the exact login and returns its locked policy without content", async () => {
  const s = await setup();
  await s.begin();
  const login = "c".repeat(64);
  await s.db
    .insert(sessions)
    .values({ tokenHash: login, userId: s.owner, expiresAt: new Date(START.getTime() + 86400000) });
  const read = await s.store.readForDisclosure(s.id, s.owner, login);
  expect(read.policy.enabled).toBe(true);
  expect(read.session).toMatchObject({ revision: 0 });
  expect(read.session).not.toHaveProperty("content");
  await s.db.update(aiSettings).set({ settings: defaultAiSettings() }).where(eq(aiSettings.id, 1));
  expect((await s.store.readForDisclosure(s.id, s.owner, login)).policy.enabled).toBe(false);
  await expect(s.store.readForDisclosure(s.id, s.owner, "d".repeat(64))).rejects.toMatchObject({
    code: "forbidden",
  });
  await s.db.delete(sessions).where(eq(sessions.tokenHash, login));
  await expect(s.store.readForDisclosure(s.id, s.owner, login)).rejects.toMatchObject({
    code: "forbidden",
  });
});

// The review's checks around the confirmation and submit worker waits are fence probes
// that compare the intent's digest PostgreSQL computes, instead of loading the content.
test("the review probe refuses as readForReview does and compares the intent's digest without content or a transaction", async () => {
  const s = await setup();
  await s.begin();
  const writer = await s.acquire();
  const login = "c".repeat(64);
  await s.db
    .insert(sessions)
    .values({ tokenHash: login, userId: s.owner, expiresAt: new Date(START.getTime() + 86400000) });
  const read = await s.store.readForReview(s.id, s.owner, writer, login);
  expect(read.intentDigest).toMatch(/^[0-9a-f]{64}$/);
  const transactions = vi.spyOn(s.db, "transaction");
  const probe = await s.store.probeReview(s.id, s.owner, writer, login);
  expect(transactions).not.toHaveBeenCalled();
  transactions.mockRestore();
  expect(probe.intentDigest).toBe(read.intentDigest);
  expect(probe.session).toMatchObject({ revision: 0, acceptedBaseCommit: BASE });
  expect(probe.session).not.toHaveProperty("content");
  const content = async () => {
    const [row] = await s.db
      .select({ content: interviewSessions.content })
      .from(interviewSessions)
      .where(eq(interviewSessions.interviewId, s.id));
    if (!row) throw new Error("Missing session");
    return row.content;
  };
  const write = async (next: Awaited<ReturnType<typeof content>>) => {
    await s.db
      .update(interviewSessions)
      .set({ content: next })
      .where(eq(interviewSessions.interviewId, s.id));
  };
  const digest = async () => (await s.store.probeReview(s.id, s.owner, writer, login)).intentDigest;
  // The transcript and the provider history are not the intent: the digest stays.
  const before = await content();
  await write({
    ...before,
    transcript: [
      { id: "m1", role: "user", text: "More", createdAt: START.toISOString(), complete: true },
    ],
    providerHistory: [{ role: "user", content: "More of the conversation" }],
  });
  expect(await digest()).toBe(read.intentDigest);
  // Every field of the intent moves it, and the locked read agrees with the probe.
  for (const changed of [
    { planHash: "f".repeat(64) },
    { openPoints: [{ kind: "replan", reason: "changed" }] },
    { generatedBpmn: [{ path: "departments/vertrieb/a.bpmn", content: "<definitions/>" }] },
  ]) {
    await write({ ...before, ...changed } as typeof before);
    const moved = await digest();
    expect(moved).not.toBe(read.intentDigest);
    expect((await s.store.readForReview(s.id, s.owner, writer, login)).intentDigest).toBe(moved);
  }
  await write(before);
  expect(await digest()).toBe(read.intentDigest);
  await expect(s.store.probeReview(s.id, randomUUID(), writer, login)).rejects.toMatchObject({
    code: "not_found",
  });
  await expect(
    s.store.probeReview(s.id, s.owner, { ...writer, token: "wrong-token" }, login),
  ).rejects.toMatchObject({ details: { reason: "writer_lost" } });
  await expect(s.store.probeReview(s.id, s.owner, writer, "d".repeat(64))).rejects.toMatchObject({
    code: "forbidden",
  });
  await s.db
    .update(interviewSessions)
    .set({ replanState: "replanning" })
    .where(eq(interviewSessions.interviewId, s.id));
  await expect(s.store.probeReview(s.id, s.owner, writer, login)).rejects.toMatchObject({
    details: { reason: "replan_running" },
  });
  await s.db
    .update(interviewSessions)
    .set({ replanState: "ready", activeTurnId: randomUUID() })
    .where(eq(interviewSessions.interviewId, s.id));
  await expect(s.store.probeReview(s.id, s.owner, writer, login)).rejects.toMatchObject({
    details: { reason: "turn_running" },
  });
  // A lease that outlives the lifetime, so the lifetime is what refuses below.
  await s.db
    .update(interviewSessions)
    .set({ activeTurnId: null, leaseExpiresAt: new Date(START.getTime() + 30 * 86400000) })
    .where(eq(interviewSessions.interviewId, s.id));
  // An ended lifetime refuses; the probe materializes nothing, the next locked access does.
  await s.db
    .update(aiSettings)
    .set({
      settings: {
        ...defaultAiSettings(),
        enabled: true,
        retention: { ...defaultAiSettings().retention, activeInactivityDays: 1 },
      },
    })
    .where(eq(aiSettings.id, 1));
  await s.db
    .update(sessions)
    .set({ expiresAt: new Date(START.getTime() + 30 * 86400000) })
    .where(eq(sessions.tokenHash, login));
  s.time(new Date(START.getTime() + 2 * 86400000));
  await expect(s.store.probeReview(s.id, s.owner, writer, login)).rejects.toMatchObject({
    details: { reason: "not_active" },
  });
  const [identity] = await s.db.select().from(interviews).where(eq(interviews.id, s.id));
  expect(identity?.status).toBe("active");
  await s.db.delete(sessions).where(eq(sessions.tokenHash, login));
  s.time(START);
  await expect(s.store.probeReview(s.id, s.owner, writer, login)).rejects.toMatchObject({
    code: "forbidden",
  });
});

test("a history publication derives its content from the locked row and keeps every other field", async () => {
  const s = await setup();
  const { fence } = await claimed(s);
  const accepted = {
    ...emptySessionContent(),
    openPoints: [{ kind: "replan" as const, reason: "accepted_before" }],
  };
  const first = await s.store.publishTurn(fence, accepted);
  const transcript = [
    {
      id: randomUUID(),
      role: "user" as const,
      text: "History only",
      createdAt: START.toISOString(),
      complete: true,
    },
  ];
  const seen: unknown[] = [];
  const next = await s.store.publishTurn(first, (current) => {
    seen.push(current);
    return { ...current, transcript };
  });
  expect(seen).toEqual([accepted]);
  expect(next.revision).toBe(2);
  expect(await storedContent(s)).toEqual({
    ...accepted,
    transcript,
  });
  await expect(s.store.publishTurn(first, (current) => current)).rejects.toMatchObject({
    details: { reason: "turn_changed" },
  });
});
