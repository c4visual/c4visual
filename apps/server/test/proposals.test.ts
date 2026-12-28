import type { CompileErrorsDetails, FileChanges } from "@c4visual/api-contract";
import { type GitRunner, GitWorkspace, processGitRunner } from "@c4visual/workspace";
import { eq } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";
import { loadAuthContext } from "../src/auth/grants.ts";
import {
  type Grant,
  type Principal,
  principalFromAuth,
  type Transport,
} from "../src/auth/permissions.ts";
import type { Role } from "../src/auth/roles.ts";
import { proposalEvents, proposals, roleAssignments } from "../src/db/schema.ts";
import { ApiProblem } from "../src/errors.ts";
import { GitTooOldError, requireSupportedGit } from "../src/model/repository.ts";
import { archiveRefOf, type ProposalService } from "../src/proposals/proposal-service.ts";
import { insertEvent, insertProposal } from "../src/proposals/store.ts";
import type { RefUpdateEvent } from "../src/write/audit.ts";
import {
  refsOf,
  type SeededProposal,
  seedProposals,
  useSeededRepository,
  writeCommit,
  writeCommits,
} from "./git-seed.ts";
import { type TestServer, userWith, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// ProposalService (ADR-0023) on real git and PGlite: every test writes branches, commits and
// archive refs, several times in some.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const ORGANIZATION = 'company muster "Muster GmbH" {\n}\n';
const SYSTEMS = 'system erp "ERP" {\n  category erp\n}\n';
const VERTRIEB = (name = "Vertrieb") => `department vertrieb "${name}" {\n  uses erp\n}\n`;
const EINKAUF = 'department einkauf "Einkauf" {\n  uses erp\n}\n';
const BROKEN = "system {\n";

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": ORGANIZATION,
  "catalog/systems.c4v": SYSTEMS,
  "departments/einkauf/einkauf.c4v": EINKAUF,
  "departments/vertrieb/vertrieb.c4v": VERTRIEB(),
};

const AUTHOR = { name: "Vera Vertrieb", email: "vera@example.invalid" };

// Every test copies it: `main` holds BASE.
const seeded = useSeededRepository([{ ref: "main", parent: null, files: BASE, author: AUTHOR }], {
  answerRepeats: true,
});

function upsert(files: Record<string, string>, remove: readonly string[] = []): FileChanges {
  return {
    upsert: Object.entries(files).map(([path, content]) => ({ path, content })),
    delete: [...remove],
  };
}

/** The rejection of `promise` as an `ApiProblem` (fails the test otherwise). */
async function problemOf(promise: Promise<unknown>): Promise<ApiProblem> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ApiProblem);
  return error as ApiProblem;
}

interface Fixture {
  readonly server: TestServer;
  readonly service: ProposalService;
  readonly repository: GitWorkspace;
  /** The head of `main` after the seed. */
  readonly main: string;
  readonly audit: RefUpdateEvent[];
  /** A user with direct grants, and its principal over `transport`. */
  person(
    grants: ReadonlyArray<{ role: Role; department?: string }>,
    transport?: Transport,
  ): Promise<Principal>;
  /** Commits `changes` onto a branch with one git process, message as given (seed and setup). */
  commitTo(
    ref: string,
    parent: string | null,
    changes: FileChanges,
    message?: string,
  ): Promise<string>;
  /**
   * Proposal `number` on the seeded `main` as the service's create leaves it, without the service
   * (`seedProposal`): for the tests of what comes after a create. Returns its head.
   */
  seed(number: number, proposal: ProposalSeed): Promise<Seeded>;
  /** Several proposals as `seed` writes one, with one git process (`seedProposals`). */
  seedAll(proposals: ReadonlyArray<ProposalSeed & { readonly number: number }>): Promise<Seeded[]>;
}

type ProposalSeed = Omit<SeededProposal, "number" | "base" | "author">;
/** A seeded proposal's number and head. */
type Seeded = { readonly number: number; readonly head: string };

async function setup(options: { runner?: GitRunner } = {}): Promise<Fixture> {
  const audit: RefUpdateEvent[] = [];
  const { repoPath, workspace: repository } = await seeded().copy(
    options.runner ? { runner: options.runner } : {},
  );
  const server = await startServer({
    config: { repoPath },
    deps: {
      recordAudit: async (event) => void (event.type === "ref-update" && audit.push(event)),
      workspace: repository,
    },
  });
  const [main] = seeded().commits as [string];
  return {
    server,
    service: server.app.proposals,
    repository,
    main,
    audit,
    commitTo: (ref, parent, changes, message = "Seed") =>
      writeCommit(repoPath, {
        ref,
        parent,
        files: Object.fromEntries(changes.upsert.map((file) => [file.path, file.content])),
        delete: changes.delete,
        author: AUTHOR,
        message,
      }),
    seed: async (number, proposal) => {
      const [head] = await seedProposals(server, [
        { ...proposal, number, base: main, author: AUTHOR },
      ]);
      return { number, head: head as string };
    },
    seedAll: async (list) => {
      const heads = await seedProposals(
        server,
        list.map((proposal) => ({ ...proposal, base: main, author: AUTHOR })),
      );
      return list.map(({ number }, index) => ({ number, head: heads[index] as string }));
    },
    person: async (grants, transport = "rest") => {
      const userId = await userWith(server, grants);
      return principalFromAuth(await loadAuthContext(server.db, userId, "session"), transport);
    },
  };
}

/** A user without any role, invited to the Vertrieb interview (ADR-0017 grant). */
async function invitee(fixture: Fixture, transport: Transport): Promise<Principal> {
  const userId = await userWith(fixture.server, []);
  const grants: Grant[] = [
    { actions: ["read", "propose"], department: "vertrieb", transport: "interview" },
  ];
  return principalFromAuth({ userId, role: null, departments: [], grants }, transport);
}

const VERTRIEB_FILE = "departments/vertrieb/vertrieb.c4v";

function vertriebChange(name = "Vertrieb und Service"): FileChanges {
  return upsert({ [VERTRIEB_FILE]: VERTRIEB(name) });
}

/** A seeded proposal (`Fixture.seed`) of `createdBy` titled "Vertrieb" with `vertriebChange()`. */
function vertriebProposal(createdBy: string) {
  return {
    createdBy,
    title: "Vertrieb",
    files: { [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service") },
  };
}

async function storedEventTypes(fixture: Fixture, number: number): Promise<string[]> {
  return (await storedEvents(fixture, number)).map((event) => event.type);
}

/**
 * The timeline of proposal `number` as stored, oldest first, close intents left out (the timeline
 * `service.get` shows has none): read without git, which `service.get` is not.
 */
async function timelineOf(fixture: Fixture, number: number) {
  return (await storedEvents(fixture, number)).filter((event) => event.type !== "close_intent");
}

async function storedEvents(fixture: Fixture, number: number) {
  return fixture.server.db
    .select({ type: proposalEvents.type, actor: proposalEvents.actor, data: proposalEvents.data })
    .from(proposalEvents)
    .where(eq(proposalEvents.number, number))
    .orderBy(proposalEvents.id);
}

describe("create", () => {
  test("a keyuser in scope gets proposal/1 at the base: one commit, row, event, cache, audit", async () => {
    const fixture = await setup();
    const { service, repository, main, server } = fixture;
    const keyuser = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);

    const summary = await service.create({
      principal: keyuser,
      transport: "rest",
      author: AUTHOR,
      target: "main",
      baseCommit: main,
      title: "  Vertrieb umbenennen ",
      origin: "form",
      changes: vertriebChange(),
    });

    expect(summary).toMatchObject({
      number: 1,
      ref: "proposal/1",
      title: "Vertrieb umbenennen",
      status: "open",
      origin: "form",
      target: "main",
      departments: ["org:vertrieb"],
      touchesCatalog: false,
      createdBy: { id: keyuser.userId, displayName: null },
      base: main,
      stale: false,
      commentCount: 0,
    });
    expect(summary.reviewState).toBeUndefined();
    expect(await repository.resolve("main")).toBe(main);
    const head = await repository.readCommit("proposal/1");
    expect(head?.id).toBe(summary.head);
    expect(head?.parents).toEqual([main]);
    expect(head?.author.name).toBe(AUTHOR.name);
    expect(head?.message).toBe("Vertrieb umbenennen\n\nC4visual-Origin: form\n");
    expect(
      (await repository.readFiles(summary.head)).get("departments/vertrieb/vertrieb.c4v"),
    ).toBe(VERTRIEB("Vertrieb und Service"));

    // The staged compile is the new commit's cached result.
    const compiles = server.app.models.cacheStats.compiles;
    expect((await server.app.models.getCompiled("proposal/1"))?.commit).toBe(summary.head);
    expect(server.app.models.cacheStats.compiles).toBe(compiles);

    // One event for the create (ADR-0021 "one event per action"): the branch is new.
    const actor = { userId: keyuser.userId, tokenId: null, transport: "rest" };
    expect(fixture.audit).toEqual([
      {
        type: "ref-update",
        actor,
        origin: "form",
        ref: "proposal/1",
        old: null,
        new: summary.head,
        paths: ["departments/vertrieb/vertrieb.c4v"],
      },
    ]);
    const detail = await service.get(1);
    expect(detail?.description).toBe("");
    expect(detail?.events).toEqual([
      expect.objectContaining({ type: "created", commit: summary.head, by: summary.createdBy }),
    ]);
  });

  test("refuses unsafe paths, scope, missing changes, new errors and a base off the target", async () => {
    const fixture = await setup();
    const { service, main, repository } = fixture;
    const keyuser = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
    const expert = await fixture.person([{ role: "expert" }]);
    const request = {
      transport: "rest" as const,
      author: AUTHOR,
      target: "main",
      baseCommit: main,
      title: "Test",
      origin: "editor" as const,
    };

    const unsafe = await problemOf(
      service.create({ ...request, principal: expert, changes: upsert({ "../x.c4v": "" }) }),
    );
    expect([unsafe.code, unsafe.details]).toEqual([
      "invalid_changes",
      { reason: "unsafe-path", path: "../x.c4v" },
    ]);

    // A name Windows cannot check out, and a case twin of a file of main: refused before
    // a number, a row or a branch exists.
    for (const details of [
      { reason: "unsafe-path", path: "departments/vertrieb/aux.c4v" },
      {
        reason: "unsafe-path",
        path: "departments/vertrieb/Vertrieb.c4v",
        twin: "departments/vertrieb/vertrieb.c4v",
      },
    ]) {
      const refused = await problemOf(
        service.create({ ...request, principal: keyuser, changes: upsert({ [details.path]: "" }) }),
      );
      expect([refused.code, refused.details], details.path).toEqual(["invalid_changes", details]);
    }
    expect((await repository.listBranches()).map((branch) => branch.name)).not.toContain(
      "proposal/1",
    );

    const outside = await problemOf(
      service.create({
        ...request,
        principal: keyuser,
        changes: upsert({ "catalog/systems.c4v": "" }),
      }),
    );
    expect([outside.code, outside.details]).toEqual(["forbidden", { reason: "department" }]);

    const unchanged = await problemOf(
      service.create({
        ...request,
        principal: keyuser,
        changes: upsert({ "departments/vertrieb/vertrieb.c4v": VERTRIEB() }),
      }),
    );
    expect([unchanged.code, unchanged.details]).toEqual([
      "invalid_changes",
      { reason: "no-changes" },
    ]);

    const broken = await problemOf(
      service.create({
        ...request,
        principal: keyuser,
        changes: upsert({ "departments/vertrieb/broken.c4v": BROKEN }),
      }),
    );
    expect(broken.code).toBe("compile_errors");
    const { introduced } = broken.details as CompileErrorsDetails;
    expect(introduced.length).toBeGreaterThan(0);
    expect(introduced.every((d) => d.source?.file === "departments/vertrieb/broken.c4v")).toBe(
      true,
    );

    // Another root (a different tree, so never the same commit id as main's seed).
    const elsewhere = await fixture.commitTo(
      "scenario/x",
      null,
      upsert({ ...BASE, "catalog/x.c4v": "// x\n" }),
    );
    for (const baseCommit of [elsewhere, "0".repeat(40), "not-a-commit"]) {
      const off = await problemOf(
        service.create({ ...request, baseCommit, principal: expert, changes: vertriebChange() }),
      );
      expect([off.code, off.details]).toEqual([
        "invalid_changes",
        { reason: "base-not-on-target" },
      ]);
    }

    const target = await problemOf(
      service.create({
        ...request,
        target: "scenario/missing",
        principal: expert,
        changes: vertriebChange(),
      }),
    );
    expect(target.code).toBe("ref_not_found");
    const proposalTarget = await problemOf(
      service.create({
        ...request,
        target: "proposal/1",
        principal: expert,
        changes: vertriebChange(),
      }),
    );
    expect([proposalTarget.code, proposalTarget.details, proposalTarget.message]).toEqual([
      "forbidden",
      { reason: "ref" },
      "proposal/1 takes no proposal",
    ]);

    // Nothing was written.
    expect(await fixture.server.db.select().from(proposals)).toEqual([]);
    expect((await repository.listBranches()).map((branch) => branch.name)).toEqual([
      "main",
      "scenario/x",
    ]);
    expect(fixture.audit).toEqual([]);
  });

  test("skips numbers whose branch, archive ref or merge trailer git already knows", async () => {
    const fixture = await setup();
    const { service, repository } = fixture;
    const expert = await fixture.person([{ role: "expert" }]);
    // As after restoring an older database next to a newer repository.
    const [, , merged] = (await writeCommits(fixture.server.repoPath, [
      { ref: "proposal/1", at: fixture.main },
      { ref: archiveRefOf(2), at: fixture.main },
      {
        ref: "main",
        parent: fixture.main,
        files: { "catalog/more.c4v": 'system mes "MES" {\n  category mes\n}\n' },
        author: AUTHOR,
        message: "Merge #3\n\nC4visual-Proposal: 3\nC4visual-Origin: merge",
      },
    ])) as [string, string, string];

    const summary = await service.create({
      principal: expert,
      transport: "rest",
      author: AUTHOR,
      target: "main",
      baseCommit: merged,
      title: "Katalog",
      origin: "editor",
      changes: upsert({
        "catalog/systems.c4v": `${SYSTEMS}// Kommentar\n`,
        // Equal to the base: not part of the commit.
        "catalog/organization.c4v": ORGANIZATION,
      }),
    });
    expect([summary.number, summary.ref, summary.touchesCatalog, summary.departments]).toEqual([
      4,
      "proposal/4",
      true,
      [],
    ]);
    const rows = await fixture.server.db.select({ number: proposals.number }).from(proposals);
    expect(rows).toEqual([{ number: 4 }]);
    expect(await repository.resolve("proposal/1")).toBe(fixture.main);
    expect(fixture.audit.at(-1)?.paths).toEqual(["catalog/systems.c4v"]);
  });

  test("a number whose branch appears after the check is skipped: its row goes, the next number is taken", async () => {
    const fixture = await setup();
    const expert = await fixture.person([{ role: "expert" }]);
    const appeared = vi.spyOn(GitWorkspace.prototype, "createBranch").mockResolvedValueOnce({
      status: "conflict",
      ref: "refs/heads/proposal/1",
      expected: null,
      actual: fixture.main,
    });
    const summary = await fixture.service.create({
      principal: expert,
      transport: "rest",
      author: AUTHOR,
      target: "main",
      baseCommit: fixture.main,
      title: "Zweiter Versuch",
      origin: "editor",
      changes: vertriebChange(),
    });
    appeared.mockRestore();
    expect(summary.number).toBe(2);
    const rows = await fixture.server.db.select({ number: proposals.number }).from(proposals);
    expect(rows).toEqual([{ number: 2 }]);
    expect(fixture.audit.map((event) => [event.ref, event.old, event.new])).toEqual([
      ["proposal/2", null, summary.head],
    ]);
  });

  test("deletes the row when git refuses the commit", async () => {
    const fixture = await setup();
    const expert = await fixture.person([{ role: "expert" }]);
    const failing = vi
      .spyOn(fixture.server.app.models, "commitFiles")
      .mockRejectedValueOnce(new Error("disk full"));
    await expect(
      fixture.service.create({
        principal: expert,
        transport: "rest",
        author: AUTHOR,
        target: "main",
        baseCommit: fixture.main,
        title: "Kaputt",
        origin: "editor",
        changes: vertriebChange(),
      }),
    ).rejects.toThrow("disk full");
    failing.mockRestore();
    expect(await fixture.server.db.select().from(proposals)).toEqual([]);
    expect(await fixture.repository.resolve("proposal/1")).toBeNull();
    // Nothing changed in the end: the branch was removed again, so no event.
    expect(fixture.audit).toEqual([]);
  });

  test("a create whose commit fails and whose branch stays records the branch it left", async () => {
    const fixture = await setup();
    const expert = await fixture.person([{ role: "expert" }]);
    const failing = vi
      .spyOn(fixture.server.app.models, "commitFiles")
      .mockRejectedValueOnce(new Error("disk full"));
    const stuck = vi
      .spyOn(GitWorkspace.prototype, "deleteBranch")
      .mockRejectedValueOnce(new Error("locked"));
    await expect(
      fixture.service.create({
        principal: expert,
        transport: "rest",
        author: AUTHOR,
        target: "main",
        baseCommit: fixture.main,
        title: "Kaputt",
        origin: "editor",
        changes: vertriebChange(),
      }),
    ).rejects.toThrow("disk full");
    failing.mockRestore();
    stuck.mockRestore();
    expect(await fixture.repository.resolve("proposal/1")).toBe(fixture.main);
    expect(fixture.audit.map((event) => [event.ref, event.origin, event.old, event.new])).toEqual([
      ["proposal/1", "editor", null, fixture.main],
    ]);
  });
});

describe("append", () => {
  test("the creator adds commits on the head they loaded; a moved head is proposal_changed", async () => {
    const fixture = await setup();
    const { service } = fixture;
    const keyuser = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
    const created = await fixture.seed(1, vertriebProposal(keyuser.userId));
    await fixture.server.db
      .update(proposals)
      .set({ reviewState: "changes_requested" })
      .where(eq(proposals.number, 1));

    const appended = await service.append({
      principal: keyuser,
      transport: "rest",
      author: AUTHOR,
      number: 1,
      expectedHead: created.head,
      origin: "editor",
      changes: upsert({ "departments/vertrieb/kunden.c4v": "// Kunden\n" }),
    });
    expect(appended.head).not.toBe(created.head);
    expect(appended.reviewState).toBeUndefined();
    const commit = await fixture.repository.readCommit(appended.head);
    expect(commit?.parents).toEqual([created.head]);
    expect(commit?.message).toBe("Vertrieb (#1)\n\nC4visual-Origin: editor\n");

    const stale = await problemOf(
      service.append({
        principal: keyuser,
        transport: "rest",
        author: AUTHOR,
        number: 1,
        expectedHead: created.head,
        origin: "editor",
        changes: vertriebChange("Noch einmal"),
      }),
    );
    expect([stale.code, stale.details]).toEqual([
      "proposal_changed",
      { expected: created.head, actual: appended.head },
    ]);
    expect((await service.get(1))?.events.map((event) => event.type)).toEqual([
      "created",
      "committed",
    ]);
    expect(fixture.audit.map((event) => [event.ref, event.origin, event.old])).toEqual([
      ["proposal/1", "editor", created.head],
    ]);

    const missing = await problemOf(
      service.append({
        principal: keyuser,
        transport: "rest",
        author: AUTHOR,
        number: 9,
        expectedHead: appended.head,
        origin: "editor",
        changes: vertriebChange(),
      }),
    );
    expect(missing.code).toBe("proposal_not_found");
  });

  test("a reviewer may add commits, another keyuser may not, and closed proposals take none", async () => {
    const fixture = await setup();
    const { service } = fixture;
    const author = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
    const colleague = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
    const expert = await fixture.person([{ role: "expert" }]);
    const created = await fixture.seed(1, vertriebProposal(author.userId));
    const changes = vertriebChange("Vertrieb (Reviewer)");
    const foreign = await problemOf(
      service.append({
        principal: colleague,
        transport: "rest",
        author: AUTHOR,
        number: 1,
        expectedHead: created.head,
        origin: "editor",
        changes,
      }),
    );
    expect([foreign.code, foreign.details]).toEqual(["forbidden", { reason: "role" }]);

    const reviewed = await service.append({
      principal: expert,
      transport: "rest",
      author: AUTHOR,
      number: 1,
      expectedHead: created.head,
      origin: "review",
      changes: upsert({ "catalog/systems.c4v": `${SYSTEMS}// geprüft\n` }),
    });
    expect([reviewed.departments, reviewed.touchesCatalog]).toEqual([["org:vertrieb"], true]);
    // The reviewer's catalog change is now part of the proposal: the author is out of scope.
    const after = await problemOf(
      service.append({
        principal: author,
        transport: "rest",
        author: AUTHOR,
        number: 1,
        expectedHead: reviewed.head,
        origin: "editor",
        changes,
      }),
    );
    expect([after.code, after.details]).toEqual(["forbidden", { reason: "department" }]);

    await service.withdraw({ principal: author, transport: "rest", number: 1 });
    const closed = await problemOf(
      service.append({
        principal: expert,
        transport: "rest",
        author: AUTHOR,
        number: 1,
        expectedHead: reviewed.head,
        origin: "editor",
        changes,
      }),
    );
    expect(closed.code).toBe("proposal_not_open");
  });

  test("a creator whose scope ended cannot add commits", async () => {
    const fixture = await setup();
    const keyuser = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
    const created = await fixture.seed(1, vertriebProposal(keyuser.userId));
    await fixture.server.db
      .delete(roleAssignments)
      .where(eq(roleAssignments.userId, keyuser.userId));
    const ended = principalFromAuth(
      await loadAuthContext(fixture.server.db, keyuser.userId, "session"),
      "rest",
    );
    const refused = await problemOf(
      fixture.service.append({
        principal: ended,
        transport: "rest",
        author: AUTHOR,
        number: 1,
        expectedHead: created.head,
        origin: "form",
        changes: vertriebChange("Später"),
      }),
    );
    expect([refused.code, refused.details]).toEqual(["forbidden", { reason: "role" }]);
    // Moved to another department: the proposal's own change is out of scope now.
    await fixture.server.db
      .insert(roleAssignments)
      .values({ userId: keyuser.userId, role: "keyuser", department: "einkauf" });
    const moved = principalFromAuth(
      await loadAuthContext(fixture.server.db, keyuser.userId, "session"),
      "rest",
    );
    const elsewhere = await problemOf(
      fixture.service.append({
        principal: moved,
        transport: "rest",
        author: AUTHOR,
        number: 1,
        expectedHead: created.head,
        origin: "form",
        changes: upsert({ "departments/einkauf/einkauf.c4v": `${EINKAUF}// neu\n` }),
      }),
    );
    expect([elsewhere.code, elsewhere.details]).toEqual(["forbidden", { reason: "department" }]);
  });

  test("after main is merged into a keyuser proposal, the change is still departments/vertrieb/**", async () => {
    const fixture = await setup();
    const { service, repository } = fixture;
    const keyuser = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
    const created = await fixture.seed(1, vertriebProposal(keyuser.userId));
    // main moves on in the catalog; a refresh merges it into the proposal (as the proposal
    // refresh does, through the same GitWorkspace calls).
    const mainHead = await fixture.commitTo(
      "main",
      fixture.main,
      upsert({ "catalog/systems.c4v": `${SYSTEMS}system mes "MES" {\n  category mes\n}\n` }),
    );
    expect((await service.get(1))?.stale).toBe(true);
    const merge = await repository.mergeTree(created.head, mainHead);
    expect(merge.status).toBe("clean");
    const refreshed = await repository.commitMerge({
      ref: "proposal/1",
      expectedParent: created.head,
      mergeParent: mainHead,
      merge,
      author: AUTHOR,
      message: "Refresh",
    });
    if (refreshed.status !== "committed") throw new Error("refresh conflict");
    await fixture.server.db
      .update(proposals)
      .set({ baseCommit: mainHead })
      .where(eq(proposals.number, 1));

    // The git head wins over the stored one.
    const detail = await service.get(1);
    expect([detail?.head, detail?.stale]).toEqual([refreshed.commit, false]);
    expect((await service.list()).proposals.map((proposal) => proposal.head)).toEqual([
      refreshed.commit,
    ]);

    const appended = await service.append({
      principal: keyuser,
      transport: "rest",
      author: AUTHOR,
      number: 1,
      expectedHead: refreshed.commit,
      origin: "form",
      changes: upsert({ "departments/vertrieb/kunden.c4v": "// Kunden\n" }),
    });
    expect([appended.departments, appended.touchesCatalog]).toEqual([["org:vertrieb"], false]);
    const base = await repository.mergeBase("main", appended.head);
    expect((await repository.changedPaths(base, appended.head)).map((entry) => entry.path)).toEqual(
      ["departments/vertrieb/kunden.c4v", "departments/vertrieb/vertrieb.c4v"],
    );
    // What the proposal changes is the same: main's catalog change it merged in is not.
    const files = await service.changedFiles(1, { principal: keyuser, transport: "rest" });
    expect(files.map((entry) => entry.path)).toEqual([
      "departments/vertrieb/kunden.c4v",
      "departments/vertrieb/vertrieb.c4v",
    ]);
    expect(files[0]?.status).toBe("A");
  });
});

describe("grant-only principals", () => {
  // Two tests, not one: a create and an append through the service run about twenty git
  // processes each, which set a test's time on a loaded machine.
  test("a Vertrieb invitee proposes over the interview only, in its department", async () => {
    const fixture = await setup();
    const { service, main } = fixture;
    const viaInterview = await invitee(fixture, "interview");
    const request = {
      principal: viaInterview,
      transport: "interview" as const,
      author: AUTHOR,
      target: "main",
      baseCommit: main,
      title: "Interview Vertrieb",
      origin: "interview" as const,
      originRef: "interview-1",
    };
    const summary = await service.create({ ...request, changes: vertriebChange() });
    expect([summary.origin, summary.departments, summary.createdBy.id]).toEqual([
      "interview",
      ["org:vertrieb"],
      viaInterview.userId,
    ]);
    const [row] = await fixture.server.db
      .select({ originRef: proposals.originRef })
      .from(proposals);
    expect(row?.originRef).toBe("interview-1");

    const einkauf = await problemOf(
      service.create({
        ...request,
        changes: upsert({ "departments/einkauf/einkauf.c4v": `${EINKAUF}// x\n` }),
      }),
    );
    expect([einkauf.code, einkauf.details, einkauf.message]).toEqual([
      "forbidden",
      { reason: "department" },
      "The proposal changes files outside your departments",
    ]);
    const scenario = await fixture.commitTo(
      "scenario/plan",
      null,
      upsert({ ...BASE, "catalog/plan.c4v": "// Plan\n" }),
    );
    const offMain = await problemOf(
      service.create({
        ...request,
        target: "scenario/plan",
        baseCommit: scenario,
        changes: vertriebChange(),
      }),
    );
    expect([offMain.code, offMain.details, offMain.message]).toEqual([
      "forbidden",
      { reason: "ref" },
      "scenario/plan takes no proposal",
    ]);
    const overRest = await problemOf(
      service.create({
        ...request,
        principal: await invitee(fixture, "rest"),
        transport: "rest",
        changes: vertriebChange(),
      }),
    );
    expect([overRest.code, overRest.details]).toEqual(["forbidden", { reason: "role" }]);
  });

  test("a Vertrieb invitee adds nothing to its own interview proposal and never reviews", async () => {
    const fixture = await setup();
    const { service } = fixture;
    const viaInterview = await invitee(fixture, "interview");
    const keyuser = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
    const [own, other] = (await fixture.seedAll([
      {
        number: 1,
        ...vertriebProposal(viaInterview.userId),
        title: "Interview Vertrieb",
        origin: "interview",
      },
      { number: 2, createdBy: keyuser.userId, files: { [VERTRIEB_FILE]: VERTRIEB("Andere") } },
    ])) as [Seeded, Seeded];

    // After submit an Expert amends an interview proposal's files (ADR-0017): its
    // creator adds no commits, also over the interview with a live propose grant.
    const appended = await problemOf(
      service.append({
        principal: viaInterview,
        transport: "interview",
        author: AUTHOR,
        number: own.number,
        expectedHead: own.head,
        origin: "interview",
        changes: upsert({ "departments/vertrieb/kunden.c4v": "// Kunden\n" }),
      }),
    );
    expect([appended.code, appended.details]).toEqual(["forbidden", { reason: "role" }]);

    // Review actions: declining, withdrawing and adding to someone else's proposal are refused.
    const declined = await problemOf(
      service.decline({
        principal: viaInterview,
        transport: "interview",
        number: own.number,
        reason: "Nein",
      }),
    );
    expect([declined.code, declined.details, declined.message]).toEqual([
      "forbidden",
      { reason: "transport" },
      "A proposal is not merged here",
    ]);
    const withdrawn = await problemOf(
      service.withdraw({ principal: viaInterview, transport: "interview", number: own.number }),
    );
    expect([withdrawn.code, withdrawn.details]).toEqual(["forbidden", { reason: "role" }]);
    const foreign = await problemOf(
      service.append({
        principal: viaInterview,
        transport: "interview",
        author: AUTHOR,
        number: other.number,
        expectedHead: other.head,
        origin: "interview",
        changes: vertriebChange("Fremd"),
      }),
    );
    expect([foreign.code, foreign.details]).toEqual(["forbidden", { reason: "role" }]);
    const refs = await refsOf(fixture.server.repoPath);
    expect([refs.get("refs/heads/proposal/1"), refs.get("refs/heads/proposal/2")]).toEqual([
      own.head,
      other.head,
    ]);
  });
});

describe("get and list", () => {
  test("list pages newest first with filters; closed proposals keep their archived head", async () => {
    const fixture = await setup();
    const { service } = fixture;
    const vertrieb = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
    const einkauf = await fixture.person([{ role: "keyuser", department: "einkauf" }]);
    // #1 as a withdraw leaves it (archived, no branch): the close is the withdraw test's.
    const [first, second, third] = (await fixture.seedAll([
      {
        number: 1,
        ...vertriebProposal(vertrieb.userId),
        title: "Eins",
        closed: { status: "withdrawn" },
      },
      {
        number: 2,
        createdBy: einkauf.userId,
        title: "Zwei",
        files: { "departments/einkauf/einkauf.c4v": `${EINKAUF}// zwei\n` },
      },
      {
        number: 3,
        createdBy: vertrieb.userId,
        title: "Drei",
        files: { [VERTRIEB_FILE]: VERTRIEB("Drei") },
      },
    ])) as [Seeded, Seeded, Seeded];

    const all = await service.list();
    expect(all.nextCursor).toBeNull();
    expect(all.proposals.map((p) => [p.number, p.status, p.head])).toEqual([
      [3, "open", third.head],
      [2, "open", second.head],
      [1, "withdrawn", first.head],
    ]);

    const page1 = await service.list({ limit: 2 });
    expect(page1.proposals.map((p) => p.number)).toEqual([3, 2]);
    expect(page1.nextCursor).toBe("2");
    const page2 = await service.list({ limit: 2, cursor: page1.nextCursor ?? "" });
    expect([page2.proposals.map((p) => p.number), page2.nextCursor]).toEqual([[1], null]);

    const numbers = async (query: Parameters<ProposalService["list"]>[0]) =>
      (await service.list(query)).proposals.map((p) => p.number);
    expect(await numbers({ status: ["open"] })).toEqual([3, 2]);
    expect(await numbers({ department: ["org:einkauf"] })).toEqual([2]);
    expect(await numbers({ createdBy: vertrieb.userId })).toEqual([3, 1]);
    expect(await numbers({ createdBy: "not-a-uuid" })).toEqual([]);
    expect(await numbers({ target: ["scenario/x"] })).toEqual([]);
    expect(await numbers({ origin: ["form"], status: ["withdrawn"] })).toEqual([1]);
    expect((await problemOf(service.list({ cursor: "x" }))).code).toBe("bad_request");

    const closed = await service.get(1);
    expect([closed?.status, closed?.head, closed?.stale]).toEqual(["withdrawn", first.head, false]);
    expect(await service.get(42)).toBeNull();
  });
});

describe("list rows", () => {
  test("carry the change summary, the cached conflict, the open Rückfrage and who closed them", async () => {
    let mergeTrees = 0;
    const runner: GitRunner = {
      run: async (binary, gitDir, args, options) => {
        if (args.includes("merge-tree")) mergeTrees++;
        return processGitRunner.run(binary, gitDir, args, options);
      },
      start: processGitRunner.start,
    };
    const fixture = await setup({ runner });
    const { service, server } = fixture;
    const author = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
    const expert = await fixture.person([{ role: "expert" }]);
    const usage = (system: string) => ({ op: "addUsage", params: { system } }) as const;
    const einkaufFile = "departments/einkauf/einkauf.c4v";
    await fixture.seedAll([
      {
        number: 1,
        ...vertriebProposal(author.userId),
        closed: { status: "declined", reason: "Doppelt" },
      },
      { number: 2, ...vertriebProposal(author.userId), closed: { status: "withdrawn" } },
      {
        number: 3,
        createdBy: author.userId,
        files: {
          [einkaufFile]: `${EINKAUF}// drei
`,
        },
        operations: {
          operations: [],
          summaries: [usage("element:erp"), usage("element:crm"), usage("element:mes")],
          extraPaths: [],
        },
      },
      { number: 4, ...vertriebProposal(author.userId) },
    ]);
    // main moves on the Vertrieb file: #4 conflicts, #3 (Einkauf) merges clean.
    const moved = await fixture.commitTo("main", fixture.main, vertriebChange("Vertrieb Main"));
    // #5 starts on the new main: not stale, so no merge check.
    await seedProposals(server, [
      {
        number: 5,
        base: moved,
        createdBy: author.userId,
        files: {
          [einkaufFile]: `${EINKAUF}// fünf
`,
        },
      },
    ]);
    await service.addComment({
      principal: expert,
      transport: "rest",
      number: 4,
      body: "Bitte begründen",
      requestsChanges: true,
    });

    mergeTrees = 0;
    const rows = new Map((await service.list()).proposals.map((p) => [p.number, p]));
    expect(mergeTrees).toBe(2);
    const facts = (number: number) => {
      const { changeSummary, conflict, changesRequest, closedBy, closeReason } =
        rows.get(number) ?? {};
      return { changeSummary, conflict, changesRequest, closedBy, closeReason };
    };
    const none = {
      changeSummary: undefined,
      conflict: undefined,
      changesRequest: undefined,
      closedBy: undefined,
      closeReason: undefined,
    };
    const authorUser = { id: author.userId, displayName: null };
    expect(facts(1)).toEqual({ ...none, closedBy: authorUser, closeReason: "Doppelt" });
    expect(facts(2)).toEqual({ ...none, closedBy: authorUser });
    expect(facts(3)).toEqual({
      ...none,
      changeSummary: { summaries: [usage("element:erp"), usage("element:crm")], count: 3 },
      conflict: false,
    });
    expect(facts(4)).toEqual({
      ...none,
      conflict: true,
      changesRequest: {
        by: { id: expert.userId, displayName: null },
        at: expect.any(String),
      },
    });
    expect(facts(5)).toEqual({ ...none, conflict: false });
    expect([rows.get(3)?.stale, rows.get(5)?.stale]).toEqual([true, false]);

    // Both heads unchanged: the outcomes come from the cache, no git merge.
    await service.list();
    expect(mergeTrees).toBe(2);
  });
});

describe("withdraw and decline", () => {
  test("archive the head, delete the branch, close the row and record intent before git", async () => {
    // A close runs about ten git processes, and their count sets this test's time on a loaded
    // machine (no wait: the service holds no transaction while git runs). So it checks
    // refs with one `for-each-ref` and the timeline in the database, never through `service.get`.
    // Records which events exist whenever git writes an archive ref or deletes a branch.
    const seen: string[][] = [];
    let fixture: Fixture | undefined;
    const runner: GitRunner = {
      run: async (binary, gitDir, args, options) => {
        const input = typeof options?.input === "string" ? options.input : "";
        const named = [...args, input].some((arg) => arg.includes("proposal/1"));
        if (fixture && args[0] === "update-ref" && named) {
          seen.push(await storedEventTypes(fixture, 1));
        }
        return processGitRunner.run(binary, gitDir, args, options);
      },
      start: processGitRunner.start,
    };
    fixture = await setup({ runner });
    const { service } = fixture;
    const author = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
    const expert = await fixture.person([{ role: "expert" }]);
    const [first, second] = (await fixture.seedAll([
      { number: 1, ...vertriebProposal(author.userId) },
      { number: 2, createdBy: author.userId, files: { [VERTRIEB_FILE]: VERTRIEB("Zwei") } },
    ])) as [Seeded, Seeded];
    fixture.audit.length = 0;
    seen.length = 0;

    const foreign = await problemOf(
      service.withdraw({ principal: expert, transport: "rest", number: 1 }),
    );
    expect([foreign.code, foreign.details]).toEqual(["forbidden", { reason: "role" }]);
    const byKeyuser = await problemOf(
      service.decline({ principal: author, transport: "rest", number: 2, reason: "Nein" }),
    );
    // ADR-0051: it changes more than documents.
    expect([byKeyuser.code, byKeyuser.details]).toEqual([
      "forbidden",
      { reason: "role", expertsOnly: "content" },
    ]);

    const withdrawn = await service.withdraw({ principal: author, transport: "rest", number: 1 });
    expect([withdrawn.status, withdrawn.head]).toEqual(["withdrawn", first.head]);
    // The archive ref and the branch deletion: one ref transaction, after the intent.
    expect(seen).toEqual([["created", "close_intent"]]);
    const refs = await refsOf(fixture.server.repoPath);
    expect([...refs.keys()].filter((ref) => ref.startsWith("refs/heads/"))).toEqual([
      "refs/heads/main",
      "refs/heads/proposal/2",
    ]);
    expect(refs.get(archiveRefOf(1))).toBe(first.head);
    expect((await timelineOf(fixture, 1)).map((event) => [event.type, event.actor])).toEqual([
      ["created", author.userId],
      ["withdrawn", author.userId],
    ]);
    expect(fixture.audit).toEqual([
      {
        type: "ref-update",
        actor: { userId: author.userId, tokenId: null, transport: "rest" },
        origin: "review",
        ref: "proposal/1",
        old: first.head,
        new: null,
        paths: [],
      },
    ]);
    expect(
      (await problemOf(service.withdraw({ principal: author, transport: "rest", number: 1 }))).code,
    ).toBe("proposal_not_open");

    const declined = await service.decline({
      principal: expert,
      transport: "rest",
      number: 2,
      reason: " Doppelt ",
    });
    expect(declined.status).toBe("declined");
    const [row] = await fixture.server.db.select().from(proposals).where(eq(proposals.number, 2));
    expect([row?.closedBy, row?.closeReason, row?.headCommit]).toEqual([
      expert.userId,
      "Doppelt",
      second.head,
    ]);
    expect((await timelineOf(fixture, 2)).at(-1)).toEqual({
      type: "declined",
      actor: expert.userId,
      data: { reason: "Doppelt" },
    });
  });

  test("a failed git write removes the close intent and leaves the proposal open", async () => {
    const fixture = await setup();
    const { service, repository } = fixture;
    const author = await fixture.person([{ role: "keyuser", department: "vertrieb" }]);
    const created = await fixture.seed(1, vertriebProposal(author.userId));
    // An archive ref of #1 at another commit (it can never be overwritten).
    await writeCommits(fixture.server.repoPath, [{ ref: archiveRefOf(1), at: fixture.main }]);
    await expect(
      service.withdraw({ principal: author, transport: "rest", number: 1 }),
    ).rejects.toThrow(/archive ref/);
    expect(await storedEventTypes(fixture, 1)).toEqual(["created"]);
    expect((await service.get(1))?.status).toBe("open");
    expect(await repository.resolve("proposal/1")).toBe(created.head);
  });
});

describe("reconcile", () => {
  test("repairs open rows without a branch: never created, close intent, merged, declined", async () => {
    const fixture = await setup();
    const { server, main } = fixture;
    const db = server.db;
    const userId = await userWith(server, [{ role: "expert" }]);
    const row = (number: number) => ({
      number,
      title: `#${number}`,
      targetRef: "main",
      ref: `proposal/${number}`,
      baseCommit: main,
      headCommit: main,
      origin: "editor" as const,
      createdBy: userId,
    });
    // 1: the create crashed before git; 2: a decline crashed after archiving and deleting;
    // 3: merged (its trailer is on main) but the database is older; 4: a partial restore:
    // the row is newer than the repository; 5: open with its branch, untouched.
    for (const number of [1, 2, 3, 4, 5]) await insertProposal(db, row(number));
    for (const number of [2, 3, 4, 5]) {
      await insertEvent(db, { number, type: "created", actor: userId, data: { commit: main } });
    }
    await insertEvent(db, {
      number: 2,
      type: "close_intent",
      actor: userId,
      data: { status: "declined", reason: "Doppelt" },
    });
    const [, merge] = (await writeCommits(server.repoPath, [
      { ref: archiveRefOf(2), at: main },
      {
        ref: "main",
        parent: main,
        files: { "catalog/more.c4v": "// mehr\n" },
        author: AUTHOR,
        message: "Merge #3\n\nC4visual-Proposal: 3\nC4visual-Origin: merge",
      },
      { ref: "proposal/5", at: main },
    ])) as [string, string, string];

    expect(await server.app.proposals.reconcile()).toEqual({
      deleted: [1],
      closed: [
        { number: 2, status: "declined", reconciled: false },
        { number: 3, status: "merged", reconciled: true },
        { number: 4, status: "declined", reconciled: true },
      ],
    });
    const rows = await db.select().from(proposals).orderBy(proposals.number);
    expect(rows.map((r) => [r.number, r.status])).toEqual([
      [2, "declined"],
      [3, "merged"],
      [4, "declined"],
      [5, "open"],
    ]);
    expect([rows[0]?.closedBy, rows[0]?.closeReason]).toEqual([userId, "Doppelt"]);
    expect(rows[1]?.mergeCommit).toBe(merge);
    // The timelines from the stored events (`ProposalService.get` runs git).
    const stored = async (number: number) =>
      (
        await db
          .select()
          .from(proposalEvents)
          .where(eq(proposalEvents.number, number))
          .orderBy(proposalEvents.id)
      ).map((event) => [event.type, event.actor, event.data]);
    expect(await stored(2)).toEqual([
      ["created", userId, { commit: main }],
      ["close_intent", userId, { status: "declined", reason: "Doppelt" }],
      ["declined", userId, expect.anything()],
    ]);
    expect(await stored(3)).toEqual([
      ["created", userId, { commit: main }],
      ["reconciled", null, { status: "merged" }],
    ]);
    expect((await stored(4)).at(-1)).toEqual(["reconciled", null, { status: "declined" }]);
    // The API names the merge commit it found: the review reads the texts there.
    const last = async (number: number) => (await server.app.proposals.get(number))?.events.at(-1);
    expect(await last(3)).toMatchObject({ type: "reconciled", status: "merged", commit: merge });
    expect(await last(4)).toEqual({
      type: "reconciled",
      status: "declined",
      at: expect.any(String),
      by: null,
    });
    // A second run finds nothing to do.
    expect(await server.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
  });

  test("a partial restore: heads missing from the repository fall back to commits it has, archived", async () => {
    const fixture = await setup();
    const { server, repository, main } = fixture;
    const db = server.db;
    const userId = await userWith(server, [{ role: "expert" }]);
    // The database is newer than the bundle: commits it names never reached the restore.
    const lost = (digit: string) => digit.repeat(40);
    const row = (number: number, headCommit: string, baseCommit = main) => ({
      number,
      title: `#${number}`,
      targetRef: "main",
      ref: `proposal/${number}`,
      baseCommit,
      headCommit,
      origin: "editor" as const,
      createdBy: userId,
    });
    // 1: two commits, the newer one lost; 2: merged, its head and the stored head lost, but the
    // merge commit on main names the head as its second parent; 3: no commit of it is in the
    // repository, only its base (main), which never stands in for its head.
    // Each head off main on no branch, as a close leaves it; #2's merge commit on main.
    const [first, merged, mergeCommit] = (await writeCommits(server.repoPath, [
      { ref: null, parent: main, files: { "catalog/a.c4v": "// lost\n" }, author: AUTHOR },
      { ref: null, parent: main, files: { "catalog/b.c4v": "// lost\n" }, author: AUTHOR },
      {
        ref: "main",
        parent: main,
        merge: 1,
        files: { "catalog/b.c4v": "// lost\n" },
        author: AUTHOR,
        message: "Merge #2\n\nC4visual-Proposal: 2\nC4visual-Origin: merge",
      },
    ])) as [string, string, string];
    await insertProposal(db, row(1, lost("a")));
    await insertEvent(db, { number: 1, type: "created", actor: userId, data: { commit: first } });
    await insertEvent(db, {
      number: 1,
      type: "committed",
      actor: userId,
      data: { commit: lost("a"), origin: "editor" },
    });
    await insertProposal(db, row(2, lost("b")));
    await insertEvent(db, {
      number: 2,
      type: "created",
      actor: userId,
      data: { commit: lost("c") },
    });
    await insertProposal(db, row(3, lost("d")));
    await insertEvent(db, {
      number: 3,
      type: "created",
      actor: userId,
      data: { commit: lost("d") },
    });

    expect(await server.app.proposals.reconcile()).toEqual({
      deleted: [],
      closed: [
        { number: 1, status: "declined", reconciled: true },
        { number: 2, status: "merged", reconciled: true },
        { number: 3, status: "declined", reconciled: true },
      ],
    });
    const rows = await db.select().from(proposals).orderBy(proposals.number);
    expect(rows.map((r) => [r.number, r.status, r.headCommit, r.mergeCommit])).toEqual([
      [1, "declined", first, null],
      [2, "merged", merged, mergeCommit],
      [3, "declined", lost("d"), null],
    ]);
    // 3 keeps its missing head: never its base, so it is not shown as a proposal without changes.
    // The review of closed proposals at their archive refs, and of one whose head is missing:
    // test/proposal-review.test.ts.
    expect(await repository.listArchiveRefs("refs/archive/proposal/")).toEqual([
      { ref: archiveRefOf(1), commit: first },
      { ref: archiveRefOf(2), commit: merged },
    ]);
    expect(await server.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
  });

  test("a partial restore: closed rows without an archive ref get it back from commits the repository has", async () => {
    const fixture = await setup();
    const { server, repository, main } = fixture;
    const db = server.db;
    const userId = await userWith(server, [{ role: "expert" }]);
    // The bundle is older than these closes: no archive refs, and the proposals the bundle
    // still had open left their branches behind.
    const lost = (digit: string) => digit.repeat(40);
    const row = (
      number: number,
      status: "declined" | "withdrawn" | "merged",
      headCommit: string,
    ) => ({
      number,
      title: `#${number}`,
      targetRef: "main",
      ref: `proposal/${number}`,
      baseCommit: main,
      headCommit,
      status,
      origin: "editor" as const,
      createdBy: userId,
    });
    const kept = (path: string) => ({ [path]: "// kept\n" });
    // 1: withdrawn at the head its branch still has; 2: declined after a commit the bundle lacks,
    // its branch at the commit before; 3: no commit of it in the repository; 4: archived as it
    // should be; 5: its stored head kept, but its branch moved elsewhere.
    const [first, second, , fifth] = (await writeCommits(server.repoPath, [
      { ref: "proposal/1", parent: main, files: kept("catalog/a.c4v"), author: AUTHOR },
      { ref: "proposal/2", parent: main, files: kept("catalog/b.c4v"), author: AUTHOR },
      { ref: archiveRefOf(4), at: main },
      { ref: "scratch-5", parent: main, files: kept("catalog/c.c4v"), author: AUTHOR },
      { ref: "proposal/5", at: main },
    ])) as [string, string, string, string, string];
    await insertProposal(db, row(1, "withdrawn", first));
    await insertEvent(db, { number: 1, type: "created", actor: userId, data: { commit: first } });
    await insertProposal(db, row(2, "declined", lost("a")));
    await insertEvent(db, { number: 2, type: "created", actor: userId, data: { commit: second } });
    await insertEvent(db, {
      number: 2,
      type: "committed",
      actor: userId,
      data: { commit: lost("a"), origin: "editor" },
    });
    await insertProposal(db, row(3, "withdrawn", lost("b")));
    await insertEvent(db, {
      number: 3,
      type: "created",
      actor: userId,
      data: { commit: lost("b") },
    });
    await insertProposal(db, row(4, "merged", main));
    await insertProposal(db, row(5, "declined", fifth));

    // Closed rows are no report entry: their status stays.
    expect(await server.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
    const rows = await db.select().from(proposals).orderBy(proposals.number);
    expect(rows.map((r) => [r.number, r.status, r.headCommit])).toEqual([
      [1, "withdrawn", first],
      [2, "declined", second],
      [3, "withdrawn", lost("b")],
      [4, "merged", main],
      [5, "declined", fifth],
    ]);
    const archives = await repository.listArchiveRefs("refs/archive/proposal/");
    expect(archives).toEqual([
      { ref: archiveRefOf(1), commit: first },
      { ref: archiveRefOf(2), commit: second },
      { ref: archiveRefOf(4), commit: main },
      { ref: archiveRefOf(5), commit: fifth },
    ]);
    // A branch at the archived head goes, as a close deletes it; one elsewhere is left for an admin.
    const branches = (await repository.listBranches()).map((branch) => branch.name);
    expect(branches.filter((name) => name.startsWith("proposal/"))).toEqual(["proposal/5"]);
    // Each deletion is the server's ref update; the archive refs are not audited.
    const deletion = (number: number, old: string): RefUpdateEvent => ({
      type: "ref-update",
      actor: null,
      origin: "review",
      ref: `proposal/${number}`,
      old,
      new: null,
      paths: [],
    });
    expect(fixture.audit).toEqual([deletion(1, first), deletion(2, second)]);
    // 2 is archived at the commit the repository has, 3 still has no head; their reviews:
    // test/proposal-review.test.ts. A second run changes nothing.
    expect(await server.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
    expect(await repository.listArchiveRefs("refs/archive/proposal/")).toEqual(archives);
    expect(fixture.audit).toHaveLength(2);
  });

  test("a partial restore: a merged row archives its merge's second parent; one with no commit left logs one error", async () => {
    const fixture = await setup();
    const { server, repository, main } = fixture;
    const db = server.db;
    const userId = await userWith(server, [{ role: "expert" }]);
    // The bundle is older than the database: both rows lost their archive refs, their
    // stored heads and the commits of their timelines.
    const lost = (digit: string) => digit.repeat(40);
    const closedAt = new Date();
    const row = (number: number, headCommit: string, mergeCommit: string | null) => ({
      number,
      title: `#${number}`,
      targetRef: "main",
      ref: `proposal/${number}`,
      baseCommit: main,
      headCommit,
      origin: "editor" as const,
      createdBy: userId,
      ...(mergeCommit === null
        ? { status: "declined" as const, closedAt }
        : { status: "merged" as const, mergedAt: closedAt, mergeCommit }),
    });
    // 1: merged; only the merge commit on main names the head it merged (its second parent). The
    // restore left its branch at that head, which goes as a merge's close deletes it.
    const keptFile = { "catalog/a.c4v": "// kept\n" };
    const [mergedHead, merge] = (await writeCommits(server.repoPath, [
      { ref: "proposal/1", parent: main, files: keptFile, author: AUTHOR },
      {
        ref: "main",
        parent: main,
        merge: 0,
        files: keptFile,
        author: AUTHOR,
        message: "Merge #1\n\nC4visual-Proposal: 1\nC4visual-Origin: merge",
      },
    ])) as [string, string];
    await insertProposal(db, row(1, lost("a"), merge));
    await insertEvent(db, {
      number: 1,
      type: "created",
      actor: userId,
      data: { commit: lost("b") },
    });
    // 2: declined; no commit of it is in the repository, only its base.
    await insertProposal(db, row(2, lost("c"), null));
    await insertEvent(db, {
      number: 2,
      type: "created",
      actor: userId,
      data: { commit: lost("c") },
    });
    const eventsBefore = await db.select().from(proposalEvents);
    const errorsOf = (from: number) =>
      server.logs
        .slice(from)
        .map((line) => JSON.parse(line))
        .filter((line) => line.level >= 50)
        .map((line) => [line.number, line.msg]);
    const unrecoverable = [
      2,
      "reconcile: no commit of the proposal is in the repository; an admin must restore it",
    ];

    let logsBefore = server.logs.length;
    expect(await server.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
    const rows = await db.select().from(proposals).orderBy(proposals.number);
    expect(rows.map((r) => [r.number, r.status, r.headCommit, r.mergeCommit])).toEqual([
      [1, "merged", mergedHead, merge],
      [2, "declined", lost("c"), null],
    ]);
    expect(await repository.listArchiveRefs("refs/archive/proposal/")).toEqual([
      { ref: archiveRefOf(1), commit: mergedHead },
    ]);
    // No timeline event, never the base archived, and one error, for 2 alone.
    expect(await db.select().from(proposalEvents)).toEqual(eventsBefore);
    expect(errorsOf(logsBefore)).toEqual([unrecoverable]);
    // 1's branch deletion is the server's ref update with a merge's origin.
    expect(await repository.resolve("proposal/1")).toBeNull();
    const deletion: RefUpdateEvent = {
      type: "ref-update",
      actor: null,
      origin: "merge",
      ref: "proposal/1",
      old: mergedHead,
      new: null,
      paths: [],
    };
    expect(fixture.audit).toEqual([deletion]);
    // The next startup tells an admin again, once, and audits nothing more.
    logsBefore = server.logs.length;
    await server.app.proposals.reconcile();
    expect(errorsOf(logsBefore)).toEqual([unrecoverable]);
    expect(await repository.resolve(archiveRefOf(2))).toBeNull();
    expect(fixture.audit).toEqual([deletion]);
  });

  test("repairs open rows with a branch: a close or a create that crashed halfway", async () => {
    const fixture = await setup();
    const { server, main } = fixture;
    const db = server.db;
    const userId = await userWith(server, [{ role: "expert" }]);
    const row = (number: number) => ({
      number,
      title: `#${number}`,
      targetRef: "main",
      ref: `proposal/${number}`,
      baseCommit: main,
      headCommit: main,
      origin: "editor" as const,
      createdBy: userId,
    });
    const intent = {
      type: "close_intent" as const,
      actor: userId,
      data: { status: "withdrawn", tokenId: null, transport: "rest" },
    };
    // 1: a withdraw crashed after archiving the head and before deleting the branch; 2: the same,
    // but the author added a commit since, so the archive ref holds another commit; 3: a create
    // crashed after its branch and before its first commit; 4: open and untouched.
    for (const number of [1, 2, 3, 4]) await insertProposal(db, row(number));
    const [head1, head2] = (await writeCommits(server.repoPath, [
      { ref: "proposal/1", parent: null, files: { ...BASE, "a.c4v": "// 1\n" }, author: AUTHOR },
      { ref: "proposal/2", parent: null, files: { ...BASE, "b.c4v": "// 2\n" }, author: AUTHOR },
      { ref: "proposal/3", at: main },
      { ref: "proposal/4", at: main },
      { ref: archiveRefOf(1), at: 0 },
      { ref: archiveRefOf(2), at: main },
    ])) as [string, string, string, string, string, string];
    for (const number of [1, 2, 4]) {
      await insertEvent(db, { number, type: "created", actor: userId, data: { commit: main } });
    }
    await insertEvent(db, { number: 1, ...intent });
    await insertEvent(db, { number: 2, ...intent });
    await insertEvent(db, { number: 2, type: "committed", actor: userId, data: { commit: head2 } });

    expect(await server.app.proposals.reconcile()).toEqual({
      deleted: [3],
      closed: [{ number: 1, status: "withdrawn", reconciled: false }],
    });
    const rows = await db.select().from(proposals).orderBy(proposals.number);
    expect(rows.map((r) => [r.number, r.status, r.headCommit])).toEqual([
      [1, "withdrawn", head1],
      [2, "open", main],
      [4, "open", main],
    ]);
    expect(rows[0]?.closedBy).toBe(userId);
    const refs = await refsOf(server.repoPath);
    expect([1, 2, 3, 4].map((number) => refs.get(`refs/heads/proposal/${number}`) ?? null)).toEqual(
      [null, head2, null, main],
    );
    expect(refs.get(archiveRefOf(1))).toBe(head1);
    expect((await server.app.proposals.get(1))?.events.map((event) => event.type)).toEqual([
      "created",
      "withdrawn",
    ]);
    // The close's branch deletion is audited as the closer's, over the transport the intent
    // names; then the crashed create's as the server's, with the create's origin.
    expect(fixture.audit).toEqual([
      {
        type: "ref-update",
        actor: { userId, tokenId: null, transport: "rest" },
        origin: "review",
        ref: "proposal/1",
        old: head1,
        new: null,
        paths: [],
      },
      {
        type: "ref-update",
        actor: null,
        origin: "editor",
        ref: "proposal/3",
        old: main,
        new: null,
        paths: [],
      },
    ]);
    expect(await server.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
    expect(fixture.audit).toHaveLength(2);
  });

  test("a reconcile deletion that loses its compare-and-swap records no audit event", async () => {
    const fixture = await setup();
    const { server, repository, main } = fixture;
    const db = server.db;
    const userId = await userWith(server, [{ role: "expert" }]);
    const row = (number: number, status: "open" | "declined", headCommit: string) => ({
      number,
      title: `#${number}`,
      targetRef: "main",
      ref: `proposal/${number}`,
      baseCommit: main,
      headCommit,
      status,
      origin: "editor" as const,
      createdBy: userId,
    });
    // 1: a create crashed before its first commit (e); 2: declined, its branch and no archive ref
    // left by a partial restore (g). Both branches move before the deletion's compare-and-swap.
    const [, second] = (await writeCommits(server.repoPath, [
      { ref: "proposal/1", at: main },
      {
        ref: "proposal/2",
        parent: main,
        files: { "catalog/b.c4v": "// kept\n" },
        author: AUTHOR,
      },
    ])) as [string, string];
    await insertProposal(db, row(1, "open", main));
    await insertProposal(db, row(2, "declined", second));
    await insertEvent(db, { number: 2, type: "created", actor: userId, data: { commit: second } });
    const moved = "f".repeat(40);
    const conflict = vi
      .spyOn(GitWorkspace.prototype, "deleteBranch")
      .mockImplementation(async (name, expected) => ({
        status: "conflict",
        ref: `refs/heads/${name}`,
        expected,
        actual: moved,
      }));
    try {
      expect(await server.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
      expect(conflict).toHaveBeenCalledTimes(2);
    } finally {
      conflict.mockRestore();
    }
    expect(fixture.audit).toEqual([]);
    expect(await repository.resolve("proposal/1")).toBe(main);
    expect(await repository.resolve("proposal/2")).toBe(second);
  });

  test("a crashed close finished at startup leaves one audit event, the server's when its intent names no actor", async () => {
    const fixture = await setup();
    const { server, main } = fixture;
    const db = server.db;
    const userId = await userWith(server, [{ role: "expert" }]);
    // 1: a decline whose intent names nobody, archived and deleted; 2: a withdraw whose intent
    // predates the token and transport, archived and deleted; 3: a decline whose intent names
    // nobody, archived but its branch not yet deleted.
    for (const number of [1, 2, 3]) {
      await insertProposal(db, {
        number,
        title: `#${number}`,
        targetRef: "main",
        ref: `proposal/${number}`,
        baseCommit: main,
        headCommit: main,
        origin: "editor",
        createdBy: userId,
      });
      await insertEvent(db, { number, type: "created", actor: userId, data: { commit: main } });
    }
    const intent = (number: number, actor: string | null, data: Record<string, unknown>) =>
      insertEvent(db, { number, type: "close_intent", actor, data });
    await intent(1, null, { status: "declined", reason: "Doppelt" });
    await intent(2, userId, { status: "withdrawn" });
    await intent(3, null, { status: "declined", reason: "Veraltet" });
    const [head3] = (await writeCommits(server.repoPath, [
      { ref: "proposal/3", parent: null, files: { ...BASE, "c.c4v": "// 3\n" }, author: AUTHOR },
      { ref: archiveRefOf(1), at: main },
      { ref: archiveRefOf(2), at: main },
      { ref: archiveRefOf(3), at: 0 },
    ])) as [string, string, string, string];

    expect(await server.app.proposals.reconcile()).toEqual({
      deleted: [],
      closed: [
        { number: 1, status: "declined", reconciled: false },
        { number: 2, status: "withdrawn", reconciled: false },
        { number: 3, status: "declined", reconciled: false },
      ],
    });
    expect((await refsOf(server.repoPath)).get("refs/heads/proposal/3")).toBeUndefined();
    // One branch deletion each, by the server itself: no intent names an actor and a transport.
    const deletion = (number: number, old: string): RefUpdateEvent => ({
      type: "ref-update",
      actor: null,
      origin: "review",
      ref: `proposal/${number}`,
      old,
      new: null,
      paths: [],
    });
    expect(fixture.audit).toEqual([deletion(1, main), deletion(2, main), deletion(3, head3)]);
    // The timeline keeps the closer the intent names.
    const rows = await db.select().from(proposals).orderBy(proposals.number);
    expect(rows.map((r) => [r.number, r.status, r.closedBy])).toEqual([
      [1, "declined", null],
      [2, "withdrawn", userId],
      [3, "declined", null],
    ]);
    // A second run finds nothing to do and audits nothing.
    expect(await server.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
    expect(fixture.audit).toHaveLength(3);
  });

  test("runs when the server gets ready", async () => {
    const fixture = await setup();
    const userId = await userWith(fixture.server, [{ role: "expert" }]);
    await insertProposal(fixture.server.db, {
      title: "Halb",
      targetRef: "main",
      ref: "proposal/1",
      baseCommit: fixture.main,
      headCommit: fixture.main,
      origin: "editor",
      createdBy: userId,
    });
    const restarted = await startServer({
      database: fixture.server,
      config: { repoPath: fixture.server.repoPath },
    });
    await restarted.app.ready();
    expect(await restarted.db.select().from(proposals)).toEqual([]);
  });
});

test("the server refuses git older than 2.38", async () => {
  const fixture = await setup();
  const runnerFor = (version: string): GitRunner => ({
    run: async (binary, gitDir, args, options) =>
      args[0] === "version"
        ? { stdout: Buffer.from(`git version ${version}\n`), stderr: "", exitCode: 0 }
        : processGitRunner.run(binary, gitDir, args, options),
    start: processGitRunner.start,
  });
  const old = await GitWorkspace.open(fixture.server.repoPath, { runner: runnerFor("2.37.3") });
  await expect(requireSupportedGit(old)).rejects.toThrow(GitTooOldError);
  await expect(requireSupportedGit(old)).rejects.toThrow(/2\.38 or newer.*2\.37\.3/);
  const current = await GitWorkspace.open(fixture.server.repoPath, { runner: runnerFor("2.38.0") });
  await expect(requireSupportedGit(current)).resolves.toBeUndefined();
});
