// A close, merge, append or refresh that fails halfway leaves a state the next write or the
// startup reconcile repairs: the archive ref and the branch deletion are one ref transaction, each
// set of database records is one transaction, a write whose records failed after its branch
// moved is finished from the intent it recorded before (actor, operations, review state), a
// push never moves a half-merged proposal, and the reconcile goes on past a row it cannot repair.
// On real git and PGlite; a database failure is a trigger that refuses one event type.

import type { FileChanges } from "@c4visual/api-contract";
import { type GitRunner, processGitRunner } from "@c4visual/workspace";
import { and, eq, sql } from "drizzle-orm";
import { expect, test, vi } from "vitest";
import { loadAuthContext } from "../src/auth/grants.ts";
import { type Principal, principalFromAuth } from "../src/auth/permissions.ts";
import type { Role } from "../src/auth/roles.ts";
import {
  appCommits,
  auditEvents,
  proposalEvents,
  proposals,
  proposalWriteIntents,
} from "../src/db/schema.ts";
import { ApiProblem } from "../src/errors.ts";
import { archiveRefOf } from "../src/proposals/proposal-service.ts";
import { insertEvent, insertProposal, insertWriteIntent } from "../src/proposals/store.ts";
import { refsOf, seedProposals, useSeededRepository, writeCommits } from "./git-seed.ts";
import { type TestServer, userWith, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const VERTRIEB_FILE = "departments/vertrieb/vertrieb.c4v";
const VERTRIEB = (name: string) => `department vertrieb "${name}" {\n  uses erp\n}\n`;
const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
  [VERTRIEB_FILE]: VERTRIEB("Vertrieb"),
};
const AUTHOR = { name: "Vera Vertrieb", email: "vera@example.invalid" };

const seeded = useSeededRepository([{ ref: "main", parent: null, files: BASE, author: AUTHOR }], {
  answerRepeats: true,
});

interface Fixture {
  readonly server: TestServer;
  readonly main: string;
  person(grants: ReadonlyArray<{ role: Role; department?: string }>): Promise<Principal>;
  /** Proposal `number` by `createdBy` on `main`, as a create leaves it; its head. */
  seed(number: number, createdBy: string, name?: string): Promise<string>;
}

async function setup(options: { runner?: GitRunner } = {}): Promise<Fixture> {
  const { repoPath, workspace } = await seeded().copy(
    options.runner ? { runner: options.runner } : {},
  );
  // The production audit port (`signInAudit`: the helper's filter is a port of its own, which the
  // repairs cannot read): they ask it whether a ref update is recorded, and record it only once.
  const server = await startServer({
    config: { repoPath },
    deps: { workspace },
    signInAudit: true,
  });
  // Ready first: the startup reconcile would repair the rows seeded below.
  await server.app.ready();
  const [main] = seeded().commits as [string];
  return {
    server,
    main,
    person: async (grants) =>
      principalFromAuth(
        await loadAuthContext(server.db, await userWith(server, grants), "session"),
        "rest",
      ),
    seed: async (number, createdBy, name = `Vertrieb ${number}`) => {
      const [head] = await seedProposals(server, [
        {
          number,
          createdBy,
          base: main,
          author: AUTHOR,
          files: { [VERTRIEB_FILE]: VERTRIEB(name) },
        },
      ]);
      return head as string;
    },
  };
}

function upsert(files: Record<string, string>): FileChanges {
  return {
    upsert: Object.entries(files).map(([path, content]) => ({ path, content })),
    delete: [],
  };
}

/** Lets the database refuse every new event of `type` until `allow` is called. */
async function refuseEvents(server: TestServer, type: string): Promise<() => Promise<void>> {
  await server.db.execute(
    sql.raw(`create or replace function c4v_test_refuse_event() returns trigger
      language plpgsql as $$ begin
        if new.type = '${type}' then raise exception 'event refused'; end if;
        return new;
      end $$`),
  );
  await server.db.execute(
    sql.raw(`create trigger c4v_test_refuse_event before insert on proposal_events
      for each row execute function c4v_test_refuse_event()`),
  );
  return async () => {
    await server.db.execute(
      sql.raw("drop trigger if exists c4v_test_refuse_event on proposal_events"),
    );
  };
}

async function storedEvents(server: TestServer, number: number) {
  return server.db
    .select({ type: proposalEvents.type, actor: proposalEvents.actor, data: proposalEvents.data })
    .from(proposalEvents)
    .where(eq(proposalEvents.number, number))
    .orderBy(proposalEvents.id);
}

async function rowOf(server: TestServer, number: number) {
  const [row] = await server.db.select().from(proposals).where(eq(proposals.number, number));
  return row;
}

async function refUpdates(server: TestServer, ref: string) {
  return server.db
    .select({ old: auditEvents.oldCommit, new: auditEvents.newCommit, origin: auditEvents.origin })
    .from(auditEvents)
    .where(and(eq(auditEvents.type, "ref-update"), eq(auditEvents.ref, ref)))
    .orderBy(auditEvents.id);
}

test("a close whose ref transaction fails leaves no archive ref: the proposal takes commits and closes later", async () => {
  // The branch deletion fails once (a lock file in the way): the archive ref must not stay.
  let failing = true;
  const runner: GitRunner = {
    run: async (binary, gitDir, args, options) => {
      const input = typeof options?.input === "string" ? options.input : "";
      const deletion =
        input.includes("delete refs/heads/proposal/1") ||
        (args[0] === "update-ref" && args.includes("-d") && args.includes("refs/heads/proposal/1"));
      if (failing && deletion) {
        failing = false;
        throw new Error("Unable to create packed-refs.lock: File exists");
      }
      return processGitRunner.run(binary, gitDir, args, options);
    },
    start: processGitRunner.start,
  };
  const fixture = await setup({ runner });
  const { server } = fixture;
  const author = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
  const expert = await fixture.person([{ role: "expert" }]);
  const head = await fixture.seed(1, author.userId);
  const decline = { principal: expert, transport: "rest" as const, number: 1, reason: "Nein" };

  await expect(server.app.proposals.decline(decline)).rejects.toThrow(/packed-refs/);
  expect(failing).toBe(false);
  let refs = await refsOf(server.repoPath);
  expect([refs.get("refs/heads/proposal/1"), refs.get(archiveRefOf(1))]).toEqual([head, undefined]);
  expect((await storedEvents(server, 1)).map((event) => event.type)).toEqual(["created"]);

  // The author goes on; the next decline closes the proposal at its new head.
  const appended = await server.app.proposals.append({
    principal: author,
    transport: "rest",
    author: AUTHOR,
    number: 1,
    expectedHead: head,
    origin: "editor",
    changes: upsert({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service") }),
  });
  const declined = await server.app.proposals.decline(decline);
  expect([declined.status, declined.head]).toEqual(["declined", appended.head]);
  refs = await refsOf(server.repoPath);
  expect([refs.get("refs/heads/proposal/1"), refs.get(archiveRefOf(1))]).toEqual([
    undefined,
    appended.head,
  ]);
});

test("a merge and a decline refuse a proposal whose archive ref holds another commit before their intent: 409 conflict naming the ref and both commits, all kept", async () => {
  const fixture = await setup();
  const { server, main } = fixture;
  const author = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
  const expert = await fixture.person([{ role: "expert" }]);
  const head = await fixture.seed(1, author.userId);
  // Left by a failed close of an older version, before the head moved.
  await writeCommits(server.repoPath, [{ ref: archiveRefOf(1), at: main }]);

  const refusals = await Promise.all(
    [
      server.app.proposals.merge({
        principal: expert,
        transport: "rest",
        author: AUTHOR,
        number: 1,
        expectedHead: head,
        expectedTargetHead: main,
      }),
      server.app.proposals.decline({
        principal: expert,
        transport: "rest",
        number: 1,
        reason: "Nein",
      }),
    ].map((promise) =>
      promise.then(
        () => null,
        (error: unknown) => error,
      ),
    ),
  );
  for (const refused of refusals) {
    expect(refused).toBeInstanceOf(ApiProblem);
    expect([(refused as ApiProblem).code, (refused as ApiProblem).details]).toEqual([
      "conflict",
      { reason: "archive-taken", ref: archiveRefOf(1), archived: main, head },
    ]);
  }
  // Nothing removed or moved: an admin compares both commits first.
  const refs = await refsOf(server.repoPath);
  expect([
    refs.get("refs/heads/main"),
    refs.get("refs/heads/proposal/1"),
    refs.get(archiveRefOf(1)),
  ]).toEqual([main, head, main]);
  expect((await storedEvents(server, 1)).map((event) => event.type)).toEqual(["created"]);
  expect((await rowOf(server, 1))?.status).toBe("open");
});

test("the reconcile never records a merge whose commit is not on the target; the proposal closes later", async () => {
  const fixture = await setup();
  const { server } = fixture;
  const author = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
  const expert = await fixture.person([{ role: "expert" }]);
  const head = await fixture.seed(1, author.userId);
  // An archive ref at the head (a close of an older version), then a merge that stopped before
  // the target moved.
  await writeCommits(server.repoPath, [{ ref: archiveRefOf(1), at: head }]);
  await insertEvent(server.db, {
    number: 1,
    type: "close_intent",
    actor: expert.userId,
    data: { status: "merged", tokenId: null, transport: "rest" },
  });

  expect(await server.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
  expect((await rowOf(server, 1))?.status).toBe("open");
  expect((await storedEvents(server, 1)).map((event) => event.type)).toEqual(["created"]);
  expect((await refsOf(server.repoPath)).get("refs/heads/proposal/1")).toBe(head);

  const declined = await server.app.proposals.decline({
    principal: expert,
    transport: "rest",
    number: 1,
    reason: "Nein",
  });
  expect([declined.status, declined.head]).toEqual(["declined", head]);
});

test("a close whose database transaction fails stays open with its intent; the reconcile closes it with its event", async () => {
  const fixture = await setup();
  const { server } = fixture;
  const author = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
  const expert = await fixture.person([{ role: "expert" }]);
  const head = await fixture.seed(1, author.userId);
  const allow = await refuseEvents(server, "declined");
  try {
    await expect(
      server.app.proposals.decline({
        principal: expert,
        transport: "rest",
        number: 1,
        reason: "Doppelt",
      }),
    ).rejects.toThrow(/proposal_events/);
  } finally {
    await allow();
  }
  // Never closed without its event: open, with the intent the reconcile applies.
  expect((await rowOf(server, 1))?.status).toBe("open");
  expect((await storedEvents(server, 1)).map((event) => event.type)).toEqual([
    "created",
    "close_intent",
  ]);
  expect((await refsOf(server.repoPath)).get(archiveRefOf(1))).toBe(head);

  expect(await server.app.proposals.reconcile()).toEqual({
    deleted: [],
    closed: [{ number: 1, status: "declined", reconciled: false }],
  });
  expect(await rowOf(server, 1)).toMatchObject({
    status: "declined",
    closedBy: expert.userId,
    closeReason: "Doppelt",
  });
  expect((await storedEvents(server, 1)).at(-1)).toEqual({
    type: "declined",
    actor: expert.userId,
    data: { reason: "Doppelt" },
  });
});

test("an append whose records fail is finished from its intent by the next write: its author, head, Rückfrage and audit once", async () => {
  const fixture = await setup();
  const { server } = fixture;
  const author = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
  const head = await fixture.seed(1, author.userId);
  const append = (expectedHead: string, name: string) =>
    server.app.proposals.append({
      principal: author,
      transport: "rest",
      author: AUTHOR,
      number: 1,
      expectedHead,
      origin: "editor",
      changes: upsert({ [VERTRIEB_FILE]: VERTRIEB(name) }),
    });
  // A Rückfrage the author answers with this append.
  await server.db
    .update(proposals)
    .set({ reviewState: "changes_requested" })
    .where(eq(proposals.number, 1));
  const allow = await refuseEvents(server, "committed");
  try {
    await expect(append(head, "Vertrieb und Service")).rejects.toThrow(/proposal_events/);
  } finally {
    await allow();
  }
  const lost = (await refsOf(server.repoPath)).get("refs/heads/proposal/1") as string;
  expect(lost).not.toBe(head);
  // Nothing of the transaction stayed: the row still names the old head.
  expect(await rowOf(server, 1)).toMatchObject({
    headCommit: head,
    reviewState: "changes_requested",
  });
  expect((await storedEvents(server, 1)).map((event) => event.type)).toEqual(["created"]);

  // As after a stop right after the ref moved: the commit's `app_commits` row is missing too.
  await server.db.delete(appCommits).where(eq(appCommits.commit, lost));

  // A listing finishes it: the proposal is back in the reviewers' queue, the commit the app's.
  await server.app.proposals.list();
  expect(await rowOf(server, 1)).toMatchObject({ headCommit: lost, reviewState: null });
  expect(await server.db.select().from(appCommits).where(eq(appCommits.commit, lost))).toEqual([
    { commit: lost, planned: false },
  ]);

  const next = await append(lost, "Vertrieb, Service und Innendienst");
  expect(
    (await storedEvents(server, 1)).map(({ type, actor, data }) => [type, actor, data]),
  ).toEqual([
    ["created", author.userId, { commit: head }],
    ["committed", author.userId, { commit: lost, origin: "editor" }],
    ["committed", author.userId, { commit: next.head, origin: "editor" }],
  ]);
  expect((await rowOf(server, 1))?.headCommit).toBe(next.head);
  // The lost commit's ref update was audited when it was written; no second event.
  expect(await refUpdates(server, "proposal/1")).toEqual([
    { old: head, new: lost, origin: "editor" },
    { old: lost, new: next.head, origin: "editor" },
  ]);
});

test("a close waits for a saved edit's repair: refused while it fails, nothing closed or lost; closed after it", async () => {
  const fixture = await setup();
  const { server } = fixture;
  const author = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
  const head = await fixture.seed(1, author.userId);
  const withdraw = () =>
    server.app.proposals.withdraw({ principal: author, transport: "rest", number: 1 });
  const allow = await refuseEvents(server, "committed");
  let lost: string;
  try {
    await expect(
      server.app.proposals.append({
        principal: author,
        transport: "rest",
        author: AUTHOR,
        number: 1,
        expectedHead: head,
        origin: "editor",
        changes: upsert({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service") }),
      }),
    ).rejects.toThrow(/proposal_events/);
    lost = (await refsOf(server.repoPath)).get("refs/heads/proposal/1") as string;
    // The repair of the saved edit still fails: the withdrawal is refused before its intent.
    await expect(withdraw()).rejects.toThrow(/proposal_events/);
  } finally {
    await allow();
  }
  expect((await rowOf(server, 1))?.status).toBe("open");
  expect((await storedEvents(server, 1)).map((event) => event.type)).toEqual(["created"]);
  expect(
    await server.db
      .select({ commit: proposalWriteIntents.commit })
      .from(proposalWriteIntents)
      .where(eq(proposalWriteIntents.number, 1)),
  ).toEqual([{ commit: lost }]);
  let refs = await refsOf(server.repoPath);
  expect([refs.get("refs/heads/proposal/1"), refs.get(archiveRefOf(1))]).toEqual([lost, undefined]);

  // Once the repair goes through, the close finishes the edit first and then closes.
  const withdrawn = await withdraw();
  expect([withdrawn.status, withdrawn.head]).toEqual(["withdrawn", lost]);
  expect(
    (await storedEvents(server, 1))
      .filter((event) => event.type !== "close_intent")
      .map(({ type, actor }) => [type, actor]),
  ).toEqual([
    ["created", author.userId],
    ["committed", author.userId],
    ["withdrawn", author.userId],
  ]);
  expect(await server.db.select().from(proposalWriteIntents)).toEqual([]);
  refs = await refsOf(server.repoPath);
  expect(refs.get(archiveRefOf(1))).toBe(lost);
});

test("a Rückfrage after a failed append is refused while the repair fails, then finishes the append first and stays", async () => {
  const fixture = await setup();
  const { server } = fixture;
  const author = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
  const expert = await fixture.person([{ role: "expert" }]);
  const head = await fixture.seed(1, author.userId);
  const rueckfrage = () =>
    server.app.proposals.addComment({
      principal: expert,
      transport: "rest",
      number: 1,
      body: "Wer pflegt das?",
      requestsChanges: true,
    });
  const allow = await refuseEvents(server, "committed");
  try {
    await expect(
      server.app.proposals.append({
        principal: author,
        transport: "rest",
        author: AUTHOR,
        number: 1,
        expectedHead: head,
        origin: "editor",
        changes: upsert({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service") }),
      }),
    ).rejects.toThrow(/proposal_events/);
    // The append's repair still fails: the Rückfrage is refused, nothing of it written.
    await expect(rueckfrage()).rejects.toThrow(/proposal_events/);
  } finally {
    await allow();
  }
  const lost = (await refsOf(server.repoPath)).get("refs/heads/proposal/1") as string;
  expect(await rowOf(server, 1)).toMatchObject({ headCommit: head, reviewState: null });
  expect((await storedEvents(server, 1)).map((event) => event.type)).toEqual(["created"]);

  // Then the Rückfrage finishes the author's append first (its reset), and the Rückfrage stays.
  await rueckfrage();
  expect(await rowOf(server, 1)).toMatchObject({
    headCommit: lost,
    reviewState: "changes_requested",
  });
  expect((await storedEvents(server, 1)).map(({ type, actor }) => [type, actor])).toEqual([
    ["created", author.userId],
    ["committed", author.userId],
    ["commented", expert.userId],
  ]);
  await server.app.proposals.list();
  expect((await rowOf(server, 1))?.reviewState).toBe("changes_requested");
});

test("two recorded appends left by an older version advance the proposal to the current tip", async () => {
  const fixture = await setup();
  const { server } = fixture;
  const author = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
  const start = await fixture.seed(1, author.userId);
  const allow = await refuseEvents(server, "committed");
  try {
    await expect(
      server.app.proposals.append({
        principal: author,
        transport: "rest",
        author: AUTHOR,
        number: 1,
        expectedHead: start,
        origin: "editor",
        changes: upsert({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service") }),
      }),
    ).rejects.toThrow(/proposal_events/);
  } finally {
    await allow();
  }
  const [first] = await server.db.select().from(proposalWriteIntents);
  if (!first) throw new Error("Missing first write intent");
  // The earlier implementation could advance Git again even while the first repair failed.
  const [tip] = await writeCommits(server.repoPath, [
    {
      ref: "proposal/1",
      parent: first.commit,
      files: { [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Einkauf") },
    },
  ]);
  if (!tip) throw new Error("Missing second commit");
  const { id: _firstId, ...intent } = first;
  await server.db
    .insert(proposalWriteIntents)
    .values({ ...intent, parent: first.commit, commit: tip });
  expect((await rowOf(server, 1))?.headCommit).toBe(start);

  await server.app.proposals.list();

  expect((await rowOf(server, 1))?.headCommit).toBe(tip);
  expect(
    (await storedEvents(server, 1))
      .filter((event) => event.type === "committed")
      .map((event) => event.data.commit),
  ).toEqual([first.commit, tip]);
  expect(await server.db.select().from(proposalWriteIntents)).toEqual([]);
});

test("a write finished late never rewinds a newer head or undoes a newer Rückfrage; it adds only its own records", async () => {
  const fixture = await setup();
  const { server } = fixture;
  const author = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
  const expert = await fixture.person([{ role: "expert" }]);
  const heads = [await fixture.seed(1, author.userId), await fixture.seed(2, author.userId)];
  const allow = await refuseEvents(server, "committed");
  try {
    for (const number of [1, 2]) {
      await expect(
        server.app.proposals.append({
          principal: author,
          transport: "rest",
          author: AUTHOR,
          number,
          expectedHead: heads[number - 1] as string,
          origin: "editor",
          changes: upsert({ [VERTRIEB_FILE]: VERTRIEB(`Vertrieb ${number} neu`) }),
        }),
      ).rejects.toThrow(/proposal_events/);
    }
  } finally {
    await allow();
  }
  const refs = await refsOf(server.repoPath);
  const lost1 = refs.get("refs/heads/proposal/1") as string;
  const lost2 = refs.get("refs/heads/proposal/2") as string;
  // Newer state recorded meanwhile (as an older version could): on #1 a newer commit on the
  // branch, recorded, and a Rückfrage; on #2 only a Rückfrage, the branch at the lost commit.
  const later = new Date(Date.now() + 60_000);
  const [newer] = (await writeCommits(server.repoPath, [
    {
      ref: "proposal/1",
      parent: lost1,
      files: { "departments/vertrieb/neu.c4v": "// neu\n" },
    },
  ])) as [string];
  await server.db
    .update(proposals)
    .set({ headCommit: newer, reviewState: "changes_requested", updatedAt: later })
    .where(eq(proposals.number, 1));
  await insertEvent(server.db, {
    number: 1,
    type: "committed",
    actor: expert.userId,
    data: { commit: newer, origin: "git" },
  });
  await server.db
    .update(proposals)
    .set({ reviewState: "changes_requested", updatedAt: later })
    .where(eq(proposals.number, 2));

  await server.app.proposals.list();
  // #1: the lost commit's event is recorded, the newer head and the Rückfrage stay.
  expect(await rowOf(server, 1)).toMatchObject({
    headCommit: newer,
    reviewState: "changes_requested",
  });
  expect(
    (await storedEvents(server, 1))
      .filter((event) => event.type === "committed")
      .map(({ actor, data }) => [actor, data.commit]),
  ).toEqual([
    [expert.userId, newer],
    [author.userId, lost1],
  ]);
  // #2: the head is the lost commit's (nothing newer), the later Rückfrage stays.
  expect(await rowOf(server, 2)).toMatchObject({
    headCommit: lost2,
    reviewState: "changes_requested",
  });
  expect(await server.db.select().from(proposalWriteIntents)).toEqual([]);
});

test("a write finished late takes the head, scope and Rückfrage reset when the stored head is behind its parent", async () => {
  const fixture = await setup();
  const { server } = fixture;
  const author = await fixture.person([{ role: "expert" }]);
  const stale = await fixture.seed(1, author.userId);
  // A push moved the branch but its records failed: the row still names the older head and
  // scope (the pushed commit adds a catalog file).
  const [pushed] = (await writeCommits(server.repoPath, [
    {
      ref: "proposal/1",
      parent: stale,
      files: { "catalog/plm.c4v": 'system plm "PLM" {\n  category erp\n}\n' },
    },
  ])) as [string];
  // A Rückfrage the author answers with the append below.
  await server.db
    .update(proposals)
    .set({ reviewState: "changes_requested" })
    .where(eq(proposals.number, 1));
  const allow = await refuseEvents(server, "committed");
  try {
    await expect(
      server.app.proposals.append({
        principal: author,
        transport: "rest",
        author: AUTHOR,
        number: 1,
        expectedHead: pushed,
        origin: "editor",
        changes: upsert({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service") }),
      }),
    ).rejects.toThrow(/proposal_events/);
  } finally {
    await allow();
  }
  const lost = (await refsOf(server.repoPath)).get("refs/heads/proposal/1") as string;
  expect(await rowOf(server, 1)).toMatchObject({
    headCommit: stale,
    reviewState: "changes_requested",
    touchesCatalog: false,
  });

  await server.app.proposals.list();
  // As a successful append: the branch tip, the catalog in its scope, the Rückfrage answered.
  expect(await rowOf(server, 1)).toMatchObject({
    headCommit: lost,
    reviewState: null,
    touchesCatalog: true,
  });
  expect(await server.db.select().from(proposalWriteIntents)).toEqual([]);
});

test("a refresh whose records fail is finished from its intent by the startup reconcile: its author's event and the new base", async () => {
  const fixture = await setup();
  const { server, main } = fixture;
  const author = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
  const head = await fixture.seed(1, author.userId);
  const [target] = (await writeCommits(server.repoPath, [
    {
      ref: "main",
      parent: main,
      files: { "catalog/plm.c4v": 'system plm "PLM" {\n  category erp\n}\n' },
    },
  ])) as [string];
  const allow = await refuseEvents(server, "refreshed");
  try {
    await expect(
      server.app.proposals.refresh({
        principal: author,
        transport: "rest",
        author: AUTHOR,
        number: 1,
        expectedHead: head,
        expectedTargetHead: target,
      }),
    ).rejects.toThrow(/proposal_events/);
  } finally {
    await allow();
  }
  const merged = (await refsOf(server.repoPath)).get("refs/heads/proposal/1") as string;
  expect(await rowOf(server, 1)).toMatchObject({ headCommit: head, baseCommit: main });

  expect(await server.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
  expect(await rowOf(server, 1)).toMatchObject({ headCommit: merged, baseCommit: target });
  expect((await storedEvents(server, 1)).at(-1)).toEqual({
    type: "refreshed",
    actor: author.userId,
    data: { commit: merged, targetHead: target, resolved: false },
  });
  expect(await refUpdates(server, "proposal/1")).toEqual([
    { old: head, new: merged, origin: "merge" },
  ]);
});

test("a push onto a proposal whose merge landed finishes its close first and is judged by it", async () => {
  const fixture = await setup();
  const { server, main } = fixture;
  const author = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
  const expert = await fixture.person([{ role: "expert" }]);
  const intent = (number: number, commit: string) =>
    insertEvent(server.db, {
      number,
      type: "close_intent",
      actor: expert.userId,
      data: { status: "merged", tokenId: null, transport: "rest", commit },
    });
  // 1: merged into main, its close not finished; 2: the same, but its branch moved since.
  const head1 = await fixture.seed(1, author.userId, "Eins");
  const head2 = await fixture.seed(2, author.userId, "Zwei");
  const [merge1, merge2] = (await writeCommits(server.repoPath, [
    {
      ref: "main",
      parent: main,
      merge: head1,
      files: { [VERTRIEB_FILE]: VERTRIEB("Eins") },
      message: "#1\n\nC4visual-Origin: merge\nC4visual-Proposal: 1\n",
    },
    {
      ref: null,
      parent: main,
      merge: head2,
      files: { [VERTRIEB_FILE]: VERTRIEB("Zwei") },
      message: "#2\n\nC4visual-Origin: merge\nC4visual-Proposal: 2\n",
    },
    { ref: "proposal/2", parent: head2, files: { "departments/vertrieb/neu.c4v": "// neu\n" } },
  ])) as [string, string, string];
  await intent(1, merge1);
  await intent(2, merge2);

  // pre-receive holds the proposals' keys (`lockPush`); the push asks for their status there.
  const release = await server.app.proposals.lockPush(["proposal/1", "proposal/2"]);
  try {
    expect((await server.app.proposals.pushedProposal("proposal/1"))?.status).toBe("merged");
    expect((await server.app.proposals.pushedProposal("proposal/2"))?.status).toBe("merged");
  } finally {
    release();
  }
  expect(await rowOf(server, 1)).toMatchObject({ status: "merged", mergeCommit: merge1 });
  const refs = await refsOf(server.repoPath);
  expect([refs.get("refs/heads/proposal/1"), refs.get(archiveRefOf(1))]).toEqual([
    undefined,
    head1,
  ]);
  // Its close cannot finish now: still open for an admin, but no push moves it.
  expect((await rowOf(server, 2))?.status).toBe("open");
});

test("the reconcile repairs every open row it can: a reason with U+0000 is stored without it, a row that fails is left", async () => {
  const fixture = await setup();
  const { server, main } = fixture;
  const expert = await fixture.person([{ role: "expert" }]);
  for (const number of [1, 2]) {
    await insertProposal(server.db, {
      number,
      title: `#${number}`,
      targetRef: "main",
      ref: `proposal/${number}`,
      baseCommit: main,
      headCommit: main,
      origin: "editor",
      createdBy: expert.userId,
    });
    await insertEvent(server.db, {
      number,
      type: "created",
      actor: expert.userId,
      data: { commit: main },
    });
  }
  const [head1, head2] = (await writeCommits(server.repoPath, [
    { ref: archiveRefOf(1), parent: main, files: { "catalog/a.c4v": "// 1\n" } },
    { ref: archiveRefOf(2), parent: main, files: { "catalog/b.c4v": "// 2\n" } },
  ])) as [string, string];
  // 1: a merge's intent without its merge commit on main (no close can apply it); 2: a decline
  // whose reason a version before the contract's check stored with U+0000.
  await insertEvent(server.db, {
    number: 1,
    type: "close_intent",
    actor: expert.userId,
    data: { status: "merged", tokenId: null, transport: "rest" },
  });
  await insertEvent(server.db, {
    number: 2,
    type: "close_intent",
    actor: expert.userId,
    data: { status: "declined", reason: "Dop\u0000pelt", tokenId: null, transport: "rest" },
  });

  expect(await server.app.proposals.reconcile()).toEqual({
    deleted: [],
    closed: [{ number: 2, status: "declined", reconciled: false }],
  });
  expect(await rowOf(server, 1)).toMatchObject({ status: "open", headCommit: main });
  expect(await rowOf(server, 2)).toMatchObject({
    status: "declined",
    headCommit: head2,
    closeReason: "Doppelt",
  });
  expect((await storedEvents(server, 2)).at(-1)).toMatchObject({
    type: "declined",
    data: { reason: "Doppelt" },
  });
  expect((await refsOf(server.repoPath)).get(archiveRefOf(1))).toBe(head1);
});

test("an append that loses its compare-and-swap is proposal_changed and leaves no write intent", async () => {
  const fixture = await setup();
  const { server } = fixture;
  const author = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
  const head = await fixture.seed(1, author.userId);
  // Another writer moves the branch once the append's checks are through.
  let moved = "";
  const commitFiles = server.app.models.commitFiles.bind(server.app.models);
  const racing = vi
    .spyOn(server.app.models, "commitFiles")
    .mockImplementationOnce(async (...args) => {
      [moved] = (await writeCommits(server.repoPath, [
        { ref: "proposal/1", parent: head, files: { "departments/vertrieb/neu.c4v": "// neu\n" } },
      ])) as [string];
      return commitFiles(...args);
    });
  const refused = await server.app.proposals
    .append({
      principal: author,
      transport: "rest",
      author: AUTHOR,
      number: 1,
      expectedHead: head,
      origin: "editor",
      changes: upsert({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service") }),
    })
    .then(
      () => null,
      (error: unknown) => error,
    );
  racing.mockRestore();
  expect(refused).toBeInstanceOf(ApiProblem);
  expect([(refused as ApiProblem).code, (refused as ApiProblem).details]).toEqual([
    "proposal_changed",
    { expected: head, actual: moved },
  ]);
  expect(await server.db.select().from(proposalWriteIntents)).toEqual([]);
  expect((await refsOf(server.repoPath)).get("refs/heads/proposal/1")).toBe(moved);
  expect(await rowOf(server, 1)).toMatchObject({ status: "open", headCommit: head });
  expect((await storedEvents(server, 1)).map((event) => event.type)).toEqual(["created"]);
  expect(await refUpdates(server, "proposal/1")).toEqual([]);
});

test("a write intent whose commit never reached the branch is removed: no event, the head and the review state stay", async () => {
  const fixture = await setup();
  const { server } = fixture;
  const author = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
  const head = await fixture.seed(1, author.userId);
  await server.db
    .update(proposals)
    .set({ reviewState: "changes_requested" })
    .where(eq(proposals.number, 1));
  // The process stopped between the intent and the ref update: the commit is on no branch, or
  // (a repository restored from before it) not there at all.
  const [dangling] = (await writeCommits(server.repoPath, [
    { ref: null, parent: head, files: { [VERTRIEB_FILE]: VERTRIEB("Nie angekommen") } },
  ])) as [string];
  for (const commit of [dangling, "1".repeat(40)]) {
    await insertWriteIntent(server.db, {
      number: 1,
      kind: "append",
      parent: head,
      commit,
      actor: author.userId,
      data: { origin: "editor", tokenId: null, transport: "rest", resetReview: true },
    });
  }

  await server.app.proposals.list();
  expect(await server.db.select().from(proposalWriteIntents)).toEqual([]);
  expect(await rowOf(server, 1)).toMatchObject({
    status: "open",
    headCommit: head,
    reviewState: "changes_requested",
  });
  expect((await storedEvents(server, 1)).map((event) => event.type)).toEqual(["created"]);
  expect((await refsOf(server.repoPath)).get("refs/heads/proposal/1")).toBe(head);
  expect(await refUpdates(server, "proposal/1")).toEqual([]);
});

test("a finished write records its ref update as its author's when the audit log misses it", async () => {
  const fixture = await setup();
  const { server } = fixture;
  const author = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
  const head = await fixture.seed(1, author.userId);
  const allow = await refuseEvents(server, "committed");
  try {
    await expect(
      server.app.proposals.append({
        principal: author,
        transport: "rest",
        author: AUTHOR,
        number: 1,
        expectedHead: head,
        origin: "editor",
        changes: upsert({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service") }),
      }),
    ).rejects.toThrow(/proposal_events/);
  } finally {
    await allow();
  }
  const lost = (await refsOf(server.repoPath)).get("refs/heads/proposal/1") as string;
  // As after a stop right after the ref moved: the audit log has no event of it.
  await server.db.delete(auditEvents).where(eq(auditEvents.ref, "proposal/1"));

  await server.app.proposals.list();
  await server.app.proposals.list();
  const events = await server.db
    .select()
    .from(auditEvents)
    .where(eq(auditEvents.ref, "proposal/1"));
  expect(events).toMatchObject([
    {
      type: "ref-update",
      actorId: author.userId,
      tokenId: null,
      transport: "rest",
      origin: "editor",
      oldCommit: head,
      newCommit: lost,
      details: { paths: [VERTRIEB_FILE] },
    },
  ]);
});

test("a read of a proposal whose write cannot be finished answers it open; a later read finishes it", async () => {
  const fixture = await setup();
  const { server } = fixture;
  const author = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
  const head = await fixture.seed(1, author.userId);
  const read = () => server.app.proposals.read(1, { principal: author, transport: "rest" });
  const allow = await refuseEvents(server, "committed");
  let lost: string;
  try {
    await expect(
      server.app.proposals.append({
        principal: author,
        transport: "rest",
        author: AUTHOR,
        number: 1,
        expectedHead: head,
        origin: "editor",
        changes: upsert({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service") }),
      }),
    ).rejects.toThrow(/proposal_events/);
    lost = (await refsOf(server.repoPath)).get("refs/heads/proposal/1") as string;
    const stuck = await read();
    expect([stuck.status, stuck.head, stuck.events.map((event) => event.type)]).toEqual([
      "open",
      lost,
      ["created"],
    ]);
  } finally {
    await allow();
  }
  expect(await server.db.select().from(proposalWriteIntents)).toHaveLength(1);
  const finished = await read();
  expect([finished.head, finished.events.map((event) => event.type)]).toEqual([
    lost,
    ["created", "committed"],
  ]);
  expect(await server.db.select().from(proposalWriteIntents)).toEqual([]);
});

test("a close whose branch moves before its ref transaction is proposal_changed: no archive ref, no intent, still open", async () => {
  let move: (() => Promise<void>) | undefined;
  const runner: GitRunner = {
    run: async (binary, gitDir, args, options) => {
      const input = typeof options?.input === "string" ? options.input : "";
      if (move !== undefined && input.includes("delete refs/heads/proposal/1")) {
        const moving = move;
        move = undefined;
        await moving();
      }
      return processGitRunner.run(binary, gitDir, args, options);
    },
    start: processGitRunner.start,
  };
  const fixture = await setup({ runner });
  const { server } = fixture;
  const author = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
  const expert = await fixture.person([{ role: "expert" }]);
  const head = await fixture.seed(1, author.userId);
  let moved = "";
  move = async () => {
    [moved] = (await writeCommits(server.repoPath, [
      { ref: "proposal/1", parent: head, files: { "departments/vertrieb/neu.c4v": "// neu\n" } },
    ])) as [string];
  };
  const refused = await server.app.proposals
    .decline({ principal: expert, transport: "rest", number: 1, reason: "Nein" })
    .then(
      () => null,
      (error: unknown) => error,
    );
  expect(refused).toBeInstanceOf(ApiProblem);
  expect([(refused as ApiProblem).code, (refused as ApiProblem).details]).toEqual([
    "proposal_changed",
    { expected: head, actual: moved },
  ]);
  const refs = await refsOf(server.repoPath);
  expect([refs.get("refs/heads/proposal/1"), refs.get(archiveRefOf(1))]).toEqual([
    moved,
    undefined,
  ]);
  expect((await storedEvents(server, 1)).map((event) => event.type)).toEqual(["created"]);
  expect((await rowOf(server, 1))?.status).toBe("open");
});

test("a merge that landed whose archive ref holds another commit refuses every write and is left for an admin", async () => {
  const fixture = await setup();
  const { server, main } = fixture;
  const author = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
  const expert = await fixture.person([{ role: "expert" }]);
  const head = await fixture.seed(1, author.userId);
  const [merge] = (await writeCommits(server.repoPath, [
    {
      ref: "main",
      parent: main,
      merge: head,
      files: { [VERTRIEB_FILE]: VERTRIEB("Vertrieb 1") },
      message: "#1\n\nC4visual-Origin: merge\nC4visual-Proposal: 1\n",
    },
    // Its branch is gone, and the archive ref is not the head the merge took.
    { ref: archiveRefOf(1), at: main },
  ])) as [string];
  await processGitRunner.run("git", server.repoPath, ["update-ref", "-d", "refs/heads/proposal/1"]);
  await insertEvent(server.db, {
    number: 1,
    type: "close_intent",
    actor: expert.userId,
    data: { status: "merged", tokenId: null, transport: "rest", commit: merge },
  });

  const refusals = await Promise.all([
    server.app.proposals
      .withdraw({ principal: author, transport: "rest", number: 1 })
      .catch((error: unknown) => error),
    server.app.proposals
      .decline({ principal: expert, transport: "rest", number: 1, reason: "Nein" })
      .catch((error: unknown) => error),
  ]);
  for (const refused of refusals) {
    expect(refused).toBeInstanceOf(ApiProblem);
    expect((refused as ApiProblem).code).toBe("proposal_not_open");
  }
  expect((await rowOf(server, 1))?.status).toBe("open");
  expect((await storedEvents(server, 1)).map((event) => event.type)).toEqual([
    "created",
    "close_intent",
  ]);
  expect((await refsOf(server.repoPath)).get(archiveRefOf(1))).toBe(main);
});
