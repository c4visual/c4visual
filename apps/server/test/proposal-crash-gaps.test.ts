// A crash between the git write and the database write: the startup reconcile fills the
// audit and timeline gaps it left. Seeded with rows and git alone (no compile), on the real audit
// table: the repair reads it to record an event only once.

import { processGitRunner } from "@c4visual/workspace";
import { and, eq } from "drizzle-orm";
import { expect, test, vi } from "vitest";
import { insertAuditEvent } from "../src/audit/store.ts";
import { appCommits, auditEvents, proposalEvents, proposals } from "../src/db/schema.ts";
import { archiveRefOf } from "../src/proposals/proposal-service.ts";
import { insertEvent, insertProposal } from "../src/proposals/store.ts";
import { refsOf, useSeededRepository, writeCommits } from "./git-seed.ts";
import { type TestServer, userWith, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true });

const EINKAUF_FILE = "departments/einkauf/einkauf.c4v";
const EINKAUF = (name: string) => `department einkauf "${name}" {\n}\n`;
const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  [EINKAUF_FILE]: EINKAUF("Einkauf"),
};
const AUTHOR = { name: "Vera Vertrieb", email: "vera@example.invalid" };

const seeded = useSeededRepository([{ ref: "main", parent: null, files: BASE, author: AUTHOR }]);

interface Fixture {
  readonly server: TestServer;
  readonly main: string;
  readonly userId: string;
}

async function setup(): Promise<Fixture> {
  const { repoPath, workspace } = await seeded().copy();
  // Keep the production default audit port readable: the helper's sign-in filter is a custom
  // port, whose recovery lookup is intentionally absent unless explicitly supplied.
  const server = await startServer({
    config: { repoPath },
    deps: { workspace },
    signInAudit: true,
  });
  // Ready first: the startup reconcile would repair the rows seeded below.
  await server.app.ready();
  const userId = await userWith(server, [{ role: "expert" }]);
  return { server, main: seeded().commits[0] as string, userId };
}

const row = (fixture: Fixture, number: number, head: string) => ({
  number,
  title: `#${number}`,
  targetRef: "main",
  ref: `proposal/${number}`,
  baseCommit: fixture.main,
  headCommit: head,
  origin: "editor" as const,
  createdBy: fixture.userId,
});

const mergeMessage = (number: number) =>
  `#${number}\n\nC4visual-Origin: merge\nC4visual-Proposal: ${number}\n`;

/** The audit log's ref updates of `ref`, oldest first. */
async function refUpdates(server: TestServer, ref: string) {
  return server.db
    .select({
      actor: auditEvents.actorId,
      transport: auditEvents.transport,
      origin: auditEvents.origin,
      old: auditEvents.oldCommit,
      new: auditEvents.newCommit,
      details: auditEvents.details,
    })
    .from(auditEvents)
    .where(and(eq(auditEvents.type, "ref-update"), eq(auditEvents.ref, ref)))
    .orderBy(auditEvents.id);
}

async function storedEvents(server: TestServer, number: number) {
  return server.db
    .select({ type: proposalEvents.type, actor: proposalEvents.actor, data: proposalEvents.data })
    .from(proposalEvents)
    .where(eq(proposalEvents.number, number))
    .orderBy(proposalEvents.id);
}

/** A merge of proposal `number` that reached `main` in git only: its head and the merge commit. */
async function mergedInGit(fixture: Fixture, number: number): Promise<[string, string]> {
  const files = { [EINKAUF_FILE]: EINKAUF(`Einkauf ${number}`) };
  const [head, merge] = (await writeCommits(fixture.server.repoPath, [
    { ref: `proposal/${number}`, parent: fixture.main, files, author: AUTHOR },
    {
      ref: "main",
      parent: fixture.main,
      merge: 0,
      files,
      author: AUTHOR,
      message: mergeMessage(number),
    },
  ])) as [string, string];
  return [head, merge];
}

test("starting with an empty replacement repository preserves the original proposal and its timeline", async () => {
  const fixture = await setup();
  const { server, main, userId } = fixture;
  const [head] = await writeCommits(server.repoPath, [
    { ref: "proposal/1", parent: main, files: { [EINKAUF_FILE]: EINKAUF("Neu") }, author: AUTHOR },
  ]);
  if (!head) throw new Error("Missing proposal commit");
  await insertProposal(server.db, row(fixture, 1, head));
  await insertEvent(server.db, { number: 1, type: "created", actor: userId, data: {} });
  const before = await server.db.select().from(proposals);
  const events = await storedEvents(server, 1);
  const refs = await refsOf(server.repoPath);
  await server.app.close();

  const replacement = await startServer({ database: server });
  await expect(replacement.app.ready().then(() => undefined)).rejects.toThrow(
    /restore the matching/i,
  );
  expect(await server.db.select().from(proposals)).toEqual(before);
  expect(await storedEvents(server, 1)).toEqual(events);
  await replacement.app.close();

  const restored = await startServer({ database: server, config: { repoPath: server.repoPath } });
  await restored.app.ready();
  expect(await refsOf(server.repoPath)).toEqual(refs);
  expect(await server.db.select().from(proposals)).toEqual(before);
  expect(await storedEvents(server, 1)).toEqual(events);
});

test("app-written commits also identify a database with workspace history before its first proposal", async () => {
  const { server, main } = await setup();
  await server.db.insert(appCommits).values({ commit: main, planned: false });
  await server.app.close();
  const replacement = await startServer({ database: server });
  await expect(replacement.app.ready().then(() => undefined)).rejects.toThrow(
    /restore the matching/i,
  );
});

test("a merge that stopped right after the target moved: the reconcile records main's ref update as the merger's, and the app commit, once", async () => {
  const fixture = await setup();
  const { server, main, userId } = fixture;
  // The process died after the ref transaction and before the audit and `app_commits` writes:
  // the merge commit is on main, the intent does not name it yet, the branch is still there.
  const [head, merge] = await mergedInGit(fixture, 10);
  await insertProposal(server.db, row(fixture, 10, head));
  await insertEvent(server.db, { number: 10, type: "created", actor: userId, data: {} });
  await insertEvent(server.db, {
    number: 10,
    type: "close_intent",
    actor: userId,
    data: { status: "merged", tokenId: null, transport: "rest" },
  });
  expect(await refUpdates(server, "main")).toEqual([]);

  expect(await server.app.proposals.reconcile()).toEqual({
    deleted: [],
    closed: [{ number: 10, status: "merged", reconciled: false }],
  });

  // Who moved main, over which transport, from where to where, for which proposal and paths.
  expect(await refUpdates(server, "main")).toEqual([
    {
      actor: userId,
      transport: "rest",
      origin: "merge",
      old: main,
      new: merge,
      details: { paths: [EINKAUF_FILE], pathCount: 1, proposal: 10 },
    },
  ]);
  // Then the branch deletion, as before.
  expect(await refUpdates(server, "proposal/10")).toMatchObject([
    { actor: userId, origin: "merge", old: head, new: null },
  ]);
  expect(await server.db.select().from(appCommits)).toEqual([{ commit: merge, planned: false }]);
  const [closed] = await server.db.select().from(proposals).where(eq(proposals.number, 10));
  expect(closed).toMatchObject({ status: "merged", mergeCommit: merge, headCommit: head });
  expect((await refsOf(server.repoPath)).get(archiveRefOf(10))).toBe(head);

  // Nothing is recorded a second time.
  expect(await server.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
  expect(await refUpdates(server, "main")).toHaveLength(1);
});

test("a merge whose ref update the audit log holds is not recorded again; an intent that names nobody records the server", async () => {
  const fixture = await setup();
  const { server, main, userId } = fixture;
  // Proposal 20 crashed after its audit event (before the archive ref); proposal 21's intent
  // names no actor.
  const [head20, merge20] = await mergedInGit(fixture, 20);
  const files21 = { "catalog/organization.c4v": 'company muster "Muster AG" {\n}\n' };
  const [head21, merge21] = (await writeCommits(server.repoPath, [
    { ref: "proposal/21", parent: main, files: files21, author: AUTHOR },
    {
      ref: "main",
      parent: merge20,
      merge: 0,
      files: files21,
      author: AUTHOR,
      message: mergeMessage(21),
    },
  ])) as [string, string];
  const actor = { userId, tokenId: null, transport: "rest" } as const;
  await insertAuditEvent(server.db, {
    type: "ref-update",
    actor,
    origin: "merge",
    ref: "main",
    old: main,
    new: merge20,
    paths: [EINKAUF_FILE],
    proposal: 20,
  });
  await insertProposal(server.db, row(fixture, 20, head20));
  await insertProposal(server.db, row(fixture, 21, head21));
  for (const number of [20, 21]) {
    await insertEvent(server.db, { number, type: "created", actor: userId, data: {} });
  }
  await insertEvent(server.db, {
    number: 20,
    type: "close_intent",
    actor: userId,
    data: { status: "merged", tokenId: null, transport: "rest", commit: merge20 },
  });
  await insertEvent(server.db, {
    number: 21,
    type: "close_intent",
    actor: null,
    data: { status: "merged" },
  });

  expect(
    (await server.app.proposals.reconcile()).closed.map((entry) => entry.number).sort(),
  ).toEqual([20, 21]);

  expect(await refUpdates(server, "main")).toEqual([
    {
      actor: userId,
      transport: "rest",
      origin: "merge",
      old: main,
      new: merge20,
      details: { paths: [EINKAUF_FILE], pathCount: 1, proposal: 20 },
    },
    {
      actor: null,
      transport: null,
      origin: "merge",
      old: merge20,
      new: merge21,
      details: { paths: ["catalog/organization.c4v"], pathCount: 1, proposal: 21 },
    },
  ]);
});

test("a create that stopped after its first commit: the reconcile finishes it (created event, head), audits the branch as the server's and leaves it open", async () => {
  const fixture = await setup();
  const { server, main, userId } = fixture;
  // The row and the branch exist, the commit landed, and the process died before the head and the
  // `created` event were stored: the proposal showed an empty history and the base as its head.
  const files = { [EINKAUF_FILE]: EINKAUF("Strategischer Einkauf") };
  const [head] = (await writeCommits(server.repoPath, [
    {
      ref: "proposal/32",
      parent: main,
      files,
      author: AUTHOR,
      message: "#32\n\nC4visual-Origin: editor\n",
    },
  ])) as [string];
  await insertProposal(server.db, row(fixture, 32, main));
  const [before] = await server.db.select().from(proposals).where(eq(proposals.number, 32));

  expect(await server.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });

  const [after] = await server.db.select().from(proposals).where(eq(proposals.number, 32));
  expect(after).toMatchObject({ status: "open", headCommit: head, baseCommit: main });
  expect(after?.updatedAt).toEqual(before?.createdAt);
  expect(await storedEvents(server, 32)).toEqual([
    { type: "created", actor: userId, data: { commit: head } },
  ]);
  expect(await refUpdates(server, "proposal/32")).toEqual([
    {
      actor: null,
      transport: null,
      origin: "editor",
      old: null,
      new: head,
      details: { paths: [EINKAUF_FILE], pathCount: 1 },
    },
  ]);
  expect((await refsOf(server.repoPath)).get("refs/heads/proposal/32")).toBe(head);
  // The proposal reads as any other: its timeline starts with its creation.
  const detail = await server.app.proposals.get(32);
  expect(detail).toMatchObject({ number: 32, status: "open", head });
  expect(detail?.events.map((event) => event.type)).toEqual(["created"]);

  // A second startup finds nothing to repair.
  expect(await server.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
  expect(await storedEvents(server, 32)).toHaveLength(1);
  expect(await refUpdates(server, "proposal/32")).toHaveLength(1);
});

test("a create whose audit event was recorded gets no second one; a branch that is not one commit on the base is left for an admin", async () => {
  const fixture = await setup();
  const { server, main, userId } = fixture;
  const [head40, , head41] = (await writeCommits(server.repoPath, [
    {
      ref: "proposal/40",
      parent: main,
      files: { [EINKAUF_FILE]: EINKAUF("Vierzig") },
      author: AUTHOR,
    },
    {
      ref: "proposal/41",
      parent: main,
      files: { [EINKAUF_FILE]: EINKAUF("Eins") },
      author: AUTHOR,
    },
    { ref: "proposal/41", parent: 1, files: { [EINKAUF_FILE]: EINKAUF("Zwei") }, author: AUTHOR },
  ])) as [string, string, string];
  // Proposal 40 crashed after the commit's audit event, before the `created` event.
  await insertAuditEvent(server.db, {
    type: "ref-update",
    actor: { userId, tokenId: null, transport: "rest" },
    origin: "editor",
    ref: "proposal/40",
    old: null,
    new: head40,
    paths: [EINKAUF_FILE],
  });
  await insertProposal(server.db, row(fixture, 40, main));
  await insertProposal(server.db, row(fixture, 41, main));
  const logsBefore = server.logs.length;

  expect(await server.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });

  expect(await storedEvents(server, 40)).toEqual([
    { type: "created", actor: userId, data: { commit: head40 } },
  ]);
  expect(await refUpdates(server, "proposal/40")).toHaveLength(1);
  // Two commits ahead: no create writes that, so nothing is guessed.
  expect(await storedEvents(server, 41)).toEqual([]);
  const [left] = await server.db.select().from(proposals).where(eq(proposals.number, 41));
  expect(left).toMatchObject({ status: "open", headCommit: main });
  expect((await refsOf(server.repoPath)).get("refs/heads/proposal/41")).toBe(head41);
  expect(await refUpdates(server, "proposal/41")).toEqual([]);
  const errors = server.logs
    .slice(logsBefore)
    .map((line) => JSON.parse(line) as { level: number; msg: string; number?: number })
    .filter((entry) => entry.level === 50);
  expect(errors).toMatchObject([
    {
      number: 41,
      msg: "reconcile: an open proposal without a created event is not one commit on its base; an admin must resolve it",
    },
  ]);
});

test("partial restore reports an orphan numeric branch even with an empty database, without adopting it", async () => {
  const { server, main } = await setup();
  await processGitRunner.run("git", server.repoPath, [
    "update-ref",
    "refs/heads/proposal/42",
    main,
    "",
  ]);
  const before = await refsOf(server.repoPath);
  expect(await server.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
  expect(server.logs.map((line) => JSON.parse(line))).toContainEqual(
    expect.objectContaining({
      msg: "reconcile: a numeric proposal branch has no database row; restore a matching backup pair or recover its content into a new scenario",
      ref: "proposal/42",
      head: main,
    }),
  );
  expect(await server.db.select().from(proposals)).toEqual([]);
  expect(await refsOf(server.repoPath)).toEqual(before);
});

test("partial restore reports a missing merged commit even with its archive present, without changing history", async () => {
  const fixture = await setup();
  const { server, main } = fixture;
  const lost = "f".repeat(40);
  await insertProposal(server.db, {
    ...row(fixture, 1, main),
    status: "merged",
    mergeCommit: lost,
  });
  await processGitRunner.run("git", server.repoPath, ["update-ref", archiveRefOf(1), main, ""]);
  const beforeRows = await server.db.select().from(proposals);
  const beforeRefs = await refsOf(server.repoPath);
  expect(await server.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
  expect(server.logs.map((line) => JSON.parse(line))).toContainEqual(
    expect.objectContaining({
      msg: "reconcile: a merged proposal's merge commit is missing from the repository; restore a matching backup pair",
      number: 1,
      mergeCommit: lost,
    }),
  );
  expect(await server.db.select().from(proposals)).toEqual(beforeRows);
  expect(await server.db.select().from(proposalEvents)).toEqual([]);
  expect(await refsOf(server.repoPath)).toEqual(beforeRefs);
});

test("orphan detection matches stored refs, not just numbers, and leaves registered branches alone", async () => {
  const fixture = await setup();
  const { server, main } = fixture;
  await insertProposal(server.db, {
    ...row(fixture, 42, main),
    ref: "proposal/recovered-42",
    status: "declined",
  });
  await processGitRunner.run("git", server.repoPath, ["update-ref", archiveRefOf(42), main, ""]);
  await processGitRunner.run("git", server.repoPath, [
    "update-ref",
    "refs/heads/proposal/42",
    main,
    "",
  ]);
  await server.app.proposals.reconcile();
  const warnings = server.logs
    .map((line) => JSON.parse(line))
    .filter((entry) => entry.msg.includes("numeric proposal branch"));
  expect(warnings.map(({ ref }) => ref)).toEqual(["proposal/42"]);

  // A real registered numeric branch with a created event is not an orphan.
  await insertProposal(server.db, row(fixture, 43, main));
  await insertEvent(server.db, {
    number: 43,
    type: "created",
    actor: fixture.userId,
    data: { commit: main },
    at: new Date(),
  });
  await processGitRunner.run("git", server.repoPath, [
    "update-ref",
    "refs/heads/proposal/43",
    main,
    "",
  ]);
  const before = server.logs.length;
  await server.app.proposals.reconcile();
  expect(
    server.logs
      .slice(before)
      .map((line) => JSON.parse(line))
      .filter((entry) => entry.msg.includes("numeric proposal branch"))
      .map(({ ref }) => ref),
  ).toEqual(["proposal/42"]);
});
