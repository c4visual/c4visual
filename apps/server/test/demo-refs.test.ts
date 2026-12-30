import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DiagnosticsResponse, RefsResponse } from "@c4visual/api-contract";
import type { GitWorkspace } from "@c4visual/workspace";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { FastifyInstance } from "fastify";
import { describe, expect, test } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { documentConfirmations, pictures } from "../src/db/schema.ts";
import { readDemoPictures } from "../src/demo/demo-pictures.ts";
import { demoRefName } from "../src/demo/load-demo-refs.ts";
import type { RefUpdateEvent } from "../src/write/audit.ts";
import {
  companyTexts,
  DEMO_DIR,
  COMPANY_DIR as EXAMPLE_DIR,
  companyFiles as example,
} from "./demo-company.ts";
import { type SeededRepository, useSeededRepository } from "./git-seed.ts";
import { login, sessionFor, type TestServerOptions, userWith, useTestServer } from "./helpers.ts";
import { EXAMPLE_UPLOAD_TIMEOUT } from "./model-fixtures.ts";

// The demo beside real data (ADR-0035): `POST /api/v1/admin/demo-refs` writes the demo
// company as read-only refs below `refs/demo/`, next to the company's own refs, on real git.

// The compiler runs on this thread and is warmed with the demo company: the test compiles
// demo/main.
const startServer = useTestServer({ warm: true, compiles: example, compileInProcess: true });

const FILES: Readonly<Record<string, string>> = {
  "c4visual.json": '{ "dslVersion": "0" }\n',
  "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
};
// The company's own data: main, and a branch whose name reads like a demo ref (not one).
const company = useSeededRepository(
  [
    { ref: "main", parent: null, files: FILES },
    { ref: "demo/main", at: 0 },
  ],
  { answerRepeats: true, followRefs: true },
);

// An empty install: its demo belongs on main ("Beispielunternehmen laden"), never beside.
const empty = useSeededRepository([], { answerRepeats: true, followRefs: true });

const DEMO_REFS = ["demo/ist-2026-q3", "demo/main", "demo/soll-2027"];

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

function loadDemoRefs(app: FastifyInstance, headers: Record<string, string>) {
  return app.inject({ method: "POST", url: "/api/v1/admin/demo-refs", headers });
}

async function refsOf(app: FastifyInstance, cookie: string): Promise<RefsResponse> {
  const response = await app.inject({ method: "GET", url: "/api/v1/refs", headers: { cookie } });
  expect(response.statusCode).toBe(200);
  return RefsResponse.parse(response.json());
}

describe("demoRefName", () => {
  test("main is demo/main; a scenario and a snapshot keep their slug", () => {
    expect(demoRefName("main")).toBe("demo/main");
    expect(demoRefName("scenario/soll-2027")).toBe("demo/soll-2027");
    expect(demoRefName("snapshot/ist-2026-q3")).toBe("demo/ist-2026-q3");
  });
});

describe("POST /api/v1/admin/demo-refs beside real data", () => {
  test("a picture store without room refuses: no demo ref, no picture", async () => {
    const { app, server, repository } = await serverOn(company, {
      config: { pictures: { maxBytes: 1024 * 1024, maxTotalBytes: 100 * 1024 } },
    });
    const response = await loadDemoRefs(app, { cookie: await login(app) });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: "picture_store_full" });
    expect(await repository.listDemoRefs()).toEqual([]);
    expect(await server.db.select({ hash: pictures.hash }).from(pictures)).toEqual([]);
  });

  test("writes the demo as read-only refs, audited, and leaves the company's refs alone", {
    timeout: EXAMPLE_UPLOAD_TIMEOUT,
  }, async () => {
    const events: RefUpdateEvent[] = [];
    const { app, server, repository } = await serverOn(company, {
      deps: { recordAudit: async (e) => void (e.type === "ref-update" && events.push(e)) },
    });
    const cookie = await login(app);
    const branchesBefore = await repository.listBranches();
    const demoPictures = await readDemoPictures(DEMO_DIR);
    const removed = demoPictures[0] as (typeof demoPictures)[number];
    const now = new Date();
    await server.db.insert(pictures).values({
      hash: removed.hash,
      purpose: "document",
      type: removed.type,
      width: removed.width,
      height: removed.height,
      bytes: removed.content.length,
      content: null,
      createdAt: now,
      uploadedAt: now,
      removedAt: now,
      refused: true,
    });
    // The branch refs/heads/demo/main is no demo ref: `demo/main` names refs/demo/main only.
    expect((await refsOf(app, cookie)).refs.map((ref) => ref.name)).toEqual(["main"]);

    const response = await loadDemoRefs(app, { cookie });
    expect(response.statusCode).toBe(201);
    const loaded = RefsResponse.parse(response.json());
    expect(loaded).toEqual(await refsOf(app, cookie));
    expect(loaded.refs.map(({ name, kind }) => ({ name, kind }))).toEqual([
      { name: "main", kind: "main" },
      ...DEMO_REFS.map((name) => ({ name, kind: "demo" })),
    ]);
    expect(await repository.listBranches()).toEqual(branchesBefore);
    expect(await repository.listTags()).toEqual([]);

    // demo/main is the demo company on the predecessor state (demo/ist-2026-q3); the scenario
    // demo/soll-2027 its overlay. Commit messages from the manifest, as the admin.
    const [ist, main, soll] = DEMO_REFS.map((name) => {
      const ref = loaded.refs.find((info) => info.name === name);
      if (ref === undefined) throw new Error(`${name} is missing`);
      return ref.commit;
    }) as [string, string, string];
    expect(await repository.readFiles(main)).toEqual(example);
    const texts = new Map<string, string | null>();
    for await (const { path, text } of repository.documentTexts(main)) texts.set(path, text);
    expect(texts).toEqual(companyTexts);
    // One of its pictures an admin had removed for good stays removed; the others count as used.
    const stored = await server.db
      .select({ hash: pictures.hash, content: pictures.content })
      .from(pictures);
    expect(stored.map(({ hash }) => hash).sort()).toEqual(
      demoPictures.map(({ hash }) => hash).sort(),
    );
    expect(stored.filter(({ content }) => content === null)).toEqual([
      { hash: removed.hash, content: null },
    ]);
    const uses = await server.app.inject({
      method: "GET",
      url: "/api/v1/admin/pictures?list=all",
      headers: { cookie },
    });
    expect(uses.json().pictures).toHaveLength(demoPictures.length - 1);
    for (const picture of uses.json().pictures) expect(picture.useCount).toBeGreaterThan(0);
    const mainHead = await repository.readCommit(main);
    expect(mainHead?.parents).toEqual([ist]);
    expect(mainHead?.author.name).toBe("admin");
    expect(mainHead?.message).toContain("C4visual-Origin: upload");
    expect((await repository.readCommit(ist))?.parents).toEqual([]);
    expect((await repository.readCommit(soll))?.parents).toEqual([main]);

    // Browsable like any ref: the demo company's diagnostics count (spec §15, its README).
    const diagnostics = await app.inject({
      method: "GET",
      url: `/api/v1/refs/${encodeURIComponent("demo/main")}/diagnostics`,
      headers: { cookie },
    });
    expect(diagnostics.statusCode).toBe(200);
    const companyReadme = await readFile(join(EXAMPLE_DIR, "README.md"), "utf8");
    const [, errors, warnings] = companyReadme.match(/(\d+) errors, (\d+) warnings/) ?? [];
    const found = DiagnosticsResponse.parse(diagnostics.json()).diagnostics;
    expect(found.filter((d) => d.severity === "error")).toHaveLength(Number(errors));
    expect(found.filter((d) => d.severity === "warning")).toHaveLength(Number(warnings));

    // One ref creation per demo ref, origin ref, as the admin over REST.
    expect(
      events.map(({ origin, ref, old, new: next, paths }) => ({ origin, ref, old, next, paths })),
    ).toEqual([
      { origin: "ref", ref: "demo/ist-2026-q3", old: null, next: ist, paths: [] },
      { origin: "ref", ref: "demo/main", old: null, next: main, paths: [] },
      { origin: "ref", ref: "demo/soll-2027", old: null, next: soll, paths: [] },
    ]);
    for (const event of events) {
      expect(event.actor).toEqual({ userId: expect.any(String), tokenId: null, transport: "rest" });
    }

    // Once loaded, never again.
    const again = await loadDemoRefs(app, { cookie });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toEqual({
      code: "conflict",
      message: "The demo is loaded already",
      details: { reason: "demo-present" },
    });
    expect(events).toHaveLength(3);

    // Read-only: no write route takes a demo ref as its target or source. Each body is valid
    // apart from the demo ref, so the one issue the 400 names is that ref (param or body field).
    const file = { path: "catalog/notiz.c4v", content: "// Notiz\n" };
    const addRole = {
      op: "addRole",
      department: "org:vertrieb",
      name: "Disponent",
      id: "disponent",
    };
    const writes: { url: string; payload: object; part: "params" | "body"; field: string }[] = [
      {
        url: "/api/v1/refs/demo%2Fmain/uploads",
        payload: { kind: "files", files: [file] },
        part: "params",
        field: "ref",
      },
      {
        url: "/api/v1/refs/demo%2Fmain/edits",
        payload: { operations: [addRole], expectedHead: main, planHash: "abcdefgh" },
        part: "params",
        field: "ref",
      },
      {
        url: "/api/v1/refs/demo%2Fmain/commits",
        payload: { expectedParent: main, changes: { upsert: [file] }, origin: "editor" },
        part: "params",
        field: "ref",
      },
      {
        url: "/api/v1/scenarios",
        payload: { name: "aus-demo", from: "demo/main" },
        part: "body",
        field: "from",
      },
      {
        url: "/api/v1/snapshots",
        payload: { name: "aus-demo", ref: "demo/main" },
        part: "body",
        field: "ref",
      },
      {
        url: "/api/v1/proposals",
        payload: {
          target: "demo/main",
          title: "Demo",
          baseCommit: main,
          changes: { upsert: [file] },
          origin: "editor",
        },
        part: "body",
        field: "target",
      },
    ];
    for (const { url, payload, part, field } of writes) {
      const refused = await app.inject({ method: "POST", url, headers: { cookie }, payload });
      expect(refused.statusCode, url).toBe(400);
      expect(refused.json(), url).toEqual({
        code: "bad_request",
        message: "Invalid request",
        details: { issues: [{ part, path: [field], message: expect.any(String) }] },
      });
    }

    // MCP: list_refs lists the demo refs as kind demo; propose_change onto one is refused by
    // authorizeChange (reason `ref`) and creates nothing (no event, no branch, below).
    const userId = await userWith(server, [{ role: "expert" }]);
    const { token } = await createApiToken(server.db, {
      userId,
      name: "mcp client",
      expiresInDays: 1,
      scopes: ["read", "propose"],
    });
    const base = await app.listen({ host: "127.0.0.1", port: 0 });
    const call = async (name: string, args: Record<string, unknown>) => {
      const client = new Client({ name: "c4visual-test", version: "0.0.0" });
      await client.connect(
        new StreamableHTTPClientTransport(new URL("/mcp?lang=en", base), {
          requestInit: { headers: { authorization: `Bearer ${token}` } },
        }),
      );
      try {
        const result = await client.callTool({ name, arguments: args });
        const content = result.content as ReadonlyArray<{ text?: string }>;
        return {
          isError: result.isError,
          json: JSON.parse(content.map((item) => item.text ?? "").join("")),
        };
      } finally {
        await client.close();
      }
    };
    const listed = await call("list_refs", {});
    expect(listed.isError).toBeFalsy();
    expect(
      listed.json.refs.map(({ name, kind }: { name: string; kind: string }) => ({ name, kind })),
    ).toEqual([
      { name: "main", kind: "main" },
      ...DEMO_REFS.map((name) => ({ name, kind: "demo" })),
    ]);
    // A text of the demo has the state and the page it has in the app, and takes no reports there (#580).
    const document = await call("get_document", {
      ref: "demo/main",
      document: "einkauf.bestellung_freigeben",
    });
    expect(document.json).toMatchObject({
      ref: "demo/main",
      state: "taken-over",
      page: expect.stringMatching(
        /\/r\/demo%2Fmain\/e\/documents\/document%3Aeinkauf\.bestellung_freigeben$/,
      ),
    });
    expect(document.json).not.toHaveProperty("openReports");
    // The approvals of the demo company stay out of a company's own records (#853).
    expect(document.json).not.toHaveProperty("demo");
    expect(await server.db.select().from(documentConfirmations)).toEqual([]);
    const proposed = await call("propose_change", {
      title: "In die Demo",
      ref: "demo/main",
      changes: [file],
    });
    expect(proposed.isError, JSON.stringify(proposed.json)).toBe(true);
    // authorizeMcp asks authorizeChange, which refuses the target (reason `ref`).
    expect(proposed.json).toEqual({
      error: { code: "forbidden", message: 'You may not call propose_change on ref "demo/main".' },
    });
    expect(events).toHaveLength(3);
    expect(await repository.listDemoRefs()).toEqual(
      DEMO_REFS.map((name, index) => ({
        name,
        ref: `refs/${name}`,
        commit: [ist, main, soll][index],
      })),
    );
    expect(await repository.listBranches()).toEqual(branchesBefore);
  });

  test("refused on an empty repository, which keeps its empty-install demo load", async () => {
    const events: RefUpdateEvent[] = [];
    const { app, repository } = await serverOn(empty, {
      deps: { recordAudit: async (e) => void (e.type === "ref-update" && events.push(e)) },
    });
    const cookie = await login(app);
    const response = await loadDemoRefs(app, { cookie });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({
      code: "conflict",
      message:
        "The repository is empty; load the demo company onto it with POST /api/v1/admin/demo",
      details: { reason: "empty" },
    });
    expect(await repository.listDemoRefs()).toEqual([]);
    expect(await repository.hasRefs()).toBe(false);
    expect(events).toEqual([]);
  });

  test("for experts, keyusers and viewers, and for an admin token without the commit scope", async () => {
    const { app, server, repository } = await serverOn(company);
    for (const role of ["expert", "keyuser", "viewer"] as const) {
      const { cookie } = await sessionFor(server, [
        role === "keyuser" ? { role, department: "einkauf" } : { role },
      ]);
      const response = await loadDemoRefs(app, { cookie });
      expect(response.statusCode, role).toBe(403);
      expect(response.json(), role).toEqual({ code: "forbidden", message: "Requires role admin" });
    }
    const userId = await userWith(server, [{ role: "admin" }]);
    const { token } = await createApiToken(server.db, {
      userId,
      name: "demo",
      expiresInDays: 1,
      scopes: ["read", "propose"],
    });
    const response = await loadDemoRefs(app, { authorization: `Bearer ${token}` });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: "forbidden", details: { scope: "commit" } });
    expect(await repository.listDemoRefs()).toEqual([]);
  });
});
