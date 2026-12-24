import { execFileSync } from "node:child_process";
import { CompileErrorsDetails, type FileChanges, ProposalSummary } from "@c4visual/api-contract";
import { applyOperations } from "@c4visual/engine";
import type { EditOperation } from "@c4visual/model";
import type { GitWorkspace } from "@c4visual/workspace";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { describe, expect, test } from "vitest";
import { type Grant, principalFromAuth } from "../src/auth/permissions.ts";
import { proposalEvents } from "../src/db/schema.ts";
import type { ApplyOperationsFunction } from "../src/model/model-service.ts";
import { loadProposalOperations } from "../src/proposals/store.ts";
import { proposeOperations } from "../src/write/edits.ts";
import { useSeededRepository, writeCommit, writeCommits } from "./git-seed.ts";
import {
  sessionFor,
  type TestServer,
  type TestServerOptions,
  userWith,
  useTestServer,
} from "./helpers.ts";
import { filesBody, UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// Proposals from edit operations (ADR-0022 "An operation proposal"): `createProposal` with
// `source: "operations"` re-plans the operations on the target's current head, authorizes every
// planned and every `extraChanges` path, keeps a KeyUser's proposal to one department, gates it
// and creates it through `ProposalService` with the operations stored next to the branch.

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";
const BPMN_FILE = "departments/vertrieb/processes/x.bpmn";

const VERTRIEB_TEXT = `department vertrieb "Vertrieb" {
  role innendienst "Innendienst" {
    uses erp
  }
}
`;

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
  [VERTRIEB]: VERTRIEB_TEXT,
  [EINKAUF]: 'department einkauf "Einkauf" {\n  role einkaeufer "Einkäufer/in"\n}\n',
};

const BPMN = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="defs" targetNamespace="https://example.invalid/bpmn">
  <bpmn:process id="x" isExecutable="false">
    <bpmn:task id="reklamation_erfassen" name="Reklamation erfassen" />
  </bpmn:process>
</bpmn:definitions>
`;

/** The Vertrieb KeyUser's local tool, used by the Innendienst. */
const addRechner: EditOperation = {
  op: "addLocalSystem",
  department: "org:vertrieb",
  name: "Angebotsrechner",
  id: "angebotsrechner",
  category: "spreadsheet",
  usedBy: ["role:vertrieb.innendienst"],
};

/** A new Vertrieb process drawn in `x.bpmn`, as the interview drafts one. */
const addReklamation: EditOperation = {
  op: "addProcess",
  department: "org:vertrieb",
  name: "Reklamation",
  id: "x",
  bpmn: BPMN_FILE,
  steps: [{ name: "Reklamation erfassen", system: "element:erp" }],
};

interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown> & { code?: string; details?: Record<string, unknown> };
}

async function propose(
  app: FastifyInstance,
  cookie: string,
  body: {
    readonly base: string;
    readonly requestId?: string;
    readonly operations: readonly EditOperation[];
    readonly extraChanges?: Partial<FileChanges>;
    readonly note?: string;
    readonly target?: string;
  },
): Promise<Answer> {
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/proposals",
    headers: { cookie },
    payload: { source: "operations", title: "Angebotsrechner", target: "main", ...body },
  });
  return { status: response.statusCode, body: response.json() };
}

const startServer = useTestServer({ warm: true, compiles: true });

// Every test copies this repository: `main` holds BASE; `scenario/x` is a root
// commit of its own (with main's files, author and message it would get main's SHA whenever both
// seeds land in the same second: git dates have one-second resolution).
const seeded = useSeededRepository(
  [
    { ref: "main", parent: null, files: BASE },
    {
      ref: "scenario/x",
      parent: null,
      files: { ...BASE, "catalog/scenario.c4v": "// scenario/x only\n" },
    },
  ],
  { answerRepeats: true },
);

interface Fixture {
  readonly server: TestServer;
  /** The server's repository, opened (its `deps.workspace`). */
  readonly workspace: GitWorkspace;
  /** The seeded heads of `main` and `scenario/x`. */
  readonly main: string;
  readonly scenario: string;
}

/** A server on a copy of the seeded repository. */
async function setup(options: TestServerOptions = {}): Promise<Fixture> {
  const { commits, copy } = seeded();
  const { repoPath, workspace } = await copy();
  const server = await startServer({
    ...options,
    config: { ...options.config, repoPath },
    deps: { ...options.deps, workspace },
  });
  const [main, scenario] = commits as [string, string];
  return { server, workspace, main, scenario };
}

/** The commits from `from` (exclusive) to `to`, and the paths they change. */
async function historyOf(workspace: GitWorkspace, from: string, to: string) {
  const head = await workspace.readCommit(to);
  const paths = (await workspace.changedPaths(from, to)).map((entry) => entry.path);
  return { parents: head?.parents ?? [], message: head?.message ?? "", paths };
}

function gitTrailers(message: string): string {
  return execFileSync("git", ["interpret-trailers", "--parse"], { input: message }).toString();
}

describe("createProposal from operations", () => {
  test(
    "retries and concurrent submissions recover only the author's matching proposal",
    async () => {
      const { server, workspace, main } = await setup();
      const { cookie } = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
      const body = {
        base: main,
        operations: [addRechner],
        requestId: "ac456456-4638-4dcf-90b5-fb4db1711051",
      };
      const pair = await Promise.all([
        propose(server.app, cookie, body),
        propose(server.app, cookie, body),
      ]);
      const [created, concurrent] = pair;
      expect(created.status).toBe(201);
      expect(concurrent).toEqual(created);
      expect(await propose(server.app, cookie, body)).toEqual(created);
      expect(
        (await workspace.listBranches()).filter((branch) => branch.name.startsWith("proposal/")),
      ).toHaveLength(1);
      const different = await propose(server.app, cookie, { ...body, note: "Different note" });
      expect([different.status, different.body.code]).toEqual([409, "conflict"]);
      const other = await sessionFor(server, [{ role: "expert" }]);
      const separate = await propose(server.app, other.cookie, body);
      expect(separate.status).toBe(201);
      expect(separate.body.number).not.toEqual(created.body.number);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a retry finishes a create whose records failed: the same proposal at its commit, or a new one when the branch never got it",
    async () => {
      const { server, workspace, main } = await setup();
      const { cookie } = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
      const proposalBranches = async () =>
        (await workspace.listBranches())
          .filter((branch) => branch.name.startsWith("proposal/"))
          .map((branch) => branch.name);
      // The database refuses every `created` event until the trigger is dropped.
      await server.db.execute(
        sql.raw(`create or replace function c4v_test_refuse_created() returns trigger
          language plpgsql as $$ begin
            if new.type = 'created' then raise exception 'event refused'; end if;
            return new;
          end $$`),
      );
      const refuse = () =>
        server.db.execute(
          sql.raw(`create trigger c4v_test_refuse_created before insert on proposal_events
            for each row execute function c4v_test_refuse_created()`),
        );
      const allow = () =>
        server.db.execute(
          sql.raw("drop trigger if exists c4v_test_refuse_created on proposal_events"),
        );

      // 1. The commit landed on the branch, then its records failed: the retry finishes it.
      const body = { base: main, operations: [addRechner], requestId: crypto.randomUUID() };
      await refuse();
      try {
        expect((await propose(server.app, cookie, body)).status).toBe(500);
      } finally {
        await allow();
      }
      const [ref] = await proposalBranches();
      const commit = (await workspace.resolve(`refs/heads/${ref}`)) as string;
      expect((await historyOf(workspace, main, commit)).paths).toEqual([VERTRIEB]);
      const retried = await propose(server.app, cookie, body);
      expect(retried.status).toBe(201);
      expect(retried.body).toMatchObject({ ref, head: commit, status: "open" });
      expect(await propose(server.app, cookie, body)).toEqual(retried);
      expect(await proposalBranches()).toEqual([ref]);

      // 2. The branch never got the commit (left at the base): the retry creates it anew.
      const again = { ...body, requestId: crypto.randomUUID() };
      await refuse();
      try {
        expect((await propose(server.app, cookie, again)).status).toBe(500);
      } finally {
        await allow();
      }
      const stuck = (await proposalBranches()).find((name) => name !== ref) as string;
      execFileSync("git", ["update-ref", `refs/heads/${stuck}`, main], { cwd: server.repoPath });
      const recreated = await propose(server.app, cookie, again);
      expect(recreated.status).toBe(201);
      const created = ProposalSummary.parse(recreated.body);
      expect(created.head).not.toBe(main);
      expect(await workspace.resolve(`refs/heads/${created.ref}`)).toBe(created.head);
      expect((await historyOf(workspace, main, created.head)).paths).toEqual([VERTRIEB]);
      expect((await proposalBranches()).sort()).toEqual([ref, created.ref].sort());
      expect(await propose(server.app, cookie, again)).toEqual(recreated);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a retry whose reserved proposal is in a state nobody can finish answers proposal_request_pending and changes nothing",
    async () => {
      const { server, workspace, main } = await setup();
      const { cookie } = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
      const body = { base: main, operations: [addRechner], requestId: crypto.randomUUID() };
      const created = await propose(server.app, cookie, body);
      expect(created.status).toBe(201);
      const { number, ref, head } = ProposalSummary.parse(created.body);
      // Its records are gone, and the branch is two commits from the base: not a create's.
      const [second] = await writeCommits(server.repoPath, [
        { ref, parent: head, files: { "departments/vertrieb/neu.c4v": "// neu\n" } },
      ]);
      await server.db.delete(proposalEvents).where(eq(proposalEvents.number, number));

      const retried = await propose(server.app, cookie, body);
      expect([retried.status, retried.body.code, retried.body.details]).toEqual([
        409,
        "conflict",
        { reason: "proposal_request_pending" },
      ]);
      expect(await workspace.resolve(`refs/heads/${ref}`)).toBe(second);
      expect(
        (await workspace.listBranches()).filter((branch) => branch.name.startsWith("proposal/")),
      ).toHaveLength(1);
      expect(await server.db.select().from(proposalEvents)).toEqual([]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a vertrieb local tool: one commit, departments/vertrieb/** only, operations stored",
    async () => {
      const { server, workspace, main } = await setup();
      const { cookie, userId } = await sessionFor(server, [
        { role: "keyuser", department: "vertrieb" },
      ]);

      const answer = await propose(server.app, cookie, {
        base: main,
        operations: [addRechner],
        note: "Bitte prüfen, ob das ins ERP gehört.",
      });
      expect(answer.status).toBe(201);
      const proposal = ProposalSummary.parse(answer.body);
      expect(proposal).toMatchObject({
        ref: `proposal/${proposal.number}`,
        title: "Angebotsrechner",
        status: "open",
        origin: "form",
        target: "main",
        departments: ["org:vertrieb"],
        touchesCatalog: false,
        createdBy: { id: userId },
        base: main,
      });
      expect(await server.app.models.resolve("main")).toBe(main);

      const history = await historyOf(workspace, main, proposal.head);
      expect(history.parents).toEqual([main]);
      expect(history.paths).toEqual([VERTRIEB]);
      expect(history.message.split("\n").slice(0, 3)).toEqual([
        "Angebotsrechner",
        "",
        "addLocalSystem category=spreadsheet department=org:vertrieb id=angebotsrechner " +
          "name=Angebotsrechner usedBy=role:vertrieb.innendienst",
      ]);
      expect(gitTrailers(history.message)).toBe("C4visual-Origin: form\n");
      const vertrieb = await server.app.models.readFile(proposal.head, VERTRIEB);
      expect(vertrieb).toContain('local system angebotsrechner "Angebotsrechner"');

      const detail = await server.app.proposals.get(proposal.number);
      expect(detail?.description).toBe("Bitte prüfen, ob das ins ERP gehört.");
      expect(await loadProposalOperations(server.db, proposal.number)).toEqual([
        {
          commit: proposal.head,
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
        },
      ]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "plans through ModelService's applyOperations (the app's compile pool), extras included",
    async () => {
      // The app's default is `CompilePool.applyOperations`; this one plans in the test's
      // thread and counts, so the proposal's plan is seen to take that path.
      const planned: { ops: string[]; extraPaths: string[] }[] = [];
      const counting: ApplyOperationsFunction = (files, operations, options) => {
        planned.push({
          ops: operations.map((operation) => operation.op),
          extraPaths: options?.extraChanges?.upsert.map((file) => file.path) ?? [],
        });
        return applyOperations(files, operations, options);
      };
      const { server, main } = await setup({ deps: { applyOperations: counting } });
      const { cookie } = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);

      const answer = await propose(server.app, cookie, {
        base: main,
        operations: [addReklamation],
        extraChanges: { upsert: [{ path: BPMN_FILE, content: BPMN }] },
      });
      expect(answer.status).toBe(201);
      expect(planned).toEqual([{ ops: ["addProcess"], extraPaths: [BPMN_FILE] }]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "two departments are 403, as is a department outside the scope; nothing is created",
    async () => {
      const { server, main } = await setup();
      const both = await sessionFor(server, [
        { role: "keyuser", department: "vertrieb" },
        { role: "keyuser", department: "einkauf" },
      ]);
      const vertrieb = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
      const expert = await sessionFor(server, [{ role: "expert" }]);
      const addPruefer: EditOperation = {
        op: "addRole",
        department: "org:einkauf",
        name: "Prüfer",
        id: "pruefer",
      };

      // Each department alone is in this KeyUser's scope; together they are two proposals.
      const twoDepartments = await propose(server.app, both.cookie, {
        base: main,
        operations: [addRechner, addPruefer],
      });
      expect([twoDepartments.status, twoDepartments.body.code]).toEqual([403, "forbidden"]);
      expect(twoDepartments.body.details).toEqual({
        reason: "department",
        paths: [EINKAUF, VERTRIEB],
      });

      const foreign = await propose(server.app, vertrieb.cookie, {
        base: main,
        operations: [addPruefer],
      });
      expect([foreign.status, foreign.body.code, foreign.body.details]).toEqual([
        403,
        "forbidden",
        { reason: "department", paths: [EINKAUF] },
      ]);
      expect((await server.app.proposals.list()).proposals).toEqual([]);

      // An Expert's proposal may span departments.
      const span = await propose(server.app, expert.cookie, {
        base: main,
        operations: [addRechner, addPruefer],
      });
      expect(span.status).toBe(201);
      expect(ProposalSummary.parse(span.body).departments).toEqual(["org:einkauf", "org:vertrieb"]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "only operation proposals keep to one department: the same KeyUser's upload may span both",
    async () => {
      // The rule comes from ADR-0017 (one interview, one department); every other
      // channel keeps the per-path scope of ADR-0021 and ADR-0023 ("Create: own departments").
      const { server, main } = await setup();
      const both = await sessionFor(server, [
        { role: "keyuser", department: "vertrieb" },
        { role: "keyuser", department: "einkauf" },
      ]);
      const files = {
        [EINKAUF]:
          'department einkauf "Einkauf und Logistik" {\n  role einkaeufer "Einkäufer/in"\n}\n',
        [VERTRIEB]: VERTRIEB_TEXT.replace('"Vertrieb"', '"Vertrieb und Service"'),
      };

      const uploads = "/api/v1/refs/main/uploads";
      const staged = await server.app.inject({
        method: "POST",
        url: uploads,
        headers: { cookie: both.cookie },
        payload: filesBody(files),
      });
      expect(staged.statusCode, staged.body).toBe(201);
      const upload = await server.app.inject({
        method: "POST",
        url: `${uploads}/${String(staged.json().id)}/propose`,
        headers: { cookie: both.cookie },
        payload: { title: "Abteilungen umbenannt" },
      });
      expect(upload.statusCode, upload.body).toBe(201);
      expect(ProposalSummary.parse(upload.json())).toMatchObject({
        origin: "upload",
        departments: ["org:einkauf", "org:vertrieb"],
      });

      const operations = await propose(server.app, both.cookie, {
        base: main,
        operations: [
          addRechner,
          { op: "addRole", department: "org:einkauf", name: "Prüfer", id: "pruefer" },
        ],
      });
      expect([operations.status, operations.body.code, operations.body.details]).toEqual([
        403,
        "forbidden",
        { reason: "department", paths: [EINKAUF, VERTRIEB] },
      ]);
      expect((await server.app.proposals.list()).proposals.map((p) => p.origin)).toEqual([
        "upload",
      ]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "an introduced error is 422, a planner's refusal invalid_edit; a foreign base is refused",
    async () => {
      const { server, main, scenario } = await setup();
      const { cookie } = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);

      // The process points at a BPMN file nobody sent: C4V-PR-001.
      const missingBpmn = await propose(server.app, cookie, {
        base: main,
        operations: [addReklamation],
      });
      expect([missingBpmn.status, missingBpmn.body.code]).toEqual([422, "compile_errors"]);
      const { introduced } = CompileErrorsDetails.parse(missingBpmn.body.details);
      expect(introduced.map((finding) => finding.code)).toContain("C4V-PR-001");

      const refused = await propose(server.app, cookie, {
        base: main,
        operations: [addRechner, { ...addRechner, name: "Noch einer" }],
      });
      expect([refused.status, refused.body.code]).toEqual([422, "invalid_edit"]);
      expect(refused.body.details).toMatchObject({ index: 1, reason: "id_taken" });

      // The seed's root commit of its own.
      expect(scenario).not.toBe(main);
      const foreignBase = await propose(server.app, cookie, {
        base: scenario,
        operations: [addRechner],
      });
      expect([foreignBase.status, foreignBase.body.code, foreignBase.body.details]).toEqual([
        422,
        "invalid_changes",
        { reason: "base-not-on-target" },
      ]);
      const missingTarget = await propose(server.app, cookie, {
        base: main,
        operations: [addRechner],
        target: "scenario/gibt-es-nicht",
      });
      expect([missingTarget.status, missingTarget.body.code]).toEqual([404, "ref_not_found"]);
      expect((await server.app.proposals.list()).proposals).toEqual([]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a moved base is re-planned on the target's current head",
    async () => {
      const { server, workspace, main } = await setup();
      const { cookie } = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
      // After the KeyUser's preview on `main`, someone edits the same file.
      const moved = await writeCommit(server.repoPath, {
        ref: "main",
        parent: main,
        files: {
          [VERTRIEB]: VERTRIEB_TEXT.replace(
            "  }\n}\n",
            '  }\n\n  role aussendienst "Außendienst" {\n    uses erp\n  }\n}\n',
          ),
        },
      });

      const answer = await propose(server.app, cookie, { base: main, operations: [addRechner] });
      expect(answer.status).toBe(201);
      const proposal = ProposalSummary.parse(answer.body);
      expect(proposal.base).toBe(moved);
      expect(proposal.stale).toBe(false);
      const history = await historyOf(workspace, moved, proposal.head);
      expect(history.parents).toEqual([moved]);
      expect(history.paths).toEqual([VERTRIEB]);
      const vertrieb = await server.app.models.readFile(proposal.head, VERTRIEB);
      expect(vertrieb).toContain('role aussendienst "Außendienst"');
      expect(vertrieb).toContain('local system angebotsrechner "Angebotsrechner"');
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "operations plus a new departments/vertrieb/processes/x.bpmn give a single proposal",
    async () => {
      const { server, workspace, main } = await setup();
      const { cookie } = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);

      const answer = await propose(server.app, cookie, {
        base: main,
        operations: [addReklamation],
        extraChanges: { upsert: [{ path: BPMN_FILE, content: BPMN }] },
      });
      expect(answer.status).toBe(201);
      const proposal = ProposalSummary.parse(answer.body);
      expect(proposal.departments).toEqual(["org:vertrieb"]);
      const history = await historyOf(workspace, main, proposal.head);
      expect(history.parents).toEqual([main]);
      expect(history.paths).toEqual([BPMN_FILE, VERTRIEB]);
      expect(await server.app.models.readFile(proposal.head, BPMN_FILE)).toBe(BPMN);
      const compiled = await server.app.models.getCompiled(proposal.ref);
      expect(compiled?.result.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
      expect(await loadProposalOperations(server.db, proposal.number)).toMatchObject([
        { commit: proposal.head, operations: [addReklamation], extraPaths: [BPMN_FILE] },
      ]);
      const listed = (await server.app.proposals.list()).proposals;
      expect(listed.map((entry) => entry.number)).toEqual([proposal.number]);

      // Generated files are authorized like planned ones.
      const foreignFile = await propose(server.app, cookie, {
        base: main,
        operations: [addRechner],
        extraChanges: { upsert: [{ path: "departments/einkauf/x.bpmn", content: BPMN }] },
      });
      expect([foreignFile.status, foreignFile.body.code, foreignFile.body.details]).toEqual([
        403,
        "forbidden",
        { reason: "department", paths: ["departments/einkauf/x.bpmn"] },
      ]);
      // A file an operation plans is not also an extra change.
      const twice = await propose(server.app, cookie, {
        base: main,
        operations: [addRechner],
        extraChanges: { upsert: [{ path: VERTRIEB, content: VERTRIEB_TEXT }] },
      });
      expect([twice.status, twice.body.code, twice.body.details]).toEqual([
        422,
        "invalid_changes",
        { reason: "duplicate-path", path: VERTRIEB },
      ]);
      const unsafe = await propose(server.app, cookie, {
        base: main,
        operations: [addRechner],
        extraChanges: { upsert: [{ path: "../x.bpmn", content: BPMN }] },
      });
      expect([unsafe.status, unsafe.body.code]).toEqual([422, "invalid_changes"]);
    },
    UPLOAD_TIMEOUT,
  );
});

describe("proposeOperations", () => {
  test(
    "takes a principal and a transport, never a session: a Vertrieb interview invitee",
    async () => {
      const { server, workspace, main } = await setup();
      const userId = await userWith(server, []);
      const grants: Grant[] = [
        {
          actions: ["read", "propose"],
          department: "vertrieb",
          transport: "interview",
          originRef: "interview-1",
        },
      ];
      const deps = {
        models: server.app.models,
        proposals: server.app.proposals,
        limits: { maxBytes: 1_000_000, maxFiles: 100 },
      };
      const input = {
        author: { name: "Vera Vertrieb", email: "vera@example.invalid" },
        target: "main",
        base: main,
        title: "Interview Vertrieb",
        operations: [addReklamation],
        extraChanges: { upsert: [{ path: BPMN_FILE, content: BPMN }], delete: [] },
        origin: "interview" as const,
        originRef: "interview-1",
      };
      const proposal = await proposeOperations(deps, {
        ...input,
        principal: principalFromAuth({ userId, role: null, departments: [], grants }, "interview"),
        transport: "interview",
      });
      expect(proposal).toMatchObject({ origin: "interview", departments: ["org:vertrieb"] });
      const history = await historyOf(workspace, main, proposal.head);
      expect(history.paths).toEqual([BPMN_FILE, VERTRIEB]);
      expect(gitTrailers(history.message)).toContain("C4visual-Origin: interview\n");

      // The same grant over REST is no grant at all.
      await expect(
        proposeOperations(deps, {
          ...input,
          principal: principalFromAuth({ userId, role: null, departments: [], grants }, "rest"),
          transport: "rest",
        }),
      ).rejects.toMatchObject({ code: "forbidden" });
    },
    UPLOAD_TIMEOUT,
  );
});
