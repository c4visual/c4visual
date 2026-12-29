import { randomUUID } from "node:crypto";
import {
  CreateAndMergeProposalResponse,
  type ForbiddenDetails,
  MergeProposalResponse,
  ProposalDetail,
  type ProposalListItem,
  ProposalSummary,
  ProposalsResponse,
} from "@c4visual/api-contract";
import type { EditOperation } from "@c4visual/model";
import { eq } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { departmentsWithKeyUser, hasKeyUser } from "../src/auth/department-keyusers.ts";
import { endUserSessions } from "../src/auth/sessions.ts";
import {
  auditEvents,
  documentApprovals,
  localAccounts,
  proposalDocumentChecks,
  roleMappings,
  users,
} from "../src/db/schema.ts";
import { CONFLICT_CHECK_WAIT_MS } from "../src/proposals/conflict-check.ts";
import { seedProposals, useSeededRepository, writeCommits } from "./git-seed.ts";
import { sessionFor, userWith, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// A department approves its own documents (ADR-0051, #569) over REST: a KeyUser merges, declines and asks back on a
// proposal that holds nothing else, and every way that must stay refused. What counts as nothing else:
// document-approval.test.ts.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });
const startServer = useTestServer({ warm: true, compiles: true });

const LAGER = "departments/lager/lager.c4v";
const SCAN = "departments/lager/scan.md";
const ZOLL = "departments/zoll/zoll.c4v";
const SCENARIO = "scenario/neues-erp";
const lager = `department lager "Lager" {
  process annehmen "Ware annehmen" {
    step scannen "Scannen" { manual }
    step buchen "Buchen" { manual }
  }

  document scan "Ware scannen" {
    kind work_instruction
    file "scan.md"
    describes annehmen step "scannen"
  }

  document regeln "Regeln" {
    kind work_instruction
    url "https://dms.example/7"
  }

  process versenden "Ware versenden" {
  }
}
`;
const zoll = `department zoll "Zoll" {
  document merkblatt "Merkblatt" { kind work_instruction url "https://dms.example/1" }
}
`;
const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/anleitungen.c4v":
    'document stoerung "Störung" {\n  kind system_guide\n  url "https://dms.example/2"\n}\n',
  [LAGER]: lager,
  [SCAN]: "# Scannen\n",
  [ZOLL]: zoll,
};
const seeded = useSeededRepository(
  [
    { ref: "main", parent: null, files: BASE },
    { ref: SCENARIO, parent: 0, files: { [SCAN]: "# Scannen im neuen ERP\n" } },
  ],
  { answerRepeats: true, followRefs: true },
);

interface Person {
  readonly cookie: string;
  readonly userId: string;
}

async function setup(deps: { readonly conflictWaitMs?: number } = {}) {
  const { commits, copy } = seeded();
  const { repoPath, workspace } = await copy();
  const server = await startServer({ config: { repoPath }, deps: { workspace, ...deps } });
  const person = async (name: string, grants: Parameters<typeof sessionFor>[1]) => {
    const made = await sessionFor(server, grants);
    await server.db
      .update(users)
      .set({ displayName: name, email: `${name.toLowerCase()}@example.com` })
      .where(eq(users.id, made.userId));
    return made;
  };
  const call = async (
    who: Person | { readonly token: string },
    method: "GET" | "POST",
    url: string,
    payload?: object,
  ) => {
    const answer = await server.app.inject({
      method,
      url,
      headers: "token" in who ? { authorization: `Bearer ${who.token}` } : { cookie: who.cookie },
      ...(payload === undefined ? {} : { payload }),
    });
    return { status: answer.statusCode, body: answer.json() };
  };
  const head = async (ref: string) => (await workspace.resolve(ref)) as string;
  /** A proposal of files, as the editor or an upload makes it. */
  const propose = async (
    who: Person,
    files: Readonly<Record<string, string>>,
    options: { target?: string; delete?: string[] } = {},
  ) => {
    const target = options.target ?? "main";
    const made = await call(who, "POST", "/api/v1/proposals", {
      title: "Anleitung",
      target,
      baseCommit: await head(target),
      changes: {
        upsert: Object.entries(files).map(([path, content]) => ({ path, content })),
        delete: options.delete ?? [],
      },
      origin: "editor",
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    return ProposalSummary.parse(made.body);
  };
  const operate = async (who: Person, operations: readonly EditOperation[]) => {
    const made = await call(who, "POST", "/api/v1/proposals", {
      source: "operations",
      title: "Anleitung",
      target: "main",
      base: await head("main"),
      operations,
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    return ProposalSummary.parse(made.body);
  };
  const merge = async (
    who: Person | { readonly token: string },
    proposal: Pick<ProposalSummary, "number" | "head" | "target">,
    expectedTargetHead?: string,
  ) =>
    call(who, "POST", `/api/v1/proposals/${proposal.number}/merge`, {
      expectedHead: proposal.head,
      expectedTargetHead: expectedTargetHead ?? (await head(proposal.target)),
    });
  const decline = (who: Person | { readonly token: string }, number: number) =>
    call(who, "POST", `/api/v1/proposals/${number}/decline`, { reason: "Stimmt nicht." });
  const ask = (who: Person | { readonly token: string }, number: number) =>
    call(who, "POST", `/api/v1/proposals/${number}/comments`, {
      body: "Stimmt die Maske?",
      requestsChanges: true,
    });
  const detail = async (who: Person, number: number) => {
    const { status, body } = await call(who, "GET", `/api/v1/proposals/${number}`);
    expect(status, JSON.stringify(body)).toBe(200);
    return ProposalDetail.parse(body);
  };
  const list = async (who: Person) => {
    const { status, body } = await call(who, "GET", "/api/v1/proposals?status=open");
    expect(status, JSON.stringify(body)).toBe(200);
    return ProposalsResponse.parse(body).proposals;
  };
  return {
    server,
    workspace,
    repoPath,
    commits: commits as [string, string],
    call,
    head,
    propose,
    operate,
    merge,
    decline,
    ask,
    detail,
    list,
    person,
    settled: () => server.app.proposals.approvalsSettled(),
    keyuser: await person("Lena", [{ role: "keyuser", department: "lager" }]),
    colleague: await person("Lars", [{ role: "keyuser", department: "lager" }]),
    stranger: await person("Zoe", [{ role: "keyuser", department: "zoll" }]),
    viewer: await person("Vera", [{ role: "viewer" }]),
    expert: await person("Emil", [{ role: "expert" }]),
  };
}
type Started = Awaited<ReturnType<typeof setup>>;

const refusal = ({ status, body }: { status: number; body: { details?: ForbiddenDetails } }) => [
  status,
  body.details,
];
/** What a merge records as approved (`approval.approves`): for a KeyUser of Lager, for an Expert, for a viewer or a token. */
const LAGER_ONLY = { departments: ["org:lager"], catalog: false };
const CATALOG_ONLY = { departments: [], catalog: true };
const NOTHING = { departments: [], catalog: false };
const TEXT = { [SCAN]: "# Scannen\n\nZuerst das Licht an.\n" };
const MIXED = { [LAGER]: lager.replace('"Ware annehmen"', '"Ware prüfen"') };

describe("a KeyUser approves documents of the own department", () => {
  test("every operation on a document, one proposal after the other", async () => {
    const s = await setup();
    const document = "document:lager.regeln" as const;
    const operations: EditOperation[] = [
      {
        op: "addDocument",
        department: "org:lager",
        name: "Packen",
        kind: "test_case",
        url: "https://dms.example/3",
        describes: [{ target: "process:versenden" }],
      },
      { op: "renameDocument", document, name: "Regeln im Lager" },
      { op: "setDocumentField", document, kind: "test_case" },
      { op: "setDocumentField", document, url: "https://dms.example/8" },
      {
        op: "setDocumentField",
        document,
        describes: [{ target: "process:annehmen", step: "buchen" }],
      },
      { op: "removeDocument", document: "document:lager.scan" },
    ];
    for (const operation of operations) {
      const answer = await s.merge(s.colleague, await s.operate(s.keyuser, [operation]));
      expect(answer.status, `${operation.op}: ${JSON.stringify(answer.body)}`).toBe(200);
      MergeProposalResponse.parse(answer.body);
    }
    const files = await s.workspace.readFiles(await s.head("main"));
    expect(files.get(LAGER)).toContain('document regeln "Regeln im Lager"');
    expect(files.get(LAGER)).not.toContain("document scan");
    expect(await s.workspace.readFile("main", SCAN)).toBeNull();
  });

  test("whoever wrote it, on main and on a scenario; the text then reads approved, with who wrote it", async () => {
    const s = await setup();
    const both = await s.propose(s.expert, TEXT);
    const merged = await s.merge(s.keyuser, both);
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
    const own = await s.propose(
      s.keyuser,
      { [SCAN]: "Selbst geschrieben.\n" },
      { target: SCENARIO },
    );
    expect((await s.merge(s.keyuser, own)).status).toBe(200);

    const approvalAt = async (ref: string) =>
      (
        await s.call(
          s.viewer,
          "GET",
          `/api/v1/refs/${encodeURIComponent(ref)}/documents/document:lager.scan`,
        )
      ).body.approval;
    expect(await approvalAt("main")).toMatchObject({
      state: "approved",
      person: "Lena",
      writer: "Emil",
      sameAsWriter: false,
    });
    expect(await approvalAt(SCENARIO)).toMatchObject({
      state: "approved",
      person: "Lena",
      writer: "Lena",
      sameAsWriter: true,
    });
    const versions = await s.call(
      s.viewer,
      "GET",
      `/api/v1/refs/${encodeURIComponent(SCENARIO)}/documents/document:lager.scan/versions`,
    );
    expect(versions.body.versions[0].approval).toMatchObject({
      person: "Lena",
      sameAsWriter: true,
    });
    // The audit log names the KeyUser for the merge and the branch's end.
    const events = await s.server.db
      .select({ ref: auditEvents.ref, actor: auditEvents.actorId, origin: auditEvents.origin })
      .from(auditEvents)
      .where(eq(auditEvents.origin, "merge"));
    expect(events).toEqual([
      { ref: "main", actor: s.keyuser.userId, origin: "merge" },
      { ref: both.ref, actor: s.keyuser.userId, origin: "merge" },
      { ref: SCENARIO, actor: s.keyuser.userId, origin: "merge" },
      { ref: own.ref, actor: s.keyuser.userId, origin: "merge" },
    ]);
  });

  test("the writer is who changed the text last, not who put it up to date", async () => {
    const s = await setup();
    const proposal = await s.propose(s.colleague, TEXT);
    // Something else moved main; the refresh is a commit of the proposal, too.
    const elsewhere = await s.propose(s.expert, {
      "catalog/neu.c4v": 'system neu "Neu" {\n  category erp\n}\n',
    });
    expect((await s.merge(s.expert, elsewhere)).status).toBe(200);
    const refreshed = await s.call(
      s.expert,
      "POST",
      `/api/v1/proposals/${proposal.number}/refresh`,
      {
        expectedHead: proposal.head,
        expectedTargetHead: await s.head("main"),
      },
    );
    expect(refreshed.status, JSON.stringify(refreshed.body)).toBe(200);
    const merged = await s.merge(s.keyuser, refreshed.body.proposal);
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
    const [row] = await s.server.db
      .select()
      .from(documentApprovals)
      .where(eq(documentApprovals.commit, merged.body.commit));
    expect(row).toMatchObject({
      state: "approved",
      personId: s.keyuser.userId,
      writerId: s.colleague.userId,
      writerName: "Lars",
    });
  });

  test("declines and asks back, but not on the own proposal", async () => {
    const s = await setup();
    const first = await s.propose(s.expert, TEXT);
    expect((await s.ask(s.keyuser, first.number)).status).toBe(201);
    expect((await s.detail(s.expert, first.number)).reviewState).toBe("changes_requested");
    const declined = await s.decline(s.keyuser, first.number);
    expect(declined.body).toMatchObject({ status: "declined" });
    const own = await s.propose(s.keyuser, TEXT);
    expect(refusal(await s.ask(s.keyuser, own.number))).toEqual([403, { reason: "role" }]);
  });

  test("an Expert's merge still reads taken over", async () => {
    const s = await setup();
    const merged = await s.merge(s.expert, await s.propose(s.keyuser, TEXT));
    expect(merged.status).toBe(200);
    const [row] = await s.server.db
      .select()
      .from(documentApprovals)
      .where(eq(documentApprovals.commit, merged.body.commit));
    expect(row).toMatchObject({ state: "taken-over", writerId: s.keyuser.userId });
  });
});

describe("saving and approving in one step", () => {
  const body = async (s: Started, files: Readonly<Record<string, string>>, target = "main") => ({
    title: "Anleitung",
    target,
    baseCommit: await s.head(target),
    changes: {
      upsert: Object.entries(files).map(([path, content]) => ({ path, content })),
      delete: [],
    },
    origin: "form",
  });
  const save = async (s: Started, who: Person | { readonly token: string }, payload: object) => {
    const answer = await s.call(who, "POST", "/api/v1/proposals/create-and-merge", payload);
    return answer.status === 201 ? CreateAndMergeProposalResponse.parse(answer.body) : answer;
  };
  const operations = async (s: Started, requestId?: string) => ({
    source: "operations",
    title: "Packen",
    target: "main",
    base: await s.head("main"),
    ...(requestId === undefined ? {} : { requestId }),
    operations: [
      {
        op: "addDocument",
        department: "org:lager",
        name: "Packen",
        kind: "work_instruction",
        file: "departments/lager/packen.md",
        describes: [{ target: "process:versenden" }],
      },
    ],
    extraChanges: {
      upsert: [{ path: "departments/lager/packen.md", content: "# Packen\n" }],
      delete: [],
    },
  });
  const count = async (s: Started) => {
    const { body: answer } = await s.call(s.expert, "GET", "/api/v1/proposals");
    return ProposalsResponse.parse(answer).totals;
  };

  test("on main and on a scenario: history, audit log and approval as for every proposal", async () => {
    const s = await setup();
    for (const target of ["main", SCENARIO]) {
      const saved = await save(s, s.keyuser, await body(s, TEXT, target));
      expect(saved).toMatchObject({
        merged: true,
        commit: await s.head(target),
        proposal: { status: "merged", target, createdBy: { id: s.keyuser.userId } },
      });
      const { proposal } = saved as CreateAndMergeProposalResponse;
      expect(await s.workspace.readFile(target, SCAN)).toBe(TEXT[SCAN]);
      const { events } = await s.detail(s.expert, proposal.number);
      expect(events.map(({ type, by }) => [type, by?.id])).toEqual([
        ["created", s.keyuser.userId],
        ["merged", s.keyuser.userId],
      ]);
      const log = await s.server.db
        .select({ ref: auditEvents.ref, origin: auditEvents.origin, actor: auditEvents.actorId })
        .from(auditEvents)
        .where(eq(auditEvents.type, "ref-update"))
        .orderBy(auditEvents.id);
      expect(log.slice(-3)).toEqual([
        { ref: proposal.ref, origin: "form", actor: s.keyuser.userId },
        { ref: target, origin: "merge", actor: s.keyuser.userId },
        { ref: proposal.ref, origin: "merge", actor: s.keyuser.userId },
      ]);
      const text = await s.call(
        s.viewer,
        "GET",
        `/api/v1/refs/${encodeURIComponent(target)}/documents/document:lager.scan`,
      );
      expect(text.body.approval).toMatchObject({
        state: "approved",
        person: "Lena",
        writer: "Lena",
        sameAsWriter: true,
      });
    }
  });

  test("a new document from the form; the same request twice makes one proposal", async () => {
    const s = await setup();
    const payload = await operations(s, randomUUID());
    const first = await save(s, s.keyuser, payload);
    expect(first).toMatchObject({ merged: true, commit: await s.head("main") });
    const again = await save(s, s.keyuser, payload);
    expect(again).toMatchObject({ merged: true, commit: await s.head("main") });
    expect(await count(s)).toEqual({ open: 0, merged: 1, declined: 0, withdrawn: 0 });
  });

  test("a text alone, sent again after a lost answer: one proposal, merged once", async () => {
    const s = await setup();
    const payload = { ...(await body(s, TEXT)), requestId: randomUUID() };
    // The first request made the proposal and never got to its merge.
    const made = await s.call(s.keyuser, "POST", "/api/v1/proposals", payload);
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const { number } = made.body;
    expect(await s.call(s.keyuser, "POST", "/api/v1/proposals", payload)).toMatchObject({
      status: 201,
      body: { number },
    });
    expect(await count(s)).toMatchObject({ open: 1, merged: 0 });
    const finished = await save(s, s.keyuser, payload);
    const commit = await s.head("main");
    expect(finished).toMatchObject({ merged: true, commit, proposal: { number } });
    expect(await save(s, s.keyuser, payload)).toEqual(finished);
    expect(await s.head("main")).toBe(commit);
    const other = { ...payload, title: "Andere Anleitung" };
    expect(await save(s, s.keyuser, other)).toMatchObject({
      status: 409,
      body: { code: "conflict" },
    });
    expect(await count(s)).toEqual({ open: 0, merged: 1, declined: 0, withdrawn: 0 });
  });

  test("the gate refuses: nothing is written", async () => {
    const s = await setup();
    const before = await s.head("main");
    const broken = await save(s, s.keyuser, {
      ...(await body(s, {})),
      changes: { upsert: [], delete: [SCAN] },
    });
    expect(broken).toMatchObject({ status: 422, body: { code: "compile_errors" } });
    expect(await s.head("main")).toBe(before);
    expect((await count(s)).open).toBe(0);
  });

  test("the version has moved: the proposal stays open and the answer says why", async () => {
    const s = await setup();
    const payloads = [await body(s, TEXT), await operations(s)];
    expect(
      (await s.merge(s.expert, await s.propose(s.expert, { "catalog/neu.c4v": "// neu\n" })))
        .status,
    ).toBe(200);
    const moved = await s.head("main");
    for (const payload of payloads) {
      const saved = await save(s, s.keyuser, payload);
      expect(saved).toMatchObject({
        merged: false,
        proposal: { status: "open" },
        refused: { code: "ref_changed" },
      });
      const { proposal } = saved as CreateAndMergeProposalResponse;
      expect(await s.head("main")).toBe(moved);
      expect((await s.detail(s.keyuser, proposal.number)).status).toBe("open");
    }
  });

  test("whoever may not approve gets an open proposal, a token nothing", async () => {
    const s = await setup();
    const before = await s.head("main");
    const mixed = await save(s, s.keyuser, await body(s, { ...MIXED, ...TEXT }));
    expect(mixed).toMatchObject({
      merged: false,
      proposal: { status: "open" },
      refused: { code: "forbidden", details: { reason: "role", expertsOnly: "content" } },
    });
    // Another department's file is refused as on every create, and nothing is made.
    expect(await save(s, s.stranger, await body(s, TEXT))).toMatchObject({ status: 403 });
    expect(await save(s, s.viewer, await body(s, TEXT))).toMatchObject({ status: 403 });
    const { token } = await createApiToken(s.server.db, {
      userId: s.expert.userId,
      name: "skript",
      expiresInDays: 30,
      scopes: ["read", "propose", "commit"],
    });
    expect(await save(s, { token }, await body(s, TEXT))).toMatchObject({
      status: 403,
      body: { code: "session_required" },
    });
    expect(await s.head("main")).toBe(before);
    expect((await count(s)).open).toBe(1);
  });

  test("a merge that fails half way is never told as refused", async () => {
    const s = await setup();
    const { proposals } = s.server.app;
    const merge = proposals.merge.bind(proposals);
    const spy = vi.spyOn(proposals, "merge");
    // The target moved, then something broke: reading the proposal tells.
    spy.mockImplementationOnce(async (input) => {
      await merge(input);
      throw new Error("lost");
    });
    const saved = await save(s, s.keyuser, await body(s, TEXT));
    expect(saved).toMatchObject({ merged: true, commit: await s.head("main") });
    expect((saved as CreateAndMergeProposalResponse).proposal).not.toHaveProperty("events");
    // Not even that can be read: nobody says whether it is in.
    spy.mockRejectedValueOnce(new Error("lost"));
    const read = vi.spyOn(proposals, "read").mockRejectedValueOnce(new Error("lost"));
    expect(await save(s, s.keyuser, await body(s, { [SCAN]: "Neu.\n" }))).toMatchObject({
      merged: false,
      refused: { code: "internal_error" },
    });
    spy.mockRestore();
    read.mockRestore();
  });

  test("a repeated request after a decline says that it is closed", async () => {
    const s = await setup();
    const payload = await operations(s, randomUUID());
    const made = await s.call(s.keyuser, "POST", "/api/v1/proposals", payload);
    expect((await s.decline(s.expert, made.body.number)).status).toBe(200);
    expect(await save(s, s.keyuser, payload)).toMatchObject({
      merged: false,
      proposal: { status: "declined" },
      refused: { code: "proposal_not_open" },
    });
  });

  test("a repeated request never lets in what somebody added since", async () => {
    const s = await setup();
    const payload = await operations(s, randomUUID());
    const main = payload.base;
    // The first one made the proposal, and its merge was refused.
    const made = await s.call(s.keyuser, "POST", "/api/v1/proposals", payload);
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const { number, head } = ProposalSummary.parse(made.body);
    const added = await s.call(s.expert, "POST", `/api/v1/proposals/${number}/commits`, {
      expectedHead: head,
      changes: {
        upsert: [{ path: "departments/lager/packen.md", content: "# Anders\n" }],
        delete: [],
      },
      origin: "editor",
    });
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    expect(await save(s, s.keyuser, payload)).toMatchObject({
      merged: false,
      proposal: { number },
      refused: { code: "proposal_changed" },
    });
    expect(await s.head("main")).toBe(main);
  });
});

describe("what a KeyUser does not approve", () => {
  /** Merge, decline and Rückfrage as `who`; nothing may have changed afterwards. */
  const refusedAll = async (
    s: Started,
    who: Person | { readonly token: string },
    proposal: ProposalSummary,
  ) => {
    const before = await s.head(proposal.target);
    const answers = [
      await s.merge(who, proposal),
      await s.decline(who, proposal.number),
      await s.ask(who, proposal.number),
    ].map(refusal);
    expect(await s.head(proposal.target)).toBe(before);
    const after = await s.detail(s.expert, proposal.number);
    expect([after.status, after.reviewState, after.head]).toEqual([
      "open",
      undefined,
      proposal.head,
    ]);
    return answers;
  };
  const three = (details: ForbiddenDetails | undefined) =>
    Array.from({ length: 3 }, () => [403, details]);

  test("anything besides documents, another department's, the catalog's", async () => {
    const s = await setup();
    const mixed = await s.propose(s.colleague, { ...MIXED, ...TEXT });
    expect(await refusedAll(s, s.keyuser, mixed)).toEqual(
      three({ reason: "role", expertsOnly: "content" }),
    );
    const other = await s.propose(s.stranger, { [ZOLL]: zoll.replace("example/1", "example/9") });
    expect(await refusedAll(s, s.keyuser, other)).toEqual(three({ reason: "department" }));
    const guide = await s.propose(s.expert, {
      "catalog/anleitungen.c4v": (BASE["catalog/anleitungen.c4v"] as string).replace("/2", "/4"),
    });
    expect(await refusedAll(s, s.keyuser, guide)).toEqual(
      three({ reason: "role", expertsOnly: "catalog" }),
    );
    // The right belongs to the department, not to having written it.
    const theirs = await s.propose(s.expert, TEXT);
    expect(await refusedAll(s, s.stranger, theirs)).toEqual(three({ reason: "department" }));
  });

  test("a KeyUser of two departments approves for each of them alone, never for both at once", async () => {
    const s = await setup();
    const both = await s.person("Kim", [
      { role: "keyuser", department: "lager" },
      { role: "keyuser", department: "zoll" },
    ]);
    const RENAMED = { [ZOLL]: zoll.replace('"Merkblatt"', '"Merkblatt Zoll"') };
    // Whether somebody may ask at all is judged by one of their departments; the answer always goes by the documents.
    const second = await s.propose(s.expert, RENAMED);
    expect(await refusedAll(s, s.keyuser, second)).toEqual(three({ reason: "department" }));
    expect((await s.merge(both, second)).status).toBe(200);
    const mixed = await s.propose(s.expert, {
      ...TEXT,
      [ZOLL]: zoll.replace('"Merkblatt"', '"Merkblatt neu"'),
    });
    expect(await refusedAll(s, both, mixed)).toEqual(
      three({ reason: "role", expertsOnly: "departments" }),
    );
    expect((await s.merge(both, await s.propose(s.expert, TEXT))).status).toBe(200);
  });

  test("a viewer nothing, a token nothing, also one that kept commit from an earlier role", async () => {
    const s = await setup();
    const proposal = await s.propose(s.expert, TEXT);
    const viewer = await refusedAll(s, s.viewer, proposal);
    // The routes refuse a viewer before anything is looked at.
    expect(viewer).toEqual([
      [403, undefined],
      [403, undefined],
      [403, { reason: "role" }],
    ]);
    const { token } = await createApiToken(s.server.db, {
      userId: s.keyuser.userId,
      name: "frueher-expert",
      expiresInDays: 30,
      scopes: ["read", "propose", "commit"],
    });
    expect(await refusedAll(s, { token }, proposal)).toEqual(
      three({ reason: "token-scope", scope: "commit" }),
    );
  });

  test("a scenario on its way to main, also when only a document changed in it", async () => {
    const s = await setup();
    const made = await s.call(s.expert, "POST", "/api/v1/scenarios/neues-erp/proposals", {
      title: "Go-live",
      expectedHead: s.commits[1],
    });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    const proposal = ProposalSummary.parse(made.body);
    expect(await refusedAll(s, s.keyuser, proposal)).toEqual(
      three({ reason: "role", expertsOnly: "scenario" }),
    );
    expect((await s.detail(s.keyuser, proposal.number)).approval).toEqual({
      by: "experts",
      reason: "scenario",
      allowed: false,
      refusal: "role",
      approves: LAGER_ONLY,
    });
  });

  test("a conflict, a refresh that resolves one, somebody else's proposal", async () => {
    const s = await setup();
    const proposal = await s.propose(s.colleague, TEXT);
    expect(
      (await s.merge(s.expert, await s.propose(s.expert, { [SCAN]: "Anders.\n" }))).status,
    ).toBe(200);
    expect((await s.merge(s.keyuser, proposal)).body.code).toBe("merge_conflict");
    expect(refusal(await s.decline(s.keyuser, proposal.number))).toEqual([
      403,
      { reason: "role", expertsOnly: "conflict" },
    ]);
    const heads = { expectedHead: proposal.head, expectedTargetHead: await s.head("main") };
    const resolved = await s.call(
      s.keyuser,
      "POST",
      `/api/v1/proposals/${proposal.number}/refresh`,
      {
        ...heads,
        resolutions: [{ path: SCAN, take: "proposal" }],
      },
    );
    expect(resolved.status).toBe(403);
    const added = await s.call(s.keyuser, "POST", `/api/v1/proposals/${proposal.number}/commits`, {
      expectedHead: proposal.head,
      changes: { upsert: [{ path: SCAN, content: "Meins.\n" }], delete: [] },
      origin: "editor",
    });
    expect(added.status).toBe(403);
  });

  test("a proposal or a target that moved after the page was loaded", async () => {
    const s = await setup();
    const proposal = await s.propose(s.colleague, TEXT);
    const main = await s.head("main");
    // Seen with a text only; meanwhile its author changed the process as well.
    const more = await s.call(s.colleague, "POST", `/api/v1/proposals/${proposal.number}/commits`, {
      expectedHead: proposal.head,
      changes: {
        upsert: Object.entries(MIXED).map(([path, content]) => ({ path, content })),
        delete: [],
      },
      origin: "editor",
    });
    expect(more.status, JSON.stringify(more.body)).toBe(200);
    expect((await s.merge(s.keyuser, proposal)).body.code).toBe("proposal_changed");
    expect(refusal(await s.merge(s.keyuser, more.body))).toEqual([
      403,
      { reason: "role", expertsOnly: "content" },
    ]);
    const text = await s.propose(s.expert, TEXT);
    expect(
      (await s.merge(s.expert, await s.propose(s.expert, { "catalog/neu.c4v": "// neu\n" })))
        .status,
    ).toBe(200);
    expect((await s.merge(s.keyuser, text, main)).body.code).toBe("ref_changed");
    expect((await s.merge(s.keyuser, text)).status).toBe(200);
  });

  test("a text whose declaration brings an error: the gate stays", async () => {
    const s = await setup();
    const [head] = await writeCommits(s.repoPath, [
      { ref: null, parent: s.commits[0], delete: [SCAN] },
    ]);
    await seedProposals(s.server, [
      {
        number: 77,
        base: s.commits[0],
        files: {},
        createdBy: s.expert.userId,
        head: head as string,
      },
    ]);
    await s.workspace.createBranch("proposal/77", head as string);
    const answer = await s.merge(s.keyuser, { number: 77, head: head as string, target: "main" });
    expect([answer.status, answer.body.code]).toEqual([422, "compile_errors"]);
  });
});

describe("which proposals are about documents only", () => {
  test("marked and filtered, open and closed, from files and from operations", async () => {
    const s = await setup();
    const more = Object.fromEntries(
      ["a", "b", "c"].map((id) => [`departments/lager/${id}.md`, `# ${id}\n`]),
    );
    const blocks = Object.keys(more)
      .map((path) => path.slice(-4, -3))
      .map(
        (id) => `  document ${id} "${id}" {\n    kind work_instruction\n    file "${id}.md"\n  }\n`,
      )
      .join("");
    const about = [
      await s.propose(s.keyuser, TEXT),
      await s.propose(s.keyuser, { ...more, [LAGER]: lager.replace(/\}\n$/, `${blocks}}\n`) }),
      await s.operate(s.keyuser, [
        { op: "renameDocument", document: "document:lager.regeln", name: "Hausregeln" },
      ]),
      // About a system: Experts approve it, and it is about documents all the same.
      await s.propose(s.expert, {
        "catalog/anleitungen.c4v": (BASE["catalog/anleitungen.c4v"] as string).replace("/2", "/4"),
      }),
    ].map(({ number }) => number);
    const others = [
      await s.propose(s.keyuser, { ...MIXED, ...TEXT }),
      await s.operate(s.keyuser, [
        { op: "setDescription", element: "process:annehmen", description: "Rampe" },
        { op: "renameDocument", document: "document:lager.regeln", name: "Andere Regeln" },
      ]),
      await s.propose(s.expert, { "catalog/neu.c4v": "// neu\n" }),
    ].map(({ number }) => number);
    expect((await s.decline(s.expert, about[0] as number)).status).toBe(200);
    const read = async (query: string) =>
      ProposalsResponse.parse((await s.call(s.viewer, "GET", `/api/v1/proposals${query}`)).body);
    // Before and after the background answers are there.
    for (let round = 0; round < 2; round++) {
      const all = await read("");
      expect(all.proposals.map(({ number }) => number)).toEqual([...about, ...others].toReversed());
      expect(
        all.proposals.filter(({ contents }) => contents === "documents").map((one) => one.number),
      ).toEqual(about.toReversed());
      const filtered = await read("?contents=documents");
      expect(filtered.proposals.map(({ number }) => number)).toEqual(about.toReversed());
      expect(filtered.totals).toEqual({ open: 3, merged: 0, declined: 1, withdrawn: 0 });
      await s.settled();
    }
  });

  test("not marked once it is known that a comment or a drawing changed along", async () => {
    const s = await setup();
    const { number } = await s.propose(s.keyuser, {
      ...TEXT,
      [LAGER]: lager.replace("process versenden", "// seit Mai\n  process versenden"),
    });
    await s.detail(s.viewer, number);
    await s.settled();
    const marked = await s.call(s.viewer, "GET", "/api/v1/proposals?contents=documents");
    expect(ProposalsResponse.parse(marked.body).proposals).toEqual([]);
  });
});

describe("what clients are told", () => {
  const approvals = (items: readonly ProposalListItem[]) =>
    new Map(items.map(({ number, approval }) => [number, approval]));

  test("being checked first, then who approves it and whether the caller may", async () => {
    const s = await setup();
    const text = await s.propose(s.keyuser, TEXT);
    const mixed = await s.propose(s.keyuser, MIXED);
    await s.settled();
    await s.server.db.delete(proposalDocumentChecks);
    const first = approvals(await s.list(s.keyuser));
    expect(first.get(text.number)).toEqual({
      by: "checking",
      allowed: false,
      refusal: "role",
      approves: LAGER_ONLY,
    });
    expect(approvals(await s.list(s.expert)).get(text.number)).toEqual({
      by: "checking",
      allowed: true,
      approves: CATALOG_ONLY,
    });
    await s.settled();
    const told = async (who: Person) => {
      const answers = approvals(await s.list(who));
      expect((await s.detail(who, text.number)).approval).toEqual(answers.get(text.number));
      return [answers.get(text.number), answers.get(mixed.number)];
    };
    const department = { by: "department", department: "org:lager" };
    const experts = { by: "experts", reason: "content" };
    const role = { allowed: false, refusal: "role" };
    expect(await told(s.colleague)).toEqual([
      { ...department, allowed: true, approves: LAGER_ONLY },
      { ...experts, ...role, approves: LAGER_ONLY },
    ]);
    const zoll = { departments: ["org:zoll"], catalog: false };
    expect(await told(s.stranger)).toEqual([
      { ...department, allowed: false, refusal: "department", approves: zoll },
      { ...experts, ...role, approves: zoll },
    ]);
    expect(await told(s.viewer)).toEqual([
      { ...department, ...role, approves: NOTHING },
      { ...experts, ...role, approves: NOTHING },
    ]);
    expect(await told(s.expert)).toEqual([
      { ...department, allowed: true, approves: CATALOG_ONLY },
      { ...experts, allowed: true, approves: CATALOG_ONLY },
    ]);
    // With a token of the same Expert a merge records „Übernommen“ throughout.
    const { token } = await createApiToken(s.server.db, {
      userId: s.expert.userId,
      name: "Skript",
      expiresInDays: 1,
      scopes: ["read", "propose", "commit"],
    });
    const { body } = await s.call({ token }, "GET", `/api/v1/proposals/${text.number}`);
    expect(body.approval).toEqual({ ...department, allowed: true, approves: NOTHING });
    // A closed proposal is nobody's to approve.
    await s.decline(s.keyuser, text.number);
    expect(await s.detail(s.keyuser, text.number)).not.toHaveProperty("approval");
  });

  test("a wrong kept answer opens nothing, and a kept one is made anew for new heads", async () => {
    const s = await setup();
    const mixed = await s.propose(s.colleague, MIXED);
    await s.list(s.keyuser);
    await s.settled();
    await s.server.db
      .update(proposalDocumentChecks)
      .set({ department: "lager", expertsOnly: null })
      .where(eq(proposalDocumentChecks.number, mixed.number));
    expect((await s.detail(s.keyuser, mixed.number)).approval).toMatchObject({ allowed: true });
    for (const answer of [
      await s.merge(s.keyuser, mixed),
      await s.decline(s.keyuser, mixed.number),
      await s.ask(s.keyuser, mixed.number),
    ]) {
      expect(refusal(answer)).toEqual([403, { reason: "role", expertsOnly: "content" }]);
    }
    // Main moves: the pair is another one.
    expect(
      (await s.merge(s.expert, await s.propose(s.expert, { "catalog/neu.c4v": "// neu\n" })))
        .status,
    ).toBe(200);
    expect((await s.detail(s.keyuser, mixed.number)).approval).toMatchObject({ by: "checking" });
    await s.settled();
    expect((await s.detail(s.keyuser, mixed.number)).approval).toMatchObject({ by: "experts" });
  });

  test("50 open document proposals: after a merge the list answers at once and compiles nothing", async () => {
    // As in the app: it does not wait for the merge checks either.
    const s = await setup({ conflictWaitMs: CONFLICT_CHECK_WAIT_MS });
    const numbers = Array.from({ length: 50 }, (_, index) => 101 + index);
    const file = (number: number) => `departments/lager/d${number}.md`;
    const documents = numbers.map(
      (number) =>
        `  document d${number} "Text ${number}" { kind test_case file "d${number}.md" }\n`,
    );
    const [base] = await writeCommits(s.repoPath, [
      {
        ref: "main",
        parent: s.commits[0],
        files: {
          [LAGER]: lager.replace(/}\n$/, `${documents.join("")}}\n`),
          ...Object.fromEntries(numbers.map((number) => [file(number), "alt\n"])),
        },
      },
    ]);
    const heads = await seedProposals(
      s.server,
      numbers.map((number) => ({
        number,
        base: base as string,
        files: { [file(number)]: "neu\n" },
        createdBy: s.expert.userId,
        origin: "editor" as const,
      })),
    );
    const merged = await s.merge(s.keyuser, {
      number: 101,
      head: heads[0] as string,
      target: "main",
    });
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
    // The work behind the list gets no compile and no merge until the list has answered.
    const { models } = s.server.app;
    const compile = models.compileTree.bind(models);
    let release = () => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const compiles = vi
      .spyOn(models, "compileTree")
      .mockImplementation((tree) => released.then(() => compile(tree)));
    const mergeTree = s.workspace.mergeTree.bind(s.workspace);
    const merges = vi
      .spyOn(s.workspace, "mergeTree")
      .mockImplementation((...of) => released.then(() => mergeTree(...of)));
    try {
      // An answer at all is the proof: a list that compiled or waited for every merge would wait for `release`.
      const items = await s.list(s.keyuser);
      expect(items).toHaveLength(49);
      expect(items.every(({ approval }) => approval?.by === "checking")).toBe(true);
    } finally {
      release();
    }
    await s.settled();
    const later = await s.list(s.keyuser);
    expect(later.every(({ approval }) => approval?.by === "department" && approval.allowed)).toBe(
      true,
    );
    // One look at each pair of heads, however often the list is read.
    expect(compiles).toHaveBeenCalledTimes(49);
    expect(merges).toHaveBeenCalled();
    for (const spy of [compiles, merges]) spy.mockRestore();
  });
});

describe("whether a department has a KeyUser", () => {
  test("not without an account, not once the only one has left, and not by a mapped group nobody is in", async () => {
    const server = await startServer();
    await server.app.ready();
    const { db } = server;
    await db.insert(roleMappings).values([
      { idpGroup: "grp-versand", role: "keyuser", department: "versand" },
      { idpGroup: "grp-leer", role: "keyuser", department: "leer" },
      { idpGroup: "grp-versand", role: "viewer" },
    ]);
    await userWith(server, [{ role: "expert" }]);
    expect(await departmentsWithKeyUser(db)).toEqual(new Set());

    const direct = await userWith(server, [
      { role: "keyuser", department: "lager" },
      { role: "expert" },
    ]);
    const mapped = await userWith(server, []);
    await db
      .update(users)
      .set({ groups: ["grp-versand"] })
      .where(eq(users.id, mapped));
    expect(await departmentsWithKeyUser(db)).toEqual(new Set(["lager", "versand"]));
    expect([await hasKeyUser(db, "versand"), await hasKeyUser(db, "leer")]).toEqual([true, false]);

    // An admin ended their sessions: they left. Until they sign in again.
    await endUserSessions(db, mapped);
    await endUserSessions(db, direct);
    expect(await departmentsWithKeyUser(db)).toEqual(new Set());
    await db.update(users).set({ mailPaused: false }).where(eq(users.id, direct));
    expect(await departmentsWithKeyUser(db)).toEqual(new Set(["lager"]));

    // A second one is enough; a disabled local account is none.
    const second = await userWith(server, [{ role: "keyuser", department: "versand" }]);
    expect(await hasKeyUser(db, "versand")).toBe(true);
    await db
      .insert(localAccounts)
      .values({ userId: second, passwordHash: "x", disabledAt: new Date() });
    expect(await hasKeyUser(db, "versand")).toBe(false);
  });
});
