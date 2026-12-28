// the MCP endpoint. The read tools of @c4visual/mcp over Streamable HTTP at POST /mcp,
// authenticated like the REST API (session cookie or API token), on the compiled models of the
// ModelService. The round trip runs the SDK's own HTTP client against a listening server.

import { type CompileResult, compile } from "@c4visual/engine";
import type { Locale } from "@c4visual/i18n";
import {
  COMMENT_TOOL_NAMES,
  COMPARE_TOOL_NAMES,
  createMcpServer,
  GetElementOutputSchema,
  GetFileOutputSchema,
  type GetProcessJourneyOutput,
  GetProcessJourneyOutputSchema,
  KNOWLEDGE_TOOL_NAMES,
  ListFilesOutputSchema,
  type McpContext,
  PROPOSAL_TOOL_NAMES,
  READ_TOOL_NAMES,
  REPORT_TOOL_NAMES,
  WRITE_TOOL_NAMES,
} from "@c4visual/mcp";
import type { GitWorkspace } from "@c4visual/workspace";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { LATEST_PROTOCOL_VERSION } from "@modelcontextprotocol/sdk/types.js";
import { beforeAll, describe, expect, test } from "vitest";
import { buildInfo } from "../src/version.ts";
import { writeCommits } from "./git-seed.ts";
import {
  sessionFor,
  type TestServer,
  type TestServerOptions,
  useSharedRepository,
  useTestServer,
} from "./helpers.ts";
import { EXAMPLE_DIR, readTree, WORKSPACE_CONFIG } from "./model-fixtures.ts";

/** The example's workspace files (the README is none: the server never reads it). */
const EXAMPLE_FILES = new Map(
  [...(await readTree(EXAMPLE_DIR))].filter(([path]) => path !== "README.md"),
);

// The example's tools compile: the first app and the compile worker start in `beforeAll`, and
// the worker compiles the example once there, each in a hook of its own.
const startServer = useTestServer({ warm: true, compiles: EXAMPLE_FILES });

// Every test here only reads git, so the tests share two repositories, each seeded once with one
// git process (`writeCommits`), and their servers one opened workspace each. On a loaded machine
// a git process costs 150 ms to a second: an upload of the example through the API, or a seed
// through `GitWorkspace`, took most of a test's time.

/** `main` with the example workspace. */
const example = useSharedRepository(async (workspace, repoPath) => {
  const [commit] = (await writeCommits(repoPath, [
    { ref: "main", parent: null, files: Object.fromEntries(EXAMPLE_FILES), message: "Beispiel" },
  ])) as [string];
  return { workspace, commit };
});

// The example's compile in this process (the reference), in a hook of its own: the seed's hook
// already runs git, and each hook has vitest's default 10 s (CLAUDE.md, "Hook timeout").
let exampleResult: CompileResult | undefined;
beforeAll(async () => {
  exampleResult = await compile(EXAMPLE_FILES);
});

/** The example's commit on `main` and its reference compile. */
function exampleCompiled(): { readonly commit: string; readonly result: CompileResult } {
  if (!exampleResult) throw new Error("exampleCompiled(): call inside a test");
  return { commit: example().seeded.commit, result: exampleResult };
}

const SYSTEMS = 'system erp "ERP – Größe" {\n  owner it\n}\n';

/** `main` with a tiny workspace and a file that is none (`README.md`). */
const tiny = useSharedRepository(async (workspace, repoPath) => {
  const [commit] = (await writeCommits(repoPath, [
    {
      ref: "main",
      parent: null,
      files: {
        "c4visual.json": WORKSPACE_CONFIG,
        "catalog/systems.c4v": SYSTEMS,
        // Not a workspace file: neither listed nor readable.
        "README.md": "# Workspace\n",
      },
      message: "initial",
    },
  ])) as [string];
  return { workspace, commit };
});

/** A server on a shared repository (and its opened workspace): its tests only read git. */
function serverOn(
  repository: { readonly repoPath: string; readonly seeded: { readonly workspace: GitWorkspace } },
  options: Omit<TestServerOptions, "config"> = {},
): Promise<TestServer> {
  return startServer({
    ...options,
    config: { repoPath: repository.repoPath },
    deps: { workspace: repository.seeded.workspace, ...options.deps },
  });
}

/** What every Streamable HTTP client sends with a POST. */
const MCP_HEADERS = {
  accept: "application/json, text/event-stream",
  "content-type": "application/json",
} as const;

const INITIALIZE = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: LATEST_PROTOCOL_VERSION,
    capabilities: {},
    clientInfo: { name: "c4visual-test", version: "0.0.0" },
  },
} as const;

type CallResult = Awaited<ReturnType<Client["callTool"]>>;

/** The JSON text of a tool answer, parsed. */
function jsonOf(result: CallResult) {
  const content = result.content as ReadonlyArray<{ type: string; text?: string }>;
  return JSON.parse(content.map((item) => item.text ?? "").join(""));
}

/** An SDK client connected to the server's MCP endpoint over real HTTP. */
async function httpClient(base: string, headers: Record<string, string>, query = "") {
  const client = new Client({ name: "c4visual-test", version: "0.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(`/mcp${query}`, base), {
    requestInit: { headers },
  });
  await client.connect(transport);
  return client;
}

/** An SDK client of a viewer, connected to `server` listening on a free port. */
async function viewerClient(server: TestServer): Promise<Client> {
  const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
  const base = await server.app.listen({ host: "127.0.0.1", port: 0 });
  return httpClient(base, { cookie });
}

/**
 * The same tool call on a host with the compile result in memory: what the endpoint must answer.
 * It knows `main` and its commit id.
 */
async function referenceCall(
  compiled: { readonly commit: string; readonly result: CompileResult },
  locale: Locale,
  name: string,
  args: Record<string, unknown>,
): Promise<CallResult> {
  const ctx: McpContext = {
    locale,
    defaultRef: "main",
    authorize: () => true,
    listRefs: async () => [],
    compiled: async (ref) =>
      ref === "main" || ref === compiled.commit ? { ref, ...compiled } : undefined,
    compileOverlay: async () => undefined,
    listFiles: async () => undefined,
    readFile: async () => undefined,
  };
  const server = createMcpServer(ctx);
  const client = new Client({ name: "c4visual-reference", version: "0.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  try {
    return await client.callTool({ name, arguments: args });
  } finally {
    await client.close();
    await server.close();
  }
}

function postMcp(
  server: TestServer,
  headers: Record<string, string>,
  payload: object = INITIALIZE,
) {
  return server.app.inject({
    method: "POST",
    url: "/mcp",
    headers: { ...MCP_HEADERS, ...headers },
    payload,
  });
}

describe("POST /mcp access", () => {
  test("initialize answers JSON (no SSE, no session id) for a viewer", async () => {
    const server = await startServer();
    const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
    const response = await postMcp(server, { cookie });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toMatch(/^application\/json/);
    expect(response.headers["mcp-session-id"]).toBeUndefined();
    expect(response.json()).toMatchObject({
      jsonrpc: "2.0",
      id: 1,
      result: {
        serverInfo: { name: "c4visual", version: buildInfo().version },
        capabilities: { tools: {} },
      },
    });
  });

  test("unauthenticated calls are rejected before any MCP handling", async () => {
    const server = await startServer();
    const response = await postMcp(server, {});
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ code: "unauthenticated", message: "Login required" });
    // ADR-0024: the challenge tells an MCP client to send a bearer token; ADR-0034: where it
    // finds the authorization server (MCP sign-in is on by default).
    expect(response.headers["www-authenticate"]).toBe(
      'Bearer realm="C4visual", resource_metadata="http://localhost:3000/.well-known/oauth-protected-resource/mcp"',
    );
    const staleCookie = await postMcp(server, { cookie: "c4v_session=stale" });
    expect(staleCookie.statusCode).toBe(401);
    expect(staleCookie.headers["www-authenticate"]).toBe(
      'Bearer realm="C4visual", resource_metadata="http://localhost:3000/.well-known/oauth-protected-resource/mcp"',
    );
    // REST routes answer a missing session without a challenge (the web app shows its login).
    const rest = await server.app.inject({ method: "GET", url: "/api/v1/session" });
    expect(rest.statusCode).toBe(401);
    expect(rest.headers["www-authenticate"]).toBeUndefined();

    const call = await postMcp(
      server,
      {},
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "list_refs" } },
    );
    expect(call.statusCode).toBe(401);

    const base = await server.app.listen({ host: "127.0.0.1", port: 0 });
    await expect(httpClient(base, {})).rejects.toThrow(/401|unauthenticated|Unauthorized/i);
  });

  test("an invalid API token is rejected and never retried with the cookie", async () => {
    const server = await startServer();
    const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
    const response = await postMcp(server, { cookie, authorization: "Bearer c4v_not-a-token" });
    expect(response.statusCode).toBe(401);
    expect(response.headers["www-authenticate"]).toBe(
      'Bearer realm="C4visual", error="invalid_token", resource_metadata="http://localhost:3000/.well-known/oauth-protected-resource/mcp"',
    );
  });

  test("a signed-in user without a role is denied", async () => {
    const server = await startServer();
    const { cookie } = await sessionFor(server, []);
    const response = await postMcp(server, { cookie });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ code: "forbidden", message: "Requires role viewer" });
  });

  test("browsers may call only from the app's own origin (DNS rebinding)", async () => {
    const server = await startServer();
    const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
    const foreign = await postMcp(server, { cookie, origin: "http://evil.example" });
    expect(foreign.statusCode).toBe(403);
    expect(foreign.json()).toEqual({ code: "forbidden", message: "Origin not allowed" });
    const sandboxed = await postMcp(server, { cookie, origin: "null" });
    expect(sandboxed.statusCode).toBe(403);
    // testConfig's C4V_PUBLIC_URL.
    const own = await postMcp(server, { cookie, origin: "http://localhost:3000" });
    expect(own.statusCode).toBe(200);
  });

  test("GET and DELETE answer 405 (stateless endpoint), after authentication", async () => {
    const server = await startServer();
    const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
    for (const method of ["GET", "DELETE"] as const) {
      const anonymous = await server.app.inject({ method, url: "/mcp" });
      expect(anonymous.statusCode).toBe(401);
      const response = await server.app.inject({
        method,
        url: "/mcp",
        headers: { cookie, accept: "text/event-stream" },
      });
      expect(response.statusCode).toBe(405);
      expect(response.headers.allow).toBe("POST");
      expect(response.json()).toMatchObject({ jsonrpc: "2.0", error: { code: -32000 } });
    }
  });

  test("requests the transport rejects keep their JSON-RPC error", async () => {
    const server = await startServer();
    const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
    const notAcceptable = await postMcp(server, { cookie, accept: "application/json" });
    expect(notAcceptable.statusCode).toBe(406);
    expect(notAcceptable.json()).toMatchObject({ jsonrpc: "2.0", error: { code: -32000 } });
    const invalid = await postMcp(server, { cookie }, { hello: "world" });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json()).toMatchObject({ jsonrpc: "2.0", error: { code: -32700 } });
  });

  // Each file tool call resolves the ref and lists its tree or reads one blob, a few git
  // processes each: the reads and the refusals are two tests.
  test("list_files and get_file read the files of the ref's commit (ls-tree), for a viewer", async () => {
    const { commit } = tiny().seeded;
    const client = await viewerClient(await serverOn(tiny()));
    try {
      // Public schema exports do not register interview-only tools on the external endpoint.
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name)).toEqual([
        ...READ_TOOL_NAMES,
        ...PROPOSAL_TOOL_NAMES,
        ...COMPARE_TOOL_NAMES,
        ...COMMENT_TOOL_NAMES,
        ...REPORT_TOOL_NAMES,
        ...KNOWLEDGE_TOOL_NAMES,
        ...WRITE_TOOL_NAMES,
      ]);
      const listed = ListFilesOutputSchema.parse(
        jsonOf(await client.callTool({ name: "list_files", arguments: {} })),
      );
      expect(listed).toEqual({
        ref: "main",
        commit,
        total: 2,
        files: [
          { path: "c4visual.json", size: WORKSPACE_CONFIG.length },
          { path: "catalog/systems.c4v", size: Buffer.byteLength(SYSTEMS, "utf8") },
        ],
      });
      const file = await client.callTool({
        name: "get_file",
        arguments: { path: "catalog/systems.c4v", ref: commit },
      });
      expect(GetFileOutputSchema.parse(jsonOf(file))).toEqual({
        ref: commit,
        commit,
        path: "catalog/systems.c4v",
        size: Buffer.byteLength(SYSTEMS, "utf8"),
        content: SYSTEMS,
      });
    } finally {
      await client.close();
    }
  });

  test("get_file and list_files refuse a file that is none, a path outside and an unknown ref", async () => {
    const { commit } = tiny().seeded;
    const client = await viewerClient(await serverOn(tiny()));
    try {
      // By commit id: one git process to resolve it instead of two for `main`.
      const readme = await client.callTool({
        name: "get_file",
        arguments: { path: "README.md", ref: commit },
      });
      expect(jsonOf(readme)).toMatchObject({ error: { code: "not_found" } });
      const outside = await client.callTool({
        name: "get_file",
        arguments: { path: "../config.json", ref: commit },
      });
      expect(jsonOf(outside)).toMatchObject({ error: { code: "invalid_path" } });
      const unknown = await client.callTool({
        name: "list_files",
        arguments: { ref: "scenario/nope" },
      });
      expect(jsonOf(unknown)).toMatchObject({ error: { code: "unknown_ref" } });
    } finally {
      await client.close();
    }
  });

  test("a failing compile answers internal_error and is logged, without details", async () => {
    const server = await serverOn(tiny(), {
      deps: {
        compile: async () => {
          throw new Error("compiler exploded: secret detail");
        },
      },
    });
    const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
    const response = await postMcp(
      server,
      { cookie },
      {
        jsonrpc: "2.0",
        id: 7,
        method: "tools/call",
        params: { name: "search_elements", arguments: { query: "erp" } },
      },
    );
    expect(response.statusCode).toBe(200);
    const { result } = response.json() as { result: CallResult };
    expect(result.isError).toBe(true);
    expect(jsonOf(result)).toMatchObject({ error: { code: "internal_error" } });
    expect(response.body).not.toContain("secret detail");
    const logged = server.logs
      .map((line) => JSON.parse(line) as { level: number; msg: string; tool?: string })
      .filter((entry) => entry.msg === "mcp tool failed");
    expect(logged).toEqual([expect.objectContaining({ level: 50, tool: "search_elements" })]);
  });
});

// The round trip runs for a session on `main` in one test and for a viewer and API tokens on its
// commit id in the next: each resolve of `main` and each compile reads git. Last in the
// file: the cheap tests above run the endpoint's code for the first time.
describe("POST /mcp on the example", () => {
  test('get_process_journey("o2c") round trip for a session, and list_refs', async () => {
    const repository = example();
    const compiled = exampleCompiled();
    const server = await serverOn(repository);
    const admin = (await sessionFor(server, [{ role: "admin" }])).cookie;
    const base = await server.app.listen({ host: "127.0.0.1", port: 0 });

    const expected = await referenceCall(compiled, "de", "get_process_journey", {
      process: "o2c",
    });
    expect(expected.isError).toBeFalsy();
    const journey: GetProcessJourneyOutput = GetProcessJourneyOutputSchema.parse(jsonOf(expected));
    // The process journey over MCP: the ordered systems and interfaces with the CRM -> ERP Medienbruch.
    expect(journey).toMatchObject({ ref: "main", commit: compiled.commit });
    expect(journey.process.key).toBe("process:o2c");
    expect(journey.systems.length).toBeGreaterThan(1);
    expect(journey.interfaces.length).toBeGreaterThan(0);
    expect(journey.flows).toContainEqual(expect.objectContaining({ medienbruch: true }));
    expect(journey.diagnostics).toContainEqual(expect.objectContaining({ code: "C4V-PR-003" }));

    const client = await httpClient(base, { cookie: admin });
    try {
      expect(client.getServerVersion()).toMatchObject({ name: "c4visual" });
      const answer = await client.callTool({
        name: "get_process_journey",
        arguments: { process: "o2c" },
      });
      expect(answer).toEqual(expected);

      // Linked processes (spec 1.5): the example's call, read from both ends.
      const caller = await client.callTool({
        name: "get_process_journey",
        arguments: { process: "p2p" },
      });
      expect(GetProcessJourneyOutputSchema.parse(jsonOf(caller)).steps).toContainEqual(
        expect.objectContaining({
          id: "wareneingang",
          calls: { process: "process:ware_annehmen", department: "org:logistik" },
        }),
      );
      const called = await client.callTool({
        name: "get_element",
        arguments: { key: "process:ware_annehmen" },
      });
      expect(GetElementOutputSchema.parse(jsonOf(called))).toMatchObject({
        steps: [{ process: "process:p2p", step: "wareneingang", uses: ["calls"] }],
        names: { "process:p2p": "Procure-to-Pay" },
      });
      const refs = jsonOf(await client.callTool({ name: "list_refs", arguments: {} }));
      expect(refs).toEqual({
        defaultRef: "main",
        refs: [
          {
            name: "main",
            kind: "main",
            commit: compiled.commit,
            committedAt: expect.any(String),
          },
        ],
      });
    } finally {
      await client.close();
    }
  });

  test("the same journey for a viewer session and API tokens", async () => {
    const repository = example();
    const compiled = exampleCompiled();
    const server = await serverOn(repository);
    const admin = await sessionFor(server, [{ role: "admin" }]);
    const viewer = await sessionFor(server, [{ role: "viewer" }]);
    const tokenOf = async (cookie: string, scopes?: readonly string[]) => {
      const created = await server.app.inject({
        method: "POST",
        url: "/api/v1/api-tokens",
        headers: { cookie },
        payload: { name: "mcp client", ...(scopes ? { scopes } : {}) },
      });
      expect(created.statusCode).toBe(201);
      return (created.json() as { token: string }).token;
    };
    const token = await tokenOf(admin.cookie, ["read", "propose", "commit"]);
    // ADR-0024: a viewer connects a desktop MCP client with a [read] token (the default).
    const viewerToken = await tokenOf(viewer.cookie);
    const base = await server.app.listen({ host: "127.0.0.1", port: 0 });

    // By commit id: compiled by the first call, it needs no git process to resolve again.
    const args = { process: "o2c", ref: compiled.commit };
    const expected = await referenceCall(compiled, "de", "get_process_journey", args);
    expect(jsonOf(expected)).toMatchObject({ ref: compiled.commit, commit: compiled.commit });
    const callers: ReadonlyArray<Record<string, string>> = [
      { cookie: viewer.cookie },
      { authorization: `Bearer ${token}` },
      { authorization: `Bearer ${viewerToken}` },
    ];
    for (const headers of callers) {
      const client = await httpClient(base, headers);
      try {
        const answer = await client.callTool({ name: "get_process_journey", arguments: args });
        expect(answer, JSON.stringify(headers)).toEqual(expected);
      } finally {
        await client.close();
      }
    }
  });

  test("diagnostic messages follow ?lang=, then Accept-Language, then German", async () => {
    const repository = example();
    const compiled = exampleCompiled();
    const server = await serverOn(repository);
    const admin = (await sessionFor(server, [{ role: "admin" }])).cookie;
    const base = await server.app.listen({ host: "127.0.0.1", port: 0 });
    // By commit id: compiled by the first call, it needs no git process to resolve again.
    const args = { code: ["C4V-PR-003"], ref: compiled.commit };
    const german = await referenceCall(compiled, "de", "list_diagnostics", args);
    const english = await referenceCall(compiled, "en", "list_diagnostics", args);
    expect(jsonOf(german).items[0].message).not.toBe(jsonOf(english).items[0].message);

    const cases: ReadonlyArray<[Record<string, string>, string, CallResult]> = [
      [{}, "", german],
      [{}, "?lang=en", english],
      [{ "accept-language": "en-GB,en;q=0.9,de;q=0.8" }, "", english],
      [{ "accept-language": "fr-CH, de;q=0.5, en;q=0.4" }, "", german],
      [{ "accept-language": "en" }, "?lang=de", german],
    ];
    for (const [headers, query, expected] of cases) {
      const client = await httpClient(base, { cookie: admin, ...headers }, query);
      try {
        const answer = await client.callTool({ name: "list_diagnostics", arguments: args });
        expect(answer, JSON.stringify({ headers, query })).toEqual(expected);
      } finally {
        await client.close();
      }
    }
  });
});

test("public MCP refuses an explicit interview fallback with its error envelope and never lists the tool", async () => {
  const server = await startServer();
  const client = await viewerClient(server);
  try {
    const before = (await client.listTools()).tools.map((tool) => tool.name);
    expect(before).not.toContain("write_department_text");
    const result = await client.callTool({
      name: "write_department_text",
      arguments: {
        operation: {
          op: "writeDepartmentText",
          path: "departments/sales/sales.c4v",
          mode: "append",
          text: "// forbidden on ordinary MCP",
        },
      },
    });
    expect(result.isError).toBe(true);
    // The message is in the caller's language (German by default).
    expect(jsonOf(result)).toEqual({
      error: {
        code: "invalid_edit",
        message:
          "writeDepartmentText steht nur den Entwurfswerkzeugen des Interview-Agenten zur Verfügung",
      },
    });
    const malformedArguments = {
      operation: {
        op: "writeDepartmentText",
        path: "departments/sales/sales.c4v",
        mode: "append",
        text: "// nope",
        trusted: true,
      },
    };
    const malformed = await client.callTool({
      name: "write_department_text",
      arguments: malformedArguments,
    });
    const ordinary = await referenceCall(
      exampleCompiled(),
      "en",
      "write_department_text",
      malformedArguments,
    );
    expect(malformed).toEqual(ordinary);
    expect(malformed).toMatchObject({
      isError: true,
      content: [{ type: "text", text: "MCP error -32602: Tool write_department_text not found" }],
    });
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(before);
    expect((await client.callTool({ name: "list_refs", arguments: {} })).isError).not.toBe(true);
  } finally {
    await client.close();
  }
});
