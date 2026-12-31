import { execFileSync } from "node:child_process";
import {
  CommitEditsResponse,
  CompileErrorsDetails,
  EditPreview,
  EditsChangedDetails,
  ProposalSummary,
} from "@c4visual/api-contract";
import { applyOperations } from "@c4visual/engine";
import type { EditOperation } from "@c4visual/model";
import { type GitRunner, type GitWorkspace, processGitRunner } from "@c4visual/workspace";
import type { FastifyInstance } from "fastify";
import { describe, expect, test, vi } from "vitest";
import { type Grant, principalFromAuth } from "../src/auth/permissions.ts";
import { ApiProblem } from "../src/errors.ts";
import type { ApplyOperationsFunction, ModelService } from "../src/model/model-service.ts";
import type { ProposalService } from "../src/proposals/proposal-service.ts";
import { loadProposalOperations } from "../src/proposals/store.ts";
import type { RefUpdateEvent } from "../src/write/audit.ts";
import {
  commitEdits,
  commitPreviewOf,
  EDIT_COMMIT_ATTEMPTS,
  editPreviewOf,
  planEdits,
  proposeOperations,
  stagedOf,
} from "../src/write/edits.ts";
import {
  type SeededRepository,
  seedProposal,
  useSeededRepository,
  writeCommit,
  writeCommits,
} from "./git-seed.ts";
import {
  sessionFor,
  type TestServer,
  type TestServerOptions,
  userWith,
  useTestServer,
} from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// The edit routes (ADR-0022) on real git: `previewEdits` plans operations on the ref's head,
// `commitEdits` re-plans on the current head and commits only the previewed plan. The base
// carries C4V-MD-002 (two leading systems for `material.dispo`), an inherited error that never
// blocks; Einkauf has a local system `ablage` (C4V-LOC-001) for the review queue's `mapLocal`.
// Every test copies a repository seeded once per file and moves heads with git alone.

const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const EINKAUF = "departments/einkauf/einkauf.c4v";
const SYSTEMS = "catalog/systems.c4v";

const VERTRIEB_TEXT = `department vertrieb "Vertrieb" {
  role innendienst "Innendienst" {
    uses erp
  }
}
`;

const EINKAUF_TEXT = `department einkauf "Einkauf" {
  role einkaeufer "Einkäufer/in" {
    uses erp, ablage
  }

  local system ablage "Ablage" {
    category share
  }

  local interface erp_ablage erp -> ablage "Export" {
    protocol manual
  }
}
`;

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v":
    'system erp "ERP" {\n  category erp\n}\nsystem dms "DMS" {\n  category dms\n}\n',
  "catalog/masterdata.c4v":
    'masterData material "Material" {\n  group dispo "Dispo" {\n    leading erp\n    leading dms\n  }\n}\n',
  [VERTRIEB]: VERTRIEB_TEXT,
  [EINKAUF]: EINKAUF_TEXT,
};

const addDisponent: EditOperation = {
  op: "addRole",
  department: "org:vertrieb",
  name: "Disponent",
  id: "disponent",
};

const addAussendienst: EditOperation = {
  op: "addRole",
  department: "org:vertrieb",
  name: "Außendienst",
  id: "aussendienst",
};

const mapToDms: EditOperation = {
  op: "mapLocal",
  local: "element:einkauf.ablage",
  target: "element:dms",
};

/** Promotes the local `ablage` into the catalog's systems file (`element:ablage`). */
const promoteAblage: EditOperation = { op: "promoteLocal", local: "element:einkauf.ablage" };

/** Maps the local `ablage` onto `erp`: its interface `erp -> ablage` becomes `erp -> erp`. */
const mapToErp: EditOperation = {
  op: "mapLocal",
  local: "element:einkauf.ablage",
  target: "element:erp",
};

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
): Promise<Answer> {
  return post(app, cookie, `/api/v1/refs/${encodeURIComponent(ref)}/edits/preview`, {
    operations,
  });
}

function commitOf(
  app: FastifyInstance,
  cookie: string,
  ref: string,
  operations: readonly EditOperation[],
  preview: { readonly baseCommit: string; readonly planHash: string },
): Promise<Answer> {
  return post(app, cookie, `/api/v1/refs/${encodeURIComponent(ref)}/edits`, {
    operations,
    expectedHead: preview.baseCommit,
    planHash: preview.planHash,
  });
}

/** `createProposal` from operations onto `main` ("Als Vorschlag senden"). */
function proposeOf(
  app: FastifyInstance,
  cookie: string,
  base: string,
  title: string,
  operations: readonly EditOperation[],
): Promise<Answer> {
  return post(app, cookie, "/api/v1/proposals", {
    source: "operations",
    title,
    target: "main",
    base,
    operations,
  });
}

/** A commit onto `ref` with git alone (one process: no gate, no compile, no audit). */
function commitDirect(
  server: TestServer,
  ref: string,
  parent: string,
  files: Readonly<Record<string, string>>,
): Promise<string> {
  return writeCommit(server.repoPath, { ref, parent, files });
}

/** Sets branch `ref` to `commit` with git alone (one process). */
async function branchAt(server: TestServer, ref: string, commit: string): Promise<void> {
  await writeCommits(server.repoPath, [{ ref, at: commit }]);
}

/** What git itself reads as the trailers of a commit message. */
function gitTrailers(message: string): string {
  return execFileSync("git", ["interpret-trailers", "--parse"], { input: message }).toString();
}

async function messageOf(fixture: Fixture, commit: string): Promise<string> {
  const info = await fixture.repository.readCommit(commit);
  return info?.message ?? "";
}

// Every test copies one of these: `main` holds BASE, or BASE with the Kundenstamm as
// the master data. The one compile pool of `useTestServer` serves both describes.
const seededBase = useSeededRepository([{ ref: "main", parent: null, files: BASE }], {
  answerRepeats: true,
});

const startServer = useTestServer({ warm: true, compiles: true });

interface Fixture {
  readonly server: TestServer;
  /** The server's repository, opened. */
  readonly repository: GitWorkspace;
  /** The seeded head of `main`. */
  readonly main: string;
}

/**
 * A server (with `options`) on a copy of `seeded` (default: BASE), whose git processes `runner`
 * starts (default `processGitRunner`).
 */
async function setup(
  options: TestServerOptions = {},
  seeded: () => SeededRepository = seededBase,
  runner?: GitRunner,
): Promise<Fixture> {
  const { commits, copy } = seeded();
  const { repoPath, workspace: repository } = await copy(runner ? { runner } : {});
  const server = await startServer({
    ...options,
    config: { ...options.config, repoPath },
    deps: { ...options.deps, workspace: repository },
  });
  return { server, repository, main: commits[0] as string };
}

describe("edit routes", () => {
  test(
    "a viewer is refused; a vertrieb keyuser previews its department and may not commit",
    async () => {
      const { server, main } = await setup();
      const viewer = await sessionFor(server, [{ role: "viewer" }]);
      const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);

      const refused = await previewOf(server.app, viewer.cookie, "main", [addDisponent]);
      expect([refused.status, refused.body.code]).toEqual([403, "forbidden"]);

      const own = await previewOf(server.app, keyuser.cookie, "main", [addDisponent]);
      expect(own.status).toBe(200);
      const preview = EditPreview.parse(own.body);
      expect(preview).toMatchObject({
        baseCommit: main,
        files: [{ path: VERTRIEB, change: "modified" }],
        renamedKeys: {},
        introduced: [],
        canSubmit: true,
        summaries: [{ op: "addRole" }],
      });
      expect(preview.planHash).toMatch(/^[0-9a-f]{64}$/);
      expect(preview.changes.added.map((entry) => entry.key)).toEqual(["role:vertrieb.disponent"]);
      expect(preview.names).toMatchObject({
        "org:vertrieb": "Vertrieb",
        "role:vertrieb.disponent": "Disponent",
      });

      // KeyUsers propose; only Experts commit.
      const commit = await commitOf(server.app, keyuser.cookie, "main", [addDisponent], preview);
      expect([commit.status, commit.body.code]).toEqual([403, "forbidden"]);
      expect(await server.app.models.resolve("main")).toBe(main);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a vertrieb keyuser's preview of einkauf's file, of an unknown department or of a missing ref is refused",
    async () => {
      const { server } = await setup();
      const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);

      // The plan touches Einkauf's file: refused with the paths, whatever the operation names.
      const foreign = await previewOf(server.app, keyuser.cookie, "main", [
        { op: "addRole", department: "org:einkauf", name: "Disponent" },
      ]);
      expect([foreign.status, foreign.body.code, foreign.body.details]).toEqual([
        403,
        "forbidden",
        { reason: "department", paths: [EINKAUF] },
      ]);

      // A planner's refusal names the operation.
      const unknown = await previewOf(server.app, keyuser.cookie, "main", [
        addDisponent,
        { op: "addRole", department: "org:lager", name: "Lagerist" },
      ]);
      expect([unknown.status, unknown.body.code]).toEqual([422, "invalid_edit"]);
      expect(unknown.body.details).toMatchObject({ index: 1, reason: "not_found" });

      const missing = await previewOf(server.app, keyuser.cookie, "scenario/x", [addDisponent]);
      expect([missing.status, missing.body.code]).toEqual([404, "ref_not_found"]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "an expert commits the previewed plan with origin form, the cache and the audit",
    async () => {
      const events: RefUpdateEvent[] = [];
      const fixture = await setup({
        deps: { recordAudit: async (e) => void (e.type === "ref-update" && events.push(e)) },
      });
      const { server, main } = fixture;
      const { cookie, userId } = await sessionFor(server, [{ role: "expert" }]);

      const preview = EditPreview.parse(
        (await previewOf(server.app, cookie, "main", [addDisponent])).body,
      );
      const answer = await commitOf(server.app, cookie, "main", [addDisponent], preview);
      expect(answer.status).toBe(200);
      const committed = CommitEditsResponse.parse(answer.body);
      expect(committed).toEqual({ ref: "main", commit: expect.any(String), parent: main });
      expect(await server.app.models.resolve("main")).toBe(committed.commit);

      const message = await messageOf(fixture, committed.commit);
      expect(message).toBe(
        "Form edit to main: addRole\n\n" +
          "addRole department=org:vertrieb id=disponent name=Disponent\n\n" +
          "C4visual-Origin: form\n",
      );
      expect(gitTrailers(message)).toBe("C4visual-Origin: form\n");
      const vertrieb = await server.app.models.readFile(committed.commit, VERTRIEB);
      expect(vertrieb).toContain('role disponent "Disponent"');
      // ID-neighbour placement puts disponent first; the original role/file bytes remain intact.
      expect(vertrieb).toBe(VERTRIEB_TEXT.replace(" {\n", ' {\n  role disponent "Disponent"\n'));
      expect(vertrieb).toContain('  role innendienst "Innendienst" {\n    uses erp\n  }');

      // The plan's compile is the new commit's cached result: reading it compiles nothing.
      const compiles = server.app.models.cacheStats.compiles;
      const compiled = await server.app.models.getCompiled(committed.commit);
      expect(compiled?.result.model.elements["role:vertrieb.disponent"]).toBeDefined();
      expect(server.app.models.cacheStats.compiles).toBe(compiles);

      expect(events.at(-1)).toEqual({
        type: "ref-update",
        actor: { userId, tokenId: null, transport: "rest" },
        origin: "form",
        ref: "main",
        old: main,
        new: committed.commit,
        paths: [VERTRIEB],
      });

      // The same operations again: the role exists now.
      const again = await commitOf(server.app, cookie, "main", [addDisponent], preview);
      expect([again.status, again.body.code]).toEqual([422, "invalid_edit"]);
      expect(again.body.details).toMatchObject({ index: 0, reason: "id_taken" });
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a head moved in other files commits the equal plan on the new head",
    async () => {
      const { server, main } = await setup();
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);

      const preview = EditPreview.parse(
        (await previewOf(server.app, cookie, "main", [addDisponent])).body,
      );
      const elsewhere = await commitDirect(server, "main", main, {
        "catalog/systems.c4v": `${BASE["catalog/systems.c4v"]}system crm "CRM" {\n  category crm\n}\n`,
      });
      const landed = await commitOf(server.app, cookie, "main", [addDisponent], preview);
      expect(landed.status).toBe(200);
      expect(landed.body).toEqual({ ref: "main", commit: expect.any(String), parent: elsewhere });
      const commit = landed.body.commit as string;
      expect(await server.app.models.readFile(commit, "catalog/systems.c4v")).toContain("crm");
      expect(await server.app.models.readFile(commit, VERTRIEB)).toContain("role disponent");
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a head moved in a planned file answers 409 with the new preview, which then commits",
    async () => {
      const { server, main } = await setup();
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      // The preview the Expert saw, planned on `main`'s files in the compile pool (without the
      // route: one request less, and no compile in the test's thread).
      const seen = await server.app.models.applyOperations(new Map(Object.entries(BASE)), [
        addAussendienst,
      ]);
      if (!seen.ok) throw new Error("refused");

      const moved = await commitDirect(server, "main", main, {
        [VERTRIEB]: `// Gepflegt vom Vertrieb\n${VERTRIEB_TEXT}`,
      });
      const changed = await commitOf(server.app, cookie, "main", [addAussendienst], {
        baseCommit: main,
        planHash: seen.planHash,
      });
      expect([changed.status, changed.body.code]).toEqual([409, "ref_changed"]);
      const { preview } = EditsChangedDetails.parse(changed.body.details);
      expect(preview.baseCommit).toBe(moved);
      expect(preview.planHash).not.toBe(seen.planHash);
      expect(preview.files).toEqual([{ path: VERTRIEB, change: "modified" }]);
      expect(preview.summaries).toEqual(seen.summaries);
      expect(await server.app.models.resolve("main")).toBe(moved);

      const confirmed = await commitOf(server.app, cookie, "main", [addAussendienst], preview);
      expect(confirmed.status).toBe(200);
      expect(confirmed.body.parent).toBe(moved);
      const text = await server.app.models.readFile(confirmed.body.commit as string, VERTRIEB);
      expect(text?.startsWith("// Gepflegt vom Vertrieb\n")).toBe(true);
      expect(text).toContain('role aussendienst "Außendienst"');
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a value that somebody else has changed since the preview is not replaced unasked, though the file becomes the same (#1047)",
    async () => {
      const { server, main } = await setup();
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      const rename: EditOperation = {
        op: "updateRole",
        role: "role:vertrieb.innendienst",
        name: "Verkauf innen",
      };
      const seen = EditPreview.parse((await previewOf(server.app, cookie, "main", [rename])).body);
      // Another file says nothing about it: the preview still holds.
      const elsewhere = await commitDirect(server, "main", main, {
        [EINKAUF]: `// Neu\n${EINKAUF_TEXT}`,
      });
      const theirs = VERTRIEB_TEXT.replace('"Innendienst"', '"Auftragsannahme"');
      const moved = await commitDirect(server, "main", elsewhere, { [VERTRIEB]: theirs });

      const refused = await commitOf(server.app, cookie, "main", [rename], seen);
      expect([refused.status, refused.body.code]).toEqual([409, "ref_changed"]);
      expect(await server.app.models.resolve("main")).toBe(moved);
      const { preview } = EditsChangedDetails.parse(refused.body.details);
      expect(preview.changes.changed[0]?.fields).toEqual([
        expect.objectContaining({ before: "Auftragsannahme", after: "Verkauf innen" }),
      ]);

      await commitDirect(server, "main", moved, { [EINKAUF]: EINKAUF_TEXT });
      const confirmed = await commitOf(server.app, cookie, "main", [rename], preview);
      expect(confirmed.status).toBe(200);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a preview from before the upgrade is asked for once more, and its answer commits (#1047)",
    async () => {
      const { server, main } = await setup();
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      // What a server up to 0.6.6 gave: the engine's hash. Nobody has changed anything since.
      const { planHash } = editPreviewOf(
        await planEdits(server.app.models, main, [addAussendienst]),
      );
      const asked = await commitOf(server.app, cookie, "main", [addAussendienst], {
        ...{ baseCommit: main, planHash },
      });
      expect([asked.status, asked.body.code]).toEqual([409, "ref_changed"]);
      const { preview } = EditsChangedDetails.parse(asked.body.details);
      expect(preview.baseCommit).toBe(main);
      expect((await commitOf(server.app, cookie, "main", [addAussendienst], preview)).status).toBe(
        200,
      );
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "what interviews and drafts store of a plan is the engine's hash, whatever stood in its files (#1047)",
    async () => {
      const { server, main } = await setup();
      const plan = await planEdits(server.app.models, main, [addAussendienst]);
      const engine = await applyOperations(new Map(Object.entries(BASE)), [addAussendienst]);
      if (!engine.ok) throw new Error("refused");
      expect(plan.applied.planHash).toBe(engine.planHash);
      expect(editPreviewOf(plan).planHash).toBe(engine.planHash);
      expect(commitPreviewOf(plan).planHash).not.toBe(engine.planHash);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a compare-and-swap race re-plans and commits the same plan on the new head",
    async () => {
      // The race lands between the plan and the commit: right before the commit's compare-and-swap
      // of `main` (git's `update-ref`), another write moves it, so the update fails and the next
      // attempt re-plans. The compiles stay in the compile pool.
      let race: (() => Promise<void>) | undefined;
      const racing: GitRunner = {
        run: async (binary, gitDir, args, options) => {
          const transaction = options?.input?.toString() ?? "";
          if (
            args[0] === "update-ref" &&
            (args[1] === "refs/heads/main" ||
              (args[1] === "--stdin" && transaction.startsWith("update refs/heads/main ")))
          ) {
            const moveMain = race;
            race = undefined;
            await moveMain?.();
          }
          return processGitRunner.run(binary, gitDir, args, options);
        },
        start: (binary, gitDir, args, options) =>
          processGitRunner.start(binary, gitDir, args, options),
      };
      const { server, main } = await setup({}, seededBase, racing);
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);

      // The preview's hash, without the route.
      const planned = commitPreviewOf(await planEdits(server.app.models, main, [addDisponent]));
      let moved = "";
      race = async () => {
        moved = await commitDirect(server, "main", main, {
          [EINKAUF]: `${EINKAUF_TEXT}// Stand 2026\n`,
        });
      };
      const answer = await commitOf(server.app, cookie, "main", [addDisponent], {
        baseCommit: main,
        planHash: planned.planHash,
      });
      expect(answer.status).toBe(200);
      expect(moved).not.toBe("");
      expect(answer.body.parent).toBe(moved);
      const head = answer.body.commit as string;
      expect(await server.app.models.resolve("main")).toBe(head);
      expect(await server.app.models.readFile(head, EINKAUF)).toBe(
        `${EINKAUF_TEXT}// Stand 2026\n`,
      );
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "previews and commits plan through ModelService's applyOperations (the app's compile pool)",
    async () => {
      // The app's default is `CompilePool.applyOperations`; this one plans in the test's
      // thread and counts, so every plan is seen to take that path.
      const planned: string[][] = [];
      const counting: ApplyOperationsFunction = (files, operations, options) => {
        planned.push(operations.map((operation) => operation.op));
        return applyOperations(files, operations, options);
      };
      const { server } = await setup({ deps: { applyOperations: counting } });
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);

      const answer = await previewOf(server.app, cookie, "main", [addDisponent]);
      expect(answer.status).toBe(200);
      expect(planned).toEqual([["addRole"]]);
      const committed = await commitOf(
        server.app,
        cookie,
        "main",
        [addDisponent],
        EditPreview.parse(answer.body),
      );
      expect(committed.status).toBe(200);
      expect(planned).toEqual([["addRole"], ["addRole"]]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a plan through the compile pool answers the same preview as one in the request thread",
    async () => {
      // The server plans in its compile pool (the test helpers' default, as the app's): only the
      // base's diagnostics cross to the worker. The same plan in this thread, with the whole base.
      const { server, main } = await setup();
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);
      const operations = [addDisponent, mapToDms];

      const answer = await previewOf(server.app, cookie, "main", operations);
      expect(answer.status).toBe(200);
      const inThread = {
        readCompiled: (commit: string) => server.app.models.readCompiled(commit),
        applyOperations: applyOperations,
      } as unknown as ModelService;
      const local = commitPreviewOf(await planEdits(inThread, main, operations));
      expect(EditPreview.parse(answer.body)).toEqual(EditPreview.parse(local));
      expect(local.renamedKeys).toEqual({ "element:einkauf.ablage": "element:dms" });
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "an introduced error is refused; the inherited one never blocks",
    async () => {
      const { server, main } = await setup();
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);

      const answer = await previewOf(server.app, cookie, "main", [mapToErp]);
      expect(answer.status).toBe(200);
      const preview = EditPreview.parse(answer.body);
      expect(preview.canSubmit).toBe(false);
      const errors = preview.introduced.filter((finding) => finding.severity === "error");
      expect(errors.map((finding) => finding.code)).toEqual(["C4V-IF-003"]);
      expect(preview.names["interface:einkauf.erp_ablage"]).toBe("Export");

      const refused = await commitOf(server.app, cookie, "main", [mapToErp], preview);
      expect([refused.status, refused.body.code]).toEqual([422, "compile_errors"]);
      const { introduced } = CompileErrorsDetails.parse(refused.body.details);
      expect(introduced.map((finding) => finding.code)).toEqual(["C4V-IF-003"]);
      expect(await server.app.models.resolve("main")).toBe(main);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a map from the review queue commits with origin review and the Renamed-Key trailer",
    async () => {
      const events: RefUpdateEvent[] = [];
      const fixture = await setup({
        deps: { recordAudit: async (e) => void (e.type === "ref-update" && events.push(e)) },
      });
      const { server, main } = fixture;
      const { cookie } = await sessionFor(server, [{ role: "expert" }]);

      const preview = EditPreview.parse(
        (await previewOf(server.app, cookie, "main", [mapToDms])).body,
      );
      expect(preview.renamedKeys).toEqual({ "element:einkauf.ablage": "element:dms" });
      // A mapLocal onto an existing element is no rename in the diff: the local is removed.
      expect(preview.changes.removed.map((entry) => entry.key)).toEqual(["element:einkauf.ablage"]);
      expect(preview.files).toEqual([{ path: EINKAUF, change: "modified" }]);
      expect(preview.canSubmit).toBe(true);
      expect(preview.resolved.map((finding) => [finding.code, finding.target])).toContainEqual([
        "C4V-LOC-001",
        "element:einkauf.ablage",
      ]);
      expect(preview.names).toMatchObject({
        "element:einkauf.ablage": "Ablage",
        "element:dms": "DMS",
      });

      const answer = await commitOf(server.app, cookie, "main", [mapToDms], preview);
      expect(answer.status).toBe(200);
      const commit = answer.body.commit as string;
      const message = await messageOf(fixture, commit);
      expect(message.split("\n")[0]).toBe("Review edit to main: mapLocal");
      expect(gitTrailers(message)).toBe(
        "C4visual-Origin: review\nC4visual-Renamed-Key: element:einkauf.ablage -> element:dms\n",
      );
      expect(events.at(-1)).toMatchObject({ origin: "review", old: main, new: commit });
      expect(await server.app.models.readFile(commit, EINKAUF)).not.toContain("local system");
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a promote checks its catalog file and commits with origin review and the Renamed-Key trailer",
    async () => {
      const fixture = await setup();
      const { server } = fixture;
      const expert = await sessionFor(server, [{ role: "expert" }]);
      const einkauf = await sessionFor(server, [{ role: "keyuser", department: "einkauf" }]);

      // The catalog file goes through the path check: an Einkauf KeyUser may not promote.
      const refused = await previewOf(server.app, einkauf.cookie, "main", [promoteAblage]);
      expect([refused.status, refused.body.code]).toEqual([403, "forbidden"]);
      expect(refused.body.details).toMatchObject({ paths: [SYSTEMS] });

      const preview = EditPreview.parse(
        (await previewOf(server.app, expert.cookie, "main", [promoteAblage])).body,
      );
      expect(preview.renamedKeys).toEqual({ "element:einkauf.ablage": "element:ablage" });
      // The diff applies the renamed keys: one changed element with a key change.
      expect(preview.changes.added).toEqual([]);
      expect(preview.changes.removed).toEqual([]);
      expect(preview.changes.changed.find((entry) => entry.key === "element:ablage")).toEqual({
        key: "element:ablage",
        kind: "system",
        fields: expect.arrayContaining([
          {
            type: "value",
            path: ["key"],
            before: "element:einkauf.ablage",
            after: "element:ablage",
          },
        ]),
      });
      expect(preview.files).toEqual([
        { path: SYSTEMS, change: "modified" },
        { path: EINKAUF, change: "modified" },
      ]);
      expect(preview.canSubmit).toBe(true);

      const answer = await commitOf(server.app, expert.cookie, "main", [promoteAblage], preview);
      expect(answer.status).toBe(200);
      const commit = answer.body.commit as string;
      const message = await messageOf(fixture, commit);
      expect(message.split("\n")[0]).toBe("Review edit to main: promoteLocal");
      expect(gitTrailers(message)).toBe(
        "C4visual-Origin: review\nC4visual-Renamed-Key: element:einkauf.ablage -> element:ablage\n",
      );
      expect(await server.app.models.readFile(commit, SYSTEMS)).toContain('system ablage "Ablage"');
      expect(await server.app.models.readFile(commit, EINKAUF)).not.toContain("local system");
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a promote sent as a new proposal: origin review, the Renamed-Key trailer, main kept",
    async () => {
      const fixture = await setup();
      const { server, main } = fixture;
      const expert = await sessionFor(server, [{ role: "expert" }]);

      const answer = await proposeOf(server.app, expert.cookie, main, "Ablage übernehmen", [
        promoteAblage,
      ]);
      expect(answer.status, JSON.stringify(answer.body)).toBe(201);
      const proposal = ProposalSummary.parse(answer.body);
      expect(proposal).toMatchObject({
        title: "Ablage übernehmen",
        origin: "review",
        target: "main",
        base: main,
        touchesCatalog: true,
      });
      const message = await messageOf(fixture, proposal.head);
      expect(message.split("\n")[0]).toBe("Ablage übernehmen");
      expect(gitTrailers(message)).toBe(
        "C4visual-Origin: review\nC4visual-Renamed-Key: element:einkauf.ablage -> element:ablage\n",
      );
      expect(await server.app.models.readFile(proposal.head, SYSTEMS)).toContain(
        'system ablage "Ablage"',
      );
      // No commit on main: it stays where it was until the proposal is merged.
      expect(await server.app.models.resolve("main")).toBe(main);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a map sent as a new proposal: origin review and the Renamed-Key trailer",
    async () => {
      const fixture = await setup();
      const { server, main } = fixture;
      const expert = await sessionFor(server, [{ role: "expert" }]);

      const answer = await proposeOf(server.app, expert.cookie, main, "Ablage dem DMS zuordnen", [
        mapToDms,
      ]);
      expect(answer.status, JSON.stringify(answer.body)).toBe(201);
      const proposal = ProposalSummary.parse(answer.body);
      expect(proposal).toMatchObject({ origin: "review", departments: ["org:einkauf"] });
      expect(gitTrailers(await messageOf(fixture, proposal.head))).toBe(
        "C4visual-Origin: review\nC4visual-Renamed-Key: element:einkauf.ablage -> element:dms\n",
      );
      expect(await server.app.models.resolve("main")).toBe(main);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "on a proposal ref the commit is appended to the open proposal, its operations stored",
    async () => {
      const fixture = await setup();
      const { server, main } = fixture;
      const expert = await sessionFor(server, [{ role: "expert" }]);
      const keyuser = await userWith(server, [{ role: "keyuser", department: "vertrieb" }]);
      // The KeyUser's proposal from files, written without the service.
      const proposal = {
        number: 1,
        ref: "proposal/1",
        head: await seedProposal(server, {
          number: 1,
          base: main,
          files: { [VERTRIEB]: VERTRIEB_TEXT.replace("Innendienst", "Innen") },
          createdBy: keyuser,
          title: "Disponent",
          author: { name: "Key User", email: "key@example.invalid" },
        }),
      };

      const preview = EditPreview.parse(
        (await previewOf(server.app, expert.cookie, proposal.ref, [addDisponent])).body,
      );
      expect(preview.baseCommit).toBe(proposal.head);
      // The append takes the plan's compile (`staged`): the save compiles once, in the plan.
      const overlays = vi.spyOn(server.app.models, "compileOverlay");
      const answer = await commitOf(
        server.app,
        expert.cookie,
        proposal.ref,
        [addDisponent],
        preview,
      );
      expect(answer.status).toBe(200);
      expect(overlays).not.toHaveBeenCalled();
      overlays.mockRestore();
      expect(answer.body).toEqual({
        ref: proposal.ref,
        commit: expect.any(String),
        parent: proposal.head,
      });
      const detail = await server.app.proposals.get(proposal.number);
      expect(detail?.head).toBe(answer.body.commit);
      expect(detail?.events.at(-1)).toMatchObject({ type: "committed" });
      expect(gitTrailers(await messageOf(fixture, answer.body.commit as string))).toBe(
        "C4visual-Origin: form\n",
      );
      expect(await server.app.models.resolve("main")).toBe(main);
      // The operations are stored with the new commit, as the create through
      // `proposeOperations` stores its own; this proposal from files had none before.
      expect(await loadProposalOperations(server.db, proposal.number)).toEqual([
        {
          commit: answer.body.commit,
          operations: [addDisponent],
          summaries: preview.summaries,
          extraPaths: [],
        },
      ]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a proposal branch nobody registered takes no edits, and its preview says so",
    async () => {
      const { server, main } = await setup();
      const expert = await sessionFor(server, [{ role: "expert" }]);
      await branchAt(server, "proposal/stray", main);
      const strayPreview = await previewOf(server.app, expert.cookie, "proposal/stray", [
        addDisponent,
      ]);
      expect([strayPreview.status, strayPreview.body.code]).toEqual([409, "proposal_not_open"]);
      // Refused before any plan: the hash is never compared.
      const stray = await commitOf(server.app, expert.cookie, "proposal/stray", [addDisponent], {
        baseCommit: main,
        planHash: "0".repeat(64),
      });
      expect([stray.status, stray.body.code]).toEqual([409, "proposal_not_open"]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a plan's staged compile is the one compileOverlay makes of its changes, so an append commits the same",
    async () => {
      // `ProposalService.append` reads of a compile only `StagedCompile`'s fields: with
      // `stagedOf(plan)` (commitEdits on a proposal ref) it commits what it would commit
      // after its own `compileOverlay` of the plan's changes on the plan's head.
      const { server, main } = await setup();
      for (const operations of [[addDisponent], [mapToDms], [promoteAblage, addAussendienst]]) {
        const plan = await planEdits(server.app.models, main, operations);
        const overlay = await server.app.models.compileOverlay(main, plan.changes, {
          renamedKeys: plan.applied.renamedKeys,
        });
        if (overlay === null) throw new Error("no main");
        const { baseCommit, changes, gate, result } = overlay;
        expect(stagedOf(plan)).toEqual({ baseCommit, changes, gate, result });
      }
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a proposal head that keeps moving ends as proposal_changed after the last attempt",
    async () => {
      // `commitEdits` itself, with a proposal service whose every append loses its
      // compare-and-swap: each attempt re-plans (same hash), and the last loss is the answer.
      const { server, main } = await setup();
      await branchAt(server, "proposal/7", main);
      let appends = 0;
      const proposals = {
        refLabels: async () => new Map([["proposal/7", { number: 7, title: "Disponent" }]]),
        authorizeAppend: async () => ({ head: main, target: "main", mergeBase: main }),
        append: async () => {
          appends += 1;
          throw new ApiProblem("proposal_changed", "#7 moved");
        },
      } as unknown as ProposalService;
      const planned = commitPreviewOf(await planEdits(server.app.models, main, [addDisponent]));
      const answer = commitEdits(
        { models: server.app.models, proposals, limits: { maxBytes: 1_000_000, maxFiles: 100 } },
        {
          principal: principalFromAuth(
            { userId: "expert", role: "expert", departments: [] },
            "rest",
          ),
          transport: "rest",
          ref: "proposal/7",
          operations: [addDisponent],
          expectedHead: main,
          planHash: planned.planHash,
          author: { name: "Expert", email: "expert@example.invalid" },
        },
      );
      await expect(answer).rejects.toMatchObject({ code: "proposal_changed" });
      expect(appends).toBe(EDIT_COMMIT_ATTEMPTS);
    },
    UPLOAD_TIMEOUT,
  );
});

// The ADR-0026 exception: a KeyUser's `setMaintainedBy` may reach the catalog file of the group,
// for the KeyUser's own department and with no other edit in that file or another catalog file.

const MASTERDATA = "catalog/masterdata.c4v";

const KUNDE_MASTERDATA = `masterData kunde "Kundenstamm" {
  group kontakt "Kontaktdaten" {
    leading erp
  }
}
`;

const vertriebMaintains: EditOperation = {
  op: "setMaintainedBy",
  group: "data:kunde.kontakt",
  department: "org:vertrieb",
  maintains: true,
};

const einkaufMaintains: EditOperation = { ...vertriebMaintains, department: "org:einkauf" };

const seededKunde = useSeededRepository(
  [{ ref: "main", parent: null, files: { ...BASE, [MASTERDATA]: KUNDE_MASTERDATA } }],
  { answerRepeats: true },
);

describe("setMaintainedBy scope (ADR-0026)", () => {
  test(
    "vertrieb on kunde.kontakt is allowed; einkauf is refused; another catalog edit is refused",
    async () => {
      const { server, main } = await setup({}, seededKunde);
      const vertrieb = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);

      const own = await previewOf(server.app, vertrieb.cookie, "main", [vertriebMaintains]);
      expect(own.status).toBe(200);
      const preview = EditPreview.parse(own.body);
      expect(preview).toMatchObject({
        baseCommit: main,
        files: [{ path: MASTERDATA, change: "modified" }],
        canSubmit: true,
        summaries: [{ op: "setMaintainedBy" }],
      });

      // Another department's maintenance is outside the Vertrieb KeyUser's scope.
      const foreign = await previewOf(server.app, vertrieb.cookie, "main", [einkaufMaintains]);
      expect([foreign.status, foreign.body.code, foreign.body.details]).toEqual([
        403,
        "forbidden",
        { reason: "department", paths: [MASTERDATA] },
      ]);

      // Another edit of the same catalog file, or of another catalog file, refuses the batch.
      const sameFile = await previewOf(server.app, vertrieb.cookie, "main", [
        vertriebMaintains,
        { op: "setDescription", element: "data:kunde", description: "Alle Kunden" },
      ]);
      expect([sameFile.status, sameFile.body.code, sameFile.body.details]).toEqual([
        403,
        "forbidden",
        { reason: "department", paths: [MASTERDATA] },
      ]);
      const otherFile = await previewOf(server.app, vertrieb.cookie, "main", [
        vertriebMaintains,
        { op: "setDescription", element: "element:erp", description: "Das ERP" },
      ]);
      expect([otherFile.status, otherFile.body.code, otherFile.body.details]).toEqual([
        403,
        "forbidden",
        { reason: "department", paths: [SYSTEMS] },
      ]);
      // With an edit of the department's own file it stays allowed.
      const withOwn = await previewOf(server.app, vertrieb.cookie, "main", [
        vertriebMaintains,
        addDisponent,
      ]);
      expect(withOwn.status).toBe(200);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a vertrieb proposal from operations over REST; einkauf and a wider edit are refused",
    async () => {
      const { server, main } = await setup({}, seededKunde);
      const vertrieb = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
      const propose = (operations: readonly EditOperation[]) =>
        post(server.app, vertrieb.cookie, "/api/v1/proposals", {
          source: "operations",
          title: "Pflege Kontaktdaten",
          target: "main",
          base: main,
          operations,
        });

      const created = await propose([vertriebMaintains]);
      expect(created.status).toBe(201);
      // Listed under the department its setMaintainedBy names.
      expect(created.body).toMatchObject({ touchesCatalog: true, departments: ["org:vertrieb"] });
      const head = created.body.head as string;
      expect(await server.app.models.readFile(head, MASTERDATA)).toContain(
        "    leading erp\n    maintainedBy vertrieb\n",
      );

      const foreign = await propose([einkaufMaintains]);
      expect([foreign.status, foreign.body.code, foreign.body.details]).toEqual([
        403,
        "forbidden",
        { reason: "department", paths: [MASTERDATA] },
      ]);
      const wider = await propose([
        vertriebMaintains,
        { op: "setDescription", element: "data:kunde", description: "Alle Kunden" },
      ]);
      expect([wider.status, wider.body.code, wider.body.details]).toEqual([
        403,
        "forbidden",
        { reason: "department", paths: [MASTERDATA] },
      ]);
    },
    UPLOAD_TIMEOUT,
  );

  test(
    "a vertrieb proposal from operations from the interview; einkauf is refused",
    async () => {
      const { server, main } = await setup({}, seededKunde);
      // Ready first, as a session's request would make it: the startup reconcile runs before.
      await server.app.ready();
      // The interview: a grant-only principal of Vertrieb over the interview transport.
      const deps = {
        models: server.app.models,
        proposals: server.app.proposals,
        limits: { maxBytes: 1_000_000, maxFiles: 100 },
      };
      const invitee = await userWith(server, []);
      const grants: Grant[] = [
        { actions: ["read", "propose"], department: "vertrieb", transport: "interview" },
      ];
      const interview = {
        author: { name: "Vera Vertrieb", email: "vera@example.invalid" },
        target: "main",
        base: main,
        title: "Interview Vertrieb",
        origin: "interview" as const,
        transport: "interview" as const,
        principal: principalFromAuth(
          { userId: invitee, role: null, departments: [], grants },
          "interview",
        ),
      };
      const drafted = await proposeOperations(deps, {
        ...interview,
        operations: [vertriebMaintains, addDisponent],
      });
      expect(drafted).toMatchObject({ origin: "interview", departments: ["org:vertrieb"] });
      await expect(
        proposeOperations(deps, { ...interview, operations: [einkaufMaintains] }),
      ).rejects.toMatchObject({ code: "forbidden" });
    },
    UPLOAD_TIMEOUT,
  );
});

test(
  "ordinary edit routes reject interview fallback and forged trusted context before changing main",
  async () => {
    const { server, main } = await setup();
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const fallback = {
      op: "writeDepartmentText",
      path: VERTRIEB,
      mode: "append",
      text: 'department vertrieb { role new_role "New" }',
    };
    for (const [index, payload] of [
      { operations: [fallback] },
      { operations: [fallback], interview: { department: "org:vertrieb" } },
      {
        operations: [addDisponent],
        interview: { department: "org:vertrieb", createdPaths: [VERTRIEB] },
      },
      { operations: [addDisponent], options: { interview: { department: "org:vertrieb" } } },
    ].entries()) {
      const response = await server.app.inject({
        method: "POST",
        url: "/api/v1/refs/main/edits/preview",
        headers: { cookie: expert.cookie },
        payload,
      });
      expect([response.statusCode, response.json().code]).toEqual(
        index === 0 ? [422, "invalid_edit"] : [400, "bad_request"],
      );
    }
    expect(await server.app.models.resolve("main")).toBe(main);
  },
  UPLOAD_TIMEOUT,
);

test(
  "a KeyUser proposes who answers for a process of the own department, and for no other",
  async () => {
    const { server, main } = await setup();
    const process = (id: string, status = "") => `\n  process ${id} "Probe" {${status}}\n`;
    const head = await commitDirect(server, "main", main, {
      [EINKAUF]: `${EINKAUF_TEXT}\ndepartment einkauf {${process("fremd")}}\n`,
      [VERTRIEB]: `${VERTRIEB_TEXT}\ndepartment vertrieb {${process("eigen", ' properties { review_status "draft" } ')}}\n`,
    });
    const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
    const owner = (element: string, key = "business_owner") =>
      ({ op: "setProperty", element, key, value: "Vertriebsleitung" }) as never;
    const foreign = await previewOf(server.app, keyuser.cookie, "main", [owner("process:fremd")]);
    expect([foreign.status, foreign.body.code]).toEqual([403, "forbidden"]);
    // Not past the rules for the review status and for archiving.
    for (const key of ["review_status", "lifecycle"]) {
      const around = await previewOf(server.app, keyuser.cookie, "main", [
        owner("process:eigen", key),
      ]);
      expect([around.status, around.body.code], key).toEqual([400, "bad_request"]);
    }
    const own = await previewOf(server.app, keyuser.cookie, "main", [owner("process:eigen")]);
    expect(own.status).toBe(200);
    const preview = EditPreview.parse(own.body);
    expect(preview).toMatchObject({ canSubmit: true, introduced: [], files: [{ path: VERTRIEB }] });
    const commit = await commitOf(
      server.app,
      keyuser.cookie,
      "main",
      [owner("process:eigen")],
      preview,
    );
    expect([commit.status, commit.body.code]).toEqual([403, "forbidden"]);
    const propose = (id: string) =>
      proposeOf(server.app, keyuser.cookie, head, "Verantwortliche angeben", [owner(id)]);
    expect((await propose("process:fremd")).status).toBe(403);
    const proposed = await propose("process:eigen");
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
    expect(await server.app.models.readFile(proposed.body.head as string, VERTRIEB)).toContain(
      'properties { review_status "draft" business_owner "Vertriebsleitung" }',
    );
    expect(await server.app.models.resolve("main")).toBe(head);
  },
  UPLOAD_TIMEOUT,
);

test(
  "new metadata operations authorize their actual department paths without moving process ownership",
  async () => {
    const { server, main } = await setup();
    const head = await commitDirect(server, "main", main, {
      [EINKAUF]: `${EINKAUF_TEXT}\ndepartment einkauf { process meta_probe "Probe" {} }\n`,
    });
    const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
    for (const operation of [
      { op: "setProcessCategory", process: "process:meta_probe", category: "support" },
      { op: "setDepartmentPartOf", department: "org:einkauf", partOf: "org:vertrieb" },
    ] as const) {
      const rejected = await previewOf(server.app, keyuser.cookie, "main", [operation]);
      expect([rejected.status, rejected.body.code]).toEqual([403, "forbidden"]);
      expect(rejected.body.details).toMatchObject({ paths: [EINKAUF] });
    }
    const own = await previewOf(server.app, keyuser.cookie, "main", [
      { op: "setDepartmentPartOf", department: "org:vertrieb", partOf: "org:einkauf" },
    ]);
    expect(own.status).toBe(200);
    expect(EditPreview.parse(own.body).canSubmit).toBe(true);
    expect(EditPreview.parse(own.body).names["org:einkauf"]).toBe("Einkauf");
    const cycle = await previewOf(server.app, keyuser.cookie, "main", [
      { op: "setDepartmentPartOf", department: "org:vertrieb", partOf: "org:vertrieb" },
    ]);
    expect(cycle.status).toBe(200);
    expect(EditPreview.parse(cycle.body)).toMatchObject({
      canSubmit: false,
      introduced: expect.arrayContaining([
        expect.objectContaining({ code: "C4V-ORG-001", severity: "error" }),
      ]),
    });
    expect(await server.app.models.resolve("main")).toBe(head);
  },
  UPLOAD_TIMEOUT,
);
