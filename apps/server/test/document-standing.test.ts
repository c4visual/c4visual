// Whether a text is still approved for its step as it is now (#571), over REST on real git repositories: the mark, what
// clears it, who may say „Gilt weiterhin“, and since when a step is another one.
import {
  ConfirmDocumentResponse,
  DocumentChangeOriginsResponse,
  DocumentStatesResponse,
  DocumentTextResponse,
} from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";
import {
  auditEvents,
  documentApprovals,
  documentChangeOrigins,
  documentConfirmations,
  documentFactRows,
  users,
} from "../src/db/schema.ts";
import { MAX_ORIGIN_VERSIONS } from "../src/documents/change-origins.ts";
import { useSeededRepository, writeCommits } from "./git-seed.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const EINKAUF = "departments/einkauf/einkauf.c4v";
const SYSTEMS = "catalog/systems.c4v";
const DOCUMENT = "document:einkauf.bestellen";
const GUIDE = "document:stoerungen";
const TEXT = "departments/einkauf/bestellen.md";
const ORDER = 'describes p2p step "bestellen"';
const RELEASE = 'describes p2p step "freigeben"';

/** The department: its two steps, and what its document describes. `null`: the step is gone. */
const einkauf = (
  options: {
    order?: string | null;
    release?: string | null;
    describes?: string;
    comment?: string;
  } = {},
) => {
  const { order = "system erp", release = "system erp" } = options;
  return `${options.comment ?? ""}department einkauf "Einkauf" {
  role einkaeufer "Einkäufer/in"
  process p2p "Purchase-to-Pay" {
${order === null ? "" : `    step bestellen "Bestellen" { role einkaeufer  ${order} }\n`}${
  release === null ? "" : `    step freigeben "Freigeben" { ${release} }\n`
}    step ablegen "Ablegen" { manual }
  }
  document bestellen "Bestellen" {
    kind work_instruction
    file "bestellen.md"
    ${options.describes ?? ORDER}
  }
  document woanders "Woanders" {
    kind work_instruction
    url "https://dokumente.example/1"
    describes p2p step "bestellen"
  }
}
`;
};
const systems = (erp = 'erp "ERP"', more = "") =>
  `system ${erp} {\n  category erp\n${more}}\nsystem neu "Neues ERP" {\n  category erp\n}\n`;
const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  [SYSTEMS]: systems(),
  "catalog/documents.c4v":
    'document stoerungen "Störungen" {\n  kind system_guide\n  file "stoerungen.md"\n  describes erp\n}\n',
  "catalog/stoerungen.md": "Neu starten.\n",
  [EINKAUF]: einkauf(),
  [TEXT]: "Alt.\n",
};
const seeded = useSeededRepository([{ ref: "main", parent: null, files: BASE }]);

async function start(options: { keyUser?: boolean } = {}) {
  const { copy } = seeded();
  const { repoPath, workspace } = await copy({});
  const server = await startServer({
    config: { repoPath },
    deps: { workspace, documentApprovals: { settleMs: 0 } },
  });
  await server.app.ready();
  await server.app.documentApprovals.sweep();
  const person = async (name: string, grants: Parameters<typeof sessionFor>[1]) => {
    const session = await sessionFor(server, grants);
    await server.db.update(users).set({ displayName: name }).where(eq(users.id, session.userId));
    return session;
  };
  const s = {
    server,
    app: server.app,
    db: server.db,
    workspace,
    repoPath,
    person,
    expert: await person("Eva Expertin", [{ role: "expert" }]),
  };
  return {
    ...s,
    /** The KeyUser of Einkauf; the Expert in a department without one. */
    kai:
      options.keyUser === false
        ? s.expert
        : await person("Kai Keyuser", [{ role: "keyuser", department: "einkauf" }]),
  };
}
type Started = Awaited<ReturnType<typeof start>>;
type Person = { readonly cookie: string };

async function call(
  { app }: Pick<Started, "app">,
  headers: Record<string, string>,
  method: "GET" | "POST",
  url: string,
  payload?: object,
) {
  const answer = await app.inject({
    method,
    url,
    headers,
    ...(payload === undefined ? {} : { payload }),
  });
  return { status: answer.statusCode, body: answer.json() };
}
const refUrl = (ref: string) => `/api/v1/refs/${encodeURIComponent(ref)}`;

async function commit(
  s: Started,
  ref: string,
  files: Record<string, string>,
  more: { delete?: string[]; renamedKeys?: object } = {},
): Promise<string> {
  const { delete: deleted, ...rest } = more;
  const saved = await call(s, { cookie: s.expert.cookie }, "POST", `${refUrl(ref)}/commits`, {
    expectedParent: await s.workspace.resolve(ref),
    changes: {
      upsert: Object.entries(files).map(([path, content]) => ({ path, content })),
      ...(deleted === undefined ? {} : { delete: deleted }),
    },
    origin: "editor",
    ...rest,
  });
  expect(saved.status, JSON.stringify(saved.body)).toBe(201);
  return saved.body.commit;
}

async function propose(s: Started, files: Record<string, string>, target = "main") {
  const made = await call(s, { cookie: s.expert.cookie }, "POST", "/api/v1/proposals", {
    title: "Änderung",
    target,
    baseCommit: await s.workspace.resolve(target),
    changes: { upsert: Object.entries(files).map(([path, content]) => ({ path, content })) },
    origin: "editor",
  });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const { number, head } = made.body as { number: number; head: string };
  const merge = async () => {
    const merged = await call(
      s,
      { cookie: s.expert.cookie },
      "POST",
      `/api/v1/proposals/${number}/merge`,
      { expectedHead: head, expectedTargetHead: await s.workspace.resolve(target) },
    );
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
    return merged.body.commit as string;
  };
  return { number, ref: `proposal/${number}`, merge };
}

const SCENARIO = "scenario/neues-erp";
async function scenario(s: Started) {
  const made = await call(s, { cookie: s.expert.cookie }, "POST", "/api/v1/scenarios", {
    name: "neues-erp",
    from: "main",
  });
  expect(made.status, JSON.stringify(made.body)).toBe(201);
}
/** The scenario merged into `main` through its proposal. */
async function goLive(s: Started) {
  const made = await call(
    s,
    { cookie: s.expert.cookie },
    "POST",
    "/api/v1/scenarios/neues-erp/proposals",
    { title: "Go-live", expectedHead: await s.workspace.resolve(SCENARIO) },
  );
  expect(made.status, JSON.stringify(made.body)).toBe(201);
  const merged = await call(
    s,
    { cookie: s.expert.cookie },
    "POST",
    `/api/v1/proposals/${made.body.number}/merge`,
    { expectedHead: made.body.head, expectedTargetHead: await s.workspace.resolve("main") },
  );
  expect(merged.status, JSON.stringify(merged.body)).toBe(200);
}

async function textAt(s: Started, ref = "main", who: Person = s.kai, key = DOCUMENT) {
  const { status, body } = await call(
    s,
    { cookie: who.cookie },
    "GET",
    `${refUrl(ref)}/documents/${key}`,
  );
  expect(status, JSON.stringify(body)).toBe(200);
  return DocumentTextResponse.parse(body);
}
/** The changes as short texts: `Bestellen: system ERP -> Neues ERP`. */
async function mark(s: Started, ref = "main", key = DOCUMENT): Promise<string[]> {
  const { standing } = await textAt(s, ref, s.expert, key);
  const list = (names: readonly { name?: string | undefined }[]) =>
    names.map(({ name }) => name ?? "yes").join(", ") || "none";
  return standing.changes.flatMap(({ parts }) =>
    parts.flatMap(({ name, state, facts }) =>
      state === "changed"
        ? facts.map((one) => `${name}: ${one.fact} ${list(one.before)} -> ${list(one.after)}`)
        : [`${name}: ${state}`],
    ),
  );
}
/** Every text's state at `ref`: `approved`, `taken-over*` with the mark. */
async function states(s: Started, ref = "main"): Promise<Record<string, string>> {
  const { status, body } = await call(
    s,
    { cookie: s.expert.cookie },
    "GET",
    `${refUrl(ref)}/documents/states`,
  );
  expect(status, JSON.stringify(body)).toBe(200);
  return Object.fromEntries(
    DocumentStatesResponse.parse(body).documents.map(({ document, state, changed }) => [
      document,
      `${state}${changed ? "*" : ""}`,
    ]),
  );
}
const post = (
  s: Started,
  headers: Record<string, string>,
  confirm: string,
  ref = "main",
  key = DOCUMENT,
) => call(s, headers, "POST", `${refUrl(ref)}/documents/${key}/confirmation`, { confirm });
/** „Gilt weiterhin“ by `who`, as their page offers it. */
async function confirm(s: Started, who: Person = s.kai, ref = "main", key = DOCUMENT) {
  const { standing } = await textAt(s, ref, who, key);
  expect(standing.confirm).not.toBeNull();
  const { status, body } = await post(
    s,
    { cookie: who.cookie },
    standing.confirm as string,
    ref,
    key,
  );
  expect(status, JSON.stringify(body)).toBe(200);
  return ConfirmDocumentResponse.parse(body);
}
async function originsAt(s: Started, ref = "main") {
  const { status, body } = await call(
    s,
    { cookie: s.expert.cookie },
    "GET",
    `${refUrl(ref)}/documents/${DOCUMENT}/changes`,
  );
  expect(status, JSON.stringify(body)).toBe(200);
  return DocumentChangeOriginsResponse.parse(body).origins;
}

describe("the mark", () => {
  test("a step with another system marks its text, in plain words; going back clears it", async () => {
    const s = await start();
    expect(await states(s)).toEqual({ [DOCUMENT]: "taken-over", [GUIDE]: "taken-over" });
    await commit(s, "main", { [EINKAUF]: einkauf({ order: "system neu" }) });
    expect(await mark(s)).toEqual(["Bestellen: system ERP -> Neues ERP"]);
    // The document that is kept elsewhere is never in the list.
    expect(await states(s)).toEqual({ [DOCUMENT]: "taken-over*", [GUIDE]: "taken-over" });
    expect((await textAt(s, "main", s.kai, "document:einkauf.woanders")).standing).toMatchObject({
      changes: [],
      confirm: null,
    });
    await commit(s, "main", { [EINKAUF]: einkauf() });
    expect(await mark(s)).toEqual([]);
  });

  test("a comment, another step and a new name of what the step uses mark nothing", async () => {
    const s = await start();
    await commit(s, "main", { [EINKAUF]: einkauf({ comment: "// Neu\n\n", release: "manual" }) });
    expect(await mark(s)).toEqual([]);
    await commit(s, "main", { [SYSTEMS]: systems('erp "ERP 2027"') });
    expect(await mark(s)).toEqual([]);
    // Only the document about the system itself.
    expect(await mark(s, "main", GUIDE)).toEqual(["ERP 2027: name ERP -> ERP 2027"]);
    expect(await states(s)).toEqual({ [DOCUMENT]: "taken-over", [GUIDE]: "taken-over*" });
  });

  test("a renamed key marks no document", async () => {
    const s = await start();
    await commit(
      s,
      "main",
      {
        [SYSTEMS]: systems('erp2 "ERP"'),
        [EINKAUF]: einkauf({ order: "system erp2", release: "system erp2" }),
        "catalog/documents.c4v": (BASE["catalog/documents.c4v"] as string).replace(
          "describes erp",
          "describes erp2",
        ),
      },
      { renamedKeys: { "element:erp": "element:erp2" } },
    );
    expect(await states(s)).toEqual({ [DOCUMENT]: "taken-over", [GUIDE]: "taken-over" });
  });

  test("a new version of the text is approved for the step of now", async () => {
    const s = await start();
    await commit(s, "main", { [EINKAUF]: einkauf({ order: "system neu" }) });
    await commit(s, "main", { [TEXT]: "Im neuen ERP.\n" });
    expect(await mark(s)).toEqual([]);
  });

  test("a text says whether there is anything to compare it with", async () => {
    const s = await start();
    expect((await textAt(s)).standing.comparable).toBe(true);
    await commit(s, "main", { [EINKAUF]: einkauf({ describes: "" }), [TEXT]: "Allgemeines.\n" });
    expect((await textAt(s)).standing).toMatchObject({ comparable: false, changes: [] });
  });
});

describe("a text and its lines", () => {
  test("attached later: no mark, then it is compared from that day, whoever attached it", async () => {
    const s = await start();
    await commit(s, "main", { [EINKAUF]: einkauf({ describes: "" }), [TEXT]: "Mitgebracht.\n" });
    await commit(s, "main", { [EINKAUF]: einkauf({ describes: "", order: "manual" }) });
    await commit(s, "main", { [EINKAUF]: einkauf({ order: "manual" }) });
    expect(await mark(s)).toEqual([]);
    await commit(s, "main", { [EINKAUF]: einkauf({ order: "system neu" }) });
    expect(await mark(s)).toEqual([
      "Bestellen: system none -> Neues ERP",
      "Bestellen: manual yes -> none",
    ]);
  });

  test("attaching clears no mark another step has caused", async () => {
    const s = await start();
    await commit(s, "main", { [EINKAUF]: einkauf({ order: "system neu" }) });
    await commit(s, "main", {
      [EINKAUF]: einkauf({ order: "system neu", describes: `${ORDER}\n    ${RELEASE}` }),
    });
    expect(await mark(s)).toEqual(["Bestellen: system ERP -> Neues ERP"]);
  });

  test("a step that is gone counts; the text that lost its last one names it and can be confirmed", async () => {
    const s = await start();
    await commit(s, "main", {
      [EINKAUF]: einkauf({ order: null, describes: "" }).replace(
        /\n {2}document woanders[\s\S]*?\n {2}\}/,
        "",
      ),
    });
    expect(await mark(s)).toEqual(["Bestellen: gone"]);
    await confirm(s);
    expect(await mark(s)).toEqual([]);
    expect((await textAt(s)).approval).toMatchObject({ state: "approved", person: "Kai Keyuser" });
  });

  test("a line given up marks nothing, neither at once nor when the step goes later", async () => {
    const s = await start();
    const both = `${ORDER}\n    ${RELEASE}`;
    await commit(s, "main", { [EINKAUF]: einkauf({ describes: both }), [TEXT]: "Zwei.\n" });
    await commit(s, "main", { [EINKAUF]: einkauf({ describes: ORDER }) });
    expect(await mark(s)).toEqual([]);
    await commit(s, "main", { [EINKAUF]: einkauf({ describes: ORDER, release: null }) });
    expect(await mark(s)).toEqual([]);
    // Given up in the very save that removed the step: it is gone.
    await commit(s, "main", { [EINKAUF]: einkauf({ describes: both }), [TEXT]: "Drei.\n" });
    await commit(s, "main", { [EINKAUF]: einkauf({ describes: ORDER, release: null }) });
    expect(await mark(s)).toEqual(["Freigeben: gone"]);
  });
});

describe("„Gilt weiterhin“", () => {
  test("a KeyUser clears the mark; the page names who approved and who confirmed last", async () => {
    const s = await start();
    const first = await confirm(s);
    expect(first).toMatchObject({
      approval: { state: "approved", person: "Kai Keyuser" },
      confirmation: null,
    });
    // Approved and unchanged: there is nothing to say.
    expect((await textAt(s)).standing.confirm).toBeNull();
    const head = await commit(s, "main", { [EINKAUF]: einkauf({ order: "system neu" }) });
    expect(await states(s)).toMatchObject({ [DOCUMENT]: "approved*" });
    const lea = await s.person("Lea Einkauf", [{ role: "keyuser", department: "einkauf" }]);
    expect(await confirm(s, lea)).toMatchObject({
      commit: head,
      approval: { state: "approved", person: "Kai Keyuser" },
      confirmation: { person: "Lea Einkauf", commit: head, channel: "rest" },
    });
    expect(await states(s)).toMatchObject({ [DOCUMENT]: "approved" });
    expect((await textAt(s)).standing).toMatchObject({
      changes: [],
      confirm: null,
      confirmation: { person: "Lea Einkauf" },
    });
    const [row] = await s.db
      .select()
      .from(documentConfirmations)
      .where(eq(documentConfirmations.personId, lea.userId));
    expect(row).toMatchObject({ document: DOCUMENT, commit: head, personName: "Lea Einkauf" });
    expect(JSON.stringify(row?.facts)).toContain("element:neu");
    const events = await s.db
      .select()
      .from(auditEvents)
      .where(eq(auditEvents.type, "document-confirmation"));
    expect(events.map(({ ref, newCommit, details }) => ({ ref, newCommit, details }))).toEqual([
      expect.objectContaining({ ref: "main", details: { document: DOCUMENT, state: "approved" } }),
      { ref: "main", newCommit: head, details: { document: DOCUMENT, state: "approved" } },
    ]);
    // The next change brings the mark back, told from what Lea confirmed.
    await commit(s, "main", { [EINKAUF]: einkauf({ order: "manual" }) });
    expect(await mark(s)).toEqual([
      "Bestellen: system Neues ERP -> none",
      "Bestellen: manual none -> yes",
    ]);
  });

  test("an Expert confirms the guides of the catalog, and for a department without a KeyUser", async () => {
    const s = await start({ keyUser: false });
    expect(await confirm(s, s.expert, "main", GUIDE)).toMatchObject({
      approval: { state: "approved", person: "Eva Expertin" },
    });
    // Taken over and unchanged stays taken over: the Expert's word would not change that.
    expect((await textAt(s)).standing).toMatchObject({ noKeyUser: true, confirm: null });
    await commit(s, "main", { [EINKAUF]: einkauf({ order: "system neu" }) });
    expect(await confirm(s, s.expert)).toMatchObject({
      approval: { state: "taken-over" },
      confirmation: { state: "taken-over", person: "Eva Expertin" },
    });
    expect(await states(s)).toMatchObject({ [DOCUMENT]: "taken-over" });
  });

  test("nobody else: no Expert beside a KeyUser, no other department, no viewer, no token", async () => {
    const s = await start();
    await commit(s, "main", { [EINKAUF]: einkauf({ order: "system neu" }) });
    const seal = (await textAt(s)).standing.confirm as string;
    const others = [
      s.expert,
      await s.person("Leo Lager", [{ role: "keyuser", department: "lager" }]),
      await s.person("Vera Viewer", [{ role: "viewer" }]),
    ];
    for (const who of others) {
      expect((await textAt(s, "main", who)).standing.confirm).toBeNull();
      expect((await post(s, { cookie: who.cookie }, seal)).status).toBe(403);
    }
    const token = await call(s, { cookie: s.kai.cookie }, "POST", "/api/v1/api-tokens", {
      name: "Skript",
      scopes: ["read", "propose"],
    });
    const headers = { authorization: `Bearer ${token.body.token}` };
    const read = await call(s, headers, "GET", `${refUrl("main")}/documents/${DOCUMENT}`);
    expect(read.body.standing).toMatchObject({ confirm: null });
    expect(read.body.standing.changes).toHaveLength(1);
    expect(await post(s, headers, seal)).toMatchObject({
      status: 403,
      body: { code: "session_required" },
    });
    expect(await s.db.$count(documentConfirmations)).toBe(0);
  });

  test("refused once the text or the step changed after the page was loaded", async () => {
    const s = await start();
    const cookie = { cookie: s.kai.cookie };
    await commit(s, "main", { [EINKAUF]: einkauf({ order: "system neu" }) });
    const seal = (await textAt(s)).standing.confirm as string;
    // Somebody else's change to something else is none.
    await commit(s, "main", { "catalog/stoerungen.md": "Zweimal neu starten.\n" });
    expect((await textAt(s)).standing.confirm).toBe(seal);
    await commit(s, "main", { [EINKAUF]: einkauf({ order: "manual" }) });
    const changed = { status: 409, body: { code: "conflict", details: { reason: "changed" } } };
    expect(await post(s, cookie, seal)).toMatchObject(changed);
    await commit(s, "main", { [EINKAUF]: einkauf({ order: "system neu" }), [TEXT]: "Neu.\n" });
    expect(await post(s, cookie, seal)).toMatchObject(changed);
    expect(await s.db.$count(documentConfirmations)).toBe(0);
    // Twice in a row: the second one says nothing new.
    const now = (await textAt(s)).standing.confirm as string;
    expect((await post(s, cookie, now)).status).toBe(200);
    expect((await post(s, cookie, now)).status).toBe(200);
    expect(await s.db.$count(documentConfirmations)).toBe(1);
  });

  test("only on main and in a scenario, and only where there is a text", async () => {
    const s = await start();
    const head = (await s.workspace.resolve("main")) as string;
    const { ref } = await propose(s, { [EINKAUF]: einkauf({ order: "system neu" }) });
    for (const other of [head, ref]) {
      expect((await textAt(s, other)).standing.confirm).toBeNull();
      expect((await post(s, { cookie: s.kai.cookie }, "x", other)).status).toBe(400);
    }
    const linked = "document:einkauf.woanders";
    expect(await post(s, { cookie: s.kai.cookie }, "x", "main", linked)).toMatchObject({
      status: 409,
      body: { details: { reason: "no-text" } },
    });
  });
});

describe("versions beside each other", () => {
  test("approved on main for the old step and in a scenario for the new one: neither has the mark", async () => {
    const s = await start();
    await confirm(s);
    await scenario(s);
    await commit(s, SCENARIO, { [EINKAUF]: einkauf({ order: "system neu" }) });
    expect(await mark(s, SCENARIO)).toEqual(["Bestellen: system ERP -> Neues ERP"]);
    expect(await mark(s)).toEqual([]);
    const lea = await s.person("Lea Einkauf", [{ role: "keyuser", department: "einkauf" }]);
    await confirm(s, lea, SCENARIO);
    expect(await states(s)).toMatchObject({ [DOCUMENT]: "approved" });
    expect(await states(s, SCENARIO)).toMatchObject({ [DOCUMENT]: "approved" });
    // What was said in the scenario is no word for main.
    expect((await textAt(s)).standing.confirmation).toBeNull();
    // The proposal of the go-live shows what will be, and so it is.
    await goLive(s);
    expect(await mark(s)).toEqual([]);
    expect((await textAt(s)).standing.confirmation).toMatchObject({ person: "Lea Einkauf" });
  });

  test("a proposal: its own text is nobody's yet, every other is compared with its steps", async () => {
    const s = await start();
    const { ref, merge } = await propose(s, {
      [EINKAUF]: einkauf({ order: "system neu" }),
      "catalog/stoerungen.md": "Anders.\n",
    });
    expect(await states(s, ref)).toEqual({ [DOCUMENT]: "taken-over*", [GUIDE]: "proposed" });
    expect(await mark(s, ref)).toEqual(["Bestellen: system ERP -> Neues ERP"]);
    expect(await textAt(s, ref, s.expert, GUIDE)).toMatchObject({
      approval: null,
      standing: { changes: [], confirm: null },
    });
    expect(await states(s)).toEqual({ [DOCUMENT]: "taken-over", [GUIDE]: "taken-over" });
    // A line the proposal adds is attached with its merge: nothing to compare yet.
    const attached = await propose(s, {
      [EINKAUF]: einkauf({ describes: `${ORDER}\n    ${RELEASE}` }),
    });
    expect(await mark(s, attached.ref)).toEqual([]);
    await merge();
    // An Expert merged it: that is IT's own word for a guide of the catalog.
    expect(await states(s)).toEqual({ [DOCUMENT]: "taken-over*", [GUIDE]: "approved" });
  });

  test("a confirmation on main counts in an open proposal, and renames on both sides are followed", async () => {
    const s = await start();
    await commit(s, "main", { [EINKAUF]: einkauf({ order: "system neu" }) });
    const { ref } = await propose(s, { "catalog/stoerungen.md": "Anders.\n" });
    expect(await states(s, ref)).toMatchObject({ [DOCUMENT]: "taken-over*" });
    await commit(
      s,
      "main",
      {
        [SYSTEMS]: systems().replace("system neu", "system neu2"),
        [EINKAUF]: einkauf({ order: "system neu2" }),
      },
      { renamedKeys: { "element:neu": "element:neu2" } },
    );
    await confirm(s);
    expect(await states(s, ref)).toMatchObject({ [DOCUMENT]: "approved" });
    expect(await mark(s, ref)).toEqual([]);
  });
});

describe("since when", () => {
  test("names the proposal or the commit that brought each change, and keeps it", async () => {
    const s = await start();
    expect(await originsAt(s)).toEqual([]);
    await commit(s, "main", { "catalog/stoerungen.md": "1.\n" });
    const { number, merge } = await propose(s, { [EINKAUF]: einkauf({ order: "system neu" }) });
    const merged = await merge();
    await commit(s, "main", { "catalog/stoerungen.md": "2.\n" });
    const saved = await commit(s, "main", {
      [EINKAUF]: einkauf({ order: "system neu  reads bestellung" }),
      "catalog/data.c4v": 'transactionData bestellung "Bestellung" {\n}\n',
    });
    await commit(s, "main", { "catalog/stoerungen.md": "3.\n" });
    const expected = [
      { fact: "system", origin: { commit: merged, proposal: number } },
      { fact: "reads", origin: { commit: saved, proposal: null } },
    ];
    expect(await originsAt(s)).toMatchObject(expected);
    // Kept, also for the versions that follow: nothing is compiled for it any more.
    await commit(s, "main", { "catalog/stoerungen.md": "4.\n" });
    const old = vi.spyOn(s.app.models, "compileOld");
    expect(await originsAt(s)).toMatchObject(expected);
    expect(old).not.toHaveBeenCalled();
    // Derived: emptied, it is found again.
    await s.db.delete(documentChangeOrigins);
    expect(await originsAt(s)).toMatchObject(expected);
    expect(old).toHaveBeenCalled();
  });

  test("the mark compiles no older version; the search stays within its bound in a long history", async () => {
    const s = await start();
    const parent = (await s.workspace.resolve("main")) as string;
    const many = Array.from({ length: 300 }, (_, index) => ({
      ref: "main",
      parent: index === 0 ? parent : index - 1,
      files: {
        "catalog/stoerungen.md": `${index}\n`,
        ...(index === 100 ? { [EINKAUF]: einkauf({ order: "system neu" }) } : {}),
      },
    }));
    const commits = await writeCommits(s.repoPath, many);
    const compiled = vi.spyOn(s.app.models, "compiledCommit");
    const read = vi.spyOn(s.app.models, "readCompiled");
    const old = vi.spyOn(s.app.models, "compileOld");
    expect(await states(s)).toMatchObject({ [DOCUMENT]: "taken-over*" });
    for (const spy of [compiled, read]) {
      expect(new Set(spy.mock.calls.map(([commit]) => commit)).size).toBeLessThanOrEqual(1);
    }
    expect(old).not.toHaveBeenCalled();
    expect(await originsAt(s)).toMatchObject([{ origin: { commit: commits[100] } }]);
    expect(old.mock.calls.length).toBeLessThanOrEqual(MAX_ORIGIN_VERSIONS);
  });
});

test("without the database the texts are taken over again, and marks can come back", async () => {
  const s = await start();
  await commit(s, "main", { [EINKAUF]: einkauf({ order: "system neu" }) });
  await confirm(s);
  expect(await states(s)).toMatchObject({ [DOCUMENT]: "approved" });
  for (const table of [documentApprovals, documentFactRows, documentConfirmations]) {
    await s.db.delete(table);
  }
  await s.app.documentApprovals.sweep(undefined, 0);
  expect(await states(s)).toMatchObject({ [DOCUMENT]: "taken-over*" });
});
