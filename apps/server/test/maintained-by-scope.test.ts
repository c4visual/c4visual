import { EditPreview, type FileChanges, ProposalsResponse } from "@c4visual/api-contract";
import type { EditOperation } from "@c4visual/model";
import { describe, expect, test, vi } from "vitest";
import { type Principal, principalFromAuth } from "../src/auth/permissions.ts";
import { judgePush } from "../src/git/push-policy.ts";
import { proposalScope } from "../src/proposals/paths.ts";
import {
  insertProposalOperations,
  loadProposalOperations,
  type StoredOperations,
  updateProposal,
} from "../src/proposals/store.ts";
import { appendOperations } from "../src/write/edits.ts";
import { seedProposal, useSeededRepository, writeCommit } from "./git-seed.ts";
import { sessionFor, type TestServer, userWith, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// The ADR-0026 exception over a proposal's life (ADR-0023 "Refresh and scope"): a Vertrieb
// KeyUser's operation proposal that changes `catalog/masterdata.c4v` through `setMaintainedBy`
// stays in scope for adding commits and refreshing, judged by replaying its stored operations on
// the merge base. Commits from files never reach the catalog file themselves, and once the file
// at the head is no longer exactly the replay (an Expert changed more there) the author is out of
// scope. Every test copies one repository seeded per file and seeds the proposal without the
// service, as the plan of its operation that the first test checks.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const MASTERDATA = "catalog/masterdata.c4v";
const SYSTEMS = "catalog/systems.c4v";

const VERTRIEB_TEXT = 'department vertrieb "Vertrieb" {\n  uses erp\n}\n';
const SYSTEMS_TEXT = 'system erp "ERP" {\n  category erp\n}\n';
const KUNDE = `masterData kunde "Kundenstamm" {
  group kontakt "Kontaktdaten" {
    leading erp
  }
}
`;

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  [SYSTEMS]: SYSTEMS_TEXT,
  [MASTERDATA]: KUNDE,
  [VERTRIEB]: VERTRIEB_TEXT,
  "departments/einkauf/einkauf.c4v": 'department einkauf "Einkauf" {\n  uses erp\n}\n',
};

const vertriebMaintains: EditOperation = {
  op: "setMaintainedBy",
  group: "data:kunde.kontakt",
  department: "org:vertrieb",
  maintains: true,
};

const AUTHOR = { name: "Key User", email: "key@example.invalid" };

/** The plan of `vertriebMaintains` on BASE: its one changed file (checked by the first test). */
const KUNDE_MAINTAINED = KUNDE.replace(
  "    leading erp\n",
  "    leading erp\n    maintainedBy vertrieb\n",
);

/** Its file once an Expert added Einkauf (`einkaufMaintains` on the proposal, checked by a test). */
const KUNDE_BOTH = KUNDE.replace(
  "    leading erp\n",
  "    leading erp\n    maintainedBy vertrieb, einkauf\n",
);

const einkaufMaintains: EditOperation = { ...vertriebMaintains, department: "org:einkauf" };

/** What `proposeOperations` stores of `vertriebMaintains` (its summaries checked by the first test). */
const STORED_MAINTAINS: StoredOperations = {
  operations: [vertriebMaintains],
  summaries: [
    {
      op: "setMaintainedBy",
      params: { department: "org:vertrieb", group: "data:kunde.kontakt", maintains: true },
    },
  ],
  extraPaths: [],
};

// `main` holds BASE; every test copies it.
const seededBase = useSeededRepository(
  [{ ref: "main", parent: null, files: BASE, author: AUTHOR }],
  { answerRepeats: true },
);

function upserts(files: Readonly<Record<string, string>>): FileChanges {
  return {
    upsert: Object.entries(files).map(([path, content]) => ({ path, content })),
    delete: [],
  };
}

const editDeps = (server: TestServer) => ({
  models: server.app.models,
  proposals: server.app.proposals,
  limits: { maxBytes: 1_000_000, maxFiles: 100 },
});

/** Moves `main` on in another catalog file with git alone (one process, no gate); returns it. */
function moveMain(server: TestServer, main: string): Promise<string> {
  return writeCommit(server.repoPath, {
    ref: "main",
    parent: main,
    files: { [SYSTEMS]: `${SYSTEMS_TEXT}system crm "CRM" {\n  category crm\n}\n` },
  });
}

/** A server on a copy of the seeded `main`, ready. */
async function startOnBase() {
  const seeded = seededBase();
  const { repoPath, workspace: repository } = await seeded.copy();
  const server = await startServer({ config: { repoPath }, deps: { workspace: repository } });
  // Ready first: the startup reconcile would repair the proposal rows seeded before it.
  await server.app.ready();
  const [main] = seeded.commits as [string];
  return { server, repository, main };
}

/**
 * A KeyUser's principal over REST (of Vertrieb, or of `departments`) and its proposal #1 of
 * `vertriebMaintains` on `main`, written as `proposeOperations` leaves it but without the service
 * (`seedProposal`: one git process instead of a plan, a gate compile and about twenty). The
 * create's own stored scope is pinned by test/edits.test.ts (a Vertrieb proposal from operations).
 */
async function maintainedByProposal(
  server: TestServer,
  main: string,
  departments: readonly string[] = ["vertrieb"],
) {
  const userId = await userWith(
    server,
    departments.map((department) => ({ role: "keyuser" as const, department })),
  );
  const keyuser = principalFromAuth(
    { userId, role: "keyuser", departments: [...departments] },
    "rest",
  );
  const head = await seedProposal(server, {
    number: 1,
    base: main,
    files: { [MASTERDATA]: KUNDE_MAINTAINED },
    createdBy: userId,
    title: "Pflege Kontaktdaten",
    author: AUTHOR,
    operations: STORED_MAINTAINS,
  });
  // The summary's scope, as the create answers it.
  const scope = proposalScope([MASTERDATA], STORED_MAINTAINS.operations);
  const proposal = {
    number: 1,
    ref: "proposal/1",
    head,
    departments: scope.departments.map((id) => `org:${id}`),
    touchesCatalog: scope.touchesCatalog,
  };
  return { keyuser, proposal };
}

describe("setMaintainedBy over a proposal's life (ADR-0026)", () => {
  /** Adds a commit of files to the proposal (an upload, the editor). */
  const appendFiles = (
    server: TestServer,
    principal: Principal,
    number: number,
    head: string,
    files: Record<string, string>,
  ) =>
    server.app.proposals.append({
      principal,
      transport: "rest",
      author: AUTHOR,
      number,
      expectedHead: head,
      changes: upserts(files),
      origin: "upload",
    });

  const refresh = async (server: TestServer, principal: Principal, number: number, head: string) =>
    server.app.proposals.refresh({
      principal,
      transport: "rest",
      author: AUTHOR,
      number,
      expectedHead: head,
      expectedTargetHead: (await server.app.models.resolve("main")) ?? "",
    });

  /** The numbers of the proposal list (`GET /api/v1/proposals`) for `query`, read by a viewer. */
  const listed = async (server: TestServer, query: string) => {
    const viewer = await sessionFor(server, [{ role: "viewer" }]);
    const answer = await server.app.inject({
      method: "GET",
      url: `/api/v1/proposals${query}`,
      headers: { cookie: viewer.cookie },
    });
    expect(answer.statusCode, query).toBe(200);
    return ProposalsResponse.parse(answer.json()).proposals.map((entry) => entry.number);
  };

  test("a proposal changing only catalog/masterdata.c4v is listed under Vertrieb", async () => {
    const { server, repository, main } = await startOnBase();
    // What every test seeds is the plan of the operation: one changed file, the same summaries.
    const planned = await server.app.models.applyOperations(new Map(Object.entries(BASE)), [
      vertriebMaintains,
    ]);
    if (!planned.ok) throw new Error("refused");
    expect([[...planned.files], planned.deleted, planned.summaries]).toEqual([
      [[MASTERDATA, KUNDE_MAINTAINED]],
      [],
      STORED_MAINTAINS.summaries,
    ]);
    const { proposal } = await maintainedByProposal(server, main);
    const changed = await repository.changedPaths(main, proposal.head);
    expect(changed.map((entry) => entry.path)).toEqual([MASTERDATA]);
    expect(await loadProposalOperations(server.db, proposal.number)).toEqual([
      { commit: proposal.head, ...STORED_MAINTAINS },
    ]);

    // The stored scope: the department the setMaintainedBy names, next to the catalog flag.
    expect(proposal).toMatchObject({ departments: ["org:vertrieb"], touchesCatalog: true });
    expect(await server.app.proposals.get(proposal.number)).toMatchObject({
      departments: ["org:vertrieb"],
      touchesCatalog: true,
    });
    // The list's department filter (`arrayOverlaps` on `proposals.departments`) finds it there.
    expect(await listed(server, "?department=org:vertrieb")).toEqual([proposal.number]);
    expect(await listed(server, "?department=org:einkauf")).toEqual([]);
  });

  test("its stored department counts in appendOperations' one-department rule", async () => {
    const { server, main } = await startOnBase();
    // A KeyUser of Vertrieb and Einkauf: the catalog-only proposal is Vertrieb's by its operation.
    const { keyuser, proposal } = await maintainedByProposal(server, main, ["vertrieb", "einkauf"]);
    expect(proposal.departments).toEqual(["org:vertrieb"]);
    await expect(
      appendOperations(editDeps(server), {
        principal: keyuser,
        transport: "rest",
        author: AUTHOR,
        number: proposal.number,
        expectedHead: proposal.head,
        operations: [
          { op: "addRole", department: "org:einkauf", name: "Disponent", id: "disponent" },
        ],
      }),
    ).rejects.toMatchObject({ code: "forbidden", details: { reason: "department" } });
    expect((await server.app.proposals.get(proposal.number))?.head).toBe(proposal.head);
  });

  test("commits from files: the department's files are in scope, the catalog file is not", async () => {
    const { server, main } = await startOnBase();
    const { keyuser, proposal } = await maintainedByProposal(server, main);

    // The proposal's own catalog change is in scope by the replay; the new file is the department's.
    await expect(
      server.app.proposals.authorizeAppend({
        principal: keyuser,
        transport: "rest",
        number: proposal.number,
        paths: [VERTRIEB],
      }),
    ).resolves.toEqual({ head: proposal.head, target: "main", mergeBase: expect.any(String) });
    // A commit from files never reaches the catalog file itself.
    const catalog = `${(await server.app.models.readFile(proposal.head, MASTERDATA)) ?? ""}// x
`;
    await expect(
      appendFiles(server, keyuser, proposal.number, proposal.head, { [MASTERDATA]: catalog }),
    ).rejects.toMatchObject({ code: "forbidden", details: { reason: "department" } });
  });

  test("an Expert's setMaintainedBy for Einkauf is stored and joins the scope", async () => {
    const { server, main } = await startOnBase();
    const { proposal } = await maintainedByProposal(server, main);
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const operations = [einkaufMaintains];
    const url = `/api/v1/refs/${encodeURIComponent(proposal.ref)}/edits`;
    const preview = EditPreview.parse(
      (
        await server.app.inject({
          method: "POST",
          url: `${url}/preview`,
          headers: { cookie: expert.cookie },
          payload: { operations },
        })
      ).json(),
    );
    const committed = await server.app.inject({
      method: "POST",
      url,
      headers: { cookie: expert.cookie },
      payload: { operations, expectedHead: preview.baseCommit, planHash: preview.planHash },
    });
    expect(committed.statusCode).toBe(200);
    const head = committed.json().commit as string;
    expect(await server.app.models.readFile(head, MASTERDATA)).toBe(KUNDE_BOTH);
    expect(await loadProposalOperations(server.db, proposal.number)).toMatchObject([
      { commit: proposal.head, operations: [vertriebMaintains] },
      { commit: head, operations },
    ]);
    // The added operation's department joins the stored scope.
    expect(await server.app.proposals.get(proposal.number)).toMatchObject({
      departments: ["org:einkauf", "org:vertrieb"],
      touchesCatalog: true,
    });
    expect(await listed(server, "?department=org:einkauf")).toEqual([proposal.number]);
  });

  test("an Expert's setMaintainedBy for Einkauf puts the author out of scope", async () => {
    const { server, main } = await startOnBase();
    const { keyuser, proposal } = await maintainedByProposal(server, main);
    // The Expert's commit of the test before, seeded: the file, its operations, the row's head.
    const head = await writeCommit(server.repoPath, {
      ref: proposal.ref,
      parent: proposal.head,
      files: { [MASTERDATA]: KUNDE_BOTH },
    });
    await insertProposalOperations(server.db, proposal.number, head, {
      operations: [einkaufMaintains],
      summaries: [
        {
          op: "setMaintainedBy",
          params: { department: "org:einkauf", group: "data:kunde.kontakt", maintains: true },
        },
      ],
      extraPaths: [],
    });
    await updateProposal(server.db, proposal.number, {
      headCommit: head,
      departments: ["einkauf", "vertrieb"],
    });

    const append = (departments: readonly string[]) =>
      server.app.proposals.authorizeAppend({
        principal: principalFromAuth(
          { userId: keyuser.userId, role: "keyuser", departments: [...departments] },
          "rest",
        ),
        transport: "rest",
        number: proposal.number,
        paths: [VERTRIEB],
      });
    // The seed is what the replay gives: had the author both departments, it were in scope.
    await expect(append(["vertrieb", "einkauf"])).resolves.toEqual({
      head,
      target: "main",
      mergeBase: expect.any(String),
    });
    // The replay now names a department outside the Vertrieb KeyUser's scope.
    await expect(append(["vertrieb"])).rejects.toMatchObject({
      code: "forbidden",
      details: { reason: "department" },
    });
  });

  test("a refresh without conflicts replays the operation on the new base", async () => {
    const { server, main } = await startOnBase();
    const { keyuser, proposal } = await maintainedByProposal(server, main);
    const moved = await moveMain(server, main);
    const refreshed = await refresh(server, keyuser, proposal.number, proposal.head);
    expect(refreshed.proposal).toMatchObject({
      base: moved,
      departments: ["org:vertrieb"],
      touchesCatalog: true,
    });
    expect(await server.app.models.readFile(refreshed.commit, MASTERDATA)).toContain(
      "maintainedBy vertrieb",
    );
  });

  test("once an Expert changed more in the catalog file, the author can no longer refresh", async () => {
    const { server, main } = await startOnBase();
    const { keyuser, proposal } = await maintainedByProposal(server, main);
    const more = (await server.app.models.readFile(proposal.head, MASTERDATA))?.replace(
      '"Kundenstamm" {\n',
      '"Kundenstamm" {\n  description "Alle Kunden"\n',
    );
    const expert = await userWith(server, [{ role: "expert" }]);
    const changed = await appendFiles(
      server,
      principalFromAuth({ userId: expert, role: "expert", departments: [] }, "rest"),
      proposal.number,
      proposal.head,
      { [MASTERDATA]: more ?? "" },
    );
    await moveMain(server, main);
    await expect(refresh(server, keyuser, proposal.number, changed.head)).rejects.toMatchObject({
      code: "forbidden",
      details: { reason: "department" },
    });
    expect((await server.app.proposals.get(proposal.number))?.status).toBe("open");
  });
});

// Git pushes stay path-limited (ADR-0026 "What stays path-limited"): the push
// rules authorize `changedEntries(mergeBase(target, tip), tip)` with no replay of the stored
// `setMaintainedBy` operations, so a KeyUser cannot push to a proposal that holds such a change,
// even with a commit that touches only their department's files; they add to it through the
// forms. (KeyUser tokens do not reach receive-pack at all, ADR-0024: test/git-push.test.ts; this
// pins the push rules on their own.)
describe("git pushes to a setMaintainedBy proposal stay path-limited (ADR-0026)", () => {
  test("a KeyUser's push is refused even when it touches only their department; an Expert's is accepted", async () => {
    const { server, repository, main } = await startOnBase();
    const { keyuser, proposal } = await maintainedByProposal(server, main);
    // The pushed commit: on the proposal's head, the Vertrieb file alone (on no ref, as a push's
    // objects before its ref update).
    const pushed = await writeCommit(server.repoPath, {
      ref: null,
      parent: proposal.head,
      files: { [VERTRIEB]: 'department vertrieb "Vertrieb" {\n  uses erp\n  // neu\n}\n' },
      author: AUTHOR,
      message: "Vertrieb",
    });
    expect(await repository.changedEntries(proposal.head, pushed)).toMatchObject([
      { path: VERTRIEB },
    ]);
    const update = { ref: `refs/heads/${proposal.ref}`, old: proposal.head, new: pushed };
    const judge = (principal: Principal) =>
      judgePush([update], {
        reader: repository,
        principal,
        limits: { maxBytes: 1_000_000, maxFiles: 100 },
        compileOverlay: (base, changes) => server.app.models.compileOverlay(base, changes),
        proposals: server.app.proposals,
      });

    // The author over git: the proposal's change since the merge base holds the catalog file.
    const overGit = principalFromAuth(
      { userId: keyuser.userId, role: "keyuser", departments: ["vertrieb"] },
      "git",
    );
    await expect(judge(overGit)).resolves.toEqual({
      accepted: false,
      refusals: [{ ref: update.ref, rule: "forbidden", reason: "department" }],
    });
    // The same commit through the app is in scope: the replay covers the catalog file there.
    await expect(
      server.app.proposals.authorizeAppend({
        principal: keyuser,
        transport: "rest",
        number: proposal.number,
        paths: [VERTRIEB],
      }),
    ).resolves.toEqual({ head: proposal.head, target: "main", mergeBase: expect.any(String) });

    // An Expert needs no exception: the same push adds the commit.
    const expert = await userWith(server, [{ role: "expert" }]);
    const verdict = await judge(
      principalFromAuth({ userId: expert, role: "expert", departments: [] }, "git"),
    );
    expect(verdict).toMatchObject({
      accepted: true,
      updates: [
        {
          kind: "proposal",
          branch: proposal.ref,
          paths: [VERTRIEB],
          plan: { kind: "commit", number: proposal.number, paths: [MASTERDATA, VERTRIEB] },
        },
      ],
    });
  });

  test("a recorded push keeps the departments the stored setMaintainedBy names", async () => {
    const { server, main } = await startOnBase();
    const { proposal } = await maintainedByProposal(server, main);
    const expert = await userWith(server, [{ role: "expert" }]);
    // A push whose change since the merge base is the catalog file alone (post-receive's plan).
    await server.app.proposals.recordPush({
      principal: principalFromAuth({ userId: expert, role: "expert", departments: [] }, "git"),
      transport: "git",
      plan: {
        kind: "commit",
        number: proposal.number,
        branch: proposal.ref,
        target: "main",
        base: main,
        head: proposal.head,
        old: proposal.head,
        paths: [MASTERDATA],
        title: "",
        description: "",
      },
    });
    expect(await server.app.proposals.get(proposal.number)).toMatchObject({
      departments: ["org:vertrieb"],
      touchesCatalog: true,
    });
  });
});
