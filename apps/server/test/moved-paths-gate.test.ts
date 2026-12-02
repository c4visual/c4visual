import {
  CompileErrorsDetails,
  type FileChanges,
  InvalidChangesDetails,
  MergeProposalResponse,
  ProposalReview,
  ProposalSummary,
} from "@c4visual/api-contract";
import { GitWorkspace } from "@c4visual/workspace";
import type { FastifyInstance } from "fastify";
import { describe, expect, test, vi } from "vitest";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// The editor's recorded moves in the write gate (ADR-0021 update 2026-11-12). The base has
// C4V-MD-002 (two leading systems for `material.dispo`) in `catalog/masterdata.c4v`. The editor
// moves that file to `catalog/stammdaten.c4v` and edits it in the same save, so the server's own
// pairing (`movedPathsOf`: identical content) finds no move and the inherited error would count
// as introduced at the new path. With the client's `movedPaths` the gate maps it onto the new
// path; an entry that pairs no deleted path with an upsert of a new path is refused before the
// gate (422 `invalid_changes` `invalid-moved-path`), and nothing is written. The proposal's
// commits record the moves in `C4visual-Moved-Path` trailers, so its review and its merge map them
// too (ADR-0021 update 2026-11-12 "merge gate").
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const MASTERDATA = (extra = "") =>
  `masterData material "Material" {\n  group dispo "Dispo" {\n    leading erp\n    leading plm\n  }\n}\n${extra}`;

/** A clean addition (it has its leading system): the edit of the moved file. */
const KUNDE = 'masterData kunde "Kunde" {\n  leading erp\n}\n';

const OLD = "catalog/masterdata.c4v";
const MOVED = "catalog/stammdaten.c4v";

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v":
    'system erp "ERP" {\n  category erp\n}\nsystem plm "PLM" {\n  category plm\n}\n',
  [OLD]: MASTERDATA(),
};

/** Moved and edited in one save: the new file has another text than the deleted one. */
const MOVE_AND_EDIT: FileChanges = {
  upsert: [{ path: MOVED, content: MASTERDATA(KUNDE) }],
  delete: [OLD],
};

const RECORDED = { [OLD]: MOVED } as const;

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

async function get(app: FastifyInstance, cookie: string, url: string): Promise<Answer> {
  const response = await app.inject({ method: "GET", url, headers: { cookie } });
  return { status: response.statusCode, body: response.json() };
}

/** `main` with BASE, committed as the test's Expert (a real user id: the audit log records it). */
async function seed(server: TestServer, userId: string): Promise<string> {
  const result = await server.app.models.commitFiles(
    {
      ref: "main",
      expectedParent: null,
      changes: {
        upsert: Object.entries(BASE).map(([path, content]) => ({ path, content })),
        delete: [],
      },
      author: { name: "Seed", email: "seed@example.invalid" },
      message: "Seed",
    },
    { origin: "upload", actor: { userId, tokenId: null, transport: "rest" } },
  );
  if (result.status !== "committed") throw new Error(result.status);
  return result.commit;
}

function introduced(answer: Answer): (string | undefined)[][] {
  return CompileErrorsDetails.parse(answer.body.details).introduced.map((d) => [
    d.code,
    d.target,
    d.source?.file,
  ]);
}

function expectRefused(answer: Answer, path: string): void {
  expect([answer.status, answer.body.code]).toEqual([422, "invalid_changes"]);
  expect(InvalidChangesDetails.parse(answer.body.details)).toEqual({
    reason: "invalid-moved-path",
    path,
  });
}

describe("the editor's recorded moves reach the write gate", () => {
  const startServer = useTestServer();

  test("commitChanges: a moved and edited file with an inherited error is not refused", async () => {
    const server = await startServer();
    const { cookie, userId } = await sessionFor(server, [{ role: "expert" }]);
    const base = await seed(server, userId);
    const url = "/api/v1/refs/main/commits";

    // Without the recorded move the inherited error counts as new at the new path.
    const unmapped = await post(server.app, cookie, url, {
      expectedParent: base,
      changes: MOVE_AND_EDIT,
      origin: "editor",
    });
    expect(unmapped).toMatchObject({ status: 422, body: { code: "compile_errors" } });
    expect(introduced(unmapped)).toEqual([["C4V-MD-002", "data:material.dispo", MOVED]]);
    expect(await server.app.models.resolve("main")).toBe(base);

    const committed = await post(server.app, cookie, url, {
      expectedParent: base,
      changes: MOVE_AND_EDIT,
      movedPaths: RECORDED,
      origin: "editor",
    });
    expect(committed.status).toBe(201);
    expect(committed.body.files).toEqual([
      { path: OLD, change: "deleted" },
      { path: MOVED, change: "added" },
    ]);
    const workspace = await GitWorkspace.open(server.repoPath);
    expect((await workspace.readCommit(committed.body.commit as string))?.message).toContain(
      `
C4visual-Moved-Path: ${OLD} -> ${MOVED}
`,
    );
  });

  test("createProposal and commitToProposal take the recorded move too", async () => {
    const server = await startServer();
    const { cookie, userId } = await sessionFor(server, [{ role: "expert" }]);
    const base = await seed(server, userId);

    const created = await post(server.app, cookie, "/api/v1/proposals", {
      title: "Stammdaten",
      target: "main",
      baseCommit: base,
      changes: MOVE_AND_EDIT,
      movedPaths: RECORDED,
      origin: "editor",
    });
    expect(created.status).toBe(201);
    const { number, head } = ProposalSummary.parse(created.body);

    // Moved back and edited again on the proposal head.
    const appended = await post(server.app, cookie, `/api/v1/proposals/${number}/commits`, {
      expectedHead: head,
      changes: { upsert: [{ path: OLD, content: MASTERDATA() }], delete: [MOVED] },
      movedPaths: { [MOVED]: OLD },
      origin: "editor",
    });
    expect(appended.status).toBe(200);
    const workspace = await GitWorkspace.open(server.repoPath);
    const appendedHead = ProposalSummary.parse(appended.body).head;
    expect((await workspace.readCommit(appendedHead))?.message).toContain(
      `
C4visual-Moved-Path: ${MOVED} -> ${OLD}
`,
    );
  });

  test("a movedPaths entry without a matching delete and upsert is refused", async () => {
    const server = await startServer();
    const { cookie, userId } = await sessionFor(server, [{ role: "expert" }]);
    const base = await seed(server, userId);
    const url = "/api/v1/refs/main/commits";
    const edit: FileChanges = {
      upsert: [{ path: OLD, content: MASTERDATA(KUNDE) }],
      delete: [],
    };

    // Onto a file the base has: an edit of that file, never the target of a move.
    const ontoExisting: FileChanges = {
      upsert: [{ path: "catalog/systems.c4v", content: `${BASE["catalog/systems.c4v"]}\n` }],
      delete: [OLD],
    };

    // `from` not deleted (the file is edited in place), `to` not upserted, `to` an existing file.
    for (const [movedPaths, changes, path] of [
      [{ [OLD]: MOVED }, edit, OLD],
      [{ [OLD]: "catalog/anders.c4v" }, MOVE_AND_EDIT, OLD],
      [{ [OLD]: "catalog/systems.c4v" }, ontoExisting, OLD],
    ] as const) {
      const answer = await post(server.app, cookie, url, {
        expectedParent: base,
        changes,
        movedPaths,
        origin: "editor",
      });
      expectRefused(answer, path);
    }
    expect(await server.app.models.resolve("main")).toBe(base);

    const proposed = await post(server.app, cookie, "/api/v1/proposals", {
      title: "Stammdaten",
      target: "main",
      baseCommit: base,
      changes: edit,
      movedPaths: RECORDED,
      origin: "editor",
    });
    expectRefused(proposed, OLD);
    const proposals = (await server.app.models.listRefs()).filter((ref) => ref.kind === "proposal");
    expect(proposals).toEqual([]);
  });

  test("the proposal's review and merge map the recorded move too", async () => {
    const server = await startServer();
    const { cookie, userId } = await sessionFor(server, [{ role: "expert" }]);
    const base = await seed(server, userId);

    const created = await post(server.app, cookie, "/api/v1/proposals", {
      title: "Stammdaten",
      target: "main",
      baseCommit: base,
      changes: MOVE_AND_EDIT,
      movedPaths: RECORDED,
      origin: "editor",
    });
    expect(created.status).toBe(201);
    const { number, head } = ProposalSummary.parse(created.body);
    const workspace = await GitWorkspace.open(server.repoPath);
    expect((await workspace.readCommit(head))?.message).toContain(
      `\nC4visual-Moved-Path: ${OLD} -> ${MOVED}\n`,
    );

    // The review rebuilds the change from both sides' files: the trailer keeps the inherited
    // error inherited at the new path.
    const reviewed = await get(server.app, cookie, `/api/v1/proposals/${number}/review`);
    expect(reviewed.status).toBe(200);
    const review = ProposalReview.parse(reviewed.body);
    expect(review).toMatchObject({ compared: "merge", canMerge: true });
    expect(review.diagnostics.introduced).toEqual([]);
    expect(review.files).toEqual([
      { path: OLD, change: "deleted" },
      { path: MOVED, change: "added" },
    ]);

    const merged = await post(server.app, cookie, `/api/v1/proposals/${number}/merge`, {
      expectedHead: head,
      expectedTargetHead: base,
    });
    expect(merged.status, JSON.stringify(merged.body)).toBe(200);
    const { commit } = MergeProposalResponse.parse(merged.body);
    expect(await server.app.models.resolve("main")).toBe(commit);
  });
});
