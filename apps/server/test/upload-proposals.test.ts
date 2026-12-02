import { ProposalSummary, type TokenScope, UploadPreview } from "@c4visual/api-contract";
import { type GitWorkspace, processGitRunner } from "@c4visual/workspace";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { describe, expect, test, vi } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { roleAssignments } from "../src/db/schema.ts";
import type { RefUpdateEvent } from "../src/write/audit.ts";
import {
  proposalCommit,
  refsOf,
  seedProposal,
  useSeededRepository,
  writeCommit,
  writeCommits,
} from "./git-seed.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { filesBody, UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// KeyUser uploads become proposals (ADR-0021: KeyUsers always propose; ADR-0023: one writer):
// stage as a keyuser within the department scope, propose onto main or a scenario (a new
// proposal on the staged base, origin upload, the staged compile reused) or onto a proposal ref
// (one more commit, compare-and-swap on the staged head). Over REST on real git and PGlite. The
// repositories are seeded once per file (one git fast-import each) and the app and the compiler
// warmed up in `beforeAll`, so a test does at most one write.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true });

const VERTRIEB = (name = "Vertrieb") => `department vertrieb "${name}" {\n  uses erp\n}\n`;
const EINKAUF = 'department einkauf "Einkauf" {\n  uses erp\n}\n';
const VERTRIEB_FILE = "departments/vertrieb/vertrieb.c4v";

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
  "departments/einkauf/einkauf.c4v": EINKAUF,
  [VERTRIEB_FILE]: VERTRIEB(),
};

/** A session cookie or an API token. */
type Credentials = { readonly cookie: string } | { readonly token: string };

/** The first commit of open proposal #1 (on `main`, {@link openProposal}). */
const PROPOSAL_FILES = { [VERTRIEB_FILE]: VERTRIEB("V1") };
const PROPOSAL_TITLE = "Vertrieb umbenannt";

const SCENARIO = "scenario/erp-2027";
const PLM = 'system plm "PLM" {\n  category plm\n}\n';

const seeded = {
  base: useSeededRepository([{ ref: "main", parent: null, files: BASE }]),
  /** No commit: `HEAD` names a `main` that does not exist yet. */
  empty: useSeededRepository([]),
  /** `main` and the branch of proposal #1 with its one commit. */
  proposal: useSeededRepository([
    { ref: "main", parent: null, files: BASE },
    proposalCommit({
      number: 1,
      parent: 0,
      files: PROPOSAL_FILES,
      title: PROPOSAL_TITLE,
      origin: "upload",
    }),
  ]),
  /** `main` and `scenario/erp-2027` one commit ahead of it. */
  scenario: useSeededRepository([
    { ref: "main", parent: null, files: BASE },
    { ref: SCENARIO, parent: 0, files: { "catalog/plm.c4v": PLM } },
  ]),
};

interface Answer {
  readonly status: number;
  readonly body: Record<string, unknown> & { code?: string; details?: Record<string, unknown> };
}

async function post(
  app: FastifyInstance,
  url: string,
  credentials: Credentials,
  payload: object = {},
): Promise<Answer> {
  const headers: Record<string, string> =
    "cookie" in credentials
      ? { cookie: credentials.cookie }
      : { authorization: `Bearer ${credentials.token}` };
  const response = await app.inject({ method: "POST", url, headers, payload });
  return { status: response.statusCode, body: response.json() };
}

const uploads = (ref: string) => `/api/v1/refs/${encodeURIComponent(ref)}/uploads`;

/** Stages `files` onto `ref`. */
function stage(
  server: TestServer,
  credentials: Credentials,
  ref: string,
  files: Record<string, string>,
): Promise<Answer> {
  return post(server.app, uploads(ref), credentials, filesBody(files));
}

/** Proposes the staged upload `id` of `ref`. */
function propose(
  server: TestServer,
  credentials: Credentials,
  ref: string,
  id: unknown,
  body: object = { title: "Vertrieb umbenannt" },
): Promise<Answer> {
  return post(server.app, `${uploads(ref)}/${String(id)}/propose`, credentials, body);
}

interface Fixture {
  readonly server: TestServer;
  readonly repository: GitWorkspace;
  readonly audit: RefUpdateEvent[];
  /** Seeds `files` onto `ref` with one git process (nothing compiled); returns the commit. */
  commitTo(ref: string, parent: string | null, files: Record<string, string>): Promise<string>;
  session(
    grants: ReadonlyArray<{ role: "viewer" | "keyuser" | "expert" | "admin"; department?: string }>,
  ): Promise<{ cookie: string; userId: string }>;
  token(userId: string, scopes: readonly TokenScope[]): Promise<{ token: string }>;
  /** The commits of the file's seed that the copy holds. */
  readonly seeded: readonly string[];
}

/**
 * A server whose `main` holds `BASE` (`seed` `base`, the default; `proposal`: with the branch of
 * proposal #1; `scenario`: with `scenario/erp-2027` one commit ahead of `main`), or none
 * (`empty`): a copy of a repository seeded once for the file.
 */
async function setup(
  options: { seed?: keyof typeof seeded } = {},
): Promise<Fixture & { readonly main: string | null }> {
  const audit: RefUpdateEvent[] = [];
  const seed = seeded[options.seed ?? "base"]();
  const { repoPath, workspace: repository } = await seed.copy();
  const server = await startServer({
    config: { repoPath },
    deps: {
      recordAudit: async (event) => void (event.type === "ref-update" && audit.push(event)),
      workspace: repository,
    },
  });
  return {
    server,
    repository,
    audit,
    main: seed.commits[0] ?? null,
    seeded: seed.commits,
    commitTo: (ref, parent, files) => writeCommit(repoPath, { ref, parent, files }),
    // Ready first (sessionFor): the startup reconcile would delete rows seeded before it.
    session: (grants) => sessionFor(server, grants),
    token: async (userId, scopes) => {
      const { token } = await createApiToken(server.db, {
        userId,
        name: "test",
        expiresInDays: 1,
        scopes,
      });
      return { token };
    },
  };
}

describe("stage and propose as a keyuser", () => {
  test("a keyuser stages its department's files and proposes them; commit stays expert", async () => {
    const fixture = await setup();
    const { server, repository } = fixture;
    const keyuser = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const files = { [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service") };

    const staged = await stage(server, keyuser, "main", files);
    expect(staged.status, JSON.stringify(staged.body)).toBe(201);
    const preview = UploadPreview.parse(staged.body);
    expect(preview).toMatchObject({ ref: "main", baseCommit: fixture.main, canCommit: true });
    expect(preview.files).toEqual([{ path: VERTRIEB_FILE, change: "modified" }]);

    // The route roles: commitUpload stays expert (ADR-0021: KeyUsers always propose).
    const committed = await post(server.app, `${uploads("main")}/${preview.id}/commit`, keyuser);
    expect(committed).toMatchObject({ status: 403, body: { code: "forbidden" } });

    const compiles = vi.spyOn(server.app.models, "compileOverlay");
    const proposed = await propose(server, keyuser, "main", preview.id, {
      title: "Vertrieb umbenannt",
      description: "Neuer Name laut Organigramm",
    });
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
    // The staged compile is reused: proposing compiles nothing.
    expect(compiles).not.toHaveBeenCalled();
    compiles.mockRestore();
    const proposal = ProposalSummary.parse(proposed.body);
    expect(proposal).toMatchObject({
      title: "Vertrieb umbenannt",
      status: "open",
      origin: "upload",
      target: "main",
      ref: `proposal/${proposal.number}`,
      departments: ["org:vertrieb"],
      touchesCatalog: false,
      createdBy: { id: keyuser.userId },
      base: fixture.main,
      stale: false,
    });
    const head = await repository.readCommit(proposal.head);
    expect(head?.parents).toEqual([fixture.main]);
    expect(head?.message).toContain("C4visual-Origin: upload");
    expect((await repository.readFiles(proposal.head)).get(VERTRIEB_FILE)).toBe(
      files[VERTRIEB_FILE],
    );
    // main is untouched; the new branch was audited once, `old: null` → the commit.
    expect(await repository.resolve("main")).toBe(fixture.main);
    expect(fixture.audit.map((event) => [event.origin, event.ref, event.old, event.new])).toEqual([
      ["upload", proposal.ref, null, proposal.head],
    ]);
    // The detail carries the description; the upload is used up.
    const detail = await server.app.inject({
      method: "GET",
      url: `/api/v1/proposals/${proposal.number}`,
      headers: { cookie: keyuser.cookie },
    });
    expect(detail.json()).toMatchObject({ description: "Neuer Name laut Organigramm" });
    const again = await propose(server, keyuser, "main", preview.id);
    expect(again).toMatchObject({ status: 404, body: { code: "upload_not_found" } });
  });

  test("viewers stage nothing; the department scope is checked at stage and at propose", async () => {
    const fixture = await setup();
    const { server } = fixture;
    const viewer = await fixture.session([{ role: "viewer" }]);
    const files = { [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service") };
    expect(await stage(server, viewer, "main", files)).toMatchObject({
      status: 403,
      body: { code: "forbidden", message: "Requires role keyuser" },
    });

    const einkauf = await fixture.session([{ role: "keyuser", department: "einkauf" }]);
    const catalog = { "catalog/systems.c4v": `${BASE["catalog/systems.c4v"]}\n` };
    for (const outside of [files, catalog]) {
      expect(await stage(server, einkauf, "main", outside)).toMatchObject({
        status: 403,
        body: { code: "forbidden", details: { reason: "department" } },
      });
    }

    // Staged in scope, then the department grant moves before the proposal.
    const keyuser = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const staged = await stage(server, keyuser, "main", files);
    expect(staged.status).toBe(201);
    await server.db
      .update(roleAssignments)
      .set({ department: "einkauf" })
      .where(and(eq(roleAssignments.userId, keyuser.userId), eq(roleAssignments.role, "keyuser")));
    expect(await propose(server, keyuser, "main", staged.body.id)).toMatchObject({
      status: 403,
      body: { code: "forbidden", details: { reason: "department" } },
    });
    expect(await fixture.repository.listBranches()).toEqual([
      expect.objectContaining({ name: "main" }),
    ]);
  });

  test("a proposal on a moved branch is stale, not refused; titles are checked", async () => {
    const fixture = await setup();
    const { server } = fixture;
    const keyuser = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const staged = await stage(server, keyuser, "main", {
      [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service"),
    });
    expect(staged.status).toBe(201);
    const moved = await fixture.commitTo("main", fixture.main, {
      "departments/einkauf/einkauf.c4v": `${EINKAUF}\n`,
    });

    for (const body of [{}, { description: "ohne Titel" }]) {
      expect(await propose(server, keyuser, "main", staged.body.id, body)).toMatchObject({
        status: 400,
        body: { code: "bad_request" },
      });
    }
    // A refusal before the write keeps the upload.
    const proposed = await propose(server, keyuser, "main", staged.body.id);
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
    expect(ProposalSummary.parse(proposed.body)).toMatchObject({
      base: fixture.main,
      stale: true,
    });
    expect(await fixture.repository.resolve("main")).toBe(moved);
  });

  test("a scenario deleted and created again with git alone: base-not-on-target uses the upload up", async () => {
    const fixture = await setup({ seed: "scenario" });
    const { server, repository } = fixture;
    const keyuser = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const scenarioHead = fixture.seeded[1] as string;
    const staged = await stage(server, keyuser, SCENARIO, {
      [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service"),
    });
    expect(staged.status, JSON.stringify(staged.body)).toBe(201);
    expect(staged.body.baseCommit).toBe(scenarioHead);
    // Outside the app: the branch goes, and a new one of the same name starts from main.
    await processGitRunner.run("git", fixture.repository.gitDir, [
      "update-ref",
      "-d",
      `refs/heads/${SCENARIO}`,
      scenarioHead,
    ]);
    const recreated = await fixture.commitTo(SCENARIO, fixture.main, {
      "catalog/qm.c4v": 'system qm "QM" {\n  category qm\n}\n',
    });

    expect(await propose(server, keyuser, SCENARIO, staged.body.id)).toMatchObject({
      status: 422,
      body: { code: "invalid_changes", details: { reason: "base-not-on-target" } },
    });
    // No retry of the same upload can pass: it is gone, and nothing was written.
    expect(await propose(server, keyuser, SCENARIO, staged.body.id)).toMatchObject({
      status: 404,
      body: { code: "upload_not_found" },
    });
    expect(await repository.resolve(SCENARIO)).toBe(recreated);
    const refs = await refsOf(fixture.repository.gitDir);
    expect([...refs.keys()].filter((ref) => ref.includes("proposal/"))).toEqual([]);
    expect(fixture.audit).toEqual([]);
  });

  test("errors and empty uploads are not proposed", async () => {
    const fixture = await setup();
    const { server } = fixture;
    const keyuser = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const broken = await stage(server, keyuser, "main", { [VERTRIEB_FILE]: "department {\n" });
    expect(broken.body.canCommit).toBe(false);
    expect(await propose(server, keyuser, "main", broken.body.id)).toMatchObject({
      status: 422,
      body: { code: "compile_errors" },
    });
    const same = await stage(server, keyuser, "main", { [VERTRIEB_FILE]: VERTRIEB() });
    expect(same.body.canCommit).toBe(false);
    expect(await propose(server, keyuser, "main", same.body.id)).toMatchObject({
      status: 422,
      body: { code: "invalid_upload", details: { reason: "no-changes" } },
    });
  });

  test("an empty main takes no proposal", async () => {
    const empty = await setup({ seed: "empty" });
    const first = await empty.session([{ role: "keyuser", department: "vertrieb" }]);
    const staged = await stage(empty.server, first, "main", BASE);
    // The department scope: a keyuser's upload into an empty main names catalog files.
    expect(staged).toMatchObject({ status: 403, body: { details: { reason: "department" } } });
    const own = await stage(empty.server, first, "main", { [VERTRIEB_FILE]: VERTRIEB() });
    expect(own.body.baseCommit).toBeNull();
    expect(await propose(empty.server, first, "main", own.body.id)).toMatchObject({
      status: 404,
      body: { code: "ref_not_found" },
    });
  });
});

describe("uploads onto proposal refs", () => {
  /**
   * Open proposal #1 by `createdBy` on `main` as the service would have written it: its branch
   * with one commit (in the file's seed `proposal`), the row and the `created` event (no compile).
   * Returns its head.
   */
  function openProposal(fixture: Fixture, base: string, createdBy: string): Promise<string> {
    return seedProposal(fixture.server, {
      number: 1,
      base,
      head: fixture.seeded[1] as string,
      files: PROPOSAL_FILES,
      title: PROPOSAL_TITLE,
      origin: "upload",
      createdBy,
    });
  }

  test("append with expectedHead = the staged head, reusing the staged compile", async () => {
    const fixture = await setup({ seed: "proposal" });
    const { server, repository } = fixture;
    const keyuser = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const created = await openProposal(fixture, fixture.main ?? "", keyuser.userId);

    const staged = await stage(server, keyuser, "proposal/1", { [VERTRIEB_FILE]: VERTRIEB("V2") });
    expect(staged.status, JSON.stringify(staged.body)).toBe(201);
    expect(staged.body).toMatchObject({ ref: "proposal/1", baseCommit: created });
    // A commit onto a proposal keeps its title, and is never a direct commit.
    expect(
      await propose(server, keyuser, "proposal/1", staged.body.id, { title: "Neu" }),
    ).toMatchObject({ status: 400, body: { code: "bad_request" } });
    const committed = await post(
      server.app,
      `${uploads("proposal/1")}/${String(staged.body.id)}/commit`,
      keyuser,
    );
    expect(committed.status).toBe(403);

    const compiles = vi.spyOn(server.app.models, "compileOverlay");
    const appended = await propose(server, keyuser, "proposal/1", staged.body.id, {});
    expect(appended.status, JSON.stringify(appended.body)).toBe(201);
    expect(compiles).not.toHaveBeenCalled();
    compiles.mockRestore();
    const summary = ProposalSummary.parse(appended.body);
    expect(summary).toMatchObject({ number: 1, title: "Vertrieb umbenannt", base: fixture.main });
    const head = await repository.readCommit(summary.head);
    expect(head?.parents).toEqual([created]);
    expect(head?.message).toContain("C4visual-Origin: upload");
    expect(fixture.audit.map((event) => [event.origin, event.ref, event.old])).toEqual([
      ["upload", "proposal/1", created],
    ]);
  });

  test("a proposal that moved since staging refuses the upload and uses it up", async () => {
    const fixture = await setup({ seed: "proposal" });
    const { server } = fixture;
    const keyuser = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const created = await openProposal(fixture, fixture.main ?? "", keyuser.userId);
    const staged = await stage(server, keyuser, "proposal/1", { [VERTRIEB_FILE]: VERTRIEB("V3") });
    expect(staged.body.baseCommit).toBe(created);
    await fixture.commitTo("proposal/1", created, { [VERTRIEB_FILE]: VERTRIEB("V4") });
    expect(await propose(server, keyuser, "proposal/1", staged.body.id, {})).toMatchObject({
      status: 409,
      body: { code: "proposal_changed" },
    });
    expect(await propose(server, keyuser, "proposal/1", staged.body.id, {})).toMatchObject({
      status: 404,
      body: { code: "upload_not_found" },
    });
  });

  test("only the author or a reviewer stages onto a proposal, the author in scope", async () => {
    // Both refusals come before any compile; the reviewer's stage compiles once.
    const fixture = await setup({ seed: "proposal" });
    const { server } = fixture;
    const author = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const colleague = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const expert = await fixture.session([{ role: "expert" }]);
    await openProposal(fixture, fixture.main ?? "", author.userId);

    const next = { [VERTRIEB_FILE]: VERTRIEB("V2") };
    expect(await stage(server, colleague, "proposal/1", next)).toMatchObject({
      status: 403,
      body: { code: "forbidden", details: { reason: "role" } },
    });
    // The author stays within the department.
    const catalog = { "catalog/systems.c4v": `${BASE["catalog/systems.c4v"]}\n` };
    expect(await stage(server, author, "proposal/1", catalog)).toMatchObject({
      status: 403,
      body: { details: { reason: "department" } },
    });
    // A reviewer may stage onto the proposal outside the department.
    const reviewed = await stage(server, expert, "proposal/1", catalog);
    expect(reviewed.status, JSON.stringify(reviewed.body)).toBe(201);
  });

  test("a proposal branch without an open proposal, or without a branch, is no target", async () => {
    const fixture = await setup();
    const { server } = fixture;
    const expert = await fixture.session([{ role: "expert" }]);
    const next = { [VERTRIEB_FILE]: VERTRIEB("V2") };
    // A proposal branch nobody registered.
    await writeCommits(fixture.server.repoPath, [
      { ref: "proposal/vertrieb-fix", at: fixture.main ?? "" },
    ]);
    expect(await stage(server, expert, "proposal/vertrieb-fix", next)).toMatchObject({
      status: 404,
      body: { code: "proposal_not_found" },
    });
    // No branch, as for a closed proposal.
    expect(await stage(server, expert, "proposal/999", next)).toMatchObject({
      status: 404,
      body: { code: "ref_not_found" },
    });
  });
});

describe("token scopes (ADR-0024)", () => {
  test("staging answers a [read] and a [read, propose] token alike; proposing needs propose", async () => {
    const fixture = await setup();
    const { server } = fixture;
    const keyuser = await fixture.session([{ role: "keyuser", department: "vertrieb" }]);
    const reader = await fixture.token(keyuser.userId, ["read"]);
    const proposer = await fixture.token(keyuser.userId, ["read", "propose"]);
    const files = { [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service") };

    const byReader = await stage(server, reader, "main", files);
    const byProposer = await stage(server, proposer, "main", files);
    expect([byReader.status, byProposer.status]).toEqual([201, 201]);
    // Outside the scope both get the same refusal, from the handler.
    const outside = { "catalog/systems.c4v": `${BASE["catalog/systems.c4v"]}\n` };
    const refusals = [
      await stage(server, reader, "main", outside),
      await stage(server, proposer, "main", outside),
    ];
    expect(refusals[0]).toEqual(refusals[1]);
    expect(refusals[0]).toMatchObject({ status: 403, body: { details: { reason: "department" } } });

    expect(await propose(server, reader, "main", byReader.body.id)).toMatchObject({
      status: 403,
      body: { code: "forbidden", details: { scope: "propose" } },
    });
    const proposed = await propose(server, proposer, "main", byProposer.body.id);
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
    expect(proposed.body).toMatchObject({ origin: "upload", createdBy: { id: keyuser.userId } });
  });

  test("an Expert [read, propose] token stages and proposes but never commits", async () => {
    const fixture = await setup();
    const { server } = fixture;
    const expert = await fixture.session([{ role: "expert" }]);
    const proposer = await fixture.token(expert.userId, ["read", "propose"]);
    const files = { "catalog/systems.c4v": 'system erp "ERP neu" {\n  category erp\n}\n' };
    const staged = await stage(server, proposer, "main", files);
    expect(staged.status, JSON.stringify(staged.body)).toBe(201);
    const committed = await post(
      server.app,
      `${uploads("main")}/${String(staged.body.id)}/commit`,
      proposer,
    );
    expect(committed).toMatchObject({
      status: 403,
      body: { code: "forbidden", details: { scope: "commit" } },
    });
    const proposed = await propose(server, proposer, "main", staged.body.id, {
      title: "ERP umbenannt",
    });
    expect(proposed.status, JSON.stringify(proposed.body)).toBe(201);
    expect(proposed.body).toMatchObject({ touchesCatalog: true, departments: [] });
    expect(await fixture.repository.resolve("main")).toBe(fixture.main);
  });
});
