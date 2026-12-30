import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DiagnosticsResponse, DocumentStatesResponse, RefsResponse } from "@c4visual/api-contract";
import type { GitWorkspace } from "@c4visual/workspace";
import type { FastifyInstance } from "fastify";
import { describe, expect, onTestFinished, test } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { MIRROR_OFF } from "../src/config.ts";
import { documentConfirmations, pictures, users } from "../src/db/schema.ts";
import { DemoManifest, parsePatch, readDemoLayer } from "../src/demo/demo-layer.ts";
import { readDemoPictures } from "../src/demo/demo-pictures.ts";
import type { AuditEvent, RefUpdateEvent } from "../src/write/audit.ts";
import {
  companyTexts,
  companyUpload,
  DEMO_DIR,
  COMPANY_DIR as EXAMPLE_DIR,
  companyFiles as example,
} from "./demo-company.ts";
import { type SeededRepository, useSeededRepository } from "./git-seed.ts";
import { login, sessionFor, type TestServerOptions, userWith, useTestServer } from "./helpers.ts";
import { EXAMPLE_UPLOAD_TIMEOUT } from "./model-fixtures.ts";

// "Beispielunternehmen laden": `POST /api/v1/admin/demo` loads the demo
// company onto an empty repository through the write paths, on real git. The expected
// diagnostics are the READMEs' tables: the demo company's for `main` and the snapshot (the same
// findings), `main`'s without the findings the demo layer's README lists as resolved for the
// scenario, the ERP's copies at the own DWH's tables.

const manifest = DemoManifest.parse(
  JSON.parse(await readFile(join(DEMO_DIR, "demo.json"), "utf8")),
);

const SNAPSHOT = "snapshot/ist-2026-q3";
const SCENARIO = "scenario/soll-2027";

// The compiler runs on this thread and is warmed with the demo company: a load compiles it three
// times.
const startServer = useTestServer({ warm: true, compiles: example, compileInProcess: true });

const FILES: Readonly<Record<string, string>> = {
  "c4visual.json": '{ "dslVersion": "0" }\n',
  "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
};
const empty = useSeededRepository([], { answerRepeats: true, followRefs: true });
const withMain = useSeededRepository([{ ref: "main", parent: null, files: FILES }], {
  answerRepeats: true,
  followRefs: true,
});
const tagOnly = useSeededRepository(
  [
    { ref: null, parent: null, files: FILES },
    { tag: "snapshot/alt", at: 0 },
  ],
  { answerRepeats: true, followRefs: true },
);
const archiveOnly = useSeededRepository(
  [{ ref: "refs/archive/scenario/alt", parent: null, files: FILES }],
  { answerRepeats: true, followRefs: true },
);

async function serverOn(
  repository: () => SeededRepository,
  options: TestServerOptions = {},
): Promise<{
  app: FastifyInstance;
  server: Awaited<ReturnType<typeof startServer>>;
  repository: GitWorkspace;
}> {
  const { repoPath, workspace } = await repository().copy();
  const server = await startServer({
    ...options,
    config: { ...options.config, repoPath },
    deps: { ...options.deps, workspace },
  });
  return { app: server.app, server, repository: workspace };
}

/** A temporary folder, removed after the test. */
async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "c4v-demo-test-"));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

/** A tiny demo layer: `FILES` with an organization as its example, the steps and their patches. */
async function layer(
  steps: readonly object[],
  patches: Readonly<Record<string, string>> = {},
): Promise<string> {
  const dir = await tempDir();
  const files = { ...FILES, "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n' };
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, "example", path)), { recursive: true });
    await writeFile(join(dir, "example", path), content);
  }
  for (const [path, content] of Object.entries(patches)) await writeFile(join(dir, path), content);
  await writeFile(join(dir, "demo.json"), JSON.stringify({ example: "example", steps }));
  return dir;
}

function loadDemo(app: FastifyInstance, headers: Record<string, string>) {
  return app.inject({ method: "POST", url: "/api/v1/admin/demo", headers });
}

interface Expected {
  readonly severity: string;
  readonly code: string;
  readonly target: string;
}

/** The rows of a README's diagnostics table, checked against the counts it states. */
function tableRows(text: string): Expected[] {
  const rows = [
    ...text.matchAll(/^\| (error|warning|info) \| (C4V-[A-Z]+-\d{3}) \| `([^`]+)`/gm),
  ].map(([, severity, code, target]) => ({ severity, code, target }) as Expected);
  const counts = text.match(/(\d+) errors, (\d+) warnings, (\d+) infos/);
  expect(counts, "the README states the counts").not.toBeNull();
  const [, errors, warnings, infos] = counts ?? [];
  expect(rows.filter((row) => row.severity === "error")).toHaveLength(Number(errors));
  expect(rows.filter((row) => row.severity === "warning")).toHaveLength(Number(warnings));
  expect(rows.filter((row) => row.severity === "info")).toHaveLength(Number(infos));
  return sorted(rows);
}

/** The rows of a table of resolved findings (no counts to check). */
function resolvedRows(text: string): Expected[] {
  return [...text.matchAll(/^\| (error|warning|info) \| (C4V-[A-Z]+-\d{3}) \| `([^`]+)`/gm)].map(
    ([, severity, code, target]) => ({ severity, code, target }) as Expected,
  );
}

/** The demo layer README's section of a ref: from its `### \`<ref>\`` heading to the next one. */
async function demoSection(ref: string): Promise<string> {
  const readme = await readFile(join(DEMO_DIR, "README.md"), "utf8");
  const start = readme.indexOf(`\n### \`${ref}\``);
  expect(start, `README section for ${ref}`).toBeGreaterThan(-1);
  const end = readme.indexOf("\n#", start + 1);
  return readme.slice(start, end === -1 ? undefined : end);
}

const label = (row: Expected) => `${row.target} ${row.severity} ${row.code}`;
const sorted = (rows: Expected[]) => [...rows].sort((a, b) => (label(a) < label(b) ? -1 : 1));

async function diagnosticsOf(
  app: FastifyInstance,
  cookie: string,
  ref: string,
): Promise<Expected[]> {
  const response = await app.inject({
    method: "GET",
    url: `/api/v1/refs/${encodeURIComponent(ref)}/diagnostics`,
    headers: { cookie },
  });
  expect(response.statusCode, ref).toBe(200);
  const { diagnostics } = DiagnosticsResponse.parse(response.json());
  return sorted(
    diagnostics.map(({ severity, code, target }) => ({ severity, code, target: target ?? "" })),
  );
}

async function refsOf(app: FastifyInstance, cookie: string): Promise<RefsResponse> {
  const response = await app.inject({ method: "GET", url: "/api/v1/refs", headers: { cookie } });
  expect(response.statusCode).toBe(200);
  return RefsResponse.parse(response.json());
}

describe("POST /api/v1/admin/demo on an empty repository", () => {
  test("loads main, the snapshot and the scenario through the write paths, audited", {
    timeout: EXAMPLE_UPLOAD_TIMEOUT,
  }, async () => {
    const events: RefUpdateEvent[] = [];
    const confirmed: AuditEvent[] = [];
    const { app, server, repository } = await serverOn(empty, {
      deps: {
        recordAudit: async (event) => {
          if (event.type === "ref-update") events.push(event);
          if (event.type === "document-confirmation") confirmed.push(event);
        },
      },
    });
    const cookie = await login(app);
    const accounts = (await server.db.select({ id: users.id }).from(users)).length;
    expect(await refsOf(app, cookie)).toEqual({ refs: [] });

    // Two at once: the second waits for the first, then finds the repository loaded.
    const [first, second] = await Promise.all([
      loadDemo(app, { cookie }),
      loadDemo(app, { cookie }),
    ]);
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(409);
    expect(second.json()).toEqual({
      code: "conflict",
      message: "The repository is not empty; the demo loads into an empty one only",
      details: { reason: "not-empty" },
    });
    const loaded = RefsResponse.parse(first.json());
    expect(loaded).toEqual(await refsOf(app, cookie));
    expect(loaded.refs.map((ref) => ref.name)).toEqual(["main", SCENARIO, SNAPSHOT]);

    // main and the snapshot: the demo company, exactly its README's diagnostics; the scenario:
    // those without the ones the demo layer's README lists as resolved.
    const company = tableRows(await readFile(join(EXAMPLE_DIR, "README.md"), "utf8"));
    expect(await diagnosticsOf(app, cookie, "main")).toEqual(company);
    expect(await diagnosticsOf(app, cookie, SNAPSHOT)).toEqual(company);
    const resolved = new Set(resolvedRows(await demoSection(SCENARIO)).map(label));
    expect(resolved.size).toBeGreaterThan(0);
    // The ERP's copies (C4V-SRC-003) move with their DWH tables onto the own DWH's schema, as
    // the layer's README says.
    expect(await diagnosticsOf(app, cookie, SCENARIO)).toEqual(
      sorted(
        company
          .filter((row) => !resolved.has(label(row)))
          .map((row) =>
            row.code === "C4V-SRC-003"
              ? { ...row, target: row.target.replace("schema:bi_mart.", "schema:bi_eigen_mart.") }
              : row,
          ),
      ),
    );

    // The history: the predecessor, then the demo company on main; the snapshot on the predecessor;
    // the scenario's overlay on top of main. Commit messages from the manifest, origin upload.
    const [main, snapshot, scenario] = [
      loaded.refs[0],
      loaded.refs.find((ref) => ref.name === SNAPSHOT),
      loaded.refs.find((ref) => ref.name === SCENARIO),
    ];
    if (main === undefined || snapshot === undefined || scenario === undefined) {
      throw new Error("a demo ref is missing");
    }
    const commits = manifest.steps.flatMap((step) => (step.kind === "commit" ? [step] : []));
    const mainHead = await repository.readCommit(main.commit);
    expect(mainHead?.parents).toEqual([snapshot.commit]);
    expect(mainHead?.message).toContain(commits[1]?.message);
    expect(mainHead?.message).toContain("C4visual-Origin: upload");
    const predecessor = await repository.readCommit(snapshot.commit);
    expect(predecessor?.parents).toEqual([]);
    expect(predecessor?.message).toContain(commits[0]?.message);
    const overlay = await repository.readCommit(scenario.commit);
    expect(overlay?.parents).toEqual([main.commit]);
    expect(overlay?.message).toContain(commits[2]?.message);
    expect(overlay?.author.name).toBe("admin");
    const note = manifest.steps.find((step) => step.kind === "snapshot")?.note;
    expect(snapshot.snapshot).toMatchObject({ createdBy: "admin", note });

    // main holds exactly the demo company's workspace files (no README); the snapshot differs in the
    // predecessor patch's files only, the scenario in the scenario patch's.
    const changed = async (from: string, to: string) => {
      const [a, b] = await Promise.all([repository.readFiles(from), repository.readFiles(to)]);
      return [...new Set([...a.keys(), ...b.keys()])].filter((path) => a.get(path) !== b.get(path));
    };
    const patched = async (patch: string) =>
      [...parsePatch(await readFile(join(DEMO_DIR, patch), "utf8")).keys()].sort();
    expect(await repository.readFiles(main.commit)).toEqual(example);
    for (const { commit } of loaded.refs) {
      const texts = new Map<string, string | null>();
      for await (const { path, text } of repository.documentTexts(commit)) texts.set(path, text);
      expect(texts).toEqual(companyTexts);
    }
    // The pictures those texts name are there for every reader.
    const viewer = await sessionFor(server, [{ role: "viewer" }]);
    const demoPictures = await readDemoPictures(DEMO_DIR);
    expect(demoPictures.length).toBeGreaterThan(0);
    for (const { hash, content } of demoPictures) {
      const picture = await app.inject({
        method: "GET",
        url: `/api/v1/pictures/${hash}`,
        headers: { cookie: viewer.cookie },
      });
      expect(picture.statusCode).toBe(200);
      expect(Buffer.compare(picture.rawPayload, content)).toBe(0);
    }
    expect((await changed(main.commit, snapshot.commit)).sort()).toEqual(
      await patched("predecessor.patch"),
    );
    expect((await changed(main.commit, scenario.commit)).sort()).toEqual(
      await patched("scenario.patch"),
    );

    // Every step audited by its own write path, as the admin over REST, in order.
    const actor = { userId: expect.any(String), tokenId: null, transport: "rest" };
    expect(
      events.map(({ origin, ref, old, new: next }) => ({ origin, ref, old, new: next })),
    ).toEqual([
      { origin: "upload", ref: "main", old: null, new: snapshot.commit },
      { origin: "ref", ref: SNAPSHOT, old: null, new: snapshot.commit },
      { origin: "upload", ref: "main", old: snapshot.commit, new: main.commit },
      { origin: "ref", ref: SCENARIO, old: null, new: main.commit },
      { origin: "upload", ref: SCENARIO, old: main.commit, new: scenario.commit },
    ]);
    for (const event of events) expect(event.actor).toEqual(actor);
    expect(server.logs.some((line) => line.includes('"msg":"demo loaded"'))).toBe(true);

    // Its knowledge sources came along, and an AI client may read them (#668).
    const ask = async (name: string, args: object) => {
      const answer = await app.inject({
        ...{ method: "POST", url: "/mcp" },
        headers: { cookie, accept: "application/json, text/event-stream" },
        payload: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
      });
      return JSON.parse(answer.json().result.content[0].text);
    };
    const { sources } = await ask("list_knowledge_sources", { element: "erp" });
    const [wiki] = sources.filter(({ language }: { language?: string }) => language === "en");
    const page = createHash("sha256").update("en/purchasing/error-ek-2140").digest("hex");
    const read = await ask("get_knowledge_page", { source: wiki.source, page: page.slice(0, 32) });
    expect(read).toMatchObject({
      ...{ source: { state: "not-approved" }, page: { above: [{ title: "Purchasing" }] } },
      foreignText: expect.stringContaining("> ## Why it appears"),
    });
    const { dictionaries } = await ask("search_tables", { text: "lieferant_bank" });
    expect(dictionaries[0].tables[0]).toMatchObject({ name: "LIEFERANT_BANK", match: "table" });

    // Four of its texts are approved by their department, recognisable as the demo's, and the others are open (#853).
    const get = async (url: string) =>
      (
        await app.inject({ method: "GET", url: `/api/v1/refs/main/${url}`, headers: { cookie } })
      ).json();
    const { documents } = DocumentStatesResponse.parse(await get("documents/states"));
    const approved = documents.filter(({ state }) => state === "approved");
    expect(approved.map(({ document, changed, demo }) => [document, changed, demo]).sort()).toEqual(
      [
        ["document:auftragsabwicklung.kundenauftrag_anlegen", false, true],
        ["document:einkauf.bestellung_freigeben", false, true],
        // By the admin who loaded it, as every guide of the catalog an Expert brings in.
        ["document:erp_fehlermeldungen", false, undefined],
        ["document:logistik.lieferung_annehmen", false, true],
        ["document:qualitaet.endpruefung_am_pruefstand", false, true],
      ],
    );
    expect(documents.filter(({ state }) => state === "taken-over").length).toBeGreaterThan(3);
    expect(documents.filter(({ demo, state }) => demo === true && state !== "approved")).toEqual(
      [],
    );
    const key = "document:einkauf.bestellung_freigeben";
    const byDemo = { state: "approved", person: "Einkauf (Beispielunternehmen)" };
    expect((await get(`documents/${key}`)).approval).toMatchObject(byDemo);
    expect((await get(`documents/${key}/versions`)).versions[0].approval).toMatchObject(byDemo);
    // An AI client learns it, too, at the document, at its step and in a search.
    expect(await ask("get_document", { document: key })).toMatchObject({
      state: "approved",
      demo: true,
    });
    const guide = await ask("get_document", { document: "erp_fehlermeldungen" });
    expect(guide).toMatchObject({ state: "approved" });
    expect(guide).not.toHaveProperty("demo");
    const journey = await ask("get_process_journey", { process: "p2p" });
    const ofStep = journey.documents.map((one: { document: string; demo?: true }) => [
      one.document,
      one.demo,
    ]);
    expect(ofStep).toContainEqual([key, true]);
    expect(ofStep).toContainEqual(["document:einkauf.bestellung_anlegen", undefined]);
    // Nobody confirmed anything, so nobody is said to have, and nobody got an account or a right.
    const said = await server.db.select().from(documentConfirmations);
    expect(said.map(({ personId, commit }) => [personId, commit])).toEqual(
      Array.from({ length: 4 }, () => [null, main.commit]),
    );
    expect(confirmed).toEqual([]);
    expect(await server.db.select({ id: users.id }).from(users)).toHaveLength(accounts + 1);

    // Once loaded, never again.
    const again = await loadDemo(app, { cookie });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toMatchObject({ code: "conflict", details: { reason: "not-empty" } });
    expect(events).toHaveLength(5);
    expect(await server.db.select().from(documentConfirmations)).toHaveLength(4);
  });

  test("a scenario may start from a snapshot the load took: it starts at the snapshot's commit", async () => {
    const dir = await layer(
      [
        { kind: "commit", ref: "main", message: "Demo" },
        { kind: "snapshot", name: "ist", ref: "main" },
        { kind: "commit", ref: "main", patch: "erp.patch", message: "ERP umbenannt" },
        { kind: "scenario", name: "soll", from: "snapshot/ist" },
      ],
      {
        "erp.patch": [
          "--- a/catalog/systems.c4v",
          "+++ b/catalog/systems.c4v",
          "@@ -1 +1 @@",
          '-system erp "ERP" {',
          '+system erp "ERP-System" {',
          "",
        ].join("\n"),
      },
    );
    const { app, repository } = await serverOn(empty, { config: { demoDir: dir } });
    const response = await loadDemo(app, { cookie: await login(app) });
    expect(response.statusCode).toBe(201);
    const snapshot = await repository.resolve("refs/tags/snapshot/ist");
    expect(snapshot).not.toBeNull();
    expect(await repository.resolve("scenario/soll")).toBe(snapshot);
    expect(await repository.resolve("main")).not.toBe(snapshot);
  });
});

describe("POST /api/v1/admin/demo is refused", () => {
  test.each([
    ["a branch", withMain],
    ["only a tag", tagOnly],
    ["only an archive ref", archiveOnly],
  ])("when the repository has %s: 409 not-empty, nothing written", async (_, seeded) => {
    const events: RefUpdateEvent[] = [];
    const { app, server, repository } = await serverOn(seeded, {
      deps: { recordAudit: async (e) => void (e.type === "ref-update" && events.push(e)) },
    });
    const before = await repository.listBranches();
    const response = await loadDemo(app, { cookie: await login(app) });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: "conflict", details: { reason: "not-empty" } });
    expect(await repository.listBranches()).toEqual(before);
    expect(events).toEqual([]);
    expect(await server.db.select().from(documentConfirmations)).toEqual([]);
  });

  test.each([
    ["a mirror URL", { url: "https://git.example.com/architektur/c4visual.git", token: null }],
    ["a mirror URL and token", { url: "https://git.example.com/a/c4visual.git", token: "t0ken" }],
  ])("when %s is configured: 409 mirror-configured, nothing written", async (_, mirror) => {
    // A configured mirror's startup push never leaves the machine: an empty repository has none.
    const { app, repository } = await serverOn(empty, {
      config: { mirror: { ...MIRROR_OFF, ...mirror } },
      deps: { mirror: { push: async () => ({ status: "empty" }) } },
    });
    const response = await loadDemo(app, { cookie: await login(app) });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({
      code: "conflict",
      message: "A push mirror is configured; the demo is not loaded",
      details: { reason: "mirror-configured" },
    });
    expect(await repository.hasRefs()).toBe(false);
  });

  test("for experts, keyusers and viewers, and for an admin token without the commit scope", async () => {
    const { app, server, repository } = await serverOn(empty);
    for (const role of ["expert", "keyuser", "viewer"] as const) {
      const { cookie } = await sessionFor(server, [
        role === "keyuser" ? { role, department: "einkauf" } : { role },
      ]);
      const response = await loadDemo(app, { cookie });
      expect(response.statusCode, role).toBe(403);
      expect(response.json(), role).toEqual({
        code: "forbidden",
        message: "Requires role admin",
      });
    }
    const userId = await userWith(server, [{ role: "admin" }]);
    const { token } = await createApiToken(server.db, {
      userId,
      name: "demo",
      expiresInDays: 1,
      scopes: ["read", "propose"],
    });
    const response = await loadDemo(app, { authorization: `Bearer ${token}` });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: "forbidden", details: { scope: "commit" } });
    expect(await repository.hasRefs()).toBe(false);
  });

  test("by a low upload limit: 413 payload_too_large on the first step, nothing written", async () => {
    const events: RefUpdateEvent[] = [];
    const { app, repository } = await serverOn(empty, {
      config: { upload: { maxBytes: 1024, maxFiles: 1000 } },
      deps: { recordAudit: async (e) => void (e.type === "ref-update" && events.push(e)) },
    });
    const response = await loadDemo(app, { cookie: await login(app) });
    expect(response.statusCode).toBe(413);
    expect(response.json()).toMatchObject({
      code: "payload_too_large",
      details: { limit: "maxBytes", maxBytes: 1024 },
    });
    expect(await repository.hasRefs()).toBe(false);
    expect(events).toEqual([]);
  });

  test("by a picture store without room: 409 picture_store_full, nothing written", {
    timeout: EXAMPLE_UPLOAD_TIMEOUT,
  }, async () => {
    const { app, server, repository } = await serverOn(empty, {
      config: { pictures: { maxBytes: 1024 * 1024, maxTotalBytes: 100 * 1024 } },
    });
    const response = await loadDemo(app, { cookie: await login(app) });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      code: "picture_store_full",
      details: { maxTotalBytes: 100 * 1024 },
    });
    expect(await repository.hasRefs()).toBe(false);
    expect(await server.db.select({ hash: pictures.hash }).from(pictures)).toEqual([]);
  });

  test("by an upload limit only its last commit exceeds: 413 before the first commit, nothing written", {
    timeout: EXAMPLE_UPLOAD_TIMEOUT,
  }, async () => {
    // The demo layer itself: a limit its first two commits fit and its scenario commit does not.
    const sizes = (await readDemoLayer(DEMO_DIR)).flatMap((step) =>
      step.kind === "commit"
        ? [[...step.files.values()].reduce((sum, text) => sum + Buffer.byteLength(text), 0)]
        : [],
    );
    const [first = 0, second = 0, last = 0] = sizes;
    const maxBytes = Math.max(first, second);
    expect(last, "the scenario commit is the largest").toBeGreaterThan(maxBytes);
    const events: RefUpdateEvent[] = [];
    const { app, repository } = await serverOn(empty, {
      config: { upload: { maxBytes, maxFiles: 1000 } },
      deps: { recordAudit: async (e) => void (e.type === "ref-update" && events.push(e)) },
    });
    const response = await loadDemo(app, { cookie: await login(app) });
    expect(response.statusCode).toBe(413);
    expect(response.json()).toMatchObject({
      code: "payload_too_large",
      details: { limit: "maxBytes", maxBytes },
    });
    expect(await repository.hasRefs()).toBe(false);
    expect(events).toEqual([]);
  });

  test("by a later commit the write gate refuses: 422 before the first commit, nothing written", async () => {
    const events: RefUpdateEvent[] = [];
    const dir = await layer(
      [
        { kind: "commit", ref: "main", message: "Demo" },
        { kind: "snapshot", name: "ist", ref: "main" },
        { kind: "commit", ref: "main", patch: "broken.patch", message: "Kaputt" },
      ],
      {
        "broken.patch": [
          "--- a/catalog/systems.c4v",
          "+++ b/catalog/systems.c4v",
          "@@ -2 +2 @@",
          "-  category erp",
          '+  category "erp',
          "",
        ].join("\n"),
      },
    );
    const { app, repository } = await serverOn(empty, {
      config: { demoDir: dir },
      deps: { recordAudit: async (e) => void (e.type === "ref-update" && events.push(e)) },
    });
    const response = await loadDemo(app, { cookie: await login(app) });
    expect(response.statusCode).toBe(422);
    const body = response.json();
    expect(body).toMatchObject({ code: "compile_errors" });
    expect(body.details.introduced.length).toBeGreaterThan(0);
    expect(await repository.hasRefs()).toBe(false);
    expect(events).toEqual([]);
  });

  test("by a later commit that changes nothing: 422 invalid_upload before the first commit", async () => {
    const dir = await layer([
      { kind: "commit", ref: "main", message: "Demo" },
      { kind: "commit", ref: "main", message: "Noch einmal" },
    ]);
    const { app, repository } = await serverOn(empty, { config: { demoDir: dir } });
    const response = await loadDemo(app, { cookie: await login(app) });
    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({
      code: "invalid_upload",
      details: { reason: "no-changes" },
    });
    expect(await repository.hasRefs()).toBe(false);
  });

  test.each([
    [
      "commits to a scenario before it exists",
      [{ kind: "commit", ref: "scenario/soll", message: "Demo" }],
    ],
    [
      "takes a snapshot before main has a commit",
      [
        { kind: "snapshot", name: "ist", ref: "main" },
        { kind: "commit", ref: "main", message: "Demo" },
      ],
    ],
    [
      "names a snapshot twice",
      [
        { kind: "commit", ref: "main", message: "Demo" },
        { kind: "snapshot", name: "ist", ref: "main" },
        { kind: "snapshot", name: "ist", ref: "main" },
      ],
    ],
    [
      "names a scenario twice",
      [
        { kind: "commit", ref: "main", message: "Demo" },
        { kind: "scenario", name: "soll", from: "main" },
        { kind: "scenario", name: "soll", from: "main" },
      ],
    ],
  ])("with a layer that %s: 500 before anything is written", async (_, steps) => {
    const dir = await layer(steps);
    const { app, repository } = await serverOn(empty, { config: { demoDir: dir } });
    const response = await loadDemo(app, { cookie: await login(app) });
    expect(response.statusCode).toBe(500);
    expect(await repository.hasRefs()).toBe(false);
  });

  test.each([
    ["snapshot", { kind: "snapshot", name: "ist", ref: "main" }, "snapshot/ist"],
    ["scenario", { kind: "scenario", name: "soll", from: "main" }, "scenario/soll"],
  ])(
    "when the %s was created meanwhile: 409 ref_changed with the ref, never conflict",
    async (kind, step, ref) => {
      // The repository was empty when the load began; another write creates the ref right after
      // the first commit (its audit event), before the load's own step.
      const dir = await layer([{ kind: "commit", ref: "main", message: "Demo" }, step]);
      let repository: GitWorkspace | undefined;
      const tagger = { name: "Andere", email: "andere@example.com", date: new Date(0) };
      const server = await serverOn(empty, {
        config: { demoDir: dir },
        deps: {
          recordAudit: async (event) => {
            if (event.type !== "ref-update" || event.origin !== "upload" || event.new === null) {
              return;
            }
            if (repository === undefined) throw new Error("the repository is not open yet");
            if (kind === "snapshot") {
              await repository.createTag({ name: ref, target: event.new, tagger, message: "x" });
            } else {
              await repository.createBranch(ref, event.new);
            }
          },
        },
      });
      repository = server.repository;
      const response = await loadDemo(server.app, { cookie: await login(server.app) });
      expect(response.statusCode).toBe(409);
      expect(response.json()).toEqual({
        code: "ref_changed",
        message: `${ref} was created meanwhile`,
        details: { ref },
      });
      // The steps before it stay.
      expect(await repository.resolve("main")).not.toBeNull();
    },
  );

  test("when an import creates main after the emptiness check: 409 ref_changed, the import stays", async () => {
    // Another write lands between the load's emptiness check and its first commit (here: right
    // after `hasRefs` answered). The demo is never laid over it.
    const dir = await layer([{ kind: "commit", ref: "main", message: "Demo" }]);
    const { repoPath, workspace } = await empty().copy();
    let armed = false;
    let imported: string | undefined;
    const hasRefs = workspace.hasRefs.bind(workspace);
    workspace.hasRefs = async () => {
      const answer = await hasRefs();
      if (!armed) return answer;
      armed = false;
      const result = await workspace.commit({
        ref: "main",
        expectedParent: null,
        changes: { upsert: new Map(Object.entries(FILES)) },
        author: { name: "Import", email: "import@example.com", date: new Date(0) },
        message: "Import",
      });
      if (result.status !== "committed") throw new Error("the import did not commit");
      imported = result.commit;
      return answer;
    };
    const server = await startServer({
      config: { repoPath, demoDir: dir },
      deps: { workspace },
    });
    const cookie = await login(server.app);
    armed = true;
    const response = await loadDemo(server.app, { cookie });
    expect(imported).toBeDefined();
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      code: "ref_changed",
      details: { ref: "main", expected: null, actual: imported },
    });
    expect(await workspace.resolve("main")).toBe(imported);
  });

  test("when another write moves main after the load's last step, the approvals stand on the load's own commit", async () => {
    const added = (path: string, lines: readonly string[]) => [
      ...["--- /dev/null", `+++ b/${path}`, `@@ -0,0 +1,${lines.length} @@`],
      ...lines.map((line) => `+${line}`),
    ];
    const file = "departments/einkauf/bestellen.md";
    const approval = { document: "document:einkauf.bestellen", file, department: "Einkauf" };
    const dir = await layer(
      [{ kind: "commit", ref: "main", patch: "add.patch", message: "Demo" }],
      {
        "add.patch": [
          ...added("departments/einkauf/einkauf.c4v", [
            'department einkauf "Einkauf" {',
            '  document bestellen "Bestellen" {',
            "    kind work_instruction",
            '    file "bestellen.md"',
            "  }",
            "}",
          ]),
          ...added(file, ["Maske oeffnen."]),
          "",
        ].join("\n"),
        "approvals.json": JSON.stringify([approval]),
      },
    );
    let repository: GitWorkspace | undefined;
    let own: string | null = null;
    const server = await serverOn(empty, {
      config: { demoDir: dir },
      deps: {
        recordAudit: async (event) => {
          if (event.type !== "ref-update" || own !== null || event.new === null) return;
          own = event.new;
          await repository?.commit({
            ...{ ref: "main", expectedParent: own, message: "Andere" },
            changes: { upsert: new Map([["catalog/crm.c4v", 'system crm "CRM" {\n}\n']]) },
            author: { name: "Andere", email: "andere@example.com", date: new Date(0) },
          });
        },
      },
    });
    repository = server.repository;
    const response = await loadDemo(server.app, { cookie: await login(server.app) });
    expect(response.statusCode, response.body).toBe(201);
    expect(await repository.resolve("main")).not.toBe(own);
    const stored = await server.server.db.select().from(documentConfirmations);
    expect(stored.map(({ commit, personName }) => [commit, personName])).toEqual([
      [own, "Einkauf (Beispielunternehmen)"],
    ]);
  });

  test("when another write moves main after the first commit: 409 ref_changed, nothing laid over it", async () => {
    const dir = await layer(
      [
        { kind: "commit", ref: "main", message: "Demo" },
        { kind: "commit", ref: "main", patch: "erp.patch", message: "ERP umbenannt" },
      ],
      {
        "erp.patch": [
          "--- a/catalog/systems.c4v",
          "+++ b/catalog/systems.c4v",
          "@@ -1 +1 @@",
          '-system erp "ERP" {',
          '+system erp "ERP-System" {',
          "",
        ].join("\n"),
      },
    );
    let repository: GitWorkspace | undefined;
    let other: string | undefined;
    const server = await serverOn(empty, {
      config: { demoDir: dir },
      deps: {
        // Another write moves main right after the load's first commit (its audit event).
        recordAudit: async (event) => {
          if (event.type !== "ref-update" || event.origin !== "upload" || event.new === null) {
            return;
          }
          if (repository === undefined) throw new Error("the repository is not open yet");
          if (other !== undefined) return;
          const result = await repository.commit({
            ref: "main",
            expectedParent: event.new,
            changes: { upsert: new Map([["catalog/crm.c4v", 'system crm "CRM" {\n}\n']]) },
            author: { name: "Andere", email: "andere@example.com", date: new Date(0) },
            message: "Andere",
          });
          if (result.status !== "committed") throw new Error("the other write did not commit");
          other = result.commit;
        },
      },
    });
    repository = server.repository;
    const response = await loadDemo(server.app, { cookie: await login(server.app) });
    expect(other).toBeDefined();
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({
      code: "ref_changed",
      details: { ref: "main", actual: other },
    });
    expect(await repository.resolve("main")).toBe(other);
  });

  test("with a broken demo layer: 500 before anything is written", async () => {
    const dir = await tempDir();
    await writeFile(
      join(dir, "demo.json"),
      JSON.stringify({ example: EXAMPLE_DIR, steps: [{ kind: "commit", ref: "main" }] }),
    );
    const { app, repository } = await serverOn(empty, { config: { demoDir: dir } });
    const response = await loadDemo(app, { cookie: await login(app) });
    expect(response.statusCode).toBe(500);
    expect(await repository.hasRefs()).toBe(false);
  });
});

describe("readDemoLayer", () => {
  test("the steps of the manifest, each commit with the demo company's files and its patch", async () => {
    const steps = await readDemoLayer(DEMO_DIR);
    expect(steps.map((step) => step.kind)).toEqual(manifest.steps.map((step) => step.kind));
    const [predecessor, , company, , scenario] = steps;
    if (
      predecessor?.kind !== "commit" ||
      company?.kind !== "commit" ||
      scenario?.kind !== "commit"
    ) {
      throw new Error("expected three commit steps");
    }
    expect(company.files).toEqual(companyUpload);
    expect([...company.files.keys()]).not.toContain("README.md");
    expect(predecessor.files.get("c4visual.json")).toBe(example.get("c4visual.json"));
    expect(predecessor.files).not.toEqual(companyUpload);
    expect(scenario.files).not.toEqual(companyUpload);
  });

  test("refuses a manifest outside the format", async () => {
    const dir = await tempDir();
    for (const manifest of [
      { example: "../x", steps: [] },
      { example: "../x", steps: [{ kind: "tag", name: "x" }] },
      { example: "../x", steps: [{ kind: "snapshot", name: "Ist 2026", ref: "main" }] },
      { example: "../x", steps: [{ kind: "commit", ref: "proposal/1", message: "x" }] },
    ]) {
      await writeFile(join(dir, "demo.json"), JSON.stringify(manifest));
      await expect(readDemoLayer(dir), JSON.stringify(manifest)).rejects.toThrow();
    }
  });
});
