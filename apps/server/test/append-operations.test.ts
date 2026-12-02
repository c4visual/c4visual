import { execFileSync } from "node:child_process";
import { ProposalSummary } from "@c4visual/api-contract";
import type { EditOperation } from "@c4visual/model";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { describe, expect, test, vi } from "vitest";
import type { Role } from "../src/auth/roles.ts";
import { proposalEvents, proposals } from "../src/db/schema.ts";
import { archiveRefOf } from "../src/proposals/proposal-service.ts";
import { loadProposalOperations, type StoredOperations } from "../src/proposals/store.ts";
import { proposalCommit, refsOf, seedProposals, useSeededRepository } from "./git-seed.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// Commits from edit operations to an open proposal (ADR-0022, ADR-0023): `commitToProposal`
// with `source: "operations"` plans the operations on the proposal head the client previewed,
// keeps a KeyUser's proposal to one department and adds one commit through
// `ProposalService.append`, with the operations stored and the ADR-0026 exception for
// `setMaintainedBy`. The author's "Vorschlag ändern" in Key-User mode ends here.
//
// One repository is seeded per file: `main` with BASE, the KeyUser's operation proposal #1
// of `addRechner` on its branch, and #2, the same proposal withdrawn, on its archive ref. Each test
// copies it (no git process) and writes the rows as the create and the withdrawal leave them
// (`seedProposals` with `head`, no git process either), where each test committed `main`, created
// the proposal through the service (about twenty git processes and two compiles) and withdrew it
// again. The first test checks the seed against the plan of `addRechner`; the create from
// operations itself is pinned by test/edits.test.ts and test/propose-operations.test.ts.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

// Appends plan and compile: the first app and the compile worker start in `beforeAll`.
const startServer = useTestServer({ warm: true, compiles: true });

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const MASTERDATA = "catalog/masterdata.c4v";

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
  [MASTERDATA]: `masterData kunde "Kundenstamm" {
  group kontakt "Kontaktdaten" {
    leading erp
  }
}
`,
  [VERTRIEB]: `department vertrieb "Vertrieb" {
  role innendienst "Innendienst" {
    uses erp
  }
}
`,
  "departments/einkauf/einkauf.c4v":
    'department einkauf "Einkauf" {\n  role einkaeufer "Einkäufer/in"\n}\n',
};

const addRechner: EditOperation = {
  op: "addLocalSystem",
  department: "org:vertrieb",
  name: "Angebotsrechner",
  id: "angebotsrechner",
  category: "spreadsheet",
  usedBy: ["role:vertrieb.innendienst"],
};

/** The plan of `addRechner` on BASE: its one changed file (checked by the first test). */
const VERTRIEB_RECHNER = `department vertrieb "Vertrieb" {
  role innendienst "Innendienst" {
    uses erp, angebotsrechner
  }

  local system angebotsrechner "Angebotsrechner" {
    category spreadsheet
  }
}
`;

/** What the create from operations stores of `addRechner` (its summaries checked by the first test). */
const STORED_RECHNER: StoredOperations = {
  operations: [addRechner],
  summaries: [
    {
      op: "addLocalSystem",
      params: {
        category: "spreadsheet",
        department: "org:vertrieb",
        id: "angebotsrechner",
        name: "Angebotsrechner",
        usedBy: ["role:vertrieb.innendienst"],
      },
    },
  ],
  extraPaths: [],
};

const describeInnendienst: EditOperation = {
  op: "setDescription",
  element: "role:vertrieb.innendienst",
  description: "Erstellt Angebote",
};

const TITLE = "Angebotsrechner";
const PROPOSAL_FILES = { [VERTRIEB]: VERTRIEB_RECHNER };

/** `main` (`commits[0]`), #1's head on its branch (`commits[1]`), #2's on its archive ref. */
const seeded = useSeededRepository(
  [
    { ref: "main", parent: null, files: BASE },
    proposalCommit({ number: 1, parent: 0, files: PROPOSAL_FILES, title: TITLE }),
    {
      ...proposalCommit({ number: 2, parent: 0, files: PROPOSAL_FILES, title: TITLE }),
      ref: archiveRefOf(2),
    },
  ],
  { answerRepeats: true },
);

interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown> & { code?: string; details?: Record<string, unknown> };
}

async function call(
  app: FastifyInstance,
  cookie: string,
  url: string,
  payload: Record<string, unknown>,
): Promise<Answer> {
  const response = await app.inject({ method: "POST", url, headers: { cookie }, payload });
  return { status: response.statusCode, body: response.json() };
}

function append(
  app: FastifyInstance,
  cookie: string,
  number: number,
  body: { readonly expectedHead: string; readonly operations: readonly EditOperation[] },
): Promise<Answer> {
  return call(app, cookie, `/api/v1/proposals/${number}/commits`, {
    source: "operations",
    ...body,
  });
}

type Grants = ReadonlyArray<{ role: Role; department?: string }>;

/**
 * A server on a copy of the seeded repository, with the author (a session with `grants`) of the
 * operation proposal #1 of `addRechner` on `main`, as the create from operations leaves it, and of
 * #2, the same proposal as its withdrawal leaves it.
 */
async function onProposal(grants: Grants = [{ role: "keyuser", department: "vertrieb" }]) {
  const { commits, copy } = seeded();
  const [main, head, withdrawn] = commits as [string, string, string];
  const { repoPath, workspace } = await copy();
  const server = await startServer({ config: { repoPath }, deps: { workspace } });
  // Ready first (sessionFor): the startup reconcile would repair rows seeded before it.
  const author = await sessionFor(server, grants);
  const proposal = {
    base: main,
    files: PROPOSAL_FILES,
    title: TITLE,
    createdBy: author.userId,
    operations: STORED_RECHNER,
  };
  await seedProposals(server, [
    { ...proposal, number: 1, head },
    { ...proposal, number: 2, head: withdrawn, closed: { status: "withdrawn" } },
  ]);
  return {
    server,
    workspace,
    author,
    main,
    proposal: { number: 1, ref: "proposal/1", head },
    withdrawn: { number: 2, head: withdrawn },
  };
}

/** The proposal row's review state (no git process, where `ProposalService.get` reads git). */
async function reviewState(server: TestServer, number: number) {
  const [row] = await server.db
    .select({ reviewState: proposals.reviewState })
    .from(proposals)
    .where(eq(proposals.number, number));
  return row?.reviewState ?? undefined;
}

/** The branch's head, with one `for-each-ref` where `resolve` runs two git processes. */
async function branchHead(server: TestServer, ref: string) {
  return (await refsOf(server.repoPath)).get(`refs/heads/${ref}`);
}

describe("commitToProposal from operations", () => {
  test("every test's proposal is the plan of addRechner on main, stored as the create stores it", async () => {
    const { server, workspace, main, proposal } = await onProposal();
    const planned = await server.app.models.applyOperations(new Map(Object.entries(BASE)), [
      addRechner,
    ]);
    if (!planned.ok) throw new Error("refused");
    expect([[...planned.files], planned.deleted, planned.summaries]).toEqual([
      [[VERTRIEB, VERTRIEB_RECHNER]],
      [],
      STORED_RECHNER.summaries,
    ]);
    const changed = await workspace.changedPaths(main, proposal.head);
    expect(changed.map((entry) => entry.path)).toEqual([VERTRIEB]);
    expect(await loadProposalOperations(server.db, proposal.number)).toEqual([
      { commit: proposal.head, ...STORED_RECHNER },
    ]);
  });

  test("the author's form change after a Rückfrage: one commit, operations stored, Rückfrage ended", async () => {
    const { server, workspace, author, main, proposal } = await onProposal();
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const rueckfrage = await call(
      server.app,
      expert.cookie,
      `/api/v1/proposals/${proposal.number}/comments`,
      { body: "Wer nutzt den Rechner?", requestsChanges: true },
    );
    expect(rueckfrage.status).toBe(201);
    expect(await reviewState(server, proposal.number)).toBe("changes_requested");

    const answer = await append(server.app, author.cookie, proposal.number, {
      expectedHead: proposal.head,
      operations: [describeInnendienst],
    });
    expect(answer.status).toBe(200);
    const appended = ProposalSummary.parse(answer.body);
    expect(appended).toMatchObject({
      number: proposal.number,
      departments: ["org:vertrieb"],
      touchesCatalog: false,
    });
    expect(appended.head).not.toBe(proposal.head);
    const refs = await refsOf(server.repoPath);
    expect([refs.get(`refs/heads/${proposal.ref}`), refs.get("refs/heads/main")]).toEqual([
      appended.head,
      main,
    ]);

    const commit = await workspace.readCommit(appended.head);
    expect(commit?.parents).toEqual([proposal.head]);
    expect(
      (await workspace.changedPaths(proposal.head, appended.head)).map((entry) => entry.path),
    ).toEqual([VERTRIEB]);
    expect(commit?.message.split("\n").slice(0, 3)).toEqual([
      `Form edit to ${proposal.ref}: setDescription`,
      "",
      "setDescription description=Erstellt Angebote element=role:vertrieb.innendienst",
    ]);
    const trailers = execFileSync("git", ["interpret-trailers", "--parse"], {
      input: commit?.message ?? "",
    }).toString();
    expect(trailers).toBe("C4visual-Origin: form\n");
    expect(await server.app.models.readFile(appended.head, VERTRIEB)).toContain(
      "Erstellt Angebote",
    );
    expect(
      (await loadProposalOperations(server.db, proposal.number)).map((entry) => ({
        commit: entry.commit,
        ops: entry.operations.map((operation) => operation.op),
      })),
    ).toEqual([
      { commit: proposal.head, ops: ["addLocalSystem"] },
      { commit: appended.head, ops: ["setDescription"] },
    ]);
    // The author's commit ends the Rückfrage (ADR-0023).
    expect(await reviewState(server, proposal.number)).toBeUndefined();
  });

  test("a stale head and a closed proposal are refused before anything is planned", async () => {
    const { server, author, main, proposal, withdrawn } = await onProposal();
    const plans = vi.spyOn(server.app.models, "applyOperations");

    const stale = await append(server.app, author.cookie, proposal.number, {
      expectedHead: main,
      operations: [describeInnendienst],
    });
    expect([stale.status, stale.body.code]).toEqual([409, "proposal_changed"]);

    const closed = await append(server.app, author.cookie, withdrawn.number, {
      expectedHead: withdrawn.head,
      operations: [describeInnendienst],
    });
    expect([closed.status, closed.body.code]).toEqual([409, "proposal_not_open"]);
    expect(plans).not.toHaveBeenCalled();
  });

  test("a Key-User who is not the author is refused before the plan runs", async () => {
    const { server, proposal } = await onProposal();
    const colleague = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
    const plans = vi.spyOn(server.app.models, "applyOperations");
    const reads = vi.spyOn(server.app.models, "readCompiled");

    const foreign = await append(server.app, colleague.cookie, proposal.number, {
      expectedHead: proposal.head,
      operations: [describeInnendienst],
    });
    expect([foreign.status, foreign.body.code, foreign.body.details?.reason]).toEqual([
      403,
      "forbidden",
      "role",
    ]);
    expect(plans).not.toHaveBeenCalled();
    expect(reads).not.toHaveBeenCalled();
    expect(await branchHead(server, proposal.ref)).toBe(proposal.head);
  });

  test("someone else's proposal, a second department and a refused plan add nothing", async () => {
    const { server, author, proposal } = await onProposal([
      { role: "keyuser", department: "vertrieb" },
      { role: "keyuser", department: "einkauf" },
    ]);
    const colleague = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
    const { number, head } = proposal;

    const foreign = await append(server.app, colleague.cookie, number, {
      expectedHead: head,
      operations: [describeInnendienst],
    });
    expect([foreign.status, foreign.body.code, foreign.body.details?.reason]).toEqual([
      403,
      "forbidden",
      "role",
    ]);

    // Einkauf is in the author's scope, but the Vertrieb proposal stays one department.
    const einkauf = await append(server.app, author.cookie, number, {
      expectedHead: head,
      operations: [
        { op: "setDescription", element: "role:einkauf.einkaeufer", description: "Kauft ein" },
      ],
    });
    expect([einkauf.status, einkauf.body.code, einkauf.body.details?.reason]).toEqual([
      403,
      "forbidden",
      "department",
    ]);

    const missing = await append(server.app, author.cookie, number, {
      expectedHead: head,
      operations: [
        { op: "setDescription", element: "role:vertrieb.disponent", description: "Plant" },
      ],
    });
    expect([missing.status, missing.body.code]).toEqual([422, "invalid_edit"]);
    expect(await branchHead(server, proposal.ref)).toBe(head);
  });

  test("a KeyUser adds setMaintainedBy to the catalog through operations (ADR-0026)", async () => {
    const { server, author, proposal } = await onProposal();

    const answer = await append(server.app, author.cookie, proposal.number, {
      expectedHead: proposal.head,
      operations: [
        {
          op: "setMaintainedBy",
          group: "data:kunde.kontakt",
          department: "org:vertrieb",
          maintains: true,
        },
      ],
    });
    expect(answer.status).toBe(200);
    const appended = ProposalSummary.parse(answer.body);
    expect(appended).toMatchObject({ departments: ["org:vertrieb"], touchesCatalog: true });
    expect(await server.app.models.readFile(appended.head, MASTERDATA)).toContain("vertrieb");
  });

  test("a KeyUser's setMaintainedBy append whose records fail is finished by the next read: actor, operations, Rückfrage ended, and the KeyUser goes on", async () => {
    const { server, author, proposal } = await onProposal();
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const rueckfrage = await call(
      server.app,
      expert.cookie,
      `/api/v1/proposals/${proposal.number}/comments`,
      { body: "Wer pflegt die Kontaktdaten?", requestsChanges: true },
    );
    expect(rueckfrage.status).toBe(201);
    // The database refuses the append's event: its transaction fails after the branch moved.
    await server.db.execute(
      sql.raw(`create or replace function c4v_test_refuse_event() returns trigger
        language plpgsql as $$ begin
          if new.type = 'committed' then raise exception 'event refused'; end if;
          return new;
        end $$`),
    );
    await server.db.execute(
      sql.raw(`create trigger c4v_test_refuse_event before insert on proposal_events
        for each row execute function c4v_test_refuse_event()`),
    );
    try {
      const failed = await append(server.app, author.cookie, proposal.number, {
        expectedHead: proposal.head,
        operations: [
          {
            op: "setMaintainedBy",
            group: "data:kunde.kontakt",
            department: "org:vertrieb",
            maintains: true,
          },
        ],
      });
      expect(failed.status).toBe(500);
    } finally {
      await server.db.execute(
        sql.raw("drop trigger if exists c4v_test_refuse_event on proposal_events"),
      );
    }
    const moved = (await branchHead(server, proposal.ref)) as string;
    expect(moved).not.toBe(proposal.head);
    expect(await reviewState(server, proposal.number)).toBe("changes_requested");

    // An Expert's read of the proposal finishes the write from its intent.
    const read = await server.app.inject({
      method: "GET",
      url: `/api/v1/proposals/${proposal.number}`,
      headers: { cookie: expert.cookie },
    });
    expect(read.statusCode, read.body).toBe(200);
    expect(await reviewState(server, proposal.number)).toBeUndefined();
    const events = await server.db
      .select({ type: proposalEvents.type, actor: proposalEvents.actor, data: proposalEvents.data })
      .from(proposalEvents)
      .where(eq(proposalEvents.number, proposal.number))
      .orderBy(proposalEvents.id);
    expect(events.filter((event) => event.type === "committed")).toEqual([
      { type: "committed", actor: author.userId, data: { commit: moved, origin: "form" } },
    ]);
    expect(
      (await loadProposalOperations(server.db, proposal.number)).map((entry) => [
        entry.commit,
        entry.operations.map((operation) => operation.op),
      ]),
    ).toEqual([
      [proposal.head, ["addLocalSystem"]],
      [moved, ["setMaintainedBy"]],
    ]);

    // The KeyUser goes on: the replay of the stored setMaintainedBy covers the catalog change.
    const next = await append(server.app, author.cookie, proposal.number, {
      expectedHead: moved,
      operations: [describeInnendienst],
    });
    expect(next.status, JSON.stringify(next.body)).toBe(200);
  });
});
