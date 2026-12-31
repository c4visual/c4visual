// The public read-only demo (C4V_PUBLIC_DEMO, ADR-0037): the start-up refusals by
// content, the shared visitor's session, what the visitor may call on every route of the contract
// and of the server's own table, the request limits, the local admin's flag, the branding answer
// and the app shell's robots meta.

import { appendFile, cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ROUTES as API,
  ApiError,
  AuthMethods,
  KNOWLEDGE_JOBS_PREFIX,
  type RouteDescriptor,
  roleAllows,
  Session,
} from "@c4visual/api-contract";
import { processGitRunner } from "@c4visual/workspace";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  onTestFinished,
  test,
  vi,
} from "vitest";
import {
  PUBLIC_DEMO_PROVIDER,
  RateLimit,
  upsertPublicDemoVisitor,
  VISITOR_REQUESTS_PER_MINUTE,
  VISITOR_SESSIONS_PER_MINUTE,
  visitorMayCall,
} from "../src/auth/public-demo.ts";
import type { PublicDemoConfig } from "../src/config.ts";
import {
  areasOff,
  documentApprovals,
  documentConfirmations,
  elementComments,
  knowledgeSources,
  pictures,
  proposals,
  readerReports,
  roleAssignments,
  sessions,
  users,
} from "../src/db/schema.ts";
import { readDemoApprovals } from "../src/demo/demo-approvals.ts";
import { translateDemo } from "../src/demo/demo-exchange.ts";
import { readDemoLayer } from "../src/demo/demo-layer.ts";
import { readDemoPictures } from "../src/demo/demo-pictures.ts";
import {
  demoRefsOf,
  PublicDemoRefusal,
  publicDemoContent,
} from "../src/demo/public-demo-content.ts";
import { DocumentApprovals } from "../src/documents/approvals.ts";
import { ROUTES as SERVER_ROUTES } from "../src/routes/descriptors.ts";
import { NOINDEX_META, withNoindex } from "../src/web/spa.ts";
import type { AuditEvent } from "../src/write/audit.ts";
import {
  COMPANY_DIR,
  companyTexts,
  companyUpload,
  DEMO_DIR,
  companyFiles as example,
} from "./demo-company.ts";
import { refsMovedOutside, type SeedEntry, useSeededRepository, writeCommits } from "./git-seed.ts";
import { ADMIN, login, sessionFor, type TestServerOptions, useTestServer } from "./helpers.ts";
import { EXAMPLE_UPLOAD_TIMEOUT } from "./model-fixtures.ts";

// The seeded repositories never went through a load, so no text of a document has its approval record, and
// every start would compile the whole company to write them. That is test/document-approvals.test.ts's matter;
// the demo that was really loaded starts with the sweep below.
const { sweepAtStart } = DocumentApprovals.prototype;
const skippedSweep = vi.spyOn(DocumentApprovals.prototype, "sweepAtStart").mockResolvedValue();
afterAll(() => skippedSweep.mockRestore());

// The compiler runs on this thread, warmed with the demo company: the visitor's model reads compile it.
const startServer = useTestServer({ warm: true, compiles: example, compileInProcess: true });

/**
 * The demo company as "Beispielunternehmen laden" leaves it, written by one `git fast-import`
 * instead of a load: the same refs, files and number of commits (other ids, authors and messages,
 * which the content rule does not read).
 */
async function demoSeed(): Promise<SeedEntry[]> {
  const entries: SeedEntry[] = [];
  /** The index of the entry (a commit) each ref points to. */
  const heads = new Map<string, number>();
  for (const step of await readDemoLayer(DEMO_DIR)) {
    if (step.kind === "snapshot") {
      entries.push({ tag: `snapshot/${step.name}`, at: heads.get(step.ref) as number });
    } else if (step.kind === "scenario") {
      heads.set(`scenario/${step.name}`, heads.get(step.from) as number);
    } else {
      entries.push({
        ref: step.ref,
        parent: heads.get(step.ref) ?? null,
        files: Object.fromEntries(step.files),
        message: step.message,
      });
      heads.set(step.ref, entries.length - 1);
    }
  }
  return entries;
}

const READ_ONLY = { answerRepeats: true, followRefs: true } as const;
const demo = useSeededRepository(demoSeed, READ_ONLY);
const empty = useSeededRepository([], READ_ONLY);
const other = useSeededRepository(
  [{ ref: "main", parent: null, files: { "c4visual.json": '{ "dslVersion": "0" }\n' } }],
  READ_ONLY,
);

const VISITORS_ONLY: PublicDemoConfig = {
  adminLogin: false,
  noindex: true,
  imprintUrl: null,
  privacyUrl: null,
  otherLanguageUrl: null,
};
const WITH_ADMIN: PublicDemoConfig = { ...VISITORS_ONLY, adminLogin: true };

/** A public demo on the shared demo repository (the tests only read it). */
async function demoServer(
  publicDemo: PublicDemoConfig | null = VISITORS_ONLY,
  options: TestServerOptions = {},
) {
  const { shared } = demo();
  const server = await startServer({
    ...options,
    config: {
      publicDemo,
      // As loadConfig leaves it: no local admin without the flag.
      ...(publicDemo !== null && !publicDemo.adminLogin ? { localAdmin: null } : {}),
      ...options.config,
      repoPath: shared.repoPath,
    },
    deps: { ...options.deps, workspace: shared.workspace },
  });
  await server.app.ready();
  return server;
}

/** Starts a visitor session; returns its `Cookie` header and the answer. */
async function visit(app: FastifyInstance, address?: string) {
  const response = await app.inject({
    method: "POST",
    url: API.publicDemoSession.path,
    ...(address === undefined ? {} : { remoteAddress: address }),
  });
  const [cookie] = response.cookies;
  return {
    response,
    cookie: cookie === undefined ? "" : `${cookie.name}=${cookie.value}`,
    expires: cookie?.expires,
  };
}

describe("the content rule", () => {
  test("the demo layer's refs: main, the scenario and the snapshot, with their commit counts", async () => {
    const refs = demoRefsOf(await readDemoLayer(DEMO_DIR));
    expect(refs.map((ref) => [ref.ref, ref.commits])).toEqual([
      ["refs/heads/main", 2],
      ["refs/heads/scenario/soll-2027", 3],
      ["refs/tags/snapshot/ist-2026-q3", 1],
    ]);
    expect(refs[0]?.files).toEqual(companyUpload);
  });

  test("an empty repository is empty, the loaded demo is the demo", async () => {
    expect(await publicDemoContent(empty().shared.workspace, DEMO_DIR, translateDemo)).toEqual({
      kind: "empty",
    });
    expect(await publicDemoContent(demo().shared.workspace, DEMO_DIR, translateDemo)).toMatchObject(
      {
        kind: "demo",
      },
    );
  });

  const DIFFERS = "refs/heads/main differs from the demo company of this version";

  test("another repository is not the demo", async () => {
    expect(await publicDemoContent(other().shared.workspace, DEMO_DIR, translateDemo)).toEqual({
      kind: "other",
      reason: expect.stringContaining("refs/heads/main differs from the demo company"),
    });
  });

  // The seed's entries: the predecessor commit, the snapshot, main's head, the scenario's head.
  const onMain = (files: Record<string, string>): SeedEntry => ({
    ref: "main",
    parent: demo().commits[2] as string,
    files,
  });
  const source = () => [...example.keys()].find((path) => path.endsWith(".c4v")) as string;
  test.each<[string, () => SeedEntry[], string]>([
    [
      // A proposal branch and an archive ref: refs beside the demo's, named in the refusal.
      "other refs",
      () => [
        { ref: "proposal/1", parent: null, files: { "c4visual.json": "{}\n" } },
        { ref: "refs/archive/scenario/alt", at: 0 },
      ],
      "it holds refs the demo company does not have: refs/archive/scenario/alt, refs/heads/proposal/1",
    ],
    ["a file that is no workspace file", () => [onMain({ "NOTES.md": "x\n" })], DIFFERS],
    ["a changed file", () => [onMain({ [source()]: "// changed\n" })], DIFFERS],
    // A document's text, which no compile reads.
    [
      "a changed text",
      () => [onMain({ [[...companyTexts.keys()][0] as string]: "changed\n" })],
      DIFFERS,
    ],
    // The same files again after a commit that held something else: the history still holds it.
    [
      "one more commit",
      () => [
        onMain({ [source()]: "// changed\n" }),
        { ref: "main", parent: 0, files: { [source()]: example.get(source()) as string } },
      ],
      "refs/heads/main has commits beyond the demo company's",
    ],
  ])("a repository with %s is not the demo", async (_, entries, reason) => {
    const { repoPath, workspace } = await demo().copy();
    await writeCommits(repoPath, entries());
    expect(await publicDemoContent(workspace, DEMO_DIR, translateDemo)).toEqual({
      kind: "other",
      reason,
    });
  });

  test("nor is a history of the same length whose older commit held other files", async () => {
    const layerMain = demoRefsOf(await readDemoLayer(DEMO_DIR)).find(
      (ref) => ref.ref === "refs/heads/main",
    );
    const [first, head] = layerMain?.history ?? [];
    const rewritten = await demo().copy();
    const [, tip] = await writeCommits(rewritten.repoPath, [
      {
        ref: null,
        parent: null,
        files: { ...Object.fromEntries(first?.files ?? []), [source()]: "// x\n" },
      },
      { ref: null, parent: 0, files: Object.fromEntries(head?.files ?? []) },
    ]);
    // No fast-forward, which fast-import refuses: main is set by hand.
    await processGitRunner.run("git", rewritten.repoPath, [
      "update-ref",
      "refs/heads/main",
      tip as string,
    ]);
    const same = await publicDemoContent(rewritten.workspace, DEMO_DIR, translateDemo);
    expect(same.kind === "other" ? same.reason : same.kind).toBe(
      "the history of refs/heads/main differs from the demo company of this version",
    );
    // A scenario whose history has the same trees but commits of its own, on another root: the
    // scenario and main would share no history, so it differs too.
    const layerScenario = demoRefsOf(await readDemoLayer(DEMO_DIR)).find((ref) =>
      ref.ref.startsWith("refs/heads/scenario/"),
    );
    const scenarioRef = layerScenario?.ref as string;
    const twin = await demo().copy();
    const chain = (layerScenario?.history ?? []).map((commit, index) => ({
      ref: null,
      parent: index === 0 ? null : index - 1,
      files: Object.fromEntries(commit.files),
      message: "Zwilling",
    }));
    const twinTip = (await writeCommits(twin.repoPath, chain)).at(-1) as string;
    await processGitRunner.run("git", twin.repoPath, ["update-ref", scenarioRef, twinTip]);
    const separate = await publicDemoContent(twin.workspace, DEMO_DIR, translateDemo);
    expect(separate.kind === "other" ? separate.reason : separate.kind).toBe(
      `the history of ${scenarioRef} differs from the demo company of this version`,
    );
    // The verified commits: every commit of the demo's refs, on the one root.
    const content = await publicDemoContent(demo().shared.workspace, DEMO_DIR, translateDemo);
    expect(content.kind === "demo" ? [...content.commits].sort() : []).toEqual(
      [...new Set(demo().commits)].filter((id) => /^[0-9a-f]{40}$/.test(id)).sort(),
    );
    expect(content.kind === "demo" ? content.roots : []).toEqual([demo().commits[0]]);
  });
});

describe("start-up", () => {
  const refusal = async (
    repository: typeof demo,
    publicDemo: PublicDemoConfig,
  ): Promise<unknown> => {
    const { shared } = repository();
    const server = await startServer({
      config: { publicDemo, repoPath: shared.repoPath },
      deps: { workspace: shared.workspace },
    });
    return server.app.ready().then(
      () => null,
      (error: unknown) => error,
    );
  };

  test("refuses a repository that is not the demo, naming why and the operations page", async () => {
    const error = await refusal(other, WITH_ADMIN);
    expect(error).toBeInstanceOf(PublicDemoRefusal);
    expect((error as Error).message).toBe(
      "C4V_PUBLIC_DEMO=true: the repository is not the demo: refs/heads/main differs from the " +
        "demo company of this version. A public demo starts only on a repository that holds the " +
        "demo company (Beispielunternehmen laden) and nothing else; see docs/operate/public-demo.md",
    );
  });

  test("refuses an empty repository unless the local admin may sign in to load the demo", async () => {
    const error = await refusal(empty, VISITORS_ONLY);
    expect(error).toBeInstanceOf(PublicDemoRefusal);
    expect((error as Error).message).toContain("C4V_PUBLIC_DEMO_ADMIN_LOGIN=true");
    expect(await refusal(empty, WITH_ADMIN)).toBeNull();
  });

  test("refuses a database that holds change proposals, also on the demo company's repository", async () => {
    // Another install's database under the demo's repository: only the repository was replaced.
    const { shared } = demo();
    const server = await startServer({
      config: { publicDemo: VISITORS_ONLY, localAdmin: null, repoPath: shared.repoPath },
      deps: { workspace: shared.workspace },
    });
    const [author] = await server.db
      .insert(users)
      .values({ provider: "test", subject: "someone" })
      .returning({ id: users.id });
    // Merged long ago: no branch is left, so the repository alone is the demo.
    await server.db.insert(proposals).values({
      title: "Another company's proposal",
      status: "merged",
      targetRef: "main",
      ref: "proposal/1",
      baseCommit: "a".repeat(40),
      headCommit: "a".repeat(40),
      origin: "editor",
      createdBy: author?.id as string,
    });
    const error = await server.app.ready().then(
      () => null,
      (failure: unknown) => failure,
    );
    expect(error).toBeInstanceOf(PublicDemoRefusal);
    expect((error as Error).message).toBe(
      "C4V_PUBLIC_DEMO=true: the database holds change proposals, which the demo company does " +
        "not have; start the public demo over, with an empty repository and an empty database, and " +
        "load it again. A public demo starts only on a " +
        "repository that holds the demo company (Beispielunternehmen laden) and nothing else; " +
        "see docs/operate/public-demo.md",
    );
    // Nothing of the mode came into force: no visitor was created.
    const visitors = await server.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.provider, PUBLIC_DEMO_PROVIDER));
    expect(visitors).toEqual([]);
  });

  test("refuses a database that holds another install's process comments, without a proposal (#420)", async () => {
    const { shared } = demo();
    const server = await startServer({
      config: { publicDemo: VISITORS_ONLY, localAdmin: null, repoPath: shared.repoPath },
      deps: { workspace: shared.workspace },
    });
    const [author] = await server.db
      .insert(users)
      .values({ provider: "test", subject: "someone" })
      .returning({ id: users.id });
    await server.db.insert(elementComments).values({
      elementKey: "process:foreign",
      kind: "note",
      body: "secret",
      author: author?.id as string,
      commit: "a".repeat(40),
      fingerprint: "f",
    });
    const error = await server.app.ready().then(
      () => null,
      (failure: unknown) => failure,
    );
    expect(error).toBeInstanceOf(PublicDemoRefusal);
    expect((error as Error).message).toContain(
      "the database holds comments, which the demo company does not have",
    );
  });

  test("neither shows nor takes reports of readers, and refuses a database that holds some (#572)", async () => {
    const { shared } = demo();
    const start = () =>
      startServer({
        config: { publicDemo: { ...VISITORS_ONLY, adminLogin: true }, repoPath: shared.repoPath },
        deps: { workspace: shared.workspace },
      });
    const open = await start();
    const { cookie } = await sessionFor(open, [{ role: "admin" }]);
    const commit = (await shared.workspace.resolve("main")) as string;
    const url = "/api/v1/refs/main/reader-reports";
    const seen = await open.app.inject({ url: `${url}/open`, headers: { cookie } });
    expect(seen.json()).toEqual({ accepts: false, help: { text: null, link: null }, open: [] });
    const row = {
      kind: "wrong" as const,
      text: "Stimmt nicht",
      commit,
    };
    const sent = await open.app.inject({
      method: "POST",
      url,
      headers: { cookie },
      payload: { ...row, element: "org:einkauf" },
    });
    expect([sent.statusCode, sent.json().code]).toEqual([403, "forbidden"]);
    expect(await open.db.select().from(readerReports)).toEqual([]);

    const server = await start();
    await server.db.insert(readerReports).values({
      ...row,
      id: "00000000-0000-4000-8000-000000000001",
      elementKey: "org:einkauf",
      readRef: "main",
      ref: "main",
      day: "2027-03-03",
    });
    await expect(server.app.ready()).rejects.toThrow("the database holds reports of readers");
  });

  test("refuses a database in which somebody confirmed a document: visitors would read the name (#571)", async () => {
    const server = await startServer({
      config: { publicDemo: VISITORS_ONLY, localAdmin: null, repoPath: demo().shared.repoPath },
      deps: { workspace: demo().shared.workspace },
    });
    await server.db.insert(documentConfirmations).values({
      document: "document:logistik.lieferung_annehmen",
      content: "0".repeat(64),
      commit: (await demo().shared.workspace.resolve("main")) as string,
      state: "approved",
      personId: null,
      personName: "Kai Keyuser",
      at: new Date(),
      facts: [],
    });
    await expect(server.app.ready()).rejects.toThrow(
      "the database holds confirmations of documents",
    );
  });

  /** The approvals the demo company brings, and a start on a database that holds `rows`. */
  async function approvals() {
    const { shared } = demo();
    const commit = (await shared.workspace.resolve("main")) as string;
    const own = (await readDemoApprovals(DEMO_DIR)).map((one) => ({
      ...{ ...one, commit, state: "approved" as const, personId: null, at: new Date(), facts: [] },
    }));
    const start = async (rows: readonly (typeof own)[number][], demoDir = DEMO_DIR) => {
      const config = {
        publicDemo: VISITORS_ONLY,
        localAdmin: null,
        repoPath: shared.repoPath,
        demoDir,
      };
      const server = await startServer({ config, deps: { workspace: shared.workspace } });
      await server.db.insert(documentConfirmations).values([...rows]);
      return server.app.ready();
    };
    return { own, start };
  }

  test("starts with the approvals a demo company brings, and with nobody's word (#853)", async () => {
    const { own, start } = await approvals();
    const refusal = "the database holds confirmations of documents";
    await expect(start(own)).resolves.toBeDefined();
    const [first, ...rest] = own;
    if (first === undefined) throw new Error("no approval");
    // A person's, whose account is gone; and one for a text that somebody has changed.
    await expect(start([...own, { ...first, personName: "Kai Keyuser" }])).rejects.toThrow(refusal);
    await expect(start([...rest, { ...first, content: "0".repeat(64) }])).rejects.toThrow(refusal);
  });

  test("starts with them also when this image approves others, but not when it has another text (#853)", async () => {
    const { own, start } = await approvals();
    // The image after an upgrade: the same company, and a list that approves none of the four any more.
    const folder = await mkdtemp(join(tmpdir(), "c4v-demo-"));
    onTestFinished(() => rm(folder, { recursive: true, force: true }));
    const next = join(folder, "demo-company-layer");
    await cp(DEMO_DIR, next, { recursive: true });
    await cp(COMPANY_DIR, join(folder, "demo-company"), { recursive: true });
    await writeFile(join(next, "approvals.json"), "[]\n");
    await expect(start(own, next)).resolves.toBeDefined();
    // Another text in the image is another demo company: the repository says so first, as ever, and the way is to start over.
    const text = join(
      folder,
      "demo-company/departments/einkauf/anleitungen/bestellung-freigeben.md",
    );
    await appendFile(text, "\nNeu.\n");
    await expect(start(own, next)).rejects.toThrow("differs from the demo company of this version");
  });

  test("refuses a database that holds another install's pictures (#557)", async () => {
    const { shared } = demo();
    const server = await startServer({
      config: { publicDemo: VISITORS_ONLY, localAdmin: null, repoPath: shared.repoPath },
      deps: { workspace: shared.workspace },
    });
    const now = new Date();
    await server.db.insert(pictures).values({
      hash: "a".repeat(64),
      purpose: "document",
      type: "image/png",
      width: 1,
      height: 1,
      bytes: 1,
      content: Buffer.from("x"),
      createdAt: now,
      uploadedAt: now,
    });
    const error = await server.app.ready().then(
      () => null,
      (failure: unknown) => failure,
    );
    expect(error).toBeInstanceOf(PublicDemoRefusal);
    expect((error as Error).message).toContain("the database holds pictures of documents");
  });

  test("refuses a database that holds a knowledge source, also a deleted one (#660)", async () => {
    const { shared } = demo();
    const server = await startServer({
      config: { publicDemo: VISITORS_ONLY, localAdmin: null, repoPath: shared.repoPath },
      deps: { workspace: shared.workspace },
    });
    const now = new Date();
    await server.db.insert(knowledgeSources).values({
      ...{ element: "element:erp", name: "Hilfe", kind: "wiki", publisher: "vendor" },
      ...{ version: "24", language: "en", licence: "CC BY 4.0", createdAt: now, deletedAt: now },
    });
    const error = await server.app.ready().then(
      () => null,
      (failure: unknown) => failure,
    );
    expect(error).toBeInstanceOf(PublicDemoRefusal);
    expect((error as Error).message).toContain("the database holds knowledge sources");
  });

  test("starts with the demo's own pictures, which a visitor sees", async () => {
    const { shared } = demo();
    const server = await startServer({
      config: { publicDemo: VISITORS_ONLY, localAdmin: null, repoPath: shared.repoPath },
      deps: { workspace: shared.workspace },
    });
    const now = new Date();
    const own = await readDemoPictures(DEMO_DIR);
    await server.db.insert(pictures).values(
      own.map(({ content, ...picture }) => ({
        ...picture,
        purpose: "document" as const,
        bytes: content.length,
        content,
        createdAt: now,
        uploadedAt: now,
      })),
    );
    await server.app.ready();
    const { cookie } = await visit(server.app);
    const picture = await server.app.inject({
      method: "GET",
      url: `/api/v1/pictures/${own[0]?.hash}`,
      headers: { cookie },
    });
    expect(picture.statusCode).toBe(200);
  });

  test("starts on the demo, with one visitor who is a viewer and nothing more", async () => {
    const server = await demoServer();
    const visitors = await server.db
      .select({ id: users.id, subject: users.subject, email: users.email })
      .from(users)
      .where(eq(users.provider, PUBLIC_DEMO_PROVIDER));
    expect(visitors).toEqual([{ id: expect.any(String), subject: "visitor", email: null }]);
    const grants = await server.db
      .select({ role: roleAssignments.role, department: roleAssignments.department })
      .from(roleAssignments)
      .where(eq(roleAssignments.userId, visitors[0]?.id as string));
    expect(grants).toEqual([{ role: "viewer", department: null }]);
    const started = server.logs
      .map((line) => JSON.parse(line))
      .find((line) => line.msg === "public demo: anonymous visitors read this install");
    expect(started).toMatchObject({ level: 40, content: "demo", adminLogin: false, noindex: true });
  });

  test("a start takes any higher role from the visitor again", async () => {
    const server = await demoServer();
    const userId = await upsertPublicDemoVisitor(server.db);
    // Given to the shared visitor by mistake, on Administration · Rollen.
    await server.db.insert(roleAssignments).values([
      { userId, role: "keyuser", department: "vertrieb" },
      { userId, role: "expert" },
      { userId, role: "admin" },
    ]);
    // What every start of a public demo runs.
    expect(await upsertPublicDemoVisitor(server.db)).toBe(userId);
    const grants = await server.db
      .select({ role: roleAssignments.role, department: roleAssignments.department })
      .from(roleAssignments)
      .where(eq(roleAssignments.userId, userId));
    expect(grants).toEqual([{ role: "viewer", department: null }]);
  });

  test("without the mode there is no visitor session, and an earlier demo's visitor is retired", async () => {
    const server = await demoServer();
    const { cookie } = await visit(server.app);
    const identity = () =>
      ({ method: "GET", url: API.identitySession.path, headers: { cookie } }) as const;
    expect((await server.app.inject(identity())).statusCode).toBe(200);
    await server.app.close();

    const { shared } = demo();
    const later = await startServer({
      database: server,
      config: { repoPath: shared.repoPath },
      deps: { workspace: shared.workspace },
    });
    await later.app.ready();
    expect((await later.app.inject(identity())).statusCode).toBe(401);
    expect((await visit(later.app)).response.statusCode).toBe(404);
    expect(await later.db.select().from(sessions)).toEqual([]);
    expect(await later.db.select().from(roleAssignments)).toEqual([]);
    const methods = await later.app.inject({ method: "GET", url: API.authMethods.path });
    // Local accounts are back with `auto` (ADR-0038); a public demo never has them.
    expect(methods.json()).toEqual({ local: true, localAccounts: true, oidc: null });
  });
});

describe("the visitor session", () => {
  test("shows every area, also one that a database from elsewhere has switched off", async () => {
    const server = await demoServer();
    await server.db.insert(areasOff).values({ area: "kpis" });
    const { response } = await visit(server.app);
    expect(response.json()).toMatchObject({ visitor: true });
    expect(response.json()).not.toHaveProperty("areasOff");
  });

  test("nobody is signed in until the app asks for a visitor session: a viewer, marked as the visitor", async () => {
    const server = await demoServer();
    const anonymous = await server.app.inject({ method: "GET", url: API.identitySession.path });
    expect(anonymous.statusCode).toBe(401);

    const before = Date.now();
    const { response, cookie, expires } = await visit(server.app);
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    const session = Session.parse(response.json());
    expect(session).toMatchObject({
      role: "viewer",
      departments: [],
      visitor: true,
      publicDemo: true,
    });
    expect(session.user.displayName).toBe("Public demo visitor");
    // One hour, not the install's session lifetime (12 hours).
    const lifetime = (expires as Date).getTime() - before;
    expect(lifetime).toBeGreaterThan(59 * 60_000);
    expect(lifetime).toBeLessThanOrEqual(60 * 60_000 + 5_000);

    const identity = await server.app.inject({
      method: "GET",
      url: API.identitySession.path,
      headers: { cookie },
    });
    expect(Session.parse(identity.json())).toMatchObject({ role: "viewer", visitor: true });
  });

  test("a live session is kept, every visitor is the same user and a session row names nobody", async () => {
    const server = await demoServer();
    const first = await visit(server.app);
    const again = await server.app.inject({
      method: "POST",
      url: API.publicDemoSession.path,
      headers: { cookie: first.cookie },
    });
    expect(again.statusCode).toBe(200);
    expect(again.cookies).toEqual([]);
    const second = await visit(server.app);
    expect(Session.parse(second.response.json()).user.id).toBe(
      Session.parse(first.response.json()).user.id,
    );
    const rows = await server.db.select().from(sessions);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(Object.keys(row).sort()).toEqual([
        "createdAt",
        "expiresAt",
        "idToken",
        "tokenHash",
        "userId",
      ]);
      expect(row.idToken).toBeNull();
    }
    expect(new Set(rows.map((row) => row.userId)).size).toBe(1);
  });

  test("new sessions are limited per address and in all; a refusal says when to come back", async () => {
    let now = new Date("2026-11-14T10:00:00Z");
    const server = await demoServer(VISITORS_ONLY, {
      deps: { now: () => now, publicDemoLimits: { sessions: 2, sessionsTotal: 3 } },
    });
    expect((await visit(server.app, "203.0.113.7")).response.statusCode).toBe(200);
    expect((await visit(server.app, "203.0.113.7")).response.statusCode).toBe(200);
    const third = await visit(server.app, "203.0.113.7");
    expect(third.response.statusCode).toBe(429);
    expect(ApiError.parse(third.response.json()).code).toBe("rate_limited");
    expect(third.response.headers["retry-after"]).toBe("60");
    expect(third.response.cookies).toEqual([]);
    // Another address still gets one, then the total is used up for everyone.
    expect((await visit(server.app, "203.0.113.8")).response.statusCode).toBe(200);
    expect((await visit(server.app, "203.0.113.9")).response.statusCode).toBe(429);
    now = new Date(now.getTime() + 60_000);
    expect((await visit(server.app, "203.0.113.7")).response.statusCode).toBe(200);
  });

  test("an IPv6 /64 counts as one address: for new sessions, requests and the admin's sign-in", async () => {
    const server = await demoServer(WITH_ADMIN, {
      deps: { publicDemoLimits: { sessions: 2, requests: 2, logins: 2 } },
    });
    const { app } = server;
    const first = await visit(app, "2001:db8:1:2::1");
    expect(first.response.statusCode).toBe(200);
    expect((await visit(app, "2001:db8:1:2::2")).response.statusCode).toBe(200);
    expect((await visit(app, "2001:db8:1:2:ffff::3")).response.statusCode).toBe(429);
    expect((await visit(app, "2001:db8:1:3::1")).response.statusCode).toBe(200);
    const read = async (address: string) =>
      (
        await app.inject({
          method: "GET",
          url: API.identitySession.path,
          headers: { cookie: first.cookie },
          remoteAddress: address,
        })
      ).statusCode;
    expect([
      await read("2001:db8:1:2::1"),
      await read("2001:db8:1:2::2"),
      await read("2001:db8:1:2::3"),
      await read("2001:db8:1:3::1"),
    ]).toEqual([200, 200, 429, 200]);
    const signIn = async (address: string) =>
      (
        await app.inject({
          method: "POST",
          url: API.login.path,
          payload: { username: "admin", password: "wrong password" },
          remoteAddress: address,
        })
      ).statusCode;
    expect([
      await signIn("2001:db8:1:2::1"),
      await signIn("2001:db8:1:2::2"),
      await signIn("2001:db8:1:2::3"),
      await signIn("2001:db8:1:3::1"),
    ]).toEqual([401, 401, 429, 401]);
  });

  describe("a search", () => {
    let app: FastifyInstance;
    let cookie: string;
    const searchDocuments = (remoteAddress: string) =>
      app.inject({
        method: "POST",
        url: API.searchDocuments.path.replace(":ref", "main"),
        headers: { cookie },
        payload: { query: "Bestellung" },
        remoteAddress,
      });
    const searchKnowledge = (remoteAddress: string) => {
      const { method, path: url } = API.searchKnowledge;
      const payload = { queries: ["Bestellung"] };
      return app.inject({ method, url, headers: { cookie }, payload, remoteAddress });
    };
    // The first search of each reads every text of the company: before the test, in the hook's own time.
    beforeEach(async () => {
      ({ app } = await demoServer());
      ({ cookie } = await visit(app));
      await searchDocuments("203.0.113.1");
      await searchKnowledge("203.0.113.1");
    });

    test("the searches of visitors, who are one user, wait in a queue for each address", async () => {
      const inTurn = vi.spyOn(app.documentSearch, "inTurn");
      const knowledge = vi.spyOn(app.knowledgeSearch, "search");
      for (const remoteAddress of ["203.0.113.7", "2001:db8:1:2::1", "2001:db8:1:2::2"]) {
        const answer = await searchDocuments(remoteAddress);
        expect(answer.statusCode, answer.body).toBe(200);
        const found = await searchKnowledge(remoteAddress);
        expect(found.statusCode, found.body).toBe(200);
      }
      expect(knowledge.mock.calls.map(([, , queue]) => queue)).toEqual(
        inTurn.mock.calls.map(([queue]) => queue),
      );
      expect(inTurn.mock.calls.map(([queue]) => queue)).toEqual([
        "visitor:203.0.113.7",
        "visitor:2001:db8:1:2::/64",
        "visitor:2001:db8:1:2::/64",
      ]);
    });
  });

  test("a visitor's requests are limited per address", async () => {
    const server = await demoServer(VISITORS_ONLY, { deps: { publicDemoLimits: { requests: 3 } } });
    const { cookie } = await visit(server.app, "203.0.113.7");
    const read = (address: string) =>
      server.app.inject({
        method: "GET",
        url: API.identitySession.path,
        headers: { cookie },
        remoteAddress: address,
      });
    for (let request = 0; request < 3; request++) {
      expect((await read("203.0.113.7")).statusCode).toBe(200);
    }
    const refused = await read("203.0.113.7");
    expect(refused.statusCode).toBe(429);
    expect(refused.json()).toEqual({
      code: "rate_limited",
      message: "Too many requests; try again in a minute",
    });
    expect(Number(refused.headers["retry-after"])).toBeGreaterThan(0);
    expect((await read("203.0.113.8")).statusCode).toBe(200);
  });

  test("the limits: a fixed window per key, bounded in keys", () => {
    let now = 0;
    const limit = new RateLimit({ limit: 2, windowMs: 1000, maxKeys: 2, now: () => now });
    expect([limit.take("a"), limit.take("a"), limit.take("a")]).toEqual([true, true, false]);
    expect(limit.take("b")).toBe(true);
    // A third key in a window that holds two already is refused; the known keys keep counting.
    expect(limit.take("c")).toBe(false);
    expect(limit.take("b")).toBe(true);
    now = 400;
    expect(limit.retryAfterSeconds()).toBe(1);
    now = 1000;
    expect([limit.take("c"), limit.take("a")]).toEqual([true, true]);
    expect(VISITOR_SESSIONS_PER_MINUTE).toBeLessThan(VISITOR_REQUESTS_PER_MINUTE);
  });
});

/** The parsed JSON of a body, or `undefined` for a body that is none. */
function jsonOf(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

/** A route's path with placeholders for its params; the demo's own names where one is read. */
function pathOf(pattern: string): string {
  const values: Readonly<Record<string, string>> = {
    ref: "main",
    path: "c4visual.json",
    key: "system:erp",
    number: "1",
    slug: "soll-2027",
  };
  return pattern
    .replace("*", "x")
    .replace(/:([A-Za-z]+)/g, (_match, name: string) =>
      encodeURIComponent(values[name] ?? "00000000-0000-4000-8000-000000000000"),
    );
}

/** Every route the server can serve: the contract's and the server's own table. */
const EVERY_ROUTE: ReadonlyArray<{
  readonly name: string;
  readonly method: string;
  readonly path: string;
  readonly role: RouteDescriptor["role"];
  readonly tokenScope: RouteDescriptor["tokenScope"];
  readonly transport?: "mcp" | "git";
}> = [
  ...Object.entries(API).map(([name, route]: [string, RouteDescriptor]) => ({
    name,
    method: route.method,
    path: route.path,
    role: route.role,
    tokenScope: route.tokenScope,
  })),
  ...Object.entries(SERVER_ROUTES).map(([name, route]) => ({
    name,
    method: route.method,
    path: route.url,
    role: route.role,
    tokenScope: route.tokenScope,
    ...("transport" in route ? { transport: route.transport } : {}),
  })),
];

/** What the visitor reads: every other route with a role refuses it. Sorted by name. */
const VISITOR_READS = [
  "affectedDocuments",
  "compare",
  "diagnostics",
  // ADR-0053: as the pages of a knowledge source below.
  "dictionaryTable",
  // ADR-0049: a document's text and versions, like the model's other files.
  // And whether the steps of the texts changed, and since when (#571).
  "documentChangeOrigins",
  "documentLink",
  "documentStates",
  "documentText",
  "documentVersions",
  "element",
  "file",
  "identitySession",
  "importTemplate",
  // ADR-0053: the visitor reads what a viewer reads; the demo has no source yet.
  "knowledgePage",
  "knowledgePicture",
  "knowledgeSource",
  "knowledgeSources",
  "knowledgeTree",
  "listColourProfiles",
  // ADR-0044: the visitor reads the comments on processes, never writes one.
  "listProcessComments",
  "listProposals",
  "model",
  // ADR-0049: a picture a document shows, by its hash; never the upload, the list or the archive.
  "picture",
  "processCommentCounts",
  "processReviewHistory",
  "proposal",
  "proposalActivity",
  "proposalComments",
  "proposalConflicts",
  "proposalReview",
  "refs",
  "scenarioProposal",
  // ADR-0037, update of 2026-12-27: a `POST`, since searched words stand in no address.
  "searchDocuments",
  // ADR-0037, update of 2026-12-28: the search of the knowledge base, for the same reason.
  "searchKnowledge",
  "session",
  // ADR-0045: the visitor reads a value stream's AI review reports; the demo makes none.
  "valueStreamReport",
  "valueStreamReports",
  "workspace",
];

describe("what the visitor may call", () => {
  test("by rule: reads over REST and its own identity, so a viewer's routes narrow to the views", () => {
    const admitted = EVERY_ROUTE.filter(
      (route) =>
        route.role !== "public" &&
        visitorMayCall({ ...route, url: route.path }) &&
        (route.role === "authenticated" || roleAllows(route.role, "viewer")),
    ).map((route) => route.name);
    expect(admitted.sort()).toEqual(VISITOR_READS);
    // Catalog output is an existing GET/read, now available to every reader.
    expect(API.importTemplate).toMatchObject({ method: "GET", role: "viewer", tokenScope: "read" });
    // The rule alone, whatever the role: no write method, no session-only route but the identity,
    // nothing on the MCP or git transport.
    for (const route of EVERY_ROUTE) {
      if (!visitorMayCall({ ...route, url: route.path })) continue;
      const isSearch = ["searchDocuments", "searchKnowledge"].includes(route.name);
      expect(route.method, route.name).toBe(isSearch ? "POST" : "GET");
      expect(route.transport, route.name).toBeUndefined();
      if (route.name !== "identitySession") expect(route.tokenScope, route.name).toBe("read");
    }
  });

  describe("on the running demo", () => {
    /** What the visitor is answered on each of the routes that `of` takes. */
    async function answersOf(of: (route: (typeof EVERY_ROUTE)[number]) => boolean) {
      // git over HTTP and MCP sign-in on, which loadConfig refuses in a public demo: the routes
      // are registered here so that their refusal of the visitor is tested too.
      const server = await demoServer(VISITORS_ONLY, { config: { gitHttp: true, mcpOAuth: true } });
      const { app } = server;
      const { cookie } = await visit(app);
      const answers = new Map<string, { status: number; code: string | undefined }>();
      for (const route of EVERY_ROUTE) {
        if (route.role === "public" || !of(route)) continue;
        const isTemplate = route.name === "importTemplate";
        const response = await app.inject({
          method: route.method as "GET",
          url: pathOf(route.path) + (isTemplate ? "?format=xlsx&locale=de" : ""),
          headers: { cookie },
        });
        if (isTemplate) {
          expect(response.statusCode).toBe(200);
          expect(response.headers["content-type"]).toContain(
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          );
          expect([...response.rawPayload.subarray(0, 4)]).toEqual([80, 75, 3, 4]);
        }
        const body = ApiError.safeParse(jsonOf(response.body));
        answers.set(route.name, {
          status: response.statusCode,
          code: body.success ? body.data.code : undefined,
        });
      }
      return { app, answers };
    }
    const isRead = ({ name }: { readonly name: string }) => VISITOR_READS.includes(name);

    test("the visitor reads every view route", async () => {
      const { answers } = await answersOf(isRead);
      const read = [...answers].filter(([, { status }]) => ![401, 403, 429].includes(status));
      expect(read.map(([name]) => name).sort()).toEqual(VISITOR_READS);
      // The views themselves answer: the model, its findings, the files and the refs.
      for (const name of [
        ...["identitySession", "session", "refs", "model", "diagnostics"],
        ...["workspace", "file", "listProposals", "importTemplate"],
      ]) {
        expect(answers.get(name), name).toEqual({ status: 200, code: undefined });
      }
    });

    test("and is refused on every write, token, admin, interview, MCP and git route", async () => {
      const { app, answers } = await answersOf((route) => !isRead(route));
      // The web app's assets are served only with a built app; they are public either way.
      const unserved = EVERY_ROUTE.filter(
        (route) =>
          route.role !== "public" &&
          !app.hasRoute({ method: route.method as "GET", url: route.path }),
      ).map((route) => route.name);
      expect(unserved).toEqual([]);

      // 403 from access control; git takes no cookie at all (401, HTTP Basic), and the routes of the
      // knowledge container only its credential (401 with a code of their own, ADR-0053).
      expect(answers.size).toBeGreaterThan(80);
      for (const [name, answer] of answers) {
        const route = EVERY_ROUTE.find((candidate) => candidate.name === name);
        expect(answer, name).toEqual(
          route?.transport === "git"
            ? { status: 401, code: "unauthenticated" }
            : route?.path.startsWith(KNOWLEDGE_JOBS_PREFIX)
              ? { status: 401, code: undefined }
              : { status: 403, code: "forbidden" },
        );
      }
      for (const name of [
        ...["mcp", "createApiToken", "listApiTokens", "updateUserPreferences"],
        ...["createComment", "stageUpload", "loadDemo", "listAuditEvents"],
      ]) {
        expect(answers.get(name)?.status, name).toBe(403);
      }
      // Nothing was written: no token, no comment, no ref beside the demo's.
      expect(
        await publicDemoContent(demo().shared.workspace, DEMO_DIR, translateDemo),
      ).toMatchObject({
        kind: "demo",
      });
    });
  });

  test("reads by commit id serve only the demo's verified commits, not others git still keeps", async () => {
    // A commit on no ref (left in the object store), beside the demo company: the content rule
    // passes, as it compares the refs.
    const { repoPath, workspace } = await demo().copy();
    const [kept] = await writeCommits(repoPath, [
      {
        ref: null,
        parent: null,
        files: {
          "c4visual.json": '{ "dslVersion": "0" }\n',
          "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
        },
      },
    ]);
    const server = await startServer({
      config: { publicDemo: VISITORS_ONLY, localAdmin: null, repoPath },
      deps: { workspace },
    });
    await server.app.ready();
    const { cookie } = await visit(server.app);
    const read = (url: string) => server.app.inject({ method: "GET", url, headers: { cookie } });
    const [predecessor, , mainHead] = demo().commits as [string, string, string];

    for (const url of [
      `/api/v1/refs/${kept}/workspace`,
      `/api/v1/refs/${kept}/model`,
      `/api/v1/compare?base=main&head=${kept}`,
    ]) {
      const response = await read(url);
      expect(response.statusCode, url).toBe(404);
      expect(response.json().code, url).toBe("ref_not_found");
    }
    // The verified commits read: a ref's head and a commit in its history.
    expect((await read(`/api/v1/refs/${predecessor}/workspace`)).statusCode).toBe(200);
    expect((await read(`/api/v1/refs/${mainHead}/workspace`)).statusCode).toBe(200);
    // Written after the start: a commit on the demo reads (main reaches it and it descends from
    // the verified root); one on a root of its own does not, though a ref reaches it.
    const [later, elsewhere] = await writeCommits(repoPath, [
      { ref: "main", parent: mainHead, files: { "NOTES.md": "x\n" } },
      { ref: "refs/archive/scenario/alt", parent: null, files: { "c4visual.json": "{}\n" } },
    ]);
    expect((await read(`/api/v1/refs/${later}/workspace`)).statusCode).toBe(200);
    // Replacing the runtime head also updates a previously cached lookup.
    await processGitRunner.run("git", repoPath, ["update-ref", "refs/heads/main", mainHead]);
    refsMovedOutside(repoPath);
    expect((await read(`/api/v1/refs/${later}/workspace`)).statusCode).toBe(404);
    expect((await read(`/api/v1/refs/${elsewhere}/workspace`)).statusCode).toBe(404);
    expect((await read(`/api/v1/refs/${kept}/workspace`)).statusCode).toBe(404);
  });

  test("the local admin's saves chain on the demo: the next save names the commit the last one made", async () => {
    const { repoPath, workspace } = await demo().copy();
    const server = await startServer({
      config: { publicDemo: WITH_ADMIN, repoPath },
      deps: { workspace },
    });
    await server.app.ready();
    const admin = await login(server.app);
    const save = (expectedParent: string, content: string) =>
      server.app.inject({
        method: "POST",
        url: "/api/v1/refs/main/commits",
        headers: { cookie: admin },
        payload: {
          expectedParent,
          changes: { upsert: [{ path: "catalog/notiz.c4v", content }], delete: [] },
          origin: "editor",
        },
      });
    const first = await save(demo().commits[2] as string, "// eins\n");
    expect(first.statusCode).toBe(201);
    const second = await save(first.json().commit, "// zwei\n");
    expect(second.statusCode, second.body).toBe(201);
    expect(await workspace.resolve("main")).toBe(second.json().commit);
  });

  test("after the local admin loads the demo into an empty repository, visitors read its commits", {
    timeout: EXAMPLE_UPLOAD_TIMEOUT,
  }, async () => {
    const { repoPath, workspace } = await empty().copy();
    const server = await startServer({
      config: { publicDemo: WITH_ADMIN, repoPath },
      deps: { workspace },
    });
    await server.app.ready();
    const { cookie } = await visit(server.app);
    const admin = await login(server.app);
    const loaded = await server.app.inject({
      method: "POST",
      url: API.loadDemo.path,
      headers: { cookie: admin },
    });
    expect(loaded.statusCode).toBe(201);
    const main = await workspace.resolve("main");
    const read = await server.app.inject({
      method: "GET",
      url: `/api/v1/refs/${main}/workspace`,
      headers: { cookie },
    });
    expect(read.statusCode).toBe(200);
    // Then the admin's door is closed: the next start takes the pictures the load stored as its own.
    // Its sweep finds nothing to add: the load recorded who stands behind each text.
    const records = () => server.db.select({ id: documentApprovals.id }).from(documentApprovals);
    const recorded = await records();
    expect(recorded.length).toBeGreaterThanOrEqual(companyTexts.size);
    await server.app.close();
    skippedSweep.mockImplementationOnce(function (this: DocumentApprovals) {
      return sweepAtStart.call(this);
    });
    const later = await startServer({
      database: server,
      config: { publicDemo: VISITORS_ONLY, localAdmin: null, repoPath },
      deps: { workspace },
    });
    await later.app.ready();
    await later.app.documentApprovals.sweep([], 0);
    expect(await records()).toEqual(recorded);
    const visitor = await visit(later.app);
    for (const { hash } of await readDemoPictures(DEMO_DIR)) {
      const picture = await later.app.inject({
        method: "GET",
        url: `/api/v1/pictures/${hash}`,
        headers: { cookie: visitor.cookie },
      });
      expect(picture.statusCode).toBe(200);
    }
  });

  test("the public routes are the ones the contract names; the visitor needs none of them to write", () => {
    const publicRoutes = EVERY_ROUTE.filter((route) => route.role === "public").map((r) => r.name);
    expect(publicRoutes.sort()).toEqual([
      "authMethods",
      "brandLogo",
      "branding",
      "health",
      "login",
      // ADR-0038: a public demo has no local accounts; the route is limited like `login`.
      "loginWithNewPassword",
      "logout",
      "oauthAuthorizationServer",
      "oauthAuthorize",
      "oauthProtectedResource",
      "oauthProtectedResourceMcp",
      "oauthRegister",
      "oauthRevoke",
      "oauthToken",
      "oidcCallback",
      "oidcLogin",
      "publicDemoSession",
      "webAssets",
    ]);
  });

  test("a visitor's refusal reads as read-only; the same routes still serve the local admin", async () => {
    const server = await demoServer(WITH_ADMIN);
    const { cookie } = await visit(server.app);
    const tokens = { method: "GET", url: API.listApiTokens.path } as const;
    const refused = await server.app.inject({ ...tokens, headers: { cookie } });
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toEqual({ code: "forbidden", message: "The public demo is read-only" });

    const admin = await login(server.app);
    expect((await server.app.inject({ ...tokens, headers: { cookie: admin } })).statusCode).toBe(
      200,
    );
    const identity = await server.app.inject({
      method: "GET",
      url: API.identitySession.path,
      headers: { cookie: admin },
    });
    expect(Session.parse(identity.json())).toMatchObject({ role: "admin", publicDemo: true });
    expect(Session.parse(identity.json()).visitor).toBeUndefined();
    // The admin's live session is kept by the visitor route, never replaced by a visitor's.
    const kept = await server.app.inject({
      method: "POST",
      url: API.publicDemoSession.path,
      headers: { cookie: admin },
    });
    expect(Session.parse(kept.json())).toMatchObject({ role: "admin" });
    expect(kept.cookies).toEqual([]);
  });

  test("the admin's sign-in attempts are limited per address and in all, right password or wrong", async () => {
    let now = new Date("2026-11-14T10:00:00Z");
    const server = await demoServer(WITH_ADMIN, {
      deps: { now: () => now, publicDemoLimits: { logins: 2, loginsTotal: 3 } },
    });
    const attempt = (password: string, address: string) =>
      server.app.inject({
        method: "POST",
        url: API.login.path,
        payload: { username: ADMIN.username, password },
        remoteAddress: address,
      });
    expect((await attempt("wrong password 1", "203.0.113.7")).statusCode).toBe(401);
    expect((await attempt("wrong password 2", "203.0.113.7")).statusCode).toBe(401);
    const third = await attempt(ADMIN.password, "203.0.113.7");
    expect(third.statusCode).toBe(429);
    expect(third.json()).toEqual({
      code: "rate_limited",
      message: "Too many sign-in attempts; try again in a minute",
    });
    expect(third.headers["retry-after"]).toBe("60");
    expect(third.cookies).toEqual([]);
    // Another address has one attempt left of the total, then nobody has.
    expect((await attempt(ADMIN.password, "203.0.113.8")).statusCode).toBe(200);
    expect((await attempt(ADMIN.password, "203.0.113.9")).statusCode).toBe(429);
    now = new Date(now.getTime() + 60_000);
    expect((await attempt(ADMIN.password, "203.0.113.7")).statusCode).toBe(200);
  });

  test("a visitor's session is no sign-in in the audit log; the admin's is", async () => {
    const events: AuditEvent[] = [];
    const server = await demoServer(WITH_ADMIN, {
      signInAudit: true,
      deps: { recordAudit: async (event) => void events.push(event) },
    });
    // Nothing about a visitor is stored (ADR-0037), and up to 240 sessions start per minute.
    expect((await visit(server.app, "203.0.113.7")).response.statusCode).toBe(200);
    expect((await visit(server.app, "203.0.113.8")).response.statusCode).toBe(200);
    expect(events).toEqual([]);
    const admin = await server.app.inject({
      method: "POST",
      url: API.login.path,
      payload: ADMIN,
    });
    expect(admin.statusCode).toBe(200);
    expect(events).toEqual([
      {
        type: "login",
        actor: { userId: admin.json().user.id, tokenId: null, transport: "rest" },
        method: "local",
      },
    ]);
  });

  test("the sign-in with a new password takes the same limits, though a demo has no local accounts", async () => {
    const server = await demoServer(WITH_ADMIN, { deps: { publicDemoLimits: { logins: 1 } } });
    const attempt = () =>
      server.app.inject({
        method: "POST",
        url: API.loginWithNewPassword.path,
        payload: { username: "anna.weber", password: "one-time", newPassword: "a new password" },
        remoteAddress: "203.0.113.7",
      });
    expect((await attempt()).statusCode).toBe(401);
    const second = await attempt();
    expect([second.statusCode, second.json().code]).toEqual([429, "rate_limited"]);
    expect(second.headers["retry-after"]).toBe("60");
  });

  test("an ordinary install does not count every sign-in attempt per minute", async () => {
    const server = await demoServer(null, { deps: { publicDemoLimits: { logins: 1 } } });
    for (let round = 0; round < 3; round++) {
      const wrong = await server.app.inject({
        method: "POST",
        url: API.login.path,
        payload: { username: ADMIN.username, password: "wrong password" },
      });
      expect(wrong.statusCode).toBe(401);
    }
  });

  test("without the flag nobody signs in: no login method, and the admin's password opens nothing", async () => {
    const server = await demoServer(VISITORS_ONLY);
    const methods = await server.app.inject({ method: "GET", url: API.authMethods.path });
    expect(methods.json()).toEqual({ local: false, oidc: null, publicDemo: true });
    const attempt = await server.app.inject({
      method: "POST",
      url: API.login.path,
      payload: ADMIN,
    });
    expect(attempt.statusCode).toBe(401);
    expect(attempt.cookies).toEqual([]);
  });
});

describe("what the app is told", () => {
  let webDir: string;
  beforeAll(async () => {
    webDir = await mkdtemp(join(tmpdir(), "c4v-public-demo-web-"));
    await mkdir(join(webDir, "assets"));
    await writeFile(
      join(webDir, "index.html"),
      '<!doctype html>\n<html lang="de">\n  <head>\n    <meta charset="UTF-8" />\n  </head>\n  <body></body>\n</html>\n',
    );
  });
  afterAll(() => rm(webDir, { recursive: true, force: true }));

  test("the login methods say it is a public demo; the branding stays the branding", async () => {
    const server = await demoServer(WITH_ADMIN);
    const methods = await server.app.inject({ method: "GET", url: API.authMethods.path });
    expect(AuthMethods.parse(methods.json())).toEqual({
      local: true,
      oidc: null,
      publicDemo: true,
    });
    expect(methods.json()).not.toHaveProperty("publicDemoLinks");
    const branding = await server.app.inject({ method: "GET", url: API.branding.path });
    expect(branding.json()).toEqual({ name: null, logoUrl: null, accent: null });
  });

  test("the session and the login methods carry the operator's legal pages, only those set", async () => {
    const server = await demoServer({
      ...VISITORS_ONLY,
      imprintUrl: "https://example.com/impressum",
      privacyUrl: "/datenschutz",
    });
    const methods = await server.app.inject({ method: "GET", url: API.authMethods.path });
    expect(AuthMethods.parse(methods.json())).toMatchObject({
      publicDemo: true,
      publicDemoLinks: { imprint: "https://example.com/impressum", privacy: "/datenschutz" },
    });
    const { cookie } = await visit(server.app);
    const session = await server.app.inject({
      method: "GET",
      url: API.session.path,
      headers: { cookie },
    });
    expect(Session.parse(session.json()).publicDemoLinks).toEqual({
      imprint: "https://example.com/impressum",
      privacy: "/datenschutz",
    });
  });

  test("the demo in the other language is named with its language, once a demo company is there (#1027)", async () => {
    const otherLanguageUrl = "https://demo-en.example.com/";
    const linksOf = async (app: FastifyInstance) =>
      AuthMethods.parse((await app.inject({ method: "GET", url: API.authMethods.path })).json())
        .publicDemoLinks;
    const server = await demoServer({ ...VISITORS_ONLY, otherLanguageUrl });
    const other = { url: otherLanguageUrl, language: "en" };
    expect(await linksOf(server.app)).toEqual({ other });
    const { cookie } = await visit(server.app);
    const url = API.session.path;
    const session = await server.app.inject({ method: "GET", url, headers: { cookie } });
    expect(Session.parse(session.json()).publicDemoLinks).toEqual({ other });
    const { shared } = empty();
    const waiting = await startServer({
      config: { publicDemo: { ...WITH_ADMIN, otherLanguageUrl }, repoPath: shared.repoPath },
      deps: { workspace: shared.workspace },
    });
    await waiting.app.ready();
    expect(await linksOf(waiting.app)).toBeUndefined();
  });

  test("one legal page set is carried alone", async () => {
    const onlyImprint = await demoServer({ ...VISITORS_ONLY, imprintUrl: "/impressum" });
    const fewer = await onlyImprint.app.inject({ method: "GET", url: API.authMethods.path });
    expect(fewer.json().publicDemoLinks).toEqual({ imprint: "/impressum" });
  });

  test("the app shell asks search engines to leave the demo out, unless noindex is off", async () => {
    const shell = async (publicDemo: PublicDemoConfig | null) => {
      const server = await demoServer(publicDemo, { config: { webDir } });
      const response = await server.app.inject({ method: "GET", url: "/r/main/landscape" });
      expect(response.statusCode).toBe(200);
      expect(response.headers["content-type"]).toBe("text/html; charset=utf-8");
      expect(response.headers["cache-control"]).toBe("no-cache");
      expect(response.headers["content-security-policy"]).toContain("default-src 'self'");
      return response.body;
    };
    const hidden = await shell(VISITORS_ONLY);
    expect(hidden).toContain(`<head>\n    ${NOINDEX_META}\n    <meta charset="UTF-8" />`);
    expect(await shell({ ...VISITORS_ONLY, noindex: false })).not.toContain("robots");
    expect(await shell(null)).not.toContain("robots");
  });

  test("withNoindex puts the meta first in the head and refuses a shell without one", () => {
    expect(withNoindex('<html><head lang="x"><title>t</title></head></html>')).toBe(
      `<html><head lang="x">\n    ${NOINDEX_META}<title>t</title></head></html>`,
    );
    expect(() => withNoindex("<html><header></header></html>")).toThrow("no <head>");
  });
});
