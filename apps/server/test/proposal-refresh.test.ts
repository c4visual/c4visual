import {
  type FileChanges,
  hasConflictMarkers,
  InvalidResolutionDetails,
  MAX_CONFLICT_TEXT_BYTES,
  MergeConflictDetails,
  MergeProposalResponse,
  ProposalConflicts,
  ProposalDetail,
  ProposalReview,
  ProposalSummary,
  RefreshPreview,
  RefreshProposalResponse,
} from "@c4visual/api-contract";
import { type CompileResult, compile } from "@c4visual/engine";
import type { RenamedKeys } from "@c4visual/model";
import {
  type FileSet,
  type GitRunner,
  type GitWorkspace,
  isWorkspaceFile,
  processGitRunner,
} from "@c4visual/workspace";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { describe, expect, test, vi } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { loadAuthContext } from "../src/auth/grants.ts";
import { type Principal, principalFromAuth } from "../src/auth/permissions.ts";
import { proposalEvents, proposals, users } from "../src/db/schema.ts";
import type { CompileFunction } from "../src/model/model-service.ts";
import type { RefUpdateEvent } from "../src/write/audit.ts";
import {
  proposalCommit,
  seedProposal,
  useSeededRepository,
  writeCommit,
  writeCommits,
} from "./git-seed.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";
import {
  INSERTION_CASES,
  INSERTION_EXPECTED,
  type InsertionCaseName,
  useInsertionFixtures,
} from "./proposal-insertion-fixtures.ts";

// Refreshing a proposal (ADR-0023 "Refresh and scope") over REST on real git and PGlite: the
// target merged into the proposal branch (parents [proposal head, target head], origin merge, no
// rebase), compare-and-swap on both heads, the base moved, the `refreshed` event and the audit;
// conflicts refused without resolutions and shown by the conflicts route (also a README's and a
// rename's texts); each way an Expert resolves (take the proposal, take the target, an
// edited text), never with markers, a lone surrogate or an edited `.bpmn`; the rights (an author in
// scope, an Expert, a resolving author 403, token scopes); a race; the KeyUser's scope after the
// refresh; the gate across a proposal's renamed keys, a client's trailer the rename checker refuses
// mapping nothing; the preview, the gate's verdict before sending; and edits of non-conflicted
// files of the merge result after the gate refused it.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const SYSTEMS = 'system erp "ERP" {\n  category erp\n}\n\nsystem crm "CRM" {\n  category crm\n}\n';
const VERTRIEB = (name = "Vertrieb", uses = "erp") =>
  `department vertrieb "${name}" {\n  uses ${uses}\n}\n`;
const EINKAUF = (name = "Einkauf") => `department einkauf "${name}" {\n  uses erp\n}\n`;
const VERTRIEB_FILE = "departments/vertrieb/vertrieb.c4v";
const EINKAUF_FILE = "departments/einkauf/einkauf.c4v";
const SYSTEMS_FILE = "catalog/systems.c4v";
const BPMN_FILE = "departments/vertrieb/o2c.bpmn";
const NOTES_FILE = "departments/vertrieb/notes.c4v";
const NOTES = "// Notizen\n";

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
  [SYSTEMS_FILE]: SYSTEMS,
  [EINKAUF_FILE]: EINKAUF(),
  [VERTRIEB_FILE]: VERTRIEB(),
};

// The PLM system under key `plm`, with `body`, after the systems of SYSTEMS.
const SYSTEMS_WITH_PLM = (plm: string, body = "") =>
  `${SYSTEMS}\nsystem ${plm} "PLM" {\n  category plm\n${body}}\n`;
// The PLM system and its master data, which names two leading systems (C4V-MD-002).
const PLM_FILES = (plm: string): Record<string, string> => ({
  [SYSTEMS_FILE]: SYSTEMS_WITH_PLM(plm),
  "catalog/masterdata.c4v": `masterData material "Material" {\n  group dispo "Dispo" {\n    leading erp\n    leading ${plm}\n  }\n}\n`,
});

const AUTHOR = { name: "Vera Vertrieb", email: "vera@example.invalid" };
const EXPERT = { name: "Erika Expert", email: "erika@example.invalid" };

// Every test copies one of these: `main` holds BASE, or BASE and notes or the PLM system.
const seededBase = useSeededRepository(
  [{ ref: "main", parent: null, files: BASE, author: AUTHOR }],
  { answerRepeats: true, followRefs: true },
);
// Two non-overlapping edits of one .bpmn, seeded once per file: proposal 1 renames the end
// event on BASE and a `.bpmn`, main, moved since, the first task (`bpmnConflicted`).
const BPMN_OURS = BPMN("Angebot", "Fertig");
const BPMN_THEIRS = BPMN("Anfrage", "Ende");
const seededWithBpmn = useSeededRepository(
  [
    { ref: "main", parent: null, files: { ...BASE, [BPMN_FILE]: BPMN() }, author: AUTHOR },
    proposalCommit({ number: 1, parent: 0, files: { [BPMN_FILE]: BPMN_OURS }, author: AUTHOR }),
    { ref: "main", parent: 0, files: { [BPMN_FILE]: BPMN_THEIRS }, author: AUTHOR },
  ],
  { answerRepeats: true, followRefs: true },
);
const seededWithPlm = useSeededRepository(
  [{ ref: "main", parent: null, files: { ...BASE, ...PLM_FILES("plm") }, author: AUTHOR }],
  { answerRepeats: true, followRefs: true },
);
const seededWithNotes = useSeededRepository(
  [{ ref: "main", parent: null, files: { ...BASE, [NOTES_FILE]: NOTES }, author: AUTHOR }],
  { answerRepeats: true, followRefs: true },
);

// The stale proposal of `conflicted`, seeded once per file: proposal 1 renames Vertrieb on
// BASE, and main, moved since, renames it too and changes Einkauf.
const OURS = VERTRIEB("Vertrieb und Service");
const THEIRS = VERTRIEB("Vertrieb Inland");
const seededConflicted = useSeededRepository(
  [
    { ref: "main", parent: null, files: BASE, author: AUTHOR },
    proposalCommit({ number: 1, parent: 0, files: { [VERTRIEB_FILE]: OURS }, author: AUTHOR }),
    {
      ref: "main",
      parent: 0,
      files: { [VERTRIEB_FILE]: THEIRS, [EINKAUF_FILE]: EINKAUF("Einkauf und Logistik") },
      author: AUTHOR,
    },
  ],
  { answerRepeats: true, followRefs: true },
);

// A client's renamed-keys trailer the rename checker refuses, seeded once per file (a forged
// rename): `old` lacks a leading system (C4V-MD-001) on every side, and
// `victim` names two (C4V-MD-002). Proposal 1 drops victim's first, main, moved since, its second,
// so the merge leaves victim with none: a C4V-MD-001 neither head has. The trailer claims `old`
// became `victim`, although both stay declared: a map that held would bring main's C4V-MD-001 of
// `old` onto `victim` and make the new error look inherited.
const FORGED_FILE = "catalog/masterdata.c4v";
const FORGED = (first: boolean, second: boolean) =>
  [
    'masterData old "Old" {',
    "}",
    "",
    'masterData victim "Victim" {',
    ...(first ? ["  leading erp"] : []),
    "  // between",
    "  // the leading systems",
    ...(second ? ["  leading crm"] : []),
    "}",
    "",
  ].join("\n");
const FORGED_OLD = "data:old";
const FORGED_VICTIM = "data:victim";
const seededForged = useSeededRepository(
  [
    {
      ref: "main",
      parent: null,
      files: { ...BASE, [FORGED_FILE]: FORGED(true, true) },
      author: AUTHOR,
    },
    proposalCommit({
      number: 1,
      parent: 0,
      files: { [FORGED_FILE]: FORGED(false, true) },
      renamedKeys: { [FORGED_OLD]: FORGED_VICTIM },
      author: AUTHOR,
    }),
    { ref: "main", parent: 0, files: { [FORGED_FILE]: FORGED(true, false) }, author: AUTHOR },
  ],
  { answerRepeats: true, followRefs: true },
);

function upsert(files: Record<string, string>): FileChanges {
  return {
    upsert: Object.entries(files).map(([path, content]) => ({ path, content })),
    delete: [],
  };
}

interface Answer {
  readonly status: number;
  readonly body: { code?: string; details?: unknown } & Record<string, unknown>;
}

interface Fixture {
  readonly server: TestServer;
  readonly app: FastifyInstance;
  readonly repository: GitWorkspace;
  /** The first commit of the seed: `main` before a test moves it. */
  readonly main: string;
  /** The ids of the seed's commits, in order. */
  readonly seeded: readonly string[];
  /** The keyuser of Vertrieb (only) who proposes, and their session. */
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
   * The keyuser's next proposal on the seeded `main`, written as the service's create leaves it
   * but without the service (`seedProposal`: one git process instead of about twenty;
   * none with the `head` of a branch the seed holds), with the `C4visual-Renamed-Key`
   * trailers of `renamedKeys`; `number` for a proposal whose earlier numbers the test does not
   * seed.
   */
  propose(
    changes: FileChanges,
    options?: { renamedKeys?: RenamedKeys; head?: string; number?: number },
  ): Promise<{ number: number; head: string }>;
  /** `POST /api/v1/proposals/:number/refresh` as Erika (or with `headers`). */
  refresh(number: number, body: object, headers?: Record<string, string>): Promise<Answer>;
  /** `POST /api/v1/proposals/:number/refresh/preview` as Erika (or with `headers`). */
  preview(number: number, body: object, headers?: Record<string, string>): Promise<Answer>;
  /** `GET /api/v1/proposals/:number/conflicts` as the keyuser (or with `headers`). */
  conflicts(number: number, headers?: Record<string, string>): Promise<Answer>;
  /** The stored event types of a proposal. */
  storedEvents(number: number): Promise<string[]>;
}

const insertionFixtures = useInsertionFixtures();

// The insertion matrix's servers compile through a cache of the file, by file set (as
// test/proposal-comments.test.ts): both merge orders of a case compile the same workspaces
// (the base, both heads, the first merge's tree, the resolved text), the walkthrough's the whole
// example. Each is compiled once, on this thread, which planned the fixtures already. The cache
// keeps the promise, so a result is never compiled twice.
const matrixCompiles = new Map<string, Promise<CompileResult>>();
const compileOnce: CompileFunction = (files: FileSet) => {
  const key = JSON.stringify([...files].sort(([a], [b]) => (a < b ? -1 : 1)));
  let result = matrixCompiles.get(key);
  if (result === undefined) {
    result = compile(files);
    matrixCompiles.set(key, result);
  }
  return result;
};

async function setup(
  options: {
    seed?: "bpmn" | "notes" | "plm" | "conflicted" | "forged";
    runner?: GitRunner;
    insertion?: InsertionCaseName;
    /**
     * With `insertion`: `main` is the base after this proposal merged into it (the seed's
     * `merged`), and only the other proposal's branch is set.
     */
    mergedFirst?: 1 | 2;
  } = {},
): Promise<Fixture> {
  const audit: RefUpdateEvent[] = [];
  const insertion =
    options.insertion === undefined ? undefined : insertionFixtures(options.insertion);
  const seeded =
    insertion?.seed ??
    {
      base: seededBase,
      bpmn: seededWithBpmn,
      notes: seededWithNotes,
      plm: seededWithPlm,
      conflicted: seededConflicted,
      forged: seededForged,
    }[options.seed ?? "base"]();
  const { repoPath, workspace: repository } = await seeded.copy(
    options.runner ? { runner: options.runner } : {},
  );
  if (insertion !== undefined) {
    const merged = options.mergedFirst;
    await writeCommits(
      repoPath,
      merged === undefined
        ? [
            { ref: "main", at: insertion.heads[0] },
            { ref: "proposal/1", at: insertion.heads[1] },
            { ref: "proposal/2", at: insertion.heads[2] },
          ]
        : [
            { ref: "main", at: insertion.merged[merged - 1] as string },
            { ref: `proposal/${3 - merged}`, at: insertion.heads[3 - merged] as string },
          ],
    );
  }
  const server = await startServer({
    config: { repoPath },
    deps: {
      recordAudit: async (event) => void (event.type === "ref-update" && audit.push(event)),
      workspace: repository,
      ...(insertion === undefined ? {} : { compile: compileOnce }),
    },
  });
  const { app, db } = server;
  // Ready first (sessionFor): the startup reconcile would repair rows created before it.
  const keyuserSession = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
  const expertSession = await sessionFor(server, [{ role: "expert" }]);
  await db
    .update(users)
    .set({ displayName: AUTHOR.name, email: AUTHOR.email })
    .where(eq(users.id, keyuserSession.userId));
  await db
    .update(users)
    .set({ displayName: EXPERT.name, email: EXPERT.email })
    .where(eq(users.id, expertSession.userId));
  const commits = insertion?.heads ?? seeded.commits;
  const [main] = commits as [string];
  const commitTo: Fixture["commitTo"] = (ref, parent, files) =>
    writeCommit(repoPath, { ref, parent, files, author: AUTHOR });
  let proposalCount = 0;
  const keyuser = principalFromAuth(
    await loadAuthContext(db, keyuserSession.userId, "session"),
    "rest",
  );
  const send = async (
    method: "GET" | "POST",
    url: string,
    headers: Record<string, string>,
    payload?: object,
  ): Promise<Answer> => {
    const response = await app.inject({ method, url, headers, ...(payload ? { payload } : {}) });
    return { status: response.statusCode, body: response.json() };
  };
  return {
    server,
    app,
    repository,
    main,
    seeded: commits,
    keyuser,
    keyuserCookie: keyuserSession.cookie,
    expertId: expertSession.userId,
    expertCookie: expertSession.cookie,
    audit,
    commitTo,
    propose: async (changes, { renamedKeys, head: seededHead, number: given } = {}) => {
      proposalCount = given ?? proposalCount + 1;
      const number = proposalCount;
      const head = await seedProposal(server, {
        number,
        base: main,
        files: Object.fromEntries(changes.upsert.map((file) => [file.path, file.content])),
        createdBy: keyuser.userId,
        author: AUTHOR,
        ...(seededHead === undefined ? {} : { head: seededHead }),
        ...(renamedKeys === undefined ? {} : { renamedKeys }),
      });
      return { number, head };
    },
    refresh: (number, body, headers = { cookie: expertSession.cookie }) =>
      send("POST", `/api/v1/proposals/${number}/refresh`, headers, body),
    preview: (number, body, headers = { cookie: expertSession.cookie }) =>
      send("POST", `/api/v1/proposals/${number}/refresh/preview`, headers, body),
    conflicts: (number, headers = { cookie: keyuserSession.cookie }) =>
      send("GET", `/api/v1/proposals/${number}/conflicts`, headers),
    storedEvents: async (number) => {
      const rows = await db
        .select({ type: proposalEvents.type })
        .from(proposalEvents)
        .where(eq(proposalEvents.number, number))
        .orderBy(proposalEvents.id);
      return rows.map((row) => row.type);
    },
  };
}

function previewOf(answer: Answer): RefreshPreview {
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return RefreshPreview.parse(answer.body);
}

function refreshedOf(answer: Answer): RefreshProposalResponse {
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return RefreshProposalResponse.parse(answer.body);
}

async function rowOf(fixture: Fixture, number: number) {
  const [row] = await fixture.server.db
    .select()
    .from(proposals)
    .where(eq(proposals.number, number));
  return row;
}

/** Nothing of a refused refresh landed: the branch, the row's head and base, no event. */
async function expectUnrefreshed(
  fixture: Fixture,
  number: number,
  head: string,
  events = ["created"],
): Promise<void> {
  expect(await fixture.repository.resolve(`refs/heads/proposal/${number}`)).toBe(head);
  expect(await rowOf(fixture, number)).toMatchObject({
    status: "open",
    headCommit: head,
    baseCommit: fixture.main,
  });
  expect(await fixture.storedEvents(number)).toEqual(events);
  expect(fixture.audit.filter((event) => event.ref === `proposal/${number}`)).toEqual([]);
}

/**
 * A stale proposal whose Vertrieb file conflicts with main's, on a fixture of the seed
 * `conflicted` (no git process): the heads and the texts.
 */
async function conflicted(fixture: Fixture) {
  const [, seededHead, target] = fixture.seeded as [string, string, string];
  const { number, head } = await fixture.propose(upsert({ [VERTRIEB_FILE]: OURS }), {
    head: seededHead,
  });
  return { number, head, target, ours: OURS, theirs: THEIRS };
}

/** The stale proposal of the seed `bpmn` whose `.bpmn` main changed too (no git process). */
async function bpmnConflicted() {
  const fixture = await setup({ seed: "bpmn" });
  const [, seededHead, target] = fixture.seeded as [string, string, string];
  const { number, head } = await fixture.propose(upsert({ [BPMN_FILE]: BPMN_OURS }), {
    head: seededHead,
  });
  return { fixture, number, head, target };
}

describe("refresh without conflicts", () => {
  test("the author merges main into the branch: parents, trailer, base, event, audit; again is up to date", async () => {
    const fixture = await setup();
    const { repository, main } = fixture;
    const { number, head } = await fixture.propose(
      upsert({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service") }),
    );
    const target = await fixture.commitTo("main", main, {
      [EINKAUF_FILE]: EINKAUF("Einkauf und Logistik"),
    });
    fixture.audit.length = 0;

    const { proposal, commit } = refreshedOf(
      await fixture.refresh(
        number,
        { expectedHead: head, expectedTargetHead: target },
        { cookie: fixture.keyuserCookie },
      ),
    );
    expect(proposal).toMatchObject({ number, head: commit, base: target, stale: false });
    // The branch moved, main did not; the merge commit is the author's, with no proposal trailer.
    expect(await repository.resolve(`refs/heads/proposal/${number}`)).toBe(commit);
    expect(await repository.resolve("refs/heads/main")).toBe(target);
    const info = await repository.readCommit(commit);
    expect(info?.parents).toEqual([head, target]);
    expect(info?.author).toMatchObject(AUTHOR);
    expect(info?.message).toMatch(/^Merge main into proposal\/1\n\nC4visual-Origin: merge\n?$/);
    const files = await repository.readFiles(commit);
    expect([files.get(VERTRIEB_FILE), files.get(EINKAUF_FILE)]).toEqual([
      VERTRIEB("Vertrieb und Service"),
      EINKAUF("Einkauf und Logistik"),
    ]);

    expect(await rowOf(fixture, number)).toMatchObject({
      headCommit: commit,
      baseCommit: target,
      departments: ["vertrieb"],
      touchesCatalog: false,
    });
    const detail = await fixture.app.inject({
      method: "GET",
      url: `/api/v1/proposals/${number}`,
      headers: { cookie: fixture.keyuserCookie },
    });
    const events = ProposalDetail.parse(detail.json()).events;
    expect(events.map((event) => event.type)).toEqual(["created", "refreshed"]);
    expect(events[1]).toMatchObject({
      commit,
      targetHead: target,
      resolved: false,
      by: { id: fixture.keyuser.userId },
    });
    expect(fixture.audit).toEqual([
      {
        type: "ref-update",
        actor: { userId: fixture.keyuser.userId, tokenId: null, transport: "rest" },
        origin: "merge",
        ref: `proposal/${number}`,
        old: head,
        new: commit,
        paths: [EINKAUF_FILE],
      },
    ]);

    // A second refresh brings nothing in.
    const again = await fixture.refresh(number, {
      expectedHead: commit,
      expectedTargetHead: target,
    });
    expect([again.status, again.body.code, again.body.details]).toEqual([
      422,
      "invalid_changes",
      { reason: "up-to-date" },
    ]);
  });

  test("a KeyUser proposal's scope after the refresh still sees only departments/vertrieb/**", async () => {
    const fixture = await setup();
    const { number, head } = await fixture.propose(
      upsert({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service") }),
    );
    // main changes the catalog and another department: never the keyuser's own change.
    const target = await fixture.commitTo("main", fixture.main, {
      [SYSTEMS_FILE]: `${SYSTEMS}\nsystem mes "MES" {\n  category mes\n}\n`,
      [EINKAUF_FILE]: EINKAUF("Einkauf und Logistik"),
    });
    const { commit } = refreshedOf(
      await fixture.refresh(
        number,
        { expectedHead: head, expectedTargetHead: target },
        { cookie: fixture.keyuserCookie },
      ),
    );
    expect(await fixture.repository.changedPaths(target, commit)).toEqual([
      expect.objectContaining({ path: VERTRIEB_FILE }),
    ]);
    expect(await rowOf(fixture, number)).toMatchObject({
      departments: ["vertrieb"],
      touchesCatalog: false,
    });

    // Adding a commit checks changedPaths(mergeBase(main, head), head) plus the new paths.
    const append = await fixture.app.inject({
      method: "POST",
      url: `/api/v1/proposals/${number}/commits`,
      headers: { cookie: fixture.keyuserCookie },
      payload: {
        expectedHead: commit,
        changes: upsert({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb, Service und Export") }),
        origin: "form",
      },
    });
    expect(append.statusCode, append.body).toBe(200);
    expect(ProposalSummary.parse(append.json())).toMatchObject({
      departments: ["org:vertrieb"],
      touchesCatalog: false,
      base: target,
    });
  });

  test("a creator's refresh resets the Rückfrage, an Expert's does not", async () => {
    const fixture = await setup();
    const { number, head } = await fixture.propose(
      upsert({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service") }),
    );
    const ask = await fixture.app.inject({
      method: "POST",
      url: `/api/v1/proposals/${number}/comments`,
      headers: { cookie: fixture.expertCookie },
      payload: { body: "Bitte prüfen", requestsChanges: true },
    });
    expect(ask.statusCode).toBe(201);
    const first = await fixture.commitTo("main", fixture.main, { [EINKAUF_FILE]: EINKAUF("A") });
    const byExpert = refreshedOf(
      await fixture.refresh(number, { expectedHead: head, expectedTargetHead: first }),
    );
    expect(byExpert.proposal.reviewState).toBe("changes_requested");
    expect(await fixture.repository.readCommit(byExpert.commit)).toMatchObject({
      author: expect.objectContaining(EXPERT),
    });

    const second = await fixture.commitTo("main", first, { [EINKAUF_FILE]: EINKAUF("B") });
    const byAuthor = refreshedOf(
      await fixture.refresh(
        number,
        { expectedHead: byExpert.commit, expectedTargetHead: second },
        { cookie: fixture.keyuserCookie },
      ),
    );
    expect(byAuthor.proposal.reviewState).toBeUndefined();
    expect((await rowOf(fixture, number))?.reviewState).toBeNull();
  });

  test("an error the merge introduces (neither head has it) is refused", async () => {
    const fixture = await setup();
    const { number, head } = await fixture.propose(
      upsert({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb", "erp\n  uses crm") }),
    );
    // main drops the CRM the proposal starts to use: each side is fine, the merge is not.
    const target = await fixture.commitTo("main", fixture.main, {
      [SYSTEMS_FILE]: 'system erp "ERP" {\n  category erp\n}\n',
    });
    fixture.audit.length = 0;

    const refused = await fixture.refresh(number, {
      expectedHead: head,
      expectedTargetHead: target,
    });
    expect([refused.status, refused.body.code]).toEqual([422, "compile_errors"]);
    const { introduced } = refused.body.details as { introduced: { code: string }[] };
    expect(introduced.map((finding) => finding.code)).toEqual(["C4V-REF-001"]);
    await expectUnrefreshed(fixture, number, head);
  });

  test("renamed keys: main's errors on an element the proposal renames are main's, a new error still blocks", async () => {
    // main carries C4V-MD-002 on the PLM system (inherited); one proposal renames it
    // (plm -> teamcenter, with its trailer), the other makes the same change without the trailer.
    const fixture = await setup({ seed: "plm" });
    const renamed = await fixture.propose(upsert(PLM_FILES("teamcenter")), {
      renamedKeys: { "element:plm": "element:teamcenter" },
    });
    const unmapped = await fixture.propose(upsert(PLM_FILES("teamcenter")));
    // main moves: C4V-VAL-001 on the PLM system (a line the proposals do not touch), and Vertrieb
    // starts to use `plm`, the key the proposals rename away (an error neither head has).
    const target = await fixture.commitTo("main", fixture.main, {
      [SYSTEMS_FILE]: SYSTEMS_WITH_PLM("plm", "  level 9\n"),
      [VERTRIEB_FILE]: VERTRIEB("Vertrieb", "erp\n  uses plm"),
    });
    const errors = (findings: readonly { code: string; severity: string }[]) =>
      findings
        .filter((finding) => finding.severity === "error")
        .map((finding) => finding.code)
        .sort();

    // The refresh brings VAL-001 in, now on `teamcenter`: main's error through the proposal's
    // rename, so only REF-001 blocks; the inherited MD-002 is in neither list.
    const preview = previewOf(
      await fixture.preview(renamed.number, {
        expectedHead: renamed.head,
        expectedTargetHead: target,
      }),
    );
    expect(preview.canRefresh).toBe(false);
    expect(errors(preview.introducedErrors)).toEqual(["C4V-REF-001"]);
    expect(errors(preview.introduced)).toEqual(["C4V-REF-001", "C4V-VAL-001"]);
    expect(errors(preview.resolved)).toEqual([]);
    // Without the trailer nothing maps: main's VAL-001 counts as new against main too.
    const withoutTrailer = previewOf(
      await fixture.preview(unmapped.number, {
        expectedHead: unmapped.head,
        expectedTargetHead: target,
      }),
    );
    expect(errors(withoutTrailer.introducedErrors)).toEqual(["C4V-REF-001", "C4V-VAL-001"]);

    const refused = await fixture.refresh(renamed.number, {
      expectedHead: renamed.head,
      expectedTargetHead: target,
    });
    expect([refused.status, refused.body.code]).toEqual([422, "compile_errors"]);
    const { introduced } = refused.body.details as { introduced: { code: string }[] };
    expect(introduced.map((finding) => finding.code)).toEqual(["C4V-REF-001"]);
    expect(await fixture.repository.resolve(`refs/heads/proposal/${renamed.number}`)).toBe(
      renamed.head,
    );
  });

  test("a client's renamed-keys trailer the rename checker refuses maps nothing: the new error blocks", async () => {
    const fixture = await setup({ seed: "forged" });
    const [, seededHead, target] = fixture.seeded as [string, string, string];
    const { number, head } = await fixture.propose(upsert({ [FORGED_FILE]: FORGED(false, true) }), {
      head: seededHead,
    });
    const refused = await fixture.refresh(number, {
      expectedHead: head,
      expectedTargetHead: target,
    });
    expect([refused.status, refused.body.code]).toEqual([422, "compile_errors"]);
    // `renamedKeysProblem` refuses `old -> victim` (both stay declared), so main's MD-001 of
    // `old` stays on `old`: victim's MD-001 is new against both heads, and the delta's only error.
    const { introduced } = refused.body.details as {
      introduced: { code: string; severity: string; target?: unknown }[];
    };
    expect(
      introduced
        .filter((finding) => finding.severity === "error")
        .map((finding) => [finding.code, finding.target]),
    ).toEqual([["C4V-MD-001", FORGED_VICTIM]]);
    await expectUnrefreshed(fixture, number, head);
  });
});

describe("conflicts", () => {
  test("refused without resolutions; the conflicts route shows base, both sides and the markers", async () => {
    const fixture = await setup({ seed: "conflicted" });
    const { number, head, target, ours, theirs } = await conflicted(fixture);

    const refused = await fixture.refresh(
      number,
      { expectedHead: head, expectedTargetHead: target },
      { cookie: fixture.keyuserCookie },
    );
    expect([refused.status, refused.body.code]).toEqual([409, "merge_conflict"]);
    expect(MergeConflictDetails.parse(refused.body.details)).toEqual({
      conflicts: [{ path: VERTRIEB_FILE, kind: "content" }],
    });
    await expectUnrefreshed(fixture, number, head);

    const answer = await fixture.conflicts(number);
    expect(answer.status).toBe(200);
    const shown = ProposalConflicts.parse(answer.body);
    expect(shown).toMatchObject({ number, head, targetHead: target, mergeBase: fixture.main });
    // main's other change comes in untouched; the file both changed is the conflict and in no
    // other list.
    expect(shown).toMatchObject({ proposalOnly: [], bothChanged: [], targetOnly: [EINKAUF_FILE] });
    expect(shown.conflicts).toHaveLength(1);
    const [conflict] = shown.conflicts;
    expect(conflict).toMatchObject({
      path: VERTRIEB_FILE,
      kind: "content",
      wholeFile: false,
      base: VERTRIEB(),
      proposal: ours,
      target: theirs,
    });
    // git's markers, the proposal's side first.
    expect(conflict?.marked).toMatch(
      new RegExp(
        `^<{7} ${head}\\ndepartment vertrieb "Vertrieb und Service" \\{\\n={7}\\ndepartment vertrieb "Vertrieb Inland" \\{\\n>{7} ${target}\\n`,
      ),
    );
    expect(hasConflictMarkers(conflict?.marked ?? "")).toBe(true);

    expect((await fixture.conflicts(99)).body.code).toBe("proposal_not_found");
  });

  test("the conflicts route's ETag is both heads: 304 on a match, a new one when a head moves", async () => {
    const fixture = await setup({ seed: "conflicted" });
    const { number, head, target } = await conflicted(fixture);
    const url = `/api/v1/proposals/${number}/conflicts`;
    const get = (headers: Record<string, string> = {}, cookie = fixture.keyuserCookie) =>
      fixture.app.inject({ method: "GET", url, headers: { cookie, ...headers } });

    const first = await get();
    const etag = `"conflicts.v1.${head}.${target}"`;
    expect([first.statusCode, first.headers.etag, first.headers["cache-control"]]).toEqual([
      200,
      etag,
      "private, no-cache",
    ]);

    // The poll of an unchanged proposal: no body, the same validators. Also for another reader.
    const unchanged = await get({ "if-none-match": etag });
    expect([unchanged.statusCode, unchanged.headers.etag, unchanged.body]).toEqual([304, etag, ""]);
    expect((await get({ "if-none-match": etag }, fixture.expertCookie)).statusCode).toBe(304);
    // A matching tag opens nothing: the reader is checked first.
    const anonymous = await fixture.app.inject({
      method: "GET",
      url,
      headers: { "if-none-match": etag },
    });
    expect(anonymous.statusCode).toBe(401);

    // The target moves: the conflicts of the new head, under a new tag.
    const moved = await fixture.commitTo("main", target, { [EINKAUF_FILE]: EINKAUF("Einkauf Z") });
    const afterTarget = await get({ "if-none-match": etag });
    const movedEtag = `"conflicts.v1.${head}.${moved}"`;
    expect([afterTarget.statusCode, afterTarget.headers.etag]).toEqual([200, movedEtag]);
    expect(ProposalConflicts.parse(afterTarget.json())).toMatchObject({ head, targetHead: moved });

    // The proposal moves: its own change to another file, the conflict stays.
    const appended = await fixture.commitTo(`proposal/${number}`, head, {
      [SYSTEMS_FILE]: `${SYSTEMS}\n`,
    });
    const afterHead = await get({ "if-none-match": movedEtag });
    const appendedEtag = `"conflicts.v1.${appended}.${moved}"`;
    expect([afterHead.statusCode, afterHead.headers.etag]).toEqual([200, appendedEtag]);
    expect(ProposalConflicts.parse(afterHead.json())).toMatchObject({
      head: appended,
      targetHead: moved,
      conflicts: [{ path: VERTRIEB_FILE }],
      proposalOnly: [SYSTEMS_FILE],
    });

    // A closed proposal has no conflicts to show, whatever the client holds.
    await fixture.app.proposals.withdraw({
      principal: fixture.keyuser,
      transport: "rest",
      number,
    });
    const closed = await get({ "if-none-match": appendedEtag });
    expect([closed.statusCode, closed.json().code]).toEqual([409, "proposal_not_open"]);
  });

  test("take the proposal side: its text stays, the event says resolved, main merges cleanly after", async () => {
    const fixture = await setup({ seed: "conflicted" });
    const { number, head, target, ours } = await conflicted(fixture);

    const { proposal, commit } = refreshedOf(
      await fixture.refresh(number, {
        expectedHead: head,
        expectedTargetHead: target,
        resolutions: [{ path: VERTRIEB_FILE, take: "proposal" }],
      }),
    );
    expect(proposal).toMatchObject({ head: commit, base: target, stale: false });
    const info = await fixture.repository.readCommit(commit);
    expect(info?.parents).toEqual([head, target]);
    expect(info?.author).toMatchObject(EXPERT);
    const files = await fixture.repository.readFiles(commit);
    expect([files.get(VERTRIEB_FILE), files.get(EINKAUF_FILE)]).toEqual([
      ours,
      EINKAUF("Einkauf und Logistik"),
    ]);
    const [event] = await fixture.server.db
      .select()
      .from(proposalEvents)
      .where(eq(proposalEvents.type, "refreshed"));
    expect(event).toMatchObject({
      actor: fixture.expertId,
      data: { commit, targetHead: target, resolved: true },
    });
    expect(fixture.audit.map((entry) => [entry.ref, entry.old, entry.new, entry.paths])).toEqual([
      [`proposal/${number}`, head, commit, [EINKAUF_FILE]],
    ]);
    const review = await fixture.app.inject({
      method: "GET",
      url: `/api/v1/proposals/${number}/review`,
      headers: { cookie: fixture.expertCookie },
    });
    expect(ProposalReview.parse(review.json())).toMatchObject({
      conflicts: [],
      canMerge: true,
      files: [{ path: VERTRIEB_FILE, change: "modified" }],
    });
  });

  test("take the target side: main's text replaces the proposal's", async () => {
    const fixture = await setup({ seed: "conflicted" });
    const { number, head, target, theirs } = await conflicted(fixture);

    const { commit } = refreshedOf(
      await fixture.refresh(number, {
        expectedHead: head,
        expectedTargetHead: target,
        resolutions: [{ path: VERTRIEB_FILE, take: "target" }],
      }),
    );
    expect((await fixture.repository.readFiles(commit)).get(VERTRIEB_FILE)).toBe(theirs);
    // Nothing of the proposal is left against the target.
    expect(await fixture.repository.changedPaths(target, commit)).toEqual([]);
  });

  test("an edited text: written with LF; markers and lone surrogates are refused, nothing lands", async () => {
    const fixture = await setup({ seed: "conflicted" });
    const { number, head, target } = await conflicted(fixture);
    const marked = ProposalConflicts.parse((await fixture.conflicts(number)).body).conflicts[0]
      ?.marked as string;

    const withMarkers = await fixture.refresh(number, {
      expectedHead: head,
      expectedTargetHead: target,
      resolutions: [{ path: VERTRIEB_FILE, content: marked }],
    });
    expect([withMarkers.status, withMarkers.body.code]).toEqual([422, "invalid_resolution"]);
    expect(InvalidResolutionDetails.parse(withMarkers.body.details)).toEqual({
      reason: "conflict-markers",
      path: VERTRIEB_FILE,
    });
    await expectUnrefreshed(fixture, number, head);

    // A lone surrogate is no Unicode text: UTF-8 would store it as U+FFFD.
    const loneSurrogate = await fixture.refresh(number, {
      expectedHead: head,
      expectedTargetHead: target,
      resolutions: [{ path: VERTRIEB_FILE, content: VERTRIEB("Vertrieb \ud800 Inland") }],
    });
    expect([loneSurrogate.status, loneSurrogate.body.code]).toEqual([422, "invalid_resolution"]);
    expect(InvalidResolutionDetails.parse(loneSurrogate.body.details)).toEqual({
      reason: "not-unicode",
      path: VERTRIEB_FILE,
    });
    await expectUnrefreshed(fixture, number, head);

    // An emoji is a surrogate pair: well-formed, and stored as it is.
    const edited = VERTRIEB("Vertrieb, Service und Inland \u{1f680}");
    const { commit } = refreshedOf(
      await fixture.refresh(number, {
        expectedHead: head,
        expectedTargetHead: target,
        resolutions: [{ path: VERTRIEB_FILE, content: edited.replaceAll("\n", "\r\n") }],
      }),
    );
    expect((await fixture.repository.readFiles(commit)).get(VERTRIEB_FILE)).toBe(edited);
  });

  test("resolutions cover exactly the conflicts: not conflicted, unresolved, twice, none", async () => {
    const fixture = await setup();
    const ours = { [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service"), [BPMN_FILE]: BPMN("A") };
    const { number, head } = await fixture.propose(upsert(ours));
    const target = await fixture.commitTo("main", fixture.main, {
      [VERTRIEB_FILE]: VERTRIEB("Vertrieb Inland"),
      [BPMN_FILE]: BPMN("B"),
      [EINKAUF_FILE]: EINKAUF("Einkauf neu"),
    });
    fixture.audit.length = 0;
    const heads = { expectedHead: head, expectedTargetHead: target };
    const refusal = async (resolutions: object[]) => {
      const answer = await fixture.refresh(number, { ...heads, resolutions });
      expect(answer.status).toBe(422);
      return InvalidResolutionDetails.parse(answer.body.details);
    };

    expect(
      await refusal([
        { path: VERTRIEB_FILE, take: "proposal" },
        { path: BPMN_FILE, take: "proposal" },
        { path: EINKAUF_FILE, take: "target" },
      ]),
    ).toEqual({ reason: "not-conflicted", path: EINKAUF_FILE });
    expect(await refusal([{ path: VERTRIEB_FILE, take: "proposal" }])).toEqual({
      reason: "unresolved",
      path: BPMN_FILE,
    });
    expect(
      await refusal([
        { path: VERTRIEB_FILE, take: "proposal" },
        { path: VERTRIEB_FILE, take: "target" },
      ]),
    ).toEqual({ reason: "duplicate-path", path: VERTRIEB_FILE });
    // An empty list is no resolution at all (the schema wants at least one).
    const empty = await fixture.refresh(number, { ...heads, resolutions: [] });
    expect([empty.status, empty.body.code]).toEqual([400, "bad_request"]);
    await expectUnrefreshed(fixture, number, head);
  });

  test("a .bpmn changed on both sides conflicts although git merges it", async () => {
    // Two non-overlapping edits of one .bpmn (ADR-0025: one whole-file conflict).
    const { fixture, number, head, target } = await bpmnConflicted();
    expect((await fixture.repository.mergeTree(head, target)).status).toBe("clean");
    const heads = { expectedHead: head, expectedTargetHead: target };

    const refused = await fixture.refresh(number, heads);
    expect([refused.status, refused.body.code]).toEqual([409, "merge_conflict"]);
    expect(MergeConflictDetails.parse(refused.body.details)).toEqual({
      conflicts: [{ path: BPMN_FILE, kind: "content" }],
    });
    const shown = ProposalConflicts.parse((await fixture.conflicts(number)).body);
    expect(shown.conflicts).toEqual([
      {
        path: BPMN_FILE,
        kind: "content",
        wholeFile: true,
        base: BPMN(),
        proposal: BPMN_OURS,
        target: BPMN_THEIRS,
        files: { base: "text", proposal: "text", target: "text" },
        marked: null,
      },
    ]);
    await expectUnrefreshed(fixture, number, head);
  });

  test("a .bpmn changed on both sides only takes a side", async () => {
    const { fixture, number, head, target } = await bpmnConflicted();
    const heads = { expectedHead: head, expectedTargetHead: target };

    const edited = await fixture.refresh(number, {
      ...heads,
      resolutions: [{ path: BPMN_FILE, content: BPMN("Anfrage", "Fertig") }],
    });
    expect([edited.status, edited.body.details]).toEqual([
      422,
      { reason: "whole-file", path: BPMN_FILE },
    ]);
    await expectUnrefreshed(fixture, number, head);

    const { commit } = refreshedOf(
      await fixture.refresh(number, {
        ...heads,
        resolutions: [{ path: BPMN_FILE, take: "target" }],
      }),
    );
    expect((await fixture.repository.readFiles(commit)).get(BPMN_FILE)).toBe(BPMN_THEIRS);
  });

  test("a file outside the workspace layout shows both texts and takes a side", async () => {
    // Both add a README (history written outside the app's channels: ADR-0024 refuses one on a
    // push): an add/add conflict outside the layout.
    const fixture = await setup();
    const ours = "# Architektur\n\nVom Vertrieb gepflegt.\n";
    const theirs = "# Architektur\n\nVon der IT gepflegt.\n";
    const { number, head } = await fixture.propose(upsert({ "README.md": ours }));
    const target = await fixture.commitTo("main", fixture.main, { "README.md": theirs });

    const shown = ProposalConflicts.parse((await fixture.conflicts(number)).body);
    expect(shown.conflicts).toEqual([
      {
        path: "README.md",
        kind: "add-add",
        wholeFile: false,
        base: null,
        proposal: ours,
        target: theirs,
        files: { base: "none", proposal: "text", target: "text" },
        marked: expect.stringContaining(
          `<<<<<<< ${head}\nVom Vertrieb gepflegt.\n=======\nVon der IT gepflegt.\n>>>>>>> ${target}\n`,
        ),
      },
    ]);

    const { commit } = refreshedOf(
      await fixture.refresh(number, {
        expectedHead: head,
        expectedTargetHead: target,
        resolutions: [{ path: "README.md", take: "target" }],
      }),
    );
    const tree = (await fixture.repository.readCommit(commit))?.tree as string;
    const readme = (await fixture.repository.readTreeEntries(tree, ["README.md"])).get("README.md");
    expect(
      (await fixture.repository.readBlobs([readme?.oid as string])).get(readme?.oid as string),
    ).toBe(theirs);
  });

  test("a binary file and a symlink are no deletion: taking a side keeps it, an edit is refused", async () => {
    // Both add an image under docs/ (not UTF-8, so no text) and a symlink to it: history written
    // outside the app's channels, such as a non-UTF-8 file or a symlink the repository already
    // held (ADR-0024 refuses both on every push). Add/add conflicts without texts.
    const fixture = await setup();
    const png = "docs/logo.png";
    const link = "docs/current.png";
    const bytes = (last: number) =>
      Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0xff, last]);
    const [seededHead, target] = (await writeCommits(fixture.server.repoPath, [
      {
        ...proposalCommit({ number: 1, parent: fixture.main, files: {}, author: AUTHOR }),
        entries: {
          [png]: { mode: "100644", content: bytes(1) },
          [link]: { mode: "120000", content: "logo-alt.png" },
        },
      },
      {
        ref: "main",
        parent: fixture.main,
        entries: {
          [png]: { mode: "100644", content: bytes(2) },
          [link]: { mode: "120000", content: "logo.png" },
        },
        author: AUTHOR,
      },
    ])) as [string, string];
    const { number, head } = await fixture.propose(upsert({}), { head: seededHead });
    const entriesOf = async (commit: string) => {
      const tree = (await fixture.repository.readCommit(commit))?.tree as string;
      return fixture.repository.readTreeEntries(tree, [png, link]);
    };
    const [ours, theirs] = [await entriesOf(head), await entriesOf(target)];

    const shown = ProposalConflicts.parse((await fixture.conflicts(number)).body);
    const noText = { base: null, proposal: null, target: null, marked: null };
    expect(shown.conflicts).toEqual([
      {
        path: link,
        kind: "add-add",
        wholeFile: false,
        ...noText,
        files: { base: "none", proposal: "symlink", target: "symlink" },
      },
      {
        path: png,
        kind: "add-add",
        wholeFile: false,
        ...noText,
        files: { base: "none", proposal: "binary", target: "binary" },
      },
    ]);

    // An edited text would replace the image or the link with a text file: refused, nothing lands.
    for (const [edited, taken] of [
      [png, link],
      [link, png],
    ] as const) {
      const refused = await fixture.refresh(number, {
        expectedHead: head,
        expectedTargetHead: target,
        resolutions: [
          { path: taken, take: "proposal" },
          { path: edited, content: "" },
        ],
      });
      expect([refused.status, refused.body.code]).toEqual([422, "invalid_resolution"]);
      expect(InvalidResolutionDetails.parse(refused.body.details)).toEqual({
        reason: "not-text",
        path: edited,
      });
    }
    await expectUnrefreshed(fixture, number, head);

    // Taking the proposal's image and main's symlink keeps both as each side has them.
    const { commit } = refreshedOf(
      await fixture.refresh(number, {
        expectedHead: head,
        expectedTargetHead: target,
        resolutions: [
          { path: png, take: "proposal" },
          { path: link, take: "target" },
        ],
      }),
    );
    const merged = await entriesOf(commit);
    expect([merged.get(png), merged.get(link)]).toEqual([ours.get(png), theirs.get(link)]);
    expect(merged.get(png)).toEqual({ mode: "100644", oid: expect.any(String) });
    expect(merged.get(link)?.mode).toBe("120000");
  });

  test("a file above the limit is not read into the conflicts: no texts, taking a side keeps it", async () => {
    // Both add a large export under docs/ (a push brings such a file in): above
    // MAX_CONFLICT_TEXT_BYTES its texts are not sent, nor git's merge with markers.
    const fixture = await setup();
    const csv = "docs/export.csv";
    const large = (side: string) => `${side};${"x".repeat(MAX_CONFLICT_TEXT_BYTES)}\n`;
    const [seededHead, target] = (await writeCommits(fixture.server.repoPath, [
      proposalCommit({
        number: 1,
        parent: fixture.main,
        files: { [csv]: large("Vorschlag") },
        author: AUTHOR,
      }),
      { ref: "main", parent: fixture.main, files: { [csv]: large("Ziel") }, author: AUTHOR },
    ])) as [string, string];
    const { number, head } = await fixture.propose(upsert({}), { head: seededHead });

    const answer = await fixture.conflicts(number);
    expect(JSON.stringify(answer.body).length).toBeLessThan(10_000);
    expect(ProposalConflicts.parse(answer.body).conflicts).toEqual([
      {
        path: csv,
        kind: "add-add",
        wholeFile: false,
        base: null,
        proposal: null,
        target: null,
        files: { base: "none", proposal: "large", target: "large" },
        marked: null,
      },
    ]);

    // Taking main's side keeps its file as it is.
    const { commit } = refreshedOf(
      await fixture.refresh(number, {
        expectedHead: head,
        expectedTargetHead: target,
        resolutions: [{ path: csv, take: "target" }],
      }),
    );
    const entryOf = async (of: string) => {
      const tree = (await fixture.repository.readCommit(of))?.tree as string;
      return (await fixture.repository.readTreeEntries(tree, [csv])).get(csv);
    };
    expect(await entryOf(commit)).toEqual(await entryOf(target));
  });

  test("a rename conflict shows the texts of all three sides", async () => {
    // main moves Vertrieb's file and changes its `uses` line, the proposal changes the same line
    // at the old path: git merges at main's path, where neither the base nor the proposal had it.
    const fixture = await setup();
    const ours = VERTRIEB("Vertrieb", "crm");
    const theirs = 'department vertrieb "Vertrieb" {\n  uses erp // Inland\n}\n';
    const moved = "departments/vertrieb/vertrieb-inland.c4v";
    const { number, head } = await fixture.propose(upsert({ [VERTRIEB_FILE]: ours }));
    const renamed = await fixture.repository.commit({
      ref: "main",
      expectedParent: fixture.main,
      changes: { upsert: new Map([[moved, theirs]]), delete: [VERTRIEB_FILE] },
      author: AUTHOR,
      message: "Vertrieb verschieben",
    });
    if (renamed.status !== "committed") throw new Error("seed conflict on main");
    const target = renamed.commit;

    const shown = ProposalConflicts.parse((await fixture.conflicts(number)).body);
    expect(shown.conflicts).toEqual([
      {
        path: moved,
        kind: "content",
        wholeFile: false,
        base: VERTRIEB(),
        proposal: ours,
        target: theirs,
        files: { base: "text", proposal: "text", target: "text" },
        marked: expect.stringContaining(
          `<<<<<<< ${head}:${VERTRIEB_FILE}\n  uses crm\n=======\n  uses erp // Inland\n>>>>>>> ${target}:${moved}\n`,
        ),
      },
    ]);

    // Taking the proposal's side at main's path: the gate compiles the taken text there (not a
    // deleted file), and the merge commit holds the same text.
    const { commit } = refreshedOf(
      await fixture.refresh(number, {
        expectedHead: head,
        expectedTargetHead: target,
        resolutions: [{ path: moved, take: "proposal" }],
      }),
    );
    const files = await fixture.repository.readFiles(commit);
    expect([files.get(moved), files.has(VERTRIEB_FILE)]).toEqual([ours, false]);
  });

  test("the target's own changes: workspace files only, deletions in, files both changed out", async () => {
    const fixture = await setup({ seed: "notes" });
    const ours = VERTRIEB("Vertrieb und Service");
    const { number, head } = await fixture.propose(upsert({ [VERTRIEB_FILE]: ours }));
    // main has not moved: nothing to bring in.
    expect(ProposalConflicts.parse((await fixture.conflicts(number)).body)).toMatchObject({
      mergeBase: fixture.main,
      targetHead: fixture.main,
      proposalOnly: [VERTRIEB_FILE],
      bothChanged: [],
      targetOnly: [],
    });

    // main makes the proposal's own edit too (git merges it), changes the catalog, deletes the
    // notes and adds a README (no workspace file).
    const moved = await fixture.repository.commit({
      ref: "main",
      expectedParent: fixture.main,
      changes: {
        upsert: new Map(
          Object.entries({
            [VERTRIEB_FILE]: ours,
            [SYSTEMS_FILE]: `${SYSTEMS}\nsystem mes "MES" {\n  category mes\n}\n`,
            "README.md": "# Architektur\n",
          }),
        ),
        delete: [NOTES_FILE],
      },
      author: AUTHOR,
      message: "Seed",
    });
    if (moved.status !== "committed") throw new Error("seed conflict on main");
    const shown = ProposalConflicts.parse((await fixture.conflicts(number)).body);
    expect(shown).toEqual({
      number,
      head,
      targetHead: moved.commit,
      mergeBase: fixture.main,
      conflicts: [],
      // The proposal's own edit, made on main too, merges: both sides changed it.
      proposalOnly: [],
      bothChanged: [VERTRIEB_FILE],
      targetOnly: [SYSTEMS_FILE, NOTES_FILE],
    });
  });

  test("each file by its sides: only the proposal, both merged cleanly, only main", async () => {
    const fixture = await setup({ seed: "notes" });
    // The proposal renames Vertrieb (line 1) and edits its notes; main appends to the same file
    // below the unchanged `uses` line (git merges it) and changes Einkauf.
    const { number, head } = await fixture.propose(
      upsert({
        [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service"),
        [NOTES_FILE]: `${NOTES}// Neu
`,
      }),
    );
    const target = await fixture.commitTo("main", fixture.main, {
      [VERTRIEB_FILE]: `${VERTRIEB()}// Inland
`,
      [EINKAUF_FILE]: EINKAUF("Einkauf und Logistik"),
    });
    expect((await fixture.repository.mergeTree(head, target)).status).toBe("clean");
    expect(ProposalConflicts.parse((await fixture.conflicts(number)).body)).toEqual({
      number,
      head,
      targetHead: target,
      mergeBase: fixture.main,
      conflicts: [],
      proposalOnly: [NOTES_FILE],
      bothChanged: [VERTRIEB_FILE],
      targetOnly: [EINKAUF_FILE],
    });

    // Next to a conflict: main also renames Vertrieb, so that file conflicts and leaves
    // `bothChanged`; the notes main appends to as well merge and take its place.
    const conflicting = await fixture.commitTo("main", target, {
      [VERTRIEB_FILE]: `${VERTRIEB("Vertrieb Inland")}// Inland
`,
      [NOTES_FILE]: `// Oben
${NOTES}`,
    });
    const shown = ProposalConflicts.parse((await fixture.conflicts(number)).body);
    expect(shown.conflicts.map((conflict) => conflict.path)).toEqual([VERTRIEB_FILE]);
    expect(shown).toMatchObject({
      targetHead: conflicting,
      proposalOnly: [],
      bothChanged: [NOTES_FILE],
      targetOnly: [EINKAUF_FILE],
    });
  });
});

describe("rights", () => {
  test("an author resolving is 403, and so are other keyusers and viewers", async () => {
    const fixture = await setup({ seed: "conflicted" });
    const { number, head, target } = await conflicted(fixture);
    const resolve = {
      expectedHead: head,
      expectedTargetHead: target,
      resolutions: [{ path: VERTRIEB_FILE, take: "proposal" }],
    };

    // ADR-0023: Experts resolve; the author sees a notice instead.
    const author = await fixture.refresh(number, resolve, { cookie: fixture.keyuserCookie });
    expect([author.status, author.body.code, author.body.details]).toEqual([
      403,
      "forbidden",
      { reason: "role" },
    ]);
    const other = await sessionFor(fixture.server, [{ role: "keyuser", department: "vertrieb" }]);
    const notAuthor = await fixture.refresh(
      number,
      { expectedHead: head, expectedTargetHead: target },
      { cookie: other.cookie },
    );
    expect([notAuthor.status, notAuthor.body.details]).toEqual([403, { reason: "role" }]);
    const viewer = await sessionFor(fixture.server, [{ role: "viewer" }]);
    expect((await fixture.refresh(number, resolve, { cookie: viewer.cookie })).status).toBe(403);
    expect((await fixture.refresh(number, resolve, {})).status).toBe(401);
    await expectUnrefreshed(fixture, number, head);
  });

  test("an Expert [read, propose] token refreshes without conflicts but never resolves", async () => {
    const fixture = await setup({ seed: "conflicted" });
    const { number, head, target } = await conflicted(fixture);
    const token = await createApiToken(fixture.server.db, {
      userId: fixture.expertId,
      name: "propose",
      expiresInDays: 1,
      scopes: ["read", "propose"],
    });
    const bearer = { authorization: `Bearer ${token.token}` };
    // ADR-0024: resolving needs `commit`, refused before anything is read.
    const scoped = await fixture.refresh(
      number,
      {
        expectedHead: head,
        expectedTargetHead: target,
        resolutions: [{ path: VERTRIEB_FILE, take: "proposal" }],
      },
      bearer,
    );
    expect(scoped).toEqual({
      status: 403,
      body: { code: "forbidden", message: expect.any(String), details: { scope: "commit" } },
    });
    await expectUnrefreshed(fixture, number, head);

    // The same token refreshes a proposal without conflicts (`propose`).
    const clean = await fixture.propose(upsert({ [NOTES_FILE]: NOTES }));
    fixture.audit.length = 0;
    const refreshed = refreshedOf(
      await fixture.refresh(
        clean.number,
        { expectedHead: clean.head, expectedTargetHead: target },
        bearer,
      ),
    );
    expect(refreshed.proposal.base).toBe(target);
    expect(fixture.audit.map((event) => event.actor)).toEqual([
      { userId: fixture.expertId, tokenId: token.info.id, transport: "rest" },
    ]);
  });

  test("a clean merge: viewers see no conflicts, resolutions are refused; closed proposals take no refresh", async () => {
    const fixture = await setup();
    const { number, head } = await fixture.propose(upsert({ [VERTRIEB_FILE]: VERTRIEB("X") }));
    const target = await fixture.commitTo("main", fixture.main, { [EINKAUF_FILE]: EINKAUF("Y") });
    // Every role reads them: KeyUsers and Management see that an Expert has to resolve.
    const viewer = await sessionFor(fixture.server, [{ role: "viewer" }]);
    const clean = await fixture.conflicts(number, { cookie: viewer.cookie });
    expect(ProposalConflicts.parse(clean.body)).toEqual({
      number,
      head,
      targetHead: target,
      mergeBase: fixture.main,
      conflicts: [],
      proposalOnly: [VERTRIEB_FILE],
      bothChanged: [],
      targetOnly: [EINKAUF_FILE],
    });
    // A clean merge has nothing to resolve.
    const resolved = await fixture.refresh(number, {
      expectedHead: head,
      expectedTargetHead: target,
      resolutions: [{ path: VERTRIEB_FILE, take: "target" }],
    });
    expect([resolved.status, resolved.body.details]).toEqual([
      422,
      { reason: "not-conflicted", path: VERTRIEB_FILE },
    ]);

    await fixture.app.proposals.withdraw({
      principal: fixture.keyuser,
      transport: "rest",
      number,
    });
    const answer = await fixture.refresh(number, {
      expectedHead: head,
      expectedTargetHead: target,
    });
    expect([answer.status, answer.body.code]).toEqual([409, "proposal_not_open"]);
    expect((await fixture.conflicts(number)).body.code).toBe("proposal_not_open");
  });
});

describe("edits of the merge result", () => {
  /**
   * A clean textual merge that brings a reference error (ADR-0023 update 2026-11-16): the
   * proposal starts to use the CRM in Vertrieb, main, moved since, drops the CRM. Each side is
   * fine; the merged Vertrieb file references a system neither head lacks alone.
   */
  async function referenceError() {
    const fixture = await setup();
    const proposed = VERTRIEB("Vertrieb", "erp\n  uses crm");
    const { number, head } = await fixture.propose(upsert({ [VERTRIEB_FILE]: proposed }));
    const target = await fixture.commitTo("main", fixture.main, {
      [SYSTEMS_FILE]: 'system erp "ERP" {\n  category erp\n}\n',
    });
    fixture.audit.length = 0;
    const heads = { expectedHead: head, expectedTargetHead: target };
    return { fixture, number, head, target, heads, proposed };
  }

  test("a clean merge with a reference error: the preview names the file, an edit fixes it, the refresh writes it", async () => {
    const { fixture, number, head, target, heads, proposed } = await referenceError();

    // The preview names the file the blocking error points to, with both texts to compare.
    const blocked = previewOf(await fixture.preview(number, heads));
    expect(blocked.canRefresh).toBe(false);
    expect(blocked.editable).toEqual([
      { path: VERTRIEB_FILE, merged: proposed, target: VERTRIEB() },
    ]);
    const refused = await fixture.refresh(number, heads);
    expect([refused.status, refused.body.code]).toEqual([422, "compile_errors"]);

    // The edited merge result passes the gate, checked again; nothing is offered to edit.
    const edited = VERTRIEB("Vertrieb und Service");
    const resolutions = [{ path: VERTRIEB_FILE, content: edited.replaceAll("\n", "\r\n") }];
    const checked = previewOf(await fixture.preview(number, { ...heads, resolutions }));
    expect(checked).toMatchObject({ canRefresh: true, introducedErrors: [], editable: [] });
    await expectUnrefreshed(fixture, number, head);

    // An edit that still uses the CRM is refused by the gate, as before.
    const stillBroken = await fixture.refresh(number, {
      ...heads,
      resolutions: [{ path: VERTRIEB_FILE, content: VERTRIEB("Vertrieb neu", "crm") }],
    });
    expect([stillBroken.status, stillBroken.body.code]).toEqual([422, "compile_errors"]);
    await expectUnrefreshed(fixture, number, head);

    // The refresh: one merge commit with the edit in its tree, origin merge, audited.
    const { proposal, commit } = refreshedOf(
      await fixture.refresh(number, { ...heads, resolutions }),
    );
    expect(proposal).toMatchObject({ number, head: commit, base: target, stale: false });
    const info = await fixture.repository.readCommit(commit);
    expect(info?.parents).toEqual([head, target]);
    expect(info?.author).toMatchObject(EXPERT);
    expect(info?.message).toMatch(/^Merge main into proposal\/1\n\nC4visual-Origin: merge\n?$/);
    const files = await fixture.repository.readFiles(commit);
    expect([files.get(VERTRIEB_FILE), files.get(SYSTEMS_FILE)]).toEqual([
      edited,
      'system erp "ERP" {\n  category erp\n}\n',
    ]);
    expect(await fixture.storedEvents(number)).toEqual(["created", "refreshed"]);
    expect(fixture.audit.map((entry) => [entry.ref, entry.origin, entry.old, entry.paths])).toEqual(
      [[`proposal/${number}`, "merge", head, [SYSTEMS_FILE, VERTRIEB_FILE]]],
    );
  });

  test("refused: no resolve right, stale heads, a side taken, no text file in the merge, a .bpmn, markers, a path outside the workspace", async () => {
    const { fixture, number, head, heads } = await referenceError();
    const edit = (path: string, content = VERTRIEB("Vertrieb und Service")) => ({
      ...heads,
      resolutions: [{ path, content }],
    });
    const reason = (answer: Answer) => {
      expect(answer.status, JSON.stringify(answer.body)).toBe(422);
      return InvalidResolutionDetails.parse(answer.body.details).reason;
    };

    // The author is no Expert, and a [read, propose] token never resolves.
    const byAuthor = await fixture.refresh(number, edit(VERTRIEB_FILE), {
      cookie: fixture.keyuserCookie,
    });
    expect([byAuthor.status, byAuthor.body.code]).toEqual([403, "forbidden"]);
    const token = await createApiToken(fixture.server.db, {
      userId: fixture.expertId,
      name: "propose",
      expiresInDays: 1,
      scopes: ["read", "propose"],
    });
    const byToken = await fixture.refresh(number, edit(VERTRIEB_FILE), {
      authorization: `Bearer ${token.token}`,
    });
    expect([byToken.status, byToken.body.code]).toEqual([403, "forbidden"]);

    // Compare-and-swap on both heads stays.
    const movedTarget = await fixture.refresh(number, {
      ...edit(VERTRIEB_FILE),
      expectedTargetHead: fixture.main,
    });
    expect([movedTarget.status, movedTarget.body.code]).toEqual([409, "ref_changed"]);
    const movedHead = await fixture.refresh(number, {
      ...edit(VERTRIEB_FILE),
      expectedHead: fixture.main,
    });
    expect([movedHead.status, movedHead.body.code]).toEqual([409, "proposal_changed"]);

    // Only an edited text of a text file the merge result holds.
    expect(
      reason(
        await fixture.refresh(number, {
          ...heads,
          resolutions: [{ path: VERTRIEB_FILE, take: "target" }],
        }),
      ),
    ).toBe("not-conflicted");
    expect(reason(await fixture.refresh(number, edit("README.md", "Neu\n")))).toBe("not-in-merge");
    expect(reason(await fixture.refresh(number, edit("departments/vertrieb/neu.c4v")))).toBe(
      "not-in-merge",
    );
    expect(reason(await fixture.preview(number, edit(BPMN_FILE, BPMN())))).toBe("whole-file");
    expect(reason(await fixture.preview(number, edit(SYSTEMS_FILE, "<<<<<<< ours\n")))).toBe(
      "conflict-markers",
    );
    expect(
      reason(
        await fixture.refresh(number, {
          ...heads,
          resolutions: [
            { path: VERTRIEB_FILE, content: VERTRIEB("A") },
            { path: VERTRIEB_FILE, content: VERTRIEB("B") },
          ],
        }),
      ),
    ).toBe("duplicate-path");
    // A path outside the workspace files is no file an edit may name, whatever the merge holds.
    expect(reason(await fixture.refresh(number, edit(".git/config", "[core]\n")))).toBe(
      "not-in-merge",
    );
    const escaping = await fixture.refresh(number, edit("../catalog/systems.c4v"));
    expect([escaping.status, escaping.body.code]).toEqual([400, "bad_request"]);
    await expectUnrefreshed(fixture, number, head);
  });
});

describe("preview", () => {
  test("the gate's verdict before sending: the errors the refresh would refuse, named; nothing written", async () => {
    const fixture = await setup();
    const { number, head } = await fixture.propose(
      upsert({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb", "erp\n  uses crm") }),
    );
    // main drops the CRM the proposal starts to use: each side is fine, the merge is not.
    const target = await fixture.commitTo("main", fixture.main, {
      [SYSTEMS_FILE]: 'system erp "ERP" {\n  category erp\n}\n',
    });
    fixture.audit.length = 0;
    const heads = { expectedHead: head, expectedTargetHead: target };

    // The author, a KeyUser, sees the verdict of a refresh without conflicts.
    const preview = previewOf(
      await fixture.preview(number, heads, { cookie: fixture.keyuserCookie }),
    );
    expect(preview).toMatchObject({ number, head, targetHead: target, canRefresh: false });
    expect(preview.introducedErrors.map((finding) => finding.code)).toEqual(["C4V-REF-001"]);
    expect(preview.introduced).toEqual(expect.arrayContaining(preview.introducedErrors));
    expect(preview.names).toMatchObject({ "org:vertrieb": "Vertrieb" });
    await expectUnrefreshed(fixture, number, head);

    // The refresh refuses with the same errors.
    const refused = await fixture.refresh(number, heads);
    expect([refused.status, refused.body.code]).toEqual([422, "compile_errors"]);
    expect((refused.body.details as { introduced: unknown[] }).introduced).toEqual(
      preview.introducedErrors,
    );
  });

  test("resolutions: the verdict per choice; nothing written", async () => {
    const fixture = await setup({ seed: "conflicted" });
    const { number, head, target } = await conflicted(fixture);
    const heads = { expectedHead: head, expectedTargetHead: target };

    const taken = previewOf(
      await fixture.preview(number, {
        ...heads,
        resolutions: [{ path: VERTRIEB_FILE, take: "proposal" }],
      }),
    );
    expect(taken).toMatchObject({ introducedErrors: [], canRefresh: true });
    // An edited text that uses a system no side has: the new error is named before sending.
    const edited = previewOf(
      await fixture.preview(number, {
        ...heads,
        resolutions: [{ path: VERTRIEB_FILE, content: VERTRIEB("Vertrieb", "nix") }],
      }),
    );
    expect(edited.canRefresh).toBe(false);
    expect(edited.introducedErrors.map((finding) => [finding.code, finding.source?.file])).toEqual([
      ["C4V-REF-001", VERTRIEB_FILE],
    ]);
    await expectUnrefreshed(fixture, number, head);
  });

  test("resolutions: the refresh's refusals and rights; nothing written", async () => {
    const fixture = await setup({ seed: "conflicted" });
    const { number, head, target } = await conflicted(fixture);
    const heads = { expectedHead: head, expectedTargetHead: target };

    // The refresh's refusals: conflicts without resolutions, markers, a moved head.
    const unresolved = await fixture.preview(number, heads);
    expect([unresolved.status, unresolved.body.code]).toEqual([409, "merge_conflict"]);
    const marked = await fixture.preview(number, {
      ...heads,
      resolutions: [{ path: VERTRIEB_FILE, content: "<<<<<<< ours\n" }],
    });
    expect(InvalidResolutionDetails.parse(marked.body.details).reason).toBe("conflict-markers");
    const moved = await fixture.preview(number, { ...heads, expectedTargetHead: fixture.main });
    expect([moved.status, moved.body.code]).toEqual([409, "ref_changed"]);

    // Its rights: the author never previews resolutions; an Expert's [read] token does, since
    // a preview writes nothing.
    const byAuthor = await fixture.preview(
      number,
      { ...heads, resolutions: [{ path: VERTRIEB_FILE, take: "target" }] },
      { cookie: fixture.keyuserCookie },
    );
    expect([byAuthor.status, byAuthor.body.code]).toEqual([403, "forbidden"]);
    const token = await createApiToken(fixture.server.db, {
      userId: fixture.expertId,
      name: "read",
      expiresInDays: 1,
      scopes: ["read"],
    });
    const byToken = await fixture.preview(
      number,
      { ...heads, resolutions: [{ path: VERTRIEB_FILE, take: "target" }] },
      { authorization: `Bearer ${token.token}` },
    );
    expect(previewOf(byToken).canRefresh).toBe(true);
    await expectUnrefreshed(fixture, number, head);
  });
});

describe("compare-and-swap", () => {
  /**
   * A stale proposal on a repository whose git runs `race` (once) before the next merge commit
   * (two parents): a write that moves a head after every check passed, before the ref
   * transaction.
   */
  async function racing() {
    const state: { race: (() => Promise<unknown>) | null } = { race: null };
    const runner: GitRunner = {
      run: async (binary, gitDir, args, options) => {
        if (args[0] === "commit-tree" && args.filter((arg) => arg === "-p").length === 2) {
          const move = state.race;
          state.race = null;
          await move?.();
        }
        return processGitRunner.run(binary, gitDir, args, options);
      },
      start: processGitRunner.start,
    };
    const fixture = await setup({ runner });
    const { number, head } = await fixture.propose(
      upsert({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service") }),
    );
    const target = await fixture.commitTo("main", fixture.main, { [EINKAUF_FILE]: EINKAUF("A") });
    fixture.audit.length = 0;
    return { fixture, state, number, head, target };
  }

  test("moved heads are refused; main moving inside the refresh lands nothing", async () => {
    const { fixture, state, number, head, target } = await racing();

    // The caller's heads, checked first: nothing retries.
    const stale = await fixture.refresh(number, {
      expectedHead: head,
      expectedTargetHead: fixture.main,
    });
    expect(stale).toEqual({
      status: 409,
      body: {
        code: "ref_changed",
        message: expect.any(String),
        details: { expected: fixture.main, actual: target },
      },
    });
    const wrong = await fixture.refresh(number, {
      expectedHead: target,
      expectedTargetHead: target,
    });
    expect([wrong.status, wrong.body.code, wrong.body.details]).toEqual([
      409,
      "proposal_changed",
      { expected: target, actual: head },
    ]);

    // main moves inside the refresh.
    let moved = "";
    state.race = async () => {
      moved = await fixture.commitTo("main", target, { [EINKAUF_FILE]: EINKAUF("B") });
    };
    const lost = await fixture.refresh(number, { expectedHead: head, expectedTargetHead: target });
    expect([lost.status, lost.body.code, lost.body.details]).toEqual([
      409,
      "ref_changed",
      { expected: target, actual: moved },
    ]);
    await expectUnrefreshed(fixture, number, head);
  });

  test("the proposal branch moving inside the refresh lands nothing", async () => {
    const { fixture, state, number, head, target } = await racing();
    let pushed = "";
    state.race = async () => {
      pushed = await fixture.commitTo(`proposal/${number}`, head, {
        [VERTRIEB_FILE]: VERTRIEB("Vertrieb gepusht"),
      });
    };
    const lost = await fixture.refresh(number, { expectedHead: head, expectedTargetHead: target });
    expect([lost.status, lost.body.code, lost.body.details]).toEqual([
      409,
      "proposal_changed",
      { expected: head, actual: pushed },
    ]);
    expect(await fixture.repository.resolve("refs/heads/main")).toBe(target);
    expect(await fixture.storedEvents(number)).toEqual(["created"]);
    expect(fixture.audit).toEqual([]);
  });
});

describe("declaration insertion matrix on real proposal merge/refresh", () => {
  // Each case and order is two or three tests: the first merge with the other proposal's
  // review; then, from the seeded merge of the same tree, the other's refused merge, refused
  // refresh and conflicts (a conflicting case), and its refresh and final merge. As one test a case
  // ran three merges, a review, a preview and a refresh, and took 15 s with two server suites side
  // by side.
  const mergeAs = (fixture: Fixture) => (number: number, head: string, target: string) =>
    fixture.app.inject({
      method: "POST",
      url: `/api/v1/proposals/${number}/merge`,
      headers: { cookie: fixture.expertCookie },
      payload: { expectedHead: head, expectedTargetHead: target },
    });
  const sidesOf = (prepared: ReturnType<typeof insertionFixtures>, firstNumber: number) => ({
    firstText: (firstNumber === 1 ? prepared.firstFiles : prepared.secondFiles)[VERTRIEB_FILE],
    remainingText: (firstNumber === 1 ? prepared.secondFiles : prepared.firstFiles)[VERTRIEB_FILE],
  });
  /** The other proposal, open on its seeded head, after the seed's merge of `firstNumber`. */
  async function afterFirstMerge(name: InsertionCaseName, firstNumber: number) {
    const prepared = insertionFixtures(name);
    const remainingNumber = firstNumber === 1 ? 2 : 1;
    const fixture = await setup({ insertion: name, mergedFirst: firstNumber === 1 ? 1 : 2 });
    const remaining = await fixture.propose(
      upsert({ ...(remainingNumber === 1 ? prepared.firstFiles : prepared.secondFiles) }),
      { head: prepared.heads[remainingNumber], number: remainingNumber },
    );
    const target = prepared.merged[firstNumber - 1] as string;
    const heads = { expectedHead: remaining.head, expectedTargetHead: target };
    return { prepared, fixture, merge: mergeAs(fixture), remaining, target, heads };
  }
  for (const name of INSERTION_CASES) {
    test.each([1, 2])(
      `${name}: proposal %i is merged first; the other's review`,
      async (firstNumber) => {
        const prepared = insertionFixtures(name);
        const fixture = await setup({ insertion: name });
        const merge = mergeAs(fixture);
        const first = await fixture.propose(upsert({ ...prepared.firstFiles }), {
          head: prepared.heads[1],
        });
        const second = await fixture.propose(upsert({ ...prepared.secondFiles }), {
          head: prepared.heads[2],
        });
        const [initial, remaining] =
          firstNumber === 1 ? ([first, second] as const) : ([second, first] as const);
        const { firstText } = sidesOf(prepared, firstNumber);
        const firstAnswer = await merge(initial.number, initial.head, fixture.main);
        expect(firstAnswer.statusCode, firstAnswer.body).toBe(200);
        const target = MergeProposalResponse.parse(firstAnswer.json()).commit;
        const targetText = (await fixture.repository.readFiles(target)).get(VERTRIEB_FILE);
        expect(targetText).toBe(firstText);
        // The next tests start from the seed's merge of the same proposal: the same tree and the
        // same parents (the base, then the proposal head), so they see the merge base the app's
        // merge gives.
        const merged = await fixture.repository.readCommit(target);
        const seeded = await fixture.repository.readCommit(
          prepared.merged[firstNumber - 1] as string,
        );
        expect(merged?.tree).toBe(seeded?.tree);
        expect(merged?.parents).toEqual([prepared.heads[0], initial.head]);
        expect(seeded?.parents).toEqual(merged?.parents);
        const reviewAnswer = await fixture.app.inject({
          method: "GET",
          url: `/api/v1/proposals/${remaining.number}/review`,
          headers: { cookie: fixture.expertCookie },
        });
        expect(reviewAnswer.statusCode, reviewAnswer.body).toBe(200);
        const review = ProposalReview.parse(reviewAnswer.json());
        expect(review.conflicts.map(({ path }) => path)).toEqual(
          prepared.expected === "clean" ? [] : [VERTRIEB_FILE],
        );
        expect(review.canMerge).toBe(prepared.expected === "clean");
      },
    );
    if (INSERTION_EXPECTED[name] === "conflicted")
      test.each([1, 2])(
        `${name}: proposal %i is merged first; the other's merge and refresh are refused`,
        async (firstNumber) => {
          const { prepared, fixture, merge, remaining, target, heads } = await afterFirstMerge(
            name,
            firstNumber,
          );
          const { firstText, remainingText } = sidesOf(prepared, firstNumber);
          const rejected = await merge(remaining.number, remaining.head, target);
          expect([rejected.statusCode, rejected.json().code]).toEqual([409, "merge_conflict"]);
          const refusedRefresh = await fixture.refresh(remaining.number, heads);
          expect([refusedRefresh.status, refusedRefresh.body.code]).toEqual([
            409,
            "merge_conflict",
          ]);
          await expectUnrefreshed(fixture, remaining.number, remaining.head);
          const conflicts = ProposalConflicts.parse(
            (await fixture.conflicts(remaining.number)).body,
          );
          const conflict = conflicts.conflicts.find(({ path }) => path === VERTRIEB_FILE);
          expect(conflict).toMatchObject({
            base: prepared.baseFiles[VERTRIEB_FILE],
            proposal: remainingText,
            target: firstText,
            wholeFile: false,
          });
          expect(hasConflictMarkers(conflict?.marked ?? "")).toBe(true);
        },
      );
    test.each([1, 2])(
      `${name}: proposal %i is merged first; the other's refresh and final merge`,
      async (firstNumber) => {
        const { prepared, fixture, merge, remaining, target, heads } = await afterFirstMerge(
          name,
          firstNumber,
        );
        const { firstText } = sidesOf(prepared, firstNumber);
        // A conflict is resolved by the Expert's explicit edited text keeping both additions, not
        // an automatic union.
        const body =
          prepared.expected === "conflicted"
            ? { ...heads, resolutions: [{ path: VERTRIEB_FILE, content: prepared.resolvedText }] }
            : heads;
        expect(previewOf(await fixture.preview(remaining.number, body)).canRefresh).toBe(true);
        const refreshed = refreshedOf(await fixture.refresh(remaining.number, body));
        expect((await fixture.repository.readCommit(refreshed.commit))?.parents).toEqual([
          remaining.head,
          target,
        ]);
        expect(await fixture.repository.resolve("refs/heads/main")).toBe(target);
        expect((await fixture.repository.readFiles(target)).get(VERTRIEB_FILE)).toBe(firstText);
        const finalAnswer = await merge(remaining.number, refreshed.commit, target);
        expect(finalAnswer.statusCode, finalAnswer.body).toBe(200);
        const final = MergeProposalResponse.parse(finalAnswer.json());
        expect(final.proposal.status).toBe("merged");
        const files = await fixture.repository.readFiles(final.commit);
        expect(files.get(VERTRIEB_FILE)).toBe(prepared.resolvedText);
        expect(hasConflictMarkers(files.get(VERTRIEB_FILE) ?? "")).toBe(false);
        for (const [path, content] of Object.entries(prepared.baseFiles)) {
          if (path === VERTRIEB_FILE) continue;
          // readFiles intentionally returns only workspace formats; also verify ignored README bytes.
          const actual = isWorkspaceFile(path)
            ? files.get(path)
            : (
                await processGitRunner.run("git", fixture.server.repoPath, [
                  "show",
                  `${final.commit}:${path}`,
                ])
              ).stdout.toString("utf8");
          expect(actual, path).toBe(content);
        }
        const compiled = await fixture.app.models.getCompiled(final.commit);
        for (const key of prepared.keys)
          expect(compiled?.result.model.elements[key], key).toBeDefined();
        expect(await fixture.repository.resolve("refs/heads/main")).toBe(final.commit);
      },
    );
  }
});
