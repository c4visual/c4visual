import {
  MergeConflictDetails,
  MergeProposalResponse,
  ProposalActivity,
  ProposalDetail,
  ProposalReview,
  ProposalsResponse,
  type RefInfo,
  RefsResponse,
} from "@c4visual/api-contract";
import type { RenamedKeys } from "@c4visual/model";
import { type GitRunner, type GitWorkspace, processGitRunner } from "@c4visual/workspace";
import { and, desc, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { describe, expect, test, vi } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { loadAuthContext } from "../src/auth/grants.ts";
import { type Principal, principalFromAuth } from "../src/auth/permissions.ts";
import { proposalEvents, proposals, users } from "../src/db/schema.ts";
import type { CompileFunction } from "../src/model/model-service.ts";
import { archiveRefOf, STUCK_CLOSE_LIST_BACKOFF_MS } from "../src/proposals/proposal-service.ts";
import { insertEvent, insertProposal } from "../src/proposals/store.ts";
import type { RefUpdateEvent } from "../src/write/audit.ts";
import { PROPOSAL_TRAILER } from "../src/write/trailers.ts";
import {
  proposalCommit,
  refsOf,
  seedProposal,
  useSeededRepository,
  writeCommit,
  writeCommits,
} from "./git-seed.ts";
import { useHeldApprovals } from "./held-approvals.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { countingCompile, UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// Merging a proposal (ADR-0023 "Merge") over REST on real git and PGlite: one merge commit by the
// Expert with the parents [target head, proposal head] and the trailers, compare-and-swap on both
// reviewed heads, the refusals (conflicts, a `.bpmn` changed on both sides, new errors, moved
// heads, closed proposals), two Experts at once, roles and token scopes, a half-done merge
// finished by the merge's own retry or the next read (the list, the activity, the conflicts
// and the refresh preview too; the refs), the next write or the startup
// reconcile, and the merge compile served from the cache.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });
useHeldApprovals();

const startServer = useTestServer({ warm: true, compiles: true });

const SYSTEMS = 'system erp "ERP" {\n  category erp\n}\n\nsystem crm "CRM" {\n  category crm\n}\n';
const VERTRIEB = (name = "Vertrieb", uses = "erp") =>
  `department vertrieb "${name}" {\n  uses ${uses}\n}\n`;
const EINKAUF = (name = "Einkauf") => `department einkauf "${name}" {\n  uses erp\n}\n`;
const VERTRIEB_FILE = "departments/vertrieb/vertrieb.c4v";
const EINKAUF_FILE = "departments/einkauf/einkauf.c4v";
const BPMN_FILE = "departments/vertrieb/o2c.bpmn";

const BPMN = (first = "Angebot", last = "Ende") => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="defs" targetNamespace="https://example.invalid/bpmn">
  <bpmn:process id="o2c" isExecutable="false">
    <bpmn:startEvent id="start" name="Start" />
    <bpmn:task id="angebot" name="${first}" />
    <bpmn:task id="auftrag" name="Auftrag" />
    <bpmn:task id="lieferung" name="Lieferung" />
    <bpmn:endEvent id="end" name="${last}" />
  </bpmn:process>
</bpmn:definitions>
`;

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": SYSTEMS,
  [EINKAUF_FILE]: EINKAUF(),
  [VERTRIEB_FILE]: VERTRIEB(),
};

const AUTHOR = { name: "Vera Vertrieb", email: "vera@example.invalid" };
const EXPERT = { name: "Erika Expert", email: "erika@example.invalid" };

// Every test copies one of these: `main` holds BASE, or BASE and a `.bpmn`.
const seededBase = useSeededRepository(
  [{ ref: "main", parent: null, files: BASE, author: AUTHOR }],
  { answerRepeats: true },
);
const seededWithBpmn = useSeededRepository(
  [{ ref: "main", parent: null, files: { ...BASE, [BPMN_FILE]: BPMN() }, author: AUTHOR }],
  { answerRepeats: true },
);

// The half-done merges of "crash", seeded: a real merge to get there costs a test about
// thirty git processes and two compiles. Proposal 1 changes Vertrieb, its merge commit is on main;
// in `seededHalfMerged` its head is archived too (an older version's close, which wrote the
// archive ref before the branch deletion, failed at the deletion), in `seededMergedUnarchived`
// not (the close's ref transaction failed). Proposal 2 (Einkauf) is open beside it.
const HALF_MERGED = { [VERTRIEB_FILE]: VERTRIEB("Vertrieb neu") };
const halfMergedSeed = (archived: boolean) => [
  { ref: "main", parent: null, files: BASE, author: AUTHOR },
  proposalCommit({ number: 1, parent: 0, files: HALF_MERGED, author: AUTHOR }),
  {
    ref: "main",
    parent: 0,
    merge: 1,
    files: HALF_MERGED,
    author: EXPERT,
    message: mergeMessage(1),
  },
  proposalCommit({
    number: 2,
    parent: 0,
    files: { [EINKAUF_FILE]: EINKAUF("Einkauf neu") },
    author: AUTHOR,
  }),
  ...(archived ? [{ ref: archiveRefOf(1), at: 1 }] : []),
];
const seededHalfMerged = useSeededRepository(halfMergedSeed(true), { answerRepeats: true });
const seededMergedUnarchived = useSeededRepository(halfMergedSeed(false), { answerRepeats: true });

interface Answer {
  readonly status: number;
  readonly body: { code?: string; details?: unknown } & Record<string, unknown>;
}

/** The commits refs point to (`null`: no such ref). */
interface Heads {
  readonly main: string | null;
  readonly branch: string | null;
  readonly archive: string | null;
}

interface Fixture {
  readonly server: TestServer;
  readonly app: FastifyInstance;
  readonly repository: GitWorkspace;
  /** The first commit of the seed: `main` before a test moves it. */
  readonly main: string;
  /** The ids of the seed's commits and refs, in order. */
  readonly seeded: readonly string[];
  /** The keyuser of Vertrieb and Einkauf who proposes, and their session. */
  readonly keyuser: Principal;
  readonly keyuserCookie: string;
  /** An Expert (Erika) and their session. */
  readonly expertId: string;
  readonly expertCookie: string;
  /** The audit port's ref updates. */
  readonly audit: RefUpdateEvent[];
  /** Commits files onto a branch with git alone (one process, no gate), returns the commit. */
  commitTo(ref: string, parent: string, files: Record<string, string>): Promise<string>;
  /**
   * The keyuser's next proposal on the seeded `main` (or `base`): one commit with `files` and
   * the `C4visual-Renamed-Key` trailers of `renamedKeys`, written as the service's create leaves
   * it but without the service (`seedProposal`: one git process instead of about twenty).
   */
  propose(
    files: Record<string, string>,
    options?: { base?: string; renamedKeys?: RenamedKeys },
  ): Promise<{ number: number; head: string }>;
  /** `POST /api/v1/proposals/:number/merge` as Erika (or with `headers`). */
  merge(number: number, body: object, headers?: Record<string, string>): Promise<Answer>;
  /** The stored event types of a proposal, close intents included. */
  storedEvents(number: number): Promise<string[]>;
  /** `main`, the branch and the archive ref of proposal `number`, from one git listing. */
  heads(number: number): Promise<Heads>;
}

async function setup(
  options: {
    compile?: CompileFunction;
    seed?: "bpmn" | "half-merged" | "merged-unarchived";
    runner?: GitRunner;
    /** The app's clock (`deps.now`), for the listings' backoff of a stuck close. */
    now?: () => Date;
  } = {},
): Promise<Fixture> {
  const audit: RefUpdateEvent[] = [];
  const seeded = {
    base: seededBase,
    bpmn: seededWithBpmn,
    "half-merged": seededHalfMerged,
    "merged-unarchived": seededMergedUnarchived,
  }[options.seed ?? "base"]();
  const { repoPath, workspace: repository } = await seeded.copy(
    options.runner ? { runner: options.runner } : {},
  );
  const server = await startServer({
    config: { repoPath },
    deps: {
      recordAudit: async (event) => void (event.type === "ref-update" && audit.push(event)),
      ...(options.compile ? { compile: options.compile } : {}),
      ...(options.now ? { now: options.now } : {}),
      workspace: repository,
    },
  });
  const { app, db } = server;
  // Ready first (sessionFor): the startup reconcile would repair rows created before it.
  const keyuserSession = await sessionFor(server, [
    { role: "keyuser", department: "vertrieb" },
    { role: "keyuser", department: "einkauf" },
  ]);
  const expertSession = await sessionFor(server, [{ role: "expert" }]);
  await db
    .update(users)
    .set({ displayName: EXPERT.name, email: EXPERT.email })
    .where(eq(users.id, expertSession.userId));
  const [main] = seeded.commits as [string];
  const keyuser = principalFromAuth(
    await loadAuthContext(db, keyuserSession.userId, "session"),
    "rest",
  );
  let proposals = 0;
  return {
    server,
    app,
    repository,
    main,
    seeded: seeded.commits,
    keyuser,
    keyuserCookie: keyuserSession.cookie,
    expertId: expertSession.userId,
    expertCookie: expertSession.cookie,
    audit,
    commitTo: (ref, parent, files) => writeCommit(repoPath, { ref, parent, files, author: AUTHOR }),
    propose: async (files, { base = main, renamedKeys } = {}) => {
      const number = ++proposals;
      const head = await seedProposal(server, {
        number,
        base,
        files,
        createdBy: keyuser.userId,
        author: AUTHOR,
        ...(renamedKeys === undefined ? {} : { renamedKeys }),
      });
      return { number, head };
    },
    merge: async (number, body, headers = { cookie: expertSession.cookie }) => {
      const response = await app.inject({
        method: "POST",
        url: `/api/v1/proposals/${number}/merge`,
        headers,
        payload: body,
      });
      return { status: response.statusCode, body: response.json() };
    },
    storedEvents: async (number) => {
      const rows = await db
        .select({ type: proposalEvents.type })
        .from(proposalEvents)
        .where(eq(proposalEvents.number, number))
        .orderBy(proposalEvents.id);
      return rows.map((row) => row.type);
    },
    heads: async (number) => {
      const refs = await refsOf(repoPath);
      return {
        main: refs.get("refs/heads/main") ?? null,
        branch: refs.get(`refs/heads/proposal/${number}`) ?? null,
        archive: refs.get(archiveRefOf(number)) ?? null,
      };
    },
  };
}

function mergedOf(answer: Answer): MergeProposalResponse {
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return MergeProposalResponse.parse(answer.body);
}

async function rowOf(fixture: Fixture, number: number) {
  const [row] = await fixture.server.db
    .select()
    .from(proposals)
    .where(eq(proposals.number, number));
  return row;
}

/** The newest stored event of a proposal. */
async function lastEvent(fixture: Fixture, number: number) {
  const [event] = await fixture.server.db
    .select()
    .from(proposalEvents)
    .where(eq(proposalEvents.number, number))
    .orderBy(desc(proposalEvents.id))
    .limit(1);
  return event;
}

/** A merge commit's message as the service writes it, with the trailers of proposal `number`. */
function mergeMessage(number: number): string {
  return `#${number}\n\nC4visual-Origin: merge\nC4visual-Proposal: ${number}`;
}

/** Nothing of a refused merge landed: main, the branch, the row and no close intent. */
async function expectUnmerged(
  fixture: Fixture,
  number: number,
  heads: { main: string; head: string },
): Promise<void> {
  expect(await fixture.heads(number)).toEqual({
    main: heads.main,
    branch: heads.head,
    archive: null,
  });
  expect((await rowOf(fixture, number))?.status).toBe("open");
  expect(await fixture.storedEvents(number)).toEqual(["created"]);
}

describe("merge", () => {
  test("clean: one merge commit by the Expert, trailers, archive, row, event and audit", async () => {
    const fixture = await setup();
    const { repository, main } = fixture;
    const { number, head } = await fixture.propose({
      [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service"),
    });
    fixture.audit.length = 0;

    const merged = mergedOf(
      await fixture.merge(number, { expectedHead: head, expectedTargetHead: main }),
    );
    const { commit } = merged;
    expect(merged.proposal).toMatchObject({ number, status: "merged", head, stale: false });
    // The branch is gone, its head archived.
    expect(await fixture.heads(number)).toEqual({ main: commit, branch: null, archive: head });
    const info = await repository.readCommit(commit);
    expect(info?.parents).toEqual([main, head]);
    expect(info?.author).toMatchObject(EXPERT);
    expect(info?.message).toMatch(
      /^Vertrieb anpassen\n\nMerges proposal #1 \(proposal\/1\) into main\.\n\nC4visual-Origin: merge\nC4visual-Proposal: 1\n?$/,
    );
    expect(await repository.findTrailer([commit], PROPOSAL_TRAILER, String(number))).toBe(commit);
    expect((await repository.readFiles(commit)).get(VERTRIEB_FILE)).toBe(
      VERTRIEB("Vertrieb und Service"),
    );

    // The row and the timeline say merged.
    const row = await rowOf(fixture, number);
    expect(row).toMatchObject({
      status: "merged",
      mergeCommit: commit,
      mergedBy: fixture.expertId,
      headCommit: head,
    });
    expect(row?.mergedAt).toBeInstanceOf(Date);
    const detail = await fixture.app.inject({
      method: "GET",
      url: `/api/v1/proposals/${number}`,
      headers: { cookie: fixture.keyuserCookie },
    });
    const events = ProposalDetail.parse(detail.json()).events;
    expect(events.map((event) => event.type)).toEqual(["created", "merged"]);
    expect(events[1]).toMatchObject({ commit, by: { id: fixture.expertId } });
    expect(await fixture.storedEvents(number)).toEqual(["created", "close_intent", "merged"]);
    // Merged, its head is an ancestor of main: it still lists what it changed, from its stored
    // base (MCP get_proposal).
    expect(
      await fixture.app.proposals.changedFiles(number, {
        principal: fixture.keyuser,
        transport: "rest",
      }),
    ).toEqual([{ path: VERTRIEB_FILE, status: "M" }]);

    // ADR-0021: both ref updates reach the audit port, as the Expert's, origin merge.
    const actor = { userId: fixture.expertId, tokenId: null, transport: "rest" };
    expect(fixture.audit).toEqual([
      {
        type: "ref-update",
        actor,
        origin: "merge",
        ref: "main",
        old: main,
        new: commit,
        paths: [VERTRIEB_FILE],
        proposal: number,
      },
      {
        type: "ref-update",
        actor,
        origin: "merge",
        ref: `proposal/${number}`,
        old: head,
        new: null,
        paths: [],
      },
    ]);

    // A second merge finds the proposal closed.
    const again = await fixture.merge(number, { expectedHead: head, expectedTargetHead: commit });
    expect([again.status, again.body.code]).toEqual([409, "proposal_not_open"]);
  });

  test("stale but clean: the reviewed heads only; then main's change and the proposal's", async () => {
    const fixture = await setup();
    const { repository, main } = fixture;
    const { number, head } = await fixture.propose({
      [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service"),
    });
    const target = await fixture.commitTo("main", main, {
      [EINKAUF_FILE]: EINKAUF("Einkauf und Logistik"),
    });

    // The target moved since the review: nothing retries.
    const moved = await fixture.merge(number, { expectedHead: head, expectedTargetHead: main });
    expect(moved).toEqual({
      status: 409,
      body: {
        code: "ref_changed",
        message: expect.any(String),
        details: { expected: main, actual: target },
      },
    });
    const wrongHead = await fixture.merge(number, {
      expectedHead: main,
      expectedTargetHead: target,
    });
    expect(wrongHead).toEqual({
      status: 409,
      body: {
        code: "proposal_changed",
        message: expect.any(String),
        details: { expected: main, actual: head },
      },
    });
    expect(await fixture.storedEvents(number)).toEqual(["created"]);

    const { commit } = mergedOf(
      await fixture.merge(number, {
        expectedHead: head,
        expectedTargetHead: target,
        message: "Vertrieb wird Vertrieb und Service",
      }),
    );
    const info = await repository.readCommit(commit);
    expect(info?.parents).toEqual([target, head]);
    expect(info?.message).toMatch(
      /^Vertrieb wird Vertrieb und Service\n\nC4visual-Origin: merge\nC4visual-Proposal: 1\n?$/,
    );
    const files = await repository.readFiles(commit);
    expect([files.get(VERTRIEB_FILE), files.get(EINKAUF_FILE)]).toEqual([
      VERTRIEB("Vertrieb und Service"),
      EINKAUF("Einkauf und Logistik"),
    ]);
  });

  test("conflicts: a content conflict is refused with the paths, nothing lands", async () => {
    const fixture = await setup();
    const { number, head } = await fixture.propose({
      [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service"),
    });
    const target = await fixture.commitTo("main", fixture.main, {
      [VERTRIEB_FILE]: VERTRIEB("Vertrieb Inland"),
    });

    const refused = await fixture.merge(number, { expectedHead: head, expectedTargetHead: target });
    expect([refused.status, refused.body.code]).toEqual([409, "merge_conflict"]);
    expect(MergeConflictDetails.parse(refused.body.details)).toEqual({
      conflicts: [{ path: VERTRIEB_FILE, kind: "content" }],
    });
    await expectUnmerged(fixture, number, { main: target, head });
    expect(fixture.audit.filter((event) => event.origin === "merge")).toEqual([]);
  });

  test("conflicts: a .bpmn changed on both sides is refused although git merges it", async () => {
    const fixture = await setup({ seed: "bpmn" });
    // Two edits of one .bpmn that git merges line by line (ADR-0025: one whole-file conflict).
    const { number, head } = await fixture.propose({ [BPMN_FILE]: BPMN("Angebot", "Fertig") });
    const target = await fixture.commitTo("main", fixture.main, {
      [BPMN_FILE]: BPMN("Anfrage", "Ende"),
    });
    expect((await fixture.repository.mergeTree(target, head)).status).toBe("clean");

    const refused = await fixture.merge(number, { expectedHead: head, expectedTargetHead: target });
    expect([refused.status, refused.body.code]).toEqual([409, "merge_conflict"]);
    expect(MergeConflictDetails.parse(refused.body.details)).toEqual({
      conflicts: [{ path: BPMN_FILE, kind: "content" }],
    });
    await expectUnmerged(fixture, number, { main: target, head });
  });

  test("new errors: an error the merge introduces against the target head is refused", async () => {
    const fixture = await setup();
    const { number, head } = await fixture.propose({
      [VERTRIEB_FILE]: VERTRIEB("Vertrieb", "erp\n  uses crm"),
    });
    // main drops the CRM the proposal starts to use: each side is fine, the merge is not.
    const target = await fixture.commitTo("main", fixture.main, {
      "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
    });

    const refused = await fixture.merge(number, { expectedHead: head, expectedTargetHead: target });
    expect([refused.status, refused.body.code]).toEqual([422, "compile_errors"]);
    const { introduced } = refused.body.details as {
      introduced: { code: string; severity: string }[];
    };
    expect(introduced.filter((d) => d.severity === "error").map((d) => d.code)).toEqual([
      "C4V-REF-001",
    ]);
    await expectUnmerged(fixture, number, { main: target, head });
  });

  test("renamed keys: a rename whose element carries an inherited error merges", async () => {
    const fixture = await setup();
    // main carries C4V-MD-002 (two leading systems for `material.dispo`) on the PLM system.
    const SYSTEMS_WITH = (plm: string) => `${SYSTEMS}
system ${plm} "PLM" {
  category plm
}
`;
    const MASTERDATA = (plm: string) =>
      `masterData material "Material" {
  group dispo "Dispo" {
    leading erp
    leading ${plm}
  }
}
`;
    const renameTo = (plm: string) => ({
      "catalog/systems.c4v": SYSTEMS_WITH(plm),
      "catalog/masterdata.c4v": MASTERDATA(plm),
    });
    const base = await fixture.commitTo("main", fixture.main, renameTo("plm"));
    // Without the trailer the inherited error counts as new and the merge is refused.
    const unmapped = await fixture.propose(renameTo("teamcenter"), { base });
    const refused = await fixture.merge(unmapped.number, {
      expectedHead: unmapped.head,
      expectedTargetHead: base,
    });
    expect([refused.status, refused.body.code]).toEqual([422, "compile_errors"]);
    await expectUnmerged(fixture, unmapped.number, { main: base, head: unmapped.head });

    const renamed = await fixture.propose(renameTo("teamcenter"), {
      base,
      renamedKeys: { "element:plm": "element:teamcenter" },
    });
    const { commit } = mergedOf(
      await fixture.merge(renamed.number, { expectedHead: renamed.head, expectedTargetHead: base }),
    );
    expect((await fixture.heads(renamed.number)).main).toBe(commit);
    // The merged review maps the rename alike: the error is inherited, not introduced.
    const review = await fixture.app.inject({
      method: "GET",
      url: `/api/v1/proposals/${renamed.number}/review`,
      headers: { cookie: fixture.expertCookie },
    });
    expect(review.statusCode, review.body).toBe(200);
    expect(ProposalReview.parse(review.json())).toMatchObject({
      status: "merged",
      compared: "merged",
      from: base,
      diagnostics: { introduced: [], resolved: [] },
    });
  });

  test("renamed keys: a forged rename lets no new error onto main", async () => {
    const fixture = await setup();
    // main: C4V-MD-001 on `data:old`. The proposal fixes it, introduces C4V-MD-001 on
    // `data:victim` and claims `data:old -> data:victim`, though both stay declared.
    const masterData = (key: string, leading: boolean) =>
      `masterData ${key} "${key}" {\n${leading ? "  leading erp\n" : ""}}\n`;
    const base = await fixture.commitTo("main", fixture.main, {
      "catalog/masterdata.c4v": `${masterData("old", false)}\n${masterData("victim", true)}`,
    });
    const forged = await fixture.propose(
      { "catalog/masterdata.c4v": `${masterData("old", true)}\n${masterData("victim", false)}` },
      { base, renamedKeys: { "data:old": "data:victim" } },
    );
    const refused = await fixture.merge(forged.number, {
      expectedHead: forged.head,
      expectedTargetHead: base,
    });
    expect([refused.status, refused.body.code]).toEqual([422, "compile_errors"]);
    await expectUnmerged(fixture, forged.number, { main: base, head: forged.head });
  });

  test("two Experts at once on one proposal: one merges, the other finds it closed", async () => {
    const fixture = await setup();
    const { repository, main } = fixture;
    const other = await sessionFor(fixture.server, [{ role: "expert" }]);
    const { number, head } = await fixture.propose({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb neu") });

    // The writes of one proposal run one after another.
    const body = { expectedHead: head, expectedTargetHead: main };
    const answers = await Promise.all([
      fixture.merge(number, body),
      fixture.merge(number, body, { cookie: other.cookie }),
    ]);
    expect(answers.map((answer) => [answer.status, answer.body.code]).sort()).toEqual([
      [200, undefined],
      [409, "proposal_not_open"],
    ]);
    const { commit } = mergedOf(answers.find((answer) => answer.status === 200) as Answer);
    expect(await repository.resolve("refs/heads/main")).toBe(commit);
    expect((await repository.readCommit(commit))?.parents).toEqual([main, head]);
  });

  test("two Experts at once on one target head: the second loses the compare-and-swap", async () => {
    const fixture = await setup();
    const { repository, main } = fixture;
    const other = await sessionFor(fixture.server, [{ role: "expert" }]);
    const first = await fixture.propose({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb neu") });
    const second = await fixture.propose({ [EINKAUF_FILE]: EINKAUF("Einkauf neu") });

    const answers = await Promise.all([
      fixture.merge(first.number, { expectedHead: first.head, expectedTargetHead: main }),
      fixture.merge(
        second.number,
        { expectedHead: second.head, expectedTargetHead: main },
        { cookie: other.cookie },
      ),
    ]);
    expect(answers.map((answer) => [answer.status, answer.body.code]).sort()).toEqual([
      [200, undefined],
      [409, "ref_changed"],
    ]);
    const winner = mergedOf(answers.find((answer) => answer.status === 200) as Answer);
    expect(await repository.resolve("refs/heads/main")).toBe(winner.commit);
    expect((await repository.readCommit(winner.commit))?.parents[0]).toBe(main);
    const loser = winner.proposal.number === first.number ? second : first;
    expect((await rowOf(fixture, loser.number))?.status).toBe("open");
    expect(await fixture.storedEvents(loser.number)).toEqual(["created"]);
  });

  test("keyuser 403, an Expert [read, propose] token 403, a [read, commit] token merges", async () => {
    const fixture = await setup();
    const { main } = fixture;
    const { number, head } = await fixture.propose({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb X") });
    const body = { expectedHead: head, expectedTargetHead: main };

    expect((await fixture.merge(number, body, {})).status).toBe(401);
    // The proposal's own author, a keyuser: the role is too low.
    const keyuser = await fixture.merge(number, body, { cookie: fixture.keyuserCookie });
    expect([keyuser.status, keyuser.body.code]).toEqual([403, "forbidden"]);
    const tokenOf = async (scopes: ("read" | "propose" | "commit")[]) =>
      (
        await createApiToken(fixture.server.db, {
          userId: fixture.expertId,
          name: scopes.join("-"),
          expiresInDays: 1,
          scopes,
        })
      ).token;
    // ADR-0024: a [read, propose] token never merges, also an Expert's.
    const propose = await fixture.merge(number, body, {
      authorization: `Bearer ${await tokenOf(["read", "propose"])}`,
    });
    expect(propose).toEqual({
      status: 403,
      body: { code: "forbidden", message: expect.any(String), details: { scope: "commit" } },
    });
    await expectUnmerged(fixture, number, { main, head });
    const missing = await fixture.merge(number + 1, body);
    expect([missing.status, missing.body.code]).toEqual([404, "proposal_not_found"]);

    fixture.audit.length = 0;
    const commitToken = await createApiToken(fixture.server.db, {
      userId: fixture.expertId,
      name: "merge",
      expiresInDays: 1,
      scopes: ["read", "commit"],
    });
    const merged = mergedOf(
      await fixture.merge(number, body, { authorization: `Bearer ${commitToken.token}` }),
    );
    expect(merged.proposal.status).toBe("merged");
    expect(fixture.audit.map((event) => event.actor)).toEqual([
      { userId: fixture.expertId, tokenId: commitToken.info.id, transport: "rest" },
      { userId: fixture.expertId, tokenId: commitToken.info.id, transport: "rest" },
    ]);
  });
});

/**
 * A `GitRunner` that fails the git calls `fails` matches while `failing` is set, as a crash or a
 * git error after the target moved would; with `once` set too, only the next such call (a passing
 * failure).
 */
function failingRunner(fails: (args: readonly string[], input: string) => boolean) {
  // `commands`: the git subcommand of every call, failed or not.
  const control = { failing: false, once: false, commands: [] as string[] };
  const runner: GitRunner = {
    run: async (binary, gitDir, args, options) => {
      control.commands.push(args[0] ?? "");
      const input = typeof options?.input === "string" ? options.input : "";
      if (control.failing && fails(args, input)) {
        if (control.once) control.failing = false;
        throw new Error("simulated git failure");
      }
      return processGitRunner.run(binary, gitDir, args, options);
    },
    start: processGitRunner.start,
  };
  return { runner, control };
}

/**
 * The app's clock, standing still at its creation until `advance` moves it (the listings' backoff
 * of a stuck close), so a test that moves it to the backoff's edge does not race real time.
 */
function movableClock() {
  let at = Date.now();
  return {
    now: () => new Date(at),
    advance: (ms: number): void => {
      at += ms;
    },
  };
}

/**
 * The branch deletion of a close: in the one ref transaction that also archives the head
 * (`update-ref --stdin`, `archiveBranch`), or alone after an archive ref an older version left at
 * the head (`update-ref -d refs/heads/proposal/<n> <old>`).
 */
const deletesProposalBranch = (args: readonly string[], input: string): boolean =>
  args[0] === "update-ref" &&
  ((args[1] === "-d" && (args[2] ?? "").startsWith("refs/heads/proposal/")) ||
    input.includes("delete refs/heads/proposal/"));

/** A write of an archive ref (`refs/archive/…`), alone or in a ref transaction. */
const writesArchiveRef = (args: readonly string[], input: string): boolean =>
  args[0] === "update-ref" &&
  (args.some((arg) => arg.includes("refs/archive/")) || input.includes("refs/archive/"));

/** `POST /api/v1/proposals/<number>/<action>` with a session cookie. */
async function post(
  fixture: Fixture,
  number: number,
  action: string,
  cookie: string,
  payload?: object,
): Promise<Answer> {
  const response = await fixture.app.inject({
    method: "POST",
    url: `/api/v1/proposals/${number}/${action}`,
    headers: { cookie },
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: response.statusCode, body: response.json() };
}

/**
 * A merge whose branch deletion failed after the target moved: main holds the merge commit,
 * the branch and the open row stay, and no archive ref (the archive ref and the branch deletion
 * are one ref transaction). Returns the merge commit.
 */
async function mergeWithFailedBranchDeletion(
  fixture: Fixture,
  control: { failing: boolean },
  proposal: { number: number; head: string },
): Promise<string> {
  const { repository, main } = fixture;
  control.failing = true;
  const failed = await fixture.merge(proposal.number, {
    expectedHead: proposal.head,
    expectedTargetHead: main,
  });
  control.failing = false;
  expect([failed.status, failed.body.code]).toEqual([500, "internal_error"]);
  const heads = await fixture.heads(proposal.number);
  const mergeCommit = heads.main as string;
  expect((await repository.readCommit(mergeCommit))?.parents).toEqual([main, proposal.head]);
  expect(heads).toEqual({ main: mergeCommit, branch: proposal.head, archive: null });
  expect((await rowOf(fixture, proposal.number))?.status).toBe("open");
  // What `halfDoneMerge` seeds (there with the archive ref an older version left at the head):
  // Erika's merged close intent, naming the merge commit.
  expect(await fixture.storedEvents(proposal.number)).toEqual(["created", "close_intent"]);
  const intent = await lastEvent(fixture, proposal.number);
  expect([intent?.actor, intent?.data]).toEqual([fixture.expertId, mergedIntent(mergeCommit)]);
  return mergeCommit;
}

/** The close intent of a merge by Erika over REST, once its merge commit landed. */
function mergedIntent(commit: string) {
  return { status: "merged", tokenId: null, transport: "rest", commit };
}

/**
 * What {@link mergeWithFailedBranchDeletion} leaves, seeded (the fixture's seed
 * `half-merged`): proposal 1 open at its head with its `created` event and Erika's merged close
 * intent, its merge commit on main, its head still on its branch and also archived (as an older
 * version's close left it; the finish keeps that archive ref and deletes only the branch). Seeding
 * it costs no git process; the merge that gets there costs about thirty and two compiles. The
 * first test of "crash" merges for real and checks the same state but the archive ref.
 */
async function halfDoneMerge(fixture: Fixture) {
  const [main, head, mergeCommit] = fixture.seeded as [string, string, string];
  const proposal = { number: 1, head };
  await seedProposal(fixture.server, {
    number: 1,
    base: main,
    head,
    files: HALF_MERGED,
    createdBy: fixture.keyuser.userId,
  });
  await insertEvent(fixture.server.db, {
    number: 1,
    type: "close_intent",
    actor: fixture.expertId,
    data: mergedIntent(mergeCommit),
  });
  return { proposal, mergeCommit };
}

/** Proposal 2 of the `half-merged` seed, open beside the half-done merge. */
async function halfDoneMergeNeighbour(fixture: Fixture) {
  const [main, , , head] = fixture.seeded as [string, string, string, string];
  await seedProposal(fixture.server, {
    number: 2,
    base: main,
    head,
    files: { [EINKAUF_FILE]: EINKAUF("Einkauf neu") },
    createdBy: fixture.keyuser.userId,
  });
  return { number: 2, head };
}

/** `GET /api/v1/proposals/<number>` (the detail route) with a session cookie. */
async function readDetail(
  fixture: Fixture,
  number: number,
  cookie: string,
): Promise<ProposalDetail> {
  const response = await fixture.app.inject({
    method: "GET",
    url: `/api/v1/proposals/${number}`,
    headers: { cookie },
  });
  expect(response.statusCode, response.body).toBe(200);
  return ProposalDetail.parse(response.json());
}

/** `GET /api/v1/proposals<search>` (the list route) with a session cookie. */
async function listProposals(
  fixture: Fixture,
  search: string,
  cookie: string,
): Promise<ProposalsResponse> {
  const response = await fixture.app.inject({
    method: "GET",
    url: `/api/v1/proposals${search}`,
    headers: { cookie },
  });
  expect(response.statusCode, response.body).toBe(200);
  return ProposalsResponse.parse(response.json());
}

/** `GET /api/v1/refs` (the ref switcher's refs) as the keyuser, by ref name. */
async function listRefs(fixture: Fixture): Promise<Map<string, RefInfo>> {
  const response = await fixture.app.inject({
    method: "GET",
    url: "/api/v1/refs",
    headers: { cookie: fixture.keyuserCookie },
  });
  expect(response.statusCode, response.body).toBe(200);
  return new Map(RefsResponse.parse(response.json()).refs.map((ref) => [ref.name, ref]));
}

/** `GET /api/v1/proposals/activity` with a session cookie. */
async function activityOf(fixture: Fixture, cookie: string): Promise<ProposalActivity> {
  const response = await fixture.app.inject({
    method: "GET",
    url: "/api/v1/proposals/activity",
    headers: { cookie },
  });
  expect(response.statusCode, response.body).toBe(200);
  return ProposalActivity.parse(response.json());
}

/** The proposal is merged by Erika with `mergeCommit`: row, git, timeline and the audit. */
async function expectFinishedMerge(
  fixture: Fixture,
  proposal: { number: number; head: string },
  mergeCommit: string,
): Promise<void> {
  const { expertId } = fixture;
  expect(await rowOf(fixture, proposal.number)).toMatchObject({
    status: "merged",
    mergeCommit,
    mergedBy: expertId,
    headCommit: proposal.head,
    closedAt: null,
  });
  expect(await fixture.heads(proposal.number)).toEqual({
    main: mergeCommit,
    branch: null,
    archive: proposal.head,
  });
  expect(await fixture.storedEvents(proposal.number)).toEqual([
    "created",
    "close_intent",
    "merged",
  ]);
  expect(await lastEvent(fixture, proposal.number)).toMatchObject({
    type: "merged",
    actor: expertId,
    data: { commit: mergeCommit },
  });
  // The branch deletion is audited as the merging Expert's, whoever's write finished it.
  expect(fixture.audit).toEqual([
    {
      type: "ref-update",
      actor: { userId: expertId, tokenId: null, transport: "rest" },
      origin: "merge",
      ref: `proposal/${proposal.number}`,
      old: proposal.head,
      new: null,
      paths: [],
    },
  ]);
}

describe("crash", () => {
  test("a merge whose branch deletion failed is finished by the next decline, which answers merged", async () => {
    const { runner, control } = failingRunner(deletesProposalBranch);
    const fixture = await setup({ runner });
    const proposal = await fixture.propose({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb neu") });
    const mergeCommit = await mergeWithFailedBranchDeletion(fixture, control, proposal);
    fixture.audit.length = 0;

    // No restart: the decline finishes the merge first and then finds the proposal merged.
    const declined = await post(fixture, proposal.number, "decline", fixture.expertCookie, {
      reason: "Doppelt",
    });
    expect([declined.status, declined.body.code]).toEqual([409, "proposal_not_open"]);
    expect(declined.body.message).toMatch(/is merged/);
    await expectFinishedMerge(fixture, proposal, mergeCommit);
    // Nothing is left for the startup reconcile.
    expect(await fixture.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
  });

  test("a merge whose branch deletion failed: a second merge answers merged, not no-changes", async () => {
    const fixture = await setup({ seed: "half-merged" });
    const { proposal, mergeCommit } = await halfDoneMerge(fixture);

    const again = await fixture.merge(proposal.number, {
      expectedHead: proposal.head,
      expectedTargetHead: mergeCommit,
    });
    expect([again.status, again.body.code]).toEqual([409, "proposal_not_open"]);
    await expectFinishedMerge(fixture, proposal, mergeCommit);
  });

  test("a merge whose close still cannot finish refuses a decline and a withdraw, and stays open", async () => {
    const { runner, control } = failingRunner(deletesProposalBranch);
    const fixture = await setup({ runner, seed: "half-merged" });
    const { proposal, mergeCommit } = await halfDoneMerge(fixture);

    // The branch deletion still fails: the merge is on main, so neither close may go on over it.
    control.failing = true;
    const declined = await post(fixture, proposal.number, "decline", fixture.expertCookie, {
      reason: "Doppelt",
    });
    const withdrawn = await post(fixture, proposal.number, "withdraw", fixture.keyuserCookie);
    control.failing = false;
    for (const refused of [declined, withdrawn]) {
      expect([refused.status, refused.body.code]).toEqual([409, "proposal_not_open"]);
      expect(refused.body.message).toMatch(/is merged; its close did not finish/);
    }
    expect((await rowOf(fixture, proposal.number))?.status).toBe("open");
    expect(await fixture.storedEvents(proposal.number)).toEqual(["created", "close_intent"]);
    expect(await lastEvent(fixture, proposal.number)).toMatchObject({
      type: "close_intent",
      data: { status: "merged" },
    });
    expect((await fixture.heads(proposal.number)).branch).toBe(proposal.head);
    expect(fixture.audit).toEqual([]);

    // Once git works again, the next write finishes the merge.
    const again = await post(fixture, proposal.number, "decline", fixture.expertCookie, {
      reason: "Doppelt",
    });
    expect([again.status, again.body.code]).toEqual([409, "proposal_not_open"]);
    expect(again.body.message).toMatch(/is merged$/);
    await expectFinishedMerge(fixture, proposal, mergeCommit);
  });

  test("a merge whose branch deletion fails once retries the close and answers 200 merged", async () => {
    const { runner, control } = failingRunner(deletesProposalBranch);
    const fixture = await setup({ runner });
    const { main } = fixture;
    const proposal = await fixture.propose({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb neu") });
    fixture.audit.length = 0;
    Object.assign(control, { failing: true, once: true });
    const merged = mergedOf(
      await fixture.merge(proposal.number, {
        expectedHead: proposal.head,
        expectedTargetHead: main,
      }),
    );
    // The first deletion failed, the retry's went through.
    expect(control.failing).toBe(false);
    expect((await fixture.repository.readCommit(merged.commit))?.parents).toEqual([
      main,
      proposal.head,
    ]);
    expect(merged.proposal).toMatchObject({
      number: proposal.number,
      status: "merged",
      head: proposal.head,
    });
    // The target's update is audited by the merge commit, then the branch deletion once.
    expect(fixture.audit.shift()).toMatchObject({
      origin: "merge",
      ref: "main",
      new: merged.commit,
    });
    await expectFinishedMerge(fixture, proposal, merged.commit);
    expect(await fixture.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
  });

  test("a read of a half-done merge finishes it: the detail answers merged", async () => {
    const fixture = await setup({ seed: "half-merged" });
    const { proposal, mergeCommit } = await halfDoneMerge(fixture);

    // The author's read, no write: the detail is the merged proposal's.
    const detail = await readDetail(fixture, proposal.number, fixture.keyuserCookie);
    expect(detail).toMatchObject({ status: "merged", head: proposal.head });
    expect(detail.events.map((event) => event.type)).toEqual(["created", "merged"]);
    await expectFinishedMerge(fixture, proposal, mergeCommit);
    expect(await fixture.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
  });

  test("a read of a merge whose close cannot finish answers it open; the next review finishes it", async () => {
    const { runner, control } = failingRunner(deletesProposalBranch);
    const fixture = await setup({ runner, seed: "half-merged" });
    const { proposal, mergeCommit } = await halfDoneMerge(fixture);

    // The branch deletion still fails: the read answers the stored, open proposal, nothing changes.
    control.failing = true;
    const detail = await readDetail(fixture, proposal.number, fixture.expertCookie);
    control.failing = false;
    expect(detail).toMatchObject({ status: "open", head: proposal.head });
    expect(await fixture.storedEvents(proposal.number)).toEqual(["created", "close_intent"]);
    expect((await fixture.heads(proposal.number)).branch).toBe(proposal.head);
    expect(fixture.audit).toEqual([]);

    // Once git works again, the review route's read finishes it and reviews the merged proposal.
    const review = await fixture.app.inject({
      method: "GET",
      url: `/api/v1/proposals/${proposal.number}/review`,
      headers: { cookie: fixture.expertCookie },
    });
    expect(review.statusCode, review.body).toBe(200);
    expect(ProposalReview.parse(review.json())).toMatchObject({
      number: proposal.number,
      status: "merged",
      head: proposal.head,
      targetHead: mergeCommit,
    });
    await expectFinishedMerge(fixture, proposal, mergeCommit);
  });

  test("the list finishes a half-done merge and lists it merged; a list with none runs no git for its rows", async () => {
    const { runner, control } = failingRunner(deletesProposalBranch);
    const fixture = await setup({ runner, seed: "half-merged" });
    const { proposal, mergeCommit } = await halfDoneMerge(fixture);
    const other = await halfDoneMergeNeighbour(fixture);

    // The author's open list: the merged proposal is not in it, the other open one is.
    const open = await listProposals(fixture, "?status=open", fixture.keyuserCookie);
    expect(open.proposals.map((item) => item.number)).toEqual([other.number]);
    await expectFinishedMerge(fixture, proposal, mergeCommit);
    const all = await listProposals(fixture, "", fixture.keyuserCookie);
    expect(all.proposals.map(({ number, status }) => ({ number, status }))).toEqual([
      { number: other.number, status: "open" },
      { number: proposal.number, status: "merged" },
    ]);

    // Nothing half-done any more: the list's one git call is its branch listing, no finish.
    control.commands.length = 0;
    await listProposals(fixture, "", fixture.expertCookie);
    expect(control.commands).toEqual(["for-each-ref"]);
  });

  test("the activity finishes a half-done merge: it no longer awaits review", async () => {
    const fixture = await setup({ seed: "half-merged" });
    const { proposal, mergeCommit } = await halfDoneMerge(fixture);

    expect(await activityOf(fixture, fixture.expertCookie)).toEqual({
      awaitingReview: 0,
      mineWithNews: 0,
    });
    await expectFinishedMerge(fixture, proposal, mergeCommit);
    // The `merged` event by the Expert is news for the author.
    expect(await activityOf(fixture, fixture.keyuserCookie)).toEqual({
      awaitingReview: 0,
      mineWithNews: 1,
    });
  });

  test("the refs finish a half-done merge: its branch is neither listed nor labelled", async () => {
    const { runner, control } = failingRunner(deletesProposalBranch);
    const clock = movableClock();
    const fixture = await setup({ runner, seed: "half-merged", now: clock.now });
    const { proposal, mergeCommit } = await halfDoneMerge(fixture);
    const other = await halfDoneMergeNeighbour(fixture);
    const branch = `proposal/${proposal.number}`;

    // The close still cannot finish: logged, the proposal stays open and keeps its label.
    control.failing = true;
    const stuck = await listRefs(fixture);
    control.failing = false;
    expect(stuck.get(branch)?.proposal).toEqual({
      number: proposal.number,
      title: expect.any(String),
    });
    expect((await rowOf(fixture, proposal.number))?.status).toBe("open");

    // Once git works again and the listings' backoff is over, the refs finish it: the
    // branch is gone, the proposal reads merged.
    clock.advance(STUCK_CLOSE_LIST_BACKOFF_MS);
    const refs = await listRefs(fixture);
    expect(refs.has(branch)).toBe(false);
    expect(refs.get(`proposal/${other.number}`)?.proposal?.number).toBe(other.number);
    await expectFinishedMerge(fixture, proposal, mergeCommit);
    const detail = await readDetail(fixture, proposal.number, fixture.keyuserCookie);
    expect(detail.status).toBe("merged");

    // Nothing half-done any more: the labels finish nothing and run no git.
    control.commands.length = 0;
    await fixture.app.proposals.refLabels();
    expect(control.commands).toEqual([]);
  });

  test("a close that stays stuck: two listings in a row run git for it once and log one warn; a read still tries at once", async () => {
    const { runner, control } = failingRunner(deletesProposalBranch);
    const clock = movableClock();
    const fixture = await setup({ runner, seed: "half-merged", now: clock.now });
    const { proposal, mergeCommit } = await halfDoneMerge(fixture);
    const closeLogs = () =>
      fixture.server.logs
        .map((line) => JSON.parse(line) as { level: number; msg: string; number?: number })
        .filter(
          (line) => line.number === proposal.number && /finish a merge's close/.test(line.msg),
        )
        .map(({ level, msg }) => ({ level, msg }));
    const warned = { level: 40, msg: "could not finish a merge's close" };
    const again = { level: 30, msg: "still could not finish a merge's close" };

    // The branch deletion keeps failing: the first listing tries and warns, the next ones skip it
    // (only the list's branch listing; the activity runs no git) and it stays listed open.
    control.failing = true;
    control.commands.length = 0;
    await listProposals(fixture, "", fixture.expertCookie);
    expect(control.commands).toContain("update-ref");
    control.commands.length = 0;
    const second = await listProposals(fixture, "", fixture.expertCookie);
    expect(control.commands).toEqual(["for-each-ref"]);
    expect(second.proposals.find((item) => item.number === proposal.number)?.status).toBe("open");
    await activityOf(fixture, fixture.expertCookie);
    expect(control.commands).toEqual(["for-each-ref"]);
    expect(closeLogs()).toEqual([warned]);

    // A read is not polled: it tries at once, and the run of failures logs at info, not warn.
    control.commands.length = 0;
    expect(await readDetail(fixture, proposal.number, fixture.expertCookie)).toMatchObject({
      status: "open",
    });
    expect(control.commands).toContain("update-ref");
    expect(closeLogs()).toEqual([warned, again]);

    // Git works again, but the listings wait out the backoff after the read's failure; then the
    // list finishes it.
    control.failing = false;
    clock.advance(STUCK_CLOSE_LIST_BACKOFF_MS - 1);
    control.commands.length = 0;
    await listProposals(fixture, "", fixture.expertCookie);
    expect(control.commands).toEqual(["for-each-ref"]);
    clock.advance(1);
    const finished = await listProposals(fixture, "", fixture.expertCookie);
    expect(finished.proposals.find((item) => item.number === proposal.number)?.status).toBe(
      "merged",
    );
    await expectFinishedMerge(fixture, proposal, mergeCommit);
    expect(closeLogs()).toEqual([warned, again]);
  });

  test("a half-done merge without its branch and archive ref: two listings in a row run git for it once and log one warn", async () => {
    const { runner, control } = failingRunner(() => false);
    const clock = movableClock();
    const fixture = await setup({ runner, seed: "merged-unarchived", now: clock.now });
    const { proposal } = await halfDoneMerge(fixture);
    // The branch is gone too, and no archive ref holds the head: nothing can finish the close.
    await fixture.repository.deleteBranch(`proposal/${proposal.number}`, proposal.head);
    const closeLogs = () =>
      fixture.server.logs
        .map((line) => JSON.parse(line) as { level: number; msg: string; number?: number })
        .filter(
          (line) => line.number === proposal.number && /finish a merge's close/.test(line.msg),
        )
        .map(({ level, msg }) => ({ level, msg }));
    const warned = {
      level: 40,
      msg: "could not finish a merge's close: its branch is gone, and its archive ref or merge commit too; an admin must resolve it",
    };
    const again = { level: 30, msg: "still could not finish a merge's close" };

    // The first listing looks for the branch and the archive ref and warns; the next ones skip it
    // (only the list's branch listing; the activity runs no git), and it stays listed open.
    control.commands.length = 0;
    await listProposals(fixture, "", fixture.expertCookie);
    expect(control.commands.length).toBeGreaterThan(1);
    control.commands.length = 0;
    const second = await listProposals(fixture, "", fixture.expertCookie);
    expect(control.commands).toEqual(["for-each-ref"]);
    expect(second.proposals.find((item) => item.number === proposal.number)?.status).toBe("open");
    await activityOf(fixture, fixture.expertCookie);
    expect(control.commands).toEqual(["for-each-ref"]);
    expect(closeLogs()).toEqual([warned]);

    // After the backoff a listing looks again, logged at info; the reconcile stays as it was.
    clock.advance(STUCK_CLOSE_LIST_BACKOFF_MS);
    control.commands.length = 0;
    await listProposals(fixture, "", fixture.expertCookie);
    expect(control.commands.length).toBeGreaterThan(1);
    expect(closeLogs()).toEqual([warned, again]);
    expect((await rowOf(fixture, proposal.number))?.status).toBe("open");
  });

  test("a form-edit preview on a half-done merge's ref finishes it and answers ref_not_found", async () => {
    const fixture = await setup({ seed: "half-merged" });
    const { proposal, mergeCommit } = await halfDoneMerge(fixture);

    // The proposal-ref check reads the finishing labels: the branch is gone, as for any closed one.
    const response = await fixture.app.inject({
      method: "POST",
      url: `/api/v1/refs/${encodeURIComponent(`proposal/${proposal.number}`)}/edits/preview`,
      headers: { cookie: fixture.keyuserCookie },
      payload: {
        operations: [{ op: "setDescription", element: "org:vertrieb", description: "Verkauft" }],
      },
    });
    expect([response.statusCode, response.json().code]).toEqual([404, "ref_not_found"]);
    await expectFinishedMerge(fixture, proposal, mergeCommit);
  });

  test("the conflicts of a half-done merge finish it and answer proposal_not_open", async () => {
    const fixture = await setup({ seed: "half-merged" });
    const { proposal, mergeCommit } = await halfDoneMerge(fixture);

    const response = await fixture.app.inject({
      method: "GET",
      url: `/api/v1/proposals/${proposal.number}/conflicts`,
      headers: { cookie: fixture.keyuserCookie },
    });
    expect([response.statusCode, response.json().code]).toEqual([409, "proposal_not_open"]);
    expect(response.json().message).toMatch(/is merged$/);
    await expectFinishedMerge(fixture, proposal, mergeCommit);
  });

  test("the refresh preview of a half-done merge finishes it and answers proposal_not_open, no plan", async () => {
    const fixture = await setup({ seed: "half-merged" });
    const { proposal, mergeCommit } = await halfDoneMerge(fixture);

    // The heads as the branch and main stand: without the finish the preview would plan a refresh.
    const preview = await post(fixture, proposal.number, "refresh/preview", fixture.keyuserCookie, {
      expectedHead: proposal.head,
      expectedTargetHead: mergeCommit,
    });
    expect([preview.status, preview.body.code]).toEqual([409, "proposal_not_open"]);
    expect(preview.body.message).toMatch(/is merged$/);
    await expectFinishedMerge(fixture, proposal, mergeCommit);
  });

  test("a merge that crashed after the target moved is finished by the startup reconcile", async () => {
    // Git refuses every archive ref while `crash` is set: the merge commit lands on main, then
    // the close stops, as a crash between the target and the archive ref would. `greps` counts
    // the trailer lookups (`git log --grep`).
    let crash = false;
    let greps = 0;
    const runner: GitRunner = {
      run: async (binary, gitDir, args, options) => {
        const input = typeof options?.input === "string" ? options.input : "";
        if (crash && writesArchiveRef(args, input)) {
          throw new Error("simulated crash");
        }
        if (args[0] === "log" && args.some((arg) => arg.startsWith("--grep="))) greps++;
        return processGitRunner.run(binary, gitDir, args, options);
      },
      start: processGitRunner.start,
    };
    const fixture = await setup({ runner });
    const { repository, main, app, server, expertId } = fixture;
    const merged = await fixture.propose({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb neu") });

    crash = true;
    const failed = await fixture.merge(merged.number, {
      expectedHead: merged.head,
      expectedTargetHead: main,
    });
    expect([failed.status, failed.body.code]).toEqual([500, "internal_error"]);
    crash = false;
    const before = await fixture.heads(merged.number);
    const mergeCommit = before.main as string;
    expect((await repository.readCommit(mergeCommit))?.parents).toEqual([main, merged.head]);
    // Still open with its branch; the intent names the merge commit.
    expect((await rowOf(fixture, merged.number))?.status).toBe("open");
    expect(before.branch).toBe(merged.head);
    const [, intent] = await server.db
      .select()
      .from(proposalEvents)
      .where(eq(proposalEvents.number, merged.number))
      .orderBy(proposalEvents.id);
    expect(intent).toMatchObject({ type: "close_intent", data: { commit: mergeCommit } });

    fixture.audit.length = 0;
    greps = 0;

    expect(await app.proposals.reconcile()).toEqual({
      deleted: [],
      closed: [{ number: merged.number, status: "merged", reconciled: false }],
    });
    // The merged event takes the commit the intent names: no trailer lookup.
    expect(greps).toBe(0);
    expect(await rowOf(fixture, merged.number)).toMatchObject({
      status: "merged",
      mergeCommit,
      mergedBy: expertId,
      headCommit: merged.head,
    });
    expect(await fixture.heads(merged.number)).toEqual({
      main: mergeCommit,
      branch: null,
      archive: merged.head,
    });
    expect(await lastEvent(fixture, merged.number)).toMatchObject({
      type: "merged",
      actor: expertId,
      data: { commit: mergeCommit },
    });
    // The branch deletion is audited as the Expert's (the target move was audited at once).
    expect(fixture.audit).toEqual([
      {
        type: "ref-update",
        actor: { userId: expertId, tokenId: null, transport: "rest" },
        origin: "merge",
        ref: `proposal/${merged.number}`,
        old: merged.head,
        new: null,
        paths: [],
      },
    ]);
    expect(await app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
  });

  test("reconcile: an intent without its commit finds the trailer; one that never reached git goes", async () => {
    // Seeded with rows and git alone (no compile): proposal 10 crashed after its merge commit and
    // before the intent named it, proposal 11 is a decline that crashed before git.
    const fixture = await setup();
    const { main, app, server, expertId } = fixture;
    const row = (number: number, head: string) => ({
      number,
      title: `#${number}`,
      targetRef: "main",
      ref: `proposal/${number}`,
      baseCommit: main,
      headCommit: head,
      origin: "editor" as const,
      createdBy: expertId,
    });
    const zehn = { [EINKAUF_FILE]: EINKAUF("Zehn") };
    const [head10, merge10] = (await writeCommits(server.repoPath, [
      { ref: "proposal/10", parent: main, files: zehn, author: AUTHOR },
      {
        ref: "main",
        parent: main,
        merge: 0,
        files: zehn,
        author: EXPERT,
        message: mergeMessage(10),
      },
      { ref: "proposal/11", at: main },
    ])) as [string, string, string];
    const intentData = { tokenId: null, transport: "rest" };
    for (const [number, head, data] of [
      [10, head10, { status: "merged", ...intentData }],
      [11, main, { status: "declined", reason: "Doppelt", ...intentData }],
    ] as const) {
      await insertProposal(server.db, row(number, head));
      await insertEvent(server.db, { number, type: "created", actor: expertId, data: {} });
      await insertEvent(server.db, { number, type: "close_intent", actor: expertId, data });
    }

    expect(await app.proposals.reconcile()).toEqual({
      deleted: [],
      closed: [{ number: 10, status: "merged", reconciled: false }],
    });
    expect(await rowOf(fixture, 10)).toMatchObject({
      status: "merged",
      mergeCommit: merge10,
      mergedBy: expertId,
      headCommit: head10,
    });
    expect(await fixture.heads(10)).toEqual({ main: merge10, branch: null, archive: head10 });
    expect(await lastEvent(fixture, 10)).toMatchObject({
      type: "merged",
      data: { commit: merge10 },
    });
    // Proposal 11 never reached git: its intent is gone and it stays open with its branch.
    expect((await rowOf(fixture, 11))?.status).toBe("open");
    expect(await fixture.storedEvents(11)).toEqual(["created"]);
    expect((await fixture.heads(11)).branch).toBe(main);
    expect(fixture.audit.map((event) => [event.ref, event.origin, event.new])).toEqual([
      ["proposal/10", "merge", null],
    ]);
  });

  test("reconcile: a close intent followed by a comment is still the newest close intent", async () => {
    // Seeded with rows and git alone (no compile), as older data can hold them: a comment came
    // after a half-done close. Proposal 20 merged before the archive ref and its intent never
    // named the commit; proposal 21 merged and archived its head, but kept its branch; proposal 22
    // is a decline that crashed before git.
    const fixture = await setup();
    const { main, app, server, expertId } = fixture;
    const zwanzig = { [EINKAUF_FILE]: EINKAUF("Zwanzig") };
    const einundzwanzig = { [VERTRIEB_FILE]: VERTRIEB("Einundzwanzig") };
    const [head20, merge20, head21, merge21] = (await writeCommits(server.repoPath, [
      { ref: "proposal/20", parent: main, files: zwanzig, author: AUTHOR },
      {
        ref: "main",
        parent: main,
        merge: 0,
        files: zwanzig,
        author: EXPERT,
        message: mergeMessage(20),
      },
      { ref: "proposal/21", parent: main, files: einundzwanzig, author: AUTHOR },
      {
        ref: "main",
        parent: 1,
        merge: 2,
        files: einundzwanzig,
        author: EXPERT,
        message: mergeMessage(21),
      },
      { ref: archiveRefOf(21), at: 2 },
      { ref: "proposal/22", at: main },
    ])) as [string, string, string, string, string, string];
    const intentData = { tokenId: null, transport: "rest" };
    for (const [number, head, data] of [
      [20, head20, { status: "merged", ...intentData }],
      [21, head21, { status: "merged", commit: merge21, ...intentData }],
      [22, main, { status: "declined", reason: "Doppelt", ...intentData }],
    ] as const) {
      await insertProposal(server.db, {
        number,
        title: `#${number}`,
        targetRef: "main",
        ref: `proposal/${number}`,
        baseCommit: main,
        headCommit: head,
        origin: "editor",
        createdBy: expertId,
      });
      await insertEvent(server.db, { number, type: "created", actor: expertId, data: {} });
      await insertEvent(server.db, { number, type: "close_intent", actor: expertId, data });
      await insertEvent(server.db, {
        number,
        type: "commented",
        actor: expertId,
        data: { comment: String(number), requestsChanges: false },
      });
    }

    expect(await app.proposals.reconcile()).toEqual({
      deleted: [],
      closed: [
        { number: 20, status: "merged", reconciled: false },
        { number: 21, status: "merged", reconciled: false },
      ],
    });
    for (const [number, head, commit] of [
      [20, head20, merge20],
      [21, head21, merge21],
    ] as const) {
      expect(await rowOf(fixture, number)).toMatchObject({
        status: "merged",
        mergeCommit: commit,
        mergedBy: expertId,
        headCommit: head,
      });
      expect(await fixture.heads(number)).toMatchObject({ branch: null, archive: head });
      expect(await fixture.storedEvents(number)).toEqual([
        "created",
        "close_intent",
        "commented",
        "merged",
      ]);
      expect(await lastEvent(fixture, number)).toMatchObject({
        type: "merged",
        data: { commit },
      });
    }
    // Proposal 22 never reached git: its intent goes, the comment stays, and it stays open.
    expect((await rowOf(fixture, 22))?.status).toBe("open");
    expect(await fixture.storedEvents(22)).toEqual(["created", "commented"]);
    expect((await fixture.heads(22)).branch).toBe(main);
    expect(fixture.audit.map((event) => [event.ref, event.origin, event.new])).toEqual([
      ["proposal/20", "merge", null],
      ["proposal/21", "merge", null],
    ]);
    expect(await app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
  });

  test("the next write finishes a merged intent: without its commit, without the branch; one that never reached git goes", async () => {
    // Seeded with rows and git alone (no compile), after app.ready(): proposal 10 merged, but its
    // intent never named the commit (a database write failed); proposal 12 merged, archived and
    // its branch deleted, but the row stayed open (a database write failed); proposal 11's merged
    // intent never reached git.
    const fixture = await setup();
    const { main, server, expertId, expertCookie } = fixture;
    const row = (number: number, head: string) => ({
      number,
      title: `#${number}`,
      targetRef: "main",
      ref: `proposal/${number}`,
      baseCommit: main,
      headCommit: head,
      origin: "editor" as const,
      createdBy: expertId,
    });
    const zehn = { [EINKAUF_FILE]: EINKAUF("Zehn") };
    const zwoelf = { [VERTRIEB_FILE]: VERTRIEB("Zwölf") };
    const [head10, merge10, head12, merge12] = (await writeCommits(server.repoPath, [
      { ref: "proposal/10", parent: main, files: zehn, author: AUTHOR },
      {
        ref: "main",
        parent: main,
        merge: 0,
        files: zehn,
        author: EXPERT,
        message: mergeMessage(10),
      },
      // Proposal 12's branch is deleted: its head is on the archive ref only.
      { ref: archiveRefOf(12), parent: main, files: zwoelf, author: AUTHOR },
      {
        ref: "main",
        parent: 1,
        merge: 2,
        files: zwoelf,
        author: EXPERT,
        message: mergeMessage(12),
      },
      { ref: "proposal/11", at: main },
    ])) as [string, string, string, string, string];
    const intentData = { status: "merged", tokenId: null, transport: "rest" };
    for (const [number, head, data] of [
      [10, head10, intentData],
      [11, main, intentData],
      [12, head12, { ...intentData, commit: merge12 }],
    ] as const) {
      await insertProposal(server.db, row(number, head));
      await insertEvent(server.db, { number, type: "created", actor: expertId, data: {} });
      await insertEvent(server.db, { number, type: "close_intent", actor: expertId, data });
    }

    // The creator's withdraw finds proposal 10 merged: the trailer names the commit.
    const withdrawn = await post(fixture, 10, "withdraw", expertCookie);
    expect([withdrawn.status, withdrawn.body.code]).toEqual([409, "proposal_not_open"]);
    expect(await rowOf(fixture, 10)).toMatchObject({ status: "merged", mergeCommit: merge10 });
    expect(await fixture.heads(10)).toMatchObject({ branch: null, archive: head10 });
    expect(await lastEvent(fixture, 10)).toMatchObject({
      type: "merged",
      data: { commit: merge10 },
    });

    // A comment finds proposal 12 merged: the intent is applied at the archived head.
    const comment = await post(fixture, 12, "comments", expertCookie, { body: "Danke" });
    expect([comment.status, comment.body.code]).toEqual([409, "proposal_not_open"]);
    expect(await rowOf(fixture, 12)).toMatchObject({
      status: "merged",
      mergeCommit: merge12,
      mergedBy: expertId,
      headCommit: head12,
    });
    expect(await fixture.storedEvents(12)).toEqual(["created", "close_intent", "merged"]);

    // Proposal 11's intent never reached git: it goes, and the decline closes the proposal.
    const declined = await post(fixture, 11, "decline", expertCookie, { reason: "Doppelt" });
    expect(declined.status, JSON.stringify(declined.body)).toBe(200);
    expect(declined.body).toMatchObject({ number: 11, status: "declined" });
    expect(await fixture.storedEvents(11)).toEqual(["created", "close_intent", "declined"]);

    expect(fixture.audit.map((event) => [event.ref, event.origin, event.new])).toEqual([
      ["proposal/10", "merge", null],
      ["proposal/12", "merge", null],
      ["proposal/11", "review", null],
    ]);
    expect(await fixture.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
  });

  test("a stale decline intent before a merge that landed: the next write finishes it as merged", async () => {
    // The intent a refused decline left when its removal failed, then a merge that goes ahead over
    // it, lands on main and stops at the archive ref: the merged intent is the newest, so the next
    // write, a decline, finishes the merge first and then finds the proposal merged.
    const { fixture, proposal, mergeCommit } = await mergeAfterStaleDecline();
    const declined = await post(fixture, proposal.number, "decline", fixture.expertCookie, {
      reason: "Doppelt",
    });
    expect([declined.status, declined.body.code]).toEqual([409, "proposal_not_open"]);
    expect(declined.body.message).toMatch(/is merged$/);
    await expectMergedOverStaleDecline(fixture, proposal, mergeCommit);
    expect(await fixture.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
  });

  test("a stale decline intent before a merge that landed: the reconcile (f) finishes it as merged", async () => {
    const { fixture, proposal, mergeCommit } = await seededMergeAfterStaleDecline();
    expect(await fixture.app.proposals.reconcile()).toEqual({
      deleted: [],
      closed: [{ number: proposal.number, status: "merged", reconciled: false }],
    });
    await expectMergedOverStaleDecline(fixture, proposal, mergeCommit);
    expect(await fixture.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
  });
});

/**
 * A proposal with the close intent a refused decline left when its removal failed, then a
 * merge that goes ahead over it, lands on main and stops at the archive ref (git refuses it): the
 * branch and the open row stay, and the merged intent is the newest of the two. Returns the merge
 * commit.
 */
async function mergeAfterStaleDecline() {
  const { runner, control } = failingRunner(writesArchiveRef);
  const fixture = await setup({ runner });
  const { repository, main, server, expertId } = fixture;
  const proposal = await fixture.propose({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb neu") });
  await insertEvent(server.db, {
    number: proposal.number,
    type: "close_intent",
    actor: expertId,
    data: STALE_DECLINE,
  });
  control.failing = true;
  const failed = await fixture.merge(proposal.number, {
    expectedHead: proposal.head,
    expectedTargetHead: main,
  });
  control.failing = false;
  expect([failed.status, failed.body.code]).toEqual([500, "internal_error"]);
  const heads = await fixture.heads(proposal.number);
  const mergeCommit = heads.main as string;
  expect((await repository.readCommit(mergeCommit))?.parents).toEqual([main, proposal.head]);
  expect(heads).toEqual({ main: mergeCommit, branch: proposal.head, archive: null });
  expect((await rowOf(fixture, proposal.number))?.status).toBe("open");
  expect(await intentStatuses(fixture, proposal.number)).toEqual(["declined", "merged"]);
  // What `seededMergeAfterStaleDecline` seeds.
  const intent = await lastEvent(fixture, proposal.number);
  expect([intent?.actor, intent?.data]).toEqual([expertId, mergedIntent(mergeCommit)]);
  return { fixture, proposal, mergeCommit };
}

/** The stale decline intent of {@link mergeAfterStaleDecline}, as the refused decline left it. */
const STALE_DECLINE = { status: "declined", reason: "Doppelt", tokenId: null, transport: "rest" };

/**
 * What {@link mergeAfterStaleDecline} leaves, seeded (seed `merged-unarchived`, no git
 * process and no compile): proposal 1 open at its head with the stale decline intent and then
 * Erika's merged one, its merge commit on main, the branch kept and no archive ref.
 */
async function seededMergeAfterStaleDecline() {
  const fixture = await setup({ seed: "merged-unarchived" });
  const { server, expertId } = fixture;
  const [main, head, mergeCommit] = fixture.seeded as [string, string, string];
  const proposal = { number: 1, head };
  await seedProposal(server, {
    number: 1,
    base: main,
    head,
    files: HALF_MERGED,
    createdBy: fixture.keyuser.userId,
  });
  for (const data of [STALE_DECLINE, mergedIntent(mergeCommit)]) {
    await insertEvent(server.db, { number: 1, type: "close_intent", actor: expertId, data });
  }
  return { fixture, proposal, mergeCommit };
}

/** The statuses of a proposal's stored close intents, oldest first. */
async function intentStatuses(fixture: Fixture, number: number): Promise<unknown[]> {
  const rows = await fixture.server.db
    .select({ data: proposalEvents.data })
    .from(proposalEvents)
    .where(and(eq(proposalEvents.number, number), eq(proposalEvents.type, "close_intent")))
    .orderBy(proposalEvents.id);
  return rows.map(({ data }) => data.status);
}

/** Merged by Erika with `mergeCommit` over the stale decline intent, which stays stored. */
async function expectMergedOverStaleDecline(
  fixture: Fixture,
  proposal: { number: number; head: string },
  mergeCommit: string,
): Promise<void> {
  const { expertId } = fixture;
  expect(await rowOf(fixture, proposal.number)).toMatchObject({
    status: "merged",
    mergeCommit,
    mergedBy: expertId,
    headCommit: proposal.head,
    closedAt: null,
    closeReason: null,
  });
  expect(await fixture.heads(proposal.number)).toEqual({
    main: mergeCommit,
    branch: null,
    archive: proposal.head,
  });
  expect(await fixture.storedEvents(proposal.number)).toEqual([
    "created",
    "close_intent",
    "close_intent",
    "merged",
  ]);
  expect(await lastEvent(fixture, proposal.number)).toMatchObject({
    type: "merged",
    actor: expertId,
    data: { commit: mergeCommit },
  });
}

describe("cache", () => {
  test("the merge uses the review's compile, and the merge commit's model is served from cache", async () => {
    const compile = countingCompile();
    const fixture = await setup({ compile });
    const { app } = fixture;
    const { number, head } = await fixture.propose({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb Y") });
    const target = await fixture.commitTo("main", fixture.main, {
      [EINKAUF_FILE]: EINKAUF("Einkauf neu"),
    });
    const review = await app.inject({
      method: "GET",
      url: `/api/v1/proposals/${number}/review`,
      headers: { cookie: fixture.expertCookie },
    });
    expect(ProposalReview.parse(review.json())).toMatchObject({
      canMerge: true,
      targetHead: target,
    });
    const reviewed = compile.calls;
    expect(app.models.mergeCacheStats).toEqual({ hits: 0, compiles: 1 });

    const { commit } = mergedOf(
      await fixture.merge(number, { expectedHead: head, expectedTargetHead: target }),
    );
    expect(app.models.mergeCacheStats).toEqual({ hits: 1, compiles: 1 });
    const model = await app.inject({
      method: "GET",
      url: "/api/v1/refs/main/model",
      headers: { cookie: fixture.expertCookie },
    });
    expect(model.statusCode).toBe(200);
    expect(model.headers.etag).toBe(`"${commit}.${app.models.engineVersion}"`);
    expect(compile.calls).toBe(reviewed);
  });
});
