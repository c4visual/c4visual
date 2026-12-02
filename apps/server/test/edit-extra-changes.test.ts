import {
  CommitEditsResponse,
  EditPreview,
  EditsChangedDetails,
  type FileChanges,
  ProposalSummary,
} from "@c4visual/api-contract";
import type { EditOperation } from "@c4visual/model";
import type { FastifyInstance } from "fastify";
import { describe, expect, test, vi } from "vitest";
import { principalFromAuth } from "../src/auth/permissions.ts";
import { loadProposalOperations, type StoredOperations } from "../src/proposals/store.ts";
import { commitEdits } from "../src/write/edits.ts";
import { proposalCommit, refsOf, seedProposals, useSeededRepository } from "./git-seed.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// Generated files with the operations on every channel that takes operations (ADR-0021,
// ADR-0022): "Neuer Prozess" with "Diagramm zeichnen" sends `addProcess` with `bpmn` and the
// template `.bpmn` as `extraChanges`. `previewEdits` and `commitEdits` plan them with the
// operations, so the `planHash` covers them; `commitToProposal` from operations and `commitEdits`
// on a proposal ref store their paths as `extraPaths`; every path they name goes through
// `authorizeChange`, also one the plan leaves as it is.
//
// One repository is seeded per file: `main` with BASE, `scenario/x` (a root commit of its
// own) and the Vertrieb KeyUser's operation proposal #1 of `addRechner` on its branch.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";
const BPMN_FILE = "departments/vertrieb/processes/x.bpmn";
const EINKAUF_TEXT = 'department einkauf "Einkauf" {\n  role einkaeufer "Einkäufer/in"\n}\n';

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
  [VERTRIEB]: `department vertrieb "Vertrieb" {
  role innendienst "Innendienst" {
    uses erp
  }
}
`,
  [EINKAUF]: EINKAUF_TEXT,
};

/** The template of "Diagramm zeichnen", here with the step the process names. */
function bpmn(name: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="defs" targetNamespace="https://example.invalid/bpmn">
  <bpmn:process id="x" isExecutable="false">
    <bpmn:task id="reklamation_erfassen" name="${name}" />
  </bpmn:process>
</bpmn:definitions>
`;
}

const BPMN = bpmn("Reklamation erfassen");

/** "Neuer Prozess" with "Diagramm zeichnen": the new process, drawn in `x.bpmn`. */
const addReklamation: EditOperation = {
  op: "addProcess",
  department: "org:vertrieb",
  name: "Reklamation",
  id: "x",
  bpmn: BPMN_FILE,
  steps: [{ name: "Reklamation erfassen", system: "element:erp" }],
};

const TEMPLATE: FileChanges = { upsert: [{ path: BPMN_FILE, content: BPMN }], delete: [] };

const addRechner: EditOperation = {
  op: "addLocalSystem",
  department: "org:vertrieb",
  name: "Angebotsrechner",
  id: "angebotsrechner",
  category: "spreadsheet",
  usedBy: ["role:vertrieb.innendienst"],
};

/** The plan of `addRechner` on BASE: proposal #1's one changed file. */
const VERTRIEB_RECHNER = `department vertrieb "Vertrieb" {
  role innendienst "Innendienst" {
    uses erp, angebotsrechner
  }

  local system angebotsrechner "Angebotsrechner" {
    category spreadsheet
  }
}
`;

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

const TITLE = "Angebotsrechner";
const PROPOSAL_FILES = { [VERTRIEB]: VERTRIEB_RECHNER };

/** `main` (`commits[0]`), `scenario/x` (`commits[1]`), #1's head on its branch (`commits[2]`). */
const seeded = useSeededRepository(
  [
    { ref: "main", parent: null, files: BASE },
    {
      ref: "scenario/x",
      parent: null,
      files: { ...BASE, "catalog/scenario.c4v": "// scenario/x only\n" },
    },
    proposalCommit({ number: 1, parent: 0, files: PROPOSAL_FILES, title: TITLE }),
  ],
  { answerRepeats: true },
);

interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown> & { code?: string; details?: Record<string, unknown> };
}

async function post(
  app: FastifyInstance,
  cookie: string,
  url: string,
  payload: Record<string, unknown>,
): Promise<Answer> {
  const response = await app.inject({ method: "POST", url, headers: { cookie }, payload });
  return { status: response.statusCode, body: response.json() };
}

function previewOf(
  app: FastifyInstance,
  cookie: string,
  ref: string,
  operations: readonly EditOperation[],
  extraChanges?: FileChanges,
): Promise<Answer> {
  return post(app, cookie, `/api/v1/refs/${encodeURIComponent(ref)}/edits/preview`, {
    operations,
    ...(extraChanges === undefined ? {} : { extraChanges }),
  });
}

function commitOf(
  app: FastifyInstance,
  cookie: string,
  ref: string,
  body: {
    readonly operations: readonly EditOperation[];
    readonly extraChanges?: FileChanges;
    readonly preview: { readonly baseCommit: string; readonly planHash: string };
  },
): Promise<Answer> {
  return post(app, cookie, `/api/v1/refs/${encodeURIComponent(ref)}/edits`, {
    operations: body.operations,
    ...(body.extraChanges === undefined ? {} : { extraChanges: body.extraChanges }),
    expectedHead: body.preview.baseCommit,
    planHash: body.preview.planHash,
  });
}

function appendOf(
  app: FastifyInstance,
  cookie: string,
  number: number,
  body: {
    readonly expectedHead: string;
    readonly operations: readonly EditOperation[];
    readonly extraChanges?: FileChanges;
  },
): Promise<Answer> {
  return post(app, cookie, `/api/v1/proposals/${number}/commits`, {
    source: "operations",
    ...body,
  });
}

/** A server on a copy of the seeded repository, with proposal #1 of its Vertrieb KeyUser. */
async function setup() {
  const { commits, copy } = seeded();
  const [main, scenario, head] = commits as [string, string, string];
  const { repoPath, workspace } = await copy();
  const server = await startServer({ config: { repoPath }, deps: { workspace } });
  // Ready first (sessionFor): the startup reconcile would repair rows seeded before it.
  const author = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
  await seedProposals(server, [
    {
      number: 1,
      head,
      base: main,
      files: PROPOSAL_FILES,
      title: TITLE,
      createdBy: author.userId,
      operations: STORED_RECHNER,
    },
  ]);
  return {
    server,
    workspace,
    author,
    main,
    scenario,
    proposal: { number: 1, ref: "proposal/1", head },
  };
}

async function branchHead(server: TestServer, ref: string) {
  return (await refsOf(server.repoPath)).get(`refs/heads/${ref}`);
}

describe("commitEdits with extraChanges", () => {
  test("the preview's planHash covers the template; the Expert commits both files on main and a scenario", async () => {
    const { server, workspace, main, scenario } = await setup();
    const expert = await sessionFor(server, [{ role: "expert" }]);

    const answer = await previewOf(server.app, expert.cookie, "main", [addReklamation], TEMPLATE);
    expect(answer.status).toBe(200);
    const preview = EditPreview.parse(answer.body);
    expect([preview.baseCommit, preview.canSubmit, preview.files]).toEqual([
      main,
      true,
      [
        { path: BPMN_FILE, change: "added" },
        { path: VERTRIEB, change: "modified" },
      ],
    ]);
    // Another template is another plan.
    const other = { upsert: [{ path: BPMN_FILE, content: bpmn("Erfassen") }], delete: [] };
    const otherPreview = EditPreview.parse(
      (await previewOf(server.app, expert.cookie, "main", [addReklamation], other)).body,
    );
    expect(otherPreview.planHash).not.toBe(preview.planHash);

    // Committing other files than the previewed ones is the new preview to confirm.
    const changed = await commitOf(server.app, expert.cookie, "main", {
      operations: [addReklamation],
      extraChanges: other,
      preview,
    });
    expect([changed.status, changed.body.code]).toEqual([409, "ref_changed"]);
    expect(EditsChangedDetails.parse(changed.body.details).preview.planHash).toBe(
      otherPreview.planHash,
    );
    expect(await branchHead(server, "main")).toBe(main);

    const committed = await commitOf(server.app, expert.cookie, "main", {
      operations: [addReklamation],
      extraChanges: TEMPLATE,
      preview,
    });
    expect(committed.status).toBe(200);
    const result = CommitEditsResponse.parse(committed.body);
    expect([result.ref, result.parent]).toEqual(["main", main]);
    expect((await workspace.changedPaths(main, result.commit)).map((entry) => entry.path)).toEqual([
      BPMN_FILE,
      VERTRIEB,
    ]);
    expect(await server.app.models.readFile(result.commit, BPMN_FILE)).toBe(BPMN);
    expect(await server.app.models.readFile(result.commit, VERTRIEB)).toContain(
      'bpmn "processes/x.bpmn"',
    );

    // On a scenario the same.
    const onScenario = EditPreview.parse(
      (await previewOf(server.app, expert.cookie, "scenario/x", [addReklamation], TEMPLATE)).body,
    );
    expect(onScenario.baseCommit).toBe(scenario);
    const scenarioCommit = await commitOf(server.app, expert.cookie, "scenario/x", {
      operations: [addReklamation],
      extraChanges: TEMPLATE,
      preview: onScenario,
    });
    expect(scenarioCommit.status).toBe(200);
    const scenarioHead = CommitEditsResponse.parse(scenarioCommit.body).commit;
    expect(
      (await workspace.changedPaths(scenario, scenarioHead)).map((entry) => entry.path),
    ).toEqual([BPMN_FILE, VERTRIEB]);
  });

  test("on a proposal ref the commit is appended with the template's path as extraPaths", async () => {
    const { server, workspace, proposal } = await setup();
    const expert = await sessionFor(server, [{ role: "expert" }]);

    const preview = EditPreview.parse(
      (await previewOf(server.app, expert.cookie, proposal.ref, [addReklamation], TEMPLATE)).body,
    );
    expect(preview.baseCommit).toBe(proposal.head);
    const answer = await commitOf(server.app, expert.cookie, proposal.ref, {
      operations: [addReklamation],
      extraChanges: TEMPLATE,
      preview,
    });
    expect(answer.status).toBe(200);
    const { commit } = CommitEditsResponse.parse(answer.body);
    expect(await branchHead(server, proposal.ref)).toBe(commit);
    expect(
      (await workspace.changedPaths(proposal.head, commit)).map((entry) => entry.path),
    ).toEqual([BPMN_FILE, VERTRIEB]);
    expect(await loadProposalOperations(server.db, proposal.number)).toMatchObject([
      { commit: proposal.head, extraPaths: [] },
      { commit, operations: [addReklamation], extraPaths: [BPMN_FILE] },
    ]);
  });

  test("every extraChanges path is authorized, also one the plan leaves as it is", async () => {
    const { server, author, main, proposal } = await setup();
    const unchanged: FileChanges = {
      upsert: [
        { path: BPMN_FILE, content: BPMN },
        { path: EINKAUF, content: EINKAUF_TEXT },
      ],
      delete: [],
    };

    // A Vertrieb KeyUser's preview: a template in Einkauf, and Einkauf's file as it is.
    for (const extra of [
      { upsert: [{ path: "departments/einkauf/x.bpmn", content: BPMN }], delete: [] },
      unchanged,
    ]) {
      const refused = await previewOf(server.app, author.cookie, "main", [addReklamation], extra);
      expect([refused.status, refused.body.code, refused.body.details?.reason]).toEqual([
        403,
        "forbidden",
        "department",
      ]);
    }
    // Without it the KeyUser may preview the plan.
    expect(
      (await previewOf(server.app, author.cookie, "main", [addReklamation], TEMPLATE)).status,
    ).toBe(200);

    // `commitEdits` on the author's proposal ref (the route is the Experts', the function takes
    // any principal): the append asks about the stored extraPaths.
    const deps = {
      models: server.app.models,
      proposals: server.app.proposals,
      limits: { maxBytes: 1_000_000, maxFiles: 100 },
    };
    const planned = await server.app.models.applyOperations(
      await server.app.models.readFiles(proposal.head),
      [addReklamation],
      { extraChanges: unchanged },
    );
    if (!planned.ok) throw new Error("refused");
    await expect(
      commitEdits(deps, {
        principal: principalFromAuth(
          { userId: author.userId, role: "keyuser", departments: ["vertrieb"] },
          "rest",
        ),
        transport: "rest",
        ref: proposal.ref,
        operations: [addReklamation],
        extraChanges: unchanged,
        expectedHead: proposal.head,
        planHash: planned.planHash,
        author: { name: "Vera Vertrieb", email: "vera@example.invalid" },
      }),
    ).rejects.toMatchObject({ code: "forbidden", details: { reason: "department" } });
    expect(await branchHead(server, proposal.ref)).toBe(proposal.head);
    expect(await branchHead(server, "main")).toBe(main);
  });

  test("an unusable extraChanges set is invalid_changes, before or with the plan", async () => {
    const { server } = await setup();
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const plans = vi.spyOn(server.app.models, "applyOperations");

    const both = await previewOf(server.app, expert.cookie, "main", [addReklamation], {
      upsert: [{ path: BPMN_FILE, content: BPMN }],
      delete: [BPMN_FILE],
    });
    expect([both.status, both.body.code]).toEqual([422, "invalid_changes"]);
    expect(plans).not.toHaveBeenCalled();

    // A file an operation plans is not also an extra change.
    const twice = await previewOf(server.app, expert.cookie, "main", [addReklamation], {
      upsert: [
        { path: BPMN_FILE, content: BPMN },
        { path: VERTRIEB, content: BASE[VERTRIEB] as string },
      ],
      delete: [],
    });
    expect([twice.status, twice.body.code, twice.body.details]).toEqual([
      422,
      "invalid_changes",
      { reason: "duplicate-path", path: VERTRIEB },
    ]);
  });
});

describe("commitToProposal from operations with extraChanges", () => {
  test("the author adds the new process with its template: one commit, extraPaths stored", async () => {
    const { server, workspace, author, proposal } = await setup();

    const answer = await appendOf(server.app, author.cookie, proposal.number, {
      expectedHead: proposal.head,
      operations: [addReklamation],
      extraChanges: TEMPLATE,
    });
    expect(answer.status).toBe(200);
    const appended = ProposalSummary.parse(answer.body);
    expect(appended).toMatchObject({ departments: ["org:vertrieb"], touchesCatalog: false });
    expect(
      (await workspace.changedPaths(proposal.head, appended.head)).map((entry) => entry.path),
    ).toEqual([BPMN_FILE, VERTRIEB]);
    expect(await server.app.models.readFile(appended.head, BPMN_FILE)).toBe(BPMN);
    expect(await loadProposalOperations(server.db, proposal.number)).toMatchObject([
      { commit: proposal.head, extraPaths: [] },
      { commit: appended.head, operations: [addReklamation], extraPaths: [BPMN_FILE] },
    ]);
  });

  test("a template outside the department, or a file left as it is there, adds nothing", async () => {
    const { server, author, proposal } = await setup();
    const plans = vi.spyOn(server.app.models, "applyOperations");

    for (const extraChanges of [
      { upsert: [{ path: "departments/einkauf/x.bpmn", content: BPMN }], delete: [] },
      {
        upsert: [
          { path: BPMN_FILE, content: BPMN },
          { path: EINKAUF, content: EINKAUF_TEXT },
        ],
        delete: [],
      },
    ]) {
      const refused = await appendOf(server.app, author.cookie, proposal.number, {
        expectedHead: proposal.head,
        operations: [addReklamation],
        extraChanges,
      });
      expect([refused.status, refused.body.code, refused.body.details?.reason]).toEqual([
        403,
        "forbidden",
        "department",
      ]);
    }
    // Refused with the rights of the append, before anything is planned.
    expect(plans).not.toHaveBeenCalled();
    expect(await branchHead(server, proposal.ref)).toBe(proposal.head);
  });
});
