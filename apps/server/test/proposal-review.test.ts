import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { type ProposalOrigin, ProposalReview } from "@c4visual/api-contract";
import type { RenamedKeys } from "@c4visual/model";
import { type GitRunner, type GitWorkspace, processGitRunner } from "@c4visual/workspace";
import type { FastifyInstance } from "fastify";
import { describe, expect, test, vi } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { loadAuthContext } from "../src/auth/grants.ts";
import { type Principal, principalFromAuth } from "../src/auth/permissions.ts";
import type { CompileFunction } from "../src/model/model-service.ts";
import { archiveRefOf } from "../src/proposals/proposal-service.ts";
import { insertEvent, updateProposal } from "../src/proposals/store.ts";
import { withTrailers } from "../src/write/trailers.ts";
import { seedProposal, useSeededRepository, writeCommit } from "./git-seed.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { countingCompile, UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// The proposal review (ADR-0023 "Merge") over REST on real git and PGlite: what merging would
// change on the target head (a clean merge compiled from `git merge-tree`), the merge base against
// the head on conflicts (a `.bpmn` changed on both sides included, ADR-0025), the merge check,
// closed proposals from their archived head (and without it, after a partial restore), access,
// and the merge compile's cache and ETag.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const git = promisify(execFile);

const startServer = useTestServer({ warm: true, compiles: true });

const SYSTEMS = 'system erp "ERP" {\n  category erp\n}\n\nsystem crm "CRM" {\n  category crm\n}\n';
const VERTRIEB = (name = "Vertrieb", uses = "erp") =>
  `department vertrieb "${name}" {\n  uses ${uses}\n}\n`;
const EINKAUF = (name = "Einkauf") => `department einkauf "${name}" {\n  uses erp\n}\n`;
const VERTRIEB_FILE = "departments/vertrieb/vertrieb.c4v";
const EINKAUF_FILE = "departments/einkauf/einkauf.c4v";
const BPMN_FILE = "departments/vertrieb/o2c.bpmn";

const BPMN = (first = "Angebot", last = "Ende") => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="defs" targetNamespace="https://example.invalid/bpmn">
  <bpmn:process id="o2c" isExecutable="false">
    <bpmn:startEvent id="start" name="Start" />
    <bpmn:task id="angebot" name="${first}" />
    <bpmn:task id="auftrag" name="Auftrag" />
    <bpmn:task id="lieferung" name="Lieferung" />
    <bpmn:endEvent id="end" name="${last}" />
  </bpmn:process>
</bpmn:definitions>
`;

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": SYSTEMS,
  [EINKAUF_FILE]: EINKAUF(),
  [VERTRIEB_FILE]: VERTRIEB(),
};

const AUTHOR = { name: "Vera Vertrieb", email: "vera@example.invalid" };

// The forged rename of the user's report: `old` loses its error, `victim` gains one, and a
// trailer claims `old` became `victim` although both are declared before and after.
const masterData = (key: string, leading: boolean) =>
  `masterData ${key} "${key}" {\n${leading ? "  leading erp\n" : ""}}\n`;
const FORGED_BASE = `${masterData("old", false)}\n${masterData("victim", true)}`;
const FORGED_HEAD = `${masterData("old", true)}\n${masterData("victim", false)}`;
const FORGED_OLD = "data:old";
const FORGED_VICTIM = "data:victim";
const FORGED_RENAME: RenamedKeys = { [FORGED_OLD]: FORGED_VICTIM };

// Every test copies one of these: `main` holds BASE, or BASE and a `.bpmn`. Their copies
// answer repeated object reads from memory, but for `seededPrunable`'s: a test that prunes
// objects needs git's own answer for a commit that is gone, so its workspace keeps no memory of
// them either (the prune stands for a restore, which stops the server).
const BASE_SEED = [{ ref: "main", parent: null, files: BASE, author: AUTHOR }] as const;
const seededBase = useSeededRepository(BASE_SEED, { answerRepeats: true });
const seededPrunable = useSeededRepository(BASE_SEED);
const BPMN_SEED = [
  { ref: "main", parent: null, files: { ...BASE, [BPMN_FILE]: BPMN() }, author: AUTHOR },
] as const;
const seededWithBpmn = useSeededRepository(BPMN_SEED, { answerRepeats: true });
// For the test that counts the review's git processes: no repeat answered from memory.
const seededCounted = useSeededRepository(BPMN_SEED);

interface Fixture {
  readonly server: TestServer;
  readonly app: FastifyInstance;
  readonly repository: GitWorkspace;
  /** The head of `main` after the seed. */
  readonly main: string;
  /** A Vertrieb keyuser's principal and session. */
  readonly keyuser: Principal;
  readonly cookie: string;
  /**
   * Commits files onto a branch with git alone (one process, no gate), returns the commit. A
   * `message` replaces git-seed's default.
   */
  commitTo(
    ref: string,
    parent: string,
    files: Record<string, string>,
    message?: string,
  ): Promise<string>;
  /**
   * The keyuser's next proposal on the seeded `main` (or `base`), written as the service's create
   * leaves it but without the service (`seedProposal`: one git process instead of about twenty),
   * with the `C4visual-Renamed-Key` trailers of `renamedKeys`.
   */
  seedProposal(
    files: Record<string, string>,
    options?: {
      loose?: boolean;
      base?: string;
      renamedKeys?: RenamedKeys;
      origin?: ProposalOrigin;
    },
  ): Promise<{ number: number; head: string }>;
  /** `GET /api/v1/proposals/:number/review` with the keyuser's session (or `headers`). */
  review(
    number: number,
    headers?: Record<string, string>,
  ): Promise<{ status: number; body: unknown; etag: unknown }>;
}

async function setup(
  options: {
    compile?: CompileFunction;
    seed?: "bpmn" | "prunable" | "counted";
    runner?: GitRunner;
  } = {},
): Promise<Fixture> {
  const seeded = (
    options.seed === "bpmn"
      ? seededWithBpmn
      : options.seed === "prunable"
        ? seededPrunable
        : options.seed === "counted"
          ? seededCounted
          : seededBase
  )();
  const { repoPath, workspace: repository } = await seeded.copy({
    ...(options.seed === "prunable" ? { objectCacheBytes: 0 } : {}),
    ...(options.runner === undefined ? {} : { runner: options.runner }),
  });
  const server = await startServer({
    config: { repoPath },
    deps: {
      workspace: repository,
      ...(options.compile === undefined ? {} : { compile: options.compile }),
    },
  });
  const { app } = server;
  // Ready first (sessionFor): the startup reconcile would repair rows created before it.
  const session = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
  const [main] = seeded.commits as [string];
  const keyuser = principalFromAuth(
    await loadAuthContext(server.db, session.userId, "session"),
    "rest",
  );
  let proposals = 0;
  return {
    server,
    app,
    repository,
    main,
    keyuser,
    cookie: session.cookie,
    commitTo: (ref, parent, files, message) =>
      writeCommit(repoPath, {
        ref,
        parent,
        files,
        author: AUTHOR,
        ...(message === undefined ? {} : { message }),
      }),
    seedProposal: async (files, { loose = false, base = main, renamedKeys, origin } = {}) => {
      const number = ++proposals;
      const head = await seedProposal(server, {
        number,
        base,
        files,
        createdBy: keyuser.userId,
        author: AUTHOR,
        loose,
        ...(renamedKeys === undefined ? {} : { renamedKeys }),
        ...(origin === undefined ? {} : { origin }),
      });
      return { number, head };
    },
    review: async (number, headers = { cookie: session.cookie }) => {
      const response = await app.inject({
        method: "GET",
        url: `/api/v1/proposals/${number}/review`,
        headers,
      });
      return {
        status: response.statusCode,
        body: response.statusCode === 304 ? undefined : response.json(),
        etag: response.headers.etag,
      };
    },
  };
}

async function reviewOf(fixture: Fixture, number: number): Promise<ProposalReview> {
  const answer = await fixture.review(number);
  expect(answer.status, JSON.stringify(answer.body)).toBe(200);
  return ProposalReview.parse(answer.body);
}

describe("open proposals", () => {
  test("a target-side rename keeps raw proposal paths distinct from the clean merge paths", async () => {
    const fixture = await setup();
    const movedPath = "departments/vertrieb/moved.c4v";
    const { number, head } = await fixture.seedProposal({
      [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service"),
    });
    const renamed = await fixture.repository.commit({
      ref: "main",
      expectedParent: fixture.main,
      changes: { upsert: new Map([[movedPath, VERTRIEB()]]), delete: [VERTRIEB_FILE] },
      author: AUTHOR,
      message: "Move the target file without changing its content",
    });
    expect(renamed.status).toBe("committed");
    const review = await reviewOf(fixture, number);
    expect(review).toMatchObject({ compared: "merge", stale: true, mergeable: true, head });
    expect(review.files).toEqual([{ path: movedPath, change: "modified" }]);
    // Actual git merge-tree follows the rename; neither raw comparison commit has this path.
    expect(await fixture.repository.readFile(fixture.main, movedPath)).toBeNull();
    expect(await fixture.repository.readFile(head, movedPath)).toBeNull();
    expect(await fixture.repository.readFile(fixture.main, VERTRIEB_FILE)).toBe(VERTRIEB());
    expect(await fixture.repository.readFile(head, VERTRIEB_FILE)).toBe(
      VERTRIEB("Vertrieb und Service"),
    );
    expect(review).toHaveProperty("textFiles", [{ path: VERTRIEB_FILE, change: "modified" }]);
  });
  test("added roles carry bounded content and reference names through the authorized REST review", async () => {
    const fixture = await setup();
    const { number } = await fixture.seedProposal({
      [VERTRIEB_FILE]: `department vertrieb "Vertrieb" {
  uses erp
  role sales "Verkaufsberatung" {
    count 17
    uses erp "Angebote pflegen"
  }
}
`,
    });
    const response = await fixture.review(number);
    expect(response.status).toBe(200);
    const review = ProposalReview.parse(response.body);
    const role = review.addedElements?.items.find((item) => item.key === "role:vertrieb.sales");
    expect(role?.fields).toContainEqual({ path: ["count"], value: 17 });
    expect(role?.fields).toContainEqual({
      path: ["uses"],
      value: [{ purpose: "Angebote pflegen", target: "element:erp" }],
    });
    expect(review.names["element:erp"]).toBe("ERP");
    expect(JSON.stringify(review.addedElements)).not.toMatch(/\.c4v|provenance|selectionRange/);
    expect(response.etag).toMatch(/^"review\.v3\./);
    const repeated = await fixture.review(number, {
      cookie: fixture.cookie,
      "if-none-match": String(response.etag),
    });
    expect(repeated.status).toBe(304);
    // An old-shape ETag cannot hide the newly appended snapshot after deployment.
    for (const legacy of ["review.", "review.v2."]) {
      const old = await fixture.review(number, {
        cookie: fixture.cookie,
        "if-none-match": String(response.etag).replace("review.v3.", legacy),
      });
      expect(old.status).toBe(200);
    }
  });
  test("stale but clean: the target head against the merge result, canMerge", async () => {
    const fixture = await setup();
    const { number, head } = await fixture.seedProposal({
      [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service"),
    });
    // main moves on with a change the proposal does not touch.
    const target = await fixture.commitTo("main", fixture.main, {
      [EINKAUF_FILE]: EINKAUF("Einkauf und Logistik"),
    });

    const review = await reviewOf(fixture, number);
    expect(review).toMatchObject({
      number,
      status: "open",
      head,
      targetHead: target,
      mergeBase: fixture.main,
      stale: true,
      mergeable: true,
      conflicts: [],
      compared: "merge",
      from: target,
      // Only what the merge brings to the current target: main's own change is already there.
      files: [{ path: VERTRIEB_FILE, change: "modified" }],
      diagnostics: { introduced: [], resolved: [] },
      canMerge: true,
    });
    expect(review.diff.added).toEqual([]);
    expect(review.diff.removed).toEqual([]);
    const changed = review.diff.changed.map((entry) => entry.key);
    expect(changed).toHaveLength(1);
    expect(review.names[changed[0] as keyof typeof review.names]).toBe("Vertrieb und Service");
  });

  test("conflicting: the merge base against the head, the conflicts, no merge", async () => {
    const fixture = await setup();
    const { number, head } = await fixture.seedProposal({
      [VERTRIEB_FILE]: VERTRIEB("Vertrieb und Service"),
    });
    const target = await fixture.commitTo("main", fixture.main, {
      [VERTRIEB_FILE]: VERTRIEB("Vertrieb Inland"),
    });

    const review = await reviewOf(fixture, number);
    expect(review).toMatchObject({
      status: "open",
      head,
      targetHead: target,
      mergeBase: fixture.main,
      stale: true,
      mergeable: false,
      conflicts: [{ path: VERTRIEB_FILE, kind: "content" }],
      compared: "head",
      from: fixture.main,
      files: [{ path: VERTRIEB_FILE, change: "modified" }],
      canMerge: false,
    });
    expect(review.diff.changed).toHaveLength(1);
  });

  test("a .bpmn changed on both sides is one whole-file conflict (ADR-0025)", async () => {
    const fixture = await setup({ seed: "bpmn" });
    // Two edits that git merges line by line without a conflict.
    const { number } = await fixture.seedProposal({ [BPMN_FILE]: BPMN("Angebot", "Fertig") });
    await fixture.commitTo("main", fixture.main, { [BPMN_FILE]: BPMN("Anfrage", "Ende") });
    const clean = await fixture.repository.mergeTree("main", `proposal/${number}`);
    expect(clean.status).toBe("clean");

    const review = await reviewOf(fixture, number);
    expect(review).toMatchObject({
      mergeable: false,
      conflicts: [{ path: BPMN_FILE, kind: "content" }],
      compared: "head",
      files: [{ path: BPMN_FILE, change: "modified" }],
      canMerge: false,
    });
  });

  test("an error the merge introduces against the target head blocks the merge", async () => {
    const fixture = await setup();
    const { number } = await fixture.seedProposal({
      [VERTRIEB_FILE]: VERTRIEB("Vertrieb", "erp\n  uses crm"),
    });
    // main drops the CRM the proposal starts to use: each side is fine, the merge is not.
    await fixture.commitTo("main", fixture.main, {
      "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
    });

    const review = await reviewOf(fixture, number);
    expect(review).toMatchObject({ mergeable: true, compared: "merge", canMerge: false });
    const errors = review.diagnostics.introduced.filter((d) => d.severity === "error");
    expect(errors.map((d) => d.code)).toEqual(["C4V-REF-001"]);
    expect(errors[0]?.source?.file).toBe(VERTRIEB_FILE);
  });
});

describe("renamed keys (ADR-0021)", () => {
  // main carries C4V-MD-002 (two leading systems for `material.dispo`), an inherited error on the
  // PLM system the proposals rename: plm -> teamcenter, then teamcenter -> tc.
  const SYSTEMS_WITH = (plm: string) => `${SYSTEMS}
system ${plm} "PLM" {
  category plm
}
`;
  const MASTERDATA = (plm: string) =>
    `masterData material "Material" {
  group dispo "Dispo" {
    leading erp
    leading ${plm}
  }
}
`;
  const renameTo = (plm: string) => ({
    "catalog/systems.c4v": SYSTEMS_WITH(plm),
    "catalog/masterdata.c4v": MASTERDATA(plm),
  });

  test("a rename proposal shows the renamed element's inherited error as unchanged", async () => {
    const fixture = await setup();
    const base = await fixture.commitTo("main", fixture.main, renameTo("plm"));
    const baseErrors = (await fixture.app.models.readCompiled(base)).result.diagnostics.filter(
      (finding) => finding.severity === "error",
    );
    expect(baseErrors.map((finding) => finding.code)).toEqual(["C4V-MD-002"]);

    // Two commits, each with its trailer: the review composes them (plm -> tc).
    const renamed = await fixture.seedProposal(renameTo("teamcenter"), {
      base,
      renamedKeys: { "element:plm": "element:teamcenter" },
    });
    const second = await fixture.commitTo(
      "proposal/1",
      renamed.head,
      renameTo("tc"),
      withTrailers("Teamcenter heißt TC", {
        origin: "editor",
        renamedKeys: { "element:teamcenter": "element:tc" },
      }),
    );
    // As the service's append records it: only the app's commits carry renamed keys.
    await insertEvent(fixture.server.db, {
      number: renamed.number,
      type: "committed",
      actor: fixture.keyuser.userId,
      data: { commit: second, origin: "editor" },
    });
    // The same change without the trailers: the inherited error counts as new.
    const unmapped = await fixture.seedProposal(renameTo("tc"), { base });
    // Registered from a push (origin git): its commit's trailer is no app's, so it maps nothing
    // (ADR-0021, ADR-0024: a push carries no renamed keys).
    const pushed = await fixture.seedProposal(renameTo("tc"), {
      base,
      origin: "git",
      renamedKeys: { "element:plm": "element:tc" },
    });
    // main moves on with a change neither proposal touches.
    await fixture.commitTo("main", base, { [EINKAUF_FILE]: EINKAUF("Einkauf und Logistik") });

    const review = await reviewOf(fixture, renamed.number);
    expect(review).toMatchObject({
      compared: "merge",
      stale: true,
      mergeBase: base,
      files: [
        { path: "catalog/masterdata.c4v", change: "modified" },
        { path: "catalog/systems.c4v", change: "modified" },
      ],
      diagnostics: { introduced: [], resolved: [] },
      canMerge: true,
    });
    // The diff applies the composed renamed keys: plm is one changed element, tc.
    expect(review.diff.added).toEqual([]);
    expect(review.diff.removed).toEqual([]);
    expect(review.diff.changed.find((entry) => entry.key === "element:tc")).toEqual({
      key: "element:tc",
      kind: "system",
      fields: [{ type: "value", path: ["key"], before: "element:plm", after: "element:tc" }],
    });
    expect(review.names).toMatchObject({ "element:plm": "PLM", "element:tc": "PLM" });

    const refused = await reviewOf(fixture, unmapped.number);
    expect(refused.diff.added.map((entry) => entry.key)).toEqual(["element:tc"]);
    expect(refused.diff.removed.map((entry) => entry.key)).toEqual(["element:plm"]);
    expect(refused).toMatchObject({ compared: "merge", canMerge: false });
    const errors = (findings: readonly { code: string; severity: string }[]) =>
      findings.filter((finding) => finding.severity === "error").map((finding) => finding.code);
    expect(errors(refused.diagnostics.introduced)).toEqual(["C4V-MD-002"]);
    expect(errors(refused.diagnostics.resolved)).toEqual(["C4V-MD-002"]);
    const fromPush = await reviewOf(fixture, pushed.number);
    expect(fromPush).toMatchObject({ compared: "merge", canMerge: false });
    expect(errors(fromPush.diagnostics.introduced)).toEqual(["C4V-MD-002"]);
  });

  test("a forged rename hides no new error: both keys stay declared", async () => {
    const fixture = await setup();
    // main: C4V-MD-001 on `old` (its group has no leading system), `victim` is fine.
    const base = await fixture.commitTo("main", fixture.main, {
      "catalog/masterdata.c4v": FORGED_BASE,
    });
    // The proposal fixes `old`, breaks `victim` and claims `old` became `victim`.
    const forged = await fixture.seedProposal(
      { "catalog/masterdata.c4v": FORGED_HEAD },
      { base, renamedKeys: FORGED_RENAME },
    );
    const review = await reviewOf(fixture, forged.number);
    expect(review).toMatchObject({ compared: "merge", canMerge: false });
    const keyed = (findings: readonly { code: string; severity: string; target?: unknown }[]) =>
      findings
        .filter((finding) => finding.severity === "error")
        .map((finding) => [finding.code, finding.target]);
    expect(keyed(review.diagnostics.introduced)).toEqual([["C4V-MD-001", FORGED_VICTIM]]);
    expect(keyed(review.diagnostics.resolved)).toEqual([["C4V-MD-001", FORGED_OLD]]);
  });
});

describe("closed proposals", () => {
  test("merged: the merge commit against its first parent, branch gone", async () => {
    const fixture = await setup();
    const { repository } = fixture;
    const merged = await fixture.seedProposal({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb neu") });
    // A merge as server-proposal-merge writes it: merge commit on main, archive ref, branch gone.
    const merge = await repository.mergeTree(fixture.main, merged.head);
    const committed = await repository.commitMerge({
      ref: "main",
      expectedParent: fixture.main,
      mergeParent: merged.head,
      merge,
      author: AUTHOR,
      message: `Vertrieb anpassen\n\nC4visual-Proposal: ${merged.number}`,
    });
    if (committed.status !== "committed") throw new Error("merge conflict");
    await repository.createRef(archiveRefOf(merged.number), merged.head);
    await repository.deleteBranch(`proposal/${merged.number}`, merged.head);
    await updateProposal(fixture.server.db, merged.number, {
      status: "merged",
      mergeCommit: committed.commit,
      mergedAt: new Date(),
    });

    const review = await reviewOf(fixture, merged.number);
    expect(review).toMatchObject({
      status: "merged",
      head: merged.head,
      targetHead: committed.commit,
      mergeBase: merged.head,
      stale: false,
      mergeable: false,
      conflicts: [],
      compared: "merged",
      from: fixture.main,
      files: [{ path: VERTRIEB_FILE, change: "modified" }],
      canMerge: false,
    });
    expect(review.diff.changed).toHaveLength(1);

    // Without a stored merge commit (a reconcile that found none): the stored base against the
    // head, not the merge base, which is the head itself once merged.
    await updateProposal(fixture.server.db, merged.number, { mergeCommit: null });
    expect(await reviewOf(fixture, merged.number)).toMatchObject({
      status: "merged",
      compared: "head",
      from: fixture.main,
      files: [{ path: VERTRIEB_FILE, change: "modified" }],
      canMerge: false,
    });
  });

  test("withdrawn: the merge base against the archived head", async () => {
    const fixture = await setup();
    const withdrawn = await fixture.seedProposal({
      [VERTRIEB_FILE]: VERTRIEB("Vertrieb zurückgezogen"),
    });
    await fixture.app.proposals.withdraw({
      principal: fixture.keyuser,
      transport: "rest",
      number: withdrawn.number,
    });
    expect(await fixture.repository.resolve(`refs/heads/proposal/${withdrawn.number}`)).toBeNull();
    expect(await reviewOf(fixture, withdrawn.number)).toMatchObject({
      status: "withdrawn",
      head: withdrawn.head,
      targetHead: fixture.main,
      mergeBase: fixture.main,
      stale: false,
      mergeable: false,
      compared: "head",
      from: fixture.main,
      files: [{ path: VERTRIEB_FILE, change: "modified" }],
      canMerge: false,
    });
  });

  test("a partial restore without the archive ref and the head: proposal_head_missing", async () => {
    const fixture = await setup({ seed: "prunable" });
    // Loose objects: the restore below prunes the head.
    const { number, head } = await fixture.seedProposal(
      { [VERTRIEB_FILE]: VERTRIEB("Vertrieb alt") },
      { loose: true },
    );
    await fixture.app.proposals.withdraw({ principal: fixture.keyuser, transport: "rest", number });

    // The repository restored from a bundle taken before the proposal, the database not: no
    // archive ref, and the head commit gone from the object store.
    const repo = ["-C", fixture.server.repoPath];
    await git("git", [...repo, "update-ref", "-d", archiveRefOf(number)]);
    await git("git", [...repo, "prune", "--expire=now"]);
    expect(await fixture.repository.readCommit(head)).toBeNull();

    const answer = await fixture.review(number);
    expect([answer.status, answer.body]).toEqual([
      404,
      expect.objectContaining({
        code: "proposal_head_missing",
        message: expect.stringContaining(head),
      }),
    ]);
    // The proposal itself still reads: only its content is gone.
    const detail = await fixture.app.inject({
      method: "GET",
      url: `/api/v1/proposals/${number}`,
      headers: { cookie: fixture.cookie },
    });
    expect(detail.statusCode).toBe(200);
  });
});

describe("access", () => {
  test("every role reads it, a viewer's read token too; 401, 403 and 404", async () => {
    const fixture = await setup();
    const { number } = await fixture.seedProposal({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb X") });
    const viewer = await sessionFor(fixture.server, [{ role: "viewer" }]);
    const asViewer = await fixture.review(number, { cookie: viewer.cookie });
    expect(asViewer.status).toBe(200);
    expect(ProposalReview.parse(asViewer.body)).toMatchObject({ number, canMerge: true });
    const { token } = await createApiToken(fixture.server.db, {
      userId: viewer.userId,
      name: "review",
      expiresInDays: 1,
      scopes: ["read"],
    });
    expect((await fixture.review(number, { authorization: `Bearer ${token}` })).status).toBe(200);

    expect((await fixture.review(number, {})).status).toBe(401);
    // grantAware: a user without a role and without a grant reads nothing.
    const nobody = await sessionFor(fixture.server, []);
    const refused = await fixture.review(number, { cookie: nobody.cookie });
    expect([refused.status, (refused.body as { code: string }).code]).toEqual([403, "forbidden"]);
    const missing = await fixture.review(number + 1);
    expect([missing.status, (missing.body as { code: string }).code]).toEqual([
      404,
      "proposal_not_found",
    ]);
  });
});

describe("cache", () => {
  test("the review and its merge compile are cached by both heads; the ETag answers 304", async () => {
    const compile = countingCompile();
    const fixture = await setup({ compile });
    const { app } = fixture;
    const { number } = await fixture.seedProposal({ [VERTRIEB_FILE]: VERTRIEB("Vertrieb Y") });
    await fixture.commitTo("main", fixture.main, { [EINKAUF_FILE]: EINKAUF("Einkauf neu") });

    const before = compile.calls;
    const first = await fixture.review(number);
    expect(first.status).toBe(200);
    // The new target head and the merge result: a clean merge compares no proposal head.
    expect(compile.calls - before).toBe(2);
    expect(app.models.mergeCacheStats).toEqual({ hits: 0, compiles: 1 });
    expect(first.etag).toMatch(/^"review\.v3\.open\.[0-9a-f]{40}\.[0-9a-f]{40}\.[^"]+"$/);

    // The whole review is kept: not even the merge compile's cache is asked.
    const second = await fixture.review(number);
    expect(second).toEqual(first);
    expect(compile.calls - before).toBe(2);
    expect(app.models.mergeCacheStats).toEqual({ hits: 0, compiles: 1 });
    expect(app.proposals.reviewCacheStats).toEqual({ hits: 1, reviews: 1 });

    const unchanged = await fixture.review(number, {
      cookie: fixture.cookie,
      "if-none-match": String(first.etag),
    });
    expect([unchanged.status, unchanged.etag]).toEqual([304, first.etag]);
    expect(app.proposals.reviewCacheStats).toEqual({ hits: 1, reviews: 1 });

    // The target moves: a new ETag and a new merge compile.
    const target = await fixture.repository.resolve("main");
    await fixture.commitTo("main", target as string, { [EINKAUF_FILE]: EINKAUF("Einkauf alt") });
    const moved = await fixture.review(number, {
      cookie: fixture.cookie,
      "if-none-match": String(first.etag),
    });
    expect(moved.status).toBe(200);
    expect(moved.etag).not.toBe(first.etag);
    expect(app.models.mergeCacheStats).toEqual({ hits: 0, compiles: 2 });
    expect(app.proposals.reviewCacheStats).toEqual({ hits: 1, reviews: 2 });
  });

  test("a repeated review without the ETag runs no git process but the heads'", async () => {
    // Every git process the server's workspace starts, by its arguments.
    const calls: string[] = [];
    const runner: GitRunner = {
      run: (binary, gitDir, args, options) => {
        calls.push(args.join(" "));
        return processGitRunner.run(binary, gitDir, args, options);
      },
      start: (binary, gitDir, args, options) => {
        calls.push(args.join(" "));
        return processGitRunner.start(binary, gitDir, args, options);
      },
    };
    const fixture = await setup({ runner, seed: "counted" });
    const { app } = fixture;
    // A clean merge onto a moved target, a `.bpmn` changed on the proposal: merge-tree, the
    // merge base and the whole-file rule's diff-trees, the compile and the trailers' `git log`s.
    const { number } = await fixture.seedProposal({
      [VERTRIEB_FILE]: VERTRIEB("Vertrieb Y"),
      [BPMN_FILE]: BPMN("Angebot neu"),
    });
    await fixture.commitTo("main", fixture.main, { [EINKAUF_FILE]: EINKAUF("Einkauf neu") });

    const first = await fixture.review(number);
    expect(first.status).toBe(200);
    expect(app.proposals.reviewCacheStats).toEqual({ hits: 0, reviews: 1 });

    // A matching ETag: only the heads are read.
    calls.length = 0;
    const unchanged = await fixture.review(number, {
      cookie: fixture.cookie,
      "if-none-match": String(first.etag),
    });
    expect(unchanged.status).toBe(304);
    const heads = calls.splice(0);
    expect(heads.some((call) => call.startsWith("merge-tree"))).toBe(false);

    // Without it (another reader, a cleared browser cache): the same body, and no git process
    // but the same reads of the heads.
    const again = await fixture.review(number);
    expect(again).toEqual(first);
    expect(calls).toEqual(heads);
    expect(app.proposals.reviewCacheStats).toEqual({ hits: 1, reviews: 1 });

    // A commit on the target: reviewed again.
    const target = await fixture.repository.resolve("main");
    await fixture.commitTo("main", target as string, { [EINKAUF_FILE]: EINKAUF("Einkauf alt") });
    calls.length = 0;
    const moved = await fixture.review(number);
    expect(moved.status).toBe(200);
    expect(moved.etag).not.toBe(first.etag);
    expect(calls.some((call) => call.startsWith("merge-tree"))).toBe(true);
    expect(app.proposals.reviewCacheStats).toEqual({ hits: 1, reviews: 2 });
  });
});
