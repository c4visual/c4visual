// What a document's page says about its history does not change when old audit events are pruned (#650): over REST on real git
// repositories, with merges made with a git client, whose side nobody but the server knows.
import { sql } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";
import { pruneAuditEvents } from "../src/audit/store.ts";
import {
  auditEvents,
  documentApprovals,
  documentChangeOrigins,
  documentConfirmations,
  documentFactRows,
  pushedMerges,
} from "../src/db/schema.ts";
import { pushed } from "./document-approvals-fixtures.ts";
import {
  call,
  commit,
  DOCUMENT,
  EINKAUF,
  einkauf,
  originsAt,
  propose,
  refUrl,
  SCENARIO,
  type Started,
  scenario,
  TEXT,
  textAt,
  useStanding,
} from "./document-standing-fixtures.ts";
import { writeCommits } from "./git-seed.ts";
import { UPLOAD_TIMEOUT } from "./model-fixtures.ts";

vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const start = useStanding();

const LOCAL = { name: "Lena Lokal", email: "lena@example.com" };
const OTHER = "catalog/stoerungen.md";
const CHANGED = einkauf({ order: "system neu" });

/** Commits written with a git client; the last one is pushed onto `ref`. */
async function push(s: Started, ref: string, commits: Parameters<typeof writeCommits>[1]) {
  const old = (await s.workspace.resolve(ref)) as string;
  const written = await writeCommits(s.repoPath, commits);
  const head = written.at(-1) as string;
  await pushed(s, s.expert, ref, old, head);
  return head;
}

const headOf = async (s: Started, ref: string) => (await s.workspace.resolve(ref)) as string;

async function versionsAt(s: Started) {
  const url = `${refUrl("main")}/documents/${DOCUMENT}/versions`;
  const { status, body } = await call(s, { cookie: s.expert.cookie }, "GET", url);
  expect(status, JSON.stringify(body)).toBe(200);
  return body as { complete: boolean; versions: { commit: string }[] };
}

/** Everything the page tells about the history of the text, and what is stored about it. */
const told = async (s: Started) => ({
  versions: await versionsAt(s),
  origins: await originsAt(s),
  text: await textAt(s),
  approvals: await s.db.select().from(documentApprovals).orderBy(documentApprovals.id),
  facts: await s.db.select().from(documentFactRows).orderBy(documentFactRows.id),
  confirmations: await s.db.select().from(documentConfirmations),
});

/** As in a year: every event so far is pruned, nothing is in memory and nothing derived is kept. */
async function yearLater(s: Started) {
  await s.db.update(auditEvents).set({ at: sql`${auditEvents.at} - interval '366 days'` });
  expect(await pruneAuditEvents(s.db, 365)).toBeGreaterThan(0);
  expect(await s.db.select().from(auditEvents)).toEqual([]);
  await forgotten(s);
}

async function forgotten(s: Started) {
  await s.db.delete(documentChangeOrigins);
  s.app.documentApprovals.histories.clear();
  await s.app.documentApprovals.sweep();
}

/** `main` with a text of its own and a changed step; the commits of both. */
async function onMain(s: Started) {
  const written = await commit(s, "main", { [TEXT]: "Neu.\n" });
  const step = await commit(s, "main", { [EINKAUF]: CHANGED });
  return { written, step };
}

describe("a merge made with a git client, once its audit event is pruned", () => {
  test("a `git pull`: local commits, then `main`", async () => {
    const s = await start();
    const first = await headOf(s, "main");
    const { written, step } = await onMain(s);
    await push(s, "main", [
      { ref: null, parent: first, files: { [OTHER]: "Lokal.\n" }, author: LOCAL },
      {
        ref: "main",
        parent: 0,
        merge: step,
        files: { [TEXT]: "Neu.\n", [EINKAUF]: CHANGED },
        author: LOCAL,
      },
    ]);
    const before = await told(s);
    expect(before.versions.complete).toBe(true);
    expect(before.versions.versions.map(({ commit }) => commit)).toEqual([written, first]);
    expect(before.origins.map(({ origin }) => origin?.commit)).toEqual([step]);
    await yearLater(s);
    expect(await told(s)).toEqual(before);
  });

  test("a scenario merged into `main`", async () => {
    const s = await start();
    const first = await headOf(s, "main");
    await scenario(s);
    const theirs = await commit(s, SCENARIO, { [OTHER]: "Anders.\n" });
    const { written, step } = await onMain(s);
    const files = { [OTHER]: "Anders.\n" };
    await push(s, "main", [{ ref: "main", parent: step, merge: theirs, files, author: LOCAL }]);
    const before = await told(s);
    expect(before.versions.versions.map(({ commit }) => commit)).toEqual([written, first]);
    expect(before.origins.map(({ origin }) => origin?.commit)).toEqual([step]);
    await yearLater(s);
    expect(await told(s)).toEqual(before);
  });

  test("`main` merged into a local scenario, then pushed as `main`", async () => {
    const s = await start();
    const first = await headOf(s, "main");
    await scenario(s);
    const theirs = await commit(s, SCENARIO, { [TEXT]: "Im Szenario.\n" });
    const { written, step } = await onMain(s);
    const files = { [TEXT]: "Neu.\n", [EINKAUF]: CHANGED };
    const merged = await push(s, "main", [
      { ref: "main", parent: theirs, merge: step, files, author: LOCAL },
    ]);
    const before = await told(s);
    expect(before.versions.complete).toBe(true);
    expect(before.versions.versions.map(({ commit }) => commit)).toEqual([written, first]);
    expect(before.origins.map(({ origin }) => origin?.commit)).toEqual([step]);
    await yearLater(s);
    expect(await told(s)).toEqual(before);
    // What nobody recorded is told from the commits alone, as for an event pruned before the table was there.
    await s.db.delete(pushedMerges);
    await forgotten(s);
    const alone = await told(s);
    expect(alone.versions.complete).toBe(false);
    expect(alone.origins.map(({ origin }) => origin?.commit)).toEqual([merged]);
    expect(alone.approvals).toEqual(before.approvals);
  });
});

test("only an update that brings a merge made outside the app leaves a row, with two commits and nothing else", async () => {
  const s = await start();
  const recorded = () => s.db.select().from(pushedMerges).orderBy(pushedMerges.id);
  const first = await headOf(s, "main");
  await commit(s, "main", { [TEXT]: "Neu.\n" });
  const { merge } = await propose(s, { [EINKAUF]: CHANGED });
  const merged = await merge();
  const linear = { ref: "main", parent: merged, files: { [OTHER]: "1.\n" }, author: LOCAL };
  const old = await push(s, "main", [linear]);
  expect(await recorded()).toEqual([]);

  // A push of several commits, the merge not the last of them.
  const head = await push(s, "main", [
    { ref: null, parent: first, files: { [OTHER]: "2.\n" }, author: LOCAL },
    { ref: null, parent: 0, merge: old, files: { [OTHER]: "3.\n" }, author: LOCAL },
    { ref: "main", parent: 1, files: { [OTHER]: "4.\n" }, author: LOCAL },
  ]);
  expect(await recorded()).toEqual([{ id: expect.any(Number), head, stoodOn: old }]);

  // The same commit on a scenario: where `main` stood stays.
  await scenario(s);
  await pushed(s, s.expert, SCENARIO, first, head);
  expect(await recorded()).toHaveLength(1);

  // A proposal whose branch somebody pushed with a merge.
  const own = await propose(s, { [TEXT]: "Vorschlag.\n" });
  const branch = await headOf(s, own.ref);
  await push(s, own.ref, [
    { ref: null, parent: head, files: { [OTHER]: "5.\n" }, author: LOCAL },
    { ref: own.ref, parent: branch, merge: 0, files: { [OTHER]: "5.\n" }, author: LOCAL },
  ]);
  expect(await recorded()).toHaveLength(1);
  await s.app.models.recordCrashedMerge({
    ref: "main",
    commit: await headOf(s, own.ref),
    old: head,
    paths: [TEXT],
    proposal: own.number,
    actor: null,
  });
  expect((await recorded()).slice(1)).toEqual([
    { id: expect.any(Number), head: await headOf(s, own.ref), stoodOn: head },
  ]);
});

test("a merge nobody recorded is not taken for that of a later push to another branch", async () => {
  const s = await start();
  const first = await headOf(s, "main");
  await scenario(s);
  const mine = await commit(s, "main", { [TEXT]: "Eins.\n" });
  // `git pull` and push, before the app was there or while it crashed.
  const [, unknown] = (await writeCommits(s.repoPath, [
    { ref: null, parent: first, files: { [OTHER]: "Lokal.\n" }, author: LOCAL },
    { ref: "main", parent: 0, merge: mine, files: { [TEXT]: "Eins.\n" }, author: LOCAL },
  ])) as [string, string];
  await s.app.documentApprovals.sweepAtStart();
  const rows = () =>
    s.db
      .select({ head: pushedMerges.head, stoodOn: pushedMerges.stoodOn })
      .from(pushedMerges)
      .orderBy(pushedMerges.id);
  expect(await rows()).toEqual([{ head: unknown, stoodOn: null }]);
  const next = await commit(s, "main", { [TEXT]: "Zwei.\n" });
  await push(s, SCENARIO, [
    { ref: SCENARIO, parent: first, merge: next, files: { [TEXT]: "Zwei.\n" }, author: LOCAL },
  ]);
  s.app.documentApprovals.histories.clear();
  const { versions, complete } = await versionsAt(s);
  expect(versions.map(({ commit }) => commit)).toEqual([next, mine, first]);
  expect(complete).toBe(true);
  // Known now: the next start adds nothing.
  const before = await rows();
  await s.app.documentApprovals.sweepAtStart();
  expect(await rows()).toEqual(before);
});
