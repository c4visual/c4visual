// `propose_change` on the MCP endpoint creates proposals through ProposalService
// (origin and transport `mcp`, the caller's token id), within the caller's scope, gated by "no new
// errors", and never writes the target (invariant 10). The SDK's Streamable HTTP client runs
// against a listening server on real git and PGlite.

import { createHash, randomBytes } from "node:crypto";
import type { TokenScope } from "@c4visual/api-contract";
import type { GitWorkspace } from "@c4visual/workspace";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { LATEST_PROTOCOL_VERSION } from "@modelcontextprotocol/sdk/types.js";
import { eq } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { TOKEN_SCOPES } from "../src/auth/permissions.ts";
import { proposals, roleAssignments } from "../src/db/schema.ts";
import { serverMcpContext } from "../src/mcp/context.ts";
import type { RefUpdateEvent } from "../src/write/audit.ts";
import { refsOf, useSeededRepository } from "./git-seed.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// Each test compiles a tiny workspace a few times (base, overlays) on one server, on the test's
// thread.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });

const startServer = useTestServer({ warm: true, compiles: true, compileInProcess: true });

const EINKAUF = 'department einkauf "Einkauf" {\n  uses erp\n}\n';
const SYSTEMS = 'system erp "ERP" {\n  category erp\n}\n';

const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": SYSTEMS,
  "departments/einkauf/einkauf.c4v": EINKAUF,
  "departments/vertrieb/vertrieb.c4v": 'department vertrieb "Vertrieb" {\n  uses erp\n}\n',
};

const TEXT = "departments/einkauf/bestellen.md";
const LATIN1 = "departments/einkauf/latin1.md";

/**
 * BASE on `main`, seeded once and copied per test (no `git init` or seed commit in a test);
 * a commit on no branch adds two texts of documents, one of them not UTF-8.
 */
const seeded = useSeededRepository([
  { ref: "main", parent: null, files: BASE },
  {
    ref: null,
    parent: 0,
    files: { [TEXT]: "1. Bestellung öffnen\n" },
    entries: {
      [LATIN1]: { mode: "100644", content: Buffer.from("Schlüssel\n", "latin1") },
    },
  },
]);

type CallResult = Awaited<ReturnType<Client["callTool"]>>;

/** The JSON text of a tool answer, parsed. */
function jsonOf(result: CallResult) {
  const content = result.content as ReadonlyArray<{ type: string; text?: string }>;
  return JSON.parse(content.map((item) => item.text ?? "").join(""));
}

interface Fixture {
  readonly server: TestServer;
  readonly repository: GitWorkspace;
  readonly audit: RefUpdateEvent[];
  /** The seeded `main` commit. */
  readonly main: string;
  /** The listening server's base URL. */
  readonly base: string;
  /** A user with direct role assignments and an API token with `scopes`. */
  token(
    grants: ReadonlyArray<{ role: "viewer" | "keyuser" | "expert" | "admin"; department?: string }>,
    scopes: readonly TokenScope[],
  ): Promise<{ authorization: string; userId: string; tokenId: string }>;
  /** Calls one tool over Streamable HTTP with `headers`. */
  call(headers: Record<string, string>, name: string, args: object): Promise<CallResult>;
  /** The proposal rows the database holds. */
  rows(): Promise<(typeof proposals.$inferSelect)[]>;
}

async function setup(): Promise<Fixture> {
  const audit: RefUpdateEvent[] = [];
  const { repoPath, workspace: repository } = await seeded().copy();
  const server = await startServer({
    config: { repoPath },
    deps: {
      workspace: repository,
      recordAudit: async (event) => void (event.type === "ref-update" && audit.push(event)),
    },
  });
  const base = await server.app.listen({ host: "127.0.0.1", port: 0 });
  return {
    server,
    repository,
    audit,
    main: seeded().commits[0] as string,
    base,
    async token(grants, scopes) {
      const { userId } = await sessionFor(server, grants);
      const { token, info } = await createApiToken(server.db, {
        userId,
        name: "mcp client",
        expiresInDays: 1,
        scopes,
      });
      return { authorization: `Bearer ${token}`, userId, tokenId: info.id };
    },
    async call(headers, name, args) {
      const client = new Client({ name: "c4visual-test", version: "0.0.0" });
      await client.connect(
        new StreamableHTTPClientTransport(new URL("/mcp?lang=en", base), {
          requestInit: { headers },
        }),
      );
      try {
        return await client.callTool({ name, arguments: args as Record<string, unknown> });
      } finally {
        await client.close();
      }
    },
    rows: () => server.db.select().from(proposals),
  };
}

const einkaufEdit = {
  title: "Einkauf nutzt das Lieferantenportal",
  description: "Aus dem Interview mit dem Einkauf.",
  changes: [
    {
      path: "departments/einkauf/einkauf.c4v",
      edits: [{ find: "  uses erp\n", replace: "  uses erp\n  // Lieferantenportal folgt\n" }],
    },
  ],
};

describe("propose_change over Streamable HTTP", () => {
  test("a keyuser in scope creates a proposal with a [read, propose] token; main is unchanged", async () => {
    const fixture = await setup();
    const keyuser = await fixture.token(
      [{ role: "keyuser", department: "einkauf" }],
      ["read", "propose"],
    );
    const answer = await fixture.call(
      { authorization: keyuser.authorization },
      "propose_change",
      einkaufEdit,
    );
    expect(answer.isError, JSON.stringify(answer)).toBeFalsy();
    const created = jsonOf(answer);
    expect(created).toMatchObject({
      ref: "main",
      commit: expect.stringMatching(/^[0-9a-f]{40}$/),
      proposal: {
        number: 1,
        ref: "proposal/1",
        // testConfig's C4V_PUBLIC_URL: the review page under the target.
        url: "http://localhost:3000/r/main/review/proposals/1",
      },
      files: [{ path: "departments/einkauf/einkauf.c4v", change: "updated" }],
      resolved: 0,
    });

    // Invariant 10: main stays where it was; the change lives on the proposal branch only.
    const refs = await refsOf(fixture.server.repoPath);
    expect(refs.get("refs/heads/main")).toBe(fixture.main);
    expect(refs.get("refs/heads/proposal/1")).toBe(created.commit);
    const files = await fixture.repository.readFiles(created.commit);
    expect(files.get("departments/einkauf/einkauf.c4v")).toBe(
      'department einkauf "Einkauf" {\n  uses erp\n  // Lieferantenportal folgt\n}\n',
    );

    const [row] = await fixture.rows();
    expect(row).toMatchObject({
      number: 1,
      title: einkaufEdit.title,
      description: einkaufEdit.description,
      origin: "mcp",
      targetRef: "main",
      baseCommit: fixture.main,
      headCommit: created.commit,
      departments: ["einkauf"],
      touchesCatalog: false,
      createdBy: keyuser.userId,
    });
    // The audit names the token and the transport (ADR-0021): one event for the create, from no
    // branch to the commit.
    const actor = { userId: keyuser.userId, tokenId: keyuser.tokenId, transport: "mcp" };
    expect(fixture.audit).toEqual([
      expect.objectContaining({
        actor,
        origin: "mcp",
        ref: "proposal/1",
        old: null,
        new: created.commit,
        paths: ["departments/einkauf/einkauf.c4v"],
      }),
    ]);
    // The REST API shows it as any other proposal, created over MCP.
    const detail = await fixture.server.app.inject({
      method: "GET",
      url: "/api/v1/proposals/1",
      headers: { authorization: keyuser.authorization },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({ number: 1, origin: "mcp", head: created.commit });
  });

  test("a keyuser reads and proposes texts of documents, an unreadable one only with base", async () => {
    const fixture = await setup();
    const { authorization } = await fixture.token(
      [{ role: "keyuser", department: "einkauf" }],
      ["read", "propose"],
    );
    const ref = "scenario/texte";
    await fixture.repository.createBranch(ref, seeded().commits[1] as string);
    const call = async (name: string, args: object) =>
      jsonOf(await fixture.call({ authorization }, name, { ref, ...args }));

    const listed = await call("list_files", { prefix: "departments/einkauf/" });
    expect(listed.files.map(({ path }: { path: string }) => path)).toEqual([
      TEXT,
      "departments/einkauf/einkauf.c4v",
      LATIN1,
    ]);
    expect(await call("get_file", { path: TEXT })).toMatchObject({
      content: "1. Bestellung öffnen\n",
    });
    expect((await call("get_file", { path: LATIN1 })).error.code).toBe("invalid_content");

    const title = "Anleitungen des Einkaufs";
    const added = "departments/einkauf/pruefen.md";
    const changes = [
      { path: TEXT, edits: [{ find: "öffnen", replace: "anlegen" }] },
      { path: LATIN1, content: "Schlüssel\n" },
      { path: added, content: "1. Prüfen\n" },
    ];
    expect((await call("propose_change", { title, changes })).error.code).toBe("base_required");
    expect(
      (await call("propose_change", { title, changes: [{ path: "catalog/x.md", content: "x" }] }))
        .error.code,
    ).toBe("forbidden");
    expect(await fixture.rows()).toEqual([]);

    const created = await call("propose_change", { title, changes, base: listed.commit });
    expect(created.files, JSON.stringify(created)).toEqual([
      { path: TEXT, change: "updated" },
      { path: LATIN1, change: "updated" },
      { path: added, change: "created" },
    ]);
    const texts = [TEXT, LATIN1, added].map((path) =>
      fixture.repository.readFile(created.commit, path),
    );
    expect(await Promise.all(texts)).toEqual([
      "1. Bestellung anlegen\n",
      "Schlüssel\n",
      "1. Prüfen\n",
    ]);

    const deleted = await call("propose_change", {
      title: "Ohne die alte Datei",
      changes: [{ path: LATIN1, delete: true }],
      base: listed.commit,
    });
    expect(deleted.files, JSON.stringify(deleted)).toEqual([{ path: LATIN1, change: "deleted" }]);
    expect(await fixture.repository.readFile(deleted.commit, LATIN1)).toBeNull();
  });

  test("refusals create nothing: scope, token scope, viewer, added and deleting errors", async () => {
    const fixture = await setup();
    const keyuser = await fixture.token(
      [{ role: "keyuser", department: "einkauf" }],
      ["read", "propose"],
    );
    const readOnly = await fixture.token([{ role: "keyuser", department: "einkauf" }], ["read"]);
    const viewer = await fixture.token([{ role: "viewer" }], ["read"]);
    const expert = await fixture.token([{ role: "expert" }], ["read", "propose"]);
    const errorOf = async (authorization: string, args: object) => {
      const answer = await fixture.call({ authorization }, "propose_change", args);
      expect(answer.isError).toBe(true);
      return jsonOf(answer).error;
    };

    // Outside the keyuser's departments: the catalog and another department.
    for (const path of ["departments/vertrieb/vertrieb.c4v", "catalog/systems.c4v"]) {
      const error = await errorOf(keyuser.authorization, {
        title: "Fremde Abteilung",
        changes: [{ path, content: "// fremd\n" }],
      });
      expect(error, path).toMatchObject({ code: "forbidden" });
      expect(error.message).toBe(
        `You may not call propose_change on ref "main". This file is outside your departments: "${path}".`,
      );
    }
    // A [read] token and a viewer: no propose right.
    expect(await errorOf(readOnly.authorization, einkaufEdit)).toMatchObject({ code: "forbidden" });
    expect(await errorOf(viewer.authorization, einkaufEdit)).toMatchObject({ code: "forbidden" });
    // Each names its reason (#760); a viewer's token never has the scope, so both are named, the token first.
    const token = 'This connection lacks the permission "Propose".';
    const denied = 'You may not call propose_change on ref "main".';
    expect((await errorOf(readOnly.authorization, einkaufEdit)).message).toBe(`${denied} ${token}`);
    expect((await errorOf(viewer.authorization, einkaufEdit)).message).toBe(
      `${denied} ${token} Your role may not propose changes.`,
    );

    // An added error: the gate refuses with the introduced findings.
    const added = await errorOf(keyuser.authorization, {
      title: "Unbekanntes System",
      changes: [
        {
          path: "departments/einkauf/einkauf.c4v",
          edits: [{ find: "uses erp", replace: "uses lieferantenportal" }],
        },
      ],
    });
    expect(added).toMatchObject({ code: "compile_errors" });
    expect(added.diagnostics.length).toBeGreaterThan(0);
    expect(added.diagnostics).toContainEqual(expect.objectContaining({ severity: "error" }));

    // A delete that breaks references: the deleted file is compiled out before the gate.
    const deleted = await errorOf(expert.authorization, {
      title: "Systeme weg",
      base: fixture.main,
      changes: [{ path: "catalog/systems.c4v", delete: true }],
    });
    expect(deleted).toMatchObject({ code: "compile_errors" });
    expect(deleted.diagnostics).toContainEqual(
      expect.objectContaining({ severity: "error", file: "departments/einkauf/einkauf.c4v" }),
    );

    expect(await fixture.rows()).toEqual([]);
    expect(fixture.audit).toEqual([]);
    expect((await fixture.repository.listBranches()).map((branch) => branch.name)).toEqual([
      "main",
    ]);
  });

  test("a step's `calls` (spec 1.5): the own step passes, another department's file and an unknown process do not (#488)", async () => {
    const fixture = await setup();
    // Vertrieb gets a process first: `main` moves by an Expert's own commit.
    const seededProcess = await fixture.repository.commit({
      ref: "refs/heads/main",
      expectedParent: fixture.main,
      changes: {
        upsert: new Map([
          [
            "departments/vertrieb/angebot.c4v",
            'department vertrieb {\n  process angebot "Angebot" {\n    step a "A"\n  }\n}\n',
          ],
        ]),
      },
      author: { name: "Expert", email: "expert@example.invalid" },
      message: "Prozess Angebot",
    });
    if (seededProcess.status !== "committed") throw new Error(seededProcess.status);
    const keyuser = await fixture.token(
      [{ role: "keyuser", department: "einkauf" }],
      ["read", "propose"],
    );
    const { authorization } = keyuser;
    const bestellen = (calls: string) => ({
      title: "Schritt verknüpfen",
      changes: [
        {
          path: "departments/einkauf/bestellen.c4v",
          content: `department einkauf {\n  process bestellen "Bestellen" {\n    step b "B" { calls ${calls} }\n  }\n}\n`,
        },
      ],
    });
    const unknown = await fixture.call({ authorization }, "propose_change", bestellen("fehlt"));
    expect(unknown.isError).toBe(true);
    expect(jsonOf(unknown).error).toMatchObject({ code: "compile_errors" });
    expect(jsonOf(unknown).error.diagnostics).toContainEqual(
      expect.objectContaining({ code: "C4V-REF-001", severity: "error" }),
    );
    const foreign = await fixture.call({ authorization }, "propose_change", {
      title: "Fremder Schritt",
      changes: [
        {
          path: "departments/vertrieb/angebot.c4v",
          edits: [{ find: 'step a "A"', replace: 'step a "A" { calls angebot }' }],
        },
      ],
    });
    expect(foreign.isError).toBe(true);
    expect(jsonOf(foreign).error).toMatchObject({ code: "forbidden" });
    expect(await fixture.rows()).toEqual([]);

    const answer = await fixture.call({ authorization }, "propose_change", bestellen("angebot"));
    expect(answer.isError, JSON.stringify(answer)).toBeFalsy();
    expect(jsonOf(answer)).toMatchObject({
      proposal: { number: 1 },
      files: [{ path: "departments/einkauf/bestellen.c4v", change: "created" }],
    });
    expect(await fixture.rows()).toMatchObject([{ origin: "mcp", departments: ["einkauf"] }]);
  });

  test("an expert's catalog change becomes a proposal, never a commit to main", async () => {
    const fixture = await setup();
    // A [read, propose] token: MCP proposes even for an Expert whose session could commit.
    const expert = await fixture.token([{ role: "expert" }], ["read", "propose"]);
    const answer = await fixture.call({ authorization: expert.authorization }, "propose_change", {
      title: "ERP umbenannt",
      changes: [
        {
          path: "catalog/systems.c4v",
          edits: [{ find: '"ERP"', replace: '"ERP (S/4HANA)"' }],
        },
        { path: "catalog/crm.c4v", content: 'system crm "CRM" {\n  category crm\n}\n' },
      ],
    });
    expect(answer.isError, JSON.stringify(answer)).toBeFalsy();
    const created = jsonOf(answer);
    expect(created).toMatchObject({
      ref: "main",
      proposal: { number: 1, ref: "proposal/1" },
      files: [
        { path: "catalog/systems.c4v", change: "updated" },
        { path: "catalog/crm.c4v", change: "created" },
      ],
    });
    expect(await fixture.repository.resolve("refs/heads/main")).toBe(fixture.main);
    const [row] = await fixture.rows();
    expect(row).toMatchObject({ origin: "mcp", touchesCatalog: true, departments: [] });
  });

  test("compileOverlay honors deletes (the tool's gate sees what a delete breaks)", async () => {
    const fixture = await setup();
    const ctx = serverMcpContext({
      auth: {
        userId: "u1",
        role: "expert",
        departments: [],
        via: "session",
        tokenId: null,
        scopes: TOKEN_SCOPES,
      },
      models: fixture.server.app.models,
      locale: "en",
      onError: () => {},
    });
    // Without `proposals` the context has no `propose`: the tool is not offered (the CLI's case).
    expect(ctx.propose).toBeUndefined();
    const base = await ctx.compiled("main");
    const overlay = await ctx.compileOverlay("main", new Map(), ["catalog/systems.c4v"]);
    if (overlay === undefined || "refused" in overlay) throw new Error("no overlay compile");
    const errors = (diagnostics: readonly { severity: string }[] | undefined) =>
      (diagnostics ?? []).filter((diagnostic) => diagnostic.severity === "error").length;
    expect(errors(overlay.result.diagnostics)).toBeGreaterThan(errors(base?.result.diagnostics));
  });

  test("a file deleted from main between the tool's read and its compile answers not_found", async () => {
    const fixture = await setup();
    const expert = await fixture.token([{ role: "expert" }], ["read", "propose"]);
    const path = "departments/vertrieb/vertrieb.c4v";
    const { models } = fixture.server.app;
    const compileOverlay = models.compileOverlay.bind(models);
    // Someone else's commit deletes the file after propose_change read it, before it compiles.
    const race = vi.spyOn(models, "compileOverlay").mockImplementationOnce(async (...args) => {
      const deleted = await fixture.repository.commit({
        ref: "refs/heads/main",
        expectedParent: fixture.main,
        changes: { delete: [path] },
        author: { name: "Other", email: "other@example.invalid" },
        message: "Vertrieb entfernt",
      });
      if (deleted.status !== "committed") throw new Error(deleted.status);
      return compileOverlay(...args);
    });
    const answer = await fixture.call({ authorization: expert.authorization }, "propose_change", {
      title: "Vertrieb entfernen",
      base: fixture.main,
      changes: [{ path, delete: true }],
    });
    expect(race).toHaveBeenCalled();
    expect(answer.isError).toBe(true);
    expect(jsonOf(answer).error).toEqual({
      code: "not_found",
      message: `Ref "main" has no workspace file "${path}" to delete; pass \`content\` to create it, or call list_files for the paths.`,
    });
    expect(await fixture.rows()).toEqual([]);
  });

  test("compileOverlay answers a delete of a path the ref does not have with a refusal", async () => {
    const fixture = await setup();
    const ctx = serverMcpContext({
      auth: {
        userId: "u1",
        role: "expert",
        departments: [],
        via: "session",
        tokenId: null,
        scopes: TOKEN_SCOPES,
      },
      models: fixture.server.app.models,
      locale: "en",
      onError: () => {},
    });
    expect(await ctx.compileOverlay("main", new Map(), ["catalog/gone.c4v"])).toEqual({
      refused: "not_found",
      path: "catalog/gone.c4v",
    });
  });
});

describe("propose_change with an OAuth connection (ADR-0034)", () => {
  /** Registers a client, approves it with `cookie` on the consent API and redeems the code. */
  async function oauthAccessToken(
    server: TestServer,
    cookie: string,
    scope = "read propose",
  ): Promise<string> {
    const redirectUri = "https://claude.ai/api/mcp/auth_callback";
    const registered = await server.app.inject({
      method: "POST",
      url: "/oauth/register",
      payload: { client_name: "Claude", redirect_uris: [redirectUri] },
    });
    expect(registered.statusCode, registered.body).toBe(201);
    const clientId = registered.json().client_id as string;
    const verifier = randomBytes(32).toString("base64url");
    const decided = await server.app.inject({
      method: "POST",
      url: "/api/v1/oauth/authorization",
      headers: { cookie },
      payload: {
        response_type: "code",
        client_id: clientId,
        redirect_uri: redirectUri,
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
        state: "s",
        scope,
        decision: "allow",
      },
    });
    expect(decided.statusCode, decided.body).toBe(200);
    const code = new URL(decided.json().redirectTo as string).searchParams.get("code") ?? "";
    const tokens = await server.app.inject({
      method: "POST",
      url: "/oauth/token",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: clientId,
        redirect_uri: redirectUri,
        code_verifier: verifier,
      }).toString(),
    });
    expect(tokens.statusCode, tokens.body).toBe(200);
    expect(tokens.json().scope).toBe(scope);
    return tokens.json().access_token as string;
  }

  test("a person who gave only „Read“ gets the answer of a token without the scope (#760)", async () => {
    const fixture = await setup();
    const { cookie } = await sessionFor(fixture.server, [
      { role: "keyuser", department: "einkauf" },
    ]);
    const authorization = `Bearer ${await oauthAccessToken(fixture.server, cookie, "read")}`;
    const answer = await fixture.call({ authorization }, "propose_change", einkaufEdit);
    expect(answer.isError).toBe(true);
    expect(jsonOf(answer)).toEqual({
      error: {
        code: "forbidden",
        message:
          'You may not call propose_change on ref "main". This connection lacks the permission "Propose".',
      },
    });
    expect(await fixture.rows()).toEqual([]);
  });

  test("the access token acts with the user's current role and department scope", async () => {
    const fixture = await setup();
    const { cookie, userId } = await sessionFor(fixture.server, [
      { role: "keyuser", department: "einkauf" },
    ]);
    const authorization = `Bearer ${await oauthAccessToken(fixture.server, cookie)}`;

    // Another department is outside the KeyUser's scope; the own department is a proposal.
    const foreign = await fixture.call({ authorization }, "propose_change", {
      title: "Fremde Abteilung",
      changes: [{ path: "departments/vertrieb/vertrieb.c4v", content: "// fremd\n" }],
    });
    expect(foreign.isError).toBe(true);
    expect(jsonOf(foreign).error).toMatchObject({ code: "forbidden" });
    const own = await fixture.call({ authorization }, "propose_change", einkaufEdit);
    expect(own.isError, JSON.stringify(own)).toBeFalsy();
    expect(jsonOf(own)).toMatchObject({ ref: "main", proposal: { number: 1 } });
    const [row] = await fixture.rows();
    expect(row).toMatchObject({ origin: "mcp", createdBy: userId, departments: ["einkauf"] });

    // Grants are resolved on every request: without its role the same token is refused at once.
    await fixture.server.db.delete(roleAssignments).where(eq(roleAssignments.userId, userId));
    const refused = await fixture.server.app.inject({
      method: "POST",
      url: "/mcp",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        authorization,
      },
      payload: {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: LATEST_PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: "c4visual-test", version: "0.0.0" },
        },
      },
    });
    expect(refused.statusCode).toBe(403);
    expect(await fixture.rows()).toHaveLength(1);
  });
});
