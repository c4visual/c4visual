// Management and KeyUser pages never download the editor or the modeler. The build
// guard (vite-plugins/editor-bundle-guard.ts) fails `vite build` when the entry chunk or its static
// imports hold an editor or modeler package, or when the editor's chunks or a worker exceed the
// gzip budgets of the Monaco spike. The rules run on fixture chunk graphs; one real build of
// a tiny project checks that Vite's bundle looks the way the guard reads it.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { build, type Rolldown } from "vite";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import viteConfigSource from "../vite.config.ts?raw";
import {
  EDITOR_BUDGETS,
  type EditorBudgets,
  editorBundleGuard,
  editorBundleProblems,
  forbiddenPackage,
  gzipSize,
  initialChunks,
  isEditorModule,
  workerName,
} from "../vite-plugins/editor-bundle-guard.ts";

interface ChunkFixture {
  isEntry?: boolean;
  imports?: string[];
  dynamicImports?: string[];
  moduleIds?: string[];
  code?: string;
  css?: string[];
}

/** The fields of a Rolldown chunk the guard reads. */
function chunk(fileName: string, fixture: ChunkFixture = {}) {
  return {
    type: "chunk" as const,
    fileName,
    isEntry: fixture.isEntry ?? false,
    isDynamicEntry: false,
    imports: fixture.imports ?? [],
    dynamicImports: fixture.dynamicImports ?? [],
    moduleIds: fixture.moduleIds ?? [],
    code: fixture.code ?? "export {};",
    viteMetadata: { importedCss: new Set(fixture.css ?? []), importedAssets: new Set<string>() },
  };
}

function asset(fileName: string, source: string | Uint8Array) {
  return { type: "asset" as const, fileName, source };
}

function bundleOf(...files: { fileName: string }[]): Rolldown.OutputBundle {
  return Object.fromEntries(files.map((file) => [file.fileName, file])) as Rolldown.OutputBundle;
}

/** A module id as pnpm lays it out, with Windows separators when asked. */
function pkg(name: string, path: string, windows = false): string {
  const id = `C:/repo/node_modules/.pnpm/${name.replace("/", "+")}@1.0.0/node_modules/${name}/${path}`;
  return windows ? id.replaceAll("/", "\\") : id;
}

const SRC = "C:/repo/apps/web/src";
const REACT = pkg("react", "index.js");
const MONACO = pkg("monaco-editor", "esm/vs/editor/editor.api.js");
const VIEWER = pkg("bpmn-js", "lib/NavigatedViewer.js");

/** Today's shape: an entry, a shared chunk, a lazy view with the BPMN viewer, a lazy editor. */
function appBundle(extra: ChunkFixture = {}) {
  return bundleOf(
    chunk("assets/index.js", {
      isEntry: true,
      imports: ["assets/utils.js", ...(extra.imports ?? [])],
      dynamicImports: ["assets/r._ref.process._id.js", "assets/r._ref.editor.js"],
      moduleIds: [`${SRC}/main.tsx`, ...(extra.moduleIds ?? [])],
    }),
    chunk("assets/utils.js", { moduleIds: [REACT] }),
    chunk("assets/r._ref.process._id.js", {
      imports: ["assets/utils.js"],
      moduleIds: [`${SRC}/routes/r.$ref.process.$id.tsx?tsr-split=component`, VIEWER],
    }),
    chunk("assets/r._ref.editor.js", {
      imports: ["assets/utils.js", "assets/editor.api.js"],
      moduleIds: [`${SRC}/routes/r.$ref.editor.tsx?tsr-split=component`],
    }),
    chunk("assets/editor.api.js", { moduleIds: [MONACO] }),
  );
}

describe("the initial download", () => {
  test("is the entry chunks and their static imports, each with its import chain", () => {
    const bundle = bundleOf(
      chunk("assets/index.js", {
        isEntry: true,
        imports: ["assets/b.js", "assets/a.js"],
        dynamicImports: ["assets/lazy.js"],
      }),
      chunk("assets/a.js", { imports: ["assets/c.js"] }),
      chunk("assets/b.js", { imports: ["assets/c.js"] }),
      chunk("assets/c.js", { imports: ["assets/a.js"] }),
      chunk("assets/lazy.js", { imports: ["assets/d.js"] }),
      chunk("assets/d.js"),
    );

    expect(Object.fromEntries(initialChunks(bundle))).toEqual({
      "assets/index.js": ["assets/index.js"],
      "assets/a.js": ["assets/index.js", "assets/a.js"],
      "assets/b.js": ["assets/index.js", "assets/b.js"],
      "assets/c.js": ["assets/index.js", "assets/a.js", "assets/c.js"],
    });
  });

  test("passes with the editor and the BPMN viewer in lazy chunks", () => {
    expect(editorBundleProblems(appBundle())).toEqual([]);
  });

  test.each([
    ["monaco-editor", pkg("monaco-editor", "esm/vs/editor/editor.api.js")],
    ["monaco-editor", pkg("monaco-editor", "esm/vs/base/browser/ui/codicons/codicon.css")],
    ["monaco-languageclient", pkg("monaco-languageclient", "lib/index.js")],
    ["@codingame/*", pkg("@codingame/monaco-vscode-api", "services.js")],
    ["prosemirror-*", pkg("prosemirror-view", "dist/index.js")],
    ["langium", pkg("langium", "lib/index.js", true)],
    [
      "vscode-languageserver-protocol",
      pkg("vscode-languageserver-protocol", "lib/browser/main.js"),
    ],
    ["vscode-jsonrpc", pkg("vscode-jsonrpc", "lib/browser/main.js")],
    ["bpmn-js/lib/Modeler", pkg("bpmn-js", "lib/Modeler.js")],
  ])("fails when the entry chunk holds %s (%s)", (label, moduleId) => {
    const problems = editorBundleProblems(appBundle({ moduleIds: [moduleId] }));

    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(
      new RegExp(
        `^initial bundle assets/index\\.js: contains ${label.replace(/[*/]/g, "\\$&")} \\(node_modules/`,
      ),
    );
  });

  test("fails when a static import of a static import holds it, and names the chain", () => {
    const bundle = bundleOf(
      chunk("assets/index.js", { isEntry: true, imports: ["assets/shell.js"] }),
      chunk("assets/shell.js", { imports: ["assets/dsl.js"] }),
      chunk("assets/dsl.js", {
        moduleIds: [
          pkg("langium", "lib/parser/index.js", true),
          pkg("langium", "lib/index.js", true),
          `${SRC}/lib/api.ts`,
        ],
      }),
    );

    expect(editorBundleProblems(bundle)).toEqual([
      "initial bundle assets/index.js → assets/shell.js → assets/dsl.js: contains langium " +
        "(node_modules/langium/lib/index.js and 1 more); import it dynamically from the editor's route",
    ]);
  });

  test("fails when a lazy chunk is also imported statically from the entry", () => {
    const problems = editorBundleProblems(appBundle({ imports: ["assets/editor.api.js"] }));

    expect(problems).toEqual([
      "initial bundle assets/index.js → assets/editor.api.js: contains monaco-editor " +
        "(node_modules/monaco-editor/esm/vs/editor/editor.api.js); import it dynamically from the editor's route",
    ]);
  });

  test("reports each package of a chunk once, sorted", () => {
    const problems = editorBundleProblems(
      appBundle({
        moduleIds: [pkg("vscode-jsonrpc", "lib/main.js"), pkg("langium", "lib/index.js")],
      }),
    );

    expect(problems.map((problem) => problem.split(": contains ")[1]?.split(" ")[0])).toEqual([
      "langium",
      "vscode-jsonrpc",
    ]);
  });
});

describe("the forbidden packages", () => {
  test("cover the editor and the modeler, not the BPMN viewer", () => {
    expect(forbiddenPackage(pkg("bpmn-js", "lib/Modeler.js"))).toBe("bpmn-js/lib/Modeler");
    expect(forbiddenPackage(pkg("bpmn-js", "lib/Modeler"))).toBe("bpmn-js/lib/Modeler");
    expect(forbiddenPackage(pkg("bpmn-js", "dist/bpmn-modeler.production.min.js"))).toBe(
      "bpmn-js/lib/Modeler",
    );
    expect(forbiddenPackage(VIEWER)).toBeUndefined();
    expect(forbiddenPackage(pkg("bpmn-js", "lib/util/ModelUtil.js"))).toBeUndefined();
    expect(forbiddenPackage(pkg("bpmn-js", "lib/features/modeling/Modeling.js"))).toBeUndefined();
  });

  test("match whole package names, also inside other packages' node_modules", () => {
    expect(forbiddenPackage(pkg("langium-sprotty", "lib/index.js"))).toBeUndefined();
    expect(forbiddenPackage(pkg("monaco-editor-extra", "index.js"))).toBeUndefined();
    expect(forbiddenPackage(`${SRC}/features/langium/index.ts`)).toBeUndefined();
    expect(
      forbiddenPackage("/r/node_modules/a/node_modules/langium/lib/x.js?commonjs-es-import"),
    ).toBe("langium");
    expect(forbiddenPackage("\0/r/node_modules/@codingame/monaco-vscode-api/x.js")).toBe(
      "@codingame/*",
    );
    expect(forbiddenPackage(pkg("vscode-languageserver-types", "lib/main.js"))).toBeUndefined();
  });
});

describe("the budgets", () => {
  // Distinct texts of a few hundred bytes, so their gzip sizes differ and add up.
  const text = (seed: number) =>
    Array.from({ length: 200 }, (_, index) => ((index * 7919 + seed) % 1009).toString(36)).join(
      ";",
    );
  const core = text(1);
  const features = text(2);
  const route = text(3);
  const css = text(4);
  const worker = text(5);

  function editorBundle() {
    return bundleOf(
      chunk("assets/index.js", {
        isEntry: true,
        imports: ["assets/utils.js"],
        dynamicImports: ["assets/r._ref.editor.js", "assets/r._ref.landscape.js"],
        moduleIds: [`${SRC}/main.tsx`],
        code: text(6),
      }),
      chunk("assets/utils.js", { moduleIds: [REACT], code: text(7) }),
      chunk("assets/r._ref.landscape.js", {
        moduleIds: [`${SRC}/routes/r.$ref.landscape.tsx`],
        code: text(8),
      }),
      chunk("assets/r._ref.editor.js", {
        imports: ["assets/utils.js", "assets/editor.api.js", "assets/register.all.js"],
        moduleIds: [`${SRC}/routes/r.$ref.editor.tsx`, `${SRC}/features/editor/editor-page.tsx`],
        code: route,
        css: ["assets/r._ref.editor.css"],
      }),
      chunk("assets/editor.api.js", { moduleIds: [MONACO], code: core }),
      chunk("assets/register.all.js", {
        moduleIds: [
          pkg("monaco-editor", "esm/vs/editor/contrib/find/browser/findController.js", true),
        ],
        code: features,
      }),
      asset("assets/r._ref.editor.css", css),
      asset("assets/index.css", text(9)),
      asset("assets/working-copy.worker-C2XSxUX-.js", worker),
      asset("assets/view.worker-xwuAVEhq.js", text(10).repeat(50)),
    );
  }

  const editorJs = gzipSize(core) + gzipSize(features) + gzipSize(route);
  const within: EditorBudgets = {
    editorJs,
    editorCss: gzipSize(css),
    workers: { "working-copy.worker": gzipSize(worker) },
  };

  test("pass at exactly the budget", () => {
    expect(editorBundleProblems(editorBundle(), within)).toEqual([]);
  });

  test("editor JS is every lazy chunk with an editor module, together", () => {
    const problems = editorBundleProblems(editorBundle(), { ...within, editorJs: editorJs - 1 });

    expect(problems).toEqual([
      "editor JS assets/editor.api.js, assets/r._ref.editor.js, assets/register.all.js: " +
        `${(editorJs / 1024).toFixed(1)} KiB gzip, budget ${((editorJs - 1) / 1024).toFixed(1)} KiB`,
    ]);
  });

  test("editor CSS is the stylesheets the editor chunks import", () => {
    const problems = editorBundleProblems(editorBundle(), { ...within, editorCss: 1 });

    expect(problems).toEqual([
      `editor CSS assets/r._ref.editor.css: ${(gzipSize(css) / 1024).toFixed(1)} KiB gzip, budget 0.0 KiB`,
    ]);
  });

  test("a worker is checked against the budget of its name; one without a budget is not", () => {
    const problems = editorBundleProblems(editorBundle(), {
      ...within,
      workers: { "working-copy.worker": gzipSize(worker) - 1, "editor.worker": 1 },
    });

    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(
      /^worker assets\/working-copy\.worker-C2XSxUX-\.js: [\d.]+ KiB gzip, budget/,
    );
  });

  test("a build without the editor has nothing to measure", () => {
    const bundle = bundleOf(
      chunk("assets/index.js", { isEntry: true, moduleIds: [`${SRC}/main.tsx`] }),
      asset("assets/view.worker-xwuAVEhq.js", "x"),
    );

    expect(editorBundleProblems(bundle, { editorJs: 0, editorCss: 0, workers: {} })).toEqual([]);
  });

  test("worker names drop the hash and the extension", () => {
    expect(workerName("assets/editor.worker-B2x_Kd9a.js")).toBe("editor.worker");
    expect(workerName("assets/working-copy.worker-C2XSxUX-.js")).toBe("working-copy.worker");
    expect(workerName("assets/view.worker-xwuAVEhq.js")).toBe("view.worker");
    expect(workerName("plain.js")).toBe("plain");
  });

  test("the editor modules are Monaco, the LSP client and src/features/editor", () => {
    expect(isEditorModule(MONACO)).toBe(true);
    expect(isEditorModule(pkg("vscode-languageserver-protocol", "lib/browser/main.js"))).toBe(true);
    expect(isEditorModule(pkg("vscode-jsonrpc", "lib/browser/main.js"))).toBe(true);
    expect(
      isEditorModule(`${SRC}\\features\\editor\\monaco-binding.ts`.replaceAll("/", "\\")),
    ).toBe(true);
    expect(isEditorModule(`${SRC}/features/views/worker/client.ts`)).toBe(false);
    expect(isEditorModule(REACT)).toBe(false);
  });

  test("are the measured numbers with a little headroom (CLAUDE.md, Editor)", () => {
    expect(EDITOR_BUDGETS).toEqual({
      editorJs: 1100 * 1024,
      editorCss: 32 * 1024,
      workers: { "working-copy.worker": 257 * 1024, "editor.worker": 100 * 1024 },
    });
  });
});

describe("the plugin", () => {
  test("runs on every build of the web app", () => {
    const plugin = editorBundleGuard();
    expect(plugin).toMatchObject({
      name: "c4visual:editor-bundle-guard",
      apply: "build",
      enforce: "post",
    });
    expect(viteConfigSource).toMatch(/plugins:\s*\[[^\]]*\beditorBundleGuard\(\)/);
  });
});

// A tiny project, built once by Vite (the build in a hook, each case one finding on it): an
// entry whose shell imports a fake `langium` package from node_modules, and a lazy editor under
// src/features/editor with a stylesheet and a module worker. Every budget is a byte, so the guard
// fails the build with one line per budget and one for langium.
describe("a real build", () => {
  let root = "";
  /** The guard's error message, or "" when the build passed. */
  let message = "";
  /** The bundle the guard read, recorded by a plugin that runs just before it. */
  let bundle: Rolldown.OutputBundle | undefined;

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "c4v-editor-guard-"));
    const files: Record<string, string> = {
      "index.html": '<!doctype html><script type="module" src="/main.js"></script>',
      "main.js": [
        'import { shell } from "./shell.js";',
        "document.body.append(shell);",
        'document.body.addEventListener("click", () => import("./src/features/editor/editor.js"));',
      ].join("\n"),
      "shell.js": 'import { grammar } from "langium";\nexport const shell = grammar;',
      "src/features/editor/editor.js": [
        'import "./editor.css";',
        'export const worker = new Worker(new URL("./language.worker.js", import.meta.url), { type: "module" });',
      ].join("\n"),
      "src/features/editor/editor.css": ".editor { color: red; }",
      "src/features/editor/language.worker.js":
        "self.onmessage = (event) => self.postMessage(event.data);",
      "node_modules/langium/package.json":
        '{ "name": "langium", "type": "module", "main": "index.js" }',
      "node_modules/langium/index.js": 'export const grammar = "langium";',
    };
    for (const [path, content] of Object.entries(files)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), content);
    }
    try {
      await build({
        root,
        configFile: false,
        logLevel: "silent",
        build: { write: false, outDir: join(root, "dist") },
        plugins: [
          {
            name: "record-bundle",
            apply: "build",
            enforce: "post",
            generateBundle(_options, output) {
              bundle = output;
            },
          },
          editorBundleGuard({ editorJs: 1, editorCss: 1, workers: { "language.worker": 1 } }),
        ],
      });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
  });
  afterAll(async () => {
    if (root !== "") await rm(root, { recursive: true, force: true });
  });

  /** The guard's problem lines that start with `prefix`. */
  function problems(prefix: string): string[] {
    return message
      .split("\n")
      .filter((line) => line.startsWith(`  ${prefix} `))
      .map((line) => line.trim());
  }

  test("fails, with one problem per exceeded budget and one for the entry's langium", () => {
    expect(message).toContain(
      "The editor must stay out of the initial bundle and inside its budgets",
    );
    expect(
      message
        .split("\n")
        .filter((line) => /^ {2}(initial bundle|editor JS|editor CSS|worker) /.test(line)),
    ).toHaveLength(4);
  });

  test("names the editor's chunk beyond its budget", () => {
    expect(problems("editor JS")).toEqual([
      expect.stringMatching(
        /^editor JS assets\/editor-[\w-]{8}\.js: [\d.]+ KiB gzip, budget 0\.0 KiB$/,
      ),
    ]);
  });

  test("names the editor's stylesheet beyond its budget", () => {
    expect(problems("editor CSS")).toEqual([
      expect.stringMatching(
        /^editor CSS assets\/editor-[\w-]{8}\.css: [\d.]+ KiB gzip, budget 0\.0 KiB$/,
      ),
    ]);
  });

  test("names the editor's worker beyond its budget", () => {
    expect(problems("worker")).toEqual([
      expect.stringMatching(
        /^worker assets\/language\.worker-[\w-]{8}\.js: [\d.]+ KiB gzip, budget 0\.0 KiB$/,
      ),
    ]);
  });

  test("names langium in the entry chunk", () => {
    expect(problems("initial bundle")).toEqual([
      expect.stringMatching(
        /^initial bundle assets\/index-[\w-]{8}\.js: contains langium \(node_modules\/langium\/index\.js\)/,
      ),
    ]);
  });

  test("keeps budgets the bundle stays inside, and still finds langium", () => {
    expect(bundle).toBeDefined();
    const roomy = 1024 * 1024;
    const found = editorBundleProblems(bundle ?? {}, {
      editorJs: roomy,
      editorCss: roomy,
      workers: { "language.worker": roomy },
    });

    expect(found).toEqual([
      expect.stringMatching(/^initial bundle assets\/index-[\w-]{8}\.js: contains langium /),
    ]);
  });
});
