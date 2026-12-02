import { execFileSync, spawn } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { join } from "node:path";
import { getResources, locales } from "@c4visual/i18n";
import { editorPreviewTitles } from "@c4visual/i18n/editor-preview-titles";
import { describe, expect, inject, test } from "vitest";
import { BUNDLE_PATHS } from "../src/index";

// The bundles of test/vsix.setup.ts, as `pnpm build` writes them into dist/.
const dist = inject("dist");
const file = (path: string) => join(dist, path.slice("dist/".length));
const read = (path: string) => readFileSync(file(path), "utf8");

/** The module names a CommonJS bundle requires, sorted and without repeats. */
function requiredModules(code: string): string[] {
  const names = [...code.matchAll(/\brequire\(\s*(["'`])([^"'`]+)\1\s*\)/g)].map(
    ([, , name]) => name as string,
  );
  return [...new Set(names)].sort();
}

const builtins = new Set(builtinModules);
const isBuiltin = (name: string) => name.startsWith("node:") || builtins.has(name);

describe("bundles", () => {
  test("the extension is CommonJS that requires only Node built-ins and vscode", () => {
    const code = read(BUNDLE_PATHS.extension);
    expect(code).not.toMatch(/^\s*(import|export)\s/m);
    expect(code).not.toContain("import.meta");
    // A computed require would hide a module from the check below.
    expect(code).not.toMatch(/\brequire\(\s*[^"'`\s)]/);
    const required = requiredModules(code);
    expect(required).toContain("vscode");
    for (const name of required) {
      expect(name === "vscode" || isBuiltin(name), `extension requires ${name}`).toBe(true);
    }
  });

  test("the host keeps both preview titles without the unused diagnostic and glossary maps", () => {
    const code = read(BUNDLE_PATHS.extension);
    for (const locale of locales) expect(code).toContain(editorPreviewTitles[locale]);
    // These namespace keys belong to the server and webview, not the extension host.
    expect(code).not.toContain("C4V-PR-009");
    expect(code).not.toContain("C4V-SYN-004");
    expect(code).not.toContain(getResources("en", "glossary").bpmn.lane.description);
    // Web-only import additions must not increase the host's title-only resource payload.
    for (const locale of locales) {
      expect(code).not.toContain(getResources(locale, "ui").import.template.starter.company);
    }
  });

  test("the language server is CommonJS that requires only Node built-ins", () => {
    const code = read(BUNDLE_PATHS.server);
    expect(code).not.toMatch(/^\s*(import|export)\s/m);
    expect(code).not.toContain("import.meta");
    expect(code).not.toMatch(/\brequire\(\s*[^"'`\s)]/);
    const required = requiredModules(code);
    expect(required.length).toBeGreaterThan(0);
    for (const name of required) expect(isBuiltin(name), `server requires ${name}`).toBe(true);
  });

  test("the preview's script imports nothing and needs no eval (the CSP has no unsafe-eval)", () => {
    const code = read(BUNDLE_PATHS.webviewScript);
    // An import statement or a dynamic import starts a statement or an expression; the texts of
    // `@c4visual/i18n` say "import" too.
    expect(code).not.toMatch(/(?:^|[;{}(,=])\s*import\s*[\s{*("'`]/m);
    expect(code).not.toMatch(/\brequire\(/);
    expect(code).not.toMatch(/\beval\s*\(/);
    expect(code).not.toMatch(/\bnew\s+Function\s*\(/);
    expect(code).not.toMatch(/\bFunction\s*\(\s*["'`]/);
    expect(code).not.toMatch(/\bimportScripts\b|\bnew\s+Worker\b/);
  });

  test("the preview's style sheet brings the tokens and links only its own font files", () => {
    const css = read(BUNDLE_PATHS.webviewStyle);
    expect(css).toContain("--c4v-surface");
    expect(css).toMatch(/\.dark\s*\{[^}]*--c4v-surface/);
    expect(css).not.toContain("@import");
    const urls = [...css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map(([, url]) => url ?? "");
    const fonts = urls.filter((url) => url.endsWith(".woff2"));
    expect(fonts).toHaveLength(21);
    expect(fonts.filter((url) => url.endsWith("-Pi.woff2"))).toHaveLength(7);
    const shipped = new Set(readdirSync(file(BUNDLE_PATHS.webview)));
    for (const url of urls) {
      // `data:` only for small inline images of the style sheets (`img-src … data:`).
      if (url.startsWith("data:image/")) continue;
      expect(url).toMatch(/^\.\/[\w.-]+\.woff2$/);
      expect(shipped.has(url.slice(2)), url).toBe(true);
    }
  });

  test("the extension loads in Node with a stand-in for vscode and exports activate and deactivate", () => {
    // A stand-in that is every value at once: callable, constructible, with any property.
    const script = `
      const Module = require("node:module");
      const stub = () => new Proxy(function () {}, {
        get: (target, key) => (key === Symbol.toPrimitive ? () => "" : key === "then" ? undefined : stub()),
        apply: () => stub(),
        construct: () => stub(),
      });
      const load = Module._load;
      Module._load = function (request, ...rest) {
        return request === "vscode" ? stub() : load.call(this, request, ...rest);
      };
      const extension = require(process.argv[1]);
      process.stdout.write(JSON.stringify(Object.keys(extension).sort()));
    `;
    const output = execFileSync(process.execPath, ["-e", script, file(BUNDLE_PATHS.extension)], {
      encoding: "utf8",
    });
    expect(JSON.parse(output)).toEqual(expect.arrayContaining(["activate", "deactivate"]));
  });

  test("the language server answers initialize over stdio", async () => {
    const child = spawn(process.execPath, [file(BUNDLE_PATHS.server), "--stdio"], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    // Writes after the server ended (the closing exit notification) must not fail the test.
    child.stdin.on("error", () => {});
    const send = (message: object) => {
      const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...message }), "utf8");
      child.stdin.write(`Content-Length: ${body.length}\r\n\r\n`);
      child.stdin.write(body);
    };
    const response = new Promise<{ id: number; result: { capabilities: Record<string, unknown> } }>(
      (resolve, reject) => {
        let buffer = Buffer.alloc(0);
        child.stdout.on("data", (chunk: Buffer) => {
          buffer = Buffer.concat([buffer, chunk]);
          for (;;) {
            const header = buffer.indexOf("\r\n\r\n");
            if (header === -1) return;
            const length = Number(
              /Content-Length: (\d+)/i.exec(buffer.subarray(0, header).toString())?.[1],
            );
            if (buffer.length < header + 4 + length) return;
            const message = JSON.parse(
              buffer.subarray(header + 4, header + 4 + length).toString("utf8"),
            );
            buffer = buffer.subarray(header + 4 + length);
            if (message.id === 1) resolve(message);
          }
        });
        child.on("error", reject);
        child.on("exit", (code) => reject(new Error(`the server exited with ${code}`)));
      },
    );
    try {
      send({
        id: 1,
        method: "initialize",
        params: { processId: null, rootUri: null, capabilities: {} },
      });
      const { result } = await response;
      expect(result.capabilities).toMatchObject({
        definitionProvider: expect.anything(),
        referencesProvider: expect.anything(),
        documentSymbolProvider: expect.anything(),
        hoverProvider: expect.anything(),
        renameProvider: expect.anything(),
      });
      expect(result.capabilities.completionProvider).toBeDefined();
    } finally {
      send({ id: 2, method: "shutdown" });
      send({ method: "exit" });
      child.stdin.end();
      await new Promise((resolve) => {
        if (child.exitCode !== null) resolve(undefined);
        else child.once("exit", resolve);
      });
    }
  });
});
