import { randomUUID } from "node:crypto";
import { InterviewDraftResponse, InterviewWriter } from "@c4visual/api-contract";
import { createInterviewDraftTools } from "@c4visual/mcp";
import type { InterviewOperation, ProcessDescription } from "@c4visual/model";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { freezeInterviewIntent } from "../src/ai/interview-confirmation.ts";
import { draftIntentHash, InterviewDraftPlanner } from "../src/ai/interview-draft-plan.ts";
import {
  type InterviewDraftActor,
  type InterviewTurnCursor,
  interviewPreviewPoolKey,
} from "../src/ai/interview-drafts.ts";
import { InterviewSubmissionService } from "../src/ai/interview-submit.ts";
import { invitationGrantSource } from "../src/ai/invitations.ts";
import { fenceInterviewSession } from "../src/ai/session-fence.ts";
import { InterviewSessionStore } from "../src/ai/session-store.ts";
import { principalFromAuth } from "../src/auth/permissions.ts";
import { endUserSessions, hashToken, resolveSession } from "../src/auth/sessions.ts";
import {
  aiSettings,
  interviewSessions,
  interviews,
  sessions as loginSessions,
  users,
} from "../src/db/schema.ts";
import { CompilePool, CompilePoolError } from "../src/model/compile-pool.ts";
import { type RepositoryCopy, useSeededRepository, writeCommit } from "./git-seed.ts";
import {
  eventually,
  restoreTables,
  sessionFor,
  snapshotTables,
  type TestServer,
  useInflight,
  useTestServer,
} from "./helpers.ts";
import { draftThroughAgent } from "./interview-agent-draft.ts";

const DSL = "departments/sales/sales.c4v";
const BASE = {
  "c4visual.json": '{"dslVersion":"0"}',
  "catalog/org.c4v": 'company demo "Demo" {}',
  "catalog/systems.c4v": 'system erp "ERP" { category erp description "CATALOG_PRIVATE_DETAIL" }',
  "catalog/schemas.c4v": 'schema erp_dbo "dbo" { system erp table head "HEAD" { column nr "NR" } }',
  "catalog/data.c4v":
    'transactionData order "Order" {}\nmasterData customer "Customer" { group contact "Contact" { leading erp } }',
  [DSL]: '// authored comment\ndepartment sales "Sales" { role clerk "Clerk" {} }\n',
  "departments/sales/original.c4v": "// original author note\n",
  "departments/other/other.c4v":
    'department other "Other" { description "OTHER_PRIVATE_DETAIL" role secret "Secret" {} process liefern "Liefern" {} }',
};
// Repeated reads of objects come from memory (git-seed.ts): about a third of the git
// processes of a test, seconds of a loaded CI machine. So do the reads of objects another
// copy ran, and every ref listing: about 10 git processes of a submit test were 30.
const seeded = useSeededRepository([{ ref: "main", parent: null, files: BASE }], {
  answerRepeats: true,
  followRefs: true,
});
const startServer = useTestServer({ warm: true, compiles: true });
// Settled after each test, once the gate below opened again (after-hooks run as a stack).
const track = useInflight();
const START = new Date("2026-11-09T00:00:00Z");
const role = (id: string): InterviewOperation => ({
  op: "addRole",
  department: "org:sales",
  id,
  name: id,
});
function graph(id = "flow", two = false): ProcessDescription {
  return {
    id,
    name: `Process ${id}`,
    department: "org:sales",
    pool: { id: "Pool" },
    lanes: [{ id: "Lane", name: "Clerk", performer: "role:sales.clerk" }],
    nodes: [
      { id: "Start", kind: "noneStart", lane: "Lane" },
      { id: "Work", kind: "task", name: "Work", lane: "Lane", links: { manual: true } },
      ...(two
        ? [
            {
              id: "Next",
              kind: "task" as const,
              name: "Next",
              lane: "Lane",
              links: { manual: true },
            },
          ]
        : []),
      { id: "End", kind: "noneEnd", lane: "Lane" },
    ],
    flows: two
      ? [
          { id: "F1", source: "Start", target: "Work" },
          { id: "F2", source: "Work", target: "Next" },
          { id: "F3", source: "Next", target: "End" },
        ]
      : [
          { id: "F1", source: "Start", target: "Work" },
          { id: "F2", source: "Work", target: "End" },
        ],
    openPoints: [],
  };
}
// One gated pool for the file: a pool per test loaded the compiler into a new thread each time,
// seconds of a loaded CI machine. Cell 0 holds the next interview apply, cell 1 says one
// is held (test/fixtures/interview-gated-worker.ts); both open again after each test. Two workers
// still run one interview task at a time (`size - 1`); both start warm, so the two tests that
// cancel a held task, which terminates its worker, never wait for a new one.
const gate = new Int32Array(new SharedArrayBuffer(8));
const gatedPool = new CompilePool({
  size: 2,
  workerUrl: new URL("./fixtures/interview-gated-worker.ts", import.meta.url),
  workerData: { gate: gate.buffer },
});
beforeAll(async () => {
  const files = new Map(Object.entries(BASE));
  await Promise.all([gatedPool.compile(files), gatedPool.compile(files)]);
});
afterEach(() => {
  vi.restoreAllMocks();
  Atomics.store(gate, 1, 0);
  Atomics.store(gate, 0, 0);
  Atomics.notify(gate, 0);
});
afterAll(() => gatedPool.close());
/** Resolves once the gated worker holds an interview apply. */
const held = () => eventually(() => Atomics.load(gate, 1) === 1);
interface Arranged {
  readonly id: string;
  readonly writer: InterviewWriter;
  readonly admin: { readonly cookie: string; readonly userId: string };
  readonly owner: { readonly cookie: string; readonly userId: string };
  /** The owner's login token, for the actor's principal. */
  readonly token: string;
}
async function serve(repo: RepositoryCopy, pool?: CompilePool) {
  const clock = { now: START };
  const server = await startServer({
    config: {
      repoPath: repo.repoPath,
      compileWorkers: 1,
      ai: { apiKey: "fictional-no-provider", defaultModel: "claude-installation" },
    },
    deps: {
      workspace: repo.workspace,
      now: () => clock.now,
      ...(pool === undefined ? {} : { interviewPool: pool }),
    },
  });
  return { server, clock };
}
/** An invited owner (an Expert with `expert`) who began the interview and holds its writer lease. */
async function arrange(server: TestServer, expert: boolean): Promise<Arranged> {
  const admin = await sessionFor(server, [{ role: "admin" }]);
  const owner = await sessionFor(server, expert ? [{ role: "expert" }] : []);
  await server.db.update(users).set({ lastLoginAt: START }).where(eq(users.id, owner.userId));
  await server.db
    .insert(aiSettings)
    .values({ id: 1, settings: { ...defaultAiSettings("claude-installation"), enabled: true } })
    .onConflictDoUpdate({
      target: aiSettings.id,
      set: { settings: { ...defaultAiSettings("claude-installation"), enabled: true } },
    });
  const invitation = await server.app.inject({
    method: "POST",
    url: "/api/v1/interview-invitations",
    headers: { cookie: admin.cookie },
    payload: { userId: owner.userId, department: "org:sales" },
  });
  expect(invitation.statusCode, invitation.body).toBe(201);
  const id = invitation.json().invitation.id as string;
  const begin = await server.app.inject({
    method: "POST",
    url: `/api/v1/interviews/${id}/begin`,
    headers: { cookie: owner.cookie },
    payload: { noticeVersion: "8" },
  });
  expect(begin.statusCode, begin.body).toBe(200);
  const acquire = await server.app.inject({
    method: "POST",
    url: `/api/v1/interviews/${id}/writer`,
    headers: { cookie: owner.cookie },
    payload: { takeover: false },
  });
  expect(acquire.statusCode, acquire.body).toBe(200);
  const writer = InterviewWriter.parse(acquire.json().writer);
  const token = server.app.unsignCookie(owner.cookie.slice(owner.cookie.indexOf("=") + 1)).value;
  if (token === null) throw new Error("Missing fictional login token");
  await server.db
    .update(loginSessions)
    .set({ expiresAt: new Date(START.getTime() + 30 * 86400000) })
    .where(eq(loginSessions.userId, owner.userId));
  return { id, writer, admin, owner, token };
}
// The rows of an invited owner who holds the writer lease (and of one who is an Expert), arranged
// once for the file and restored into each test's own database: arranging them took about
// a second of every test on a loaded machine. Arranging writes nothing to git. Each arrangement
// is a hook of its own.
const arranged = {} as Record<
  "owner" | "expert",
  { readonly rows: string; readonly ids: Arranged }
>;
for (const role of ["owner", "expert"] as const) {
  beforeAll(async () => {
    const served = await serve(await seeded().copy({ forFile: true }));
    const ids = await arrange(served.server, role === "expert");
    const rows = await snapshotTables(served.server.client);
    // Closed before the tests (nothing of it runs on beside them), its database back in the pool
    // for the next arrangement and the first test.
    await startServer.recycle();
    arranged[role] = { rows, ids };
  });
}
async function setup(options: { expert?: boolean; gated?: boolean } = {}) {
  const { rows, ids } = arranged[options.expert ? "expert" : "owner"];
  const repo = await seeded().copy();
  const { server, clock } = await serve(repo, options.gated ? gatedPool : undefined);
  await server.app.ready();
  await restoreTables(server.client, rows);
  const { id, writer, admin, owner, token } = ids;
  const actor: InterviewDraftActor = {
    userId: owner.userId,
    loginSessionHash: hashToken(token),
    principal: async () => {
      const auth = await resolveSession(server.db, token, clock.now);
      return auth === null
        ? null
        : principalFromAuth(
            {
              ...auth,
              grants: await invitationGrantSource(server.db, () => clock.now)(owner.userId),
            },
            "interview",
          );
    },
  };
  const drafts = server.app.interviewDrafts;
  const store = drafts.options.sessions;
  const current = async () => {
    const [row] = await server.db
      .select()
      .from(interviewSessions)
      .where(eq(interviewSessions.interviewId, id));
    if (!row) throw new Error("Missing session");
    return row;
  };
  const correction = (operations: readonly unknown[], revision: number, requestId = randomUUID()) =>
    server.app.inject({
      method: "POST",
      url: `/api/v1/interviews/${id}/draft`,
      headers: { cookie: owner.cookie },
      payload: { writer, revision, requestId, operations },
    });
  const process = (description: ProcessDescription, revision: number) =>
    server.app.inject({
      method: "POST",
      url: `/api/v1/interviews/${id}/draft/process`,
      headers: { cookie: owner.cookie },
      payload: { writer, revision, requestId: randomUUID(), description },
    });
  const preview = () =>
    server.app.inject({
      method: "GET",
      url: `/api/v1/interviews/${id}/draft`,
      headers: { cookie: owner.cookie },
    });
  return {
    server,
    repo,
    owner,
    admin,
    id,
    writer,
    actor,
    drafts,
    store,
    current,
    correction,
    process,
    preview,
    gate,
    time: (date: Date) => {
      clock.now = date;
    },
  };
}

test("real Git/SQL/worker manual draft publishes coherent revision/hash/summary/preview and no Git commit", async () => {
  const s = await setup();
  const main = await s.server.app.models.resolve("main");
  const first = await s.correction([role("new_role")], 0);
  expect(first.statusCode, first.body).toBe(200);
  const preview = InterviewDraftResponse.parse(first.json());
  expect(preview.revision).toBe(1);
  expect(preview.stale).toBe(false);
  expect(preview.preview?.elements.find((e) => e.key === "role:sales.new_role")?.name).toBe(
    "new_role",
  );
  expect(first.body).not.toContain("CATALOG_PRIVATE_DETAIL");
  expect(first.body).not.toContain("OTHER_PRIVATE_DETAIL");
  const row = await s.current();
  expect(row.content.planHash).toBe(preview.preview?.planHash);
  expect(row.content.operations).toEqual([role("new_role")]);
  expect(row.content.summaries).toHaveLength(1);
  expect(row.activeTurnId).toBeNull();
  const stale = await s.correction([role("stale")], 0);
  expect(stale.statusCode).toBe(409);
  expect((await s.current()).content).toEqual(row.content);
  expect(await s.server.app.models.resolve("main")).toBe(main);
});

test("manual request IDs are durable and cannot append intent twice", async () => {
  const s = await setup();
  const requestId = randomUUID();
  const first = await s.correction([role("once")], 0, requestId);
  expect(first.statusCode, first.body).toBe(200);
  const retried = await s.correction([role("once")], 0, requestId);
  expect(retried.statusCode, retried.body).toBe(200);
  expect((await s.current()).content.operations).toHaveLength(1);
  expect((await s.correction([role("different")], 1, requestId)).statusCode).toBe(409);
});

describe("an accepted own-department raw draft", () => {
  let s: Awaited<ReturnType<typeof setup>>;
  let before: Awaited<ReturnType<typeof s.current>>;
  const path = "departments/sales/new_notes.c4v";
  const raw = "// latest authored free text\n";
  beforeEach(async () => {
    s = await setup();
    const accepted = await draftThroughAgent(
      s,
      [
        { op: "writeDepartmentText", path, mode: "create", text: "// first\n" },
        { op: "writeDepartmentText", path, mode: "create", text: raw },
      ],
      0,
    );
    expect(accepted.map((result) => result.ok)).toEqual([true, true]);
    before = await s.current();
  });
  test("preserves exact raw source with only path/mode/line count in summaries", () => {
    expect(before.content.operations[1]).toMatchObject({ text: raw });
    expect(before.content.summaries[1]).toEqual({
      op: "writeDepartmentText",
      params: { path, mode: "create", lines: 1 },
    });
  });
  test.each([
    {
      name: "original-base replacement",
      operation: { op: "writeDepartmentText", path: DSL, mode: "create", text: BASE[DSL] },
    },
    {
      name: "foreign department path",
      operation: {
        op: "writeDepartmentText",
        path: "departments/other/new.c4v",
        mode: "create",
        text: "// nope",
      },
    },
    {
      name: "catalog path",
      operation: {
        op: "writeDepartmentText",
        path: "catalog/new.c4v",
        mode: "create",
        text: "// nope",
      },
    },
    {
      name: "foreign declaration in own path",
      operation: {
        op: "writeDepartmentText",
        path: DSL,
        mode: "append",
        text: 'department other "Foreign" {}',
      },
    },
  ] as const)(
    "$name refuses atomically without replacing accepted raw intent",
    async ({ operation }) => {
      const [result] = await draftThroughAgent(s, [operation], before.revision);
      // Foreign and catalog paths fail the tool's own-path check; safe own paths proceed to
      // semantic ownership/planner refusal.
      expect(result).toMatchObject({ ok: false });
      expect((await s.current()).content).toEqual(before.content);
    },
  );
  test("a manual correction cannot add hand-written free text beside it", async () => {
    const response = await s.correction(
      [{ op: "writeDepartmentText", path, mode: "append", text: "// human typed\n" }],
      before.revision,
    );
    expect(response.statusCode, response.body).toBe(422);
    expect(response.json().details).toMatchObject({ index: 0, reason: "unsupported_operation" });
    expect(await s.current()).toEqual(before);
  });
});

describe("a participant's manual correction", () => {
  let s: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    s = await setup();
  });
  const roles = (count: number) => Array.from({ length: count }, (_, index) => role(`r${index}`));
  const human = {
    op: "writeDepartmentText",
    path: "departments/sales/human.c4v",
    mode: "create",
    text: 'department sales "Sales" { role typed "Typed" {} }\n',
  } as const;
  test("50 ordinary operations plus hand-written free text are refused whole", async () => {
    const before = await s.current();
    const response = await s.correction([...roles(50), human], 0);
    expect(response.statusCode, response.body).toBe(400);
    expect(await s.current()).toEqual(before);
  });
  test("hand-written free text is refused as an unsupported operation", async () => {
    const before = await s.current();
    const response = await s.correction([role("typed"), human], 0);
    expect(response.statusCode, response.body).toBe(422);
    expect(response.json().details).toMatchObject({ index: 1, reason: "unsupported_operation" });
    expect(await s.current()).toEqual(before);
  });
  test("51 ordinary operations are refused and 50 are accepted", async () => {
    const before = await s.current();
    const over = await s.correction(roles(51), 0);
    expect(over.statusCode, over.body).toBe(400);
    expect(await s.current()).toEqual(before);
    const accepted = await s.correction(roles(50), 0);
    expect(accepted.statusCode, accepted.body).toBe(200);
    expect((await s.current()).content.operations).toEqual(roles(50));
  });
});

describe("Expert roles still cannot write another department or arbitrary catalog metadata through an interview", () => {
  test.each<[string, readonly object[]]>([
    [
      "another department and the catalog",
      [
        { op: "addRole", department: "org:other", id: "forbidden", name: "Forbidden" },
        { op: "setDescription", element: "data:customer", description: "forbidden" },
        // The catalog operations of the import (ADR-0032) are Experts', never an interview's.
        { op: "addSystem", id: "forbidden", name: "Forbidden" },
        { op: "addInterface", name: "Forbidden", source: "element:erp", target: "element:erp" },
        { op: "addMasterData", name: "Forbidden" },
        { op: "addMasterDataGroup", object: "data:customer", leading: "element:erp" },
        { op: "setElementField", element: "element:erp", vendor: "Forbidden" },
        { op: "setProperty", element: "element:erp", key: "lifecycle", value: "forbidden" },
        { op: "addTransactionData", name: "Forbidden", origin: "element:erp" },
        { op: "setOrigin", data: "data:auftrag", origin: "element:erp" },
        { op: "addSite", name: "Forbidden" },
        { op: "addCapability", name: "Forbidden" },
        { op: "supportCapability", element: "element:erp", capability: "capability:sales" },
      ],
    ],
    [
      "KPIs and reports, fields and records",
      [
        // KPIs and reports are the own department's: another department's are not.
        { op: "addMeasure", department: "org:other", name: "Forbidden" },
        { op: "addReport", department: "org:other", name: "Forbidden" },
        // The field and record structure operations are catalog operations; ADR-0041's two
        // field ones pass only in their key-user form on data the department maintains or writes
        // (interview-agent-kpi-focus.test.ts), and nobody maintains data:customer's group.
        { op: "addField", data: "data:customer", name: "Forbidden" },
        { op: "addField", data: "data:customer.contact", name: "Forbidden" },
        { op: "addField", data: "data:customer.contact", name: "Forbidden", type: "text" },
        { op: "attributesToFields", data: "data:customer" },
        { op: "setElementField", element: "field:customer.number", description: "Forbidden" },
        { op: "setGrain", data: "data:auftrag", grain: "Forbidden" },
        { op: "setPartOf", data: "data:auftrag", partOf: null },
        { op: "setSnapshot", data: "data:auftrag", snapshot: "periodic" },
      ],
    ],
    [
      "the physical layer and value streams",
      [
        // The physical layer is IT's: no exception covers a schema operation.
        { op: "addSchema", name: "staging", system: "element:erp" },
        { op: "addTable", schema: "schema:erp_dbo", name: "POS" },
        { op: "addColumn", table: "schema:erp_dbo.head", name: "DATUM" },
        { op: "setSchemaField", schema: "schema:erp_dbo", database: "ERPDB" },
        { op: "setTableField", table: "schema:erp_dbo.head", dbt: "stg_head" },
        { op: "setColumnField", column: "schema:erp_dbo.head.nr", key: true },
        // Value streams are catalog text; another department's process is never placed or changed,
        // only named read-only as a follow-up (ADR-0017 update 2026-12-06).
        { op: "addValueStream", name: "Forbidden" },
        { op: "addFollowUp", process: "process:liefern", followUp: "process:liefern" },
        {
          op: "setProcessStage",
          process: "process:liefern",
          valueStream: "valueStream:o2c",
          stage: "stage:o2c.auftrag",
        },
        { op: "declineHandOff", process: "process:liefern", followUp: "process:liefern" },
      ],
    ],
    [
      "a called process and a KPI's data",
      [
        // A step's called process is the process page's and the editor's (ADR-0022 update 2026-12-23).
        { op: "linkStep", process: "process:own", step: "a", name: "A", calls: "process:liefern" },
        { op: "linkStep", process: "process:own", step: "a", calls: null },
        // A KPI's data links are the Expert's modelling, never an interview's.
        { op: "setMeasureField", measure: "measure:forbidden", from: "field:customer.number" },
        { op: "setMeasureField", measure: "measure:forbidden", by: [["field:customer.number"]] },
        {
          op: "setMeasureField",
          measure: "measure:forbidden",
          formula: { operands: [{ number: "1" }, { number: "2" }], operators: ["+"] },
        },
      ],
    ],
  ])("%s", async (_, operations) => {
    const s = await setup({ expert: true });
    for (const operation of operations) {
      const response = await s.correction([operation as never], 0);
      expect(response.statusCode, response.body).toBe(403);
      expect((await s.current()).revision).toBe(0);
    }
  });
});

test("only own-department actual setMaintainedBy plans receive the catalog exception", async () => {
  const s = await setup();
  const own = {
    op: "setMaintainedBy",
    group: "data:customer.contact",
    department: "org:sales",
    maintains: true,
  } as const;
  const accepted = await s.correction([own], 0);
  expect(accepted.statusCode, accepted.body).toBe(200);
  const before = await s.current();
  for (const operation of [
    { ...own, department: "org:other" },
    { op: "setDescription", element: "data:customer.contact", description: "other change" },
  ] as const) {
    const denied = await s.correction([operation], 1);
    expect(denied.statusCode, denied.body).toBe(403);
    expect((await s.current()).content).toEqual(before.content);
  }
});

test("an accepted unrelated unresolved statement survives later semantic edits", async () => {
  const s = await setup();
  const row = await s.current();
  const point = {
    kind: "unsupported",
    reason: "unknown_reference",
    statement: "Ask IT about the missing capability",
  } as const;
  await s.server.db
    .update(interviewSessions)
    .set({ content: { ...row.content, openPoints: [point] } })
    .where(eq(interviewSessions.interviewId, s.id));
  const response = await s.correction([role("later")], 0);
  expect(response.statusCode, response.body).toBe(200);
  expect((await s.current()).content.openPoints).toContainEqual(point);
});

test("removing a DSL performer mapping does not erase an actually drawn BPMN lane from the process summary", async () => {
  const s = await setup();
  const created = await s.process(graph(), 0);
  expect(created.statusCode, created.body).toBe(200);
  const updated = await s.correction(
    [{ op: "setLanePerformer", process: "process:flow", lane: "Lane", performer: null }],
    1,
  );
  expect(updated.statusCode, updated.body).toBe(200);
  const preview = InterviewDraftResponse.parse(updated.json());
  expect(preview.processSummaries[0]?.lanes).toBe(1);
  expect(preview.preview?.bpmn[0]?.content).toContain('id="Lane"');
});

/** A process with a lane of another department's existing role. */
const shipping: ProcessDescription = {
  ...graph("delivery"),
  lanes: [
    { id: "Lane", name: "Clerk", performer: "role:sales.clerk" },
    { id: "Shipping", name: "Secret", performer: "role:other.secret" },
  ],
  nodes: [
    { id: "Start", kind: "noneStart", lane: "Lane" },
    { id: "Work", kind: "task", name: "Work", lane: "Lane", links: { manual: true } },
    { id: "Ship", kind: "task", name: "Ship", lane: "Shipping", links: { manual: true } },
    { id: "End", kind: "noneEnd", lane: "Shipping" },
  ],
  flows: [
    { id: "F1", source: "Start", target: "Work" },
    { id: "F2", source: "Work", target: "Ship" },
    { id: "F3", source: "Ship", target: "End" },
  ],
};
/** Drafts {@link shipping} and links its first step to the foreign role: revision 2. */
async function shipped(s: Awaited<ReturnType<typeof setup>>) {
  const created = await s.process(shipping, 0);
  expect(created.statusCode, created.body).toBe(200);
  const linked = await s.correction(
    [
      {
        op: "linkStep",
        process: "process:delivery",
        step: "Work",
        performer: "role:other.secret",
      },
    ],
    1,
  );
  expect(linked.statusCode, linked.body).toBe(200);
  return created;
}
// The write gate and the submit are tests of their own: together they took more than half of a
// test's 5 s on a loaded machine.
test("another department's existing role performs a lane and a step read-only, through the write gate", async () => {
  const s = await setup();
  const missing = await s.process(
    {
      ...shipping,
      lanes: [
        { id: "Lane", name: "Clerk", performer: "role:sales.clerk" },
        { id: "Shipping", name: "Gone", performer: "role:other.missing" },
      ],
    },
    0,
  );
  expect(missing.statusCode, missing.body).not.toBe(200);
  expect((await s.current()).revision).toBe(0);
  const created = await shipped(s);
  const draft = InterviewDraftResponse.parse(created.json());
  // The participant sees the foreign role's name, and nothing else of that department.
  expect(draft.preview?.catalog).toContainEqual({
    key: "role:other.secret",
    kind: "role",
    name: "Secret",
  });
  expect(created.body).not.toContain("OTHER_PRIVATE_DETAIL");
  // No physical layer leaves through the interview.
  expect(draft.preview?.catalog.filter(({ key }) => key.startsWith("schema:"))).toEqual([]);
  expect(draft.preview?.bpmn[0]?.content).toContain('id="Shipping"');
  for (const operation of [
    { op: "updateRole", role: "role:other.secret", name: "Renamed" },
    { op: "addUsage", by: "role:other.secret", target: "element:erp" },
    { op: "setDescription", element: "role:other.secret", description: "Foreign edit" },
  ] as const) {
    const denied = await s.correction([operation], 2);
    expect(denied.statusCode, denied.body).toBe(403);
  }
  expect((await s.current()).revision).toBe(2);
});

test("another department's existing role in a lane and a step survives the submit read-only", async () => {
  const s = await setup();
  await shipped(s);
  const review = new InterviewSubmissionService({
    ...s.drafts.options,
    db: s.server.db,
    proposals: s.server.app.proposals,
  });
  const prepared = await review.prepare({
    actor: s.actor,
    id: s.id,
    request: { writer: s.writer, revision: 2 },
  });
  const request = {
    writer: s.writer,
    revision: prepared.revision,
    confirmationId: prepared.id,
    confirmationHash: prepared.confirmationHash,
  };
  await review.confirm({ actor: s.actor, id: s.id, request: { ...request, accepted: true } });
  const submitted = await review.submit({ actor: s.actor, id: s.id, request });
  expect(submitted.state).toBe("submitted");
  if (submitted.state !== "submitted") throw new Error(JSON.stringify(submitted));
  const files = await s.repo.workspace.readFiles(submitted.commit);
  expect(files.get("departments/other/other.c4v")).toBe(BASE["departments/other/other.c4v"]);
  expect(files.get(DSL)).toContain("role other.secret");
  expect(files.has("departments/sales/processes/delivery.bpmn")).toBe(true);
});

describe("a validated draft containing two generated processes and intervening manual/raw intent", () => {
  let s: Awaited<ReturnType<typeof setup>>;
  const manual: InterviewOperation[] = [
    { op: "setDescription", element: "process:alpha", description: "Manual metadata" },
    { op: "writeDepartmentText", path: DSL, mode: "append", text: "// retain this raw note\n" },
  ];
  beforeEach(async () => {
    s = await setup();
    expect((await s.process(graph("alpha"), 0)).statusCode).toBe(200);
    expect((await draftThroughAgent(s, manual, 1)).map((result) => result.ok)).toEqual([
      true,
      true,
    ]);
    expect((await s.process(graph("beta"), (await s.current()).revision)).statusCode).toBe(200);
  });
  test("refinement replaces only its proven segment, reindexes the later process and retains manual/raw intent", async () => {
    const old = await s.current();
    const later = old.content.draft?.processes.find((p) => p.process === "process:beta");
    const refined = await s.process(
      { ...graph("alpha", true), name: "Renamed alpha" },
      old.revision,
    );
    expect(refined.statusCode, refined.body).toBe(200);
    const row = await s.current();
    expect(row.content.operations).toEqual(expect.arrayContaining(manual));
    expect(row.content.draft?.processes.find((p) => p.process === "process:beta")?.start).toBe(
      (later?.start ?? 0) + 1,
    );
    const response = InterviewDraftResponse.parse(refined.json());
    const alpha = response.preview?.elements.find((e) => e.key === "process:alpha");
    expect(alpha).toMatchObject({
      name: "Renamed alpha",
      description: "Manual metadata",
      steps: [expect.objectContaining({ id: "Work" }), expect.objectContaining({ id: "Next" })],
    });
    expect(response.preview?.bpmn.find((p) => p.process === "process:alpha")?.content).toContain(
      'id="Work"',
    );
  });
});

test("an incompatible later manual task operation refuses refinement without discarding that operation", async () => {
  const s = await setup();
  expect((await s.process(graph("flow", true), 0)).statusCode).toBe(200);
  expect(
    (
      await s.correction(
        // A link the diagram does not show stays a later manual operation.
        [{ op: "linkStep", process: "process:flow", step: "Next", system: "element:erp" }],
        1,
      )
    ).statusCode,
  ).toBe(200);
  const before = await s.current();
  const rejected = await s.process(graph(), 2);
  expect([409, 422]).toContain(rejected.statusCode);
  expect((await s.current()).content).toEqual(before.content);
  expect((await s.current()).revision).toBe(2);
});

describe("the assistant's link edit of a process the interview described", () => {
  const link = {
    op: "linkStep",
    process: "process:flow",
    step: "Next",
    system: "element:erp",
  } as const;
  let s: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    s = await setup();
    expect((await s.process(graph("flow", true), 0)).statusCode).toBe(200);
    expect(await draftThroughAgent(s, [link], 1)).toMatchObject([{ ok: true }]);
  });
  const steps = async () => {
    const response = InterviewDraftResponse.parse((await s.preview()).json());
    const flow = response.preview?.elements.find((element) => element.key === "process:flow");
    return flow?.kind === "process" ? flow.steps : [];
  };
  test("changes its description, so a later description edit of the step wins", async () => {
    let row = await s.current();
    // The link lives in the description, not in an operation after the generated segment.
    expect(row.content.operations).not.toContainEqual(link);
    expect(
      row.content.draft?.processes[0]?.description.nodes.find((node) => node.id === "Next"),
    ).toMatchObject({ links: { system: "element:erp" } });
    expect(
      await draftThroughAgent(
        s,
        [{ op: "linkStep", process: "process:flow", step: "Next", name: "Check", system: null }],
        row.revision,
      ),
    ).toMatchObject([{ ok: true }]);
    row = await s.current();
    expect(row.content.generatedBpmn[0]?.content).toContain('<bpmn:task id="Next" name="Check"');
    expect((await steps()).find((step) => step.id === "Next")?.system).toBeUndefined();
  });
  test("leaves the step removable", async () => {
    const row = await s.current();
    expect(
      await draftThroughAgent(
        s,
        [{ op: "removeStep", process: "process:flow", step: "Next" }],
        row.revision,
      ),
    ).toMatchObject([{ ok: true }]);
    expect((await steps()).map((step) => step.id)).toEqual(["Work"]);
    expect((await s.current()).content.generatedBpmn[0]?.content).not.toContain('id="Next"');
  });
});

test("a correction renaming a step of a generated diagram generates the diagram again", async () => {
  const s = await setup();
  expect((await s.process(graph("flow", true), 0)).statusCode).toBe(200);
  const drawn = (await s.current()).content.generatedBpmn[0]?.content ?? "";
  expect(drawn).toContain('name="Next"');
  // The preview tells the participant's form which diagrams follow their DSL steps.
  expect(InterviewDraftResponse.parse((await s.preview()).json()).preview?.generated).toEqual([
    "process:flow",
  ]);
  const renamed = await s.correction(
    [{ op: "linkStep", process: "process:flow", step: "Next", name: "Check the order" }],
    1,
  );
  expect(renamed.statusCode, renamed.body).toBe(200);
  const row = await s.current();
  const [bpmn] = row.content.generatedBpmn;
  expect(bpmn?.content).toContain('<bpmn:task id="Next" name="Check the order"');
  expect(bpmn?.content).not.toContain('name="Next"');
  // The rename is part of the process's description, not a later operation beside it.
  expect(row.content.draft?.processes).toEqual([
    expect.objectContaining({ process: "process:flow", start: 0 }),
  ]);
  expect(
    row.content.draft?.processes[0]?.description.nodes.find((node) => node.id === "Next"),
  ).toMatchObject({ name: "Check the order" });
});

test("a called process on a step of a generated diagram is refused, never dropped (#488)", async () => {
  const s = await setup();
  expect((await s.process(graph("flow", true), 0)).statusCode).toBe(200);
  const before = await s.current();
  const link = { op: "linkStep", process: "process:flow", step: "Next" } as const;
  // With a name the correction redraws the diagram, from fields that do not hold `calls`.
  for (const fields of [
    { name: "Check", calls: "process:liefern" },
    { name: "Check", calls: null },
    { performer: null, calls: "process:liefern" },
  ] as const) {
    const refused = await s.correction([role("extra"), { ...link, ...fields }], 1);
    expect(refused.statusCode, refused.body).toBe(403);
    expect(refused.json()).toMatchObject({
      code: "forbidden",
      details: {
        reason: "outside_interview",
        index: before.content.operations.length + 1,
      },
    });
    expect(await s.current()).toEqual(before);
  }
});

test("a step rename regenerates the diagram alongside a plain performer removal", async () => {
  const s = await setup();
  expect((await s.process(graph("flow", true), 0)).statusCode).toBe(200);
  const rename = {
    op: "linkStep",
    process: "process:flow",
    step: "Work",
    name: "Check the order",
  } as const;
  const clear = { op: "linkStep", process: "process:flow", step: "Next", performer: null } as const;

  const response = await s.correction([rename, clear], 1);
  expect(response.statusCode, response.body).toBe(200);
  const { content } = await s.current();
  expect(content.generatedBpmn[0]?.content).toContain(
    '<bpmn:task id="Work" name="Check the order"',
  );
  expect(content.operations).toContainEqual(clear);
});

test("one correction can rename a generated task and clear its DSL performer", async () => {
  const s = await setup();
  expect((await s.process(graph("flow", true), 0)).statusCode).toBe(200);
  const response = await s.correction(
    [{ op: "linkStep", process: "process:flow", step: "Work", name: "Check it", performer: null }],
    1,
  );
  expect(response.statusCode, response.body).toBe(200);
  const { content } = await s.current();
  expect(content.generatedBpmn[0]?.content).toContain('<bpmn:task id="Work" name="Check it"');
  expect(content.operations).toContainEqual({
    op: "linkStep",
    process: "process:flow",
    step: "Work",
    performer: null,
  });
});

test("the actual host cursor advances across successful tools, provider-history publish and a later refused tool", async () => {
  const s = await setup();
  const claim = await s.store.claimTurn(s.id, s.owner.userId, s.writer, {
    requestId: randomUUID(),
    inputHash: "1".repeat(64),
    revision: 0,
  });
  if (!claim.fence) throw new Error("Missing turn");
  const cursor: InterviewTurnCursor = { fence: claim.fence };
  const host = await s.drafts.bindTurn({ cursor, actor: s.actor, locale: "en" });
  const tool = createInterviewDraftTools(host).find((tool) => tool.name === "draft_operation");
  if (!tool) throw new Error("Missing tool");
  expect((await tool.run({ operation: role("host_role") })).ok).toBe(true);
  expect(cursor.fence.revision).toBe(1);
  const row = await s.current();
  await s.drafts.publishHistory({
    cursor,
    actor: s.actor,
    transcript: row.content.transcript,
    providerHistory: [{ fictional: "preserve provider block" }],
  });
  const refusal = await tool.run({ operation: role("clerk") });
  expect(refusal).toMatchObject({ ok: false, error: { code: "planner_refused" } });
  expect(cursor.fence.revision).toBe(2);
  expect((await s.current()).content.providerHistory).toEqual([
    { fictional: "preserve provider block" },
  ]);
  expect((await s.correction([role("manual_race")], 2)).statusCode).toBe(409);
  await s.store.finishTurn(cursor.fence, "complete");
});

test("draft_operations without planning capacity answers the retryable service_unavailable, the draft intact", async () => {
  const s = await setup();
  const claim = await s.store.claimTurn(s.id, s.owner.userId, s.writer, {
    requestId: randomUUID(),
    inputHash: "1".repeat(64),
    revision: 0,
  });
  if (!claim.fence) throw new Error("Missing turn");
  const cursor: InterviewTurnCursor = { fence: claim.fence };
  const host = await s.drafts.bindTurn({ cursor, actor: s.actor, locale: "en" });
  const tool = createInterviewDraftTools(host).find((tool) => tool.name === "draft_operations");
  if (!tool) throw new Error("Missing tool");
  const pool = (s.drafts as unknown as { options: { pool: CompilePool } }).options.pool;
  const planning = vi
    .spyOn(pool, "planInterviewDeclarations")
    .mockRejectedValueOnce(new CompilePoolError("overloaded"));
  const before = await s.current();
  // An id-less role referred to later: the scope check asks the pool for its key.
  const operations = [
    { op: "addRole", department: "org:sales", name: "Capacity Probe" },
    { op: "setDescription", element: "role:sales.capacity_probe", description: "x" },
  ];
  expect(await tool.run({ operations })).toMatchObject({
    ok: false,
    error: { code: "service_unavailable", issues: [{ field: "interview" }] },
  });
  expect(planning).toHaveBeenCalledTimes(1);
  expect((await s.current()).content).toEqual(before.content);
  expect(cursor.fence.revision).toBe(0);
  await s.store.finishTurn(cursor.fence, "complete");
});

test.each(["takeover", "cancel", "expiry", "logout"] as const)(
  "a real late worker result cannot publish after%s",
  async (kind) => {
    const s = await setup({ gated: true });
    Atomics.store(s.gate, 0, 1);
    const pending = track(s.correction([role("late")], 0));
    try {
      await held();
      if (kind === "takeover")
        await new InterviewSessionStore({
          db: s.server.db,
          keyConfigured: true,
          now: () => START,
        }).acquire(s.id, s.owner.userId, { takeover: true });
      if (kind === "cancel")
        await s.server.db.transaction(async (tx) => {
          await tx.select().from(interviews).where(eq(interviews.id, s.id)).for("update");
          await tx.update(interviews).set({ status: "cancelled" }).where(eq(interviews.id, s.id));
          await fenceInterviewSession(tx, s.id, START, START);
        });
      if (kind === "expiry") s.time(new Date(START.getTime() + 7 * 86400000));
      if (kind === "logout") await endUserSessions(s.server.db, s.owner.userId);
    } finally {
      Atomics.store(s.gate, 0, 0);
      Atomics.notify(s.gate, 0);
    }
    const response = await pending;
    expect([403, 409]).toContain(response.statusCode);
    const row = await s.current();
    expect(row.revision).toBe(0);
    expect(row.content.operations).toEqual([]);
    expect(row.content.draft).toBeUndefined();
  },
);

test("real moved-main HTTP resume replays semantic and raw fallback intent on one pinned tree", async () => {
  const s = await setup();
  const operations: InterviewOperation[] = [
    role("retained"),
    { op: "writeDepartmentText", path: DSL, mode: "append", text: "// raw replay marker\n" },
  ];
  expect((await draftThroughAgent(s, operations, 0)).map((result) => result.ok)).toEqual([
    true,
    true,
  ]);
  const before = await s.current();
  await s.server.db.update(interviews).set({ status: "confirmed" }).where(eq(interviews.id, s.id));
  const main = await s.server.app.models.resolve("main");
  if (!main) throw new Error("Missing main");
  const next = await writeCommit(s.repo.repoPath, {
    ref: "main",
    parent: main,
    files: { [DSL]: BASE[DSL].replace("// authored comment", "// changed main author comment") },
  });
  const resumed = await s.server.app.inject({
    method: "POST",
    url: `/api/v1/interviews/${s.id}/resume`,
    headers: { cookie: s.owner.cookie },
    payload: { writer: s.writer },
  });
  expect(resumed.statusCode, resumed.body).toBe(200);
  expect(resumed.json().session).toMatchObject({
    acceptedBaseCommit: next,
    replanState: "ready",
    revision: before.revision + 1,
    needsReconfirmation: true,
  });
  const row = await s.current();
  expect(row.originalBaseCommit).toBe(main);
  expect(row.content.operations).toEqual(operations);
  expect(row.content.summaries).toEqual(before.content.summaries);
  expect(row.content.draft?.preview.baseCommit).toBe(next);
  expect(row.content.draft?.preview.elements.some((e) => e.key === "role:sales.retained")).toBe(
    true,
  );
  expect(await s.server.app.models.resolve("main")).toBe(next);
});

test("moved-main refusal drops the refused operation as an open point and replays the rest (#421)", async () => {
  const s = await setup();
  expect((await s.correction([role("collision"), role("later")], 0)).statusCode).toBe(200);
  const before = await s.current();
  const main = await s.server.app.models.resolve("main");
  if (!main) throw new Error("Missing main");
  await writeCommit(s.repo.repoPath, {
    ref: "main",
    parent: main,
    files: {
      [DSL]: BASE[DSL].replace(
        'role clerk "Clerk" {}',
        'role clerk "Clerk" {} role collision "Other author" {}',
      ),
    },
  });
  const resumed = await s.server.app.inject({
    method: "POST",
    url: `/api/v1/interviews/${s.id}/resume`,
    headers: { cookie: s.owner.cookie },
    payload: { writer: s.writer },
  });
  expect(resumed.statusCode, resumed.body).toBe(200);
  const row = await s.current();
  // Not a dead end: the interview is ready again, the refused operation an open point.
  expect(row.replanState).toBe("ready");
  expect(row.replanIssues).toEqual([]);
  expect(row.revision).toBe(before.revision + 1);
  expect(row.content.operations).toEqual([role("later")]);
  expect(row.content.openPoints).toContainEqual({ kind: "replan", reason: "id_taken" });
  expect(InterviewDraftResponse.parse((await s.preview()).json()).stale).toBe(false);
});

test("original ownership is not weakened when a newer main deletes an original file", async () => {
  const s = await setup();
  const main = await s.server.app.models.resolve("main");
  if (!main) throw new Error("Missing main");
  await writeCommit(s.repo.repoPath, {
    ref: "main",
    parent: main,
    delete: ["departments/sales/original.c4v"],
  });
  const resumed = await s.server.app.inject({
    method: "POST",
    url: `/api/v1/interviews/${s.id}/resume`,
    headers: { cookie: s.owner.cookie },
    payload: { writer: s.writer },
  });
  expect(resumed.statusCode, resumed.body).toBe(200);
  const [rejected] = await draftThroughAgent(
    s,
    [
      {
        op: "writeDepartmentText",
        path: "departments/sales/original.c4v",
        mode: "create",
        text: "// replace original",
      },
    ],
    1,
  );
  expect(rejected).toMatchObject({
    ok: false,
    error: { code: "planner_refused", issues: [{ reason: "file_exists" }] },
  });
});

test("manual failures cannot turn into a false success on a durable request retry", async () => {
  const s = await setup();
  const requestId = randomUUID();
  const first = await s.correction([role("clerk")], 0, requestId);
  expect(first.statusCode).toBe(422);
  const retried = await s.correction([role("clerk")], 0, requestId);
  expect(retried.statusCode, retried.body).toBe(409);
  expect(retried.json().details.reason).toBe("request_not_completed");
  expect((await s.current()).content.operations).toEqual([]);
});

test("whole active history200 is planned and201 is refused without truncation or publication", async () => {
  const s = await setup();
  const operations: InterviewOperation[] = Array.from({ length: 50 }, () => ({
    op: "ensureDepartment",
    department: "org:sales",
    name: "Sales",
  }));
  // A manual correction carries at most 50 operations; the history reaches 200 in four.
  for (const revision of [0, 1, 2, 3]) {
    const accepted = await s.correction(operations, revision);
    expect(accepted.statusCode, accepted.body).toBe(200);
  }
  const before = await s.current();
  expect(before.content.operations).toHaveLength(200);
  expect(before.content.summaries).toHaveLength(200);
  expect(before.content.draft?.preview.elements.some((e) => e.key === "org:sales")).toBe(true);
  const rejected = await s.correction([role("over_limit")], 4);
  expect(rejected.statusCode, rejected.body).toBe(413);
  expect((await s.current()).revision).toBe(4);
  expect((await s.current()).content).toEqual(before.content);
});

test("generated orphan XML and tampered operation ownership cannot replace the accepted snapshot", async () => {
  const s = await setup();
  expect((await s.process(graph(), 0)).statusCode).toBe(200);
  const before = await s.current();
  const orphan = await s.correction(
    [{ op: "setProcessBpmn", process: "process:flow", bpmn: null }],
    1,
  );
  expect(orphan.statusCode, orphan.body).toBe(409);
  expect((await s.current()).content).toEqual(before.content);
  const draft = before.content.draft;
  if (!draft) throw new Error("Missing binding");
  await s.server.db
    .update(interviewSessions)
    .set({
      content: {
        ...before.content,
        draft: {
          ...draft,
          processes: draft.processes.map((binding) => ({
            ...binding,
            operationsHash: "0".repeat(64),
          })),
        },
      },
    })
    .where(eq(interviewSessions.interviewId, s.id));
  const refused = await s.process({ ...graph(), name: "No overwrite" }, 1);
  expect(refused.statusCode, refused.body).toBe(409);
  expect((await s.current()).revision).toBe(1);
  expect((await s.current()).content.generatedBpmn).toEqual(before.content.generatedBpmn);
});

test("raw XML/operations are only on their intended private or scoped surfaces, and unknown flags stay400", async () => {
  const s = await setup();
  expect((await s.process(graph(), 0)).statusCode).toBe(200);
  const generic = await s.server.app.inject({
    method: "GET",
    url: `/api/v1/interviews/${s.id}`,
    headers: { cookie: s.owner.cookie },
  });
  expect(generic.statusCode).toBe(200);
  expect(generic.body).not.toContain("<?xml");
  expect(generic.body).not.toContain("operationsHash");
  expect(generic.body).not.toContain('"operations"');
  const scoped = await s.preview();
  expect(scoped.statusCode).toBe(200);
  expect(InterviewDraftResponse.parse(scoped.json()).preview?.bpmn).toHaveLength(1);
  expect(scoped.headers["cache-control"]).toBe("no-store");
  const forged = await s.server.app.inject({
    method: "POST",
    url: `/api/v1/interviews/${s.id}/draft`,
    headers: { cookie: s.owner.cookie },
    payload: {
      writer: s.writer,
      revision: 1,
      requestId: randomUUID(),
      operations: [role("forged")],
      extraChanges: { upsert: [], delete: [] },
      interview: { department: "org:other" },
    },
  });
  expect(forged.statusCode).toBe(400);
  expect((await s.current()).revision).toBe(1);
  const other = await sessionFor(s.server, [{ role: "admin" }]);
  const denied = await s.server.app.inject({
    method: "GET",
    url: `/api/v1/interviews/${s.id}/draft`,
    headers: { cookie: other.cookie },
  });
  expect(denied.statusCode).toBe(404);
});

test.each(["takeover", "cancel", "expiry"] as const)(
  "real moved-main worker replay is fenced during%s",
  async (kind) => {
    const s = await setup({ gated: true });
    expect((await s.correction([role("accepted_before_replan")], 0)).statusCode).toBe(200);
    const before = await s.current();
    const main = await s.server.app.models.resolve("main");
    if (!main) throw new Error("Missing main");
    await writeCommit(s.repo.repoPath, {
      ref: "main",
      parent: main,
      files: { [DSL]: BASE[DSL].replace("// authored comment", "// new main") },
    });
    Atomics.store(s.gate, 0, 1);
    Atomics.store(s.gate, 1, 0);
    const pending = track(
      s.server.app.inject({
        method: "POST",
        url: `/api/v1/interviews/${s.id}/resume`,
        headers: { cookie: s.owner.cookie },
        payload: { writer: s.writer },
      }),
    );
    try {
      await held();
      if (kind === "takeover")
        await new InterviewSessionStore({
          db: s.server.db,
          keyConfigured: true,
          now: () => START,
        }).acquire(s.id, s.owner.userId, { takeover: true });
      if (kind === "cancel")
        await s.server.db.transaction(async (tx) => {
          await tx.select().from(interviews).where(eq(interviews.id, s.id)).for("update");
          await tx.update(interviews).set({ status: "cancelled" }).where(eq(interviews.id, s.id));
          await fenceInterviewSession(tx, s.id, START, START);
        });
      if (kind === "expiry") s.time(new Date(START.getTime() + 7 * 86400000));
    } finally {
      Atomics.store(s.gate, 0, 0);
      Atomics.notify(s.gate, 0);
    }
    const response = await pending;
    expect([403, 409]).toContain(response.statusCode);
    const row = await s.current();
    expect(row.content).toEqual(before.content);
    expect(row.acceptedBaseCommit).toBe(main);
    expect(row.revision).toBe(before.revision);
    expect(row.generation).toBeGreaterThan(before.generation);
  },
);

test("joined branch writers add no approximation evidence while unrelated identical statements survive refinement", async () => {
  const s = await setup();
  const initial = await s.current();
  const unrelated = {
    kind: "unsupported",
    reason: "loop",
    statement: "Repeat after approval",
  } as const;
  await s.server.db
    .update(interviewSessions)
    .set({ content: { ...initial.content, openPoints: [unrelated] } })
    .where(eq(interviewSessions.interviewId, s.id));
  const description: ProcessDescription = {
    ...graph("choice"),
    nodes: [
      { id: "Start", kind: "noneStart", lane: "Lane" },
      {
        id: "Choose",
        kind: "xorSplit",
        name: "Which path?",
        lane: "Lane",
        pairedJoin: "Join",
        branches: [
          { flow: "Fa", label: "First" },
          { flow: "Fb", label: "Second" },
        ],
      },
      {
        id: "A",
        kind: "task",
        name: "First writer",
        lane: "Lane",
        links: { manual: true, writes: ["data:order"] },
      },
      {
        id: "B",
        kind: "task",
        name: "Second writer",
        lane: "Lane",
        links: { manual: true, writes: ["data:order"] },
      },
      { id: "Join", kind: "xorJoin", split: "Choose", lane: "Lane" },
      {
        id: "Read",
        kind: "task",
        name: "Read",
        lane: "Lane",
        links: { manual: true, reads: ["data:order"] },
      },
      { id: "End", kind: "noneEnd", lane: "Lane" },
    ],
    flows: [
      { id: "Fstart", source: "Start", target: "Choose" },
      { id: "Fa", source: "Choose", target: "A" },
      { id: "Fb", source: "Choose", target: "B" },
      { id: "Faj", source: "A", target: "Join" },
      { id: "Fbj", source: "B", target: "Join" },
      { id: "Fread", source: "Join", target: "Read" },
      { id: "Fend", source: "Read", target: "End" },
    ],
    openPoints: [{ reason: "loop", statement: unrelated.statement }],
  };
  const created = await s.process(description, 0);
  expect(created.statusCode, created.body).toBe(200);
  const evidence = InterviewDraftResponse.parse(created.json()).processSummaries[0];
  // Every reaching writer hands over (ADR-0030, amended 2026-11-16): nothing is approximate.
  expect(evidence?.approximate).toBe(false);
  expect(evidence?.openPoints.filter((point) => point.kind === "approximation")).toEqual([]);
  const corrected = await s.correction(
    [{ op: "linkStep", process: "process:choice", step: "A", writes: [] }],
    1,
  );
  expect(corrected.statusCode, corrected.body).toBe(200);
  const current = await s.current();
  expect(current.content.draft?.processSummaries[0]?.approximate).toBe(false);
  expect(current.content.openPoints.filter((point) => point.kind === "approximation")).toEqual([]);
  expect(
    current.content.openPoints.filter(
      (point) => point.kind === "unsupported" && point.statement === unrelated.statement,
    ),
  ).toHaveLength(2);
  const refined = await s.process({ ...description, openPoints: [] }, 2);
  expect(refined.statusCode, refined.body).toBe(200);
  expect((await s.current()).content.openPoints).toEqual([unrelated]);
});

test("a real SQL publication failure rolls back every draft field and never logs raw intent", async () => {
  const s = await setup();
  const before = await s.current();
  const marker = "PRIVATE_DRAFT_SQL_PROBE";
  await s.server.db.execute(
    sql`alter table interview_sessions add constraint draft_fixture_refuse_revision check (revision = 0)`,
  );
  try {
    const response = await s.correction(
      [{ op: "addRole", department: "org:sales", id: "probe", name: marker }],
      0,
    );
    expect(response.statusCode, response.body).toBe(503);
    expect(response.json()).toMatchObject({
      code: "service_unavailable",
      details: { dependency: "interview_storage" },
    });
    const after = await s.current();
    expect(after.content).toEqual(before.content);
    expect(after.revision).toBe(0);
    expect(after.activeTurnId).toBeNull();
    expect(s.server.logs.join("\n")).not.toContain(marker);
  } finally {
    await s.server.db.execute(
      sql`alter table interview_sessions drop constraint draft_fixture_refuse_revision`,
    );
  }
});

test("scoped finding comparison uses the actual worker delta without catalog detail or other departments", async () => {
  const s = await setup();
  const result = await s.correction(
    [
      {
        op: "addLocalSystem",
        department: "org:sales",
        id: "sheet",
        name: "Sales sheet",
        category: "excel",
      },
    ],
    0,
  );
  expect(result.statusCode, result.body).toBe(200);
  const draft = InterviewDraftResponse.parse(result.json()).preview;
  expect(draft?.findings?.introduced).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        code: "C4V-LOC-001",
        severity: "warning",
        params: expect.objectContaining({ element: "element:sales.sheet" }),
      }),
    ]),
  );
  expect(draft?.findings?.names["element:sales.sheet"]).toBe("Sales sheet");
  expect(draft?.findings?.names).not.toHaveProperty("role:other.secret");
  expect(result.body).not.toContain("CATALOG_PRIVATE_DETAIL");
  expect(result.body).not.toContain("OTHER_PRIVATE_DETAIL");
  expect(draft?.findings?.introduced.some((finding) => finding.severity === "error")).toBe(false);
});

test("legacy frozen previews replay exactly while present finding evidence is recomputed", async () => {
  const s = await setup();
  expect((await s.correction([role("legacy")], 0)).statusCode).toBe(200);
  const row = await s.current();
  if (!row.content.draft || !row.originalBaseCommit || !row.acceptedBaseCommit)
    throw new Error("Actual accepted draft/base missing");
  const legacy = structuredClone(row.content);
  if (!legacy.draft) throw new Error("No copied draft");
  delete legacy.draft.preview.findings;
  const planner = new InterviewDraftPlanner(s.drafts.options.pool, s.drafts.options.limits);
  const input = {
    sessionId: s.id,
    department: "org:sales" as const,
    original: await s.repo.workspace.readFiles(row.originalBaseCommit),
    base: await s.repo.workspace.readFiles(row.acceptedBaseCommit),
    baseDocuments: [],
    baseCommit: row.acceptedBaseCommit,
    content: legacy,
    verifyStored: async () => {},
  };
  const replay = await planner.verifyStored(input);
  expect(replay.content.draft?.preview).not.toHaveProperty("findings");
  expect(freezeInterviewIntent(replay.content)).toEqual(freezeInterviewIntent(legacy));
  const tampered = structuredClone(row.content);
  if (!tampered.draft?.preview.findings) throw new Error("New accepted finding metadata missing");
  tampered.draft.preview.findings.current.push({ code: "C4V-LOC-001", severity: "warning" });
  const checked = await planner.verifyStored({ ...input, content: tampered });
  expect(draftIntentHash(freezeInterviewIntent(checked.content))).not.toBe(
    draftIntentHash(freezeInterviewIntent(tampered)),
  );
  expect(checked.content.draft?.preview.findings).toEqual(row.content.draft.preview.findings);
});

test("a preview stored before its generated processes were listed replays without them", async () => {
  const s = await setup();
  expect((await s.process(graph("flow", true), 0)).statusCode).toBe(200);
  const row = await s.current();
  if (!row.content.draft || !row.originalBaseCommit || !row.acceptedBaseCommit)
    throw new Error("Actual accepted draft/base missing");
  expect(row.content.draft.preview.generated).toEqual(["process:flow"]);
  const legacy = structuredClone(row.content);
  if (!legacy.draft) throw new Error("No copied draft");
  delete legacy.draft.preview.generated;
  const planner = new InterviewDraftPlanner(s.drafts.options.pool, s.drafts.options.limits);
  const replay = await planner.verifyStored({
    sessionId: s.id,
    department: "org:sales",
    original: await s.repo.workspace.readFiles(row.originalBaseCommit),
    base: await s.repo.workspace.readFiles(row.acceptedBaseCommit),
    baseDocuments: [],
    baseCommit: row.acceptedBaseCommit,
    content: legacy,
    verifyStored: async () => {},
  });
  expect(replay.content.draft?.preview).not.toHaveProperty("generated");
  expect(freezeInterviewIntent(replay.content)).toEqual(freezeInterviewIntent(legacy));
});

test("a drafted process names its lanes; a summary stored before lane labels replays without them", async () => {
  const s = await setup();
  const created = await s.process(graph(), 0);
  expect(created.statusCode, created.body).toBe(200);
  expect(InterviewDraftResponse.parse(created.json()).processSummaries[0]?.laneNames).toEqual([
    { id: "Lane", name: "Clerk" },
  ]);
  const row = await s.current();
  if (!row.content.draft || !row.originalBaseCommit || !row.acceptedBaseCommit)
    throw new Error("Actual accepted draft/base missing");
  const copied = structuredClone(row.content);
  if (!copied.draft) throw new Error("No copied draft");
  const legacy = {
    ...copied,
    draft: {
      ...copied.draft,
      processSummaries: copied.draft.processSummaries.map(
        ({ laneNames: _, ...summary }) => summary,
      ),
    },
  };
  const planner = new InterviewDraftPlanner(s.drafts.options.pool, s.drafts.options.limits);
  const replay = await planner.verifyStored({
    sessionId: s.id,
    department: "org:sales",
    original: await s.repo.workspace.readFiles(row.originalBaseCommit),
    base: await s.repo.workspace.readFiles(row.acceptedBaseCommit),
    baseDocuments: [],
    baseCommit: row.acceptedBaseCommit,
    content: legacy,
    verifyStored: async () => {},
  });
  expect(replay.content.draft?.processSummaries[0]).not.toHaveProperty("laneNames");
  expect(freezeInterviewIntent(replay.content)).toEqual(freezeInterviewIntent(legacy));
});

// A read-only participant preview has its own pool admission key. One worker runs one
// interview task at a time, so each test holds one task's real apply in the gated worker: the
// other task is admitted and queued behind it, never refused with `session_busy`.
describe("a participant preview and the writer's turn never refuse each other", () => {
  type Setup = Awaited<ReturnType<typeof setup>>;
  async function turnTool(s: Setup) {
    const claim = await s.store.claimTurn(s.id, s.owner.userId, s.writer, {
      requestId: randomUUID(),
      inputHash: "1".repeat(64),
      revision: 0,
    });
    if (!claim.fence) throw new Error("Missing turn");
    const cursor: InterviewTurnCursor = { fence: claim.fence };
    const host = await s.drafts.bindTurn({ cursor, actor: s.actor, locale: "en" });
    const tool = createInterviewDraftTools(host).find((tool) => tool.name === "draft_operation");
    if (!tool) throw new Error("Missing tool");
    return { cursor, tool };
  }
  const poolOf = (s: Setup) =>
    (s.drafts as unknown as { options: { pool: CompilePool } }).options.pool;
  const queued = (s: Setup) => eventually(() => poolOf(s).stats.queued.interview === 1);
  /** Lets the held apply reply; with `hold`, the next interview apply is held again. */
  const release = (s: Setup, hold = false) => {
    Atomics.store(s.gate, 1, 0);
    Atomics.store(s.gate, 0, hold ? 1 : 0);
    Atomics.notify(s.gate, 0);
  };

  test("a held pre-draft preview GET never makes the turn's draft tool fail", async () => {
    const s = await setup({ gated: true });
    const { cursor, tool } = await turnTool(s);
    Atomics.store(s.gate, 0, 1);
    const preview = track(s.preview());
    let running: ReturnType<typeof tool.run> | undefined;
    try {
      await held();
      running = track(tool.run({ operation: role("during_preview") }));
      await queued(s);
      // The preview finishes while the tool's own apply is held, so both see revision 0.
      release(s, true);
      const answered = await preview;
      expect(answered.statusCode, answered.body).toBe(200);
      const body = InterviewDraftResponse.parse(answered.json());
      expect(body.revision).toBe(0);
      expect(body.preview).not.toBeNull();
      await held();
    } finally {
      release(s);
    }
    expect(await running).toMatchObject({ ok: true });
    expect(cursor.fence.revision).toBe(1);
    await s.store.finishTurn(cursor.fence, "complete");
  });

  test("a running turn tool never makes a participant's pre-draft preview GET 503", async () => {
    const s = await setup({ gated: true });
    const keys = vi.spyOn(poolOf(s), "compileInterview");
    // Hold the tool's publication after its pool task, so the queued preview plans revision 0.
    let publish!: () => void;
    const published = new Promise<void>((resolve) => {
      publish = resolve;
    });
    const original = s.store.publishTurn.bind(s.store);
    vi.spyOn(s.store, "publishTurn").mockImplementation(async (...args) => {
      await published;
      return original(...args);
    });
    const { cursor, tool } = await turnTool(s);
    Atomics.store(s.gate, 0, 1);
    const running = tool.run({ operation: role("held_tool") });
    let preview: ReturnType<typeof s.preview> | undefined;
    try {
      await held();
      preview = track(s.preview());
      await queued(s);
    } finally {
      release(s);
    }
    const answered = await preview;
    publish();
    expect(answered?.statusCode, answered?.body).toBe(200);
    const body = InterviewDraftResponse.parse(answered?.json());
    expect(body.revision).toBe(0);
    expect(body.preview).not.toBeNull();
    expect(await running).toMatchObject({ ok: true });
    // The writer's turn keeps the interview id; the preview has its own key.
    expect(new Set(keys.mock.calls.map(([key]) => key))).toEqual(
      new Set([s.id, interviewPreviewPoolKey(s.id)]),
    );
    await s.store.finishTurn(cursor.fence, "complete");
  });

  test("a writer takeover does not cancel a participant's running preview", async () => {
    const s = await setup({ gated: true });
    const cancel = vi.spyOn(poolOf(s), "cancelInterviewSession");
    Atomics.store(s.gate, 0, 1);
    const preview = track(s.preview());
    try {
      await held();
      const takeover = await s.server.app.inject({
        method: "POST",
        url: `/api/v1/interviews/${s.id}/writer`,
        headers: { cookie: s.owner.cookie },
        payload: { takeover: true },
      });
      expect(takeover.statusCode, takeover.body).toBe(200);
    } finally {
      release(s);
    }
    expect(cancel).toHaveBeenCalledWith(s.id);
    expect(cancel).not.toHaveBeenCalledWith(interviewPreviewPoolKey(s.id));
    // Not the pool's non-retryable `cancelled` 503: the new generation only makes it stale.
    const answered = await preview;
    expect(answered.statusCode, answered.body).toBe(409);
    expect(answered.json().details.reason).toBe("revision_changed");
  });

  // Two previews of one session share the preview key; a second plan waits for the first
  // (a changed revision's, or a refetch's after a cancelled one).
  const answeredPreview = (answered: Awaited<ReturnType<Setup["preview"]>> | undefined) => {
    expect(answered?.statusCode, answered?.body).toBe(200);
    const body = InterviewDraftResponse.parse(answered?.json());
    expect(body.revision).toBe(0);
    expect(body.preview).not.toBeNull();
  };

  // Overlapping previews of one unchanged session and login share one in-flight plan.
  const flights = (s: Setup) =>
    (s.drafts as unknown as { previewFlights: Map<string, { callers: number }> }).previewFlights;
  const joined = (s: Setup, callers: number) =>
    eventually(() => [...flights(s).values()].some((flight) => flight.callers === callers));
  const previewTasks = (keys: { mock: { calls: unknown[][] } }, s: Setup) =>
    keys.mock.calls.filter(([key]) => key === interviewPreviewPoolKey(s.id)).length;

  test("two overlapping preview GETs of an unchanged session start one pool task and get the same preview", async () => {
    const s = await setup({ gated: true });
    const keys = vi.spyOn(poolOf(s), "compileInterview");
    Atomics.store(s.gate, 0, 1);
    const first = track(s.preview());
    let second: ReturnType<typeof s.preview> | undefined;
    try {
      await held();
      second = track(s.preview());
      // The second awaits the first one's plan; nothing waits behind it in the pool.
      await joined(s, 2);
      expect(poolOf(s).stats.queued.interview).toBe(0);
    } finally {
      release(s);
    }
    const answers = [await first, await second];
    for (const answered of answers) answeredPreview(answered);
    expect(answers[1]?.json()).toEqual(answers[0]?.json());
    expect(previewTasks(keys, s)).toBe(1);
    expect(flights(s).size).toBe(0);
  });

  test("aborting one of two overlapping previews keeps the other's result", async () => {
    const s = await setup({ gated: true });
    const keys = vi.spyOn(poolOf(s), "compileInterview");
    Atomics.store(s.gate, 0, 1);
    const controller = new AbortController();
    const aborted = track(
      s.drafts.preview(s.actor, s.id, controller.signal).then(
        () => "answered",
        (error: unknown) => error,
      ),
    );
    let kept: ReturnType<typeof s.preview> | undefined;
    try {
      await held();
      kept = track(s.preview());
      await joined(s, 2);
      controller.abort();
      // The aborted caller leaves at once; the shared compile keeps running for the other one.
      expect(await aborted).toMatchObject({ reason: "cancelled" });
    } finally {
      release(s);
    }
    answeredPreview(await kept);
    expect(previewTasks(keys, s)).toBe(1);
  });

  test("a preview of a changed revision starts its own pool task", async () => {
    const s = await setup({ gated: true });
    const keys = vi.spyOn(poolOf(s), "compileInterview");
    Atomics.store(s.gate, 0, 1);
    const first = track(s.preview());
    let second: ReturnType<typeof s.preview> | undefined;
    try {
      await held();
      await s.server.db
        .update(interviewSessions)
        .set({ revision: sql`${interviewSessions.revision} + 1` })
        .where(eq(interviewSessions.interviewId, s.id));
      second = track(s.preview());
      // Its own plan, waiting behind the first one's held task under the preview key.
      await queued(s);
    } finally {
      release(s);
    }
    const stale = await first;
    expect(stale.statusCode, stale.body).toBe(409);
    expect(stale.json().details.reason).toBe("revision_changed");
    const answered = await second;
    expect(answered?.statusCode, answered?.body).toBe(200);
    const body = InterviewDraftResponse.parse(answered?.json());
    expect(body.revision).toBe(1);
    expect(body.preview).not.toBeNull();
    expect(previewTasks(keys, s)).toBe(2);
  });

  test("a preview GET right after a cancelled preview ends with a preview, not session_busy", async () => {
    const s = await setup({ gated: true });
    Atomics.store(s.gate, 0, 1);
    // A react-query refetch aborts the in-flight request: the pool terminates its worker, whose
    // key stays occupied until it exits, and the refetch arrives at once.
    const controller = new AbortController();
    const cancelled = track(
      s.drafts.preview(s.actor, s.id, controller.signal).then(
        () => "answered",
        (error: unknown) => error,
      ),
    );
    let refetch: ReturnType<typeof s.preview> | undefined;
    try {
      await held();
      controller.abort();
      refetch = track(s.preview());
    } finally {
      release(s);
    }
    expect(await cancelled).toMatchObject({ reason: "cancelled" });
    answeredPreview(await refetch);
  });

  // Last: it terminates the gated pool's other warm worker.
  test("cancelling the interview also cancels the participant's running preview", async () => {
    const s = await setup({ gated: true });
    const cancel = vi.spyOn(poolOf(s), "cancelInterviewSession");
    Atomics.store(s.gate, 0, 1);
    const preview = track(s.preview());
    try {
      await held();
      const cancelled = await s.server.app.inject({
        method: "POST",
        url: `/api/v1/interviews/${s.id}/cancel`,
        headers: { cookie: s.owner.cookie },
      });
      expect(cancelled.statusCode, cancelled.body).toBe(200);
    } finally {
      release(s);
    }
    // The session scope ends the participant's access: writer and preview keys both stop.
    expect(cancel).toHaveBeenCalledWith(s.id);
    expect(cancel).toHaveBeenCalledWith(interviewPreviewPoolKey(s.id));
    const answered = await preview;
    expect(answered.statusCode, answered.body).not.toBe(200);
  });
});
