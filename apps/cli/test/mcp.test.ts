import { rm } from "node:fs/promises";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { type CliIo, FOLDER_REF, folderMcpContext, run } from "@c4visual/cli";
import { createMcpServer, READ_TOOL_NAMES } from "@c4visual/mcp";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, test } from "vitest";
import packageJson from "../../../package.json" with { type: "json" };
import {
  CLEAN_FILES,
  collector,
  EXAMPLE,
  EXAMPLE_ARG,
  REPO_ROOT,
  tempWorkspace,
  writeFiles,
} from "./helpers";
import { callTool, StreamClientTransport, testClient } from "./mcp-helpers";

async function connect(root: string, locale: "de" | "en" = "en") {
  const errors: unknown[] = [];
  const ctx = folderMcpContext({ root, locale, onError: (error) => errors.push(error) });
  const server = createMcpServer(ctx);
  const client = testClient();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return {
    ctx,
    client,
    errors,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

describe("folderMcpContext", () => {
  test("one ref, `workspace`, of kind folder", async () => {
    const { client, close } = await connect(EXAMPLE);
    expect((await callTool(client, "list_refs")).json).toEqual({
      defaultRef: FOLDER_REF,
      refs: [{ name: "workspace", kind: "folder" }],
    });
    const unknown = await callTool(client, "list_diagnostics", { ref: "main" });
    expect(unknown.isError).toBe(true);
    expect(unknown.json.error.code).toBe("unknown_ref");
    await close();
  });

  test("the tools answer from the compiled folder, in the context's language", async () => {
    const { client, close } = await connect(EXAMPLE, "de");
    const { json } = await callTool(client, "list_diagnostics", { code: ["C4V-PR-003"] });
    expect(json).toMatchObject({
      ref: "workspace",
      counts: { error: 0, warning: 17, info: 13 },
      total: 1,
      items: [{ code: "C4V-PR-003", message: expect.stringMatching(/^Medienbruch im Prozess/) }],
    });
    expect(json).not.toHaveProperty("commit");
    const journey = await callTool(client, "get_process_journey", { process: "o2c" });
    expect(journey.json.systems.slice(0, 2)).toEqual(["element:crm", "element:erp"]);
    await close();
  });

  test("no sign-in: every request is allowed", async () => {
    const ctx = folderMcpContext({ root: EXAMPLE, locale: "en" });
    expect(await ctx.authorize({ permission: "read", tool: "list_refs" })).toBe(true);
    expect(
      await ctx.authorize({ permission: "propose", tool: "propose_change", paths: ["x.c4v"] }),
    ).toBe(true);
  });

  test("reads the folder on every call and recompiles only when a file changed", async () => {
    const root = await tempWorkspace(CLEAN_FILES);
    const { ctx, client, close } = await connect(root);
    const first = await ctx.compiled(FOLDER_REF);
    expect((await ctx.compiled(FOLDER_REF))?.result).toBe(first?.result);
    expect((await callTool(client, "list_diagnostics")).json.counts).toEqual({
      error: 0,
      warning: 0,
      info: 0,
    });

    await writeFiles(root, { "catalog/broken.c4v": "system {\n" });
    const broken = await callTool(client, "list_diagnostics", { severity: ["error"] });
    expect(broken.json.counts.error).toBeGreaterThan(0);
    expect(broken.json.items[0]).toMatchObject({ code: "C4V-SYN-001", file: "catalog/broken.c4v" });

    await rm(join(root, "catalog", "broken.c4v"));
    expect((await callTool(client, "list_diagnostics")).json.counts.error).toBe(0);
    await close();
  });

  test("validate_dsl compiles an overlay in memory and writes nothing", async () => {
    const root = await tempWorkspace(CLEAN_FILES);
    const { ctx, client, close } = await connect(root);
    const { json } = await callTool(client, "validate_dsl", {
      files: [{ path: "catalog/systems.c4v", content: 'system erp "ERP" {\n  owner it\n}\n' }],
    });
    expect(json).toMatchObject({ valid: true, counts: { error: 0 } });
    expect(json.diagnostics.map((diagnostic: { code: string }) => diagnostic.code)).toEqual([
      "C4V-SYS-002",
    ]);
    // `catalog/systems.c4v` is a new path: it is compiled together with the folder's files.
    expect(json.diagnostics[0]).toMatchObject({ file: "catalog/systems.c4v" });

    // A new path and a replaced path in one overlay: the overlay file wins over the folder's.
    const overlay = await ctx.compileOverlay(
      FOLDER_REF,
      new Map([
        ["catalog/systems.c4v", 'system erp "ERP" {\n  owner it\n}\n'],
        [
          "departments/it/it.c4v",
          'department it "IT" {\n  role admin "Admin" {\n    uses erp\n  }\n}\n',
        ],
      ]),
    );
    // Only a delete can be refused; this overlay deletes nothing.
    if (overlay === undefined || "refused" in overlay) throw new Error("no overlay compile");
    expect(overlay.result.model.elements["element:erp"]).toBeDefined();
    expect(overlay.result.stats.files).toMatchObject({ catalog: 2, department: 1 });
    // The role in the replaced department file uses `erp`, so C4V-SYS-002 is gone.
    expect(overlay.result.diagnostics).toEqual([]);
    expect(await ctx.compileOverlay("main", new Map())).toBeUndefined();

    const after = await ctx.compiled(FOLDER_REF);
    expect(after?.result.model.elements["element:erp"]).toBeUndefined();
    await close();
  });

  test("list_files and get_file read the folder's workspace files, on every call", async () => {
    const root = await tempWorkspace(CLEAN_FILES);
    await writeFiles(root, { "notes/README.md": "# not a workspace file\n" });
    const { client, close } = await connect(root);
    const bytes = (path: string) => Buffer.byteLength(CLEAN_FILES[path] as string, "utf8");
    const listed = await callTool(client, "list_files");
    expect(listed.json).toEqual({
      ref: FOLDER_REF,
      total: 3,
      files: [
        { path: "c4visual.json", size: expect.any(Number) },
        { path: "catalog/organization.c4v", size: bytes("catalog/organization.c4v") },
        { path: "departments/it/it.c4v", size: bytes("departments/it/it.c4v") },
      ],
    });
    const file = await callTool(client, "get_file", { path: "departments/it/it.c4v" });
    expect(file.json).toEqual({
      ref: FOLDER_REF,
      path: "departments/it/it.c4v",
      size: bytes("departments/it/it.c4v"),
      content: CLEAN_FILES["departments/it/it.c4v"],
    });

    // A file written while the server runs is there with the next call; CRLF is read as LF.
    await writeFiles(root, { "catalog/systems.c4v": 'system erp "ERP – Größe" {\r\n}\r\n' });
    const added = await callTool(client, "get_file", { path: "catalog/systems.c4v" });
    // 33 bytes: the dash takes three, each umlaut and ß two.
    expect(added.json).toMatchObject({ content: 'system erp "ERP – Größe" {\n}\n', size: 33 });
    const readme = await callTool(client, "get_file", { path: "notes/README.md" });
    expect(readme.json.error.code).toBe("not_found");
    const otherRef = await callTool(client, "list_files", { ref: "main" });
    expect(otherRef.json.error.code).toBe("unknown_ref");
    expect(await folderMcpContext({ root, locale: "en" }).readFile("main", "x.c4v")).toBe(
      undefined,
    );
    await close();
  });

  test("a folder that disappears answers internal_error and reports the error", async () => {
    const root = await tempWorkspace(CLEAN_FILES);
    const { client, errors, close } = await connect(root);
    await rm(root, { recursive: true, force: true });
    const outcome = await callTool(client, "list_diagnostics");
    expect(outcome).toMatchObject({ isError: true, json: { error: { code: "internal_error" } } });
    expect(errors).toHaveLength(1);
    await close();
  });
});

describe("c4visual mcp (in-process stdio)", () => {
  test("serves the read tools on stdout, logs on stderr, exits with 0 when stdin ends", async () => {
    const toServer = new PassThrough();
    const fromServer = new PassThrough();
    const stderr = collector();
    const io: CliIo = {
      cwd: REPO_ROOT,
      env: {},
      systemLocale: "en-US",
      stdin: toServer,
      stdout: fromServer,
      stderr: stderr.stream,
    };
    const exit = run(["mcp", EXAMPLE_ARG, "--lang", "en"], io);
    const client = testClient();
    await client.connect(new StreamClientTransport(fromServer, toServer));

    expect(client.getServerVersion()).toMatchObject({
      name: "c4visual",
      version: packageJson.version,
    });
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual([...READ_TOOL_NAMES]);
    const { json } = await callTool(client, "list_diagnostics");
    expect(json.counts).toEqual({ error: 0, warning: 17, info: 13 });
    expect(json.items[0].message).toMatch(/^No system or module supports/);
    // The file tools over stdio: the example's files, read from the folder.
    const listed = await callTool(client, "list_files", { prefix: "departments/einkauf/" });
    expect(listed.json.files).toContainEqual({
      path: "departments/einkauf/einkauf.c4v",
      size: expect.any(Number),
    });
    const file = await callTool(client, "get_file", { path: "departments/einkauf/einkauf.c4v" });
    expect(file.json.content).toMatch(/^department einkauf /m);
    // Linked processes (spec 1.5): the example's call, from the step and from the called process.
    const caller = await callTool(client, "get_process_journey", { process: "p2p" });
    expect(caller.json.steps).toContainEqual(
      expect.objectContaining({
        id: "wareneingang",
        calls: { process: "process:ware_annehmen", department: "org:logistik" },
      }),
    );
    const called = await callTool(client, "get_element", { key: "ware_annehmen" });
    expect(called.json.steps).toEqual([
      { process: "process:p2p", step: "wareneingang", uses: ["calls"] },
    ]);
    // The instruction of a step (#580): its text is here; whether it is approved or readers reported something, only the server knows.
    const steps = await callTool(client, "get_process_journey", { process: "ware_annehmen" });
    expect(steps.json.documents).toEqual([
      {
        document: "document:logistik.lieferung_annehmen",
        kind: "work_instruction",
        steps: ["annehmen"],
        state: "unknown",
      },
      { document: "document:logistik.wareneingang_testen", kind: "test_case", state: "unknown" },
    ]);
    expect(steps.json).not.toHaveProperty("page");
    const document = await callTool(client, "get_document", {
      document: "logistik.lieferung_annehmen",
    });
    expect(document.json).toMatchObject({ state: "unknown", openReports: "unknown" });
    expect(document.json.text.length).toBeGreaterThan(20);
    for (const field of ["page", "at", "version"]) expect(document.json).not.toHaveProperty(field);

    await client.close();
    expect(await exit).toBe(0);
    expect(stderr.text()).toBe(
      "C4visual MCP server for “examples/muster-fertigung” on stdio. There is no sign-in: " +
        "every tool may read this folder.\n",
    );
  });

  test("a missing folder exits with 2 before serving", async () => {
    const stdout = collector();
    const stderr = collector();
    const code = await run(["mcp", "nowhere", "--lang", "en"], {
      cwd: REPO_ROOT,
      env: {},
      stdin: new PassThrough(),
      stdout: stdout.stream,
      stderr: stderr.stream,
    });
    expect(code).toBe(2);
    expect(stdout.text()).toBe("");
    expect(stderr.text()).toBe("c4visual: Workspace folder not found: “nowhere”.\n");
  });
});
