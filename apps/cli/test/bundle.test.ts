import { spawn } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { builtinModules } from "node:module";
import { dirname, join } from "node:path";
import { contextPack, contextPackJson } from "@c4visual/context-pack";
import { compile } from "@c4visual/engine";
import { READ_TOOL_NAMES } from "@c4visual/mcp";
import { FolderWorkspace } from "@c4visual/workspace";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { describe, expect, inject, test } from "vitest";
import packageJson from "../../../package.json" with { type: "json" };
import { bundledPackages } from "../../../scripts/license-notices.mjs";
import { BUNDLE_FILE, NOTICES_FILE, SBOM_FILE } from "../vite.config";
import { EXAMPLE, EXAMPLE_ARG, expectedDiagnostics, REPO_ROOT, tempDir } from "./helpers";
import { callTool, testClient } from "./mcp-helpers";

// Smoke test of what `pnpm build` ships: the bundle built by test/bundle.setup.ts, run with node.
const bundle = inject("bundle");
const modules = inject("modules");
/** The in-process helper's clock date: the README's findings hold for it, whatever day the test runs. */
const TODAY = "2026-11-14";

interface Spawned {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

function runBundle(args: readonly string[], cwd = REPO_ROOT): Promise<Spawned> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bundle, ...args], { cwd, stdio: "pipe" });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.stdin.end();
    child.on("error", reject);
    child.on("close", (code) =>
      resolve({
        code,
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
      }),
    );
  });
}

describe("bundle", () => {
  test("exports a shared SVG through the actual standalone executable", async () => {
    const dir = await tempDir();
    const out = join(dir, "export.svg");
    const result = await runBundle([
      "export",
      "masterDataMap",
      EXAMPLE_ARG,
      "--focus",
      "data:material",
      "--format",
      "svg",
      "--theme",
      "dark",
      "--today",
      "2026-11-15",
      "--out",
      out,
      "--lang",
      "en",
    ]);
    expect(result.code).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("SVG written:");
    const svg = await readFile(out, "utf8");
    expect(svg.startsWith('<?xml version="1.0"')).toBe(true);
    expect(svg).toContain("Material");
    expect(svg).toContain("2026-11-15");
    expect(svg).toContain('data-edge="');
    expect(svg).not.toContain("var(--");
  });

  test("writes the AI context pack through the actual standalone executable", async () => {
    const result = await runBundle([
      "export",
      "context",
      EXAMPLE_ARG,
      "--format",
      "json",
      "--lang",
      "en",
    ]);
    expect(result.code).toBe(0);
    const { model } = await compile(await new FolderWorkspace(EXAMPLE).readFiles());
    expect(result.stdout).toBe(contextPackJson(contextPack(model, { locale: "en" })));
  });

  test("is one executable ES module that imports only Node built-ins", async () => {
    expect((await readdir(dirname(bundle))).sort()).toEqual(
      [NOTICES_FILE, SBOM_FILE, BUNDLE_FILE].sort(),
    );
    const code = await readFile(bundle, "utf8");
    expect(code.startsWith("#!/usr/bin/env node\n")).toBe(true);
    const builtins = new Set(builtinModules);
    const specifiers = [
      ...code.matchAll(/^\s*import\s[^;]*?\bfrom\s+"([^"]+)"/gm),
      ...code.matchAll(/^\s*import\s+"([^"]+)"/gm),
      ...code.matchAll(/\bimport\(\s*"([^"]+)"\s*\)/g),
    ].map(([, specifier]) => specifier as string);
    expect(specifiers.length).toBeGreaterThan(0);
    for (const specifier of specifiers) {
      expect(
        specifier.startsWith("node:") || builtins.has(specifier),
        `bundle imports ${specifier}`,
      ).toBe(true);
    }
  });

  test("validate examples/muster-fertigung prints the README's diagnostics", async () => {
    const { code, stdout, stderr } = await runBundle([
      "validate",
      EXAMPLE_ARG,
      "--lang",
      "en",
      "--today",
      TODAY,
    ]);
    expect(stderr).toBe("");
    expect(code).toBe(0);
    const lines = stdout.trimEnd().split("\n");
    expect(lines.at(-1)).toBe("0 errors, 15 warnings, 12 infos");
    expect(lines.slice(0, -2)).toHaveLength((await expectedDiagnostics()).length);

    const json = await runBundle([
      "validate",
      EXAMPLE_ARG,
      "--json",
      "--lang",
      "en",
      "--today",
      TODAY,
    ]);
    expect(json.code).toBe(0);
    const document = JSON.parse(json.stdout) as {
      diagnostics: { severity: string; code: string; target: string }[];
    };
    expect(
      document.diagnostics
        .map(({ severity, code, target }) => `${severity} ${code} ${target}`)
        .sort(),
    ).toEqual(await expectedDiagnostics());
  });

  test("exit codes 1 and 2 reach the process", async () => {
    expect((await runBundle(["validate", EXAMPLE_ARG, "--max-warnings", "0"])).code).toBe(1);
    const usage = await runBundle(["bogus", "--lang", "en"]);
    expect(usage).toEqual({
      code: 2,
      stdout: "",
      stderr: "c4visual: Unknown command “bogus”.\nFor help, run “c4visual --help”.\n",
    });
    expect((await runBundle(["--version"])).stdout).toBe(`c4visual ${packageJson.version}\n`);
  });

  test("build, init and init --example work from the bundle", async () => {
    const dir = await tempDir();
    // The bundle carries the example: written outside the repository, it builds like the original.
    const example = await runBundle(["init", "--example", "demo", "--json"], dir);
    expect(example.code).toBe(0);
    expect(JSON.parse(example.stdout)).toMatchObject({ locale: "de", files: expect.any(Array) });
    const built = await runBundle(["build", "demo", "-o", "model.json", "--json"], dir);
    expect(built.code).toBe(0);
    const document = JSON.parse(built.stdout) as {
      diagnostics: { severity: string; code: string; target: string }[];
    };
    expect(
      document.diagnostics
        .map(({ severity, code, target }) => `${severity} ${code} ${target}`)
        .sort(),
    ).toEqual(await expectedDiagnostics());
    expect(JSON.parse(await readFile(join(dir, "model.json"), "utf8"))).toHaveProperty(
      "stats.elements",
      194,
    );
    const created = await runBundle(["init", "ws", "--lang", "en"], dir);
    expect(created.code).toBe(0);
    expect((await runBundle(["validate", "ws", "--lang", "en"], dir)).stdout).toBe(
      "0 errors, 0 warnings, 0 infos\n",
    );
  });

  test("mcp serves the read tools over stdio", async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [bundle, "mcp", EXAMPLE, "--lang", "en"],
      cwd: REPO_ROOT,
      stderr: "pipe",
    });
    const stderr: Buffer[] = [];
    transport.stderr?.on("data", (chunk: Buffer) => stderr.push(chunk));
    const client = testClient();
    await client.connect(transport);
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toEqual([...READ_TOOL_NAMES]);
    const { json } = await callTool(client, "get_process_journey", { process: "o2c" });
    expect(json.process.key).toBe("process:o2c");
    expect(json.flows).toContainEqual(
      expect.objectContaining({ type: "handover", medienbruch: true }),
    );
    await client.close();
    expect(Buffer.concat(stderr).toString("utf8")).toContain("C4visual MCP server for");
  });

  test("lists every npm package the bundle contains in THIRD-PARTY-NOTICES.txt", async () => {
    const notices = await readFile(join(dirname(bundle), NOTICES_FILE), "utf8");
    const index = notices.slice(notices.indexOf("Packages ("), notices.indexOf("\n\n\n"));
    const listed = index
      .split("\n")
      .slice(2)
      .map((line) => line.trim().split(" ").slice(0, 2).join("@"));
    const bundled = bundledPackages(modules).map((pkg) => `${pkg.name}@${pkg.version}`);
    expect(bundled.length).toBeGreaterThan(0);
    expect(listed).toEqual(bundled);
    const sbom = JSON.parse(await readFile(join(dirname(bundle), SBOM_FILE), "utf8"));
    expect(
      sbom.components
        .map(
          (component: { name: string; version: string }) =>
            `${component.name}@${component.version}`,
        )
        .sort(),
    ).toEqual([...bundled].sort());
    expect(
      sbom.components.every((component: { purl: string }) => component.purl.startsWith("pkg:npm/")),
    ).toBe(true);
    expect(notices).toContain(`Packages (${bundled.length}):`);
    const names = listed.map((entry) => entry.slice(0, entry.lastIndexOf("@")));
    // The packages the CLI bundles: the DSL (Langium, Chevrotain, the language server protocol),
    // the MCP SDK with its schema validation, and BPMN parsing.
    for (const name of [
      "langium",
      "chevrotain",
      "vscode-languageserver-protocol",
      "@modelcontextprotocol/sdk",
      "ajv",
      "zod",
      "bpmn-moddle",
      "lodash-es",
      "min-dash",
    ]) {
      expect(names).toContain(name);
    }
    // Build tools and the workspace's own packages are not shipped.
    for (const name of ["vite", "vitest", "rolldown"]) expect(names).not.toContain(name);
    expect(names.some((name) => name.startsWith("@c4visual/"))).toBe(false);
    expect(notices).toMatch(/\nlangium 4\.\d+\.\d+\nLicense: MIT\n/);
    expect(notices).not.toContain("\r");
  });
});
